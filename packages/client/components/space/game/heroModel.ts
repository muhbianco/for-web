import {
  type AmmoGrade,
  type ArchetypeKey,
  type BuildPlan,
  type ClassId,
  type Condition,
  type Effect,
  type EnemyInput,
  type ForkPick,
  type GearSlot,
  type GoalMeasures,
  type HeroSkills,
  type HeroSkillsV2,
  type HeroStats,
  type HeroV5,
  type ItemInstance,
  type OwnedItem,
  type PotionSize,
  type SkillBuild,
  type SkillContent,
  type SkillContentV2,
  type SkillDef,
  type SkillInfo,
  type SpendTargetV2,
  type Stat,
  type Tier,
  type TrackBuild,
  type TrackDef,
  activeBuildSlot,
  AMMO_BY_PRICE,
  AMMO_GRADES,
  ammoInUse,
  ammoTotal,
  AUTO_SLOTS,
  autoEquipBag,
  balance as B,
  balanceHero,
  BUILD_SLOTS,
  buildGoal,
  buildSlotCount,
  cannotEquip,
  CLASSES,
  compileSkill,
  createMonsters,
  createProof,
  createReference,
  dungeonById,
  dungeonRooms,
  equipItem,
  evolve,
  evolveV2,
  finalTrack,
  freshBuild,
  GEAR_SLOTS,
  goalMeasures,
  goalScore,
  heroBuildStats,
  heroDerived,
  heroSkillDef,
  heroWield,
  isV2,
  itemName,
  itemPerks,
  KITS_V2,
  legendaryOf,
  levelProgress,
  perkClass,
  perkFork,
  perkKind,
  perkRangeText,
  PERKS,
  perkText,
  perkTriggers,
  perkValue,
  perkValueText,
  planFor,
  planPurchases,
  pointsSpentV2,
  POTION_SIZES,
  potionPrice,
  previewSkillV2,
  savedBuildV2,
  skillManaCostFor,
  skillPoints,
  skillPointsSpent,
  SKILLS_BY_CLASS,
  spendPoint,
  spendV2,
  trackBuild,
  trackPoints,
  treeCapacity,
  usesAmmo,
  wieldHolds,
} from "@muchat/space-core/game/ot/balance";

/**
 * O que as telas do Idle Hunt mostram, calculado no app com as funções puras do núcleo (o servidor
 * manda só o herói v5; spec §0.2: nada derivado é salvo). Sem texto traduzido aqui (os textos
 * ficam em `gameText.ts`), para este arquivo rodar nos testes do node.
 */

const R = createReference(B);

// ------------------------------------------------------------ números

const intFmt = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const oneFmt = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

/** 12.345 */
export const num = (n: number) => intFmt.format(Math.round(n));
/** 11,5 (uma casa, só quando tem). */
export const num1 = (n: number) => oneFmt.format(n);
/** 0,34 → "34%"; com casa decimal abaixo de 10%. */
export function pct(x: number): string {
  const v = x * 100;
  return `${Math.abs(v) < 10 && v !== 0 ? oneFmt.format(v) : intFmt.format(v)}%`;
}
/** Ouro: 1.234, 12,3 mil, 1,2 mi (a tela estreita não cabe o número inteiro). */
export function gold(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e6) return `${oneFmt.format(n / 1e6)} mi`;
  if (a >= 1e5) return `${intFmt.format(n / 1e3)} mil`;
  return intFmt.format(n);
}

// ------------------------------------------------------------ progresso

export interface HeroBars {
  level: number;
  xp: { into: number; need: number; frac: number };
  job: number;
  jobXp: { into: number; need: number; frac: number };
  tier: Tier;
  /** O nome da linha (o título do T2) e o título do tier. */
  className: string;
  title: string;
  maxLevel: boolean;
}

export function heroBars(h: HeroV5): HeroBars {
  const lp = levelProgress(h);
  const lv = B.cfg.levels;
  const jobBase = B.jobXpTotalAt(h.job);
  const jobNeed = h.job >= lv.maxJob ? 0 : B.jobXpToNext(h.job);
  const jobInto = Math.max(0, h.jobXp - jobBase);
  const c = CLASSES[h.cls];
  return {
    level: h.level,
    xp: {
      into: lp.into,
      need: lp.need,
      frac: lp.need > 0 ? Math.min(1, lp.into / lp.need) : 1,
    },
    job: h.job,
    jobXp: {
      into: jobInto,
      need: jobNeed,
      frac: jobNeed > 0 ? Math.min(1, jobInto / jobNeed) : 1,
    },
    tier: h.skills.tier,
    className: c.titles[1],
    title: c.titles[h.skills.tier - 1]!,
    maxLevel: h.level >= lv.maxLevel,
  };
}

/** O que está pendente na ficha (o selo nas abas: "o que importa agora"). */
/** Os pontos livres de atributo e de habilidade, sem olhar a mochila (a tela Classes, 7 de uma vez). */
export function freePoints(h: HeroV5) {
  const attr =
    B.attributePoints(h.level) -
    Object.values(h.attrs).reduce((a, v) => a + B.statCostTo(v), 0);
  // Na build nova não há teto por tier: todo ponto livre tem onde entrar.
  if (isV2(h.skills))
    return {
      attrPoints: Math.max(0, attr),
      skillPoints: Math.max(0, skillPoints(h.job) - pointsSpentV2(h.skills)),
      skillPointsHeld: 0,
    };
  const free = skillPoints(h.job) - skillPointsSpent(h.skills);
  const room = treeCapacity(h.cls, h.skills);
  return {
    attrPoints: Math.max(0, attr),
    skillPoints: Math.max(0, Math.min(free, room)),
    /** Pontos de job sem onde gastar no tier (esperando a evolução no Mestre). */
    skillPointsHeld: Math.max(0, free - room),
  };
}

export function pending(h: HeroV5) {
  return {
    ...freePoints(h),
    canEvolve: evolveCheck(h).ok,
    upgrades: Object.values(bagMarks(h)).filter((m) => m.mark === "up").length,
  };
}

// ------------------------------------------------------------ derivados e comparação

/**
 * Os derivados da ficha. Na build nova entram os nós de trilha (vida, DEF, ameaça, velocidade de
 * ataque), pelo mesmo caminho do lutador; na antiga é a conta de sempre.
 */
export const derivedOf = (h: HeroV5): HeroStats =>
  heroBuildStats(balanceHero(h), h.skills);

/** O herói de cada build: a tela de habilidades de um não serve ao outro. */
export type OldBuildHero = HeroV5 & { skills: HeroSkills };
export type NewBuildHero = HeroV5 & { skills: HeroSkillsV2 };
export const newBuildHero = (h: HeroV5): NewBuildHero | null =>
  isV2(h.skills) ? (h as NewBuildHero) : null;
export const oldBuildHero = (h: HeroV5): OldBuildHero | null =>
  isV2(h.skills) ? null : (h as OldBuildHero);

/** Os pontos de habilidade já gastos, em qualquer uma das builds. */
export const skillPointsUsed = (h: HeroV5): number =>
  isV2(h.skills) ? pointsSpentV2(h.skills) : skillPointsSpent(h.skills);

export type DerivedKey =
  | "hp"
  | "mp"
  | "atk"
  /** O ATQ que as skills físicas leem (D79): a empunhadura no lugar do Golpe da arma. */
  | "skillAtk"
  | "matk"
  | "def"
  | "mdef"
  | "hit"
  | "flee"
  | "critRating"
  | "attacksPerSecond"
  | "cooldownCut"
  | "block"
  /** VIT: o a mais em cada poção de vida (× na cura). */
  | "potionMult"
  /** INT: o a mais em cada poção de mana (D72, 29/11/2026). */
  | "manaPotionMult";

/** O que importa para cada classe, na ordem em que aparece (o resto fica no "ver tudo"). */
export const DERIVED_MAIN: Record<ClassId, DerivedKey[]> = {
  guerreiro: ["hp", "def", "mdef", "atk", "skillAtk", "block", "potionMult"],
  paladino: ["hp", "def", "mdef", "atk", "skillAtk", "block", "potionMult"],
  padre: ["matk", "mp", "hp", "mdef", "def", "manaPotionMult"],
  druida: ["matk", "mp", "hp", "mdef", "def", "manaPotionMult"],
  mago: ["matk", "mp", "hp", "mdef", "cooldownCut", "manaPotionMult"],
  cacador: ["atk", "skillAtk", "hit", "critRating", "attacksPerSecond", "hp"],
  assassino: [
    "atk",
    "skillAtk",
    "critRating",
    "flee",
    "attacksPerSecond",
    "hp",
  ],
  monge: ["hp", "flee", "def", "mdef", "atk", "skillAtk", "potionMult"],
  alquimista: [
    "hp",
    "atk",
    "skillAtk",
    "attacksPerSecond",
    "potionMult",
    "mp",
    "cooldownCut",
  ],
};
export const DERIVED_ALL: DerivedKey[] = [
  "hp",
  "mp",
  "atk",
  "skillAtk",
  "matk",
  "def",
  "mdef",
  "hit",
  "flee",
  "critRating",
  "attacksPerSecond",
  "cooldownCut",
  "block",
  "potionMult",
  "manaPotionMult",
];

const POTION_KEYS = new Set<DerivedKey>(["potionMult", "manaPotionMult"]);

export interface DerivedRow {
  key: DerivedKey;
  a: number;
  b: number;
  /** +1 melhora, −1 piora, 0 igual (todo derivado aqui é "mais é melhor"). */
  dir: -1 | 0 | 1;
}

/** Valor como a tela mostra (inteiro, % ou por segundo com 2 casas). */
export function derivedText(key: DerivedKey, v: number): string {
  if (key === "cooldownCut" || key === "block") return pct(v);
  // A poção: o a mais sobre a poção do cinto (1,042 → +4,2%).
  if (POTION_KEYS.has(key)) return `+${pct(Math.max(0, v - 1))}`;
  if (key === "attacksPerSecond") return v.toFixed(2).replace(".", ",");
  return num(v);
}

export function derivedDiff(
  a: HeroStats,
  b: HeroStats,
  keys: DerivedKey[] = DERIVED_ALL,
): DerivedRow[] {
  return keys.map((key) => {
    const x = a[key] as number;
    const y = b[key] as number;
    const eps =
      key === "attacksPerSecond"
        ? 0.005
        : key === "cooldownCut" || key === "block" || POTION_KEYS.has(key)
          ? 0.0005
          : 0.5;
    return { key, a: x, b: y, dir: Math.abs(y - x) < eps ? 0 : y > x ? 1 : -1 };
  });
}

// ------------------------------------------------------------ itens

export function equippedIn(h: HeroV5, slot: GearSlot): OwnedItem | undefined {
  return (h.equipment as Record<string, OwnedItem | undefined>)[slot];
}

export function findItem(
  h: HeroV5,
  uid: string,
): { item: OwnedItem; where: "bag" | "equip" } | null {
  const b = h.bag.find((x) => x.uid === uid);
  if (b) return { item: b, where: "bag" };
  for (const x of Object.values(h.equipment))
    if (x?.uid === uid) return { item: x as OwnedItem, where: "equip" };
  return null;
}

export type BagMark = "up" | "down" | "same" | "blocked";

type Mark = { mark: BagMark; score: number; reason?: string };

/** O banco de prova das setas: os inimigos de cada nível ficam guardados nele. */
const proof = createProof(B, R);
/**
 * As notas já calculadas, para o herói como a luta o lê (classe, nível, atributos, equipamento e
 * build) e por item. Vários painéis pedem as setas a cada estado que chega do servidor, e cada nota
 * custa uma luta (1 a 3 ms): sem guardar, a mochila grande travaria a tela. Mudou o herói, zera.
 */
let seen: {
  key: string;
  base: GoalMeasures | null;
  byItem: Map<string, Mark>;
} = { key: "", base: null, byItem: new Map() };

/**
 * A comparação de cada item da mochila com o vestido, pela MESMA nota do "escolher o melhor
 * sozinho" (D112: a luta de prova, pelo objetivo da build), não por pesos à parte. `blocked` traz o
 * motivo (classe, peso, nível, mãos).
 */
export function bagMarks(h: HeroV5): Record<string, Mark> {
  const out: Record<string, Mark> = {};
  if (h.bag.length === 0) return out;
  const { goal } = buildGoal(h.cls, h.skills);
  const key = JSON.stringify([
    h.cls,
    h.level,
    h.job,
    h.proficiency,
    h.attrs,
    h.equipment,
    h.skills,
  ]);
  if (seen.key !== key) seen = { key, base: null, byItem: new Map() };
  const now = seen;
  for (const it of h.bag) {
    const id = JSON.stringify(it);
    let m = now.byItem.get(id);
    if (!m) {
      const r = equipItem(h, it.uid);
      if (!r.ok) m = { mark: "blocked", score: 0, reason: r.error };
      else {
        now.base ??= goalMeasures(balanceHero(h), h.skills, goal, proof);
        const s = goalScore(
          goal,
          goalMeasures(balanceHero(r.hero), h.skills, goal, proof),
          now.base,
          B,
        );
        m = { mark: s > 1.005 ? "up" : s < 0.995 ? "down" : "same", score: s };
      }
      now.byItem.set(id, m);
    }
    out[it.uid] = m;
  }
  return out;
}

/** Vestir este item: o herói depois (para a prévia dos derivados) ou por que não dá. */
export function equipPreview(
  h: HeroV5,
  uid: string,
): { ok: true; after: HeroV5 } | { ok: false; error: string } {
  const r = equipItem(h, uid);
  return r.ok ? { ok: true, after: r.hero } : { ok: false, error: r.error };
}

export interface AutoPlan {
  /** O que troca: o que sai (ou nada) e o que entra. */
  changes: { slot: GearSlot; from?: OwnedItem; to: OwnedItem }[];
  /**
   * Trocas que só saem com confirmação, uma a uma (§9.8): o item de agora é +7 ou mais (`refino`),
   * é um Lendário com perk que a luta de prova não mede (`perk`), a arma nova tira a mão
   * secundária vestida (`empunhadura`, D117), ou o item novo traz uma Terceira via que tomaria o
   * lugar de uma opção de bifurcação escolhida (`via`, D148). `partner`: a mão secundária da
   * mochila que foi medida junto com a arma e entra com ela (D119).
   */
  confirm: {
    slot: GearSlot;
    current: OwnedItem;
    candidate: OwnedItem;
    why: "refino" | "perk" | "empunhadura" | "via";
    partner?: OwnedItem;
  }[];
  after: HeroV5;
}

/** A prévia do "escolher o melhor sozinho": roda o mesmo autoEquip do servidor aqui. */
export function autoPlan(h: HeroV5): AutoPlan | null {
  const r = autoEquipBag(h);
  if (!r.ok) return null;
  const changes: AutoPlan["changes"] = [];
  for (const slot of AUTO_SLOTS) {
    const a = equippedIn(h, slot);
    const b = equippedIn(r.hero, slot);
    if (b && b.uid !== a?.uid)
      changes.push({ slot, ...(a ? { from: a } : {}), to: b });
  }
  const confirm: AutoPlan["confirm"] = [];
  for (const c of r.confirm) {
    const current = equippedIn(h, c.slot);
    const candidate = h.bag.find((x) => x.uid === c.uid);
    const partner = c.partner
      ? h.bag.find((x) => x.uid === c.partner)
      : undefined;
    if (current && candidate)
      confirm.push({
        slot: c.slot,
        current,
        candidate,
        why: c.why,
        ...(partner ? { partner } : {}),
      });
  }
  return { changes, confirm, after: r.hero };
}

/** Por que não veste (null = veste). */
export function cannotWear(h: HeroV5, item: ItemInstance): string | null {
  return cannotEquip(balanceHero(h), item, B);
}

export const GEAR_ORDER = GEAR_SLOTS;

// ------------------------------------------------------------ cinto (D35)

export interface BeltOption {
  size: PotionSize;
  stock: number;
  /** Cura de cada poção (fixa, pela faixa de nível do herói) e a recarga depois de beber. */
  heal: number;
  cooldownS: number;
  /** Cura por segundo (a mesma nos 3 tamanhos: D35). */
  perSecond: number;
  price: number;
  equipped: boolean;
}

/** Cura de uma poção de `size` no nível (a faixa do herói; D35) e a recarga depois do gole. */
export function potionOf(
  kind: "hp" | "mp",
  size: PotionSize,
  level: number,
): { heal: number; cooldownMs: number } {
  const s = B.cfg.potions.sizes[size];
  const base = kind === "hp" ? R.potionHp(level) : R.potionMp(level);
  return { heal: Math.round(base * s.mult), cooldownMs: s.cooldownMs };
}

export function beltOptions(h: HeroV5, kind: "hp" | "mp"): BeltOption[] {
  const base = kind === "hp" ? R.potionHp(h.level) : R.potionMp(h.level);
  const price = potionPrice(h.level)[kind];
  return POTION_SIZES.map((size) => {
    const s = B.cfg.potions.sizes[size];
    const heal = Math.round(base * s.mult);
    return {
      size,
      stock: h.potions[kind][size],
      heal,
      cooldownS: s.cooldownMs / 1000,
      perSecond: heal / (s.cooldownMs / 1000),
      price: price * s.mult,
      equipped: h.belt[kind] === size,
    };
  });
}

// ------------------------------------------------------------ munição (D75)

export interface AmmoOption {
  grade: AmmoGrade;
  stock: number;
  /** O a mais no ATQ da arma (0; 0,04; 0,09). */
  bonus: number;
  /** A que sai no primeiro tiro (a escolhida, ou a mais barata que há). */
  inUse: boolean;
}

/** As três munições, da mais barata para a mais cara, com a que está em uso. */
export function ammoOptions(h: HeroV5): AmmoOption[] {
  const now = ammoInUse(h.ammo, h.ammoInUse);
  return AMMO_BY_PRICE.map((grade) => ({
    grade,
    stock: Math.floor(h.ammo[grade] ?? 0),
    bonus: AMMO_GRADES[grade],
    inUse: grade === now,
  }));
}

/**
 * Quantos segundos de tiro o aviso de "munição baixa" cobre. A corrida gasta 1 por ataque básico e
 * os ataques por segundo da ficha vezes a duração dão o total; a mais longa medida foi a Masmorra do
 * 490 em grupo, 205 s (02/12/2026). Com folga.
 */
const AMMO_RUN_SECONDS = 240;

export interface AmmoState {
  /** O herói está de arco ou besta. */
  ranged: boolean;
  total: number;
  /** Ataques básicos de uma corrida longa. */
  need: number;
  /** "sem": nenhuma (tiro improvisado); "pouca": pode acabar no meio da corrida. */
  level: "ok" | "pouca" | "sem";
  /** Quanto do ATQ da ficha o tiro improvisado perde, em fração. */
  improvisedLoss: number;
}

/** A munição do herói diante de uma corrida: dá, pode faltar ou não tem. */
export function ammoState(h: HeroV5): AmmoState {
  const total = ammoTotal(h.ammo);
  if (!usesAmmo(h))
    return { ranged: false, total, need: 0, level: "ok", improvisedLoss: 0 };
  const bh = balanceHero(h);
  const withArrows = heroDerived({ ...bh, ammo: undefined });
  const improvised = heroDerived({ ...bh, ammo: "nenhuma" });
  const need = Math.ceil(withArrows.attacksPerSecond * AMMO_RUN_SECONDS);
  return {
    ranged: true,
    total,
    need,
    level: total <= 0 ? "sem" : total < need ? "pouca" : "ok",
    improvisedLoss: 1 - improvised.atk / withArrows.atk,
  };
}

// ------------------------------------------------------------ skills (§7)

export interface MainNumber {
  kind: "dano" | "cura" | "escudo" | "apoio";
  /** O número esperado contra um alvo (ATQ/MATQ/HP do herói já aplicados). */
  value: number;
}

/**
 * O ataque que o dano de uma skill lê, como na luta: o maior entre o ATQ de skill e o MATQ (a skill
 * é híbrida desde 27/11/2026; o elemento decide defesa, crítico e erro, não o ataque). O golpe básico
 * é que usa o ATQ do golpe.
 */
export const skillPower = (d: HeroStats): number =>
  Math.max(d.skillAtk, d.matk);

/** O número principal de uma skill compilada (dano, cura ou escudo), para a prévia de Potência. */
export function mainNumber(def: SkillDef, d: HeroStats): MainNumber {
  let dano = 0;
  let cura = 0;
  let escudo = 0;
  const of = (e: Effect) => {
    switch (e.type) {
      case "dano":
        for (const p of e.parts) dano += p.coef * skillPower(d) * (e.hits ?? 1);
        return;
      case "dot":
        dano += e.coefPerSec * skillPower(d) * (e.durationMs / 1000);
        return;
      case "cura":
        cura += (e.coefMatk ?? 0) * d.healAtk + (e.pctMaxHp ?? 0) * d.hp;
        return;
      case "hot":
        cura +=
          ((e.coefMatkPerSec ?? 0) * d.healAtk +
            (e.pctMaxHpPerSec ?? 0) * d.hp) *
          (e.durationMs / 1000);
        return;
      case "escudo":
        escudo += (e.pctMaxHp ?? 0) * d.hp + (e.coefMatk ?? 0) * d.healAtk;
        return;
      default:
        return;
    }
  };
  for (const e of def.effects) of(e);
  if (dano > 0) return { kind: "dano", value: dano };
  if (cura > 0) return { kind: "cura", value: cura };
  if (escudo > 0) return { kind: "escudo", value: escudo };
  return { kind: "apoio", value: 0 };
}

export interface SkillNumbers {
  main: MainNumber;
  mana: number;
  cooldownS: number;
  /** A skill como o motor recebe (com os efeitos de lendário), para o texto do detalhe. */
  def: SkillDef;
}

export function skillNumbers(
  h: HeroV5,
  s: SkillContent,
  build: SkillBuild,
  d: HeroStats = derivedOf(h),
): SkillNumbers {
  // Como o motor monta o kit da build antiga (fighter.ts): sem perk de lendário, que é escrito
  // contra as skills da build nova (D90).
  const def = compileSkill(s, build, h.skills.ai[s.id], B);
  return numbersOf(def, d);
}

/** Os números de uma skill compilada com os derivados de quem usa. */
export function numbersOf(def: SkillDef, d: HeroStats): SkillNumbers {
  // A mesma conta do motor (combat/fight.ts): nunca abaixo de 50% da base.
  const base = (def.baseCooldownMs ?? def.cooldownMs) / 1000;
  return {
    main: mainNumber(def, d),
    mana: skillManaCostFor(def, d, B),
    cooldownS: Math.max(
      B.cfg.cooldown.floorOfBase * base,
      (def.cooldownMs / 1000) *
        (1 - d.cooldownCut) *
        (1 - (def.ownCooldownCut ?? 0)),
    ),
    def,
  };
}

/** Um perk lendário vestido que fortalece a skill: de que item, o que faz e quanto saiu. */
export interface SkillPerkSource {
  item: string;
  slot: GearSlot;
  text: string;
  value: string;
  /** A faixa do perk ("de 8% a 16%"); null se for fixo. */
  range: string | null;
  /** É este o que vale: o mesmo perk em mais de um item não soma, conta o maior (D90). */
  active: boolean;
}

/**
 * Os perks lendários vestidos que mexem nesta skill (27/11/2026). O mesmo perk em mais de um item
 * não soma (D90, items/legendary.ts): cada item aparece, e só o maior vem marcado como o que vale.
 */
export function skillPerkSources(
  h: HeroV5,
  skillId: string,
): SkillPerkSource[] {
  const out: SkillPerkSource[] = [];
  const sizes: number[] = [];
  for (const [slot, it] of Object.entries(h.equipment) as [
    GearSlot,
    OwnedItem | undefined,
  ][]) {
    if (!it) continue;
    for (const p of itemPerks(it)) {
      const t = PERKS[p.skill];
      const text = perkText(p);
      if (p.skill !== skillId || !t || !text) continue;
      out.push({
        item: itemName(it, legendaryOf(it)?.name),
        slot,
        text,
        value: perkValueText(t, perkValue(p)),
        range: perkRangeText(p.skill),
        active: false,
      });
      sizes.push(perkValue(p));
    }
  }
  // O primeiro dos maiores, como o motor escolhe.
  const best = sizes.indexOf(Math.max(...sizes));
  if (best >= 0) out[best]!.active = true;
  return out;
}

export interface WornRule {
  /** O id do perk de Regra, de Elo ou da Terceira via. */
  id: string;
  /** A Regra (na tela, "Aspecto", D146), o Elo (D147) ou a Terceira via (D148). */
  kind: "regra" | "elo" | "via";
  /** O nome da Regra, do Elo ou da Terceira via. */
  name: string;
  /** O que muda na classe. */
  text: string;
  /** O item que o carrega (o primeiro, se vier em mais de um: não soma). */
  item: string;
  /**
   * Só no Elo e na Terceira via vestidos e parados: os nomes das skills de que precisam, quando
   * nenhuma delas está num slot. Sem o campo, vale agora.
   */
  needs?: string[];
  /**
   * Só na Terceira via: a bifurcação que ela toma (a skill e qual das duas) e o que a opção C faz,
   * sem o "no lugar da bifurcação" do texto inteiro. É o que a caixa da bifurcação mostra.
   */
  fork?: { skill: string; index: 0 | 1; text: string };
}

/**
 * As Regras (D146), os Elos (D147) e as Terceiras vias (D148) vestidos que valem para o herói: os
 * da classe dele, uma vez cada, as Regras primeiro. O de outra classe fica no item e não liga nada.
 * O Elo e a Terceira via só agem com a skill deles num slot: fora dele, saem com `needs`.
 */
export function wornRules(h: HeroV5): WornRule[] {
  const out: WornRule[] = [];
  for (const it of Object.values(h.equipment) as (OwnedItem | undefined)[]) {
    if (!it) continue;
    for (const p of itemPerks(it)) {
      const rule = PERKS[p.skill]?.rule;
      const full = perkText(p);
      const kind = perkKind(p);
      if (kind === "numero" || perkClass(p) !== h.cls || !rule || !full)
        continue;
      if (out.some((x) => x.id === p.skill)) continue;
      const at = full.indexOf(": ");
      const triggers = perkTriggers(p);
      const idle =
        triggers.length > 0 &&
        !triggers.some((id) => h.skills.slots.includes(id));
      const kit = KITS_V2[h.cls];
      const fork = perkFork(p);
      out.push({
        id: p.skill,
        kind,
        name: rule.name,
        text: at >= 0 ? full.slice(at + 2) : full,
        item: itemName(it, legendaryOf(it)?.name),
        ...(idle
          ? {
              needs: triggers.map(
                (id) => kit?.skills.find((s) => s.id === id)?.name ?? id,
              ),
            }
          : {}),
        ...(fork
          ? { fork: { skill: fork.skill, index: fork.fork, text: fork.text } }
          : {}),
      });
    }
  }
  // As Regras, depois os Elos, depois as Terceiras vias; cada grupo na ordem dos slots de equipamento.
  return [
    ...out.filter((x) => x.kind === "regra"),
    ...out.filter((x) => x.kind === "elo"),
    ...out.filter((x) => x.kind === "via"),
  ];
}

export interface SkillRow {
  content: SkillContent;
  learned: boolean;
  build: SkillBuild;
  /** 0–3 nos slots, ou −1. */
  slot: number;
  numbers: SkillNumbers;
  mechanics: {
    id: string;
    name: string;
    text: string;
    ups: number;
    unlockTier: number;
    locked: boolean;
  }[];
}

export function skillRows(h: OldBuildHero, skills = h.skills): SkillRow[] {
  const d = derivedOf(h);
  return SKILLS_BY_CLASS[h.cls].map((s) => {
    const learned = s.tier <= skills.tier && !!skills.builds[s.id];
    const build = skills.builds[s.id] ?? freshBuild();
    return {
      content: s,
      learned,
      build,
      slot: skills.slots.indexOf(s.id),
      numbers: skillNumbers({ ...h, skills }, s, build, d),
      mechanics: s.mechanics.map((m) => ({
        id: m.id,
        name: m.name,
        text: m.text,
        ups: build.mechanics[m.id] ?? 0,
        unlockTier: m.unlockTier,
        locked: m.unlockTier > skills.tier,
      })),
    };
  });
}

export type SpendTarget = "potencia" | "eficiencia" | { mechanic: string };

/** Marca 1 ponto no rascunho (a mesma regra do servidor): o rascunho novo ou o motivo. */
export function stageSpend(
  h: OldBuildHero,
  draft: HeroSkills,
  skill: string,
  target: SpendTarget,
) {
  return spendPoint(h.cls, h.job, draft, skill, target);
}

export function skillBudget(h: OldBuildHero, skills = h.skills) {
  const total = skillPoints(h.job);
  const spent = skillPointsSpent(skills);
  return {
    total,
    spent,
    free: total - spent,
    room: treeCapacity(h.cls, skills),
    potencyCap: B.potencyCap(skills.tier),
    efficiencyMax: B.cfg.skills.efficiencyMax,
    mechanicMax: B.cfg.skills.mechanicMax,
  };
}

// ------------------------------------------------------------ build nova (Fase 3 do rework)

/** O nome do recurso da classe (Fúria), para as frases das skills; sem recurso, nada. */
export const resourceName = (cls: ClassId): string | undefined =>
  KITS_V2[cls]?.resource?.name;

/** O recurso como o editor de IA precisa: o nome e o teto da condição "com N ou mais". */
export interface ClassResource {
  name: string;
  max: number;
}

export function classResource(cls: ClassId): ClassResource | undefined {
  const r = KITS_V2[cls]?.resource;
  return r ? { name: r.name, max: r.max } : undefined;
}

/** A skill de base (rank 1, sem nada escolhido), para quem assiste a corrida de outro. */
export function baseSkillDef(cls: ClassId, id: string): SkillDef | null {
  const v2 = KITS_V2[cls]?.skills.find((s) => s.id === id);
  if (v2) return previewSkillV2(v2, { rank: 1 });
  const v1 = SKILLS_BY_CLASS[cls].find((s) => s.id === id);
  return v1 ? compileSkill(v1, freshBuild()) : null;
}

export interface BuildSkillRow {
  content: SkillContentV2;
  learned: boolean;
  /** 1 a 10 (1 na que o tier ainda não liberou). */
  rank: number;
  /** A opção de cada bifurcação, [I, II]; null: ainda não escolhida. */
  picks: (ForkPick | null)[];
  /** 0–3 nos slots, ou −1. */
  slot: number;
  numbers: SkillNumbers;
  /** A regra de IA que a build dá à skill (`buildSkillAi`); a que o jogador escreveu fica à parte. */
  ai: Condition[];
}

/**
 * Os números de uma skill da build nova como a luta a recebe deste herói (rank, bifurcações, nós de
 * trilha e lendários), esteja ou não nos slots. A que o tier não liberou sai no rank 1, de base.
 */
export function buildSkillNumbers(
  h: HeroV5,
  skills: HeroSkillsV2,
  s: SkillContentV2,
  d: HeroStats = heroBuildStats(balanceHero(h), skills),
  withPerks = true,
): SkillNumbers {
  const def =
    heroSkillDef(balanceHero(h), skills, s.id, B, withPerks) ??
    previewSkillV2(s, { rank: 1 });
  return numbersOf(def, d);
}

/** A regra de IA de uma skill compilada, sempre em lista (o motor aceita a condição solta). */
export const skillConditions = (def: SkillDef): Condition[] =>
  Array.isArray(def.condition) ? def.condition : [def.condition];

/**
 * A regra de IA que a build dá à skill enquanto o jogador não escreve a dele: a de base com o que as
 * bifurcações e os nós de trilha trocam (o Garrote, a Sentença de Morte). É a que a corrida usa
 * (compile.ts); com a de base, a ficha dizia uma regra que a luta não seguia.
 */
export function buildSkillAi(
  h: HeroV5,
  skills: HeroSkillsV2,
  s: SkillContentV2,
): Condition[] {
  const def = heroSkillDef(balanceHero(h), { ...skills, ai: {} }, s.id, B);
  return def ? skillConditions(def) : s.ai;
}

export function buildRows(h: NewBuildHero, skills = h.skills): BuildSkillRow[] {
  const kit = KITS_V2[h.cls];
  if (!kit) return [];
  const d = heroBuildStats(balanceHero(h), skills);
  return kit.skills.map((s) => {
    const numbers = buildSkillNumbers(h, skills, s, d);
    return {
      content: s,
      learned: s.tier <= skills.tier && !!skills.ranks[s.id],
      rank: skills.ranks[s.id] ?? 1,
      picks: [0, 1].map((i) => skills.forks[s.id]?.[i] ?? null),
      slot: skills.slots.indexOf(s.id),
      numbers,
      // Sem regra do jogador, a skill compilada já traz a da build: não compila de novo.
      ai: skills.ai[s.id]
        ? buildSkillAi(h, skills, s)
        : skillConditions(numbers.def),
    };
  });
}

export interface BuildTrackRow {
  def: TrackDef;
  build: TrackBuild;
  /** Os pontos gastos na trilha: é o que abre as portas. */
  points: number;
}

export function buildTracks(
  h: NewBuildHero,
  skills = h.skills,
): BuildTrackRow[] {
  return (KITS_V2[h.cls]?.tracks ?? []).map((def) => {
    const build = trackBuild(skills, def.id);
    return { def, build, points: trackPoints(build) };
  });
}

export function buildBudget(h: NewBuildHero, skills = h.skills) {
  const total = skillPoints(h.job);
  const spent = pointsSpentV2(skills);
  return {
    total,
    spent,
    free: total - spent,
    /** A trilha em que a especialização final já foi comprada (só pode uma). */
    final: finalTrack(skills),
    rules: B.cfg.build,
  };
}

/**
 * Uma vaga de build salva na tela: a ativa, a guardada (com os pontos gastos nela), a vazia ou a
 * fechada.
 */
export interface BuildSlotRow {
  slot: number;
  active: boolean;
  /** A vaga que nunca foi usada: ao trocar para ela, a build começa em branco. */
  empty: boolean;
  /** Os pontos gastos na build da vaga (0 na vazia). */
  spent: number;
  /** A terceira vaga que a classe ainda não abriu no Mestre (D149): aparece, mas não troca. */
  locked?: true;
}

/**
 * As vagas de build da classe em uso (GDD §8): as que ela tem e, por último, a que o Mestre ainda
 * pode abrir (D149).
 */
export function buildSlots(h: NewBuildHero): BuildSlotRow[] {
  const active = activeBuildSlot(h.skills);
  const count = buildSlotCount(h.skills);
  const rows: BuildSlotRow[] = [];
  for (let slot = 0; slot < count; slot++) {
    const saved = savedBuildV2(h.skills, slot);
    rows.push({
      slot,
      active: slot === active,
      empty: slot !== active && !saved,
      spent:
        slot === active
          ? pointsSpentV2(h.skills)
          : saved
            ? pointsSpentV2(saved)
            : 0,
    });
  }
  if (count < BUILD_SLOTS)
    rows.push({
      slot: count,
      active: false,
      empty: true,
      spent: 0,
      locked: true,
    });
  return rows;
}

/**
 * A terceira vaga de build no Mestre (D149): quantas a classe tem, o preço e o ouro que falta.
 * `null` na classe que ainda está na build antiga (não tem builds salvas).
 */
export function buildSlotOffer(h: HeroV5) {
  if (!isV2(h.skills)) return null;
  const owned = buildSlotCount(h.skills);
  const cost = B.cfg.build.extraSlotGold;
  return {
    owned,
    max: BUILD_SLOTS,
    open: owned < BUILD_SLOTS,
    cost,
    missing: Math.max(0, cost - h.gold),
  };
}

/** Marca uma compra no rascunho (a mesma regra do servidor): o rascunho novo ou o motivo. */
export function stageBuildSpend(
  h: NewBuildHero,
  draft: HeroSkillsV2,
  target: SpendTargetV2,
) {
  return spendV2(h.cls, h.job, draft, target);
}

/**
 * As builds recomendadas da classe e a que serve ao herói agora: a da arma que ele empunha e, entre
 * as dela, a de quem usa as skills que ele tem nos slots (a mesma regra da migração). `also`: ela
 * serve a ele sem pedir a empunhadura dele (D118: o Duelista, de duas mãos, em quem veste escudo).
 */
export function recommendedPlans(h: NewBuildHero): {
  plans: BuildPlan[];
  fit: BuildPlan | null;
  also: boolean;
} {
  const kit = KITS_V2[h.cls];
  if (!kit) return { plans: [], fit: null, also: false };
  const now = heroWield(h.equipment);
  const fit = planFor(kit, now, h.skills.slots);
  return {
    plans: kit.plans,
    fit,
    also: wieldHolds(now, fit.alsoWield) && !wieldHolds(now, fit.wield),
  };
}

/**
 * As compras de uma build recomendada que cabem nos pontos livres do rascunho, na ordem dela e nas
 * skills dos slots do herói (a regra é do núcleo, a mesma da migração): o que o herói já tem é
 * pulado, para quando falta ponto para a próxima e não devolve ponto já gasto.
 */
export function stagePlan(
  h: NewBuildHero,
  draft: HeroSkillsV2,
  plan: BuildPlan,
): { skills: HeroSkillsV2; bought: SpendTargetV2[] } {
  return planPurchases(h.cls, h.job, draft, plan);
}

/** Quanto custa uma compra, em pontos. */
export function buildCost(target: SpendTargetV2): number {
  const c = B.cfg.build;
  switch (target.kind) {
    case "rank":
    case "fundamental":
      return 1;
    case "bifurcacao":
      return c.forkCost;
    case "notavel":
      return c.notableCost;
    case "especial":
      return c.specialCost;
    case "final":
      return c.finalCost;
  }
}

// ------------------------------------------------------------ Mestre (§6, §10)

export interface EvolveCheck {
  ok: boolean;
  next: Tier | null;
  /** Os marcos, todos pelo job (D51): job 20 (T2), 40 (T3) e 70 (T4). */
  milestone: {
    kind: "job";
    need: number;
    have: number;
    ok: boolean;
  } | null;
  /**
   * Pontos que ainda cabem na árvore do tier (precisa zerar; P38). Na build nova a evolução pede só
   * o marco de job: null.
   */
  pointsLeft: number | null;
  newSkills: SkillInfo[];
  newTitle: string | null;
  error: string | null;
}

/** O job que abre o tier (D51): 1 no T1, 20 no T2, 40 no T3, 70 no T4. */
export function tierJob(tier: Tier): number {
  const t = B.cfg.tiers;
  return tier === 1 ? 1 : tier === 2 ? t.t2Job : tier === 3 ? t.t3Job : t.t4Job;
}

export function evolveCheck(h: HeroV5): EvolveCheck {
  const tier = h.skills.tier;
  if (tier >= 4)
    return {
      ok: false,
      next: null,
      milestone: null,
      pointsLeft: 0,
      newSkills: [],
      newTitle: null,
      error: "tier-maximo",
    };
  const next = (tier + 1) as Tier;
  const milestone = { kind: "job" as const, need: tierJob(next), have: h.job };
  if (isV2(h.skills)) {
    const r = evolveV2(h.cls, h.job, h.skills);
    return {
      ok: r.ok,
      next,
      milestone: { ...milestone, ok: milestone.have >= milestone.need },
      pointsLeft: null,
      newSkills: (KITS_V2[h.cls]?.skills ?? []).filter((s) => s.tier === next),
      newTitle: CLASSES[h.cls].titles[next - 1]!,
      error: r.ok ? null : r.error,
    };
  }
  const free = skillPoints(h.job) - skillPointsSpent(h.skills);
  const pointsLeft = Math.max(0, Math.min(free, treeCapacity(h.cls, h.skills)));
  const r = evolve(h.cls, h.job, h.skills);
  return {
    ok: r.ok,
    next,
    milestone: { ...milestone, ok: milestone.have >= milestone.need },
    pointsLeft,
    newSkills: SKILLS_BY_CLASS[h.cls].filter((s) => s.tier === next),
    newTitle: CLASSES[h.cls].titles[next - 1]!,
    error: r.ok ? null : r.error,
  };
}

export function respecCosts(h: HeroV5) {
  return {
    attrs: B.respecCost(h.attrResets),
    skills: B.respecCost(h.skills.resets),
  };
}

// ------------------------------------------------------------ DGs (§12; a escolha na TV mora em dungeonUi.ts)

export const dungeonOf = (id: string) => dungeonById(id);

// ------------------------------------------------------------ corrida

let monsters: ReturnType<typeof createMonsters> | null = null;

/** As 4 salas da corrida (determinístico pelo id e pelo tamanho do grupo). */
export function runRooms(dungeon: string, members: number): EnemyInput[][] {
  const d = dungeonById(dungeon);
  if (!d) return [];
  monsters ??= createMonsters(B);
  return dungeonRooms(d, members, monsters);
}

export const BOSS_ARCHETYPES: ReadonlySet<ArchetypeKey> = new Set([
  "chefeMenor",
  "chefe",
  "regional",
]);

// ------------------------------------------------------------ Dojô (§2)

/** O relógio do servidor agora, pelo que ele mandou e o tempo que passou aqui. */
export const serverClock = (
  rpg: { serverNow: number; at: number },
  now = Date.now(),
) => rpg.serverNow + (now - rpg.at);

export interface DojoNow {
  stored: number;
  effective: number;
  recommended: number;
  /** XP dentro da Proficiência atual e quanto falta para a próxima. */
  into: number;
  need: number;
  /** Quanto subiu neste treino (projetado; o servidor credita ao parar). */
  gained: number;
  /** XP por segundo agora, com os colegas na zona (cada um dá +5%, até +25%). */
  perSecond: number;
  /** Quantos treinam junto agora e o bônus deles (0,15 = +15%). */
  peers: number;
  bonus: number;
  /** A Proficiência guardada já passou do teto do nível: o treino fica guardado até subir. */
  capped: boolean;
}

/**
 * O treino projetado. `peers`: quem treina junto agora (a conta da tela usa a taxa de agora para o
 * treino todo; o servidor credita a média do tempo, a cada mudança de quem está no boneco).
 */
export function dojoNow(
  state: { hero: HeroV5; dojo: { since: number } | null },
  now: number,
  peers = 0,
): DojoNow {
  let b = state.hero.proficiency;
  let xp = state.hero.proficiencyXp;
  const perSecond = B.proficiencyXpPerSecond(peers);
  const bonus = perSecond / B.proficiencyXpPerSecond(0) - 1;
  if (state.dojo) {
    xp += Math.max(0, (now - state.dojo.since) / 1000) * perSecond;
    const max = B.cfg.levels.maxProficiency;
    while (b < max && xp >= B.proficiencyXpToNext(b)) {
      xp -= B.proficiencyXpToNext(b);
      b++;
    }
  }
  const effective = B.effectiveProficiency(b, state.hero.level);
  return {
    stored: b,
    effective,
    recommended: B.recommendedProficiency(state.hero.level),
    into: xp,
    need: B.proficiencyXpToNext(b),
    gained: b - state.hero.proficiency,
    perSecond,
    peers,
    bonus,
    capped: b > effective,
  };
}

// ------------------------------------------------------------ atributos

export const STAT_ORDER: Stat[] = ["FOR", "AGI", "VIT", "INT", "DES", "SOR"];

/** A sugestão da classe (a build de referência, §6): a fatia de cada atributo. */
export function suggestion(cls: ClassId): Partial<Record<Stat, number>> {
  const out: Partial<Record<Stat, number>> = {};
  for (const [s, w] of CLASSES[cls].referenceBuild) out[s] = w / 100;
  return out;
}

/**
 * Distribui `free` pontos pela sugestão da classe, um a um no atributo mais longe da fatia (o que
 * o alocador do núcleo faz para o perfil de referência), sem passar dos pontos.
 */
export function suggestRaise(
  h: HeroV5,
  free: number,
): Partial<Record<Stat, number>> {
  const share = suggestion(h.cls);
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
      const have = spentIn(s) / total;
      const gap = have - w;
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
