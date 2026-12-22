import {
  type BuildCaps,
  type BuildPlan,
  type ClassId,
  type HeroV5,
  type ItemBase,
  type OwnedItem,
  type RarityId,
  type RpgBoardRun,
  type RpgHeroState,
  type RpgLobbyView,
  type Stat,
  ARMOR_SLOTS,
  balance as B,
  BUILD_BATCH_MAX,
  CLASSES,
  KITS_V2,
  MAX_SLOTS,
  PERKS,
  bossPrereqs,
  createHero,
  dungeonById,
  evolveTier,
  generateItem,
  heroRunFighter,
  heroWield,
  isV2,
  memberCaps,
  planFor,
  planPurchases,
  raiseAttributes,
  setSkillSlots,
  skillOf,
  spendBuildPoints,
  spendSkillPoint,
  switchClass,
} from "@muchat/space-core/game/ot/balance";

import {
  STAT_ORDER,
  buildCost,
  pending,
} from "../../components/space/game/heroModel";

/**
 * Os heróis e as situações do laboratório das telas (Idle Hunt v5), montados com o próprio núcleo:
 * nada de JSON escrito à mão que pode sair do contrato. Semente fixa: a mesma tela toda vez.
 */

export function seeded(seed: number) {
  let s = seed >>> 0 || 1;
  return {
    next: () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    },
  };
}

let uidN = 0;
export const newUid = () => `lab-${(uidN++).toString(36)}`;

const own = (it: ReturnType<typeof generateItem>): OwnedItem => ({
  ...it,
  uid: newUid(),
});

/** O herói no nível e job pedidos: skills gastas (menos `keepSkill`), evoluído e atributos pela sugestão. */
export function grow(
  cls: ClassId,
  level: number,
  job: number,
  opts: { keepSkill?: number; keepAttr?: number } = {},
): HeroV5 {
  let h: HeroV5 = {
    ...createHero(cls, newUid),
    level,
    job,
    xp: B.xpTotalAt(level) + Math.floor(B.xpToNext(level) * 0.62),
    jobXp: B.jobXpTotalAt(job) + Math.floor(B.jobXpToNext(job) * 0.35),
    // A Proficiência recomendada do nível (10 × nível), como o perfil de referência.
    proficiency: B.recommendedProficiency(level),
  };
  const keep = opts.keepSkill ?? 0;
  const target = B.tierFor(job);
  for (let guard = 0; guard < 600; guard++) {
    const ev = evolveTier(h);
    if (ev.ok) {
      h = ev.hero;
      continue;
    }
    // A build nova gasta pela build recomendada da empunhadura (a evolução não pede pontos).
    const skills = h.skills;
    if (isV2(skills)) {
      const kit = KITS_V2[cls];
      if (kit)
        h = spendByPlan(
          h,
          planFor(kit, heroWield(h.equipment), skills.slots),
          keep,
        );
      break;
    }
    // Antes do último tier gasta tudo (a evolução pede); no último, guarda `keep` para a tela.
    if (skills.tier >= target && pending(h).skillPoints <= keep) break;
    let spent = false;
    const ids = [...skills.slots, ...Object.keys(skills.builds)];
    outer: for (const id of ids) {
      const mech =
        skillOf(cls, id)?.mechanics.map((m) => ({ mechanic: m.id })) ?? [];
      for (const target of ["potencia", "eficiencia", ...mech] as const) {
        const r = spendSkillPoint(h, id, target as never);
        if (r.ok) {
          h = r.hero;
          spent = true;
          break outer;
        }
      }
    }
    if (!spent) break;
  }
  const free = pending(h).attrPoints - (opts.keepAttr ?? 0);
  if (free > 0) {
    const r = raiseAttributes(h, referenceRaise(h, free));
    if (r.ok) h = r.hero;
  }
  return h;
}

/**
 * Distribui `free` pontos pela fatia de atributos da build de referência da classe, um a um no
 * atributo mais longe da fatia. Só o laboratório usa: a tela do jogo não sugere atributos (D153).
 */
function referenceRaise(
  h: HeroV5,
  free: number,
): Partial<Record<Stat, number>> {
  const share: Partial<Record<Stat, number>> = {};
  for (const [s, w] of CLASSES[h.cls].referenceBuild) share[s] = w / 100;
  const add: Partial<Record<Stat, number>> = {};
  const cur = { ...h.attrs };
  const spentIn = (s: Stat) => B.statCostTo(cur[s]) - B.statCostTo(1);
  let left = free;
  for (let guard = 0; guard < 5000 && left > 0; guard++) {
    let pick: Stat | null = null;
    let worst = Infinity;
    const total = STAT_ORDER.reduce((a, s) => a + spentIn(s), 0) || 1;
    for (const s of STAT_ORDER) {
      const w = share[s];
      if (!w) continue;
      const cost = B.statRaiseCost(cur[s] + 1);
      if (cost > left) continue;
      const gap = spentIn(s) / total - w;
      if (gap < worst) {
        worst = gap;
        pick = s;
      }
    }
    if (!pick) break;
    left -= B.statRaiseCost(cur[pick] + 1);
    cur[pick]++;
    add[pick] = (add[pick] ?? 0) + 1;
  }
  return add;
}

/** Gasta os pontos livres pela build de referência, na ordem dela, até sobrarem `keep`. */
function spendByPlan(h: HeroV5, plan: BuildPlan, keep: number): HeroV5 {
  if (!isV2(h.skills)) return h;
  let free = pending(h).skillPoints;
  const take = [];
  for (const target of planPurchases(h.cls, h.job, h.skills, plan).bought) {
    const cost = buildCost(target);
    if (free - cost < keep) break;
    free -= cost;
    take.push(target);
  }
  for (let i = 0; i < take.length; i += BUILD_BATCH_MAX) {
    const r = spendBuildPoints(h, take.slice(i, i + BUILD_BATCH_MAX));
    if (!r.ok) break;
    h = r.hero;
  }
  return h;
}

function basesOf(cls: ClassId): ItemBase[] {
  const c = CLASSES[cls];
  const out: ItemBase[] = [{ slot: "arma", family: c.referenceWeapon }];
  if (c.referenceOffhand)
    out.push({ slot: "secundaria", offhand: c.referenceOffhand });
  for (const slot of ARMOR_SLOTS) out.push({ slot, weight: c.armor });
  out.push({ slot: "colar" }, { slot: "anel" });
  return out;
}

/** Veste o herói com Raros do próprio nível (+8, a arma +14), como o perfil de referência. */
export function dress(h: HeroV5, seed = 3): HeroV5 {
  const rng = seeded(seed);
  const eq: Record<string, OwnedItem> = {};
  for (const base of basesOf(h.cls)) {
    const it = own(generateItem(base, h.level, "raro", rng));
    it.refine =
      base.slot === "arma"
        ? 14
        : base.slot === "colar" || base.slot === "anel"
          ? 0
          : 8;
    eq[base.slot] = it;
  }
  return { ...h, equipment: eq as HeroV5["equipment"] };
}

/** Uma mochila cheia de escolhas: melhores, piores, de outra classe, um lendário, um +18. */
export function stuffBag(h: HeroV5, count: number, seed = 11): HeroV5 {
  const rng = seeded(seed);
  const mine = basesOf(h.cls);
  const others: ItemBase[] = [
    { slot: "arma", family: "machado" },
    { slot: "arma", family: "arco" },
    { slot: "armadura", weight: "pesada" },
    { slot: "secundaria", offhand: "aljava" },
  ];
  const rar: RarityId[] = [
    "comum",
    "incomum",
    "raro",
    "epico",
    "incomum",
    "raro",
  ];
  const bag: OwnedItem[] = [];
  for (let i = 0; i < count; i++) {
    const base =
      i % 4 === 3 ? others[i % others.length]! : mine[i % mine.length]!;
    const ilvl = Math.max(1, h.level + ((i * 7) % 11) - 6);
    const it = own(generateItem(base, ilvl, rar[i % rar.length]!, rng));
    if (i === 5) it.refine = 18;
    if (i === 8) it.refine = 6;
    bag.push(it);
  }
  const leg = own(
    generateItem({ slot: "elmo", weight: "leve" }, h.level, "lendario", rng),
  );
  leg.legendary = "coroa-do-mentor";
  bag.push(leg);
  return { ...h, bag };
}

export function stateOf(
  hero: HeroV5,
  extra: Partial<RpgHeroState> = {},
): RpgHeroState {
  return {
    hero,
    dojo: null,
    run: null,
    rates: { exp: 1 },
    ...extra,
  };
}

/** A região 1 até a Caçada 30 (o chefe ainda trancado: faltam a Caçada 40 e a Masmorra 40). */
export const CLEARED_SOME = ["cacada-1", "cacada-10", "cacada-20", "cacada-30"];
/** A região 1 inteira (o Rei Javali liberado). */
export const CLEARED_REGION1 = bossPrereqs(dungeonById("regiao-1")!).map(
  (d) => d.id,
);

/** O mago do nível 45 (T3), o herói principal das capturas. */
export function mage45(): HeroV5 {
  let h = grow("mago", 45, 28, { keepSkill: 3, keepAttr: 12 });
  h = stuffBag(dress(h), 27);
  return {
    ...h,
    gold: 48_350,
    // Um pouco abaixo da recomendada (10 × 45): a tela sugere o Dojô.
    proficiency: 330,
    proficiencyXp: 120,
    potions: {
      hp: { pequena: 40, media: 25, grande: 0 },
      mp: { pequena: 30, media: 10, grande: 6 },
    },
    belt: { hp: "media", mp: "pequena" },
    ores: { Ferro: 22 },
    stones: 2,
    essence: 1,
    attrResets: 1,
  };
}

/**
 * O mago 45 com perks lendários vestidos (27/11/2026: o detalhe da skill mostra o que o perk muda).
 * O anel tem o perk da 1ª skill dos slots no teto e o colar repete o mesmo perk no piso: não soma,
 * vale o maior (D90). O elmo tem o da 3ª skill.
 */
export function mage45Perks(): HeroV5 {
  const h = mage45();
  const [first, , third] = h.skills.slots;
  const top = (skill: string, f = 1) => {
    const t = PERKS[skill]!;
    const steps = Math.round((t.max - t.min) / t.step);
    return {
      skill,
      value: Number((t.min + Math.round(steps * f) * t.step).toFixed(6)),
      v: 2 as const,
    };
  };
  const elmo = h.equipment.elmo!;
  const anel = h.equipment.anel!;
  const colar = h.equipment.colar!;
  // Uma armadura média na mochila: um peso acima do mago (a dica mostra a penalidade, 27/11/2026).
  const heavy = own(
    generateItem({ slot: "armadura", weight: "media" }, 45, "epico", seeded(77)),
  );
  heavy.refine = 14;
  return {
    ...h,
    bag: [heavy, ...h.bag],
    equipment: {
      ...h.equipment,
      anel: { ...anel, rarity: "lendario", perks: [top(first!)] },
      colar: { ...colar, rarity: "lendario", perks: [top(first!, 0)] },
      elmo: { ...elmo, rarity: "lendario", perks: [top(third!, 0.5)] },
    },
  };
}

/**
 * O herói de uma classe da build nova (Fase 3 do rework): vestido para a build recomendada pedida
 * (a arma dela; de duas mãos, sem escudo), com os slots dela e os pontos gastos na ordem dela, menos
 * `keep` (para a tela ter o que marcar).
 */
export function planHero(
  cls: ClassId,
  level: number,
  job: number,
  planId: string,
  keep = 0,
): HeroV5 {
  const kit = KITS_V2[cls]!;
  const plan = kit.plans.find((p) => p.id === planId) ?? kit.plans[0];
  // Sem gastar ponto ainda: primeiro a roupa e os slots da build.
  let h = dress(grow(cls, level, job, { keepSkill: 9999 }));
  if (plan.family) {
    const arma = own(
      generateItem(
        { slot: "arma", family: plan.family },
        level,
        "raro",
        seeded(7),
      ),
    );
    arma.refine = 14;
    const equipment = { ...h.equipment, arma };
    if (plan.wield !== "escudo") delete equipment.secundaria;
    h = { ...h, equipment };
  }
  const skills = h.skills;
  if (!isV2(skills)) return h;
  const slots = plan.slots.filter((id) => skills.ranks[id]);
  for (const id of skills.slots)
    if (slots.length < MAX_SLOTS && !slots.includes(id)) slots.push(id);
  const s = setSkillSlots(h, slots);
  if (s.ok) h = s.hero;
  h = spendByPlan(h, plan, keep);
  return {
    ...h,
    gold: 62_000,
    potions: {
      hp: { pequena: 60, media: 40, grande: 12 },
      mp: { pequena: 30, media: 12, grande: 0 },
    },
    belt: { hp: "media", mp: "pequena" },
  };
}

/** O guerreiro na build nova (a primeira classe a ter ficha). */
export const warrior = (
  level: number,
  job: number,
  planId: string,
  keep = 0,
): HeroV5 => planHero("guerreiro", level, job, planId, keep);

/** O caçador do nível 52 (região 2, munição), para o Mercador. */
export function hunter52(): HeroV5 {
  const h = stuffBag(dress(grow("cacador", 52, 30)), 14, 21);
  return {
    ...h,
    gold: 9_800,
    ammo: { comum: 340, afiada: 100 },
    ores: { Bronze: 6, Ferro: 3 },
  };
}

export const PEOPLE = [
  { id: "u-bia", name: "Bia" },
  { id: "u-caio", name: "Caio" },
  { id: "u-duda", name: "Duda" },
];

const capsCache = new Map<string, BuildCaps>();
/**
 * As capacidades da build ativa do herói do laboratório nessa classe e nível (D98), como o servidor
 * manda em cada membro do grupo. O job acompanha o nível na proporção dos heróis do laboratório.
 */
export function labCaps(cls: ClassId, level: number): BuildCaps {
  const key = `${cls}:${level}`;
  let caps = capsCache.get(key);
  if (!caps) {
    caps = memberCaps(
      heroRunFighter(grow(cls, level, Math.max(1, Math.round(level * 0.62)))),
    );
    capsCache.set(key, caps);
  }
  return caps;
}

export function lobbyOf(
  dungeon: string,
  members: {
    id: string;
    name: string;
    cls: ClassId;
    level: number;
    regions?: number[];
    /** `null`: membro sem capacidades, como vinha do servidor antes da Fase 4. */
    caps?: BuildCaps | null;
  }[],
  extra: Partial<RpgLobbyView> = {},
): RpgLobbyView {
  return {
    id: `lb-${dungeon}`,
    tv: "tv-1",
    room: "sala-lab",
    dungeon,
    leader: members[0]!.id,
    members: members.map((m) => ({
      user_id: m.id,
      name: m.name,
      cls: m.cls,
      level: m.level,
      ...(m.regions ? { regions: m.regions } : {}),
      ...(m.caps === null ? {} : { caps: m.caps ?? labCaps(m.cls, m.level) }),
    })),
    max: dungeonById(dungeon)?.party.max ?? 4,
    expires_at: Date.now() + 600_000,
    state: "forming",
    run_id: null,
    runs: 0,
    loop: false,
    next_at: null,
    last: null,
    stopped: null,
    stopped_detail: null,
    ...extra,
  };
}

export function boardRuns(): RpgBoardRun[] {
  return [
    {
      id: "run-outra",
      dungeon: "cacada-30",
      room: "sala-2",
      tv: "tv-2",
      started_at: Date.now() - 90_000,
      ends_at: Date.now() + 60_000,
      members: [
        { user_id: "u-caio", name: "Caio", cls: "guerreiro", level: 31 },
        { user_id: "u-duda", name: "Duda", cls: "padre", level: 29 },
      ],
    },
  ];
}

/**
 * A conta com outras classes guardadas (28/11/2026, um herói por classe): cria cada uma (job 1, kit
 * inicial) e volta para a classe de `h`.
 */
export function withClasses(h: HeroV5, classes: ClassId[]): HeroV5 {
  let cur = h;
  for (const c of classes) {
    const r = switchClass(cur, c, newUid);
    if (r.ok) cur = r.hero;
  }
  const back = switchClass(cur, h.cls, newUid);
  return back.ok ? back.hero : cur;
}
