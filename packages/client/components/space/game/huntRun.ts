import { t } from "@lingui/core/macro";
import { type RunState, STATUS_COLOR, statusGood } from "@muchat/space-client";
import {
  type HeroV5,
  type MechanicEvent,
  type OwnedItem,
  type RpgHeroState,
  type RpgLobbyView,
  type RpgRunMemberView,
  type RpgStatsEvent,
  balance as B,
  buyBackPrice,
  CLASSES,
  dungeonById,
  FOE_BASE,
  gainPerHour,
  itemTooltip,
  KITS_V2,
  RARITY_IDS,
  skillInfoOf,
} from "@muchat/space-core/game/ot/balance";
import { huntRelic } from "./huntGear";

import { AGGRO_SWITCH_PCT, aggroFill, aggroViews } from "./aggro";
import {
  conditionText,
  defeatKeepText,
  kindName,
  mechanicHint,
  potionShareText,
  sizeName,
  weaponSourceName,
} from "./gameText";
import {
  bagMarks,
  BOSS_ARCHETYPES,
  cannotWear,
  equippedIn,
  GEAR_ORDER,
  gold,
  heroBars,
  num,
  pct,
  potionOf,
} from "./heroModel";
import {
  type HuntItem,
  type HuntLine,
  artOf,
  HUNT_CLASSES,
  itemLines,
} from "./huntAccount";
import type { Command, HuntIntent } from "./huntActions";
import { projectStart } from "./huntTv";
import { dungeonName, loopStopText, outcomeText } from "./partyUi";
import { clockText, runStory } from "./runStory";
import { storyTexts } from "./runText";
import { runCast } from "./runUi";
import { runSkillInfo } from "./skillInfo";
import { diffSkillLines } from "./skillPerkDiff";
import { longestEffectMs, skillLines } from "./skillText";
import { type StatusView, statusViews } from "./statusView";

/**
 * The run as the game's window draws it around the fight (`hud` of the snapshot, visual/run.gd): the
 * same numbers and words of the run panel, the meter and the end card of this folder. The fight itself
 * goes as it came; what depends on the second on screen (the cooldowns) goes as the second of the last
 * use, because the window plays a little behind the page.
 */

type Tone = HuntLine[1];

const seconds = (x: number) =>
  `${Number.isInteger(x) ? x : x.toFixed(1).replace(".", ",")} s`;
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

export const focusOf = (run: RunState["run"], me: string | null) =>
  Math.max(
    0,
    run.members.findIndex((m) => m.user_id === me),
  );

/** What a skill does, in the lines of its tip. */
function skillTip(
  member: RpgRunMemberView,
  s: RpgRunMemberView["skills"][number],
  hero: HeroV5 | null,
): string {
  const info = runSkillInfo(member, s, hero);
  if (!info) return s.id;
  const lasts = longestEffectMs(info.def);
  const lines = skillLines(info.def, info.stats, info.resource);
  const effects = info.baseDef
    ? diffSkillLines(
        skillLines(info.baseDef, info.stats, info.resource),
        lines,
      ).map((l) => {
        const text = l.parts
          .map((x) => (x.delta ? `${x.text} (${x.delta})` : x.text))
          .join("");
        return l.kind === "same" ? `• ${text}` : `★ ${text}`;
      })
    : lines.map((text) => `• ${text}`);
  const cost = s.res ? ` · ${info.resource ?? ""} ${s.res}` : "";
  const out = [
    `${info.content.name}   ·   T${info.content.tier} · ${info.content.target}`,
    `${t`Mana`} ${num(info.mana)}${cost} · ${t`Recarga`} ${seconds(info.cooldownS)} · ${t`Duração`} ${lasts > 0 ? seconds(lasts / 1000) : t`na hora`}`,
    ...effects,
    ...(info.perks ?? [])
      .filter((x) => x.active)
      .map((x) => `★ ${x.text} (${x.item})`),
  ];
  if (info.ai) {
    const when = info.ai
      .map((c) => conditionText(c, info.resource))
      .join(` ${t`ou`} `);
    out.push(
      `${t`Quando usa`}: ${when}${info.customAi ? "" : ` ${t`(padrão)`}`}`,
    );
  }
  if (info.rank)
    out.push(
      [
        t`Rank ${info.rank} de ${B.cfg.build.rankMax}`,
        ...(info.picks ?? []),
      ].join(" · "),
    );
  if (info.base)
    out.push(
      t`Números de base: os pontos de quem joga não chegam para quem assiste.`,
    );
  return out.join("\n");
}

const MECHANICS: readonly MechanicEvent[] = [
  "golpe-pesado",
  "pulso",
  "talho",
  "maldicao",
  "sangramento",
  "veneno",
  "invocacao",
  "dreno",
  "investida",
  "fase",
  "quebra",
  "marca",
  "conjuracao",
  "peste",
];

/** What stays the same during the run: whose panel it is, the skills, the belt and the limits. */
export function projectCast(
  run: RunState["run"],
  me: string | null,
  hero: HeroV5 | null,
) {
  const focus = focusOf(run, me);
  const m = run.members[focus]!;
  const member = m.user_id === me;
  const kit = KITS_V2[m.cls]?.resource;
  const passives = KITS_V2[m.cls]?.passives ?? [];
  const d = dungeonById(run.dungeon);
  const belt = (kind: "hp" | "mp") => {
    const p = potionOf(kind, m.belt[kind], m.level);
    const size = sizeName(m.belt[kind]).toLowerCase();
    const heal = num(p.heal);
    return {
      name: kind === "hp" ? t`Poção de vida ${size}` : t`Poção de mana ${size}`,
      gives: kind === "hp" ? t`cura ${heal}` : t`devolve ${heal} de mana`,
      cd_ms: p.cooldownMs,
    };
  };
  const below = {
    hp: Math.round(m.supplies.hp * 100),
    mp: Math.round(m.supplies.mp * 100),
  };
  return {
    run: run.id,
    title: dungeonName(run.dungeon),
    kind: d ? kindName(d.kind) : "",
    focus,
    member,
    name: member ? m.name : t`Assistindo ${m.name}`,
    fell: member ? t`Você caiu` : t`${m.name} caiu`,
    cls: HUNT_CLASSES.indexOf(m.cls),
    class_name: CLASSES[m.cls].titles[1],
    mp_max: run.members.map((x) => x.mp_max),
    ammo: run.members.map((x) => x.ammo ?? -1),
    below: [below.hp, below.mp],
    drinks: [
      below.hp > 0
        ? t`Bebe poção de vida abaixo de ${below.hp}%`
        : t`Não bebe poção de vida`,
      below.mp > 0
        ? t`Bebe poção de mana abaixo de ${below.mp}%`
        : t`Não bebe poção de mana`,
    ],
    belt: [belt("hp"), belt("mp")],
    resource: kit
      ? {
          name: kit.name,
          max: kit.max,
          start: kit.start,
          states: (kit.states ?? []).map((s) => [
            s.min,
            passives.find((x) => x.id === s.id)?.name ?? s.id,
          ]),
        }
      : {},
    skills: m.skills.map((s) => ({
      id: s.id,
      name: skillInfoOf(m.cls, s.id)?.name ?? s.id,
      cd_ms: s.cd_ms,
      mana: s.mana,
      res: s.res ?? 0,
      tip: skillTip(m, s, member ? hero : null),
    })),
    hints: Object.fromEntries(MECHANICS.map((x) => [x, mechanicHint(x)])),
  };
}

/** Level and job with what this run adds; for who watches, the numbers of the run. */
function projectBars(m: RpgRunMemberView, hero: HeroV5 | null, gained: number) {
  const prof = num(hero?.proficiency ?? m.proficiency ?? 0);
  if (!hero)
    return {
      level: [t`Nível ${m.level}`, 0, 0, ""],
      job: [m.job ? t`Job ${m.job}` : "", 0, 0, ""],
      prof: t`Proficiência ${prof}`,
      hint: "",
    };
  const b = heroBars(hero);
  const next = B.levelForXp(Math.max(hero.xp, B.xpTotalAt(b.level)) + gained);
  const more = num(gained);
  const share = (frac: number, need: number, add: number) =>
    need > 0 ? Math.min(1 - frac, add / need) : 0;
  const effective = num(B.effectiveProficiency(hero.proficiency, hero.level));
  return {
    level: [
      t`Nível ${b.level}`,
      b.xp.frac,
      share(b.xp.frac, b.xp.need, gained),
      gained <= 0
        ? `${Math.floor(b.xp.frac * 100)}%`
        : next > b.level
          ? t`+${more} · nível ${next} no fim`
          : t`+${more} no fim`,
    ],
    job: [
      t`Job ${b.job}`,
      b.jobXp.frac,
      share(b.jobXp.frac, b.jobXp.need, gained * B.cfg.xp.jobShare),
      `${Math.floor(b.jobXp.frac * 100)}%`,
    ],
    prof: t`Proficiência ${prof}`,
    hint: t`Proficiência guardada ${prof}; vale ${effective} no seu nível (treine no Dojô)`,
  };
}

/** The icons of the effects on one unit: the skill or the kind picks the art, `tip` is the hint. */
const chips = (list: readonly StatusView[]) =>
  list.map(({ st, tone, icon, tip }) => ({
    s: st.s,
    k: st.k,
    dk: st.dk ?? "",
    icon,
    hue: `#${STATUS_COLOR[tone].toString(16).padStart(6, "0")}`,
    good: statusGood(tone),
    t: st.t,
    n: st.n ?? 1,
    tip,
  }));

/** The fight of this second in words: who is who, what each one carries, the boss. */
export function projectMoment(
  st: RunState,
  me: string | null,
  hero: HeroV5 | null,
) {
  const { run, frame: f } = st;
  const focus = focusOf(run, me);
  const cast = runCast(st);
  const m = run.members[focus]!;
  const room = f?.st ?? 0;
  const foe = (i: number) => cast.striker(room, i);
  // The effects on each unit: the icons of the arena, and the same in lines on the unit itself.
  const fx = {
    heroes: run.members.map((x, i) =>
      statusViews(f?.u?.h[i], run.members, x.cls, { self: x.name, foe }),
    ),
    foes: (f?.x ?? []).map((_, i) =>
      statusViews(f?.u?.x[i], run.members, null, { foe }),
    ),
  };
  const lines = (list: readonly StatusView[]) => list.map((v) => `• ${v.text}`);
  const heroes = run.members.map((x, i) => {
    const hp = Math.round(f?.h[i] ?? x.hp_max);
    const mp = Math.round(f?.m[i] ?? x.mp_max);
    const owed = Math.round(Math.max(0, f?.dv?.[i] ?? 0));
    const ammo = f?.am?.[i];
    const left = ammo !== undefined && ammo >= 0 ? ammo : (x.ammo ?? 0);
    const debt = num(owed);
    const rounds = num(left);
    const flasks = st.potions[i] ?? { hp: 0, mp: 0 };
    return [
      `${x.name} · ${CLASSES[x.cls].titles[1]}`,
      [
        t`Nv ${x.level}`,
        x.job ? t`Job ${x.job}` : "",
        x.proficiency ? t`Prof ${num(x.proficiency)}` : "",
      ]
        .filter(Boolean)
        .join(" · "),
      `${t`Vida`} ${num(hp)} / ${num(x.hp_max)} · ${t`Mana`} ${num(mp)} / ${num(x.mp_max)}`,
      t`Poções no cinto: ${flasks.hp} de vida e ${flasks.mp} de mana`,
      ...(x.ammo !== undefined ? [t`Munição: ${rounds}`] : []),
      ...(owed > 0 ? [t`Dívida do Dano Adiado: ${debt}`] : []),
      ...lines(fx.heroes[i]!),
    ].join("\n");
  });
  const aim = (i: number) => {
    const g = f?.g?.[i];
    return g && g.a >= 0 ? (run.members[g.a]?.name ?? "") : "";
  };
  const foes = (f?.x ?? []).map((hp, i) => {
    const e = cast.enemyOf(room, i);
    const who = aim(i);
    const pp = f?.pp?.[i] ?? -1;
    return [
      `${cast.enemyName(room, i)}${e ? ` · ${t`Nv ${e.level}`}` : ""}`,
      `${t`Vida`} ${num(hp)}${e ? ` / ${num(e.hp)}` : ""}`,
      ...(who ? [t`mirando ${who}`] : []),
      ...(pp >= 0
        ? [
            t`Postura: todo dano enche a barra e o impacto das skills enche mais. Cheia, o chefe fica Vulnerável.`,
          ]
        : []),
      ...lines(fx.foes[i]!),
    ].join("\n");
  });
  const bossAt =
    cast.rooms[room]?.findIndex((e) => BOSS_ARCHETYPES.has(e.archetype)) ?? -1;
  const boss = bossAt >= 0 ? cast.rooms[room]![bossAt]! : null;
  const broken = f?.u?.x[bossAt]?.find((s) => s.s === "vulneravel")?.t ?? 0;
  const phased = st.feed.some(
    (x) => x.k === "mecanica" && x.s === "fase" && x.st === room,
  );
  const bossAim = bossAt >= 0 ? aim(bossAt) : "";
  let target = -1;
  for (const e of f?.e ?? [])
    if (
      (e.k === "golpe" || (e.k === "magia" && !e.cura)) &&
      e.a === focus &&
      e.b >= FOE_BASE
    ) {
      target = e.b - FOE_BASE;
      break;
    }
  const ends = !!st.end;
  return {
    room,
    heroes,
    foes,
    fx: { heroes: fx.heroes.map(chips), foes: fx.foes.map(chips) },
    // Struck in this second; the window keeps it while the foe stands.
    target,
    foe_max: (f?.x ?? []).map((hp, i) => cast.enemyOf(room, i)?.hp ?? hp),
    boss: boss
      ? {
          at: bossAt,
          line: [t`Nv ${boss.level}`, bossAim ? t`mirando ${bossAim}` : ""]
            .filter(Boolean)
            .join(" · "),
          marks: [
            ...(st.cataclysm > 0
              ? [`☠ ${t`Cataclismo`} ×${st.cataclysm}`]
              : []),
            ...(phased ? [`▲ ${t`Fase nova`}`] : []),
            ...(broken > 0 ? [t`◆ Vulnerável ${broken} s`] : []),
          ].join("   "),
          hint:
            st.cataclysm > 0
              ? t`Cataclismo: o primeiro pulso tira 40% da vida máxima de cada herói e cada pulso seguinte tira 10 pontos a mais, até ninguém ficar de pé.`
              : "",
        }
      : {},
    flasks: st.potions.map((x) => [x.hp, x.mp]),
    drank: [st.drank[focus]?.hp ?? -1, st.drank[focus]?.mp ?? -1],
    casts: { ...(st.casts[focus] ?? {}) },
    bars: projectBars(
      m,
      m.user_id === me ? hero : null,
      ends ? 0 : (st.xp[focus] ?? 0),
    ),
  };
}

const LEVELS = ["seguro", "alerta", "perigo"] as const;

/** The meter: each hero in each count, where it came from, and who each foe looks at. */
export function projectMeter(st: RunState, me: string | null) {
  const { meter: x, frame: f } = st;
  const { members } = st.run;
  const secs = Math.max(1, x.s);
  const sources = (i: number, by: Record<string, number> | undefined) => {
    if (!by) return [];
    const { cls } = members[i]!;
    const total = sum(Object.values(by)) || 1;
    return Object.entries(by)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([s, v]) => [
        s === "auto"
          ? t`Ataque básico`
          : s === "pocao"
            ? t`Poção`
            : (skillInfoOf(cls, s)?.name ?? weaponSourceName(s) ?? s),
        num(v),
        `${Math.round((v / total) * 100)}%`,
      ]);
  };
  const rows = (
    values: readonly number[],
    by?: readonly (Record<string, number> | undefined)[],
    rate = true,
  ) => {
    const total = sum(values);
    const top = Math.max(1, ...values);
    return members
      .map((m, i) => ({ m, i, v: values[i] ?? 0 }))
      .sort((a, b) => b.v - a.v)
      .map(({ m, i, v }) => {
        const share = `${Math.round(total > 0 ? (v / total) * 100 : 0)}%`;
        return {
          id: i,
          name: m.name,
          cls: HUNT_CLASSES.indexOf(m.cls),
          mine: m.user_id === me,
          value: num(v),
          sub: rate ? `${num(v / secs)}/s · ${share}` : share,
          part: v / top,
          from: sources(i, by?.[i]),
        };
      });
  };
  const posture =
    x.breaks > 0 ||
    x.impact.some((v) => v > 0) ||
    (f?.pp?.some((v) => v >= 0) ?? false);
  const dps = num(sum(x.dmg) / secs);
  const hps = num(sum(x.heal) / secs);
  return {
    tabs: [
      ["dmg", t`Dano`],
      ["taken", t`Recebido`],
      ["heal", t`Cura`],
      ...(posture ? [["posture", t`Postura`]] : []),
      ["threat", t`Ameaça`],
      ["gain", t`Ganho`],
    ],
    dmg: rows(x.dmg, x.dmgBy),
    taken: rows(x.taken),
    heal: rows(x.heal, x.healBy),
    posture: posture ? rows(x.impact, undefined, false) : [],
    posture_note: `${
      x.breaks > 0
        ? t`Postura quebrada ${x.breaks}× nesta corrida.`
        : t`A Postura ainda não quebrou nesta corrida.`
    } ${t`Os pontos são o quanto cada um encheu a barra do chefe: todo dano enche, e o impacto das skills soma por cima.`}`,
    threat: (f ? aggroViews(f.g, f.x) : []).map((v) => ({
      id: v.i,
      target: v.target >= 0 ? (members[v.target]?.name ?? "?") : t`sem alvo`,
      rival: v.rival
        ? `${members[v.rival.i]?.name ?? "?"} ${v.rival.pct}%`
        : "",
      part: aggroFill(v.rival?.pct ?? 0),
      level: LEVELS.indexOf(v.level),
      from: v.all.map((r) => [
        `${members[r.i]?.name ?? "?"}${r.i === v.target ? ` (${t`alvo`})` : ""}`,
        "",
        `${r.pct}%`,
      ]),
    })),
    threat_note: t`O monstro troca de alvo quando alguém passa de ${AGGRO_SWITCH_PCT}% da ameaça de quem ele está batendo.`,
    group: `${t`Grupo`}: ${dps} ${t`de dano/s`} · ${hps} ${t`de cura/s`}`,
    clock: clockText(x.s),
    since: st.meterFromStart ? "" : t`Contando desde que você abriu a corrida.`,
  };
}

export interface GainAsk {
  days: 1 | 7;
  data: RpgStatsEvent["d"] | null;
  error: string | null;
}

/** XP and gold per hour of each dungeon, from the closed runs of the hero (`rpg.stats`). */
export function projectGain(ask: GainAsk | null, level: number | undefined) {
  if (!ask) return {};
  const d = ask.data;
  const base = {
    days: ask.days,
    tabs: [
      [1, t`24 h`],
      [7, t`7 dias`],
    ],
  };
  if (!d || d.days !== ask.days)
    return { ...base, rows: [], notes: [ask.error ?? t`Somando as corridas…`] };
  const list = d.dungeons.map((g) => ({
    g,
    xpH: gainPerHour(g.xp, g.cycle_s),
    goldH: gainPerHour(g.gold, g.cycle_s),
  }));
  const top = Math.max(1, ...list.map((r) => r.xpH));
  const need = level ? B.xpToNext(level) : 0;
  const lead = Math.round(d.lead_s);
  const notes = [
    t`Por hora de DG, contando a largada entre uma corrida e a próxima (cerca de ${lead} s).`,
  ];
  if (list.length === 0)
    notes.unshift(
      d.days === 1
        ? t`Nenhuma corrida fechada nas últimas 24 h.`
        : t`Nenhuma corrida fechada nos últimos 7 dias.`,
    );
  if (d.capped) notes.push(t`Contando só as ${d.runs} corridas mais recentes.`);
  return {
    ...base,
    rows: list.map(({ g, xpH, goldH }) => {
      const runs = Math.max(1, g.runs);
      const part = need > 0 ? xpH / need : null;
      const levels = part
        ? part.toLocaleString("pt-BR", { maximumFractionDigits: 1 })
        : "";
      return {
        id: g.dungeon,
        name: dungeonName(g.dungeon),
        value: `${gold(xpH)} ${t`XP/h`}`,
        sub: `${t`${g.runs} corridas`} · ${pct(g.wins / runs)} · ${clockText(g.run_s / runs)}`,
        side: `${gold(goldH)} ${t`ouro/h`}`,
        part: xpH / top,
        from: [
          [t`XP por corrida`, num(g.xp / runs), ""],
          [t`Ouro por corrida`, num(g.gold / runs), ""],
          [t`XP de job por hora`, gold(gainPerHour(g.job_xp, g.cycle_s)), ""],
          ...(part !== null
            ? [
                [
                  t`Do seu nível, por hora`,
                  part < 1 ? pct(part) : t`${levels} níveis`,
                  "",
                ],
              ]
            : []),
          ...(g.deaths > 0
            ? [[t`Corridas em que você caiu`, num(g.deaths), ""]]
            : []),
        ],
      };
    }),
    notes,
  };
}

/** The group after this run: null for who watches, or while the group is still in this one. */
const partyAfter = (l: RpgLobbyView | null, run: string, me: string | null) =>
  l &&
  l.members.some((m) => m.user_id === me) &&
  !(l.state === "running" && l.run_id === run)
    ? l
    : null;

/** The tile of a piece that fell; compared with what is worn when it is the player's. */
function lootItem(uid: string, item: OwnedItem, hero: HeroV5 | null): HuntItem {
  const tip = itemTooltip(item);
  const blocked = hero ? cannotWear(hero, item) : null;
  const mark = hero ? bagMarks(hero)[item.uid]?.mark : undefined;
  return {
    uid,
    art: artOf(item),
    name: tip.name,
    slot: GEAR_ORDER.indexOf(item.slot),
    rarity: RARITY_IDS.indexOf(item.rarity),
    ...huntRelic(item),
    refine: item.refine,
    level: item.ilvl,
    score: 0,
    stat: "",
    value: 0,
    expires: 0,
    perk: "",
    find: "",
    named: !!item.legendary,
    usable: !blocked,
    mark: blocked ? 2 : mark === "up" ? 1 : mark === "down" ? -1 : 0,
    fee: 0,
    lines: [
      ...itemLines(
        hero,
        item,
        hero ? equippedIn(hero, item.slot) : undefined,
        blocked,
      ),
      ...(hero
        ? [[t`O Mercador paga ${gold(buyBackPrice(item))}`, 4] as HuntLine]
        : []),
    ],
  };
}

/** The end card: how it went, what each one takes and what the group does next. */
export function projectEnd(
  st: RunState,
  me: string | null,
  state: RpgHeroState | null,
  lobby: RpgLobbyView | null,
) {
  const { end } = st;
  if (!end) return { end: {}, items: {} };
  const win = end.outcome === "vitoria";
  const story = runStory(st.meter);
  const dps = num(story.dps);
  const items: Record<string, HuntItem> = {};
  const party = partyAfter(lobby, st.run.id, me);
  const members = end.members.map((m, i) => {
    const mine = m.user_id === me;
    const who = st.run.members.find((x) => x.user_id === m.user_id);
    const r = m.reward;
    const loot: [text: string, tone: Tone][] = r
      ? [
          [t`${num(r.xp)} XP`, 0],
          [t`${num(r.job_xp)} de job`, 0],
          [t`${gold(r.gold)} de ouro`, 3],
          ...Object.entries(r.ores).map(([mat, n]): [string, Tone] => [
            t`${n ?? 0} minério de ${mat}`,
            0,
          ]),
          ...(r.stones > 0
            ? [[t`${r.stones} Pedra de Proteção`, 1] as [string, Tone]]
            : []),
        ]
      : [
          [
            m.retreated
              ? t`Saiu antes e abriu mão da recompensa.`
              : t`Sem recompensa.`,
            4,
          ],
        ];
    const notes: HuntLine[] = [];
    if (r?.potion_share) notes.push([potionShareText(r.potion_share), 4]);
    if (m.left.length > 0)
      notes.push([
        t`${m.left.length} itens ficaram na dungeon: o herói já guarda itens demais. Venda ou desmonte algo da mochila.`,
        3,
      ]);
    const used = t`Gastou ${m.potions_used.hp} poções de vida e ${m.potions_used.mp} de mana`;
    notes.push([
      m.ammo_used > 0 ? `${used} · ${t`${num(m.ammo_used)} de munição`}` : used,
      4,
    ]);
    return {
      name: who?.name ?? "?",
      cls: who ? HUNT_CLASSES.indexOf(who.cls) : -1,
      mine,
      fell: m.dead ? t`caiu` : "",
      ups: [
        ...(m.levels_gained > 0 ? [t`+${m.levels_gained} nível!`] : []),
        ...(m.jobs_gained > 0 ? [t`+${m.jobs_gained} job`] : []),
      ],
      loot,
      notes,
      items: (r?.items ?? []).map((it) => {
        const uid = `${i}:${it.uid}`;
        items[uid] = lootItem(uid, it, mine ? (state?.hero ?? null) : null);
        return uid;
      }),
    };
  });
  return {
    items,
    end: {
      win,
      title: win
        ? t`Vitória!`
        : end.outcome === "derrota"
          ? t`O grupo caiu`
          : outcomeText(end.outcome),
      keep: win ? "" : defeatKeepText(),
      story: story.damage
        ? [
            `${clockText(story.seconds)} · ${t`${dps} de dano por segundo`}`,
            ...storyTexts(story, st, end.outcome, end.members),
          ]
        : [],
      since: st.meterFromStart
        ? ""
        : t`Contando desde que você abriu a corrida.`,
      members,
      party: party
        ? {
            leader: party.leader === me,
            loop: !!party.loop,
            stop: loopStopText(party) ?? "",
            text: party.loop
              ? t`Repetir ligado: a próxima começa sozinha.`
              : party.leader === me
                ? ""
                : t`Aguardando quem lidera começar a próxima.`,
          }
        : {},
    },
  };
}

/** The start of the next run over the one that ended, or before the first one. */
export function projectNext(
  st: RunState | null,
  lobby: RpgLobbyView | null,
  me: string | null,
  now: number,
  hero: RpgHeroState | null,
) {
  if (!lobby?.pending || !lobby.members.some((m) => m.user_id === me))
    return {};
  return st && !st.end ? {} : projectStart(lobby, me, now, hero);
}

/** What the player asked for in the run. Null: it no longer applies. */
export function planRun(
  intent: HuntIntent,
  st: RunState | null,
  lobby: RpgLobbyView | null,
  me: string | null,
): Command | null {
  const party = partyAfter(lobby, st?.run.id ?? "", me);
  const leads = party?.leader === me && !!party;
  switch (intent.action) {
    case "leave":
      return st && !st.end && st.run.members.some((m) => m.user_id === me)
        ? ["rpg.run.leave", {}]
        : null;
    case "again":
      return leads && !party.pending ? ["rpg.lobby.start", {}] : null;
    case "cancel":
      return leads && party.pending
        ? ["rpg.lobby.start", { cancel: true }]
        : null;
    case "loop":
      return leads && intent.params.on === !party.loop
        ? ["rpg.lobby.loop", { on: intent.params.on }]
        : null;
    case "gain":
      return ["rpg.stats", { days: intent.params.days === 7 ? 7 : 1 }];
  }
  return null;
}
