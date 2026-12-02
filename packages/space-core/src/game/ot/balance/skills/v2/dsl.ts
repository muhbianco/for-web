import type {
  BuffStat,
  Effect,
  ResourceGain,
  Talents,
} from "../../combat/types.ts";
import type {
  FighterStat,
  Fork,
  ForkOption,
  NodeDef,
  SkillFields,
  SkillMod,
  TalentMod,
} from "./schema.ts";

/** Vocabulário curto para escrever as fichas (08a, 08b, 08c) sem ruído. */

export const opt = (
  id: string,
  name: string,
  text: string,
  mods: SkillMod[],
): ForkOption => ({ id, name, text, mods });

export const fork = (a: ForkOption, b: ForkOption): Fork => ({ a, b });

export const node = (
  id: string,
  name: string,
  text: string,
  mods: TalentMod[],
): NodeDef => ({ id, name, text, mods });

// ------------------------------------------------------------------ na skill

export const troca = (effect: number, to: Effect): SkillMod => ({
  kind: "troca",
  effect,
  with: to,
});
export const remove = (...effects: number[]): SkillMod => ({
  kind: "remove",
  effects,
});
export const escala = (
  effects: number[] | "todos",
  field: string,
  perUp: number,
): SkillMod => ({ kind: "escala", effects, field, perUp });
export const junto = (effect: number, add: Effect): SkillMod => ({
  kind: "junto",
  effect,
  add,
});
export const ajustaGancho = (
  hook: number,
  set: Record<string, number | boolean>,
): SkillMod => ({ kind: "ajustaGancho", hook, set });
export const naSkill = (set: SkillFields): SkillMod => ({ kind: "skill", set });
export const somaNaSkill = (add: {
  resourceCost?: number;
  resourceGain?: number;
  impact?: number;
}): SkillMod => ({ kind: "skill", add });
export const semProprio = (bonus: number): SkillMod => ({
  kind: "semProprio",
  bonus,
});
export const recargaDaDuracao = (effect: number): SkillMod => ({
  kind: "recargaDaDuracao",
  effect,
});
export const corte = (pct: number): SkillMod => ({ kind: "corte", pct });

// ------------------------------------------------------------------ no nó

export const stat = (s: FighterStat, value: number): TalentMod => ({
  kind: "stat",
  stat: s,
  value,
});
export const talento = (set: Talents): TalentMod => ({ kind: "talento", set });
export const ganho = (
  on: ResourceGain["on"],
  o: { add?: number; mult?: number },
): TalentMod => ({ kind: "recurso", gain: { on, ...o } });
export const ganhoGeral = (gainMult: number): TalentMod => ({
  kind: "recurso",
  gainMult,
});
export const estado = (
  id: string,
  min: number,
  s: BuffStat,
  value: number,
): TalentMod => ({ kind: "recurso", state: { id, min, stat: s, value } });
export const nasSkills = (skills: string[], mods: SkillMod[]): TalentMod => ({
  kind: "skill",
  skills,
  mods,
});
export const alcance = (reach: number): TalentMod => ({
  kind: "alcance",
  reach,
});
export const SEM_ESCUDO: TalentMod = { kind: "semEscudo" };
