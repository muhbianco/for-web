import type { ClassId } from "../content.ts";
import type { Equipment, ItemInstance } from "../equipment.ts";
import { type Balance, balance as gameBalance } from "../formulas.ts";
import type { SkillMod, TalentMod } from "../skills/v2/schema.ts";
import type { ItemBase } from "./generate.ts";
import {
  type ItemPerk,
  JOB_XP_PERK,
  perkMods,
  perkTalents,
  perkText,
  perkValue,
} from "./perks.ts";
import { perkCapOf } from "./supreme.ts";

/**
 * Lendários (spec §9.5): raridade Lendário com 3 afixos e um efeito único. O spec dá 8 exemplos
 * ("2 por classe e um por família"); os que faltam são conteúdo a definir (P49).
 *
 * Desde 27/11/2026 o efeito é um perk (items/perks.ts): o lendário cai com o perk de origem (o do
 * spec, abaixo) e o Ferreiro rola outro numa skill da classe de quem rola, com o tamanho na faixa
 * da skill; com Essência, ganha um 2º perk. O item guarda os perks rolados em `perks`; sem eles,
 * vale o de origem.
 */

export interface LegendaryDef {
  id: string;
  name: string;
  /** Classe que tira proveito (o item pode ser vestido por quem pode vestir a base). */
  cls: ClassId | null;
  base: ItemBase;
  /** O perk com que o lendário cai (o efeito do spec). */
  perk: ItemPerk;
}

export const LEGENDARIES: LegendaryDef[] = [
  {
    id: "machado-do-rugido",
    name: "Machado do Rugido",
    cls: "guerreiro",
    base: { slot: "arma", family: "machado" },
    perk: { skill: "grito-de-guerra", value: 0.8, v: 2 },
  },
  {
    id: "egide-do-juramento",
    name: "Égide do Juramento",
    cls: "paladino",
    base: { slot: "secundaria", offhand: "escudo" },
    perk: { skill: "escudo-da-fe", value: 0.1, v: 2 },
  },
  {
    id: "cajado-da-aurora",
    name: "Cajado da Aurora",
    cls: "padre",
    base: { slot: "arma", family: "cajado" },
    perk: { skill: "curar", value: 0.15, v: 2 },
  },
  {
    id: "bastao-do-carvalho-velho",
    name: "Bastão do Carvalho Velho",
    cls: "druida",
    base: { slot: "arma", family: "bastao" },
    perk: { skill: "rejuvenescer", value: 0.12, v: 2 },
  },
  {
    id: "cetro-das-cinzas",
    name: "Cetro das Cinzas",
    cls: "mago",
    base: { slot: "arma", family: "cetro" },
    perk: { skill: "explosao-de-fogo", value: 0.12, v: 2 },
  },
  {
    id: "arco-do-vendaval",
    name: "Arco do Vendaval",
    cls: "cacador",
    base: { slot: "arma", family: "arco" },
    perk: { skill: "chuva-de-flechas", value: 0.2, v: 2 },
  },
  {
    id: "katar-bicefalo",
    name: "Katar Bicéfalo",
    cls: "assassino",
    base: { slot: "arma", family: "katar" },
    perk: { skill: "emboscada", value: 0.12, v: 2 },
  },
  // As duas classes da Fase 5 (D145, 20/12/2026; o dono reabriu a lista: "Tudo o que falta"). Cada
  // uma numa família que ela usa e que não tinha lendário com nome (o bastão é do druida, o katar do
  // assassino e o cetro do mago), com o perk no meio da faixa de uma skill do T1 que as builds da
  // classe levam, como nos outros.
  {
    id: "lanca-do-punho-de-ferro",
    name: "Lança do Punho de Ferro",
    cls: "monge",
    base: { slot: "arma", family: "lanca" },
    perk: { skill: "palma-de-ferro", value: 0.12, v: 2 },
  },
  {
    id: "besta-do-enxofre",
    name: "Besta do Enxofre",
    cls: "alquimista",
    base: { slot: "arma", family: "besta" },
    perk: { skill: "fogo-alquimico", value: 0.12, v: 2 },
  },
  {
    id: "coroa-do-mentor",
    name: "Coroa do Mentor",
    cls: null,
    base: { slot: "elmo", weight: "leve" },
    perk: { skill: JOB_XP_PERK, value: 0.05 },
  },
];

export function legendaryOf(item: ItemInstance): LegendaryDef | undefined {
  return item.legendary
    ? LEGENDARIES.find((l) => l.id === item.legendary)
    : undefined;
}

/** O texto do perk de origem do lendário (a lista de drops da TV). */
export function legendaryText(def: LegendaryDef): string {
  return perkText(def.perk) ?? "";
}

/** Os perks do item: os rolados no Ferreiro; sem eles, o de origem do lendário; fora do Lendário, nenhum. */
export function itemPerks(item: ItemInstance): ItemPerk[] {
  if (item.rarity !== "lendario") return [];
  // D68: 2 perks só na Arma Suprema; num lendário comum, um 2º perk gravado antes não vale.
  if (item.perks) return item.perks.slice(0, perkCapOf(item));
  const def = legendaryOf(item);
  return def ? [def.perk] : [];
}

/**
 * O perk que vale em cada skill com o equipamento vestido: o mesmo perk em mais de um item não soma,
 * conta o maior (D90; somando, oito cópias de um perk valiam mais de 100 níveis de Região). O valor
 * sai na faixa de hoje (`perkValue`).
 */
export function wornPerks(eq: Equipment): Record<string, number> {
  const out: Record<string, number> = {};
  for (const it of Object.values(eq) as (ItemInstance | undefined)[])
    for (const p of it ? itemPerks(it) : []) {
      if (p.skill === JOB_XP_PERK) continue;
      const v = perkValue(p);
      if (v > (out[p.skill] ?? -Infinity)) out[p.skill] = v;
    }
  return out;
}

/** Os efeitos dos perks que o equipamento dá, por skill, para a compilação da build nova. */
export function legendaryMods(eq: Equipment): Record<string, SkillMod[]> {
  const out: Record<string, SkillMod[]> = {};
  for (const [skill, value] of Object.entries(wornPerks(eq))) {
    const mods = perkMods({ skill, value, v: 2 });
    if (mods.length > 0) out[skill] = mods;
  }
  return out;
}

/**
 * As regras de classe que os perks de Regra vestidos ligam (D146), para a compilação da build nova:
 * só os da classe do herói, e o mesmo perk em mais de um item vale uma vez. Em ordem de id, para a
 * ordem dos itens no corpo não mudar a luta.
 */
export function legendaryTalents(eq: Equipment, cls: ClassId): TalentMod[] {
  const out: TalentMod[] = [];
  for (const skill of Object.keys(wornPerks(eq)).sort())
    out.push(...perkTalents({ skill, value: 1, v: 2 }, cls));
  return out;
}

/** Bônus de XP de job somado do equipamento (o perk da Coroa do Mentor). */
export function jobXpBonus(eq: Equipment): number {
  let n = 0;
  for (const it of Object.values(eq) as (ItemInstance | undefined)[])
    for (const p of it ? itemPerks(it) : [])
      if (p.skill === JOB_XP_PERK) n += p.value;
  return n;
}

/**
 * O XP de job de um XP ganho na corrida: a fração do config (§13) com o +x% dos perks de XP de job
 * que o herói veste (a Coroa do Mentor; até 27/11/2026 o bônus não era aplicado em lugar nenhum).
 */
export function jobXpOf(
  xp: number,
  eq: Equipment,
  B: Balance = gameBalance,
): number {
  return Math.floor(xp * B.cfg.xp.jobShare * (1 + jobXpBonus(eq)));
}
