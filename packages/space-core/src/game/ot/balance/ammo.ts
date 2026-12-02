import type { AmmoGrade } from "./content.ts";

/**
 * A munição do arco e da besta (spec §9.2; D75, 02/12/2026). Cada ataque básico gasta 1 da munição
 * em uso; as skills não gastam. Acabou a escolhida, o herói passa para a mais barata que ainda tem;
 * acabou tudo, atira improvisado (`cfg.items.noAmmoPenalty`). É a mesma ordem na luta, no acerto de
 * contas e nas telas, por isso mora aqui.
 *
 * Até o motor 29 a luta não olhava o estoque: sem flecha o herói atirava igual à comum, uma única
 * rúnica dava o bônus a corrida inteira e a mais cara era sempre gasta primeiro.
 */

/** O estoque de cada munição (contador da conta, sem limite, como a poção). */
export type AmmoStock = Partial<Record<AmmoGrade, number>>;

/** Da mais barata para a mais cara. */
export const AMMO_BY_PRICE: readonly AmmoGrade[] = [
  "comum",
  "afiada",
  "runica",
];

const has = (stock: AmmoStock, g: AmmoGrade): boolean =>
  Math.floor(stock[g] ?? 0) > 0;

/**
 * A ordem em que o herói atira, só com o que ele tem: a escolhida e depois da mais barata para a mais
 * cara. Sem escolha (ou com a escolhida zerada), começa pela mais barata.
 */
export function ammoOrder(stock: AmmoStock, chosen?: AmmoGrade): AmmoGrade[] {
  const out: AmmoGrade[] = [];
  if (chosen && has(stock, chosen)) out.push(chosen);
  for (const g of AMMO_BY_PRICE) if (g !== chosen && has(stock, g)) out.push(g);
  return out;
}

/** A munição que sai no primeiro tiro; `null` quando o herói não tem nenhuma. */
export function ammoInUse(
  stock: AmmoStock,
  chosen?: AmmoGrade,
): AmmoGrade | null {
  return ammoOrder(stock, chosen)[0] ?? null;
}

/** Quantas flechas o herói tem ao todo. */
export function ammoTotal(stock: AmmoStock): number {
  let n = 0;
  for (const g of AMMO_BY_PRICE) n += Math.max(0, Math.floor(stock[g] ?? 0));
  return n;
}

/** A soma de vários gastos (o de cada sala da corrida). */
export function ammoSum(parts: readonly (AmmoStock | undefined)[]): AmmoStock {
  const out: AmmoStock = {};
  for (const p of parts)
    for (const g of AMMO_BY_PRICE) {
      const n = Math.max(0, Math.floor(p?.[g] ?? 0));
      if (n > 0) out[g] = (out[g] ?? 0) + n;
    }
  return out;
}

/**
 * O que `shots` ataques básicos gastam de cada munição, na ordem do herói. O que passa do estoque é
 * tiro improvisado: não gasta nada.
 */
export function ammoSpend(
  stock: AmmoStock,
  chosen: AmmoGrade | undefined,
  shots: number,
): { spent: AmmoStock; improvised: number } {
  const spent: AmmoStock = {};
  let left = Math.max(0, Math.floor(shots));
  for (const g of ammoOrder(stock, chosen)) {
    if (left <= 0) break;
    const take = Math.min(left, Math.floor(stock[g] ?? 0));
    if (take > 0) spent[g] = take;
    left -= take;
  }
  return { spent, improvised: left };
}
