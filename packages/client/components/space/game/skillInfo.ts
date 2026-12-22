import {
  type ClassId,
  type Condition,
  type HeroSkillsV2,
  type HeroStats,
  type HeroV5,
  type RpgRunMemberView,
  type SkillDef,
  type SkillInfo,
  freshBuild,
  isV2,
  KITS_V2,
  skillInfoOf,
  skillOf,
} from "@muchat/space-core/game/ot/balance";

import {
  type BuildSkillRow,
  type NewBuildHero,
  type SkillPerkSource,
  type SkillRow,
  baseSkillDef,
  buildSkillNumbers,
  derivedOf,
  resourceName,
  skillConditions,
  skillNumbers,
  skillPerkSources,
} from "./heroModel";

/** O que o detalhe de uma skill mostra (montado só com o detalhe aberto). */
export interface SkillTipInfo {
  cls: ClassId;
  content: SkillInfo;
  /** A skill compilada (os pontos e os lendários de quem joga, ou a de base). */
  def: SkillDef;
  /** O nome do recurso da classe (Fúria), para as frases de gasto e ganho. */
  resource?: string;
  /** Os atributos de quem usa (os números prontos); null: a skill de outra pessoa. */
  stats: HeroStats | null;
  mana: number;
  cooldownS: number;
  /** A IA da skill; sem ela, a linha não aparece (a de outra pessoa o app não sabe). */
  ai?: Condition[];
  customAi?: boolean;
  learned?: boolean;
  /** 0–3 nos slots, ou −1. */
  slot?: number;
  build?: { potency: number; efficiency: number };
  mechanics?: { name: string; ups: number }[];
  /** Na build nova: o rank e o nome das opções de bifurcação escolhidas. */
  rank?: number;
  picks?: string[];
  /** Os números são os de base (quem assiste não recebe os pontos de quem joga). */
  base?: boolean;
  /**
   * Perks lendários vestidos que fortalecem a skill (27/11/2026): de onde vêm e a mesma skill sem
   * eles, para o detalhe mostrar o que cada perk mudou.
   */
  perks?: SkillPerkSource[];
  baseDef?: SkillDef;
  baseMana?: number;
  baseCooldownS?: number;
}

/** A skill na ficha (aprendida ou não): os pontos marcados entram como no detalhe ao lado. */
export function heroSkillInfo(h: HeroV5, row: SkillRow): SkillTipInfo {
  return {
    cls: h.cls,
    content: row.content,
    def: row.numbers.def,
    stats: derivedOf(h),
    mana: row.numbers.mana,
    cooldownS: row.numbers.cooldownS,
    ai: h.skills.ai[row.content.id] ?? row.content.ai,
    customAi: !!h.skills.ai[row.content.id],
    learned: row.learned,
    slot: row.slot,
    build: row.learned
      ? { potency: row.build.potency, efficiency: row.build.efficiency }
      : undefined,
    mechanics: row.mechanics
      .filter((m) => m.ups > 0)
      .map((m) => ({ name: m.name, ups: m.ups })),
  };
}

/** A comparação com a mesma skill sem os perks vestidos, na build nova. */
function perkCompareV2(
  h: HeroV5,
  skills: HeroSkillsV2,
  content: BuildSkillRow["content"],
): Pick<SkillTipInfo, "perks" | "baseDef" | "baseMana" | "baseCooldownS"> {
  const perks = skillPerkSources(h, content.id);
  if (perks.length === 0) return {};
  const without = buildSkillNumbers(h, skills, content, undefined, false);
  return {
    perks,
    baseDef: without.def,
    baseMana: without.mana,
    baseCooldownS: without.cooldownS,
  };
}

/** Os nomes das opções de bifurcação escolhidas numa skill. */
const pickNames = (row: BuildSkillRow): string[] =>
  row.picks.flatMap((p, i) => {
    const fork = row.content.forks[i];
    return p && fork ? [fork[p].name] : [];
  });

/** A skill na ficha da build nova: o rank, as bifurcações e os nós marcados entram como no detalhe. */
export function heroBuildSkillInfo(
  h: NewBuildHero,
  row: BuildSkillRow,
  skills: HeroSkillsV2 = h.skills,
): SkillTipInfo {
  const id = row.content.id;
  return {
    cls: h.cls,
    content: row.content,
    def: row.numbers.def,
    resource: resourceName(h.cls),
    stats: derivedOf({ ...h, skills }),
    mana: row.numbers.mana,
    cooldownS: row.numbers.cooldownS,
    ai: h.skills.ai[id] ?? row.ai,
    customAi: !!h.skills.ai[id],
    learned: row.learned,
    slot: row.slot,
    ...(row.learned ? { rank: row.rank, picks: pickNames(row) } : {}),
    ...perkCompareV2(h, skills, row.content),
  };
}

/**
 * A skill na barra da corrida: a mana e a recarga são as da corrida (o servidor manda as finais de
 * cada um). Na minha, o texto sai dos meus pontos; na de quem eu assisto, da skill de base.
 */
export function runSkillInfo(
  member: RpgRunMemberView,
  s: { id: string; mana: number; cd_ms: number },
  hero: HeroV5 | null,
): SkillTipInfo | null {
  const info = skillInfoOf(member.cls, s.id);
  const base = baseSkillDef(member.cls, s.id);
  if (!info || !base) return null;
  const common = {
    cls: member.cls,
    content: info,
    resource: resourceName(member.cls),
    mana: s.mana,
    cooldownS: s.cd_ms / 1000,
  };
  if (!hero || hero.cls !== member.cls)
    return { ...common, def: base, stats: null, base: true };
  const perksDelta = (
    mine: { mana: number; cooldownS: number },
    cmp: Pick<SkillTipInfo, "perks" | "baseMana" | "baseCooldownS">,
  ) =>
    // A mana e a recarga da corrida vêm do servidor (já com os perks); sem eles, a mesma diferença
    // que os perks fazem na conta local.
    cmp.perks
      ? {
          baseMana: s.mana - (mine.mana - cmp.baseMana!),
          baseCooldownS: s.cd_ms / 1000 - (mine.cooldownS - cmp.baseCooldownS!),
        }
      : {};
  if (isV2(hero.skills)) {
    const v2 = KITS_V2[hero.cls]?.skills.find((x) => x.id === s.id);
    if (!v2) return { ...common, def: base, stats: null, base: true };
    const skills = hero.skills;
    const mine = buildSkillNumbers(hero, skills, v2);
    const cmp = perkCompareV2(hero, skills, v2);
    const picks = [0, 1].map((i) => skills.forks[s.id]?.[i] ?? null);
    return {
      ...common,
      ...cmp,
      ...perksDelta(mine, cmp),
      def: mine.def,
      stats: derivedOf(hero),
      // A da build (bifurcações e nós), que é a que a corrida usa; a de base só sem nada escolhido.
      ai: skills.ai[s.id] ?? skillConditions(mine.def),
      customAi: !!skills.ai[s.id],
      slot: skills.slots.indexOf(s.id),
      rank: skills.ranks[s.id] ?? 1,
      picks: picks.flatMap((p, i) => {
        const fork = v2.forks[i];
        return p && fork ? [fork[p].name] : [];
      }),
    };
  }
  const content = skillOf(member.cls, s.id);
  if (!content) return { ...common, def: base, stats: null, base: true };
  const build = hero.skills.builds[s.id] ?? freshBuild();
  // A build antiga sai sem perk de lendário (D90): não há o que comparar.
  const mine = skillNumbers(hero, content, build);
  return {
    ...common,
    def: mine.def,
    stats: derivedOf(hero),
    ai: hero.skills.ai[s.id] ?? content.ai,
    customAi: !!hero.skills.ai[s.id],
    slot: hero.skills.slots.indexOf(s.id),
    build: { potency: build.potency, efficiency: build.efficiency },
    mechanics: content.mechanics
      .map((m) => ({ name: m.name, ups: build.mechanics[m.id] ?? 0 }))
      .filter((m) => m.ups > 0),
  };
}
