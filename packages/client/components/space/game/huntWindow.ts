import { createMemo, createSignal, onCleanup } from "solid-js";

import { type NativeHunt, HuntSession } from "./huntSession";

const PLACE_KEY = "muchat.space.huntScreens";

function storedPlace(): boolean {
  try {
    return localStorage.getItem(PLACE_KEY) !== "chat";
  } catch {
    return true;
  }
}

/**
 * The game's window of the desktop app: one per page of the Space, for the run's viewer (only an
 * explicit click opens it) and for the screens of the hero and of the NPCs. Outside the desktop app,
 * or in one that is too old, everything stays in the chat.
 */
export function createHuntWindow() {
  const host =
    typeof window === "undefined"
      ? undefined
      : (window as unknown as { native?: { idleHunt?: NativeHunt } }).native
          ?.idleHunt;
  const [tick, setTick] = createSignal(0);
  const session = host
    ? new HuntSession(host, () => setTick((n) => n + 1))
    : null;
  const status = createMemo(() => {
    tick();
    return session?.viewer ?? "idle";
  });
  // A memo, so "opening" and "error" do not remount the scene that is still on screen.
  const active = createMemo(() => status() === "active");
  const [wanted, setWanted] = createSignal(storedPlace());
  // The window that failed once is not tried at every opening: only when the player asks again.
  const [broken, setBroken] = createSignal(false);

  const leave = () => session?.dispose();
  if (session) {
    window.addEventListener("pagehide", leave);
    onCleanup(() => {
      window.removeEventListener("pagehide", leave);
      leave();
    });
  }
  return {
    supported: !!host,
    status,
    active,
    toggle: () => session?.toggleViewer(),
    closeViewer: () => session?.closeViewer(),
    send: (data: Parameters<HuntSession["push"]>[0]) => session?.push(data),
    /** The account screens, when this app has them. */
    screens: session?.screens ? session : null,
    /** The player wants them there, and they work. */
    screensOn: () => !!session?.screens && wanted() && !broken(),
    markBroken: () => setBroken(true),
    setScreensOn(on: boolean) {
      setWanted(on);
      setBroken(false);
      try {
        localStorage.setItem(PLACE_KEY, on ? "window" : "chat");
      } catch {
        // Private window or blocked storage: the choice just is not remembered.
      }
    },
  };
}

export type HuntWindow = ReturnType<typeof createHuntWindow>;
