import { type AmmoStock, ammoOrder } from "./ammo.ts";
import type {
  FighterInput,
  SkillDef,
  Talents,
  WeaponIdentity,
} from "./combat/types.ts";
import {
  type AffixId,
  type AmmoGrade,
  type ClassId,
  type FamilyDef,
  type OffhandId,
  CLASSES,
  FAMILIES,
} from "./content.ts";
import {
  type BalanceHero,
  UNARMED,
  heroDerived,
  heroLoadout,
} from "./equipment.ts";
import type { HeroStats } from "./formulas.ts";
import { type Balance, balance as gameBalance } from "./formulas.ts";
import { legendaryMods, legendaryTalents } from "./items/legendary.ts";
import { type Reference, createReference } from "./reference.ts";
import { compileLoadout } from "./skills/compile.ts";
import type { HeroSkills } from "./skills/tree.ts";
import {
  type AnyHeroSkills,
  type HeroSkillsV2,
  isV2,
} from "./skills/v2/build.ts";
import { compileBuildV2 } from "./skills/v2/compile.ts";
import { KITS_V2 } from "./skills/v2/index.ts";

/** O Véu de Mana do traço da classe (D76) no formato que a luta lê; sem o traço, nada. */
export function traitManaGuard(cls: ClassId): Pick<FighterInput, "manaGuard"> {
  const trait = CLASSES[cls].trait;
  return trait.manaGuard
    ? { manaGuard: { pct: trait.manaGuard, floor: trait.manaGuardFloor ?? 0 } }
    : {};
}

/**
 * As identidades de arma (D79) no formato que a luta lê: o que a família faz e, com punhal, a
 * segunda lâmina. Sem nenhuma, nada (o campo não vai para o lutador).
 */
export function weaponIdentity(
  fam: FamilyDef,
  offhand: OffhandId | null,
  B: Balance = gameBalance,
): Pick<FighterInput, "weapon"> {
  const items = B.cfg.items;
  const w: WeaponIdentity = {
    ...(fam.dotRefresh ? { dotRefresh: true } : {}),
    ...(fam.parry ? { parry: fam.parry } : {}),
    ...(fam.holyBonus ? { holyBonus: fam.holyBonus } : {}),
    ...(fam.doubleShot ? { doubleShot: fam.doubleShot } : {}),
    ...(fam.reach ? { reach: fam.reach } : {}),
    ...(fam.hybridHeal ? { hybridHeal: true } : {}),
    ...(fam.critBleed ? { critBleed: fam.critBleed } : {}),
    ...(fam.singleShot ? { singleShot: fam.singleShot } : {}),
    ...(fam.channel ? { channel: fam.channel } : {}),
    ...(offhand === "punhal" && fam.kind === "melee" && fam.hands === 1
      ? { offDagger: { every: items.offDaggerEvery, mult: items.offDaggerHit } }
      : {}),
  };
  return Object.keys(w).length > 0 ? { weapon: w } : {};
}

type Patch = ReturnType<typeof compileBuildV2>;

/** A build nova compilada para a arma que o herói empunha; `null` na build antiga. */
function buildPatch(
  hero: BalanceHero,
  skills: AnyHeroSkills,
  B: Balance,
  perks: ReturnType<typeof legendaryMods>,
  rules: ReturnType<typeof legendaryTalents> = [],
): Patch | null {
  if (!isV2(skills)) return null;
  const kit = KITS_V2[hero.cls];
  if (!kit) throw new Error(`build nova sem kit para a classe ${hero.cls}`);
  const fam = FAMILIES[hero.equipment.arma?.family ?? UNARMED];
  return compileBuildV2(
    kit,
    skills,
    { hands: fam.hands, aps: fam.aps },
    B,
    perks,
    rules,
  );
}

/** O herói como a build o deixa vestido: sem o escudo quando um nó o tira. */
function wornWith(hero: BalanceHero, patch: Patch | null): BalanceHero {
  if (!patch?.noShield || hero.equipment.secundaria?.offhand !== "escudo")
    return hero;
  const equipment = { ...hero.equipment };
  delete equipment.secundaria;
  return { ...hero, equipment };
}

/**
 * Os nós fundamentais da trilha nos derivados: vida, DEF, MDEF, ameaça, velocidade de ataque, ATQ
 * (o do golpe básico e o das skills) e mana máxima.
 */
function withTracks(d: HeroStats, patch: Patch | null): HeroStats {
  if (!patch) return d;
  const m = patch.mult;
  return {
    ...d,
    hp: Math.round(d.hp * m.hp),
    def: d.def * m.def,
    threat: d.threat * m.threat,
    attacksPerSecond: d.attacksPerSecond * m.attackSpeed,
    ...(patch.penetration !== 0
      ? { penetration: d.penetration + patch.penetration }
      : {}),
    ...(m.mdef !== 1 ? { mdef: d.mdef * m.mdef } : {}),
    ...(m.atk !== 1
      ? { atk: d.atk * m.atk, skillAtk: d.skillAtk * m.atk }
      : {}),
    ...(m.mp !== 1 ? { mp: Math.round(d.mp * m.mp) } : {}),
    ...(m.matk !== 1 ? { matk: d.matk * m.matk } : {}),
    ...(m.flee !== 1 ? { flee: d.flee * m.flee } : {}),
    ...(patch.critMultBonus !== 0
      ? { critMultBonus: d.critMultBonus + patch.critMultBonus }
      : {}),
  };
}

/**
 * Os derivados do herói como a ficha mostra: com a build nova, o que os nós de trilha somam (vida,
 * DEF, ameaça, velocidade de ataque) e sem o escudo que a build tira. Na build antiga é o
 * `heroDerived` de sempre. O traço de Precisão do caçador segue só na luta, como antes.
 */
export function heroBuildStats(
  hero: BalanceHero,
  skills: AnyHeroSkills,
  B: Balance = gameBalance,
): HeroStats {
  const patch = buildPatch(hero, skills, B, {});
  return withTracks(heroDerived(wornWith(hero, patch), B), patch);
}

/**
 * Uma skill da classe como a luta a receberia deste herói, esteja ou não nos slots: o rank, as
 * bifurcações, o que os nós de trilha põem nela e, com `perks`, os lendários vestidos. É o número
 * que a ficha mostra, pelo mesmo caminho do lutador. `null`: a skill não é da classe ou o tier
 * ainda não a liberou.
 */
export function heroSkillDef(
  hero: BalanceHero,
  skills: HeroSkillsV2,
  id: string,
  B: Balance = gameBalance,
  perks = true,
): SkillDef | null {
  const patch = buildPatch(
    hero,
    { ...skills, slots: [id] },
    B,
    perks ? legendaryMods(hero.equipment) : {},
    perks ? legendaryTalents(hero.equipment, hero.cls) : [],
  );
  return patch?.skills[0] ?? null;
}

/**
 * Do herói salvo ao lutador do motor: derivados (com o traço de Precisão do caçador), as skills dos
 * slots compiladas com os lendários, os traços da classe e as poções da faixa. É o mesmo caminho do
 * simulador, do auto-equipar e (na virada) da corrida de verdade.
 *
 * Com a build nova (`HeroSkillsV2`, Fase 3 do rework) entram também o recurso de classe, as regras
 * e os números dos nós de trilha; a build antiga segue como estava.
 */
export function heroFighter(
  hero: BalanceHero,
  skills: AnyHeroSkills,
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
  const perks = legendaryMods(hero.equipment);
  // Os perks de Regra (D146): as regras de classe que os lendários vestidos ligam.
  const rules = legendaryTalents(hero.equipment, hero.cls);
  // A build nova: as skills e o que os nós de trilha e os lendários somam no lutador.
  const patch = buildPatch(hero, skills, B, perks, rules);
  // Sem Escudo, Sem Medo: o escudo equipado não conta (os derivados saem sem ele).
  const worn = wornWith(hero, patch);
  // O traço de Precisão do caçador entra em todos os derivados que a luta pode usar; os nós
  // fundamentais da trilha (vida, DEF, ameaça, velocidade de ataque) também.
  const derived = (ammo: BalanceHero["ammo"]): HeroStats => {
    const d = heroDerived(ammo === worn.ammo ? worn : { ...worn, ammo }, B);
    return withTracks(
      { ...d, hit: d.hit * (1 + (c.trait.hitBonusPct ?? 0)) },
      patch,
    );
  };
  const identity = weaponIdentity(
    fam,
    worn.equipment.secundaria?.offhand ?? null,
    B,
  );
  // Golpes Largos: o golpe básico de duas mãos pega um segundo inimigo (vale o maior alcance).
  if (patch && patch.reach > 0)
    identity.weapon = {
      ...identity.weapon,
      reach: Math.max(identity.weapon?.reach ?? 0, patch.reach),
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
    affixSum(hero, "effectResPct") + (patch?.effectRes ?? 0),
  );
  // Os afixos de luta da Fase 6. Sete somam em campos que a luta já lia (o traço, os nós de trilha
  // e o recurso); três só o equipamento faz e vão em `gear`. Sem o afixo, nada muda no lutador.
  const g = gearFight(hero);
  const talents = gearTalents(patch?.talents, g);
  const lifesteal =
    (c.trait.lifesteal ?? 0) + (patch?.lifesteal ?? 0);
  const shieldBonus = (patch?.shieldBonus ?? 0) + g.shield;
  const resource =
    patch?.resource && g.resourceGain > 0
      ? {
          ...patch.resource,
          gainMult: (patch.resource.gainMult ?? 1) * (1 + g.resourceGain),
        }
      : patch?.resource;
  const gear = {
    ...(g.hitDamage > 0 ? { hitDamage: g.hitDamage } : {}),
    ...(g.areaCut > 0 ? { areaCut: g.areaCut } : {}),
    ...(g.guardHeal > 0 ? { guardHeal: g.guardHeal } : {}),
    ...(g.lifesteal > 0 ? { leech: g.lifesteal } : {}),
  };
  return {
    cls: hero.cls,
    role: c.role,
    // D94: a regra de papel das explosões é da build em uso.
    ...(isV2(skills) && skills.burstFree ? { burstFree: true } : {}),
    stats: ammo ? (ammo.loads[0]?.stats ?? ammo.empty) : derived(hero.ammo),
    ...(ammo ? { ammo } : {}),
    // A build antiga sai sem perk de lendário: eles são escritos contra as skills novas (D90).
    skills: patch?.skills ?? compileLoadout(hero.cls, skills as HeroSkills, B),
    potencyRank: 1,
    lifesteal,
    blockBonus: (c.trait.blockBonus ?? 0) + (patch?.blockBonus ?? 0),
    ...(resource ? { resource } : {}),
    ...(talents ? { talents } : {}),
    ...(Object.keys(gear).length > 0 ? { gear } : {}),
    ...(patch && patch.damageBonus > 0
      ? { damageBonus: patch.damageBonus }
      : {}),
    ...(patch && patch.damageMult !== 1
      ? { damageMult: patch.damageMult }
      : {}),
    ...(patch ? { hands: fam.hands } : {}),
    ...(patch && patch.holyBonus > 0 ? { holyBonus: patch.holyBonus } : {}),
    ...(shieldBonus > 0 ? { shieldBonus } : {}),
    // A DEF do escudo vestido, para o golpe que a soma ao ataque (Golpe de Escudo).
    ...(patch && worn.equipment.secundaria?.offhand === "escudo"
      ? { shieldDef: heroLoadout(worn, B).shieldDef }
      : {}),
    healBonus:
      (c.trait.healBonus ?? 0) +
      (fam.healBonus ?? 0) +
      affixSum(hero, "healPct") +
      (patch?.healBonus ?? 0),
    hotBonus: (c.trait.hotBonus ?? 0) + (patch?.hotBonus ?? 0),
    ...(patch && patch.dotBonus > 0 ? { dotBonus: patch.dotBonus } : {}),
    ...(patch && patch.leechBonus > 0 ? { leechBonus: patch.leechBonus } : {}),
    poisonBonus: (c.trait.poisonBonus ?? 0) + (patch?.poisonBonus ?? 0),
    ...(patch && patch.critBonus !== 0 ? { critBonus: patch.critBonus } : {}),
    ...(patch && patch.dodgeBonus !== 0
      ? { dodgeBonus: patch.dodgeBonus }
      : {}),
    // O auto-ataque mágico é da arma (cajado e cetro, 60%). Desde a D76 o traço do mago não é mais
    // um número de auto-ataque: é o Véu de Mana.
    magicAutoAttack: fam.magicAutoAttack ?? 0.6,
    ...traitManaGuard(hero.cls),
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
    ...(fam.impactMult ? { impactMult: fam.impactMult } : {}),
    ...identity,
    ...(effectRes > 0 ? { effectRes } : {}),
    potions: opts.potions ?? {
      hp: R.potionHp(hero.level),
      mp: R.potionMp(hero.level),
      stock: 100,
    },
    ...(opts.potionAt ? { potionAt: opts.potionAt } : {}),
  };
}

/** Os afixos de luta da Fase 6 somados em tudo o que o herói veste. */
function gearFight(hero: BalanceHero) {
  return {
    lifesteal: affixSum(hero, "lifestealPct"),
    hitDamage: affixSum(hero, "hitDamagePct"),
    resourceGain: affixSum(hero, "resourceGainPct"),
    effectTime: affixSum(hero, "effectTimePct"),
    shield: affixSum(hero, "shieldPowerPct"),
    impact: affixSum(hero, "impactPct"),
    potion: affixSum(hero, "potionPct"),
    vsStated: affixSum(hero, "vsStatedPct"),
    areaCut: affixSum(hero, "areaCutPct"),
    guardHeal: affixSum(hero, "guardHealPct"),
  };
}

/**
 * Os nós de trilha do herói com o que o equipamento soma por cima: impacto na Postura, duração do
 * que ele põe (dano contínuo, cura contínua e enfraquecimento), dano em alvo com estado e o valor
 * da poção (a que bebe e a que arremessa). Sem afixo nenhum, devolve os nós como vieram.
 */
function gearTalents(
  base: Talents | undefined,
  g: ReturnType<typeof gearFight>,
): Talents | undefined {
  if (g.impact + g.effectTime + g.vsStated + g.potion <= 0) return base;
  const out: Talents = { ...base };
  if (g.impact > 0) out.impact = (out.impact ?? 0) + g.impact;
  if (g.effectTime > 0) {
    out.dotTime = (out.dotTime ?? 0) + g.effectTime;
    out.hotTime = (out.hotTime ?? 0) + g.effectTime;
    out.debuffTime = (out.debuffTime ?? 0) + g.effectTime;
  }
  if (g.vsStated > 0) out.vsStated = (out.vsStated ?? 0) + g.vsStated;
  if (g.potion > 0) {
    out.potionSelf = (out.potionSelf ?? 0) + g.potion;
    out.potionThrow = (out.potionThrow ?? 0) + g.potion;
  }
  return out;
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
