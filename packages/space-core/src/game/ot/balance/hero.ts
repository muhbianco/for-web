import { type AmmoStock, AMMO_BY_PRICE, ammoInUse } from "./ammo.ts";
import { resetAllocation, resetAttributes, raiseStats } from "./attributes.ts";
import type { Condition, FighterInput } from "./combat/types.ts";
import {
  type AmmoGrade,
  type ClassId,
  type GearSlot,
  type Stats,
  ARMOR_SLOTS,
  CLASSES,
  FAMILIES,
} from "./content.ts";
import { trainDojo } from "./dojo.ts";
import {
  type BalanceHero,
  type Equipment,
  type ItemInstance,
  cannotEquip,
} from "./equipment.ts";
import { heroFighter } from "./fighter.ts";
import type { BalanceConfig } from "./config.ts";
import { type Balance, balance as gameBalance } from "./formulas.ts";
import { type AutoEquipOptions, autoEquip } from "./items/autoequip.ts";
import {
  type ItemBase,
  type Material,
  type RandomSource,
  generateItem,
  upgradeItem,
} from "./items/generate.ts";
import { itemPerks } from "./items/legendary.ts";
import { perkKind, rollPerk } from "./items/perks.ts";
import {
  rollSupremePower,
  supremeRecipeError,
  supremeRefine,
} from "./items/supreme.ts";
import {
  dismantle,
  refineAttempt,
  refineCostOf,
  reforge,
  reforgeCost,
  validLocks,
  stoneMatters,
} from "./items/smith.ts";
import {
  ammoPackPrice,
  buyBackPrice,
  commonItemPrice,
  potionPrice,
  sellNeedsConfirm,
} from "./npcs/merchant.ts";
import { gainXp } from "./progress.ts";
import { createReference } from "./reference.ts";
import {
  type HeroSkills,
  type SpendTarget,
  evolve,
  fitSkillsToJob,
  freshHeroSkills,
  resetSkills,
  setSlots,
  spendPoint,
} from "./skills/tree.ts";
import {
  type AnyHeroSkills,
  type SpendTargetV2,
  activeBuildSlot,
  addBuildSlotV2,
  evolveV2,
  fitSkillsToJobV2,
  freshHeroSkillsV2,
  isV2,
  resetSkillsV2,
  savedBuildV2,
  setSlotsV2,
  swapBuildV2,
  spendV2,
} from "./skills/v2/build.ts";
import { hasKitV2 } from "./skills/v2/index.ts";
import { type WieldNow, migrateSkillsV1 } from "./skills/v2/plan.ts";
import { type BuildGoal, BUILD_GOALS } from "./skills/v2/schema.ts";

/**
 * O herói v5 (Fase 8): tudo o que o jogador guarda na engine nova, e cada ação dele como função pura
 * (devolve o herói novo ou o motivo da recusa). O servidor só guarda, controla a concorrência e roda
 * as corridas. Nada derivado fica salvo (§0.2): HP, MP e o resto saem das fórmulas toda vez.
 * Na virada todo mundo recomeça (D34): não há migração do v4.
 */

export const HERO_VERSION = 5;

/** Por quanto tempo a build antiga de um herói migrado fica guardada ao lado da nova: 30 dias. */
export const SKILLS_V1_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/** As skills do herói recém-criado: na build nova se a classe já virou. */
const newSkills = (cls: ClassId): AnyHeroSkills =>
  hasKitV2(cls) ? freshHeroSkillsV2(cls) : freshHeroSkills(cls);

/** Um item que é de alguém: o item do §9 com um id, para equipar, vender e transferir. */
export type OwnedItem = ItemInstance & { uid: string };

export type OwnedEquipment = {
  [K in keyof Equipment]?: NonNullable<Equipment[K]> & { uid: string };
};

/** Tamanho da poção no cinto (D35): pequena, média ou grande. */
export type PotionSize = keyof BalanceConfig["potions"]["sizes"];
export const POTION_SIZES: PotionSize[] = ["pequena", "media", "grande"];
type PotionStock = Record<PotionSize, number>;
const noPotions = (): PotionStock => ({ pequena: 0, media: 0, grande: 0 });

/**
 * A mochila não tem limite (28/11/2026, o dono: "pode deixar a mochila do herói infinita"). O teto de
 * verdade é o do documento do herói no servidor (RPG_DOC_MAX_BYTES). `BATCH_MAX` é quantos itens um
 * comando leva de uma vez (o quadro do protocolo tem 4 KB): o app manda listas maiores em pedaços.
 */
export const BATCH_MAX = 40;

/**
 * Quantas compras da build nova um comando leva (o mesmo quadro de 4 KB; cada compra tem o id da
 * skill ou da trilha). Uma build recomendada inteira são umas 100 compras: vão em pedaços.
 */
export const BUILD_BATCH_MAX = 30;

/**
 * Um herói por classe na mesma conta (28/11/2026). O que é de cada um: nível, job, atributos, habilidades
 * e o kit vestido. A classe em uso fica nos campos do `HeroV5`; as outras esperam em `roster`.
 * Proficiência, ouro, mochila, cofre, poções, munição e materiais são da conta.
 *
 * Até 22/12/2026 era o contrário: o nível era da conta e a Proficiência, de cada classe. O dono inverteu
 * (D160): "a proficiência é a única fixa quando se cria uma classe nova; as novas sempre nascem sem
 * level, sem job". `fitRoster` leva a conta de antes para esta regra.
 */
export interface HeroClassState {
  level: number;
  xp: number;
  job: number;
  jobXp: number;
  attrs: Stats;
  attrResets: number;
  /** A build antiga ou a nova (`v: 2`), conforme a classe já virou (Fase 3 do rework). */
  skills: AnyHeroSkills;
  /**
   * A build antiga de quem foi migrado, guardada por `SKILLS_V1_KEEP_MS` (roteiro §4.3): é o que
   * permite devolver o herói a um servidor anterior à virada. A leitura apaga depois do prazo.
   */
  skillsV1?: HeroSkills;
  skillsV1At?: number;
  equipment: OwnedEquipment;
}

export interface HeroV5 {
  v: typeof HERO_VERSION;
  cls: ClassId;
  level: number;
  /** XP de nível e de job acumulados desde o 1. */
  xp: number;
  job: number;
  jobXp: number;
  /** Proficiência guardada (b) e o XP dentro dela (Dojô): da conta, a mesma em toda classe (D160). */
  proficiency: number;
  proficiencyXp: number;
  attrs: Stats;
  attrResets: number;
  skills: AnyHeroSkills;
  skillsV1?: HeroSkills;
  skillsV1At?: number;
  equipment: OwnedEquipment;
  bag: OwnedItem[];
  gold: number;
  /** Poções por tamanho (D35: cura fixa da faixa do herói na hora de beber, × o tamanho). */
  potions: { hp: PotionStock; mp: PotionStock };
  /** O tamanho que vai no cinto na corrida, para vida e para mana. */
  belt: { hp: PotionSize; mp: PotionSize };
  /** Munição do arco e da besta: cada ataque básico gasta 1 na corrida (D75; balance/ammo.ts). */
  ammo: AmmoStock;
  /**
   * A munição que o jogador escolheu usar (D75), como o tamanho da poção no cinto. Sem o campo, ou
   * com a escolhida zerada, sai a mais barata que ele tem.
   */
  ammoInUse?: AmmoGrade;
  ores: Partial<Record<Material, number>>;
  essence: number;
  stones: number;
  /**
   * O cofre do Banqueiro, da conta (voltou em 28/11/2026: "agora vai ser necessário um lugar privado
   * para guardar itens"): só itens, sem limite. `gold` e `expansions` são do cofre de antes; a leitura
   * leva o ouro para a mão (`fitVault`), porque o ouro é da conta.
   */
  vault?: { items: OwnedItem[]; gold?: number; expansions?: number };
  /** As classes fora de uso (um herói por classe, 28/11/2026). Sem o campo, só existe a classe em uso. */
  roster?: Partial<Record<ClassId, HeroClassState>>;
  /** Quando beber: vida e mana abaixo destas frações. */
  supplies: { hp: number; mp: number };
  autoEquip: boolean;
  /** Treino no Dojô em andamento: desde quando (ms). */
  dojo: { since: number } | null;
  /**
   * A versão das regras de item em que os itens do herói estão (D64: a faixa do afixo pela
   * raridade; D158: o refino na escada de 20). Sem o campo, 0: a leitura do servidor leva os itens
   * para a regra de agora uma vez.
   */
  itemRules?: number;
}

/**
 * 1, D64 (27/11/2026): a faixa do afixo sobe com a raridade. 2, D158 (22/12/2026): o refino vai até
 * +20 e o número gravado antes dobra (a força é a mesma). As mudanças estão em `upgradeItem`.
 */
export const ITEM_RULES = 2;

export type HeroResult<E extends string, X = object> =
  | ({ ok: true; hero: HeroV5 } & X)
  | { ok: false; error: E };

const fail = <E extends string>(error: E) => ({ ok: false as const, error });
const done = <X extends object>(hero: HeroV5, extra?: X) => ({
  ok: true as const,
  hero,
  ...(extra ?? ({} as X)),
});

/** O herói na forma das fórmulas (balance/equipment.ts). */
export function balanceHero(h: HeroV5): BalanceHero {
  return {
    cls: h.cls,
    level: h.level,
    job: h.job,
    proficiency: h.proficiency,
    attrs: h.attrs,
    equipment: h.equipment,
    ...(usesAmmo(h)
      ? { ammo: ammoInUse(h.ammo, h.ammoInUse) ?? ("nenhuma" as const) }
      : {}),
    attrResets: h.attrResets,
    xp: h.xp,
    jobXp: h.jobXp,
  };
}

/** O herói está de arco ou besta (a arma que gasta munição). */
export function usesAmmo(h: HeroV5): boolean {
  const fam = h.equipment.arma ? FAMILIES[h.equipment.arma.family] : null;
  return fam?.kind === "ranged";
}

// ------------------------------------------------------------ criação

/**
 * Jogador novo (D37): nível 1, atributos em 1, as skills do T1 e o equipamento do perfil de referência do
 * L1 (Raro +8 com os afixos do perfil, na família e no peso da classe; o conteúdo é calibrado nele),
 * 100 poções pequenas de vida e 100 de mana e, no caçador, 500 flechas comuns (`items.starterAmmo`,
 * D75: 100 não cobriam duas corridas). Com o kit Comum e 10
 * poções nenhuma classe vencia a primeira Caçada (medido em 25/11/2026).
 */
export function createHero(
  cls: ClassId,
  newId: () => string,
  B: Balance = gameBalance,
): HeroV5 {
  return {
    v: HERO_VERSION,
    cls,
    level: 1,
    xp: 0,
    job: 1,
    jobXp: 0,
    proficiency: 1,
    proficiencyXp: 0,
    attrs: { FOR: 1, AGI: 1, VIT: 1, INT: 1, DES: 1, SOR: 1 },
    attrResets: 0,
    skills: newSkills(cls),
    equipment: starterKit(cls, newId, B),
    bag: [],
    gold: 0,
    potions: {
      hp: { ...noPotions(), pequena: 100 },
      mp: { ...noPotions(), pequena: 100 },
    },
    belt: { hp: "pequena", mp: "pequena" },
    ammo: isRangedClass(cls) ? { comum: B.cfg.items.starterAmmo } : {},
    ores: {},
    essence: 0,
    stones: 0,
    supplies: { hp: 0.5, mp: 0.3 },
    autoEquip: true,
    dojo: null,
    itemRules: ITEM_RULES,
  };
}

const isRangedClass = (cls: ClassId) =>
  FAMILIES[CLASSES[cls].referenceWeapon].kind === "ranged";

/** As flechas comuns sobem até as do herói novo; quem já tem isso ou mais fica como está. */
const withStarterAmmo = (h: HeroV5, B: Balance): HeroV5 =>
  (h.ammo.comum ?? 0) >= B.cfg.items.starterAmmo
    ? h
    : { ...h, ammo: { ...h.ammo, comum: B.cfg.items.starterAmmo } };

/** O kit do herói novo (D37): o equipamento do perfil de referência do L1, cada peça com um id novo. */
function starterKit(
  cls: ClassId,
  newId: () => string,
  B: Balance,
): OwnedEquipment {
  const ref = createReference(B).referenceBalanceHero(cls, 1).equipment;
  const equipment: Record<string, OwnedItem> = {};
  for (const [slot, it] of Object.entries(ref))
    if (it)
      equipment[slot] = {
        ...(it as ItemInstance),
        affixes: (it as ItemInstance).affixes.map((a) => ({ ...a })),
        uid: newId(),
      };
  return equipment as OwnedEquipment;
}

// ------------------------------------------------------------ um herói por classe

const classStateOf = (h: HeroV5): HeroClassState => ({
  level: h.level,
  xp: h.xp,
  job: h.job,
  jobXp: h.jobXp,
  attrs: h.attrs,
  attrResets: h.attrResets,
  skills: h.skills,
  ...(h.skillsV1 ? { skillsV1: h.skillsV1, skillsV1At: h.skillsV1At } : {}),
  equipment: h.equipment,
});

/** A classe `cls` entra em uso com o estado `state`; a de agora vai para o `roster` como está. */
function swapIn(h: HeroV5, cls: ClassId, state: HeroClassState): HeroV5 {
  const roster = { ...(h.roster ?? {}) };
  delete roster[cls];
  roster[h.cls] = classStateOf(h);
  const next: HeroV5 = { ...h, ...state, cls, roster };
  // A build antiga guardada é de cada classe: a de quem saiu não fica na que entrou.
  if (!state.skillsV1) {
    delete next.skillsV1;
    delete next.skillsV1At;
  }
  return next;
}

/** As classes guardadas (fora de uso), na ordem do jogo. */
export function rosterClasses(h: HeroV5): ClassId[] {
  return (Object.keys(CLASSES) as ClassId[]).filter(
    (c) => c !== h.cls && !!h.roster?.[c],
  );
}

/**
 * O maior nível entre os heróis da conta. É ele que dá o preço da poção e da munição: o estoque é um só,
 * e pelo nível da classe em uso um herói de nível 1 compraria por 1 de ouro a poção que cura o de 500
 * (que ali custa 255).
 */
export function accountLevel(h: HeroV5): number {
  return Math.max(
    h.level,
    ...rosterClasses(h).map((c) => h.roster![c]!.level ?? 1),
  );
}

/** Como a classe guardada vinha até 22/12/2026: sem nível (era o da conta) e com a Proficiência dela. */
type OldClassState = Partial<Pick<HeroClassState, "level" | "xp">> &
  Omit<HeroClassState, "level" | "xp"> & {
    proficiency?: number;
    proficiencyXp?: number;
  };

/**
 * D160: a conta gravada com o nível da conta e a Proficiência por classe, na regra de agora. Cada classe
 * que já existia fica com o nível que a conta tinha (ninguém perde nível) e a conta fica com a maior
 * Proficiência entre elas. Uma vez por conta, na leitura do servidor, que grava quando mudou.
 */
export function fitRoster(h: HeroV5): { hero: HeroV5; changed: boolean } {
  const old = Object.entries(h.roster ?? {}) as [ClassId, OldClassState][];
  if (!old.some(([, s]) => s.level === undefined || s.proficiency !== undefined))
    return { hero: h, changed: false };
  let { proficiency, proficiencyXp } = h;
  const roster: Partial<Record<ClassId, HeroClassState>> = {};
  for (const [cls, state] of old) {
    const { proficiency: p = 0, proficiencyXp: px = 0, ...rest } = state;
    if (p > proficiency || (p === proficiency && px > proficiencyXp)) {
      proficiency = p;
      proficiencyXp = px;
    }
    roster[cls] = { ...rest, level: state.level ?? h.level, xp: state.xp ?? h.xp };
  }
  return { hero: { ...h, proficiency, proficiencyXp, roster }, changed: true };
}

/**
 * O herói como se a classe `cls` estivesse em uso (a tela Classes mostra cada um; a leitura confere
 * cada um). `null` se a conta não tem essa classe.
 */
export function heroAs(h: HeroV5, cls: ClassId): HeroV5 | null {
  if (cls === h.cls) return h;
  const s = h.roster?.[cls];
  return s ? swapIn(h, cls, s) : null;
}

/**
 * Roda `fn` com a classe `cls` em uso e volta para a classe de agora: o fim de uma corrida que saiu com
 * outra classe (o XP de nível e de job vai para quem correu), as correções de leitura em cada classe. Sem a classe
 * guardada, `fn` roda na classe em uso.
 */
export function onClass(
  h: HeroV5,
  cls: ClassId,
  fn: (h: HeroV5) => HeroV5,
): HeroV5 {
  const s = cls === h.cls ? null : h.roster?.[cls];
  if (!s) return fn(h);
  const back = h.cls;
  const after = fn(swapIn(h, cls, s));
  return swapIn(after, back, after.roster![back]!);
}

/**
 * Trocar de herói (28/11/2026, a tela Classes): a classe `cls` entra em uso com o nível, o job, os
 * atributos, as habilidades e o kit vestido dela; a de agora fica guardada como está (sem desvestir
 * nada). Proficiência, ouro, mochila, cofre e consumíveis são da conta e não mudam.
 *
 * Classe que a conta ainda não tem nasce no nível 1 e no job 1, com as skills do T1 e o kit do herói novo
 * (D37); da conta ela herda só a Proficiência (D160). O caçador novo sem flecha ganha as do começo. Com
 * o "escolher o melhor" ligado, a classe nova veste o que servir melhor da mochila. No treino do Dojô,
 * recusa (o servidor fecha o treino antes de pedir).
 */
export function switchClass(
  h: HeroV5,
  cls: ClassId,
  newId: () => string,
  B: Balance = gameBalance,
) {
  if (!CLASSES[cls]) return fail("classe-desconhecida" as const);
  if (cls === h.cls) return fail("mesma-classe" as const);
  if (h.dojo) return fail("treinando" as const);
  const saved = h.roster?.[cls];
  if (saved) return done(swapIn(h, cls, saved), { created: false });
  let next = swapIn(h, cls, {
    level: 1,
    xp: 0,
    job: 1,
    jobXp: 0,
    attrs: resetAllocation(B),
    attrResets: 0,
    skills: newSkills(cls),
    equipment: starterKit(cls, newId, B),
  });
  const arrows = (["comum", "afiada", "runica"] as const).some(
    (g) => (next.ammo[g] ?? 0) > 0,
  );
  if (isRangedClass(cls) && !arrows)
    next = { ...next, ammo: { ...next.ammo, comum: B.cfg.items.starterAmmo } };
  if (next.autoEquip) {
    const auto = autoEquipBag(next, B);
    if (auto.ok) next = auto.hero;
  }
  return done(next, { created: true });
}

/**
 * Os itens do herói na regra de item de agora: o afixo de épico e de lendário sorteado antes da faixa
 * por raridade vai para a faixa nova, no mesmo ponto do sorteio (D64), e o refino da escada de 10 vai
 * para a de 20 (D158). Uma vez por herói (`itemRules`); o servidor chama ao ler e grava se mudou.
 */
export function fitItemRules(
  h: HeroV5,
  B: Balance = gameBalance,
): { hero: HeroV5; rescaled: number } {
  const from = h.itemRules ?? 0;
  if (from >= ITEM_RULES) return { hero: h, rescaled: 0 };
  let rescaled = 0;
  const up = (it: OwnedItem): OwnedItem => {
    const next = upgradeItem(it, from, B);
    if (next !== it) rescaled++;
    return next;
  };
  const worn = (e: OwnedEquipment) =>
    Object.fromEntries(
      Object.entries(e).map(([k, it]) => [k, it ? up(it) : it]),
    ) as OwnedEquipment;
  const roster = h.roster
    ? Object.fromEntries(
        Object.entries(h.roster).map(([c, s]) => [
          c,
          s ? { ...s, equipment: worn(s.equipment) } : s,
        ]),
      )
    : undefined;
  return {
    hero: {
      ...h,
      equipment: worn(h.equipment),
      bag: h.bag.map(up),
      ...(h.vault ? { vault: { ...h.vault, items: h.vault.items.map(up) } } : {}),
      ...(roster ? { roster } : {}),
      itemRules: ITEM_RULES,
    },
    rescaled,
  };
}

// ------------------------------------------------------------ atributos e skills

export function raiseAttributes(
  h: HeroV5,
  req: Partial<Stats>,
  B: Balance = gameBalance,
) {
  const r = raiseStats(h.level, h.attrs, req, B);
  return r.ok ? done({ ...h, attrs: r.stats }) : fail(r.error);
}

/** Mestre: redistribuir os atributos (a 1ª grátis, depois 5.000; D25). */
export function respecAttributes(h: HeroV5, B: Balance = gameBalance) {
  const r = resetAttributes(h, B);
  if (r.cost > h.gold) return fail("sem-ouro" as const);
  return done({ ...r.hero, gold: h.gold - r.cost }, { cost: r.cost });
}

export function spendSkillPoint(
  h: HeroV5,
  skillId: string,
  target: SpendTarget,
  B: Balance = gameBalance,
) {
  // Classe que já virou gasta por `spendBuildPoint`.
  if (isV2(h.skills)) return fail("build-nova" as const);
  const r = spendPoint(h.cls, h.job, h.skills, skillId, target, B);
  return r.ok ? done({ ...h, skills: r.skills }) : fail(r.error);
}

/** A build nova (Fase 3): um rank, uma bifurcação ou um nó de trilha. */
export function spendBuildPoint(
  h: HeroV5,
  target: SpendTargetV2,
  B: Balance = gameBalance,
) {
  return spendBuildPoints(h, [target], B);
}

/**
 * Várias compras da build nova de uma vez, na ordem (a ordem importa: o rank abre a bifurcação, os
 * pontos na trilha abrem a porta). Tudo ou nada: a primeira recusa devolve o motivo e nada muda.
 */
export function spendBuildPoints(
  h: HeroV5,
  targets: readonly SpendTargetV2[],
  B: Balance = gameBalance,
) {
  if (!isV2(h.skills)) return fail("build-antiga" as const);
  if (targets.length === 0 || targets.length > BUILD_BATCH_MAX)
    return fail("lote-invalido" as const);
  let skills = h.skills;
  for (const target of targets) {
    const r = spendV2(h.cls, h.job, skills, target, B);
    if (!r.ok) return fail(r.error);
    skills = r.skills;
  }
  return done({ ...h, skills });
}

export function setSkillSlots(h: HeroV5, slots: string[]) {
  const r = isV2(h.skills)
    ? setSlotsV2(h.cls, h.skills, slots)
    : setSlots(h.cls, h.skills, slots);
  return r.ok ? done({ ...h, skills: r.skills }) : fail(r.error);
}

/** O que o herói veste, como a build guarda (D156): o `uid` da peça de cada slot. */
export function gearRefs(
  equipment: HeroV5["equipment"],
): Record<string, string> {
  const worn = equipment as Record<string, OwnedItem | undefined>;
  const out: Record<string, string> = {};
  for (const slot of WEAR_ORDER) {
    const it = worn[slot];
    if (it) out[slot] = it.uid;
  }
  return out;
}

/**
 * Veste o que uma build guardou (D156), peça por peça na ordem de vestir: a guardada, se ainda está
 * com o herói (na mochila ou no corpo) e ele pode vestir; senão fica a que ele vestia naquele slot,
 * se ainda couber (o escudo não fica com a arma de 2 mãos). O que sai vai para a mochila. `changed`:
 * em quantos slots a peça mudou; `missing`: quantas peças guardadas não estão mais com o herói.
 */
function wearSaved(
  h: HeroV5,
  refs: Record<string, string>,
  B: Balance,
): { hero: HeroV5; changed: number; missing: number } {
  const cur = h.equipment as Record<string, OwnedItem | undefined>;
  const have = new Map<string, OwnedItem>();
  for (const it of h.bag) have.set(it.uid, it);
  for (const it of Object.values(cur)) if (it) have.set(it.uid, it);
  const out: Record<string, OwnedItem> = {};
  // O requisito de nível vale para vestir, não para continuar vestido (como em `fitWornGear`).
  const fits = (it: OwnedItem, slot: GearSlot, staying: boolean): boolean => {
    if (it.slot !== slot) return false;
    const probe = { ...h, equipment: out as OwnedEquipment };
    const err = cannotEquip(balanceHero(probe), it, B);
    return !err || (staying && err === "nivel-baixo");
  };
  let missing = 0;
  let changed = 0;
  for (const slot of WEAR_ORDER) {
    const uid = refs[slot];
    const saved = uid ? have.get(uid) : undefined;
    if (uid && !saved) missing++;
    const now = cur[slot];
    const next =
      saved && fits(saved, slot, saved === now)
        ? saved
        : now && fits(now, slot, true)
          ? now
          : undefined;
    if (next) out[slot] = next;
    if (next?.uid !== now?.uid) changed++;
  }
  if (changed === 0) return { hero: h, changed, missing };
  const on = new Set(Object.values(out).map((it) => it.uid));
  const off = Object.values(cur).filter(
    (it): it is OwnedItem => !!it && !on.has(it.uid),
  );
  return {
    hero: {
      ...h,
      equipment: out as OwnedEquipment,
      bag: [...h.bag.filter((it) => !on.has(it.uid)), ...off],
    },
    changed,
    missing,
  };
}

/**
 * O que a troca para a build da vaga `slot` faria com o equipamento (D156): quantas peças ela guarda,
 * em quantos slots a peça muda e quantas das guardadas não estão mais com o herói. `null` na vaga que
 * não guarda equipamento (a ativa, a vazia e a build guardada antes da D156).
 */
export function savedGearPreview(
  h: HeroV5,
  slot: number,
  B: Balance = gameBalance,
): { pieces: number; changed: number; missing: number } | null {
  if (!isV2(h.skills)) return null;
  const refs = savedBuildV2(h.skills, slot)?.gear;
  if (!refs) return null;
  const w = wearSaved(h, refs, B);
  return {
    pieces: Object.keys(refs).length,
    changed: w.changed,
    missing: w.missing,
  };
}

/**
 * Troca de build salva (GDD §8): a ativa fica guardada na vaga dela e a da outra vaga vira a ativa.
 * Sem custo, fora da corrida (quem confere a corrida é o servidor). Só na classe que já tem a build nova.
 *
 * D156: a build leva o equipamento. A que sai guarda o que o herói veste (o `uid` de cada peça); a que
 * entra veste o que guardou (`wearSaved`). A build guardada antes da D156 e a vaga que nunca foi usada
 * não guardam nada: o herói segue vestido como está.
 */
export function swapBuild(h: HeroV5, to: number, B: Balance = gameBalance) {
  if (!isV2(h.skills)) return fail("build-antiga" as const);
  const from = activeBuildSlot(h.skills);
  const refs = savedBuildV2(h.skills, to)?.gear;
  const r = swapBuildV2(h.cls, h.skills, to);
  if (!r.ok) return fail(r.error);
  const worn = gearRefs(h.equipment);
  const saved = (r.skills.saved ?? []).map((b, i) =>
    b && i === from ? { ...b, gear: worn } : b,
  );
  const next: HeroV5 = { ...h, skills: { ...r.skills, saved } };
  if (!refs) return done(next, { gear: { changed: 0, missing: 0 } });
  const w = wearSaved(next, refs, B);
  return done(w.hero, { gear: { changed: w.changed, missing: w.missing } });
}

/**
 * A regra de papel das explosões (D94): segurar pela ameaça do tanque (o padrão) ou soltar. Vale para
 * a build em uso; só na classe que já tem a build nova.
 */
export function setBurstHold(h: HeroV5, hold: boolean) {
  if (!isV2(h.skills)) return fail("build-antiga" as const);
  const { burstFree: _was, ...rest } = h.skills;
  return done({
    ...h,
    skills: hold ? rest : { ...rest, burstFree: true },
  });
}

/**
 * O objetivo da build em uso (D112): o que o "escolher o melhor sozinho" procura no equipamento.
 * `null` volta ao automático (o da trilha principal). Só na classe que já tem a build nova.
 */
export function setBuildGoal(h: HeroV5, goal: BuildGoal | null) {
  if (!isV2(h.skills)) return fail("build-antiga" as const);
  // O protocolo já barra; aqui é a segunda porta, porque o que entra fica gravado no herói.
  if (goal !== null && !BUILD_GOALS.includes(goal))
    return fail("objetivo-invalido" as const);
  const { goal: _was, ...rest } = h.skills;
  return done({ ...h, skills: goal ? { ...rest, goal } : rest });
}

/** A IA de uma skill: as condições do jogador, ou `null` para voltar à padrão. */
export function setSkillAi(
  h: HeroV5,
  skillId: string,
  conditions: Condition[] | null,
) {
  const learned = isV2(h.skills)
    ? h.skills.ranks[skillId]
    : h.skills.builds[skillId];
  if (!learned) return fail("skill-desconhecida" as const);
  if (conditions && (conditions.length === 0 || conditions.length > 3))
    return fail("condicoes-invalidas" as const);
  const ai = { ...h.skills.ai };
  if (conditions) ai[skillId] = conditions;
  else delete ai[skillId];
  return done({ ...h, skills: { ...h.skills, ai } });
}

/** Como o herói empunha agora: é o que escolhe a build recomendada (migração e tela). */
export function heroWield(equipment: HeroV5["equipment"]): WieldNow {
  const arma = equipment.arma;
  return {
    hands: arma ? FAMILIES[arma.family].hands : 1,
    shield: equipment.secundaria?.offhand === "escudo",
  };
}

/**
 * O herói dentro das regras de tier de agora (D51): o servidor chama ao ler o herói do banco e grava
 * se mudou. Ver `fitSkillsToJob`.
 */
export function fitHeroSkills(
  h: HeroV5,
  B: Balance = gameBalance,
  now: number = Date.now(),
): { hero: HeroV5; changed: boolean } {
  let changed = false;
  const one = (x: HeroV5): HeroV5 => {
    // A classe virou e o herói ainda está na build antiga: migra (roteiro §4.3) e guarda a antiga.
    if (!isV2(x.skills)) {
      const migrated = migrateSkillsV1(
        x.cls,
        x.job,
        x.skills,
        heroWield(x.equipment),
        B,
      );
      if (migrated) {
        changed = true;
        const next = {
          ...x,
          skills: migrated,
          skillsV1: x.skills,
          skillsV1At: now,
        };
        // O caçador de antes do rework chega com as 100 flechas do herói antigo, e a luta nova gasta
        // (D75): uma Masmorra leva as 100. Na virada, e só nela, as comuns sobem até as do herói
        // novo (20/12/2026, a pedido do dono: "Completar até 500").
        return isRangedClass(x.cls) ? withStarterAmmo(next, B) : next;
      }
      const r = fitSkillsToJob(x.cls, x.job, x.skills, B);
      if (!r.changed) return x;
      changed = true;
      return { ...x, skills: r.skills };
    }
    let out = x;
    const r = fitSkillsToJobV2(x.cls, x.job, x.skills, B);
    if (r.changed) out = { ...out, skills: r.skills };
    // A build antiga guardada sai depois do prazo.
    if (out.skillsV1 && now - (out.skillsV1At ?? 0) > SKILLS_V1_KEEP_MS) {
      out = { ...out };
      delete out.skillsV1;
      delete out.skillsV1At;
    }
    if (out !== x) changed = true;
    return out;
  };
  // Cada classe guardada também (28/11/2026): a regra vale para o job de cada uma.
  let cur = one(h);
  for (const cls of rosterClasses(cur)) cur = onClass(cur, cls, one);
  return changed ? { hero: cur, changed: true } : { hero: h, changed: false };
}

/**
 * O que o herói veste dentro das regras de item de agora (27/11/2026). Quando a regra muda (o mago
 * deixou de usar adaga; a aljava pede arma de longe; o foco, arma mágica de uma mão…), o herói gravado
 * com a peça que não cabe mais seria recusado inteiro na leitura e o jogador ficaria sem jogar. O
 * servidor chama ao ler o herói do banco e grava se mudou: a peça vai para a mochila (da conta, sem
 * limite). Vale para cada classe guardada também (28/11/2026). Confere na ordem de vestir (a arma
 * antes da mão secundária: com arma de 2 mãos, sai o escudo, não a arma). O requisito de nível não
 * conta: vale para vestir, não para continuar vestido.
 */
export function fitWornGear(
  h: HeroV5,
  B: Balance = gameBalance,
): { hero: HeroV5; moved: OwnedItem[] } {
  const moved: OwnedItem[] = [];
  const one = (x: HeroV5): HeroV5 => {
    const r = fitWornGearActive(x, B);
    moved.push(...r.moved);
    return r.hero;
  };
  let cur = one(h);
  for (const cls of rosterClasses(cur)) cur = onClass(cur, cls, one);
  return moved.length === 0 ? { hero: h, moved } : { hero: cur, moved };
}

function fitWornGearActive(
  h: HeroV5,
  B: Balance,
): { hero: HeroV5; moved: OwnedItem[] } {
  const worn: Record<string, OwnedItem> = {};
  const moved: OwnedItem[] = [];
  for (const slot of WEAR_ORDER) {
    const it = (h.equipment as Record<string, OwnedItem | undefined>)[slot];
    if (!it) continue;
    const probe = { ...h, equipment: worn as OwnedEquipment };
    const err = cannotEquip(balanceHero(probe), it, B);
    if (err && err !== "nivel-baixo") moved.push(it);
    else worn[slot] = it;
  }
  if (moved.length === 0) return { hero: h, moved };
  return {
    hero: {
      ...h,
      equipment: worn as OwnedEquipment,
      bag: [...h.bag, ...moved],
    },
    moved,
  };
}

/** Mestre: evoluir de tier (grátis, D11). */
export function evolveTier(h: HeroV5, B: Balance = gameBalance) {
  const r = isV2(h.skills)
    ? evolveV2(h.cls, h.job, h.skills, B)
    : evolve(h.cls, h.job, h.skills, B);
  return r.ok ? done({ ...h, skills: r.skills }) : fail(r.error);
}

/** Mestre: redistribuir as skills (a 1ª grátis, depois 5.000; D25). */
export function respecSkills(h: HeroV5, B: Balance = gameBalance) {
  const r = isV2(h.skills)
    ? resetSkillsV2(h.cls, h.skills, B)
    : resetSkills(h.skills, B);
  if (r.cost > h.gold) return fail("sem-ouro" as const);
  return done(
    { ...h, skills: r.skills, gold: h.gold - r.cost },
    { cost: r.cost },
  );
}

/**
 * Mestre: abrir a terceira vaga de build da classe em uso (GDD §8, D149). Custa ouro uma vez e fica
 * na classe para sempre; a vaga nova começa em branco na primeira troca. Cada classe compra a sua.
 */
export function buyBuildSlot(h: HeroV5, B: Balance = gameBalance) {
  if (!isV2(h.skills)) return fail("build-antiga" as const);
  const skills = addBuildSlotV2(h.skills);
  if (!skills) return fail("vagas-no-teto" as const);
  const cost = B.cfg.build.extraSlotGold;
  if (cost > h.gold) return fail("sem-ouro" as const);
  return done({ ...h, skills, gold: h.gold - cost }, { cost });
}

/** A ordem de vestir: a arma antes da mão secundária (o escudo confere com ela). */
const WEAR_ORDER: GearSlot[] = [
  "arma",
  "secundaria",
  ...ARMOR_SLOTS,
  "colar",
  "anel",
];

// A troca de classe no Mestre (26/11/2026: job e Proficiência voltavam ao 1) saiu em 28/11/2026: cada
// classe é um herói da conta, e a troca é `switchClass`, pela tela Classes.

// ------------------------------------------------------------ equipamento e mochila

const takeFromBag = (h: HeroV5, uid: string) => {
  const i = h.bag.findIndex((x) => x.uid === uid);
  return i < 0
    ? null
    : { item: h.bag[i]!, bag: [...h.bag.slice(0, i), ...h.bag.slice(i + 1)] };
};

export function equipItem(h: HeroV5, uid: string, B: Balance = gameBalance) {
  const got = takeFromBag(h, uid);
  if (!got) return fail("item-nao-encontrado" as const);
  const slot = got.item.slot as GearSlot;
  // A arma nova confere sem a mão secundária: se não combinar, a secundária sai (abaixo).
  const probe = { ...h.equipment } as Record<string, OwnedItem | undefined>;
  if (slot === "arma") delete probe.secundaria;
  const err = cannotEquip(
    balanceHero({ ...h, equipment: probe as OwnedEquipment }),
    got.item,
    B,
  );
  if (err) return fail(err);
  const out = { ...h.equipment } as Record<string, OwnedItem | undefined>;
  const bag = [...got.bag];
  const old = out[slot];
  if (old) bag.push(old);
  out[slot] = got.item;
  // Arma de 2 mãos tira o escudo; o que sai volta para a mochila.
  if (slot === "arma" && out.secundaria) {
    const off = out.secundaria;
    if (cannotEquip(balanceHero({ ...h, equipment: out }), off, B)) {
      bag.push(off);
      delete out.secundaria;
    }
  }
  return done({ ...h, equipment: out as OwnedEquipment, bag });
}

export function unequipItem(h: HeroV5, slot: GearSlot) {
  const out = { ...h.equipment } as Record<string, OwnedItem | undefined>;
  const it = out[slot];
  if (!it) return fail("slot-vazio" as const);
  delete out[slot];
  return done({ ...h, equipment: out as OwnedEquipment, bag: [...h.bag, it] });
}

/**
 * "Escolher o melhor sozinho" (§9.8): troca o que melhora; o que esbarra num +14, ou num Lendário com
 * perk que a luta de prova não mede, volta para confirmar.
 */
export function autoEquipBag(
  h: HeroV5,
  B: Balance = gameBalance,
  opts: AutoEquipOptions = {},
) {
  const r = autoEquip(balanceHero(h), h.skills, h.bag, B, opts);
  const byItem = new Map<ItemInstance, OwnedItem>(h.bag.map((x) => [x, x]));
  for (const x of Object.values(h.equipment)) if (x) byItem.set(x, x);
  const equipment: Record<string, OwnedItem> = {};
  for (const [slot, it] of Object.entries(r.equipment))
    if (it) equipment[slot] = byItem.get(it)!;
  const worn = new Set(Object.values(equipment));
  const all = [...h.bag, ...(Object.values(h.equipment) as OwnedItem[])];
  const bag = all.filter((x) => x && !worn.has(x));
  return done(
    { ...h, equipment: equipment as OwnedEquipment, bag },
    {
      changed: r.changes.length,
      goal: r.goal,
      confirm: r.needsConfirmation.map((x) => ({
        slot: x.slot,
        uid: byItem.get(x.candidate)!.uid,
        why: x.why,
        // D119: a mão secundária da mochila que entra junto com a arma.
        ...(x.partner ? { partner: byItem.get(x.partner)!.uid } : {}),
      })),
    },
  );
}

export function discardItem(h: HeroV5, uid: string) {
  const got = takeFromBag(h, uid);
  return got
    ? done({ ...h, bag: got.bag })
    : fail("item-nao-encontrado" as const);
}

// ------------------------------------------------------------ Mercador

const positiveInt = (n: number) => Number.isInteger(n) && n > 0 && n <= 10_000;

export function buyPotions(
  h: HeroV5,
  kind: "hp" | "mp",
  size: PotionSize,
  count: number,
  B: Balance = gameBalance,
) {
  if (!positiveInt(count)) return fail("quantidade-invalida" as const);
  if (!POTION_SIZES.includes(size)) return fail("tamanho-invalido" as const);
  const cost =
    potionPrice(accountLevel(h), B)[kind] *
    B.cfg.potions.sizes[size].mult *
    count;
  if (cost > h.gold) return fail("sem-ouro" as const);
  const stock = { ...h.potions[kind], [size]: h.potions[kind][size] + count };
  return done(
    { ...h, gold: h.gold - cost, potions: { ...h.potions, [kind]: stock } },
    { cost },
  );
}

/** O tamanho de poção que vai no cinto (vida ou mana). */
export function setBelt(h: HeroV5, kind: "hp" | "mp", size: PotionSize) {
  if (!POTION_SIZES.includes(size)) return fail("tamanho-invalido" as const);
  return done({ ...h, belt: { ...h.belt, [kind]: size } });
}

/** A munição que o herói usa primeiro (D75). Pode escolher sem ter: vale quando comprar. */
export function setAmmo(h: HeroV5, grade: AmmoGrade) {
  if (!AMMO_BY_PRICE.includes(grade)) return fail("municao-invalida" as const);
  return done({ ...h, ammoInUse: grade });
}

export function buyAmmo(
  h: HeroV5,
  grade: AmmoGrade,
  packs: number,
  B: Balance = gameBalance,
) {
  if (!positiveInt(packs)) return fail("quantidade-invalida" as const);
  const p = ammoPackPrice(grade, accountLevel(h), B);
  const cost = p.gold * packs;
  if (cost > h.gold) return fail("sem-ouro" as const);
  return done(
    {
      ...h,
      gold: h.gold - cost,
      ammo: { ...h.ammo, [grade]: (h.ammo[grade] ?? 0) + p.units * packs },
    },
    { cost },
  );
}

/**
 * O cofre de antes na forma de agora (28/11/2026): o ouro guardado vai para a mão (o ouro é da conta;
 * o cofre guarda só itens) e a ampliação, que não existe mais, sai. Os itens ficam no cofre. Uma vez
 * por herói, na leitura do servidor, que grava quando mudou.
 */
export function fitVault(h: HeroV5): { hero: HeroV5; gold: number } {
  const v = h.vault;
  if (!v || (v.gold === undefined && v.expansions === undefined))
    return { hero: h, gold: 0 };
  const gold = v.gold ?? 0;
  return {
    hero: { ...h, gold: h.gold + gold, vault: { items: v.items } },
    gold,
  };
}

const vaultItems = (h: HeroV5): OwnedItem[] => h.vault?.items ?? [];

/**
 * Banqueiro: guardar itens da mochila no cofre ou retirar (tudo ou nada, numa gravação só). O cofre é da
 * conta e não tem limite; o teto é o do documento no servidor.
 */
export function vaultMoveMany(
  h: HeroV5,
  action: "guardar" | "retirar",
  uids: readonly string[],
) {
  const want = new Set(uids);
  if (uids.length === 0 || want.size !== uids.length)
    return fail("lista-invalida" as const);
  const from = action === "guardar" ? h.bag : vaultItems(h);
  const moving = from.filter((x) => want.has(x.uid));
  if (moving.length !== want.size) return fail("item-nao-encontrado" as const);
  const rest = from.filter((x) => !want.has(x.uid));
  return action === "guardar"
    ? done(
        { ...h, bag: rest, vault: { items: [...vaultItems(h), ...moving] } },
        { moved: moving.length },
      )
    : done(
        { ...h, bag: [...h.bag, ...moving], vault: { items: rest } },
        { moved: moving.length },
      );
}

/** Equipamento Comum do tier do herói (qualquer base: o Mercador vende para todo mundo). */
export function buyCommonItem(
  h: HeroV5,
  base: ItemBase,
  newId: () => string,
  rng: RandomSource,
  B: Balance = gameBalance,
) {
  const p = commonItemPrice(h.level, B);
  if (p.gold > h.gold) return fail("sem-ouro" as const);
  const item: OwnedItem = {
    ...generateItem(base, p.ilvl, "comum", rng, B),
    uid: newId(),
  };
  return done(
    { ...h, gold: h.gold - p.gold, bag: [...h.bag, item] },
    { cost: p.gold, item },
  );
}

/** Vender da mochila: 10% do preço base; refinado do +14 pede confirmação (P20). */
export function sellItem(
  h: HeroV5,
  uid: string,
  confirmed: boolean,
  B: Balance = gameBalance,
) {
  const got = takeFromBag(h, uid);
  if (!got) return fail("item-nao-encontrado" as const);
  if (sellNeedsConfirm(got.item, B) && !confirmed)
    return fail("confirmacao" as const);
  const gold = buyBackPrice(got.item, B);
  return done({ ...h, bag: got.bag, gold: h.gold + gold }, { gold });
}

/** Tudo ou nada: uma lista sem repetição, cada uid aplicado sobre o resultado do anterior. */
function eachItem<E extends string, X extends object>(
  h: HeroV5,
  uids: string[],
  one: (h: HeroV5, uid: string) => HeroResult<E, X>,
): { ok: true; hero: HeroV5; each: X[] } | { ok: false; error: E | "lista-invalida" } {
  if (uids.length === 0 || new Set(uids).size !== uids.length)
    return fail("lista-invalida" as const);
  let cur = h;
  const each: X[] = [];
  for (const uid of uids) {
    const r = one(cur, uid);
    if (!r.ok) return r;
    cur = r.hero;
    each.push(r);
  }
  return { ok: true, hero: cur, each };
}

/** Vender vários de uma vez (a venda em lote numa gravação só): o +14 só com `confirmed`. */
export function sellItems(
  h: HeroV5,
  uids: string[],
  confirmed: boolean,
  B: Balance = gameBalance,
) {
  const r = eachItem(h, uids, (x, uid) => sellItem(x, uid, confirmed, B));
  if (!r.ok) return r;
  return done(r.hero, { gold: r.each.reduce((a, x) => a + x.gold, 0) });
}

// ------------------------------------------------------------ Ferreiro

const replaceItem = (h: HeroV5, uid: string, item: OwnedItem): HeroV5 => {
  const eq = { ...h.equipment } as Record<string, OwnedItem | undefined>;
  for (const [k, v] of Object.entries(eq)) if (v?.uid === uid) eq[k] = item;
  return {
    ...h,
    equipment: eq as OwnedEquipment,
    bag: h.bag.map((x) => (x.uid === uid ? item : x)),
  };
};

/**
 * O item está vestido na classe em uso? Na corrida, o que mexe no poder do herói fica para depois
 * (28/11/2026): refinar, reforjar e rolar perk de peça vestida, não; da mochila, sim.
 */
export const isWorn = (h: HeroV5, uid: string): boolean =>
  Object.values(h.equipment).some((x) => x?.uid === uid);

const findItem = (h: HeroV5, uid: string): OwnedItem | null =>
  h.bag.find((x) => x.uid === uid) ??
  (Object.values(h.equipment).find((x) => x?.uid === uid) as
    | OwnedItem
    | undefined) ??
  null;

export function refineItem(
  h: HeroV5,
  uid: string,
  rng: RandomSource,
  protect: boolean,
  B: Balance = gameBalance,
) {
  const item = findItem(h, uid);
  if (!item) return fail("item-nao-encontrado" as const);
  const cost = refineCostOf(item, B);
  if (!cost) return fail("nao-refinavel" as const);
  if (cost.gold > h.gold) return fail("sem-ouro" as const);
  const ore = h.ores[cost.ore.material] ?? 0;
  if (ore < cost.ore.count) return fail("sem-minerio" as const);
  const useStone = protect && stoneMatters(item, B);
  if (useStone && h.stones < 1) return fail("sem-pedra" as const);
  const r = refineAttempt(item, rng, { protect: useStone }, B);
  if (!r.ok) return fail(r.error);
  const paid: HeroV5 = {
    ...h,
    gold: h.gold - cost.gold,
    ores: { ...h.ores, [cost.ore.material]: ore - cost.ore.count },
    stones: h.stones - (r.stoneUsed ? 1 : 0),
  };
  return done(replaceItem(paid, uid, { ...r.outcome.item, uid }), {
    outcome: r.outcome.kind,
  });
}

/**
 * Reforjar com travas (D159): sorteia de novo os afixos que não estão em `locks` (as posições na peça);
 * cada trava encarece a tentativa. A peça vestida espera a corrida acabar (quem confere é o servidor).
 */
export function reforgeItem(
  h: HeroV5,
  uid: string,
  rng: RandomSource,
  locks: readonly number[] = [],
  B: Balance = gameBalance,
) {
  const item = findItem(h, uid);
  if (!item) return fail("item-nao-encontrado" as const);
  if (item.affixes.length === 0) return fail("sem-afixo" as const);
  if (!validLocks(item, locks)) return fail("travas-invalidas" as const);
  const cost = reforgeCost(item, locks.length, B);
  if (cost.gold > h.gold) return fail("sem-ouro" as const);
  const ore = h.ores[cost.ore.material] ?? 0;
  if (ore < cost.ore.count) return fail("sem-minerio" as const);
  const paid: HeroV5 = {
    ...h,
    gold: h.gold - cost.gold,
    ores: { ...h.ores, [cost.ore.material]: ore - cost.ore.count },
  };
  return done(replaceItem(paid, uid, { ...reforge(item, rng, locks, B), uid }));
}

/**
 * Rola o perk `slot` (0 ou 1) de um lendário (27/11/2026, pedido do dono): uma skill da classe do herói
 * (menos a do outro perk do item) com o tamanho na faixa dela. Custa Essência; vale vestido ou na
 * mochila. Os afixos não mudam (isso é o Reforjar).
 *
 * Na Arma Suprema (D148) os dois perks são de tipos diferentes: o que rola foge do tipo do outro.
 * A que já tinha dois do mesmo tipo segue valendo como está; a regra entra no perk trocado.
 */
export function rerollPerk(
  h: HeroV5,
  uid: string,
  slot: number,
  rng: RandomSource,
  B: Balance = gameBalance,
) {
  const item = findItem(h, uid);
  if (!item) return fail("item-nao-encontrado" as const);
  if (item.rarity !== "lendario") return fail("nao-lendario" as const);
  const perks = itemPerks(item);
  if (!Number.isInteger(slot) || slot < 0 || slot >= Math.max(1, perks.length))
    return fail("perk-invalido" as const);
  const cost = B.cfg.legendaryPerks.rerollEssence;
  if (h.essence < cost) return fail("sem-essencia" as const);
  const others = perks.filter((_, i) => i !== slot);
  const perk = rollPerk(
    h.cls,
    others.map((p) => p.skill),
    rng,
    others.map(perkKind),
  );
  const next = [...perks];
  next[slot] = perk;
  return done(
    replaceItem({ ...h, essence: h.essence - cost }, uid, {
      ...item,
      perks: next,
    }),
    { perk },
  );
}

/**
 * D68 Forjar a Arma Suprema (27/11/2026; items/supreme.ts): a base (vestida ou na mochila) e as outras
 * `supreme.inputs − 1` lendárias da mesma família e iL, na mochila. A base fica com afixos, nome e o
 * 1º perk; o refino é o maior das armas da forja menos 30% (+20 → +14); ganha o poder sorteado e o 2º perk (de
 * um tipo diferente do 1º, D148). As outras somem. A arma guarda quantas a forja consumiu (D111).
 * Sem custo além das armas. Tudo ou nada.
 */
export function forgeSupreme(
  h: HeroV5,
  baseUid: string,
  uids: readonly string[],
  rng: RandomSource,
  B: Balance = gameBalance,
) {
  if (new Set([baseUid, ...uids]).size !== uids.length + 1)
    return fail("suprema-quantidade" as const);
  const base = findItem(h, baseUid);
  if (!base) return fail("item-nao-encontrado" as const);
  const others: OwnedItem[] = [];
  for (const uid of uids) {
    const x = h.bag.find((b) => b.uid === uid);
    if (!x) return fail("suprema-fora-da-mochila" as const);
    others.push(x);
  }
  const err = supremeRecipeError(base, others, B);
  if (err) return fail(err);
  if (base.slot !== "arma") return fail("suprema-nao-lendaria" as const);
  const power = rollSupremePower(rng, B);
  // O 1º perk da base fica; os que faltam até o teto da Suprema saem sorteados, cada um de um tipo
  // que a arma ainda não tem (D148).
  const perks = itemPerks(base).slice(0, 1);
  while (perks.length < B.cfg.supreme.maxPerks)
    perks.push(
      rollPerk(
        h.cls,
        perks.map((p) => p.skill),
        rng,
        perks.map(perkKind),
      ),
    );
  const gone = new Set(uids);
  const refine = supremeRefine([base, ...others], B);
  const next: OwnedItem = {
    ...base,
    refine,
    supreme: { power, inputs: others.length + 1 },
    perks,
  };
  return done(
    replaceItem({ ...h, bag: h.bag.filter((x) => !gone.has(x.uid)) }, baseUid, next),
    { power, perk: perks[perks.length - 1]! },
  );
}

export function dismantleItem(h: HeroV5, uid: string) {
  const got = takeFromBag(h, uid);
  if (!got) return fail("item-nao-encontrado" as const);
  const d = dismantle(got.item);
  return done({
    ...h,
    bag: got.bag,
    ores: {
      ...h.ores,
      [d.ore.material]: (h.ores[d.ore.material] ?? 0) + d.ore.count,
    },
    essence: h.essence + d.essence,
  });
}

/** Desmontar vários de uma vez, só da mochila (o vestido não desmonta). */
export function dismantleItems(h: HeroV5, uids: string[]) {
  const r = eachItem(h, uids, (x, uid) => dismantleItem(x, uid));
  return r.ok ? done(r.hero) : r;
}

// ------------------------------------------------------------ Mula e Banqueiro
//
// A Mula leva ouro e itens para outra pessoa (npcs/bank.ts, no servidor). O Banqueiro guarda itens no
// cofre da conta (`vaultMoveMany`, acima), que voltou em 28/11/2026 com os heróis por classe.

// ------------------------------------------------------------ Dojô

export function startDojo(h: HeroV5, now: number) {
  if (h.dojo) return fail("ja-treinando" as const);
  return done({ ...h, dojo: { since: now } });
}

/** Para o treino e credita o tempo (com o bônus social da sala no fim; o servidor passa quantos). */
export function stopDojo(
  h: HeroV5,
  now: number,
  othersTraining: number,
  B: Balance = gameBalance,
) {
  if (!h.dojo) return fail("sem-treino" as const);
  const seconds = Math.max(0, (now - h.dojo.since) / 1000);
  const r = trainDojo(h, seconds, othersTraining, B);
  return done({ ...r.hero, dojo: null }, { gained: r.gained });
}

// ------------------------------------------------------------ corrida

/** O lutador da corrida de verdade: poções e munição do herói, limiares de poção dele. */
export function heroRunFighter(
  h: HeroV5,
  B: Balance = gameBalance,
): FighterInput {
  const R = createReference(B);
  return heroFighter(
    balanceHero(h),
    h.skills,
    {
      potions: {
        hp: R.potionHp(h.level) * B.cfg.potions.sizes[h.belt.hp].mult,
        mp: R.potionMp(h.level) * B.cfg.potions.sizes[h.belt.mp].mult,
        stock: h.potions.hp[h.belt.hp] + h.potions.mp[h.belt.mp],
        hpStock: h.potions.hp[h.belt.hp],
        mpStock: h.potions.mp[h.belt.mp],
        hpCooldownMs: B.cfg.potions.sizes[h.belt.hp].cooldownMs,
        mpCooldownMs: B.cfg.potions.sizes[h.belt.mp].cooldownMs,
      },
      potionAt: h.supplies,
      ammo: {
        stock: h.ammo,
        ...(h.ammoInUse ? { chosen: h.ammoInUse } : {}),
      },
    },
    B,
    R,
  );
}

export interface RunSpoils {
  xp: number;
  jobXp: number;
  gold: number;
  /**
   * D142: a parte de `gold` que veio do rateio das poções do grupo (negativa: o herói pagou). Já
   * está em `gold`; fica à parte para a tela dizer. Sem rateio, o campo não vem.
   */
  potionShare?: number;
  items: OwnedItem[];
  ores: Partial<Record<Material, number>>;
  stones: number;
  potionsUsed: { hp: number; mp: number };
  /** Quantas munições saíram do estoque ao todo. */
  ammoUsed: number;
  /**
   * D75: o que saiu de cada munição. A corrida gravada antes do motor 30 não tem o campo; nela o
   * gasto sai como era (a mais cara primeiro).
   */
  ammoSpent?: AmmoStock;
}

/**
 * Fecha a corrida no herói: XP, job, ouro, minério, pedras; gasta poções e munição; os itens entram na
 * mochila, que não tem limite desde 28/11/2026. `left` fica vazio aqui; o servidor só o usa quando o
 * documento do herói não comporta mais itens (XP e ouro entram assim mesmo).
 */
export function applyRun(h: HeroV5, s: RunSpoils, B: Balance = gameBalance) {
  const g = gainXp(h, s.xp, s.jobXp, B);
  const left: OwnedItem[] = [];
  const ores = { ...h.ores };
  for (const [m, n] of Object.entries(s.ores))
    ores[m as Material] = (ores[m as Material] ?? 0) + (n ?? 0);
  const ammo = { ...h.ammo };
  if (s.ammoSpent) {
    for (const gr of AMMO_BY_PRICE) {
      const take = Math.min(ammo[gr] ?? 0, Math.floor(s.ammoSpent[gr] ?? 0));
      if (take > 0) ammo[gr] = (ammo[gr] ?? 0) - take;
    }
  } else {
    let ammoLeft = s.ammoUsed;
    for (const gr of ["runica", "afiada", "comum"] as const) {
      if (ammoLeft <= 0) break;
      const have = ammo[gr] ?? 0;
      const take = Math.min(have, ammoLeft);
      if (take > 0) ammo[gr] = have - take;
      ammoLeft -= take;
    }
  }
  return done(
    {
      ...h,
      level: g.hero.level,
      xp: g.hero.xp,
      job: g.hero.job,
      jobXp: g.hero.jobXp,
      gold: h.gold + s.gold,
      bag: [...h.bag, ...s.items],
      ores,
      stones: h.stones + s.stones,
      potions: {
        hp: {
          ...h.potions.hp,
          [h.belt.hp]: Math.max(0, h.potions.hp[h.belt.hp] - s.potionsUsed.hp),
        },
        mp: {
          ...h.potions.mp,
          [h.belt.mp]: Math.max(0, h.potions.mp[h.belt.mp] - s.potionsUsed.mp),
        },
      },
      ammo,
    },
    { left, levelsGained: g.levelsGained, jobsGained: g.jobsGained },
  );
}
