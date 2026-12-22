import {
  type Accessor,
  createEffect,
  createMemo,
  createRoot,
  createSignal,
  on,
  onCleanup,
  untrack,
} from "solid-js";

import { handKeys, letGo } from "./huntKeys";
import {
  type HuntRect,
  type HuntRunHandlers,
  type NativeHunt,
  HuntKeeper,
  HuntSession,
  SCREENS,
} from "./huntSession";

/** Whose account the window shows. Signed out, the game leaves at once. */
interface HuntOwner {
  id: string;
  signedIn: Accessor<boolean>;
}

const keeper = new HuntKeeper();
const [tick, setTick] = createSignal(0);
let watching = false;

/** What ends the game whatever is on screen: signing out, and the app's page going away. */
function watchEnd(owner: HuntOwner) {
  if (watching) return;
  watching = true;
  window.addEventListener("pagehide", () => keeper.end());
  // It lives with the app's page, not with the page of the Space that happened to be first.
  createRoot(() =>
    createEffect(
      on(owner.signedIn, (yes) => !yes && untrack(() => keeper.close()), {
        defer: true,
      }),
    ),
  );
}

/**
 * The game's window of the desktop app: one per load of the app's page and per person, for the run (it
 * opens with it) and for the screens of the hero, of the NPCs and of the TV. In the app they exist only
 * there. The browser and the phone have no such window: they keep the dialogs of this folder.
 *
 * Each page of the Space takes it while it is on screen; leaving puts it away without closing the game.
 */
export function createHuntWindow(owner?: HuntOwner) {
  const native =
    typeof window === "undefined"
      ? undefined
      : (window as unknown as { native?: { idleHunt?: NativeHunt } }).native;
  const host = native?.idleHunt;
  if (host && owner) watchEnd(owner);
  const session = host
    ? keeper.open(
        owner?.id ?? "",
        () => new HuntSession(host, () => setTick((n) => n + 1)),
      )
    : null;
  const status = createMemo(() => {
    tick();
    return session?.viewer ?? "idle";
  });

  if (session) {
    session.enter();
    onCleanup(() => session.leave());
    if (session.panel) {
      session.onKeys = letGo;
      onCleanup(
        handKeys({
          keysFor: () => session.keysFor,
          send: (key, shift, ctrl) => session.key(key, shift, ctrl),
          page: () => session.pageClicked(),
        }),
      );
    }
  }
  return {
    tvOpen: () => {
      tick();
      return session?.tvOpen ?? false;
    },
    /** An account screen has the window, or is on its way to it. */
    screenUp: () => {
      tick();
      return !!session?.screen;
    },
    /** The run in the window. */
    status,
    followRun: (handlers: HuntRunHandlers) => session?.followRun(handlers),
    closeViewer: () => session?.closeViewer(),
    front: () => session?.front(),
    send: (data: Parameters<HuntSession["push"]>[0]) => session?.push(data),
    /** The desktop app: the whole game lives in its window. */
    app: !!native,
    /** The window is a panel over the map (app 1.0.37 on). */
    panel: !!session?.panel,
    /** Something of the page is over the panel, which the page cannot draw over. */
    cover: (on: boolean) => session?.cover(on),
    /** Where the map is. */
    dock: (rect: HuntRect | null) => session?.dock(rect),
    /** The window, when the app and this page speak the same version. */
    screens: session?.screens ? session : null,
    /** Which side is behind when they do not. */
    behind:
      (host?.screens ?? 0) > SCREENS ? ("page" as const) : ("app" as const),
  };
}

export type HuntWindow = ReturnType<typeof createHuntWindow>;
