import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
} from "solid-js";

const [count, setCount] = createSignal(0);

/**
 * Whether something of the app is open over the page: a modal (Settings included), a menu, a user card,
 * a picker, a call ringing, a dialog of the Espaço. Hints and what is typed over a text box do not count.
 *
 * It is for what the page cannot draw over: in the desktop app, the panel of the Idle Hunt.
 */
export const overlayOpen: Accessor<boolean> = () => count() > 0;

/** For the layers that draw over the page. Called once by each, with whether it has something open. */
export function trackOverlay(open: Accessor<boolean> = () => true) {
  const isOpen = createMemo(open);
  createEffect(() => {
    if (!isOpen()) return;
    setCount((n) => n + 1);
    onCleanup(() => setCount((n) => n - 1));
  });
}
