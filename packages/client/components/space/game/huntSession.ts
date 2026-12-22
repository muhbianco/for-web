import type { RunState } from "@muchat/space-client";
import type { DungeonRun } from "@muchat/space-client/game";

import type { HuntIntent } from "./huntActions";

/** `window.native.idleHunt`, as the desktop app exposes it. `screens` is the version it speaks. */
export interface NativeHunt {
  screens?: number;
  open(options?: { quiet: boolean }): Promise<boolean>;
  close(): void;
  onState(fn: (state: "ready" | "closed" | "error") => void): () => void;
  push(snapshot: {
    v: 1;
    seq: number;
    /** Null while the group still prepares: the window waits with the start on screen. */
    run: DungeonRun | null;
    frame: RunState["frame"];
    fresh: RunState["fresh"];
    end: string | null;
    me: string | null;
    reducedMotion: boolean;
    /** What the page works out about this moment, ready to be drawn (huntRun.ts). */
    hud?: object;
  }): void;
  send?(message: Record<string, unknown>): Promise<boolean>;
  onMessage?(fn: (message: HuntMessage) => void): () => void;
}

type HuntMessage =
  | { type: "shown" | "refused"; gen: number }
  | (HuntIntent & { type: "action"; gen: number })
  | { type: "return"; gen: number };

export type ViewerStatus = "idle" | "opening" | "active" | "error";

export interface HuntRunHandlers {
  onAction(intent: HuntIntent): void;
  /** The player is done with the run. */
  onReturn(): void;
}

export interface HuntScreenAsk {
  route: string;
  /** Who the screen is of (the NPC, the chest); the intents bring it back. */
  source: string;
  calm: boolean;
  /** Read when the window is up, so the account is the one of that moment. */
  data: () => object;
}

export interface HuntScreenHandlers {
  onAction(intent: HuntIntent): void;
  /** The player is done with it. */
  onReturn(): void;
  /** The window is gone: closed by the player, or it failed. */
  onLost(failed: boolean): void;
}

/** The version of the account screens this page speaks (`native.idleHunt.screens`). */
export const SCREENS = 3;
const SHOW_MS = 4_000;
/** A screen opened again within this time comes up at once; past it the game leaves the memory. */
const IDLE_MS = 180_000;

/**
 * The one window of IdleHunt.exe: the run's viewer and the account screens share it. Each opening of a
 * screen has a number, so an answer to one that is over never touches the next. Nothing here reads the
 * account or talks to the server.
 */
export class HuntSession {
  viewer: ViewerStatus = "idle";
  /** The screen in the window, `shown` once it is drawn. */
  screen: { shown: boolean } | null = null;

  private readonly host: NativeHunt;
  private readonly changed: () => void;
  private readonly times: { show: number; idle: number };
  private readonly unsubscribe: (() => void)[];
  // The number grows across reloads of the page too: the game drops what comes from before.
  private gen = Date.now();
  private at: {
    gen: number;
    handlers: HuntScreenHandlers;
    route: string;
    answer?: (shown: boolean) => void;
  } | null = null;
  private starting: Promise<boolean> | null = null;
  private life = 0;
  private alive = false;
  private viewerTry = 0;
  private runGeneration = 0;
  private run: HuntRunHandlers | null = null;
  private seq = 0;
  private idle: ReturnType<typeof setTimeout> | undefined;

  constructor(
    host: NativeHunt,
    changed: () => void,
    times = { show: SHOW_MS, idle: IDLE_MS },
  ) {
    this.host = host;
    this.changed = changed;
    this.times = times;
    this.unsubscribe = [
      host.onState((state) => {
        // While it opens, the answer of `open` is what counts: this may still be the last one leaving.
        if (state !== "ready" && this.alive) this.gone(state === "error");
      }),
    ];
    if (this.screens) {
      this.unsubscribe.push(host.onMessage!((m) => this.receive(m)));
      // A window left by the page before a reload.
      host.close();
    }
  }

  get screens(): boolean {
    return (
      this.host.screens === SCREENS && !!this.host.send && !!this.host.onMessage
    );
  }

  // ---------------------------------------------------------- the process

  private start(): Promise<boolean> {
    clearTimeout(this.idle);
    if (this.alive) return Promise.resolve(true);
    if (!this.starting) {
      const life = ++this.life;
      this.starting = this.host.open({ quiet: true }).then(
        (ok) => this.started(life, ok),
        () => this.started(life, false),
      );
    }
    return this.starting;
  }

  private started(life: number, ok: boolean): boolean {
    if (life !== this.life) return false;
    this.starting = null;
    this.alive = ok;
    return ok;
  }

  private stop() {
    clearTimeout(this.idle);
    ++this.life;
    this.starting = null;
    this.alive = false;
    this.host.close();
  }

  private gone(failed: boolean) {
    clearTimeout(this.idle);
    this.alive = false;
    if (this.viewer !== "idle") {
      ++this.viewerTry;
      this.viewer = failed ? "error" : "idle";
    }
    const { at } = this;
    if (at?.answer) at.answer(false);
    else if (at) {
      this.at = null;
      this.screen = null;
    }
    this.changed();
    if (at && !at.answer) at.handlers.onLost(failed);
  }

  private async send(message: Record<string, unknown>): Promise<boolean> {
    try {
      return await this.host.send!({ v: SCREENS, ...message });
    } catch (err) {
      console.warn("[espaço] a janela do jogo não recebeu a mensagem", err);
      return false;
    }
  }

  // ---------------------------------------------------------- the run

  get tvOpen(): boolean {
    return this.at?.route === "tv";
  }

  /**
   * The run of this page takes the window. With it already there only the handlers change: the TV hands
   * it over before the run's panel exists. After a failure, asking again is trying again.
   */
  async followRun(handlers: HuntRunHandlers): Promise<void> {
    this.run = handlers;
    if (this.screens && (this.viewer === "idle" || this.viewer === "error"))
      await this.openViewer();
  }

  /**
   * The window for a run whose panel comes next. A panel already there, with the TV open over it,
   * keeps answering the run's buttons.
   */
  awaitRun(): Promise<void> {
    return this.followRun(this.run ?? { onAction() {}, onReturn() {} });
  }

  private async openViewer(): Promise<void> {
    const current = ++this.viewerTry;
    this.viewer = "opening";
    this.changed();
    let ok = await this.start();
    if (ok && current === this.viewerTry) {
      this.runGeneration = ++this.gen;
      ok = await this.send({ type: "run", gen: this.runGeneration, on: true });
    }
    if (current !== this.viewerTry) return;
    if (!ok && this.alive && !this.at) this.stop();
    this.viewer = ok ? "active" : "error";
    this.changed();
  }

  /** The window back in front of the chat. */
  front(): void {
    if (this.viewer === "active")
      void this.send({ type: "run", gen: this.runGeneration, on: true });
  }

  closeViewer(): void {
    if (this.viewer === "idle") return;
    const open = this.viewer !== "error";
    ++this.viewerTry;
    this.viewer = "idle";
    this.run = null;
    if (open && this.alive) {
      void this.send({ type: "run", gen: this.gen, on: false });
      this.rest();
    } else if (open && !this.at) this.stop();
    this.changed();
  }

  push(data: Omit<Parameters<NativeHunt["push"]>[0], "v" | "seq">): void {
    if (this.viewer !== "active") return;
    try {
      // Solid stores may be proxies. The projection contains no chat or auth state.
      this.host.push(
        JSON.parse(JSON.stringify({ ...data, v: 1, seq: ++this.seq })),
      );
    } catch (err) {
      console.warn("[espaço] a janela do jogo não recebeu a corrida", err);
      ++this.viewerTry;
      this.viewer = "error";
      if (!this.at) this.stop();
      this.changed();
    }
  }

  // ---------------------------------------------------------- the screens

  /** "dropped": another opening, or `hide`, came first. "failed": the window did not show it. */
  async present(
    ask: HuntScreenAsk,
    handlers: HuntScreenHandlers,
  ): Promise<"shown" | "failed" | "dropped"> {
    const gen = ++this.gen;
    this.at?.answer?.(false);
    this.at = { gen, handlers, route: ask.route };
    this.screen = { shown: false };
    this.changed();
    const mine = () => this.at?.gen === gen;

    let shown = await this.start();
    if (!mine()) return "dropped";
    if (shown) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const answer = new Promise<boolean>((resolve) => {
        this.at!.answer = resolve;
        timer = setTimeout(() => resolve(false), this.times.show);
      });
      const sent = await this.send({
        type: "present",
        gen,
        route: ask.route,
        source: ask.source,
        calm: ask.calm,
        data: ask.data(),
      });
      shown = sent && (await answer);
      clearTimeout(timer);
      if (!mine()) return "dropped";
      this.at!.answer = undefined;
    }
    if (shown) this.screen = { shown: true };
    else this.hide();
    this.changed();
    return shown ? "shown" : "failed";
  }

  update(source: string, data: object): void {
    if (this.at && this.screen?.shown)
      void this.send({ type: "update", gen: this.at.gen, source, data });
  }

  result(id: number, ok: boolean, label: string, data: object): void {
    if (this.at)
      void this.send({
        type: "result",
        gen: this.at.gen,
        id,
        ok,
        label: label.slice(0, 400),
        data,
      });
  }

  hide(): void {
    const { at } = this;
    if (!at) return;
    if (this.alive) void this.send({ type: "hide", gen: at.gen });
    this.leave();
    at.answer?.(false);
    this.changed();
  }

  private leave() {
    this.at = null;
    this.screen = null;
    this.rest();
  }

  /** With nothing to show, the game waits a little out of the way, then leaves the memory. */
  private rest() {
    clearTimeout(this.idle);
    if (!this.at && (this.viewer === "idle" || this.viewer === "error"))
      this.idle = setTimeout(() => this.stop(), this.times.idle);
  }

  private receive(m: HuntMessage) {
    if (m.gen === this.runGeneration) {
      const { run } = this;
      if (this.viewer !== "active" || this.at) return;
      if (m.type === "action") run?.onAction(m);
      else if (m.type === "return") {
        this.closeViewer();
        run?.onReturn();
      }
      return;
    }
    const { at } = this;
    if (!at || m.gen !== at.gen) return;
    switch (m.type) {
      case "shown":
      case "refused":
        at.answer?.(m.type === "shown");
        return;
      case "action":
        at.handlers.onAction(m);
        return;
      case "return":
        this.leave();
        at.answer?.(false);
        this.changed();
        at.handlers.onReturn();
    }
  }

  dispose(): void {
    this.run = null;
    this.at?.answer?.(false);
    this.at = null;
    this.screen = null;
    this.viewer = "idle";
    ++this.viewerTry;
    if (this.alive || this.starting) this.stop();
    for (const off of this.unsubscribe) off();
  }
}
