/**
 * What asks for the game's window or for a dialog over the map, each with the mark of its opening (its
 * number, its object, true); empty when closed.
 *
 * A dialog of the chat holds the page, so there was never more than one of these. With the panel nothing
 * is held: the player walks, talks to someone else and clicks in the header with a screen still open.
 */
export interface HuntAsks {
  tv?: unknown;
  classes?: unknown;
  hero?: unknown;
  npc?: unknown;
  news?: unknown;
  arsenal?: unknown;
  chest?: unknown;
  train?: unknown;
  object?: unknown;
}

const KINDS = [
  "tv",
  "classes",
  "hero",
  "npc",
  "news",
  "arsenal",
  "chest",
  "train",
  "object",
] as const satisfies readonly (keyof HuntAsks)[];

export const sameAsks = (a: HuntAsks, b: HuntAsks) =>
  KINDS.every((k) => a[k] === b[k]);

/** The ones to close because something newer opened over them. */
export function overtaken(before: HuntAsks, now: HuntAsks): (keyof HuntAsks)[] {
  const fresh = KINDS.filter((k) => now[k] && now[k] !== before[k]);
  return fresh.length > 0
    ? KINDS.filter((k) => now[k] && !fresh.includes(k))
    : [];
}
