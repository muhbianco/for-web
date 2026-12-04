import type { RarityId } from "../content.ts";
import type { ItemInstance } from "../equipment.ts";
import { type Balance, balance as gameBalance } from "../formulas.ts";
import { supremeWorth } from "./supreme.ts";
import type { AffixId } from "../content.ts";
import {
  type Material,
  type RandomSource,
  affixCount,
  allowedAffixes,
  materialOf,
  rollAffixValue,
  rollAffixes,
} from "./generate.ts";

/**
 * O Ferreiro (spec §9.6 e §10), com a regra do spec inteira (decisão do dono de 25/11/2026, D3):
 * refina arma, armadura e escudo; até o +4 é certo; a falha do +5 ao +7 perde só o ouro e o minério;
 * do +8 ao +10 a falha também derruba 1 nível, a não ser que se gaste uma Pedra de Proteção. Nunca
 * destrói o item. Reforjar sorteia os afixos de novo; Reencantar troca um só (Fase 6); desmontar
 * vira minério.
 */

export interface RefineCost {
  gold: number;
  ore: { material: Material; count: number };
}

/** Refina? Arma, as 4 peças de armadura e a mão secundária quando é escudo. */
export function refinable(item: ItemInstance): boolean {
  if (item.slot === "colar" || item.slot === "anel") return false;
  if (item.slot === "secundaria") return item.offhand === "escudo";
  return true;
}

/** Custo da tentativa de levar o item de `refine` para `refine + 1`. */
export function refineCostOf(
  item: ItemInstance,
  B: Balance = gameBalance,
): RefineCost | null {
  if (!refinable(item) || item.refine >= B.cfg.refine.max) return null;
  const c = B.refineCost(item.ilvl, item.refine + 1);
  return {
    gold: c.gold,
    ore: { material: materialOf(item.ilvl), count: c.ore },
  };
}

/**
 * A Pedra de Proteção serve nesta tentativa? Só quando a falha derrubaria o nível (P48). Fora disso o
 * pedido de proteger é ignorado: nem gasta, nem exige ter pedra (26/11/2026, o pedido ficava preso
 * de um item para outro e travava o refino com "sem pedra").
 */
export function stoneMatters(
  item: ItemInstance,
  B: Balance = gameBalance,
): boolean {
  return (
    refineCostOf(item, B) !== null && B.refineFailure(item.refine) === "cai"
  );
}

export type RefineOutcome =
  | { kind: "subiu"; item: ItemInstance }
  | { kind: "falhou"; item: ItemInstance }
  | { kind: "caiu"; item: ItemInstance }
  | { kind: "protegido"; item: ItemInstance };

export type RefineError = "nao-refinavel" | "no-maximo" | "sem-pedra";

/**
 * Uma tentativa. Quem chama já cobrou o custo (refineCostOf) e, se `protect`, a Pedra de Proteção.
 * A Pedra só faz diferença quando a falha derrubaria o nível; antes disso ela não é gasta (P48).
 */
export function refineAttempt(
  item: ItemInstance,
  rng: RandomSource,
  opts: { protect?: boolean } = {},
  B: Balance = gameBalance,
):
  | { ok: true; outcome: RefineOutcome; stoneUsed: boolean }
  | { ok: false; error: RefineError } {
  if (!refinable(item)) return { ok: false, error: "nao-refinavel" };
  if (item.refine >= B.cfg.refine.max) return { ok: false, error: "no-maximo" };
  const chance = B.refineChance(item.refine);
  if (rng.next() < chance)
    return {
      ok: true,
      outcome: { kind: "subiu", item: { ...item, refine: item.refine + 1 } },
      stoneUsed: false,
    };
  if (B.refineFailure(item.refine) === "custo")
    return { ok: true, outcome: { kind: "falhou", item }, stoneUsed: false };
  if (opts.protect)
    return { ok: true, outcome: { kind: "protegido", item }, stoneUsed: true };
  return {
    ok: true,
    outcome: { kind: "caiu", item: { ...item, refine: item.refine - 1 } },
    stoneUsed: false,
  };
}

/** Reforjar: sorteia os afixos de novo, mantendo raridade, refino e o efeito lendário. */
export function reforgeCost(
  item: ItemInstance,
  B: Balance = gameBalance,
): RefineCost {
  return {
    gold: 30 * B.lacaioGold(item.ilvl),
    ore: { material: materialOf(item.ilvl), count: 5 },
  };
}

export function reforge(
  item: ItemInstance,
  rng: RandomSource,
  B: Balance = gameBalance,
): ItemInstance {
  const offhand = item.slot === "secundaria" ? item.offhand : undefined;
  const affixes = rollAffixes(
    item.slot,
    item.ilvl,
    affixCount(item.slot, item.rarity),
    rng,
    offhand,
    B,
    item.rarity,
  );
  return { ...item, affixes };
}

/**
 * Reencantar (Fase 6, 09-rework-itens.md seção 4): troca UM afixo da peça por outro, sorteado entre
 * os que o slot aceita e a peça não tem (o que sai não volta na mesma troca). Os outros afixos, a
 * raridade, o refino e os perks ficam. Cada troca na mesma peça custa o dobro da anterior: é a
 * saída para quem achou a peça quase certa, não um jeito de escolher os afixos todos.
 */
export function reenchantOptions(item: ItemInstance): AffixId[] {
  const have = new Set(item.affixes.map((a) => a.id));
  const offhand = item.slot === "secundaria" ? item.offhand : undefined;
  return allowedAffixes(item.slot, offhand).filter((id) => !have.has(id));
}

/** O custo da próxima troca nesta peça; `null` quando ela já chegou ao teto de trocas. */
export function reenchantCost(
  item: ItemInstance,
  B: Balance = gameBalance,
): RefineCost | null {
  const r = B.cfg.reenchant;
  const done = item.reenchants ?? 0;
  if (done >= r.max) return null;
  return {
    gold: Math.round(r.gold * B.lacaioGold(item.ilvl) * r.growth ** done),
    ore: { material: materialOf(item.ilvl), count: r.ore },
  };
}

export type ReenchantError = "sem-afixo" | "reencanto-no-maximo";

/** A troca do afixo `index`. Quem chama já cobrou o custo (reenchantCost). */
export function reenchant(
  item: ItemInstance,
  index: number,
  rng: RandomSource,
  B: Balance = gameBalance,
): { ok: true; item: ItemInstance } | { ok: false; error: ReenchantError } {
  if ((item.reenchants ?? 0) >= B.cfg.reenchant.max)
    return { ok: false, error: "reencanto-no-maximo" };
  const pool = reenchantOptions(item);
  if (!item.affixes[index] || pool.length === 0)
    return { ok: false, error: "sem-afixo" };
  const id = pool[Math.floor(rng.next() * pool.length)]!;
  const value = rollAffixValue(id, item.ilvl, rng, B, item.rarity);
  return {
    ok: true,
    item: {
      ...item,
      affixes: item.affixes.map((a, i) => (i === index ? { id, value } : a)),
      reenchants: (item.reenchants ?? 0) + 1,
    },
  };
}

/**
 * §10: desmontar → minérios da região (Comum 1, Incomum 2, Raro 4, Épico 8, Lendário 16) e, do
 * lendário, Essência (`legendaryPerks.dismantleEssence`: 2 desde 27/11/2026; o spec dava 1).
 */
const DISMANTLE: Record<RarityId, number> = {
  comum: 1,
  incomum: 2,
  raro: 4,
  epico: 8,
  lendario: 16,
};

export function dismantle(
  item: ItemInstance,
  B: Balance = gameBalance,
): {
  ore: { material: Material; count: number };
  essence: number;
} {
  // D68: a Suprema vale as lendárias que a forja dela consumiu (D111: 3, ou 5 na de antes).
  const n = supremeWorth(item, B);
  return {
    ore: { material: materialOf(item.ilvl), count: DISMANTLE[item.rarity] * n },
    essence:
      item.rarity === "lendario"
        ? B.cfg.legendaryPerks.dismantleEssence * n
        : 0,
  };
}
