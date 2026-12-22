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
  AMMO_GRADES,
  ammoPackPrice,
  armorFit,
  balance as B,
  buyBackPrice,
  CLASSES,
  commonItemPrice,
  dismantle,
  FAMILIES,
  heroAs,
  isSupreme,
  itemPerks,
  itemTooltip,
  itemTransferFee,
  perkText,
  pointsSpent,
  refineCostOf,
  reforgeCost,
  stoneMatters,
  supremeIngredient,
  supremeKey,
  supremeRefine,
  usesAmmo,
} from "@muchat/space-core/game/ot/balance";

import {
  ammoName,
  baseName,
  derivedName,
  errorText,
  overweightText,
  sizeName,
  weightName,
} from "./gameText";
import {
  type BagMark,
  ammoOptions,
  bagMarks,
  basesFor,
  beltOptions,
  cannotWear,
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
  pct,
  respecCosts,
  skillPointsUsed,
  STAT_ORDER,
} from "./heroModel";

/**
 * The account as the screens of IdleHunt.exe read it (channel v2, `AccountView` in
 * desktop/idle-hunt/visual/account_view.gd): a projection of the hero the server sent, made of the
 * same rules and words of the dialogs of this folder. Nothing here is sent back: the game answers
 * with intents (huntActions.ts) and the server checks each one.
 */
export type HuntRoute =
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
}

export interface HuntItem {
  uid: string;
  art: number;
  name: string;
  slot: number;
  rarity: number;
  refine: number;
  level: number;
  score: number;
  stat: string;
  value: number;
  expires: number;
  perk: string;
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

function artOf(base: ItemBase): number {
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

function itemLines(
  h: HeroV5,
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
  if (h.level < tip.requiredLevel)
    out.push([t`Pede nível ${tip.requiredLevel} (acima do seu)`, 2]);
  else if (blocked) out.push([errorText(blocked), 2]);
  if (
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
    out.push([p.text, p.cls && p.cls !== h.cls ? 4 : 3]);
    if (p.cls && p.cls !== h.cls)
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
  const chance = B.refineChance(r);
  const bonus = (x: number) =>
    `+${Math.round((B.refineMult(x, item.slot === "arma") - 1) * 100)}%`;
  const drops = stoneMatters(item);
  const head = t`+${r} → +${r + 1}, com ${pct(chance)} de chance. Bônus do refino: ${bonus(r)} → ${bonus(r + 1)}. ${oreText(count, material)}`;
  const fail =
    chance >= 1
      ? t`Até o +4 é certo.`
      : drops
        ? t`Se falhar: perde o ouro e o minério e o item cai para +${r - 1}. Nunca quebra.`
        : t`Se falhar: perde o ouro e o minério; o item continua +${r}. Nunca quebra.`;
  return {
    gold: cost.gold,
    ok: have >= count,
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
  return {
    gold: cost.gold,
    ok: have >= count,
    desc: `${t`Sorteia os afixos de novo. A raridade, o refino e o efeito lendário ficam; os afixos de agora se perdem.`} ${oreText(count, material)}`,
    have: `${num(have)} ${material}`,
    consume: [],
  };
}

function perkQuote(h: HeroV5, item: OwnedItem): HuntQuote | null {
  if (item.rarity !== "lendario") return null;
  const need = B.cfg.legendaryPerks.rerollEssence;
  const now = itemPerks(item)[0];
  const text = now ? (perkText(now) ?? now.skill) : t`(vazio)`;
  return {
    gold: 0,
    ok: h.essence >= need,
    desc: [
      t`Perk de agora: ${text}`,
      t`Rolar troca por outro da sua classe e gasta ${need} Essência. Os afixos não mudam.`,
      ...(isSupreme(item)
        ? [t`O 2º perk da Suprema se rola em Mais opções.`]
        : []),
    ].join(" "),
    consume: [],
  };
}

function supremeQuote(h: HeroV5, item: OwnedItem): HuntQuote | null {
  if (!supremeIngredient(item)) return null;
  const need = B.cfg.supreme.inputs;
  const others = supremeOthers(h, item);
  const missing = need - 1 - others.length;
  const { min, max } = B.cfg.supreme.power;
  const name = FAMILIES[item.family].name;
  return {
    gold: 0,
    ok: missing === 0,
    desc:
      missing > 0
        ? t`Junta ${need} armas Lendárias iguais (${name}, nível ${item.ilvl}). Faltam ${missing} na mochila.`
        : t`Esta fica e ganha de +${pct(min)} a +${pct(max)} de poder, mais um 2º perk. Sai com refino +${supremeRefine([item, ...others])}. As de baixo somem.`,
    consume: others.map((x) => x.uid),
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
    refine: item.refine,
    level: item.ilvl,
    score: main?.value ?? item.ilvl,
    stat: main?.label ?? t`Nível do item`,
    value: buyBackPrice(item),
    expires: 0,
    perk: "",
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
          ],
          scrap: [scrap.ore.material, scrap.ore.count, scrap.essence],
        }
      : {}),
  };
}

// ------------------------------------------------------------ the counters

function offersOf(h: HeroV5) {
  const potions = (["hp", "mp"] as const).flatMap((kind, belt) =>
    beltOptions(h, kind).map((o, grade) => ({
      id: `pocao:${kind}:${o.size}`,
      name: `${kind === "hp" ? t`Vida` : t`Mana`} · ${sizeName(o.size).toLowerCase()}`,
      art: POTION_ART[kind],
      price: o.price,
      pack: 1,
      grade,
      belt,
      info: t`Cura ${num(o.heal)} · recarga ${o.cooldownS} s · você tem ${o.stock}`,
    })),
  );
  const shoots = usesAmmo(h);
  const ammo = AMMO_ORDER.map((grade, i) => {
    const pack = ammoPackPrice(grade, h.level);
    const bonus = pct(AMMO_GRADES[grade]);
    const mine = Math.floor(h.ammo[grade] ?? 0);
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
    };
  });
  const common = commonItemPrice(h.level);
  const gear = basesFor(h.cls).map((base) => ({
    id: baseId(base),
    name: baseName(base),
    art: artOf(base),
    price: common.gold,
    pack: 1,
    belt: -1,
    info: t`Comum · nível de item ${common.ilvl}. Vai para a mochila.`,
  }));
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
  };
}

const closedOf = (
  offered: readonly ClassId[],
  owned: (c: ClassId) => boolean,
) =>
  HUNT_CLASSES.flatMap((c, i) => (offered.includes(c) || owned(c) ? [] : [i]));

const WEAPON_LABELS = () =>
  HUNT_CLASSES.map((c) =>
    CLASSES[c].weapons
      .slice(0, 2)
      .map((f) => FAMILIES[f].name)
      .join(", "),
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
    const need = B.proficiencyXpToNext(own.proficiency);
    classes[classIndex(cls)] = {
      job: own.job,
      tier: (own.skills.tier as Tier) - 1,
      prof: active ? dojo.stored : own.proficiency,
      job_xp: heroBars(own).jobXp.frac,
      hp: Math.round(stats.hp),
      mp: Math.round(stats.mp),
      stats: STAT_ORDER.map((s) => own.attrs[s]),
      free: freePoints(own).attrPoints,
      gear: GEAR_ORDER.map((s) =>
        active ? (equippedIn(own, s)?.uid ?? "") : "",
      ),
      training_xp: active
        ? share(dojo.into, dojo.need)
        : share(own.proficiencyXp, need),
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

  return {
    player: input.player,
    level: h.level,
    level_xp: heroBars(h).xp.frac,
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
    group_wait: input.inGroup && !state.run && HOLDS_GROUP.includes(route),
    npc_name: input.title,
    skill_points: freePoints(h).skillPoints,
    closed: closedOf(input.offered, (c) => !!heroAs(h, c)),
    courier: [B.cfg.bank.goldFeePct, B.cfg.bank.goldFeeMin],
    weapon_labels: WEAPON_LABELS(),
    offers: route === "mercador" ? offersOf(h) : [[], [], []],
    master: route === "mestre" ? masterOf(h) : [],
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
