/**
 * The panel of the Idle Hunt takes the mouse and never the keyboard: Windows would not give it back to
 * the chat. The page hands over the keys that the game uses, and only those: what is typed in the
 * conversation, the shortcuts of the call and the walking stay where they are.
 */

/** What the panel shows now: a screen, one of its text fields, only the run, or nothing. */
export type HuntKeysFor = "text" | "screen" | "run" | null;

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
/** On a button of the page these are its own. */
const BUTTON_KEYS = new Set(["Tab", "Enter", " "]);

/**
 * "send": it goes to the game. "text": the character comes in the event that follows, already with its
 * accent. Null: it is for the page.
 */
export function huntKey(
  e: HuntKeyEvent,
  showing: HuntKeysFor,
  onButton: boolean,
): "send" | "text" | null {
  if (!showing || e.metaKey) return null;
  // AltGr comes as both.
  const chord = e.ctrlKey !== e.altKey;
  if (showing === "text") {
    if (chord) return null;
    if (TEXT_KEYS.has(e.key)) return "send";
    return e.key.length === 1 || e.key === "Dead" ? "text" : null;
  }
  if (showing === "run") return e.key === "Escape" && !chord ? "send" : null;
  if (e.key.toLowerCase() === "z" && e.ctrlKey && !e.altKey) return "send";
  if (chord || (onButton && BUTTON_KEYS.has(e.key))) return null;
  return SCREEN_KEYS.has(e.key) || /^[1-9]$/.test(e.key) ? "send" : null;
}

/** Listens before the map and the page do. Returns how to stop. */
export function handKeys(
  showing: () => HuntKeysFor,
  send: (key: string, shift: boolean, ctrl: boolean) => void,
): () => void {
  const from = (e: KeyboardEvent) => {
    const el = e.target instanceof Element ? e.target : null;
    if (el?.closest("input, textarea, select, [contenteditable=true]"))
      return null;
    return el?.closest("button, a, [role=button]") ? "button" : "page";
  };
  const down = (e: KeyboardEvent) => {
    const at = from(e);
    if (!at || e.isComposing) return;
    const goes = huntKey(e, showing(), at === "button");
    if (!goes) return;
    e.stopPropagation();
    if (goes === "text") return;
    e.preventDefault();
    send(e.key, e.shiftKey, e.ctrlKey);
  };
  const press = (e: KeyboardEvent) => {
    if (showing() !== "text" || !from(e) || e.key.length !== 1) return;
    e.stopPropagation();
    e.preventDefault();
    send(e.key, e.shiftKey, false);
  };
  window.addEventListener("keydown", down, true);
  window.addEventListener("keypress", press, true);
  return () => {
    window.removeEventListener("keydown", down, true);
    window.removeEventListener("keypress", press, true);
  };
}
