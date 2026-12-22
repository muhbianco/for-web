import { CATALOG, type DecorInstance, type DecorItem, type InteractionKind, instanceRect, itemOf, TILE } from "@muchat/space-core";

import type { World } from "./world.ts";

/**
 * Interactive objects (ADR 0007): standing next to one shows a prompt; E (or
 * a click on it) runs its behaviour. The client only finds the object and
 * names the action; what happens next is the app's (dialogs) or the server's
 * (teleport).
 */
export interface Prompt {
  inst: DecorInstance;
  item: DecorItem;
  /** World px of the hint: centred above the object. */
  x: number;
  y: number;
  label: string;
}

export const VERBS: Record<InteractionKind, string> = {
  link: "Abrir link",
  note: "Ler",
  picture: "Ver",
  frame: "Abrir",
  teleport: "Entrar",
  tv: "Abrir Smart TV",
  train: "Treinar",
  npc: "Falar",
  news: "Ler avisos",
  arsenal: "Ver o Arsenal",
  chest: "Abrir",
};

/** Tiles between us and an instance, 0 on it: what the server measures before a command. */
const tilesTo = (r: ReturnType<typeof instanceRect>, tx: number, ty: number) => ({
  dx: Math.max(r.x0 - tx, 0, tx - r.x1),
  dy: Math.max(r.y0 - ty, 0, ty - r.y1),
});

/** Whether this instance is still within reach, even with another one closer. */
export function withinReach(world: World, instanceId: string): boolean {
  const { me, decor, zones } = world;
  const inst = decor?.items.find((i) => i.id === instanceId);
  const item = inst && itemOf(CATALOG, inst.item);
  const zone = inst && zones?.byKey.get(inst.zone);
  if (!me || !inst || !item || !zone) return false;
  const { dx, dy } = tilesTo(instanceRect(zone, item, inst), Math.floor(me.x / TILE), Math.floor(me.y / TILE));
  return Math.max(dx, dy) <= 1;
}

/** The closest interactive instance within one tile of us, if any. */
export function nearestInteractive(world: World): Prompt | null {
  const { me, decor, zones } = world;
  if (!me || !decor || !zones) return null;
  const tx = Math.floor(me.x / TILE);
  const ty = Math.floor(me.y / TILE);
  let best: Prompt | null = null;
  let bestDist = Infinity;
  for (const inst of decor.items) {
    const item = itemOf(CATALOG, inst.item);
    if (!item?.interaction) continue;
    const zone = zones.byKey.get(inst.zone);
    if (!zone) continue;
    // A TV only works inside a room (ADR 0008); one elsewhere is decoration.
    if (item.smartTv && zone.kind !== "room") continue;
    const r = instanceRect(zone, item, inst);
    const { dx, dy } = tilesTo(r, tx, ty);
    if (Math.max(dx, dy) > 1) continue;
    const cx = ((r.x0 + r.x1 + 1) / 2) * TILE;
    const cy = ((r.y0 + r.y1 + 1) / 2) * TILE;
    const dist = Math.hypot(cx - me.x, cy - me.y);
    if (dist >= bestDist) continue;
    bestDist = dist;
    const label = inst.config?.title?.trim() || `${VERBS[item.interaction]} · ${item.name}`;
    best = { inst, item, x: cx, y: r.y0 * TILE - (item.layer === "furniture" ? TILE / 2 : 0), label };
  }
  return best;
}
