import { t } from "@lingui/core/macro";
import type { SpaceUiState } from "@muchat/space-client";
import {
  type DungeonDef,
  type RpgHeroState,
  type RpgLobbyView,
  RARITY_IDS,
  SIGNATURE_CATEGORIES,
  dungeonById,
  hasSeal,
} from "@muchat/space-core/game/ot/balance";

import {
  askedLegend,
  dropTexts,
  itemLevels,
  levelAsk,
  lobbyNotes,
  partyAsk,
  rolesNote,
  roomTexts,
  sourceTexts,
  sourcesNote,
  xpFalling,
  xpPace,
} from "./dungeonText";
import {
  type SupplyView,
  type XpView,
  KINDS,
  askedGroupXp,
  askedParty,
  bossLoot,
  dungeonCatalog,
  dungeonRow,
  joinView,
  kindParty,
  membersWithoutRegion,
  oddsFor,
  partySizeFor,
  partySizes,
  rarityRows,
  readinessOf,
  shortOfGroup,
  shortOfSeal,
  topRarities,
  xpParty,
  xpRule,
  xpView,
} from "./dungeonUi";
import {
  ammoWarnText,
  askedGroupLabel,
  capabilityHint,
  capabilityName,
  defeatKeepShort,
  dungeonTitle,
  familyName,
  groupAsk,
  groupShortXp,
  joinFillsText,
  joinGroupText,
  joinMissingText,
  kindBlurb,
  rarityName,
  signatureHint,
  signatureName,
  xpGroupNote,
  xpHoldsText,
  xpPerLevel,
  xpPerWin,
  xpTag,
  xpWhy,
} from "./gameText";
import { ammoState, num1, pct } from "./heroModel";
import { type HuntLine, HUNT_CLASSES } from "./huntAccount";
import type { Command, HuntIntent } from "./huntActions";
import { huntGear } from "./huntGear";
import { dungeonName, partyState, prepText, roles } from "./partyUi";

/** Only the game inside the TV. Music, the room and ranking stay in MuChat. */
export interface TvState {
  instance: string;
  me: string | null;
  hero: RpgHeroState;
  mine: RpgLobbyView | null;
  lobbies: RpgLobbyView[];
  board: SpaceUiState["board"];
  supply: SupplyView | null;
  /** The clock of the server. */
  now: number;
  roomTitle: (id: string) => string | null;
}

/** Text, tone and what it says under the pointer. */
type Chip = [text: string, tone: HuntLine[1], hint: string];

const seat = (mine: RpgLobbyView | null, me: string | null) => {
  const i = mine?.members.findIndex((m) => m.user_id === me) ?? -1;
  return mine && i >= 0
    ? { levels: mine.members.map((m) => m.level), me: i }
    : null;
};
const missingOf = (d: DungeonDef, cleared: readonly string[], level: number) =>
  (dungeonRow(d, level, cleared).lock?.missing ?? [])
    .map((x) => dungeonTitle(x))
    .join(", ");
const xpLine = (v: XpView): HuntLine => [
  v.tone === "full" ? xpPerWin(v) : `${xpPerWin(v)}   ·   ${xpTag(v)}`,
  v.tone === "bonus" ? 1 : xpFalling(v) ? 3 : 0,
];

export function destinations(
  state: RpgHeroState,
  mine: RpgLobbyView | null,
  me: string | null,
) {
  const { level, cls } = state.hero;
  const party = seat(mine, me);
  return dungeonCatalog(level, state.cleared ?? [], "todas").flatMap((group) =>
    group.rows.map((row) => {
      const d = row.def;
      const size = partySizeFor(d, mine?.members.length);
      const xp = xpView(d, xpParty(d, level, size, party), state.rates.exp);
      const missing = mine ? membersWithoutRegion(mine.members, d) : [];
      const top = row.recommended || row.challenge;
      return {
        id: d.id,
        name: d.name,
        region: group.region.name,
        art: group.region.index - 1,
        kind: d.kind,
        level: d.level,
        recommended: row.recommended,
        challenge: row.challenge,
        done: row.done,
        xp: xp?.xp ?? 0,
        xp_tag: xp && xp.tone !== "full" ? xpTag(xp) : "",
        xp_tone: xp ? xpLine(xp)[1] : 0,
        pace: xp ? xpPace(xp) : "",
        ask: !hasSeal(d.kind)
          ? t`Pede o grupo cheio`
          : d.kind === "masmorra"
            ? groupAsk(askedParty(d))
            : "",
        // Only where it helps to choose: the odds of all 197 would take the page's time.
        loot: top
          ? topRarities(oddsFor(d, size, cls)).map((r) => [
              rarityName(r.rarity),
              RARITY_IDS.indexOf(r.rarity),
              pct(r.chance),
            ])
          : [],
        min: d.party.min,
        max: d.party.max,
        ideal: askedParty(d),
        lock: row.lock ? missingOf(d, state.cleared ?? [], level) : "",
        missing: missing.map((m) => m.name).join(", "),
      };
    }),
  );
}

/** The headings of the catalogue; `art` is what ties a destination to its region. */
export function regionsOf(state: RpgHeroState) {
  return dungeonCatalog(state.hero.level, state.cleared ?? [], "todas").map(
    (g) => {
      const { from, to, material, name } = g.region;
      const { done, total } = g;
      return {
        art: g.region.index - 1,
        name,
        current: g.current,
        levels: t`níveis ${from}–${to} · ${material}`,
        done: t`${done}/${total} concluídas`,
      };
    },
  );
}

/** One destination in full: what it is, what falls, the XP and the odds for a group of `size`. */
export function projectDungeon(
  id: string,
  asked: number,
  state: RpgHeroState,
  mine: RpgLobbyView | null,
  me: string | null,
): object {
  const d = dungeonById(id);
  if (!d) return {};
  const { level, cls } = state.hero;
  const row = dungeonRow(d, level, state.cleared ?? []);
  const sizes = partySizes(d);
  const size = sizes.includes(asked)
    ? asked
    : partySizeFor(d, mine?.members.length);
  const odds = oddsFor(d, size, cls);
  const v = xpView(d, xpParty(d, level, size, seat(mine, me)), state.rates.exp);
  const tags: HuntLine[] = [
    row.done ? [t`Concluída`, 1] : [t`Ainda não concluída`, 4],
  ];
  if (row.recommended) tags.push([t`Recomendada`, 3]);
  if (row.challenge) tags.push([t`Desafio`, 3]);
  const levels = itemLevels(odds);
  const xp: HuntLine[] = [];
  const more = (text: string | null, tone: HuntLine[1] = 4) => {
    if (text) xp.push([text, tone]);
  };
  if (v) {
    more(xpPace(v), 0);
    more(xpWhy(v, xpRule()));
    more(xpGroupNote(v));
    if (v.party > 1) more(t`Conta de uma vitória com o grupo todo vivo.`);
    more(defeatKeepShort());
    if (shortOfGroup(d, size))
      more(groupShortXp(askedParty(d), shortOfSeal(d, size)), 3);
  }
  const items = num1(odds.perHero.items);
  const lock = missingOf(d, state.cleared ?? [], level);
  return {
    id,
    size,
    sizes,
    title: dungeonTitle(d),
    kind: d.kind,
    region: d.region.name,
    art: d.region.index - 1,
    tags,
    facts: [
      [
        t`Monstros e itens`,
        `${t`Nível ${levels}`} · ${d.region.families.map((f) => familyName(f)).join(", ")}`,
      ],
      [hasSeal(d.kind) ? t`Recomendado` : t`Desafio`, levelAsk(d)],
      [t`Grupo`, partyAsk(d)],
    ],
    rooms: roomTexts(id, size),
    lock: lock ? t`Conclua antes: ${lock}` : "",
    drops: dropTexts(odds),
    xp_line: v ? xpLine(v) : [],
    xp,
    odds: rarityRows(odds).map((r, i) => [
      rarityName(r.rarity),
      i,
      r.chance,
      r.chance > 0 ? pct(r.chance) : "—",
    ]),
    items: t`≈ ${items} itens por corrida para você. Chance de sair pelo menos um de cada raridade.`,
    sources: odds.sources.map((s) => {
      const text = sourceTexts(s, size);
      return [
        text.name,
        text.level,
        text.who,
        RARITY_IDS.flatMap((r, i) =>
          s.rarity[r] > 0 ? [[`${rarityName(r)} ${pct(s.rarity[r])}`, i]] : [],
        ),
      ];
    }),
    note: sourcesNote(),
  };
}

/** The start that was asked for and did not leave yet; the TV and the run draw the same one. */
export function projectStart(
  l: RpgLobbyView | null,
  me: string | null,
  now: number,
  hero: RpgHeroState | null,
) {
  if (!l?.pending) return {};
  const prep = l.prep ?? [];
  return {
    place: dungeonName(l.dungeon),
    waiting: prep.map((p) => [
      l.members.find((m) => m.user_id === p.user_id)?.name ?? "?",
      prepText(p.what),
    ]),
    mine: prep.some((p) => p.user_id === me),
    left_ms:
      prep.length === 0 && typeof l.start_at === "number"
        ? Math.max(0, Math.round(l.start_at - now))
        : -1,
    warn: hero ? (ammoWarnText(ammoState(hero.hero)) ?? "") : "",
    leader: l.leader === me,
  };
}

/** What the group needs to know before it leaves. */
function projectGroup(s: TvState, l: RpgLobbyView) {
  const d = dungeonById(l.dungeon);
  const { level } = s.hero.hero;
  const rate = s.hero.rates.exp;
  const party = seat(l, s.me);
  const n = l.members.length;
  const xp: HuntLine[] = [];
  if (d) {
    const v = xpView(d, xpParty(d, level, n, party), rate);
    if (v) {
      xp.push(xpLine(v));
      const pace = xpPace(v);
      if (pace) xp.push([pace, 4]);
    }
    const full = askedGroupXp(d, xpParty(d, level, n, party), rate);
    if (full) {
      const [text, tone] = xpLine(full);
      xp.push([`${askedGroupLabel(d.kind, full.party)} ${text}`, tone]);
      if (full.holdsTo !== null) xp.push([xpHoldsText(full.holdsTo), 4]);
    }
  }
  const has = roles(l.members.map((m) => m.cls));
  const ready =
    d && d.kind !== "cacada" ? readinessOf(l.members, d) : undefined;
  const role = (ok: boolean, name: string): Chip => [
    `${ok ? "✓" : "✗"} ${name}`,
    ok ? 1 : 2,
    "",
  ];
  const mark = { tem: ["✓", 1], kit: ["•", 3], falta: ["✗", 2] } as const;
  const notes = lobbyNotes(l, d, ready?.risk, s.supply);
  return {
    state: partyState(l),
    xp,
    roles:
      d && d.kind !== "cacada"
        ? [
            role(has.tanque, t`Tanque`),
            role(has.suporte, t`Suporte`),
            role(has.dps, t`Dano`),
          ]
        : [],
    roles_note:
      d && d.kind !== "cacada" && !(has.tanque && has.suporte && has.dps)
        ? rolesNote()
        : "",
    signatures: ready
      ? SIGNATURE_CATEGORIES.map(
          (c): Chip => [
            `${ready.signatures[c] ? "●" : "○"} ${signatureName(c)}`,
            ready.signatures[c] ? 1 : 4,
            signatureHint(c),
          ],
        )
      : [],
    asked: (ready?.asked ?? []).map(
      (a): Chip => [
        `${mark[a.state][0]} ${capabilityName(a.cap)}`,
        mark[a.state][1],
        capabilityHint(a.cap),
      ],
    ),
    legend: ready?.asked.length ? askedLegend() : "",
    notes: notes.map((x): HuntLine => [x.text, x.warn ? 3 : 4]),
    alerts: notes.filter((x) => x.warn).length,
    first: notes.find((x) => x.warn)?.text ?? "",
  };
}

/** What joining an open group does for the hero and for the group (D132). */
function projectJoin(s: TvState, l: RpgLobbyView): HuntLine[] {
  const d = dungeonById(l.dungeon);
  if (!d || l.members.length >= l.max) return [];
  const { hero, rates } = s.hero;
  const v = joinView(d, l.members, hero, rates.exp);
  const out: HuntLine[] = [];
  if (v.xp) {
    const [text, tone] = xpLine(v.xp);
    const pace = xpPerLevel(v.xp);
    out.push([
      `${t`Entrando, para você:`} ${text}${pace ? `   ·   ${pace}` : ""}`,
      tone,
    ]);
  }
  const group = joinGroupText(d.kind, v);
  if (group) out.push([group, v.group === "reaches" ? 1 : 3]);
  if (v.fills) out.push([joinFillsText(v.fills), 1]);
  const lacks = joinMissingText(v.missing);
  if (lacks) out.push([lacks, 3]);
  return out;
}

export function projectTv(
  s: TvState,
  rows: ReturnType<typeof destinations>,
  regions: ReturnType<typeof regionsOf> = [],
) {
  const l = s.mine;
  const choice = (id: string) => dungeonById(id)?.id ?? id;
  const members = (lobby: RpgLobbyView) =>
    lobby.members.map((m) => ({
      name: m.name,
      cls: HUNT_CLASSES.indexOf(m.cls),
      level: m.level,
      leader: m.user_id === lobby.leader,
      look:
        m.user_id === s.me
          ? huntGear(s.hero.hero.equipment)
          : m.look,
    }));
  return {
    look: huntGear(s.hero.hero.equipment),
    choices: rows,
    regions,
    kinds: Object.fromEntries(
      KINDS.map((k) => [k, kindBlurb(k, kindParty(k), bossLoot(k))]),
    ),
    party: l
      ? {
          id: l.id,
          dungeon: choice(l.dungeon),
          leader: l.leader === s.me,
          loop: l.loop,
          running: l.state === "running",
          // The fight of this group, to go back to it.
          run: (l.state === "running" && l.run_id) || "",
          pending: !!l.pending,
          start: projectStart(l, s.me, s.now, s.hero),
          members: members(l),
          max: l.max,
          detail: projectGroup(s, l),
        }
      : {},
    groups: s.lobbies
      .filter((g) => g.tv === s.instance && g.id !== l?.id)
      .map((g) => ({
        id: g.id,
        dungeon: choice(g.dungeon),
        max: g.max,
        state: partyState(g),
        members: members(g),
        join: projectJoin(s, g),
      })),
    runs: (s.board?.runs ?? []).map((r) => ({
      id: r.id,
      name: dungeonName(r.dungeon),
      room: s.roomTitle(r.room) ?? t`outra sala`,
      members: r.members.map((m) => m.name).join(", "),
    })),
  };
}

export type TvData = ReturnType<typeof projectTv>;

/** Validate against the live room, not the menu that was painted before the click. */
export function planTv(
  intent: HuntIntent,
  source: string,
  data: TvData,
): Command[] | null {
  if (!source || intent.instance !== source || intent.route !== "tv")
    return null;
  const p = intent.params;
  const l = data.party;
  const current = "id" in l && !!l.id;
  const row = data.choices.find((d) => d.id === p.dungeon);
  if (intent.action === "watch") {
    const mine = "run" in l && !!l.run && l.run === p.id;
    return mine || data.runs.some((r) => r.id === p.id)
      ? [["rpg.run.watch", { id: p.id }]]
      : null;
  }
  if (!current) {
    if (intent.action === "create" && row && !row.lock)
      return [["rpg.lobby.create", { tv: source, dungeon: row.id }]];
    if (intent.action === "join") {
      const g = data.groups.find((x) => x.id === p.id);
      if (
        g &&
        g.members.length < g.max &&
        data.choices.some((d) => d.id === g.dungeon && !d.lock)
      )
        return [["rpg.lobby.join", { tv: source, id: g.id }]];
    }
    return null;
  }
  if (p.lobby !== l.id) return null;
  if (intent.action === "leave") return [["rpg.lobby.leave", {}]];
  if (!l.leader) return null;
  switch (intent.action) {
    case "disband":
      return l.members.length > 1
        ? [["rpg.lobby.leave", { disband: true }]]
        : null;
    case "loop":
      return p.on === !l.loop ? [["rpg.lobby.loop", { on: p.on }]] : null;
    case "cancel":
      return l.pending ? [["rpg.lobby.start", { cancel: true }]] : null;
    case "change":
      if (
        row &&
        !row.lock &&
        !row.missing &&
        !l.running &&
        !l.pending &&
        row.id !== l.dungeon &&
        l.members.length <= row.max
      )
        return [["rpg.lobby.dungeon", { dungeon: row.id }]];
      break;
    case "start":
      if (
        row &&
        row.id === l.dungeon &&
        !l.pending &&
        !l.running &&
        !row.missing &&
        !row.lock &&
        l.members.length >= row.min &&
        l.members.length <= row.max
      )
        return [["rpg.lobby.start", {}]];
  }
  return null;
}
