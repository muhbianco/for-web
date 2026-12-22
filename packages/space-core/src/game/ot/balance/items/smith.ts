import type { RarityId } from "../content.ts";
import type { ItemInstance } from "../equipment.ts";
import { type Balance, balance as gameBalance } from "../formulas.ts";
import { supremeWorth } from "./supreme.ts";
import {
  type Material,
  type RandomSource,
  affixCount,
  materialOf,
  rollAffixes,
} from "./generate.ts";

/**
 * O Ferreiro (spec §9.6 e §10), com o refino na escada de 20 (D158, 22/12/2026): refina arma, armadura
 * e escudo; até o +8 é certo; a falha até o +15 perde só o ouro e o minério; do +16 ao +20 ela também
 * derruba 1 nível, a não ser que se gaste uma Pedra de Proteção. Nunca destrói o item, e cada falha
 * num nível deixa aquele nível mais fácil naquele item. Reforjar sorteia de novo os afixos que não
 * estão travados (D159); desmontar vira minério.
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

/** As falhas que o item já tem no nível que vai tentar agora (D158). */
export function refineFails(item: ItemInstance): number {
  return item.fails?.[item.refine + 1] ?? 0;
}

/** A chance da próxima tentativa deste item, já com o que as falhas dele somaram. */
export function refineChanceOf(
  item: ItemInstance,
  B: Balance = gameBalance,
): number {
  return refinable(item) ? B.refineChance(item.refine, refineFails(item)) : 0;
}

/**
 * O item com o refino `refine` e a falha de agora (no nível `failed`) contada. As falhas dos níveis por
 * onde ele não passa mais saem: abaixo do primeiro que derruba, o refino não volta atrás.
 */
function withRefine<T extends ItemInstance>(
  item: T,
  refine: number,
  failed: number | null,
  B: Balance,
): T {
  const { fails: old, ...rest } = item;
  const fails = { ...old };
  if (failed !== null) fails[failed] = (fails[failed] ?? 0) + 1;
  const safe = B.cfg.refine.dropFromTarget - 2;
  const floor = refine >= B.cfg.refine.max ? refine : Math.min(refine, safe);
  for (const target of Object.keys(fails))
    if (Number(target) <= floor) delete fails[target];
  return {
    ...rest,
    refine,
    ...(Object.keys(fails).length > 0 ? { fails } : {}),
  } as T;
}

export type RefineOutcome =
  | { kind: "subiu"; item: ItemInstance }
  | { kind: "falhou"; item: ItemInstance }
  | { kind: "caiu"; item: ItemInstance }
  | { kind: "protegido"; item: ItemInstance };

export type RefineError = "nao-refinavel" | "no-maximo" | "sem-pedra";

/**
 * Uma tentativa. Quem chama já cobrou o custo (refineCostOf) e, se `protect`, a Pedra de Proteção.
 * A Pedra só faz diferença quando a falha derrubaria o nível; antes disso ela não é gasta (P48). A
 * falha conta para o nível tentado, com Pedra ou sem (D158).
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
  const from = item.refine;
  const target = from + 1;
  if (rng.next() < refineChanceOf(item, B))
    return {
      ok: true,
      outcome: { kind: "subiu", item: withRefine(item, target, null, B) },
      stoneUsed: false,
    };
  const stay = withRefine(item, from, target, B);
  if (B.refineFailure(from) === "custo")
    return {
      ok: true,
      outcome: { kind: "falhou", item: stay },
      stoneUsed: false,
    };
  if (opts.protect)
    return {
      ok: true,
      outcome: { kind: "protegido", item: stay },
      stoneUsed: true,
    };
  return {
    ok: true,
    outcome: { kind: "caiu", item: withRefine(item, from - 1, target, B) },
    stoneUsed: false,
  };
}

/**
 * As travas do Reforjar servem nesta peça? Posições de afixos que ela tem, sem repetir, e sobra pelo
 * menos um afixo solto para sortear (D159).
 */
export function validLocks(
  item: ItemInstance,
  locks: readonly number[],
): boolean {
  const n = item.affixes.length;
  return (
    n > 0 &&
    locks.length < n &&
    new Set(locks).size === locks.length &&
    locks.every((i) => Number.isInteger(i) && i >= 0 && i < n)
  );
}

/** O custo de reforjar com `locks` afixos travados: cada trava multiplica o ouro (D159). */
export function reforgeCost(
  item: ItemInstance,
  locks = 0,
  B: Balance = gameBalance,
): RefineCost {
  const r = B.cfg.reforge;
  return {
    gold: r.gold * B.lacaioGold(item.ilvl) * r.lockGrowth ** locks,
    ore: { material: materialOf(item.ilvl), count: r.ore },
  };
}

/**
 * Reforjar: sorteia de novo os afixos soltos, mantendo os travados (no lugar deles), a raridade, o
 * refino e o efeito lendário. O afixo que sai pode voltar, com outro valor: é assim que se melhora o
 * número de um afixo certo. Sem trava, é o sorteio da peça inteira.
 */
export function reforge(
  item: ItemInstance,
  rng: RandomSource,
  locks: readonly number[] = [],
  B: Balance = gameBalance,
): ItemInstance {
  const offhand = item.slot === "secundaria" ? item.offhand : undefined;
  const count = affixCount(item.slot, item.rarity);
  const kept = new Map(locks.map((i) => [i, item.affixes[i]!]));
  // Quem trava paga por pelo menos um afixo novo, mesmo na peça antiga com mais afixos que a raridade dá.
  const free = kept.size > 0 ? Math.max(1, count - kept.size) : count;
  const rolled = rollAffixes(
    item.slot,
    item.ilvl,
    free,
    rng,
    offhand,
    B,
    item.rarity,
    [...kept.values()].map((a) => a.id),
  );
  const affixes: ItemInstance["affixes"] = [];
  for (let i = 0; i < Math.max(count, item.affixes.length); i++) {
    const a = kept.get(i) ?? rolled.shift();
    if (a) affixes.push(a);
  }
  return { ...item, affixes };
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
