import type { SpaceMode, SpaceModeEvent } from "@muchat/space-core";
import type { Collection, MongoClient } from "mongodb";

import type { Log } from "../log.ts";
import type { StoatCache } from "../stoat/cache.ts";
import type { StoatUser } from "../stoat/types.ts";

/**
 * O tipo de cada servidor (29/11/2026, pedido do dono: "na hora de criar o servidor, o usuário
 * escolhe: Espaço com avatares ou ambiente convencional, apenas voz e texto; e o dono muda isso a
 * qualquer momento"). O operador continua mandando (`SPACE_ENABLED_SERVERS`): servidor fora da
 * lista dele é sempre convencional. Dentro dela, o dono escolhe; sem escolha gravada é Espaço,
 * como todos eram até aqui (nenhum servidor muda sozinho no deploy).
 */
export interface ModeDoc {
  _id: string;
  mode: SpaceMode;
  /** Quem escolheu (o dono). */
  by: string;
  at: number;
}

export interface ModeStore {
  /** Todos os servidores com tipo gravado (um documento por servidor que já escolheu). */
  all(): Promise<ModeDoc[]>;
  save(doc: ModeDoc): Promise<void>;
}

export class MemoryModeStore implements ModeStore {
  readonly docs = new Map<string, ModeDoc>();
  failNext = false;

  async all(): Promise<ModeDoc[]> {
    return [...this.docs.values()].map((d) => ({ ...d }));
  }

  async save(doc: ModeDoc): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error("store down");
    }
    this.docs.set(doc._id, { ...doc });
  }
}

/** Teto da leitura de partida: um documento por servidor que já escolheu. */
const LOAD_LIMIT = 50_000;

export class MongoModeStore implements ModeStore {
  private readonly col: Collection<ModeDoc>;

  constructor(client: MongoClient, db = "muchat_space") {
    this.col = client.db(db).collection<ModeDoc>("server_modes");
  }

  async all(): Promise<ModeDoc[]> {
    return this.col.find({}, { limit: LOAD_LIMIT, maxTimeMS: 5_000 }).toArray();
  }

  async save(doc: ModeDoc): Promise<void> {
    await this.col.replaceOne({ _id: doc._id }, doc, { upsert: true, maxTimeMS: 3_000 });
  }
}

/** O tipo de cada servidor em memória (lido uma vez na partida; cada troca grava antes de valer). */
export class ServerModes {
  private readonly modes = new Map<string, SpaceMode>();
  private readonly store: ModeStore;
  private readonly operator: (serverId: string) => boolean;
  private readonly everyServer: boolean;
  /** Uma troca por servidor de cada vez (duas abas do dono não se atropelam). */
  private readonly queue = new Map<string, Promise<unknown>>();
  private loaded = false;

  constructor(deps: { store: ModeStore; operator: (serverId: string) => boolean; everyServer: boolean }) {
    this.store = deps.store;
    this.operator = deps.operator;
    this.everyServer = deps.everyServer;
  }

  /**
   * Lê o que está gravado. Falha aqui derruba a partida (e o Docker sobe de novo): seguir sem os
   * tipos faria todo servidor convencional virar Espaço e perder a chamada de voz no meio.
   */
  async load(attempts = 3): Promise<number> {
    let last: unknown;
    for (let i = 0; i < attempts; i++) {
      try {
        const docs = await this.store.all();
        this.modes.clear();
        for (const d of docs) if (d.mode === "space" || d.mode === "classic") this.modes.set(d._id, d.mode);
        this.loaded = true;
        return docs.length;
      } catch (err) {
        last = err;
      }
    }
    throw new Error(`server modes not loaded: ${String(last)}`);
  }

  get ready(): boolean {
    return this.loaded;
  }

  /** O operador deixa este servidor ser Espaço. */
  available(serverId: string): boolean {
    return this.operator(serverId);
  }

  mode(serverId: string): SpaceMode {
    if (!this.operator(serverId)) return "classic";
    return this.modes.get(serverId) ?? "space";
  }

  spaceOn(serverId: string): boolean {
    return this.mode(serverId) === "space";
  }

  /** Para o `all` do /v1/config dos apps antigos: o operador liga tudo e ninguém escolheu convencional. */
  everySpace(): boolean {
    if (!this.everyServer) return false;
    for (const m of this.modes.values()) if (m === "classic") return false;
    return true;
  }

  /** O tipo de um servidor que o app ainda não conhece (acabou de ser criado ou de entrar). */
  defaultMode(): SpaceMode {
    return this.everyServer ? "space" : "classic";
  }

  /** Grava e só então vale. `changed: false` quando já era esse. */
  set(serverId: string, mode: SpaceMode, by: string, now: number): Promise<{ changed: boolean; from: SpaceMode }> {
    const prev = this.queue.get(serverId) ?? Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(async () => {
        const from = this.mode(serverId);
        if (from === mode) return { changed: false, from };
        await this.store.save({ _id: serverId, mode, by, at: now });
        this.modes.set(serverId, mode);
        return { changed: true, from };
      });
    this.queue.set(serverId, next);
    void next
      .finally(() => {
        if (this.queue.get(serverId) === next) this.queue.delete(serverId);
      })
      .catch(() => undefined);
    return next;
  }
}

export type ModeChangeResult =
  | { ok: true; mode: SpaceMode; changed: boolean; on_map: number }
  | { ok: false; status: number; error: "unknown_server" | "not_owner" | "not_available" | "store_unavailable" };

/**
 * A troca do tipo, na ordem que deixa a conversão suave:
 * 1. grava (falhou, nada muda);
 * 2. a chave da voz no Redis acompanha ANTES de alguém se mexer (quem sai do mapa já pode entrar
 *    na chamada convencional; quem vai para o mapa já não abre chamada convencional nova);
 * 3. virou convencional: cada pessoa sai do mapa pelo caminho normal e recebe o `space.mode`.
 * As conexões que só vigiam um servidor convencional são avisadas pelo gateway (virou Espaço).
 */
export class ModeService {
  readonly modes: ServerModes;
  private readonly cache: StoatCache;
  private readonly sync: () => Promise<void>;
  private readonly switchOff: (serverId: string, event: SpaceModeEvent) => Promise<number>;
  private readonly log: Log;
  private readonly now: () => number;

  constructor(deps: {
    modes: ServerModes;
    cache: StoatCache;
    /** A chave da voz (SpatialSwitch.sync); sem mídia, nada a fazer. */
    sync: () => Promise<void>;
    switchOff: (serverId: string, event: SpaceModeEvent) => Promise<number>;
    log: Log;
    now?: () => number;
  }) {
    this.modes = deps.modes;
    this.cache = deps.cache;
    this.sync = deps.sync;
    this.switchOff = deps.switchOff;
    this.log = deps.log;
    this.now = deps.now ?? Date.now;
  }

  async change(user: StoatUser, serverId: string, mode: SpaceMode): Promise<ModeChangeResult> {
    const server = this.cache.servers.get(serverId);
    if (!server) return { ok: false, status: 404, error: "unknown_server" };
    // Só o dono (o pedido: "pro owner do server mudar a configuração").
    if (server.owner !== user._id) return { ok: false, status: 403, error: "not_owner" };
    if (mode === "space" && !this.modes.available(serverId)) return { ok: false, status: 409, error: "not_available" };
    let r: { changed: boolean; from: SpaceMode };
    try {
      r = await this.modes.set(serverId, mode, user._id, this.now());
    } catch (err) {
      this.log.error("space mode not saved", { server: serverId, err: String(err) });
      return { ok: false, status: 503, error: "store_unavailable" };
    }
    if (!r.changed) return { ok: true, mode, changed: false, on_map: 0 };
    await this.sync().catch((err) => this.log.warn("voice switch sync failed", { server: serverId, err: String(err) }));
    let onMap = 0;
    if (mode === "classic") {
      const event: SpaceModeEvent = { v: 1, t: "space.mode", d: { server_id: serverId, mode } };
      onMap = await this.switchOff(serverId, event).catch((err) => {
        this.log.error("space shutdown failed", { server: serverId, err: String(err) });
        return 0;
      });
    }
    this.log.info("space mode changed", { server: serverId, by: user._id, from: r.from, to: mode, on_map: onMap });
    return { ok: true, mode, changed: true, on_map: onMap };
  }
}
