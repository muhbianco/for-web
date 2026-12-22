/**
 * The panel of the Idle Hunt takes the mouse and not the keyboard: Windows would not give it back to the
 * chat. So the keyboard goes to where the last click was. On the panel, or with a screen just opened,
 * the page hands over the keys that the game uses; on the page, it keeps all of them. What is typed in
 * the conversation never goes, and neither do the microphone and the walking.
 */

/** A text field of the game, one of its screens, or only the way out (Esc). */
export type HuntKeysFor = "text" | "screen" | "exit" | null;

/** The part of the event that decides (a test has no KeyboardEvent). */
export interface HuntKeyEvent {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

const SCREEN_KEYS = new Set([
  "Escape",
  "Tab",
  "Enter",
  " ",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
]);
const TEXT_KEYS = new Set(["Escape", "Tab", "Enter", "Backspace"]);

/**
 * "send": it goes to the game. "text": the character comes in the event that follows, already with its
 * accent. Null: it is for the page.
 */
export function huntKey(
  e: HuntKeyEvent,
  keysFor: HuntKeysFor,
): "send" | "text" | null {
  if (!keysFor || e.metaKey) return null;
  // AltGr comes as both.
  const chord = e.ctrlKey !== e.altKey;
  if (keysFor === "exit") return e.key === "Escape" && !chord ? "send" : null;
  if (keysFor === "text") {
    if (chord) return null;
    if (TEXT_KEYS.has(e.key)) return "send";
    return e.key.length === 1 || e.key === "Dead" ? "text" : null;
  }
  if (e.key.toLowerCase() === "z" && e.ctrlKey && !e.altKey) return "send";
  if (chord) return null;
  return SCREEN_KEYS.has(e.key) || /^[1-9]$/.test(e.key) ? "send" : null;
}

const MAP = "[role=application]";
/** The map, or nothing in particular: only from there a key may go to the game. */
const isFree = (el: EventTarget | null) =>
  el === document.body ||
  el === document.documentElement ||
  (el instanceof Element && !!el.closest(MAP));

/** The player went to the game: the button or the text box of the page lets go of the keyboard. */
export function letGo() {
  const el = document.activeElement;
  if (el instanceof HTMLElement && !isFree(el)) el.blur();
}

/** Listens before the map and the page do. Returns how to stop. */
export function handKeys(on: {
  keysFor: () => HuntKeysFor;
  send: (key: string, shift: boolean, ctrl: boolean) => void;
  /** A click on the page: the keyboard is its again. */
  page: () => void;
}): () => void {
  const down = (e: KeyboardEvent) => {
    if (!isFree(e.target) || e.isComposing) return;
    const goes = huntKey(e, on.keysFor());
    if (!goes) return;
    e.stopPropagation();
    if (goes === "text") return;
    e.preventDefault();
    on.send(e.key, e.shiftKey, e.ctrlKey);
  };
  const press = (e: KeyboardEvent) => {
    if (on.keysFor() !== "text" || !isFree(e.target)) return;
    if (e.key.length !== 1) return;
    e.stopPropagation();
    e.preventDefault();
    on.send(e.key, e.shiftKey, false);
  };
  const click = () => on.page();
  window.addEventListener("keydown", down, true);
  window.addEventListener("keypress", press, true);
  window.addEventListener("pointerdown", click, true);
  return () => {
    window.removeEventListener("keydown", down, true);
    window.removeEventListener("keypress", press, true);
    window.removeEventListener("pointerdown", click, true);
  };
}
