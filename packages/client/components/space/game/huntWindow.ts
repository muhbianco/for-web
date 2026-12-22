import { createMemo, createSignal, onCleanup } from "solid-js";

import type { RunState } from "@muchat/space-client";
import type { DungeonRun } from "@muchat/space-client/game";

interface NativeHunt {
  open(): Promise<boolean>;
  close(): void;
  onState(fn: (state: "ready" | "closed" | "error") => void): () => void;
  push(snapshot: {
    v: 1;
    seq: number;
    run: DungeonRun;
    frame: RunState["frame"];
    fresh: RunState["fresh"];
    end: string | null;
    me: string | null;
    reducedMotion: boolean;
  }): void;
}

/** The desktop's optional read-only viewer. Only an explicit click opens it. */
export function createHuntWindow() {
  const host =
    typeof window === "undefined"
      ? undefined
      : (window as unknown as { native?: { idleHunt?: NativeHunt } }).native
          ?.idleHunt;
  const [status, setStatus] = createSignal<
    "idle" | "opening" | "active" | "error"
  >("idle");
  // A memo, so "opening" and "error" do not remount the scene that is still on screen.
  const active = createMemo(() => status() === "active");
  let seq = 0;
  let attempt = 0;
  let unsubscribe: (() => void) | undefined;

  function release(failed: boolean, close: boolean) {
    ++attempt;
    unsubscribe?.();
    unsubscribe = undefined;
    setStatus(failed ? "error" : "idle");
    if (close) host?.close();
  }
  async function toggle() {
    if (!host || status() === "opening") return;
    if (status() === "active") return release(false, true);
    const current = ++attempt;
    setStatus("opening");
    try {
      unsubscribe = host.onState((event) => {
        if (current === attempt && event !== "ready")
          release(event === "error", false);
      });
      const ok = await host.open();
      if (current !== attempt) return;
      if (ok) setStatus("active");
      else release(true, false);
    } catch {
      if (current === attempt) release(true, true);
    }
  }
  onCleanup(() => {
    if (unsubscribe) release(false, true);
  });
  return {
    supported: !!host,
    status,
    toggle,
    active,
    send(data: Omit<Parameters<NativeHunt["push"]>[0], "v" | "seq">) {
      if (!host || status() !== "active") return;
      try {
        // Solid stores may be proxies. The projection contains no chat or auth state.
        host.push(JSON.parse(JSON.stringify({ ...data, v: 1, seq: ++seq })));
      } catch {
        release(true, true);
      }
    },
  };
}
