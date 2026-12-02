import { type AmmoStock, ammoOrder } from "./ammo.ts";
import type { FighterInput } from "./combat/types.ts";
import { type AffixId, type AmmoGrade, CLASSES, FAMILIES } from "./content.ts";
import { type BalanceHero, UNARMED, heroDerived } from "./equipment.ts";
import { type Balance, balance as gameBalance } from "./formulas.ts";
import { legendaryMods } from "./items/legendary.ts";
import { type Reference, createReference } from "./reference.ts";
import { compileLoadout } from "./skills/compile.ts";
import type { HeroSkills } from "./skills/tree.ts";

/**
 * Do herói salvo ao lutador do motor: derivados (com o traço de Precisão do caçador), as skills dos
 * slots compiladas com os lendários, os traços da classe e as poções da faixa. É o mesmo caminho do
 * simulador, do auto-equipar e (na virada) da corrida de verdade.
 */
export function heroFighter(
  hero: BalanceHero,
  skills: HeroSkills,
  opts: {
    potions?: FighterInput["potions"];
    potionAt?: { hp: number; mp: number };
    /**
     * D75: o estoque de munição do herói e a que ele escolheu usar. Com o campo (a corrida de
     * verdade), cada ataque básico de arco ou besta gasta 1 e, sem nenhuma, o tiro é improvisado. Sem
     * o campo (simulador, calibragem, auto-equipar), a munição de `hero.ammo` não acaba.
     */
    ammo?: { stock: AmmoStock; chosen?: AmmoGrade };
  } = {},
  B: Balance = gameBalance,
  R: Reference = createReference(B),
): FighterInput {
  const c = CLASSES[hero.cls];
  const fam = FAMILIES[hero.equipment.arma?.family ?? UNARMED];
  // O traço de Precisão do caçador entra em todos os derivados que a luta pode usar.
  const derived = (ammo: BalanceHero["ammo"]) => {
    const d = heroDerived(ammo === hero.ammo ? hero : { ...hero, ammo }, B);
    return { ...d, hit: d.hit * (1 + (c.trait.hitBonusPct ?? 0)) };
  };
  const stock = fam.kind === "ranged" ? opts.ammo : undefined;
  const ammo = stock
    ? {
        loads: ammoOrder(stock.stock, stock.chosen).map((grade) => ({
          grade,
          stock: Math.floor(stock.stock[grade] ?? 0),
          stats: derived(grade),
        })),
        empty: derived("nenhuma"),
      }
    : null;
  const effectRes = Math.min(
    B.cfg.items.effectResCap,
    affixSum(hero, "effectResPct"),
  );
  return {
    cls: hero.cls,
    role: c.role,
    stats: ammo ? (ammo.loads[0]?.stats ?? ammo.empty) : derived(hero.ammo),
    ...(ammo ? { ammo } : {}),
    skills: compileLoadout(hero.cls, skills, B, legendaryMods(hero.equipment)),
    potencyRank: 1,
    lifesteal: c.trait.lifesteal ?? 0,
    blockBonus: c.trait.blockBonus ?? 0,
    healBonus:
      (c.trait.healBonus ?? 0) +
      (fam.healBonus ?? 0) +
      affixSum(hero, "healPct"),
    hotBonus: c.trait.hotBonus ?? 0,
    poisonBonus: c.trait.poisonBonus ?? 0,
    // O traço manda no dele (mago); nas outras classes vale o da arma mágica. Até o motor 29 a arma
    // vinha na frente e o número do traço do mago não era lido (D75). Hoje os dois são 60%.
    magicAutoAttack: c.trait.magicAutoAttack ?? fam.magicAutoAttack ?? 0.6,
    // Os especiais de arma que agem na luta (§9.2). Até o motor 28 o machado e o martelo traziam o
    // número no conteúdo e ninguém lia.
    ...(fam.aoeBonus ? { areaBonus: fam.aoeBonus } : {}),
    ...(fam.stunChance
      ? {
          weaponStun: {
            chance: fam.stunChance,
            durationMs: fam.stunMs ?? 1000,
          },
        }
      : {}),
    ...(effectRes > 0 ? { effectRes } : {}),
    potions: opts.potions ?? {
      hp: R.potionHp(hero.level),
      mp: R.potionMp(hero.level),
      stock: 100,
    },
    ...(opts.potionAt ? { potionAt: opts.potionAt } : {}),
  };
}

/**
 * A soma de um afixo que age na luta e não nos derivados (+% de cura causada, +% de resistência a
 * efeitos) em tudo o que o herói veste.
 */
function affixSum(hero: BalanceHero, id: AffixId): number {
  let n = 0;
  for (const it of Object.values(hero.equipment))
    for (const a of it?.affixes ?? []) if (a.id === id) n += a.value;
  return n;
}
