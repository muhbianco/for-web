import { Close } from "@muchat/space-core";

export type ConnStatus =
  | "connecting"
  | "online"
  | "reconnecting"
  | "replaced" // another tab or device took over (4001)
  | "unauthenticated" // session invalid (4401)
  | "not_member" // not a member of this server (4403)
  | "mode_changed" // o dono trocou o tipo do servidor (4410): o app abre o que ele é agora
  | "closed";

type ModeListener = (serverId: string, mode: "space" | "classic") => void;
const modeListeners = new Set<ModeListener>();

/**
 * O tipo de um servidor mudou agora (29/11/2026: Espaço ⇄ convencional). Chega por qualquer conexão
 * com o servidor do Espaço (o mapa, a barra lateral, o vigia de um servidor convencional); o app
 * decide o que fazer (sair do mapa, ir para a sala, refazer a chamada). Devolve o cancelamento.
 */
export function onSpaceMode(fn: ModeListener): () => void {
  modeListeners.add(fn);
  return () => modeListeners.delete(fn);
}

function emitMode(event: Record<string, unknown>) {
  const d = event.d as { server_id?: unknown; mode?: unknown } | undefined;
  if (typeof d?.server_id !== "string" || (d.mode !== "space" && d.mode !== "classic")) return;
  for (const fn of [...modeListeners]) {
    try {
      fn(d.server_id, d.mode);
    } catch (err) {
      console.error("[space] mode listener failed", err);
    }
  }
}

export interface ConnectionOptions {
  /** Origin of the chat, e.g. https://chat.muhbianco.com.br (or the dev page origin). */
  baseUrl: string;
  sessionToken: string;
  serverId: string;
  client: "web" | "desktop" | "android";
  /** `observe`: watch-only (the sidebar's presence), no avatar (ADR 0008). */
  mode?: "play" | "observe";
  onEvent: (event: Record<string, unknown>) => void;
  onStatus: (status: ConnStatus) => void;
  /** Each pong: when the ping left, when the pong came (local ms) and the server's clock (TV sync). */
  onClock?: (sentMs: number, receivedMs: number, serverMs: number) => void;
  /** Injected in tests. */
  socketFactory?: (url: string) => WebSocket;
}

const FINAL: Record<number, ConnStatus> = {
  [Close.Unauthenticated]: "unauthenticated",
  [Close.NotMember]: "not_member",
  [Close.Replaced]: "replaced",
  [Close.ModeChanged]: "mode_changed",
};

/**
 * WebSocket to the space server. The session token goes in the first message,
 * never in the URL. Reconnects with backoff + jitter, except on final closes
 * (invalid session, not a member, replaced by another tab).
 */
export class SpaceConnection {
  private ws: WebSocket | null = null;
  private stopped = false;
  private backoffMs = 1_000;
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private ids = 0;
  /**
   * The server drops a command whose id it applied a moment ago (a resend after a reconnect). Each
   * page load starts counting again, so the count alone would repeat the ids of the last one.
   */
  private readonly origin = Math.random().toString(36).slice(2, 10);
  private readonly opts: ConnectionOptions;

  constructor(opts: ConnectionOptions) {
    this.opts = opts;
  }

  start() {
    this.stopped = false;
    this.open("connecting");
  }

  stop() {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.ws?.close(1000);
    this.opts.onStatus("closed");
  }

  /** Reopen after "replaced" when the person chooses "usar aqui". */
  takeOver() {
    this.stopped = false;
    this.open("connecting");
  }

  send(obj: Record<string, unknown>) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj));
  }

  nextId(): string {
    return `${this.origin}-${++this.ids}`;
  }

  private readonly pingSent = new Map<string, number>();

  /** A ping whose pong measures the server's clock. */
  ping() {
    const id = this.nextId();
    this.pingSent.set(id, Date.now());
    if (this.pingSent.size > 32) this.pingSent.delete(this.pingSent.keys().next().value!);
    this.send({ v: 1, t: "ping", id });
  }

  /** A few pings in a row (the TV wants the clock right away). */
  probeClock(count = 5, gapMs = 120) {
    for (let i = 0; i < count; i++) setTimeout(() => this.ping(), i * gapMs);
  }

  private open(status: ConnStatus) {
    this.opts.onStatus(status);
    const url = new URL("/_muchat/space/v1/ws", this.opts.baseUrl);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const ws = this.opts.socketFactory ? this.opts.socketFactory(url.toString()) : new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          v: 1,
          t: "hello",
          id: this.nextId(),
          d: {
            session_token: this.opts.sessionToken,
            server_id: this.opts.serverId,
            client: this.opts.client,
            ...(this.opts.mode === "observe" ? { mode: "observe" } : {}),
          },
        }),
      );
      this.pingTimer = setInterval(() => this.ping(), 20_000);
    };
    ws.onmessage = (msg) => {
      let event: Record<string, unknown>;
      try {
        event = JSON.parse(String(msg.data));
      } catch {
        return;
      }
      if (event.t === "pong" && typeof event.re === "string") {
        const sent = this.pingSent.get(event.re);
        this.pingSent.delete(event.re);
        const serverMs = (event.d as { server_ms?: unknown } | undefined)?.server_ms;
        if (sent !== undefined && typeof serverMs === "number") this.opts.onClock?.(sent, Date.now(), serverMs);
      }
      if (event.t === "space.mode") emitMode(event);
      const ready = this.opts.mode === "observe" ? event.t === "hello.ok" : event.t === "space.snapshot";
      if (ready) {
        this.backoffMs = 1_000;
        this.opts.onStatus("online");
      }
      this.opts.onEvent(event);
    };
    ws.onclose = (ev) => {
      if (this.pingTimer) clearInterval(this.pingTimer);
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.stopped) return;
      const final = FINAL[ev.code];
      if (final) {
        this.stopped = true;
        this.opts.onStatus(final);
        return;
      }
      const delay = Math.round(this.backoffMs * (0.5 + Math.random()));
      this.backoffMs = Math.min(this.backoffMs * 2, 30_000);
      this.opts.onStatus("reconnecting");
      this.retryTimer = setTimeout(() => this.open("reconnecting"), delay);
    };
  }
}
