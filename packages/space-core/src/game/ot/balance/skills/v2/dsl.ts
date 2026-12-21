import type {
  BuffStat,
  Condition,
  Effect,
  Family,
  ResourceGain,
  School,
  SkillDef,
  StreakExtra,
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
  TalentSums,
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
  only?: Effect["type"],
): SkillMod => ({
  kind: "escala",
  effects,
  field,
  perUp,
  ...(only ? { only } : {}),
});
export const junto = (
  effect: number,
  add: Effect,
  value?: number,
): SkillMod => ({
  kind: "junto",
  effect,
  add,
  ...(value !== undefined ? { value } : {}),
});
export const escalaGancho = (
  on: NonNullable<SkillDef["hooks"]>[number]["on"],
  field: string,
  perUp: number,
): SkillMod => ({ kind: "escalaGancho", on, field, perUp });
export const ia = (...ai: Condition[]): SkillMod => ({ kind: "ia", ai });
export const iaTroca = (from: Condition["kind"], to: Condition): SkillMod => ({
  kind: "iaTroca",
  from,
  to,
});
export const iaMais = (...ai: Condition[]): SkillMod => ({
  kind: "iaMais",
  ai,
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
/** +x no número principal da skill, o que ele for depois das bifurcações. */
export const principal = (pct: number): SkillMod => ({
  kind: "principal",
  pct,
});
/** Entram depois do rank, com o número que dizem. */
export const depois = (...mods: SkillMod[]): SkillMod => ({
  kind: "depois",
  mods,
});
export const corte = (pct: number): SkillMod => ({ kind: "corte", pct });
export const custo = (pct: number): SkillMod => ({ kind: "custo", pct });
export const ajusta = (
  effect: number,
  set: Record<string, unknown>,
): SkillMod => ({ kind: "ajusta", effect, set });

// ------------------------------------------------------------------ no nó

export const stat = (s: FighterStat, value: number): TalentMod => ({
  kind: "stat",
  stat: s,
  value,
});
export const talento = (set: Talents, hands?: 1 | 2): TalentMod => ({
  kind: "talento",
  set,
  ...(hands ? { hands } : {}),
});
export const ganho = (
  on: ResourceGain["on"],
  o: {
    add?: number;
    mult?: number;
    chance?: number;
    hands?: 1 | 2;
    maxAps?: number;
  },
): TalentMod => ({ kind: "recurso", gain: { on, ...o } });
export const contraFamilia = (
  families: Family[],
  value: number,
): TalentMod => ({ kind: "contraFamilia", families, value });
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
/** Cada ponto guardado do recurso de classe soma `value` no atributo. */
export const porPonto = (s: BuffStat, value: number): TalentMod => ({
  kind: "recurso",
  perPoint: { stat: s, value },
});
/** O teto do recurso de classe sobe para `max`. */
export const teto = (max: number): TalentMod => ({ kind: "recurso", max });
export const nasSkills = (skills: string[], mods: SkillMod[]): TalentMod => ({
  kind: "skill",
  skills,
  mods,
});
/** A Terceira via (D148): estes mods no lugar da bifurcação `fork` (0 = I, 1 = II) da skill. */
export const terceiraVia = (
  skill: string,
  fork: 0 | 1,
  mods: SkillMod[],
): TalentMod => ({ kind: "via", skill, fork, mods });
export const alcance = (reach: number): TalentMod => ({
  kind: "alcance",
  reach,
});
export const SEM_ESCUDO: TalentMod = { kind: "semEscudo" };
export const semSkill = (...skills: string[]): TalentMod => ({
  kind: "semSkill",
  skills,
});
export const conjura = (
  skill: string,
  every: number,
  cast: string,
  mods?: SkillMod[],
): TalentMod => ({
  kind: "conjura",
  skill,
  every,
  cast,
  ...(mods ? { mods } : {}),
});
export const soma = (set: TalentSums): TalentMod => ({ kind: "soma", set });
export const semEscola = (...schools: School[]): TalentMod => ({
  kind: "semEscola",
  schools,
});
export const conjuraEscola = (
  school: School,
  every: number,
  cast: string,
  posture?: number,
): TalentMod => ({
  kind: "conjuraEscola",
  school,
  every,
  cast,
  ...(posture !== undefined ? { posture } : {}),
});
export const sequencia = (streak: {
  free?: boolean;
  extras?: Partial<Record<School, StreakExtra>>;
  at?: number;
  bonus?: number;
}): TalentMod => ({ kind: "recurso", streak });
/**
 * A fração do recurso de classe que passa de uma sala para a seguinte; `start`: a fração do teto
 * com que ele começa a corrida.
 */
export const entreSalas = (carry: number, start?: number): TalentMod => ({
  kind: "recurso",
  carry,
  ...(start !== undefined ? { start } : {}),
});
