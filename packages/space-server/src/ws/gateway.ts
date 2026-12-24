import { randomUUID } from "node:crypto";
import http from "node:http";
import type { Duplex } from "node:stream";

import {
  Close,
  defaultPalette,
  MAX_FRAME_BYTES,
  parseCommand,
  ProfilePatch,
  type SpaceMode,
  SpaceModeBody,
  type SpaceModeEvent,
  TICK_HZ,
} from "@muchat/space-core";
import { parseRpgCommand } from "@muchat/space-core/game/ot/balance";
import { type WebSocket, WebSocketServer } from "ws";

import type { RpgService } from "../game/ot/service.ts";
import type { Log } from "../log.ts";
import type { NewsSource } from "../news/markdown.ts";
import type { StoatAuth, StoatMembers } from "../stoat/api.ts";
import type { StoatCache } from "../stoat/cache.ts";
import type { StoatUser } from "../stoat/types.ts";
import type { ModeChangeResult } from "../space/modes.ts";
import type { ProfileStore } from "../space/profiles.ts";
import type { SessionPort, SpaceRuntime, Viewer } from "../space/runtime.ts";
import type { TvCommand } from "../space/tv.ts";
import { TokenBucket } from "./ratelimit.ts";

const HELLO_TIMEOUT_MS = 5_000;
const REVALIDATE_MS = 5 * 60_000;
/** Without a successful revalidation for this long, the session ends. */
const REVALIDATE_GRACE_MS = 15 * 60_000;
const MAX_BUFFERED_BYTES = 1 << 20;

export interface RuntimeRegistry {
  /** Runtime of a Stoat server the bot knows, initialised; null when unknown. */
  get(serverId: string): Promise<SpaceRuntime | null>;
  all(): Iterable<SpaceRuntime>;
  /** Servers where the space is on (for the client's sidebar entry). */
  enabledServers(): string[];
  /** True when the space is on for every server (SPACE_ENABLED_SERVERS=*). */
  allEnabled?(): boolean;
}

export interface GatewayDeps {
  auth: StoatAuth;
  members: StoatMembers;
  cache: StoatCache;
  runtimes: RuntimeRegistry;
  profiles: ProfileStore;
  /** Browser origins allowed to open the socket (empty Origin is allowed: not a browser). */
  allowedOrigins: string[];
  log: Log;
  /** Readiness extras (bonfire up, store reachable). */
  ready?: () => Record<string, boolean>;
  /** Messages per second and burst per connection (default 20/40). */
  rateLimit?: { rate: number; burst: number };
  /** Idle game (docs/espaco/jogo/ot); without it every rpg command answers game_disabled. */
  rpg?: RpgService;
  /** Quadro de avisos (SPACE_NEWS_DIR); sem ele `GET /v1/news` responde um quadro vazio. */
  news?: NewsSource;
  /**
   * O tipo de cada servidor (29/11/2026): Espaço ou convencional, escolhido pelo dono. Sem ele (testes
   * antigos), o tipo é o do operador (`runtimes.enabledServers`) e ninguém troca.
   */
  modes?: ModePort;
  /**
   * Os servidores da pessoa, numa consulta só (o banco do Stoat, só leitura). Sem ele, o /v1/config
   * pergunta servidor por servidor (até 200), como antes. null: não deu agora.
   */
  serversOf?: (userId: string) => Promise<string[] | null>;
}

/** O que o gateway precisa do tipo dos servidores (space/modes.ts). */
export interface ModePort {
  mode(serverId: string): SpaceMode;
  everySpace(): boolean;
  defaultMode(): SpaceMode;
  change(user: StoatUser, serverId: string, mode: SpaceMode): Promise<ModeChangeResult>;
}

class Session implements SessionPort {
  readonly id = randomUUID();
  viewer!: Viewer;
  runtime: SpaceRuntime | null = null;
  /** `observe`: watch-only (sidebar presence), no avatar. */
  mode: "play" | "observe" = "play";
  /**
   * Servidor convencional que esta conexão só vigia (29/11/2026): sem espaço, ela existe para o
   * `space.mode` chegar na hora em que o dono o transforma em Espaço.
   */
  watching: string | null = null;
  token = "";
  lastAuthOk = Date.now();
  /** Close code we sent, if we closed it. */
  closedWith: number | null = null;
  private sv = 0;
  readonly bucket: TokenBucket;
  readonly ws: WebSocket;

  constructor(ws: WebSocket, rate?: { rate: number; burst: number }) {
    this.ws = ws;
    this.bucket = new TokenBucket(rate?.rate, rate?.burst);
  }

  send(event: Record<string, unknown>): void {
    if (this.ws.readyState !== this.ws.OPEN) return;
    if (this.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      // A client that cannot keep up is dropped instead of growing our memory.
      this.ws.close(1013, "slow consumer");
      return;
    }
    this.ws.send(JSON.stringify({ ...event, sv: ++this.sv }));
  }

  close(code: number, reason: string): void {
    this.closedWith ??= code;
    if (this.ws.readyState === this.ws.OPEN || this.ws.readyState === this.ws.CONNECTING) this.ws.close(code, reason);
  }
}

/** O endereço do pedido; null quando nem URL é (`//`): `new URL` lança, e aqui ninguém pegaria. */
function requestUrl(req: http.IncomingMessage): URL | null {
  try {
    return new URL(req.url ?? "/", "http://space");
  } catch {
    return null;
  }
}

/**
 * Recusa um upgrade e fecha de vez. Só o `end` deixaria a conexão aberta com quem manda bytes a mais:
 * depois do `upgrade` ninguém mais lê o socket.
 */
function refuse(socket: Duplex, status: string): void {
  socket.once("finish", () => socket.destroy());
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
}

/**
 * HTTP + WebSocket front of the space server (`/_muchat/space` in Caddy, which
 * strips the prefix). Authentication is the first message (`hello` with the
 * Stoat session token), never the URL.
 */
export class Gateway {
  readonly server: http.Server;
  private readonly wss: WebSocketServer;
  private readonly deps: GatewayDeps;
  private readonly sessions = new Set<Session>();
  /** Conexões que vigiam um servidor convencional, por servidor. */
  private readonly watchers = new Map<string, Set<Session>>();
  private tickTimer: ReturnType<typeof setInterval> | undefined;
  private revalidateTimer: ReturnType<typeof setInterval> | undefined;

  constructor(deps: GatewayDeps) {
    this.deps = deps;
    this.server = http.createServer((req, res) => void this.http(req, res));
    this.server.headersTimeout = 10_000;
    this.server.requestTimeout = 15_000;
    this.wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES, perMessageDeflate: false });
    this.server.on("upgrade", (req, socket, head) => {
      // O Node tira o tratador de erro dele antes deste evento: sem este, um reset derruba o processo.
      socket.on("error", () => socket.destroy());
      const url = requestUrl(req);
      if (!url) return refuse(socket, "400 Bad Request");
      if (url.pathname !== "/v1/ws") return refuse(socket, "404 Not Found");
      const origin = req.headers.origin;
      if (origin && !this.deps.allowedOrigins.includes(origin)) return refuse(socket, "403 Forbidden");
      this.wss.handleUpgrade(req, socket, head, (ws) => this.connection(ws));
    });
  }

  listen(port: number, host = "0.0.0.0"): Promise<void> {
    this.tickTimer = setInterval(() => {
      for (const rt of this.deps.runtimes.all()) rt.tick();
    }, 1000 / TICK_HZ);
    this.revalidateTimer = setInterval(() => void this.revalidate(), REVALIDATE_MS);
    this.revalidateTimer.unref?.();
    return new Promise((resolve) => this.server.listen(port, host, resolve));
  }

  get address(): { port: number } {
    const a = this.server.address();
    return { port: typeof a === "object" && a ? a.port : 0 };
  }

  async close(): Promise<void> {
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.revalidateTimer) clearInterval(this.revalidateTimer);
    for (const s of this.sessions) s.close(Close.ShuttingDown, "shutting down");
    this.wss.close();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private connection(ws: WebSocket) {
    const s = new Session(ws, this.deps.rateLimit);
    this.sessions.add(s);
    const helloTimer = setTimeout(() => s.close(Close.Protocol, "hello expected"), HELLO_TIMEOUT_MS);
    let busy = false;
    ws.on("message", (raw, isBinary) => {
      if (isBinary) return s.close(Close.Protocol, "text frames only");
      const verdict = s.bucket.take();
      if (verdict === "abuse") return s.close(Close.RateLimited, "rate limited");
      if (verdict === "drop") return s.send({ v: 1, t: "error", d: { code: "rate_limited" } });
      const text = String(raw);
      if (s.watching) {
        // Vigia de servidor convencional: só o ping; o resto não se aplica sem espaço.
        const cmd = parseCommand(text);
        if (cmd.ok && cmd.cmd.t === "ping")
          return s.send({ v: 1, t: "pong", re: cmd.cmd.id, d: { server_ms: Date.now() } });
        const re = cmd.ok && "id" in cmd.cmd ? cmd.cmd.id : undefined;
        return s.send({ v: 1, t: "error", re, d: { code: "not_allowed" } });
      }
      // Idle game (docs/espaco/jogo/ot): its commands live outside the map's protocol. The
      // cheap substring test keeps the map's frames on their usual path; a frame that only
      // mentions "rpg." in a text falls back below.
      const rpg = text.includes('"rpg.') ? parseRpgCommand(text) : null;
      if (rpg) {
        if (!s.runtime) return s.close(Close.Protocol, "hello expected");
        // With the id the app gets the refusal now, not a 10 s timeout and a generic error.
        if (!rpg.ok) return s.send({ v: 1, t: "error", ...(rpg.id ? { re: rpg.id } : {}), d: { code: "invalid_message" } });
        const re = rpg.cmd.id;
        if (s.mode === "observe") return s.send({ v: 1, t: "error", re, d: { code: "not_allowed" } });
        if (!this.deps.rpg) return s.send({ v: 1, t: "error", re, d: { code: "game_disabled" } });
        return this.deps.rpg.handle(s, s.runtime, rpg.cmd);
      }
      const parsed = parseCommand(text);
      if (!parsed.ok) {
        if (!s.runtime) return s.close(Close.Protocol, parsed.error);
        return s.send({ v: 1, t: "error", d: { code: "invalid_message" } });
      }
      const cmd = parsed.cmd;
      if (!s.runtime) {
        if (cmd.t !== "hello" || busy) return s.close(Close.Protocol, "hello expected");
        busy = true;
        void this.hello(s, cmd.id, cmd.d.session_token, cmd.d.server_id, cmd.d.mode ?? "play").finally(() => {
          busy = false;
          clearTimeout(helloTimer);
        });
        return;
      }
      // A moderator moves someone to a room from the sidebar (its session is watch-only) or the map.
      if (cmd.t === "member.move") return s.runtime.moveMember(s, cmd.id, cmd.d.user_id, cmd.d.room_id);
      if (s.mode === "observe") {
        // A watch-only session reads presence; it never acts in the space (moving someone, above,
        // is the one moderation it may do: it needs no avatar).
        if (cmd.t === "ping") return s.send({ v: 1, t: "pong", re: cmd.id, d: { server_ms: Date.now() } });
        return s.send({ v: 1, t: "error", re: "id" in cmd ? cmd.id : undefined, d: { code: "not_allowed" } });
      }
      switch (cmd.t) {
        case "hello":
          return s.send({ v: 1, t: "error", re: cmd.id, d: { code: "invalid_message" } });
        case "avatar.move":
          return s.runtime.move(s, { seq: cmd.seq, ...cmd.d });
        case "presence.idle":
          return s.runtime.setIdle(s, cmd.d.idle);
        case "ping":
          // The server clock rides on every pong: the TV syncs against it.
          return s.send({ v: 1, t: "pong", re: cmd.id, d: { server_ms: Date.now() } });
        case "media.session.request":
          if (!s.runtime.requestMedia(s)) s.send({ v: 1, t: "error", re: cmd.id, d: { code: "rate_limited" } });
          return;
        case "media.state.report":
          return s.runtime.reportVoice(s, cmd.d);
        case "tv.load":
        case "tv.play":
        case "tv.pause":
        case "tv.seek":
        case "tv.stop":
        case "tv.ended":
          return s.runtime.tvCommand(s, cmd.id, { t: cmd.t, ...cmd.d } as TvCommand);
        case "screen.stop":
          return void s.runtime.stopScreen(s, cmd.id, cmd.d.user_id).catch((err) => {
            this.deps.log.error("screen stop failed", { err: String(err) });
            s.send({ v: 1, t: "error", re: cmd.id, d: { code: "internal" } });
          });
        case "decor.place":
          return s.runtime.decorCommand(s, cmd.id, { kind: "place", item: cmd.d });
        case "decor.update":
          return s.runtime.decorCommand(s, cmd.id, { kind: "update", item: cmd.d });
        case "decor.remove":
          return s.runtime.decorCommand(s, cmd.id, { kind: "remove", id: cmd.d.id });
        case "decor.floor":
          return s.runtime.decorCommand(s, cmd.id, { kind: "floor", zone: cmd.d.zone, floor: cmd.d.floor });
        case "decor.settings":
          return s.runtime.decorCommand(s, cmd.id, { kind: "settings", settings: cmd.d });
        case "avatar.teleport":
          return s.runtime.teleport(s, cmd.id, cmd.d.id);
      }
    });
    ws.on("close", () => {
      clearTimeout(helloTimer);
      this.sessions.delete(s);
      if (s.watching) {
        const set = this.watchers.get(s.watching);
        set?.delete(s);
        if (set && set.size === 0) this.watchers.delete(s.watching);
        return;
      }
      if (!s.runtime) return;
      if (s.mode === "observe") return s.runtime.unobserve(s);
      // Session ended or membership gone: no reconnect grace, media ends now.
      if (s.closedWith === Close.Unauthenticated || s.closedWith === Close.NotMember) {
        if (s.runtime.sessionOf(s.viewer.user._id) === s) s.runtime.evict(s.viewer.user._id);
        return;
      }
      s.runtime.leave(s);
    });
    ws.on("error", () => ws.terminate());
  }

  private async hello(s: Session, id: string, token: string, serverId: string, mode: "play" | "observe") {
    const auth = await this.deps.auth.me(token);
    if (auth.kind === "invalid") return s.close(Close.Unauthenticated, "invalid session");
    if (auth.kind === "unavailable") return s.close(Close.ShuttingDown, "stoat unavailable");
    const member = await this.memberOrNull(serverId, auth.user);
    if (member === "unavailable") return s.close(Close.ShuttingDown, "stoat unavailable");
    if (!member) return s.close(Close.NotMember, "not a member");
    const runtime = await this.deps.runtimes.get(serverId).catch((err) => {
      this.deps.log.error("runtime init failed", { server: serverId, err: String(err) });
      return null;
    });
    if (!runtime) {
      // Servidor convencional (29/11/2026): quem só olha (a barra lateral, a chamada de voz) fica
      // vigiando, para saber na hora se o dono o transformar em Espaço. Ninguém entra no mapa.
      const modes = this.deps.modes;
      if (mode === "observe" && modes && this.deps.cache.servers.has(serverId) && modes.mode(serverId) === "classic") {
        if (s.ws.readyState !== s.ws.OPEN) return;
        s.viewer = { user: auth.user, member };
        s.token = token;
        s.lastAuthOk = Date.now();
        s.mode = "observe";
        s.watching = serverId;
        let set = this.watchers.get(serverId);
        if (!set) this.watchers.set(serverId, (set = new Set()));
        set.add(s);
        // Só o hello.ok: o `space.mode` é aviso de troca (o app reage a ele) e sai só quando o dono troca.
        s.send({ v: 1, t: "hello.ok", re: id, d: { user_id: auth.user._id, protocol: 1, mode: "observe" } });
        return;
      }
      return s.close(Close.NotMember, "unknown server");
    }
    if (s.ws.readyState !== s.ws.OPEN) return; // left while we were checking
    // Virou convencional enquanto a entrada era conferida: o espaço já fechou.
    if (this.deps.modes && this.deps.modes.mode(serverId) === "classic") return s.close(Close.ModeChanged, "space off");
    s.viewer = { user: auth.user, member };
    s.token = token;
    s.lastAuthOk = Date.now();
    if (mode === "observe") {
      // Watch-only: never replaces the person's map session, never an avatar.
      s.mode = "observe";
      s.runtime = runtime;
      s.send({ v: 1, t: "hello.ok", re: id, d: { user_id: auth.user._id, protocol: 1, mode: "observe" } });
      runtime.observe(s);
      return;
    }
    // One session per person per space: the newest wins.
    const old = runtime.sessionOf(auth.user._id);
    if (old && old !== s) {
      old.send({ v: 1, t: "session.replaced", d: {} });
      old.close(Close.Replaced, "opened elsewhere");
    }
    s.runtime = runtime;
    // A profile store hiccup must not keep anyone out: default look then.
    // In parallel: after a restart, a surviving media lease puts the person
    // back in their room (prepareJoin bounds its own wait).
    const [profile] = await Promise.all([
      Promise.race([
        this.deps.profiles.get(auth.user._id),
        new Promise<null>((r) => setTimeout(() => r(null), 1_500)),
      ]).catch(() => null),
      runtime.prepareJoin(s.viewer).catch((err) => {
        this.deps.log.warn("media recovery skipped", { server: serverId, user: auth.user._id, err: String(err) });
      }),
    ]);
    if (s.ws.readyState !== s.ws.OPEN) return;
    s.send({ v: 1, t: "hello.ok", re: id, d: { user_id: auth.user._id, protocol: 1 } });
    runtime.join(s, profile?.look ?? { palette: defaultPalette(auth.user._id) });
    this.deps.log.info("space join", { server: serverId, user: auth.user._id, session: s.id });
  }

  /**
   * O tipo de um servidor mudou (29/11/2026): quem só vigiava o servidor convencional recebe o
   * `space.mode` e a conexão fecha (o app abre a do Espaço). O mapa e a barra lateral de um servidor
   * que virou convencional já foram avisados pelo próprio espaço (runtime.shutdown).
   */
  private notifyMode(serverId: string, mode: SpaceMode) {
    const set = this.watchers.get(serverId);
    if (!set) return;
    this.watchers.delete(serverId);
    const event: SpaceModeEvent = { v: 1, t: "space.mode", d: { server_id: serverId, mode } };
    for (const s of set) {
      s.send(event);
      s.close(Close.ModeChanged, "mode changed");
    }
  }

  /** Os servidores da pessoa que o espaço conhece (no máximo 1000), para o /v1/config. */
  private async serversOfUser(user: StoatUser): Promise<string[]> {
    const known = this.deps.cache.servers;
    const listed = this.deps.serversOf ? await this.deps.serversOf(user._id).catch(() => null) : null;
    if (listed) return listed.filter((id) => known.has(id)).slice(0, 1000);
    // Sem a consulta pronta (testes) ou com ela fora: membro a membro, em lotes, até 200.
    const ids = [...known.keys()].slice(0, 200);
    const mine: string[] = [];
    for (let i = 0; i < ids.length; i += 8) {
      const batch = ids.slice(i, i + 8);
      const res = await Promise.all(batch.map((id) => this.memberOrNull(id, user)));
      res.forEach((m, k) => {
        if (m && m !== "unavailable") mine.push(batch[k]!);
      });
    }
    return mine;
  }

  /** Owners and privileged users are members by definition. */
  private async memberOrNull(serverId: string, user: StoatUser) {
    const res = await this.deps.members.member(serverId, user._id);
    if (res.kind === "ok") return res.member;
    if (res.kind === "unavailable") return "unavailable" as const;
    const server = this.deps.cache.servers.get(serverId);
    if (server && (server.owner === user._id || user.privileged)) {
      return { _id: { server: serverId, user: user._id }, roles: [] };
    }
    return null;
  }

  private async revalidate() {
    const now = Date.now();
    for (const s of this.sessions) {
      if (!s.runtime && !s.watching) continue;
      const res = await this.deps.auth.me(s.token);
      if (res.kind === "ok") s.lastAuthOk = now;
      else if (res.kind === "invalid") s.close(Close.Unauthenticated, "session ended");
      else if (now - s.lastAuthOk > REVALIDATE_GRACE_MS) s.close(Close.ShuttingDown, "cannot revalidate");
    }
  }

  private async http(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = requestUrl(req);
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    };
    if (!url) return json(400, { error: "bad_request" });
    try {
      if (req.method === "GET" && url.pathname === "/health/live") return json(200, { ok: true });
      if (req.method === "GET" && url.pathname === "/health/ready") {
        const extra = this.deps.ready?.() ?? {};
        const ok = this.deps.cache.ready && Object.values(extra).every(Boolean);
        return json(ok ? 200 : 503, { ok, stoat_cache: this.deps.cache.ready, ...extra });
      }
      // Everything below needs a Stoat session.
      const token = req.headers["x-session-token"];
      if (typeof token !== "string" || token.length < 16 || token.length > 256) return json(401, { error: "unauthenticated" });
      const auth = await this.deps.auth.me(token);
      if (auth.kind === "invalid") return json(401, { error: "unauthenticated" });
      if (auth.kind === "unavailable") return json(503, { error: "stoat_unavailable" });
      const user = auth.user;

      if (url.pathname === "/v1/config" && req.method === "GET") {
        // The list of every enabled server is nobody else's business (audit
        // 16/11/2026): "all" when the space is on everywhere, otherwise only
        // the servers this person is a member of.
        // `servers` stays for clients older than `all` (a deploy does not
        // reload open apps); member lookups are cached (60 s) and bounded.
        // Desde 29/11/2026 cada servidor tem tipo: `servers` são os da pessoa
        // que são Espaço, `classic` os convencionais, e `default` o tipo de um
        // servidor que o app ainda não conhece (recém-criado). `all` só vale
        // enquanto ninguém escolheu convencional (os apps antigos o usam).
        const mine = await this.serversOfUser(user);
        const modes = this.deps.modes;
        const enabled = modes ? null : new Set(this.deps.runtimes.enabledServers());
        const spaceOn = (id: string) => (modes ? modes.mode(id) === "space" : enabled!.has(id));
        const all = modes ? modes.everySpace() : Boolean(this.deps.runtimes.allEnabled?.());
        return json(200, {
          protocol: 1,
          all,
          servers: mine.filter(spaceOn),
          classic: mine.filter((id) => !spaceOn(id)),
          default: modes ? modes.defaultMode() : all ? "space" : "classic",
        });
      }
      const modeRoute = /^\/v1\/spaces\/([0-9A-HJKMNP-TV-Z]{26})\/mode$/.exec(url.pathname);
      if (modeRoute) {
        // O dono troca o tipo do servidor (29/11/2026). Quem não é dono: 403; sem a peça dos tipos: 404.
        if (req.method !== "PUT") return json(405, { error: "method_not_allowed" });
        const modes = this.deps.modes;
        if (!modes) return json(404, { error: "not_found" });
        const raw = await readBody(req, 256);
        if (raw === null) return json(413, { error: "too_large" }, { connection: "close" });
        let body: unknown;
        try {
          body = JSON.parse(raw);
        } catch {
          return json(400, { error: "invalid_json" });
        }
        const parsed = SpaceModeBody.safeParse(body);
        if (!parsed.success) return json(400, { error: "invalid_message" });
        const serverId = modeRoute[1]!;
        const r = await modes.change(user, serverId, parsed.data.mode);
        if (!r.ok) return json(r.status, { error: r.error });
        if (r.changed) this.notifyMode(serverId, r.mode);
        return json(200, { mode: r.mode, changed: r.changed });
      }
      if (url.pathname === "/v1/me/profile") {
        if (req.method === "GET") return json(200, await this.deps.profiles.get(user._id));
        if (req.method === "PUT") {
          const raw = await readBody(req, 2_048);
          if (raw === null) return json(413, { error: "too_large" }, { connection: "close" });
          let body: unknown;
          try {
            body = JSON.parse(raw);
          } catch {
            return json(400, { error: "invalid_json" });
          }
          const patch = ProfilePatch.safeParse(body);
          if (!patch.success) return json(400, { error: "invalid_message" });
          const profile = await this.deps.profiles.patch(user._id, patch.data);
          if (patch.data.look) for (const rt of this.deps.runtimes.all()) rt.updateLook(user._id, profile.look);
          return json(200, profile);
        }
        return json(405, { error: "method" });
      }
      if (url.pathname === "/v1/news") {
        // O quadro de avisos é o mesmo para todo mundo (as notas são públicas); a sessão é
        // a mesma exigência das outras rotas. O cache fica na fonte.
        if (req.method !== "GET") return json(405, { error: "method" });
        if (!this.deps.news) return json(200, { items: [], url: null });
        try {
          return json(200, await this.deps.news.get());
        } catch (err) {
          this.deps.log.warn("news unavailable", { err: String(err) });
          return json(503, { error: "news_unavailable" });
        }
      }
      const m = /^\/v1\/spaces\/([0-9A-HJKMNP-TV-Z]{26})\/(layout\/([0-9a-f]{8})|decor)$/.exec(url.pathname);
      if (!m || req.method !== "GET") return json(404, { error: "not_found" });
      const [, serverId, what, fingerprint] = m as unknown as [string, string, string, string | undefined];
      const member = await this.memberOrNull(serverId, user);
      if (member === "unavailable") return json(503, { error: "stoat_unavailable" });
      if (!member) return json(403, { error: "not_member" });
      const runtime = await this.deps.runtimes.get(serverId).catch(() => null);
      if (!runtime) return json(404, { error: "not_found" });
      if (what === "decor") {
        // Filtered per person (ADR 0008): nothing from rooms they cannot view,
        // no configuration of objects they may not use. Changes: no caching.
        return json(200, runtime.decorWireFor({ user, member }));
      }
      if (runtime.layoutFingerprint !== fingerprint) return json(404, { error: "stale_layout" });
      // Same geometry for every member; the wire map carries no room or wing
      // names (runtime.ts): those come per viewer in the snapshot.
      return json(200, runtime.layoutWire, { "cache-control": "private, max-age=31536000, immutable" });
    } catch (err) {
      this.deps.log.error("http handler failed", { path: url.pathname, err: String(err) });
      if (!res.headersSent) json(500, { error: "internal" });
    }
  }
}

/** Reads a request body up to `limit` bytes; null when larger. */
function readBody(req: http.IncomingMessage, limit: number): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        // Answer 413 right away; the rest is discarded and the response closes the connection.
        if (!tooLarge) resolve(null);
        tooLarge = true;
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!tooLarge) resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", reject);
  });
}
