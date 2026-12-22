import { t } from "@lingui/core/macro";
import {
  type AmmoGrade,
  type ArmorSlot,
  type ClassId,
  type FamilyId,
  type HeroV5,
  type ItemBase,
  type OffhandId,
  type OwnedItem,
  type RpgChestEvent,
  type RpgHeroState,
  type Tier,
  accountLevel,
  AMMO_GRADES,
  ammoPackPrice,
  armorFit,
  attributePanel,
  balance as B,
  balanceHero,
  BUILD_GOALS,
  buildGoal,
  buyBackPrice,
  CLASSES,
  commonItemPrice,
  createHero,
  dismantle,
  FAMILIES,
  generateItem,
  heroAs,
  isSupreme,
  itemPerks,
  itemTooltip,
  itemTransferFee,
  MATERIALS,
  perkClass,
  perkRangeText,
  perkText,
  pointsSpent,
  previewRaise,
  refineChanceOf,
  refineCostOf,
  refineFails,
  reforgeCost,
  stoneMatters,
  supremeIngredient,
  supremeKey,
  supremeRefine,
  usesAmmo,
} from "@muchat/space-core/game/ot/balance";
import { huntGear, huntRelic } from "./huntGear";

import { type SupplyShopping, SUPPLY_RUNS_SHOWN } from "./dungeonUi";
import {
  ammoName,
  ammoWarnText,
  baseName,
  classBlurb,
  derivedName,
  errorText,
  goalName,
  goalText,
  overweightText,
  rarityName,
  sizeName,
  slotName,
  statBlurb,
  supplyShopText,
  traitText,
  weightName,
} from "./gameText";
import {
  type BagMark,
  type DerivedKey,
  type HeroBars,
  ammoOptions,
  ammoState,
  autoPlan,
  bagMarks,
  basesFor,
  beltOptions,
  buildSlotOffer,
  cannotWear,
  DERIVED_ALL,
  DERIVED_MAIN,
  derivedDiff,
  derivedOf,
  derivedText,
  dojoNow,
  equippedIn,
  equipPreview,
  evolveCheck,
  freePoints,
  GEAR_ORDER,
  gold,
  heroBars,
  num,
  num1,
  pct,
  respecCosts,
  skillPointsUsed,
  STAT_ORDER,
} from "./heroModel";
import { type BuildDraft, type HuntDelta, projectBuild } from "./huntBuild";
import { dungeonName } from "./partyUi";

/**
 * The account as the screens of IdleHunt.exe read it (channel v2, `AccountView` in
 * desktop/idle-hunt/visual/account_view.gd): a projection of the hero the server sent, made of the
 * same rules and words of the dialogs of this folder. Nothing here is sent back: the game answers
 * with intents (huntActions.ts) and the server checks each one.
 */
export type HuntRoute =
  | "tv"
  | "perfil"
  | "classes"
  | "mercador"
  | "ferreiro"
  | "banqueiro"
  | "cofre"
  | "mestre"
  | "treino"
  | "bau";

export type Chest = RpgChestEvent["d"];

/** A line of text and its tone: 0 plain, 1 better, 2 worse, 3 legendary, 4 quiet. */
export type HuntLine = [text: string, tone: 0 | 1 | 2 | 3 | 4];

/** What a tab of the anvil asks for this piece (`null`: the tab does not take it). */
export interface HuntQuote {
  gold: number;
  ok: boolean;
  desc: string;
  /** The same try with the Protection Stone, where it matters. */
  safe?: string;
  stone?: boolean;
  /** The ore of the piece's region that the account has. */
  have?: string;
  consume: string[];
  /**
   * Reforge: the lines of the piece, each with its own lock. The locked ones stay.
   */
  affixes?: string[];
  /** Reforge: the gold by how many lines are locked (0, 1, 2…); at least one stays loose. */
  lock_gold?: number[];
  /** Refine: how many times this piece failed at this very level, and what that added. */
  fails?: string;
  /** The perks of a Legendary: the text, its range and whether it is worth something to this class. */
  perks?: [text: string, range: string, mine: boolean][];
  /** The Supreme: every arm that may go into the forge with this one. */
  group?: string[];
  need?: number;
}

export interface HuntItem {
  uid: string;
  art: number;
  name: string;
  slot: number;
  rarity: number;
  supreme?: boolean;
  kind?: FamilyId | OffhandId;
  refine: number;
  level: number;
  score: number;
  stat: string;
  value: number;
  expires: number;
  perk: string;
  /** What the search looks in. */
  find: string;
  /** A Legendary with its own name, which the forge of the Supreme would eat. */
  named: boolean;
  usable: boolean;
  lines?: HuntLine[];
  mark: number;
  verdict?: HuntLine;
  fee: number;
  forge?: (HuntQuote | null)[];
  scrap?: [ore: string, count: number, essence: number];
}

export interface HuntInput {
  route: HuntRoute;
  player: string;
  state: RpgHeroState;
  /** The server's clock now. */
  clock: number;
  offered: readonly ClassId[];
  people: { id: string; name: string }[];
  inGroup: boolean;
  /** The name of the NPC or of the thing on the map. */
  title: string;
  instance: string;
  /** Who trains together in the zone. */
  peers: number;
  chest: Chest | null;
  insights: Insights;
  /** The points marked in the tree and not confirmed. */
  draft: BuildDraft;
  /** The attributes marked in the game and the level of the monsters to compare with. */
  raise: HuntRaise | null;
  /** What the group's next run asks of the potions on the belt. */
  shopping: SupplyShopping | null;
  /** The page saw the hero's run end; the account may still say otherwise. */
  over?: boolean;
}

export interface HuntRaise {
  add: Partial<HeroV5["attrs"]>;
  level: number;
}

/** The classes in the order of the game (`CLASS_IDS` in account_view.gd), which is not the core's. */
export const HUNT_CLASSES: readonly ClassId[] = [
  "guerreiro",
  "paladino",
  "monge",
  "padre",
  "druida",
  "alquimista",
  "cacador",
  "assassino",
  "mago",
];
const RARITY_RANK: Record<OwnedItem["rarity"], number> = {
  comum: 0,
  incomum: 1,
  raro: 2,
  epico: 3,
  lendario: 4,
};
/** The drawing of each piece in the game's art sheet (`RELICS` in account_view.gd). */
const WEAPON_ART: Record<FamilyId, number> = {
  espada: 8,
  machado: 22,
  lanca: 8,
  martelo: 18,
  maca: 24,
  adaga: 21,
  katar: 21,
  arco: 9,
  besta: 9,
  cajado: 0,
  cetro: 24,
  bastao: 0,
};
const OFFHAND_ART: Record<OffhandId, number> = {
  escudo: 1,
  focus: 23,
  aljava: 12,
  punhal: 21,
};
const ARMOR_ART: Record<ArmorSlot, number> = {
  elmo: 2,
  armadura: 3,
  calcas: 4,
  botas: 5,
};
const POTION_ART = { hp: 10, mp: 11 } as const;
const AMMO_ART = 12;
const AMMO_ORDER = Object.keys(AMMO_GRADES) as AmmoGrade[];
/** The hero's screens and the NPCs that hold the start of the group's next run. */
export const HOLDS_GROUP: readonly HuntRoute[] = [
  "perfil",
  "classes",
  "ferreiro",
  "mestre",
];
/** Text of item cards per message: past it the pieces go without the card (a chest of thousands). */
const LINES_BUDGET = 1_500_000;

const classIndex = (cls: ClassId) => HUNT_CLASSES.indexOf(cls);

/** The run the hero is in now, on every screen: the way back to it. Empty out of one. */
export const projectBattle = (
  state: RpgHeroState,
  over = false,
): { name?: string } =>
  state.run && !over ? { name: dungeonName(state.run.dungeon) } : {};

export function artOf(base: ItemBase): number {
  if (base.slot === "arma") return WEAPON_ART[base.family];
  if (base.slot === "secundaria") return OFFHAND_ART[base.offhand];
  if (base.slot === "colar") return 6;
  if (base.slot === "anel") return 7;
  return ARMOR_ART[base.slot];
}

/** The id of an equipment offer: it names the piece, never a position in a list that may change. */
export function baseId(b: ItemBase): string {
  if (b.slot === "arma") return `item:arma:${b.family}`;
  if (b.slot === "secundaria") return `item:secundaria:${b.offhand}`;
  return "weight" in b ? `item:${b.slot}:${b.weight}` : `item:${b.slot}`;
}

// ------------------------------------------------------------ comparison, a few pieces at a time

export interface Insight {
  mark: BagMark;
  score: number;
  reason?: string;
  lines: HuntLine[];
}

/**
 * The comparison of each piece with the worn one: the same score of the ▲/▼ (a short fight, 1 to 3
 * ms each), so it is worked out in slices and what is ready goes with the next update. Keyed by
 * whatever changes the fight and by the piece itself.
 */
export class Insights {
  private key = "";
  private readonly known = new Map<string, Insight>();

  private sync(h: HeroV5) {
    const key = JSON.stringify([
      h.cls,
      h.level,
      h.job,
      h.proficiency,
      h.attrs,
      h.equipment,
      h.skills,
    ]);
    if (key === this.key) return;
    this.key = key;
    this.known.clear();
  }

  get(h: HeroV5, item: OwnedItem): Insight | undefined {
    this.sync(h);
    return this.known.get(JSON.stringify(item));
  }

  /** Works for up to `budgetMs`; false once every piece is known. */
  work(h: HeroV5, items: readonly OwnedItem[], budgetMs: number): boolean {
    this.sync(h);
    const until = performance.now() + budgetMs;
    let now: ReturnType<typeof derivedOf> | undefined;
    for (const item of items) {
      const id = JSON.stringify(item);
      if (this.known.has(id)) continue;
      if (performance.now() >= until) return true;
      const alone = { ...h, bag: [item] };
      const mark = bagMarks(alone)[item.uid];
      if (!mark) continue;
      const lines: HuntLine[] = [];
      const preview =
        mark.mark === "blocked" ? null : equipPreview(alone, item.uid);
      if (preview?.ok) {
        now ??= derivedOf(h);
        for (const row of derivedDiff(
          now,
          derivedOf(preview.after),
          DERIVED_MAIN[h.cls],
        ))
          if (row.dir !== 0)
            lines.push([
              // "Recarga −" is a label for a column; in a sentence the sign goes out.
              `${derivedName(row.key).replace(/ −$/, "")}: ${derivedText(row.key, row.a)} → ${derivedText(row.key, row.b)}`,
              row.dir > 0 ? 1 : 2,
            ]);
        if (lines.length > 0) lines.unshift([t`Se vestir`, 4]);
      }
      this.known.set(id, {
        mark: mark.mark,
        score: mark.score,
        ...(mark.reason ? { reason: mark.reason } : {}),
        lines,
      });
    }
    return false;
  }
}

function verdictOf(x: Insight): HuntLine {
  const diff = Math.round((x.score - 1) * 100);
  switch (x.mark) {
    case "up":
      return [t`Melhor para o objetivo (+${diff}%)`, 1];
    case "down":
      return [t`Pior para o objetivo (${diff}%)`, 2];
    case "blocked":
      return [errorText(x.reason), 2];
    case "same":
      return [t`Quase igual ao vestido`, 0];
  }
}

// ------------------------------------------------------------ pieces

/** Without a hero (what fell for someone else) nothing is compared nor refused. */
export function itemLines(
  h: HeroV5 | null,
  item: OwnedItem,
  worn: OwnedItem | undefined,
  blocked: string | null,
): HuntLine[] {
  const other = worn && worn.uid !== item.uid ? worn : undefined;
  const tip = itemTooltip(item, other);
  const theirs = other ? itemTooltip(other) : null;
  const out: HuntLine[] = [[tip.kind, 4]];
  if (tip.supreme)
    out.push([
      t`+${pct(tip.supreme.power)} de poder no dano da arma · 2 perks`,
      3,
    ]);
  if (!h) out.push([t`Pede nível ${tip.requiredLevel}`, 4]);
  else if (h.level < tip.requiredLevel)
    out.push([t`Pede nível ${tip.requiredLevel} (acima do seu)`, 2]);
  else if (blocked) out.push([errorText(blocked), 2]);
  if (
    h &&
    !blocked &&
    "weight" in item &&
    item.weight &&
    armorFit(h.cls, item.weight) === "acima"
  )
    out.push([
      `${t`Armadura ${weightName(item.weight)}: um peso acima do da sua classe`}. ${overweightText()}.`,
      2,
    ]);
  for (const b of tip.base) {
    const old = theirs?.base.find((x) => x.label === b.label)?.value;
    out.push(
      old === undefined || old === b.value
        ? [`${b.label}: ${b.value}`, 0]
        : [`${b.label}: ${old} → ${b.value}`, b.value > old ? 1 : 2],
    );
  }
  for (const a of tip.affixes) {
    const delta = a.delta ?? 0;
    out.push([
      `${a.text} (${a.range})`,
      delta > 1e-9 ? 1 : delta < -1e-9 ? 2 : 0,
    ]);
  }
  for (const lost of theirs?.affixes ?? [])
    if (!tip.affixes.some((x) => x.id === lost.id))
      out.push([t`Perde ${lost.text}`, 2]);
  for (const p of tip.perks ?? []) {
    const other = !!h && !!p.cls && p.cls !== h.cls;
    out.push([p.text, other ? 4 : 3]);
    if (other && p.cls)
      out.push([
        t`(perk de ${CLASSES[p.cls].titles[1]}: não vale para você)`,
        4,
      ]);
  }
  return out;
}

/** The arms that the Supreme takes with this base: the highest refine, then the lowest ones. */
export function supremeOthers(h: HeroV5, base: OwnedItem): OwnedItem[] {
  if (!supremeIngredient(base)) return [];
  const need = B.cfg.supreme.inputs - 1;
  const rest = h.bag.filter(
    (x) =>
      x.uid !== base.uid &&
      supremeIngredient(x) &&
      supremeKey(x) === supremeKey(base),
  );
  const top = [...rest].sort((a, b) => b.refine - a.refine)[0];
  const keep = top && top.refine > base.refine ? [top] : [];
  const low = rest
    .filter((x) => !keep.includes(x))
    .sort((a, b) => a.refine - b.refine)
    .slice(0, need - keep.length);
  return [...keep, ...low];
}

const oreText = (count: number, material: string) =>
  count === 1
    ? t`Usa 1 minério de ${material}.`
    : t`Usa ${count} minérios de ${material}.`;

function refineQuote(h: HeroV5, item: OwnedItem): HuntQuote | null {
  const cost = refineCostOf(item);
  if (!cost) return null;
  const { count, material } = cost.ore;
  const have = h.ores[material] ?? 0;
  const r = item.refine;
  const chance = refineChanceOf(item);
  const failed = refineFails(item);
  const sure = B.cfg.refine.chance.filter((x) => x >= 1).length;
  // Half points matter now that each level is worth half of an old one: +7,5% on a weapon at +3.
  const bonus = (x: number) =>
    `+${num1((B.refineMult(x, item.slot === "arma") - 1) * 100)}%`;
  const drops = stoneMatters(item);
  const head = t`+${r} → +${r + 1}, com ${pct(chance)} de chance. Bônus do refino: ${bonus(r)} → ${bonus(r + 1)}. ${oreText(count, material)}`;
  const fail =
    r < sure
      ? t`Até o +${sure} é certo.`
      : chance >= 1
        ? t`As falhas neste nível já deixaram esta tentativa certa.`
        : drops
        ? t`Se falhar: perde o ouro e o minério e o item cai para +${r - 1}. Nunca quebra.`
        : t`Se falhar: perde o ouro e o minério; o item continua +${r}. Nunca quebra.`;
  const added = pct(chance - B.refineChance(r));
  const perFail = pct(B.cfg.refine.failBonus);
  return {
    gold: cost.gold,
    ok: have >= count,
    ...(r < sure
      ? {}
      : {
          fails:
            failed === 0
              ? t`Cada falha soma ${perFail} à chance deste nível.`
              : failed === 1
                ? t`Já falhou 1 vez no +${r + 1}: chance ${added} maior.`
                : t`Já falhou ${failed} vezes no +${r + 1}: chance ${added} maior.`,
        }),
    desc: `${head} ${fail}`,
    have: `${num(have)} ${material}`,
    consume: [],
    ...(drops
      ? {
          stone: true,
          safe: `${head} ${t`Se falhar, o item não cai. Só é gasta nesse caso.`}`,
        }
      : {}),
  };
}

function reforgeQuote(h: HeroV5, item: OwnedItem): HuntQuote | null {
  if (item.affixes.length === 0) return null;
  const cost = reforgeCost(item);
  const { count, material } = cost.ore;
  const have = h.ores[material] ?? 0;
  const times = B.cfg.reforge.lockGrowth;
  return {
    gold: cost.gold,
    ok: have >= count,
    desc: `${t`Sorteia de novo os afixos soltos. Trave os que quer manter: cada trava multiplica o ouro por ${times}. O resto da peça não muda.`} ${oreText(count, material)}`,
    have: `${num(have)} ${material}`,
    consume: [],
    affixes: itemTooltip(item).affixes.map((a) => a.text),
    lock_gold: item.affixes.map((_, locks) => reforgeCost(item, locks).gold),
  };
}

function perkQuote(h: HeroV5, item: OwnedItem): HuntQuote | null {
  if (item.rarity !== "lendario") return null;
  const cfg = B.cfg.legendaryPerks;
  const perks = itemPerks(item).map((p): [string, string, boolean] => {
    const cls = perkClass(p);
    const range = perkRangeText(p.skill);
    return [
      perkText(p) ?? p.skill,
      cls && cls !== h.cls
        ? t`Perk de ${CLASSES[cls].titles[1]}: não vale para você.`
        : range
          ? t`Faixa ${range}`
          : "",
      !cls || cls === h.cls,
    ];
  });
  return {
    gold: 0,
    ok: h.essence >= cfg.rerollEssence,
    desc: [
      t`Rolar troca o perk por outro da sua classe e gasta ${cfg.rerollEssence} Essência. Os afixos não mudam.`,
      isSupreme(item)
        ? t`Os dois perks da Suprema são sempre de tipos diferentes.`
        : t`O 2º perk só existe na Arma Suprema. Desmontar um lendário dá ${cfg.dismantleEssence} Essências.`,
    ].join(" "),
    consume: [],
    perks: perks.length > 0 ? perks : [[t`(vazio)`, "", true]],
  };
}

function supremeQuote(h: HeroV5, item: OwnedItem): HuntQuote | null {
  if (!supremeIngredient(item)) return null;
  const need = B.cfg.supreme.inputs;
  const others = supremeOthers(h, item);
  const missing = need - 1 - others.length;
  const { min, max } = B.cfg.supreme.power;
  const name = FAMILIES[item.family].name;
  const key = supremeKey(item);
  return {
    gold: 0,
    ok: missing === 0,
    desc:
      missing > 0
        ? t`Junta ${need} armas Lendárias iguais (${name}, nível ${item.ilvl}). Faltam ${missing} na mochila.`
        : t`Esta fica, com os afixos, o nome e o 1º perk, e ganha de +${pct(min)} a +${pct(max)} de poder e um 2º perk. As marcadas somem.`,
    consume: others.map((x) => x.uid),
    need: need - 1,
    group: h.bag
      .filter(
        (x) =>
          x.uid !== item.uid && supremeIngredient(x) && supremeKey(x) === key,
      )
      .map((x) => x.uid),
  };
}

function projectItem(
  input: HuntInput,
  item: OwnedItem,
  worn: boolean,
  withLines: boolean,
): HuntItem {
  const h = input.state.hero;
  const tip = itemTooltip(item);
  const blocked = worn ? null : cannotWear(h, item);
  // The number that tells the piece: the highest of its base line (MATQ on a staff, not its ATQ).
  const main = [...tip.base].sort((a, b) => b.value - a.value)[0];
  const seen = worn ? undefined : input.insights.get(h, item);
  const on = equippedIn(h, item.slot);
  const scrap = dismantle(item);
  return {
    uid: item.uid,
    art: artOf(item),
    name: tip.name,
    slot: GEAR_ORDER.indexOf(item.slot),
    rarity: RARITY_RANK[item.rarity],
    ...huntRelic(item),
    refine: item.refine,
    level: item.ilvl,
    score: main?.value ?? item.ilvl,
    stat: main?.label ?? t`Nível do item`,
    value: buyBackPrice(item),
    expires: 0,
    perk: "",
    find: [
      tip.kind,
      isSupreme(item) ? t`Suprema` : rarityName(item.rarity),
      slotName(item.slot),
      ...(tip.perks ?? []).map((p) => p.text),
    ]
      .join(" ")
      .toLocaleLowerCase("pt-BR"),
    named: !!item.legendary,
    usable: blocked === null,
    mark: blocked
      ? 2
      : seen?.mark === "up"
        ? 1
        : seen?.mark === "down"
          ? -1
          : 0,
    fee: itemTransferFee(item),
    ...(withLines
      ? { lines: [...itemLines(h, item, on, blocked), ...(seen?.lines ?? [])] }
      : {}),
    ...(worn
      ? {}
      : {
          verdict: seen
            ? verdictOf(seen)
            : blocked
              ? [errorText(blocked), 2]
              : [on ? t`Comparando com o vestido…` : t`Espaço livre`, 0],
        }),
    ...(input.route === "ferreiro"
      ? {
          forge: [
            refineQuote(h, item),
            reforgeQuote(h, item),
            perkQuote(h, item),
            supremeQuote(h, item),
            null,
          ],
          scrap: [scrap.ore.material, scrap.ore.count, scrap.essence],
        }
      : {}),
  };
}

// ------------------------------------------------------------ the counters

/** An amount the player gets with one click: what it says and how much it is. */
type Quick = [label: string, count: number];

function offersOf(h: HeroV5, shopping: SupplyShopping | null) {
  const potions = (["hp", "mp"] as const).flatMap((kind, belt) =>
    beltOptions(h, kind).map((o, grade) => {
      // What the group's run asks for is of the size on the belt.
      const need = o.equipped
        ? shopping?.items.find((x) => x.kind === kind)
        : undefined;
      const quick: Quick[] = [
        ["10", 10],
        ["50", 50],
      ];
      if (need && need.next > 0)
        quick.push([t`Próxima: ${need.next}`, need.next]);
      if (need?.many && need.many > need.next)
        quick.push([t`${SUPPLY_RUNS_SHOWN} corridas: ${need.many}`, need.many]);
      return {
        id: `pocao:${kind}:${o.size}`,
        name: `${kind === "hp" ? t`Vida` : t`Mana`} · ${sizeName(o.size).toLowerCase()}`,
        art: POTION_ART[kind],
        price: o.price,
        pack: 1,
        grade,
        belt,
        info: t`Cura ${num(o.heal)} · recarga ${o.cooldownS} s · você tem ${o.stock}`,
        tag: o.equipped ? t`No cinto` : "",
        quick,
        note: need
          ? supplyShopText(dungeonName(shopping?.dungeon ?? ""), need)
          : "",
      };
    }),
  );
  const shoots = usesAmmo(h);
  const ammo = AMMO_ORDER.map((grade, i) => {
    const pack = ammoPackPrice(grade, accountLevel(h));
    const bonus = pct(AMMO_GRADES[grade]);
    const mine = Math.floor(h.ammo[grade] ?? 0);
    const inUse = !!ammoOptions(h).find((o) => o.grade === grade)?.inUse;
    return {
      id: `municao:${grade}`,
      name: t`Munição ${ammoName(grade)}`,
      art: AMMO_ART,
      price: pack.gold,
      pack: pack.units,
      grade: i,
      belt: 2,
      info: shoots
        ? t`+${bonus} de ATQ à distância · você tem ${mine}`
        : t`Munição é para arco e besta: a sua arma não gasta flechas.`,
      tag: shoots && inUse ? t`Em uso` : "",
      quick: [
        ["5", 5],
        ["10", 10],
      ] as Quick[],
      note: shoots
        ? t`Gasta 1 por ataque básico. Acabando a que está em uso, entra a mais barata que você tiver.`
        : "",
      use: shoots && !inUse && mine > 0,
    };
  });
  const common = commonItemPrice(h.level);
  const mine = new Set(basesFor(h.cls).map(baseId));
  const gear = basesFor(h.cls, true).map((base) => {
    const sample: OwnedItem = {
      ...generateItem(base, common.ilvl, "comum", { next: () => 0.5 }),
      uid: "oferta",
    };
    const jewel = base.slot === "colar" || base.slot === "anel";
    return {
      id: baseId(base),
      name: baseName(base),
      art: artOf(base),
      kind: huntRelic(sample).kind,
      price: common.gold,
      pack: 1,
      belt: -1,
      info: jewel
        ? t`Comum · nível de item ${common.ilvl}. Vem com 1 afixo sorteado e vai para a mochila.`
        : t`Comum · nível de item ${common.ilvl}. Vai para a mochila.`,
      // Out of what the class uses: only with "show everything".
      other: !mine.has(baseId(base)),
      lines: itemLines(
        h,
        jewel ? { ...sample, affixes: [] } : sample,
        equippedIn(h, sample.slot),
        cannotWear(h, sample),
      ),
    };
  });
  return [potions, ammo, gear];
}

function masterOf(h: HeroV5) {
  const ev = evolveCheck(h);
  const costs = respecCosts(h);
  const fresh = Object.fromEntries(
    STAT_ORDER.map((s) => [s, 1]),
  ) as HeroV5["attrs"];
  const attrs = pointsSpent(h.attrs) - pointsSpent(fresh);
  const skills = skillPointsUsed(h);
  const title = ev.newTitle ?? CLASSES[h.cls].titles[3];
  const news = ev.newSkills.map((s) => s.name).join(", ");
  const evolution = ev.next
    ? [
        t`${title}: pede job ${ev.milestone?.need ?? 0} (você tem ${h.job}).`,
        ...(ev.pointsLeft
          ? [t`Gaste mais ${ev.pointsLeft} pontos de habilidade antes.`]
          : []),
        t`Libera: ${news}.`,
      ].join(" ")
    : t`Você está no último título: ${title}.`;
  return [
    { ok: ev.ok, gold: 0, desc: evolution, label: t`Evoluir` },
    {
      ok: attrs > 0,
      gold: costs.attrs,
      desc: t`Todos voltam a 1 e os ${attrs} pontos ficam livres para distribuir de novo.`,
      label: t`Zerar atributos`,
    },
    {
      ok: skills > 0,
      gold: costs.skills,
      desc: t`Os ranks, as bifurcações e as trilhas voltam ao início e os ${skills} pontos ficam livres. Os slots e a IA ficam.`,
      label: t`Zerar habilidades`,
    },
    ...thirdBuild(h),
  ];
}

function thirdBuild(h: HeroV5) {
  const slot = buildSlotOffer(h);
  if (!slot) return [];
  const name = CLASSES[h.cls].titles[1];
  return [
    {
      ok: slot.open,
      gold: slot.open ? slot.cost : 0,
      desc: slot.open
        ? t`${name} passa a guardar três builds em vez de duas. A vaga nova começa em branco, com todos os pontos livres, e trocar de build continua sem custo. Paga uma vez e vale só para esta classe.`
        : t`${name} já guarda três builds. Troque entre elas na tela Habilidades.`,
      label: slot.open ? t`Abrir a vaga` : t`Vaga aberta`,
    },
  ];
}

/** The build in numbers, as the Mestre reads it: the hero alone and against the boss of the level. */
function summaryOf(h: HeroV5) {
  const panel = attributePanel(balanceHero(h));
  const boss = panel.versus.find((v) => v.archetype === "chefe")!;
  const p = panel.proficiency;
  return [
    [
      [t`Proficiência efetiva`, num(p.effective)],
      [t`Recomendada para o nível`, num(p.recommended)],
      [t`Guardada acima do teto`, num(p.held)],
      ...DERIVED_MAIN[h.cls].map((k) => [
        derivedName(k),
        derivedText(k, panel.derived[k] as number),
      ]),
    ],
    [
      ...panel.rows.map((r) => [
        statBlurb(r.stat).split(":")[0]!,
        num(r.total),
      ]),
      [t`Crítico no chefe`, pct(boss.crit)],
      [t`Esquiva do chefe`, pct(boss.avoid)],
      [t`Erro no chefe`, pct(boss.miss)],
      [t`Redução física`, pct(boss.physicalReduction)],
      [t`Redução mágica`, pct(boss.magicReduction)],
    ],
  ];
}

// ------------------------------------------------------------ the hero's sheet

const barText = (b: { into: number; need: number }) =>
  b.need > 0 ? `${num(b.into)} / ${num(b.need)}` : t`no máximo`;

function rowsOf(
  a: ReturnType<typeof derivedOf>,
  b: ReturnType<typeof derivedOf>,
  keys: readonly DerivedKey[],
): HuntDelta[] {
  return derivedDiff(a, b, [...keys]).map((r) => [
    derivedName(r.key),
    derivedText(r.key, r.a),
    derivedText(r.key, r.b),
    r.dir,
  ]);
}

/** What the attributes give now and with the points marked in the game, alone and against monsters. */
export function projectRaise(h: HeroV5, raise: HuntRaise | null) {
  const level = raise?.level ?? h.level;
  const bh = balanceHero(h);
  const now = attributePanel(bh, { monsterLevel: level });
  const marked = Object.values(raise?.add ?? {}).some((n) => (n ?? 0) > 0);
  const preview = marked
    ? previewRaise(bh, raise!.add, { monsterLevel: level })
    : null;
  const after = preview?.ok ? preview.panel : now;
  const main = DERIVED_MAIN[h.cls];
  const moved = derivedDiff(now.derived, after.derived, DERIVED_ALL)
    .filter((r) => r.dir !== 0 && !main.includes(r.key))
    .map((r) => r.key);
  type Versus = (typeof now.versus)[number];
  const line = (
    label: string,
    get: (v: Versus) => number,
    lower = false,
  ): [string, ...HuntDelta[]] => [
    label,
    ...now.versus.map((v, i): HuntDelta => {
      const a = get(v);
      const b = get(after.versus[i]!);
      const same = pct(a) === pct(b);
      return ["", pct(a), pct(b), same ? 0 : b > a !== lower ? 1 : -1];
    }),
  ];
  return {
    level,
    main: rowsOf(now.derived, after.derived, [...main, ...moved]),
    all: rowsOf(now.derived, after.derived, DERIVED_ALL),
    versus: [
      line(t`Crítico`, (v) => v.crit),
      line(t`Esquiva`, (v) => v.avoid),
      line(t`Esquiva cercado`, (v) => v.avoidSurrounded),
      line(t`Erro`, (v) => v.miss, true),
      line(t`Redução física`, (v) => v.physicalReduction),
      line(t`Redução mágica`, (v) => v.magicReduction),
    ],
  };
}

/**
 * "Pick the best one for me": what would go in, what waits for a yes of its own and why. It runs the
 * server's own fights for every piece, so it is only worked out when the player asks for it.
 */
export function projectPlan(h: HeroV5) {
  const goal = buildGoal(h.cls, h.skills);
  const plan = autoPlan(h);
  const track = goal.track?.name ?? "";
  return {
    goals: [
      goal.from === "jogador"
        ? t`Automático`
        : t`Automático: ${goalName(goal.goal)}`,
      ...BUILD_GOALS.map(goalName),
    ],
    goal: goal.from === "jogador" ? BUILD_GOALS.indexOf(goal.goal) + 1 : 0,
    text: `${goalText(goal.goal)} ${
      goal.from === "jogador"
        ? t`Você escolheu este objetivo para a build em uso.`
        : track
          ? t`Vem da trilha com mais pontos da build em uso: ${track}.`
          : t`A build ainda não tem ponto em trilha: vale o papel da classe.`
    }`,
    changes: (plan?.changes ?? []).map((c) => [
      GEAR_ORDER.indexOf(c.slot),
      c.from?.uid ?? "",
      c.to.uid,
    ]),
    confirm: (plan?.confirm ?? []).map((c) => [
      GEAR_ORDER.indexOf(c.slot),
      c.current.uid,
      c.candidate.uid,
      c.partner?.uid ?? "",
      c.why === "perk"
        ? t`Sai um Lendário com perk que a luta de prova não mede.`
        : c.why === "via"
          ? t`A Terceira via dele troca uma opção de bifurcação que você escolheu.`
          : c.why === "empunhadura"
            ? c.partner
              ? t`Troca as duas mãos de uma vez.`
              : t`Tira o que está na mão secundária.`
            : t`Sai uma peça +${c.current.refine}.`,
    ]),
  };
}

function warningsOf(h: HeroV5): string[] {
  const out: string[] = [];
  for (const kind of ["hp", "mp"] as const) {
    const on = beltOptions(h, kind).find((o) => o.equipped);
    if (on && on.stock === 0) {
      const what = kind === "hp" ? t`vida` : t`mana`;
      out.push(
        t`Nenhuma poção de ${what} ${sizeName(on.size).toLowerCase()} no cinto: compre no Mercador ou troque o tamanho.`,
      );
    }
  }
  const ammo = ammoWarnText(ammoState(h));
  if (ammo) out.push(ammo);
  return out;
}

function walletOf(h: HeroV5): string {
  const ores = MATERIALS.filter((m) => (h.ores[m] ?? 0) > 0).map(
    (m) => `${num(h.ores[m] ?? 0)} ${m}`,
  );
  return [
    ores.length > 0 ? t`Minérios: ${ores.join(", ")}` : t`Sem minérios`,
    t`Pedras de Proteção: ${h.stones}`,
    t`Essência: ${h.essence}`,
  ].join("   ·   ");
}

/** What the card of a class says under its skills: the hero that exists, or how a new one starts. */
function aboutOf(
  cls: ClassId,
  own: HeroV5 | null,
  proficiency: number,
): string[] {
  const c = CLASSES[cls];
  if (!own) {
    const kit = createHero(cls, () => "x");
    const d = derivedOf(kit);
    const arm = kit.equipment.arma;
    const pieces = Object.values(kit.equipment).filter(Boolean).length;
    const potions = (k: "hp" | "mp") =>
      Object.values(kit.potions[k]).reduce((a, n) => a + n, 0);
    const [first, second, third, last] = c.titles;
    return [
      t`Começa como ${first}. Vira ${second} no job 20, ${third} no 40 e ${last} no 70.`,
      [
        t`Kit: ${pieces} peças${arm ? ` (${FAMILIES[arm.family].name})` : ""}`,
        t`${potions("hp")} poções de vida`,
        ...(potions("mp") > 0 ? [t`${potions("mp")} de mana`] : []),
        t`no nível 1, vida ${num(d.hp)} e mana ${num(d.mp)}`,
      ].join(" · "),
      proficiency > 1
        ? t`Nasce no nível 1 e no job 1, com a Proficiência ${num(proficiency)} da conta.`
        : t`Nasce no nível 1 e no job 1.`,
    ];
  }
  const d = derivedOf(own);
  const worn = GEAR_ORDER.flatMap((s) => equippedIn(own, s) ?? []);
  const average =
    worn.length > 0
      ? Math.round(worn.reduce((a, x) => a + x.ilvl, 0) / worn.length)
      : 0;
  const { attrPoints, skillPoints } = freePoints(own);
  const todo = [
    ...(attrPoints > 0 ? [t`${attrPoints} pontos de atributo`] : []),
    ...(skillPoints > 0 ? [t`${skillPoints} de habilidade`] : []),
  ].join(t` e `);
  return [
    t`Nível ${own.level} · Vida ${num(d.hp)} · Mana ${num(d.mp)} · Proficiência ${num(own.proficiency)}`,
    STAT_ORDER.map((s) => `${s} ${own.attrs[s]}`).join(" · "),
    [
      worn.length > 0
        ? t`${worn.length} peças, nível de item médio ${average}`
        : t`Nada vestido`,
      ...(todo ? [t`${todo} para gastar`] : []),
    ].join(" · "),
  ];
}

const aboutAll = (h: HeroV5 | null) =>
  HUNT_CLASSES.map((c) => aboutOf(c, h && heroAs(h, c), h?.proficiency ?? 1));
const TRAITS = () =>
  HUNT_CLASSES.map((c) => `${CLASSES[c].trait.name}: ${traitText(c)}`);

function dojoLines(
  dojo: ReturnType<typeof dojoNow>,
  training: boolean,
): string[] {
  const held = dojo.stored - dojo.effective;
  return [
    t`Efetiva ${num(dojo.effective)} de ${num(dojo.recommended)} recomendada`,
    held > 0
      ? t`${num(held)} acima do teto do seu nível: passam a valer quando ele subir.`
      : "",
    training
      ? t`${num(dojo.into)} / ${num(dojo.need)} XP · ${dojo.perSecond.toFixed(2).replace(".", ",")} por segundo`
      : t`${num(dojo.into)} / ${num(dojo.need)} XP`,
    training && dojo.gained > 0 ? t`Neste treino: +${num(dojo.gained)}` : "",
  ];
}

const when = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

function historyOf(chest: Chest): [string, string, string, string][] {
  return chest.log.map((row) => {
    const names = row.items.map((x) =>
      x.refine > 0 ? `${x.name} +${x.refine}` : x.name,
    );
    const more = row.count - row.items.length;
    const what = [
      ...(row.gold ? [t`${gold(row.gold)} de ouro`] : []),
      ...names,
      ...(more > 0 ? [t`e mais ${more}`] : []),
    ].join(", ");
    return [
      when.format(row.at),
      row.action === "sumiu" ? t`Servidor` : row.name || t`Alguém`,
      row.action === "pos"
        ? t`pôs`
        : row.action === "pegou"
          ? t`pegou`
          : t`5 dias no baú`,
      what,
    ];
  });
}

// ------------------------------------------------------------ the account

/** Who has no hero yet: only the choice of the class. */
export function projectNewcomer(player: string, offered: readonly ClassId[]) {
  return {
    player,
    level: 1,
    active: -1,
    classes: {},
    closed: closedOf(offered, () => false),
    weapon_labels: WEAPON_LABELS(),
    traits: TRAITS(),
    blurbs: HUNT_CLASSES.map((c) => classBlurb(c)),
    about: aboutAll(null),
    welcome: t`O Idle Hunt recomeçou. As regras mudaram e todo mundo começa do zero: nível 1, o mesmo kit inicial e nenhum ouro. Escolha a classe para começar.`,
  };
}

const closedOf = (
  offered: readonly ClassId[],
  owned: (c: ClassId) => boolean,
) =>
  HUNT_CLASSES.flatMap((c, i) => (offered.includes(c) || owned(c) ? [] : [i]));

const WEAPON_LABELS = () =>
  HUNT_CLASSES.map((c) =>
    CLASSES[c].weapons.map((f) => FAMILIES[f].name).join(", "),
  );

export function projectAccount(input: HuntInput) {
  const { route, state } = input;
  const h = state.hero;
  const here = state.dojo?.instance === input.instance;
  const training = route === "treino" ? here : !!state.dojo;
  const dojo = dojoNow(
    state,
    input.clock,
    route === "treino" && here ? input.peers : 0,
  );

  const classes: Record<number, unknown> = {};
  for (const cls of HUNT_CLASSES) {
    const own = heroAs(h, cls);
    if (!own) continue;
    const active = cls === h.cls;
    const stats = derivedOf(own);
    const bars: HeroBars = heroBars(own);
    const stored = dojo.stored;
    const effective = B.effectiveProficiency(stored, own.level);
    classes[classIndex(cls)] = {
      look: huntGear(own.equipment),
      level: own.level,
      job: own.job,
      tier: (own.skills.tier as Tier) - 1,
      prof: stored,
      prof_text:
        stored > effective
          ? t`${num(effective)} valendo, ${num(stored - effective)} guardada`
          : t`${num(effective)} de ${num(B.recommendedProficiency(own.level))} recomendada`,
      job_xp: bars.jobXp.frac,
      job_text: barText(bars.jobXp),
      hp: Math.round(stats.hp),
      mp: Math.round(stats.mp),
      stats: STAT_ORDER.map((s) => own.attrs[s]),
      free: freePoints(own).attrPoints,
      gear: GEAR_ORDER.map((s) =>
        active ? (equippedIn(own, s)?.uid ?? "") : "",
      ),
      training_xp: share(dojo.into, dojo.need),
    };
  }

  // The newest first, as in the lists of the chat.
  const bag = [...h.bag].reverse();
  const vault = route === "cofre" ? [...(h.vault?.items ?? [])].reverse() : [];
  const chest = route === "bau" ? input.chest : null;
  const shared = chest ? [...chest.items].reverse() : [];
  const items: Record<string, HuntItem> = {};
  let text = 0;
  const add = (list: readonly OwnedItem[], worn = false) => {
    for (const it of list) {
      const out = projectItem(input, it, worn, text < LINES_BUDGET);
      for (const [line] of out.lines ?? []) text += line.length + 8;
      items[it.uid] = out;
    }
  };
  add(
    GEAR_ORDER.flatMap((s) => equippedIn(h, s) ?? []),
    true,
  );
  add(bag);
  add(vault);
  add(shared);
  if (chest) {
    // The chest counts on the server's clock; the game, on this computer's.
    const skew = Date.now() - input.clock;
    for (const it of shared)
      items[it.uid]!.expires = Math.floor(
        ((chest.put_at[it.uid] ?? input.clock) + chest.ttl_ms + skew) / 1000,
      );
  }

  const belt = (["hp", "mp"] as const).map((k) => beltOptions(h, k));
  const ammo = AMMO_ORDER.map(
    (g) => ammoOptions(h).find((o) => o.grade === g)!,
  );
  const supplies = [
    ...belt.map((options) => ({
      stock: options.map((o) => o.stock),
      used: options.findIndex((o) => o.equipped),
    })),
    {
      stock: ammo.map((o) => o.stock),
      used: ammo.findIndex((o) => o.inUse && o.stock > 0),
    },
  ];

  const sheet = route === "perfil" || route === "classes";
  return {
    player: input.player,
    level: h.level,
    level_xp: heroBars(h).xp.frac,
    level_text: barText(heroBars(h).xp),
    gold: h.gold,
    active: classIndex(h.cls),
    classes,
    items,
    bag: bag.map((x) => x.uid),
    vault: vault.map((x) => x.uid),
    shared: shared.map((x) => x.uid),
    chest_gold: chest?.gold ?? 0,
    revision: chest?.rev ?? 0,
    history: chest ? historyOf(chest) : [],
    people: route === "banqueiro" ? input.people : [],
    belt: supplies.map((s) => s.stock[s.used] ?? 0),
    supply_stock: supplies.map((s) => s.stock),
    grades: supplies.map((s) => s.used),
    thresholds: [h.supplies.hp, h.supplies.mp].map((x) => Math.round(x * 100)),
    can_shoot: usesAmmo(h),
    training,
    training_elsewhere: route === "treino" && !!state.dojo && !here,
    training_allowed: !state.run,
    training_rate: training ? share(dojo.perSecond, dojo.need) : 0,
    peers: route === "treino" ? input.peers : 0,
    ore: Object.values(h.ores).reduce((a, n) => a + (n ?? 0), 0),
    stones: h.stones,
    essence: h.essence,
    run_lock: !!state.run,
    battle: projectBattle(state, input.over),
    group_wait: input.inGroup && !state.run && HOLDS_GROUP.includes(route),
    npc_name: input.title,
    skill_points: freePoints(h).skillPoints,
    closed: closedOf(input.offered, (c) => !!heroAs(h, c)),
    courier: [B.cfg.bank.goldFeePct, B.cfg.bank.goldFeeMin],
    weapon_labels: WEAPON_LABELS(),
    offers: route === "mercador" ? offersOf(h, input.shopping) : [[], [], []],
    master: route === "mestre" ? masterOf(h) : [],
    summary: route === "mestre" ? summaryOf(h) : [],
    warnings: sheet || route === "mercador" ? warningsOf(h) : [],
    wallet: walletOf(h),
    fused:
      route === "ferreiro"
        ? Array.from({ length: B.cfg.refine.max + 1 }, (_, refine) =>
            supremeRefine([{ refine } as OwnedItem]),
          )
        : [],
    dojo_lines: route === "treino" ? dojoLines(dojo, training) : [],
    ...(sheet
      ? {
          build: projectBuild(h, input.draft) ?? {},
          raise: projectRaise(h, input.raise),
          can_evolve: evolveCheck(h).ok,
          gear_stats: attributePanel(balanceHero(h)).rows.map((r) =>
            Math.round(r.gear),
          ),
          stat_help: STAT_ORDER.map((s) => statBlurb(s)),
          supply_info: [
            ...belt.map((options) =>
              options.map(
                (o) => t`Cura ${num(o.heal)} a cada ${o.cooldownS} s`,
              ),
            ),
            ammo.map((o) =>
              o.bonus > 0
                ? t`+${pct(o.bonus)} de ATQ à distância`
                : t`Sem bônus de ataque`,
            ),
          ],
          traits: TRAITS(),
          blurbs: HUNT_CLASSES.map((c) => classBlurb(c)),
          about: aboutAll(h),
        }
      : {}),
  };
}

const share = (part: number, whole: number) =>
  whole > 0 ? Math.min(1, Math.max(0, part / whole)) : 1;

/** Every piece on the screen that can be compared, the ones the player sees first in front. */
export function comparable(input: HuntInput): OwnedItem[] {
  const h = input.state.hero;
  const far =
    input.route === "bau"
      ? (input.chest?.items ?? [])
      : input.route === "cofre"
        ? (h.vault?.items ?? [])
        : [];
  return [...[...h.bag].reverse(), ...[...far].reverse().slice(0, 600)];
}
