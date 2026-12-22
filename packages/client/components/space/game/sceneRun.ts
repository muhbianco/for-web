import {
  createEffect,
  createSignal,
  onCleanup,
  onMount,
  untrack,
} from "solid-js";

import { type RunState, avatarGearOf } from "@muchat/space-client";
import type { DungeonRun } from "@muchat/space-client/game";
import { defaultPalette } from "@muchat/space-core";

import { huntGear } from "./huntGear";
import { type VoiceLoad, calmUntil } from "./sceneYield";

/** What a run shows of who is in it, for the scene of the page and for the game's window. */
export function sceneRunOf(
  r: RunState["run"],
  paletteOf?: (userId: string) => number,
): DungeonRun {
  return {
    id: r.id,
    dungeon: r.dungeon,
    members: r.members.map((m) => ({
      userId: m.user_id,
      name: m.name,
      cls: m.cls,
      healthMax: m.hp_max,
      palette: paletteOf?.(m.user_id) ?? defaultPalette(m.user_id),
      gear: avatarGearOf(m.equipment),
      look: huntGear(m.equipment),
    })),
  };
}

/**
 * The fight without movement: the player asked the system for less of it, or the call is short of
 * machine (sceneYield.ts). Without a load to read, only the first.
 */
export function useStill(load: () => VoiceLoad | null | undefined) {
  const [prefersReduced, setPrefersReduced] = createSignal(false);
  const [calmEnd, setCalmEnd] = createSignal(0);
  const [calm, setCalm] = createSignal(false);
  createEffect(() => {
    const now = load();
    setCalmEnd(calmUntil(untrack(calmEnd), now, Date.now()));
  });
  createEffect(() => {
    const left = calmEnd() - Date.now();
    if (left <= 0) {
      setCalm(false);
      return;
    }
    if (!untrack(calm))
      console.info(
        "[espaço] cena da corrida sem movimento: a chamada de voz está apertada",
      );
    setCalm(true);
    const id = setTimeout(() => setCalm(false), left);
    onCleanup(() => clearTimeout(id));
  });
  onMount(() => {
    const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const onMotion = () => setPrefersReduced(!!motion?.matches);
    onMotion();
    motion?.addEventListener?.("change", onMotion);
    onCleanup(() => motion?.removeEventListener?.("change", onMotion));
  });
  return () => prefersReduced() || calm();
}
