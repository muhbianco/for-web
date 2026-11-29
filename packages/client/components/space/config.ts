import { createSignal } from "solid-js";

import type { Client } from "stoat.js";

/**
 * Which Stoat servers have the space switched on (Muchat Espaço, ADR 0006).
 *
 * Asked to the space service once per session. Any failure — service not
 * deployed yet, offline, another instance — means "none": the sidebar then
 * looks exactly like before. Never the other way round.
 *
 * Desde 29/11/2026 cada servidor tem tipo (pedido do dono): Espaço com avatares
 * ou convencional, só voz e texto, escolhido na criação e trocado pelo dono na
 * Visão geral. O serviço responde os servidores da pessoa de cada tipo e o tipo
 * de um servidor que o app ainda não conhece (recém-criado); a troca feita aqui
 * ou avisada ao vivo (`space.mode`) vale na hora, antes da próxima leitura.
 */
export const SPACE_PREFIX = "/_muchat/space/v1";

export type ServerMode = "space" | "classic";

const [servers, setServers] = createSignal<ReadonlySet<string>>(new Set());
const [classic, setClassic] = createSignal<ReadonlySet<string>>(new Set());
/** O tipo de um servidor fora das duas listas; sem resposta do serviço, nenhum é Espaço. */
const [fallback, setFallback] = createSignal<ServerMode>("classic");
/** Trocas que este app já sabe e a leitura ainda não trouxe (o dono trocou, o aviso chegou). */
const [local, setLocal] = createSignal<
  ReadonlyMap<string, { mode: ServerMode; at: number }>
>(new Map());
let pending: Promise<void> | null = null;
let loadedAt = 0;
let loadedOnce = false;
let unknownAskedAt = 0;
const REFRESH_MS = 10 * 60_000;
/** Um servidor desconhecido pede a lista de novo no máximo a cada tanto. */
const UNKNOWN_RETRY_MS = 5_000;

export function isSpaceServer(serverId: string): boolean {
  return serverMode(serverId) === "space";
}

export function serverMode(serverId: string): ServerMode {
  const mine = local().get(serverId);
  if (mine) return mine.mode;
  if (servers().has(serverId)) return "space";
  if (classic().has(serverId)) return "classic";
  return fallback();
}

/** O app já sabe o tipo deste servidor (está numa das listas ou foi trocado aqui). */
export function knownServer(serverId: string): boolean {
  return (
    local().has(serverId) || servers().has(serverId) || classic().has(serverId)
  );
}

/** O tipo mudou agora (a troca do dono, o aviso ao vivo): vale até a leitura seguinte confirmar. */
export function setServerMode(serverId: string, mode: ServerMode) {
  const next = new Map(local());
  next.set(serverId, { mode, at: Date.now() });
  setLocal(next);
}

/** Session token of a signed-in person (never of a bot). */
export function sessionToken(client: Client): string | null {
  const [key, value] = client.authenticationHeader;
  return key === "X-Session-Token" ? value : null;
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : [];

export function refreshSpaceConfig(
  client: Client,
  opts: { force?: boolean } = {},
): Promise<void> {
  if (pending) {
    // Uma leitura já saiu antes da troca: depois dela, outra (a que vale).
    return opts.force
      ? pending.then(() => refreshSpaceConfig(client, { force: true }))
      : pending;
  }
  if (!opts.force && Date.now() - loadedAt < REFRESH_MS)
    return Promise.resolve();
  const token = sessionToken(client);
  if (!token) return Promise.resolve();
  const startedAt = Date.now();
  pending = (async () => {
    try {
      const res = await fetch(`${SPACE_PREFIX}/config`, {
        headers: { Accept: "application/json", "X-Session-Token": token },
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) throw new Error(`config ${res.status}`);
      const body = (await res.json()) as {
        all?: unknown;
        servers?: unknown;
        classic?: unknown;
        default?: unknown;
      } | null;
      setServers(new Set(strings(body?.servers)));
      setClassic(new Set(strings(body?.classic)));
      // Serviço de antes dos tipos: só `all` diz se o servidor desconhecido é Espaço.
      setFallback(
        body?.default === "space" || body?.default === "classic"
          ? body.default
          : body?.all === true
            ? "space"
            : "classic",
      );
      // O que a leitura já traz deixa de precisar da troca local (a de depois fica).
      const kept = new Map([...local()].filter(([, v]) => v.at > startedAt));
      setLocal(kept);
      loadedOnce = true;
    } catch {
      // Sem resposta: a última leitura boa continua valendo; nunca houve uma, nenhum é Espaço.
      if (!loadedOnce) {
        setServers(new Set<string>());
        setClassic(new Set<string>());
        setFallback("classic");
      }
    } finally {
      loadedAt = Date.now();
      pending = null;
    }
  })();
  return pending;
}

/**
 * Um servidor que o app ainda não conhece (acabou de entrar, foi criado em outro aparelho): pede a
 * lista de novo, sem martelar o serviço.
 */
export function ensureKnownServer(client: Client, serverId: string) {
  if (knownServer(serverId) || pending) return;
  if (Date.now() - unknownAskedAt < UNKNOWN_RETRY_MS) return;
  unknownAskedAt = Date.now();
  void refreshSpaceConfig(client, { force: true });
}

export type PutModeResult =
  | { ok: true; changed: boolean }
  | { ok: false; error: string };

/**
 * O dono troca o tipo do servidor (a criação e a Visão geral). O servidor recém-criado pode levar
 * um instante para o serviço do Espaço conhecer: `unknown_server` tenta de novo por alguns segundos.
 */
export async function putServerMode(
  client: Client,
  serverId: string,
  mode: ServerMode,
): Promise<PutModeResult> {
  const token = sessionToken(client);
  if (!token) return { ok: false, error: "unauthenticated" };
  let last = "unavailable";
  for (let attempt = 0; attempt < 6; attempt++) {
    if (attempt > 0)
      await new Promise((r) => setTimeout(r, 400 + attempt * 400));
    try {
      const res = await fetch(`${SPACE_PREFIX}/spaces/${serverId}/mode`, {
        method: "PUT",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Session-Token": token,
        },
        body: JSON.stringify({ mode }),
        signal: AbortSignal.timeout(10_000),
      });
      const body = (await res.json().catch(() => null)) as {
        error?: unknown;
        changed?: unknown;
      } | null;
      if (res.ok) {
        setServerMode(serverId, mode);
        return { ok: true, changed: body?.changed === true };
      }
      last =
        typeof body?.error === "string" ? body.error : `http_${res.status}`;
      // Só o servidor recém-criado vale esperar; o resto é a resposta final.
      if (last !== "unknown_server" && res.status < 500) break;
    } catch {
      last = "unavailable";
    }
  }
  return { ok: false, error: last };
}

/**
 * O que o mapa (carregado só quando abre: pixi e companhia ficam fora do pacote principal) mostra ao
 * resto do app: a sala com áudio de cada servidor e o fechamento do espaço guardado.
 */
export interface SpaceSessions {
  roomWithAudio(serverId: string): string | null;
  close(serverId: string): void;
}
let sessionsHook: SpaceSessions | null = null;

export function registerSpaceSessions(hook: SpaceSessions) {
  sessionsHook = hook;
}

/** null enquanto o mapa nunca abriu (então não há espaço guardado nem sala com áudio). */
export function spaceSessions(): SpaceSessions | null {
  return sessionsHook;
}

/** Which shell we run in, for the space server's logs and limits. */
export function clientKind(): "web" | "desktop" | "android" {
  if (window.MuchatNative) return "android";
  if (window.native) return "desktop";
  return "web";
}
