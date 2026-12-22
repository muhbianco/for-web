import { createMemo, createSignal, onCleanup } from "solid-js";

import {
  type HuntRunHandlers,
  type NativeHunt,
  HuntSession,
  SCREENS,
} from "./huntSession";

/**
 * The game's window of the desktop app: one per page of the Space, for the run (it opens with it) and
 * for the screens of the hero, of the NPCs and of the TV. In the app they exist only there. The browser
 * and the phone have no such window: they keep the dialogs of this folder.
 */
export function createHuntWindow() {
  const native =
    typeof window === "undefined"
      ? undefined
      : (window as unknown as { native?: { idleHunt?: NativeHunt } }).native;
  const host = native?.idleHunt;
  const [tick, setTick] = createSignal(0);
  const session = host
    ? new HuntSession(host, () => setTick((n) => n + 1))
    : null;
  const status = createMemo(() => {
    tick();
    return session?.viewer ?? "idle";
  });

  const leave = () => session?.dispose();
  if (session) {
    window.addEventListener("pagehide", leave);
    onCleanup(() => {
      window.removeEventListener("pagehide", leave);
      leave();
    });
  }
  return {
    tvOpen: () => {
      tick();
      return session?.tvOpen ?? false;
    },
    /** The run in the window. */
    status,
    followRun: (handlers: HuntRunHandlers) => session?.followRun(handlers),
    closeViewer: () => session?.closeViewer(),
    front: () => session?.front(),
    send: (data: Parameters<HuntSession["push"]>[0]) => session?.push(data),
    /** The desktop app: the whole game lives in its window. */
    app: !!native,
    /** The window, when the app and this page speak the same version. */
    screens: session?.screens ? session : null,
    /** Which side is behind when they do not. */
    behind:
      (host?.screens ?? 0) > SCREENS ? ("page" as const) : ("app" as const),
  };
}

export type HuntWindow = ReturnType<typeof createHuntWindow>;
