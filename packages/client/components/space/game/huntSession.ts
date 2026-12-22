import type { RunState } from "@muchat/space-client";
import type { DungeonRun } from "@muchat/space-client/game";

import type { HuntIntent } from "./huntActions";
import type { HuntKeysFor } from "./huntKeys";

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
  /** 1: the window is a panel of the app itself (from 1.0.37), and it answers the two below. */
  panel?: number;
  /** Puts the panel away while something of the page is over it; no screen or run closes. */
  cover?(on: boolean): void;
  /** Where the map is on the page, in CSS px; null without one. */
  dock?(rect: HuntRect | null): void;
}

export interface HuntRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

type HuntMessage =
  | { type: "shown" | "refused"; gen: number }
  | (HuntIntent & { type: "action"; gen: number })
  // `stay`: the player goes on in the window, in the run ("Batalha"). For the page it is over anyway.
  | { type: "return"; gen: number; stay?: boolean }
  /**
   * `text`: a text field of the game is on. `own`: its window has a keyboard, there is nothing to hand
   * over. `click`: the player went to the game; without it, only the state changed.
   */
  | {
      type: "keyboard";
      gen: number;
      text: boolean;
      own: boolean;
      click: boolean;
    };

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
/** Out of the Space, the game waits this long for the player to come back; then it leaves the memory. */
const AWAY_MS = 30 * 60_000;
/** The same without the panel, where the waiting game is a button on the taskbar. */
const AWAY_WINDOW_MS = 3 * 60_000;
/** One thing closes and another opens (a menu, then its dialog): the panel does not blink in between. */
const UNCOVER_MS = 120;
/** A side panel sliding moves the map at each frame: this often is enough. */
const DOCK_MS = 60;

interface HuntTimes {
  show: number;
  away: number;
  awayWindow: number;
  uncover: number;
  dock: number;
}

/**
 * The one window of IdleHunt.exe: the run's viewer and the account screens share it. Each opening of a
 * screen has a number, so an answer to one that is over never touches the next. Nothing here reads the
 * account or talks to the server.
 *
 * The game starts at the first thing opened and stays in the memory while the Space is on screen
 * (`enter`/`leave`), plus a while after it: going to a channel and back does not load it again.
 */
export class HuntSession {
  viewer: ViewerStatus = "idle";
  /** The screen in the window, `shown` once it is drawn. */
  screen: { shown: boolean } | null = null;

  private readonly host: NativeHunt;
  private readonly changed: () => void;
  private readonly times: HuntTimes;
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
  private away: ReturnType<typeof setTimeout> | undefined;
  /** Pages of the Space on screen (going from one server to the other, both for an instant). */
  private pages = 0;
  private covered = false;
  /** Where the last click was, and what the game does with the keys. */
  private keys = { game: false, text: false, own: false };
  /** The player went to the game: the page lets go of what had the keyboard. */
  onKeys?: () => void;
  private uncovering: ReturnType<typeof setTimeout> | undefined;
  private spot: HuntRect | null = null;
  private docking: ReturnType<typeof setTimeout> | undefined;

  constructor(
    host: NativeHunt,
    changed: () => void,
    times: Partial<HuntTimes> = {},
  ) {
    this.host = host;
    this.changed = changed;
    this.times = {
      show: SHOW_MS,
      away: AWAY_MS,
      awayWindow: AWAY_WINDOW_MS,
      uncover: UNCOVER_MS,
      dock: DOCK_MS,
      ...times,
    };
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

  /** The window is a panel over the map, not another program. */
  get panel(): boolean {
    return this.screens && (this.host.panel ?? 0) >= 1;
  }

  // ---------------------------------------------------------- the process

  /** The page of the Space is on screen: the game stays until it goes. */
  enter(): void {
    ++this.pages;
    clearTimeout(this.away);
  }

  /** The page is gone: nothing of it stays in the window, and the game waits for a while. */
  leave(): void {
    if (this.pages > 0) --this.pages;
    if (this.pages > 0) return;
    this.cover(false);
    this.dock(null);
    this.hide();
    this.closeViewer();
    this.rest();
  }

  private start(): Promise<boolean> {
    clearTimeout(this.away);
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
    if (ok) {
      // A new process knows nothing of what came before it.
      this.keys.own = false;
      if (this.spot) this.host.dock?.(this.spot);
      if (this.covered) this.host.cover?.(true);
    }
    return ok;
  }

  private stop() {
    clearTimeout(this.away);
    ++this.life;
    this.starting = null;
    this.alive = false;
    this.host.close();
  }

  private gone(failed: boolean) {
    clearTimeout(this.away);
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
    // Still starting: it comes up with nothing on, ready for the next thing.
    if (open && this.alive)
      void this.send({ type: "run", gen: this.gen, on: false });
    this.rest();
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
    if (shown) {
      this.screen = { shown: true };
      this.grab(false);
    } else this.hide();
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
    this.drop();
    at.answer?.(false);
    this.changed();
  }

  private drop() {
    this.at = null;
    this.screen = null;
    this.rest();
  }

  /** With nothing to show and no page of the Space, the game waits out of the way, then leaves. */
  private rest() {
    clearTimeout(this.away);
    if (this.pages > 0 || this.at) return;
    if (this.viewer !== "idle" && this.viewer !== "error") return;
    if (this.alive || this.starting)
      this.away = setTimeout(
        () => this.stop(),
        this.panel ? this.times.away : this.times.awayWindow,
      );
  }

  // ---------------------------------------------------------- the panel

  /** Who takes the keys that the page does not use for itself (huntKeys.ts). */
  get keysFor(): HuntKeysFor {
    if (!this.panel || !this.alive || this.covered) return null;
    if (this.keys.own) return null;
    if (this.at && !this.screen?.shown) return null;
    if (!this.at && this.viewer !== "active") return null;
    if (!this.keys.game || !this.at) return "exit";
    return this.keys.text ? "text" : "screen";
  }

  private grab(text: boolean) {
    this.keys.game = true;
    this.keys.text = text;
    if (this.panel && !this.keys.own) this.onKeys?.();
  }

  /** A click on the page takes the keyboard back; the text field of the game closes with it. */
  pageClicked(): void {
    if (this.keysFor === "text") this.key("Enter", false, false);
    this.keys.game = false;
    this.keys.text = false;
  }

  key(key: string, shift: boolean, ctrl: boolean): void {
    const gen = this.at ? this.at.gen : this.runGeneration;
    void this.send({ type: "key", gen, key, shift, ctrl });
  }

  /** Something of the page is (or is no longer) over the panel, which the page cannot draw over. */
  cover(on: boolean): void {
    clearTimeout(this.uncovering);
    if (!this.panel || on === this.covered) return;
    if (on) {
      this.covered = true;
      this.host.cover?.(true);
    } else
      this.uncovering = setTimeout(() => this.uncover(), this.times.uncover);
  }

  private uncover() {
    clearTimeout(this.uncovering);
    this.covered = false;
    this.host.cover?.(false);
  }

  /** The player asked to see it: in sight as it was, same tab and selection, wherever it is. */
  reveal(): void {
    if (!this.panel || !this.alive) return;
    this.uncover();
    const gen = this.at ? this.at.gen : this.runGeneration;
    void this.send({ type: "front", gen });
    this.grab(false);
  }

  /** Where the map is now. Only what changed goes, and not at each frame of a sliding side. */
  dock(rect: HuntRect | null): void {
    if (!this.panel) return;
    const next = rect && {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
    // A minimised window measures nothing: the place it had is still the good one.
    if (next && (next.width <= 0 || next.height <= 0)) return;
    if (JSON.stringify(next) === JSON.stringify(this.spot)) return;
    this.spot = next;
    if (next) {
      this.docking ??= setTimeout(() => this.sendSpot(), this.times.dock);
    } else this.sendSpot();
  }

  private sendSpot() {
    clearTimeout(this.docking);
    this.docking = undefined;
    this.host.dock?.(this.spot);
  }

  private receive(m: HuntMessage) {
    if (m.type === "keyboard") {
      const text = m.text && m.gen === this.at?.gen;
      this.keys.own = m.own;
      if (m.click) this.grab(text);
      else this.keys.text = text && this.keys.game;
      return;
    }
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
        this.drop();
        at.answer?.(false);
        this.changed();
        at.handlers.onReturn();
    }
  }

  /** The game leaves now, with whatever it was showing: another load of the page, another person. */
  end(): void {
    clearTimeout(this.uncovering);
    clearTimeout(this.docking);
    this.docking = undefined;
    this.run = null;
    this.at?.answer?.(false);
    this.at = null;
    this.screen = null;
    this.viewer = "idle";
    ++this.viewerTry;
    if (this.alive || this.starting) this.stop();
  }

  dispose(): void {
    this.end();
    for (const off of this.unsubscribe) off();
  }
}

/**
 * The session outlives the page of the Space: one per load of the app's page and per person. The game
 * holds the account it showed last, so another person (or nobody) means another process.
 */
export class HuntKeeper {
  private kept: { user: string; session: HuntSession } | null = null;

  open(user: string, make: () => HuntSession): HuntSession {
    if (this.kept?.user === user) return this.kept.session;
    this.close();
    const session = make();
    this.kept = { user, session };
    return session;
  }

  /** The page is going away; it may come back from the browser's cache with the same session. */
  end(): void {
    this.kept?.session.end();
  }

  /** The person left the account. */
  close(): void {
    const { kept } = this;
    this.kept = null;
    kept?.session.dispose();
  }
}
