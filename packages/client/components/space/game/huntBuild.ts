import { t } from "@lingui/core/macro";
import {
  type Condition,
  type ForkPick,
  type HeroSkillsV2,
  type HeroV5,
  type SpendTargetV2,
  type TreeErrorV2,
  balance as B,
  BUILD_BATCH_MAX,
  KITS_V2,
  MAX_SLOTS,
  nodeGate,
} from "@muchat/space-core/game/ot/balance";

import { activeAiPreset, aiPresets, isBurst } from "./aiPresets";
import {
  type ConditionKind,
  aiPresetText,
  CONDITION_KINDS,
  conditionText,
  defaultCondition,
  derivedName,
} from "./gameText";
import {
  type BuildSkillRow,
  type ClassResource,
  type NewBuildHero,
  buildBudget,
  buildCost,
  buildRows,
  buildSlots,
  buildTracks,
  classResource,
  derivedDiff,
  derivedOf,
  derivedText,
  gold,
  newBuildHero,
  num,
  resourceName,
  stageBuildSpend,
  tierJob,
  wornRules,
} from "./heroModel";
import type { HuntLine } from "./huntAccount";
import type { Command } from "./huntActions";
import { skillLines } from "./skillText";

/** A number before and after what is marked; `dir` +1 better, −1 worse, 0 the same. */
export type HuntDelta = [
  label: string,
  before: string,
  after: string,
  dir: -1 | 0 | 1,
];

/** The most conditions a rule of the player takes (the server's `conditionSchema` list). */
export const RULE_MAX = 3;

const isCount = (v: unknown, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= max;
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** One purchase as the game asks for it, or null when it is not one of this class. */
export function readTarget(h: HeroV5, raw: unknown): SpendTargetV2 | null {
  const kit = KITS_V2[h.cls];
  if (!kit || !isObject(raw)) return null;
  const { kind } = raw;
  if (kind === "rank" || kind === "bifurcacao") {
    const skill = kit.skills.find((s) => s.id === raw.skill)?.id;
    if (!skill) return null;
    if (kind === "rank") return { kind, skill };
    const { fork, pick } = raw;
    return (fork === 0 || fork === 1) && (pick === "a" || pick === "b")
      ? { kind, skill, fork, pick }
      : null;
  }
  const track = kit.tracks.find((x) => x.id === raw.track)?.id;
  if (!track) return null;
  if (kind === "especial" || kind === "final") return { kind, track };
  const { index } = raw;
  return (kind === "fundamental" || kind === "notavel") &&
    typeof index === "number" &&
    Number.isInteger(index) &&
    index >= 0 &&
    index < 4
    ? { kind, track, index }
    : null;
}

/**
 * The points the player marked in the game's window and has not confirmed. They live here, in the
 * page, and every one goes through the rule the server applies (`spendV2`): the game only draws.
 */
export class BuildDraft {
  private marks: SpendTargetV2[] = [];
  /** The last settled state, for the same skills and the same marks. */
  private seen: { key: string; skills: HeroSkillsV2 } | null = null;

  get size(): number {
    return this.marks.length;
  }

  get cost(): number {
    return this.marks.reduce((n, x) => n + buildCost(x), 0);
  }

  /** The build with the marks on it; a mark that no longer fits what the server says goes out. */
  skills(h: NewBuildHero): HeroSkillsV2 {
    const key = JSON.stringify([h.cls, h.job, h.skills, this.marks]);
    if (this.seen?.key === key) return this.seen.skills;
    let skills = h.skills;
    this.marks = this.marks.filter((target) => {
      const r = stageBuildSpend(h, skills, target);
      if (r.ok) skills = r.skills;
      return r.ok;
    });
    this.seen = {
      key: JSON.stringify([h.cls, h.job, h.skills, this.marks]),
      skills,
    };
    return skills;
  }

  add(h: NewBuildHero, target: SpendTargetV2): boolean {
    const r = stageBuildSpend(h, this.skills(h), target);
    if (!r.ok) return false;
    this.marks = [...this.marks, target];
    return true;
  }

  undo(): void {
    this.marks = this.marks.slice(0, -1);
  }

  clear(): void {
    this.marks = [];
  }

  /** The first `parts` of `commands` went through: only the rest is still a draft. */
  sent(parts: number): void {
    this.marks = this.marks.slice(parts * BUILD_BATCH_MAX);
  }

  /** What the "Confirm" sends: each part is all or nothing. */
  commands(): Command[] {
    const out: Command[] = [];
    for (let i = 0; i < this.marks.length; i += BUILD_BATCH_MAX)
      out.push([
        "rpg.build.spend",
        { targets: this.marks.slice(i, i + BUILD_BATCH_MAX) },
      ]);
    return out;
  }
}

// ------------------------------------------------------------ the rule of use (AI)

/** The kinds a player's rule may have for this skill, as the server accepts them. */
function kindsFor(
  fallback: Condition[],
  resource?: ClassResource,
): ConditionKind[] {
  return [
    ...CONDITION_KINDS,
    ...(resource ? (["recurso"] as const) : []),
    ...(fallback.some((c) => c.kind === "divida") ? (["divida"] as const) : []),
  ];
}

/** The condition with its first numbers: the ones the skill already uses, or the usual ones. */
function firstOf(
  kind: ConditionKind,
  fallback: Condition[],
  resource?: ClassResource,
): Condition {
  if (kind === "divida" || kind === "recurso") {
    const own = fallback.find((c) => c.kind === kind);
    if (own) return { ...own };
  }
  return kind === "recurso" && resource
    ? { kind, min: Math.max(1, Math.ceil(resource.max / 2)) }
    : defaultCondition(kind);
}

const maxOf = (kind: ConditionKind, resource?: ClassResource) =>
  kind === "inimigos"
    ? 20
    : kind === "invocados"
      ? 10
      : kind === "recurso"
        ? (resource?.max ?? 100)
        : 4;

/** Numbers no text has, to find where the game writes the ones the player picks. */
const PCT_MARK = 0.77;
const MIN_MARK = 7777;

/** "Aliado abaixo de {pct}%": the sentence of a kind, with the place of its numbers. */
function template(c: Condition, res?: string): string {
  return conditionText(
    {
      ...c,
      ...("pct" in c ? { pct: PCT_MARK } : {}),
      ...("min" in c ? { min: MIN_MARK } : {}),
    } as Condition,
    res,
  )
    .replace("77%", "{pct}%")
    .replace("7777", "{min}");
}

/** A rule written in the game: up to three conditions, each one of a kind this skill takes. */
export function readRule(
  h: HeroV5,
  skill: unknown,
  raw: unknown,
): { skill: string; conditions: Condition[] | null } | null {
  const own = newBuildHero(h);
  const row = own && buildRows(own).find((r) => r.content.id === skill);
  if (!row) return null;
  const { id } = row.content;
  if (raw === null) return { skill: id, conditions: null };
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > RULE_MAX)
    return null;
  const resource = classResource(h.cls);
  const kinds = kindsFor(row.ai, resource);
  const conditions: Condition[] = [];
  for (const c of raw) {
    if (!isObject(c)) return null;
    const kind = kinds.find((k) => k === c.kind);
    if (!kind) return null;
    const first = firstOf(kind, row.ai, resource) as Record<string, unknown>;
    if ("pct" in first) {
      if (typeof c.pct !== "number" || c.pct < 0.1 || c.pct > 0.9) return null;
      first.pct = Math.round(c.pct * 100) / 100;
    }
    // "While there are summons" says how many only when the player asked for more than one.
    if (kind === "invocados" && c.min === undefined) delete first.min;
    else if ("min" in first) {
      if (!isCount(c.min, maxOf(kind, resource))) return null;
      first.min = c.min;
    }
    // What some conditions carry besides the numbers on screen goes back as it came.
    if (kind === "precisaCura" && c.anyone === true) first.anyone = true;
    if (kind === "chefeVulneravel" && c.strict === true) first.strict = true;
    conditions.push(first as unknown as Condition);
  }
  return { skill: id, conditions };
}

// ------------------------------------------------------------ what the game draws

const seconds = (x: number) => `${x.toFixed(1).replace(".", ",")} s`;
const pts = (n: number) => (n === 1 ? t`1 ponto` : t`${n} pontos`);

/** Why a purchase does not go now, in the words of the game ("" when it goes). */
function whyText(
  error: TreeErrorV2 | null,
  target: SpendTargetV2,
  spent: number,
): string {
  if (!error) return "";
  switch (error) {
    case "porta-fechada": {
      if (target.kind === "bifurcacao") {
        const need = B.cfg.build.forkRanks[target.fork];
        return t`Abre no rank ${need}`;
      }
      const missing =
        nodeGate(
          target as Extract<
            SpendTargetV2,
            { kind: "notavel" | "especial" | "final" }
          >,
        ) - spent;
      return t`Invista mais ${missing} na trilha`;
    }
    case "job-insuficiente":
      return t`Pede job ${B.cfg.build.finalJob}`;
    case "final-escolhida":
      return t`Só uma especialização final`;
    case "sem-pontos":
      return t`Pontos insuficientes`;
    case "bifurcacao-escolhida":
      return t`Escolha já feita`;
    default:
      return t`Máximo atingido`;
  }
}

function numbersOf(row: BuildSkillRow, old: BuildSkillRow): HuntDelta[] {
  const n = row.numbers;
  const o = old.numbers;
  const out: HuntDelta[] = [];
  const main = n.main.kind;
  if (main !== "apoio")
    out.push([
      main === "dano"
        ? t`Dano esperado`
        : main === "cura"
          ? t`Cura esperada`
          : t`Escudo`,
      num(o.main.value),
      num(n.main.value),
      Math.sign(Math.round(n.main.value) - Math.round(o.main.value)) as
        | -1
        | 0
        | 1,
    ]);
  const less = (a: number, b: number, eps: number) =>
    b < a - eps ? 1 : b > a + eps ? -1 : 0;
  out.push([t`Mana`, num(o.mana), num(n.mana), less(o.mana, n.mana, 0.5)]);
  out.push([
    t`Recarga`,
    seconds(o.cooldownS),
    seconds(n.cooldownS),
    less(o.cooldownS, n.cooldownS, 0.01),
  ]);
  return out;
}

const PICKS: readonly ForkPick[] = ["a", "b"];
/** The option of a fork, 0 or 1 (−1: none yet). */
const pickIndex = (p: ForkPick | null) => (p ? PICKS.indexOf(p) : -1);

/**
 * The build of the class in use as the game's window draws it: what is marked is already on it, with
 * the number of before beside. `null` for a hero the server has not brought to the new build yet.
 */
export function projectBuild(hero: HeroV5, draft: BuildDraft) {
  const h = newBuildHero(hero);
  const kit = KITS_V2[hero.cls];
  if (!h || !kit) return null;
  const skills = draft.skills(h);
  const before = buildRows(h);
  const rows = draft.size > 0 ? buildRows(h, skills) : before;
  const budget = buildBudget(h, skills);
  const resource = classResource(h.cls);
  const res = resourceName(h.cls);
  const worn = wornRules(h);
  const now = derivedOf(h);
  const after = draft.size > 0 ? derivedOf({ ...h, skills }) : now;
  const refusal = (target: SpendTargetV2, spent = 0) => {
    const r = stageBuildSpend(h, skills, target);
    return whyText(r.ok ? null : r.error, target, spent);
  };
  const said = (rule: Condition[]) =>
    rule.map((c) => conditionText(c, res)).join(t` ou `);

  const tracks = buildTracks(h, skills);
  const tracksBefore = buildTracks(h);
  const bought = (x: (typeof tracks)[number]) => [
    ...[0, 1, 2, 3].map((i) => x.build.f[i] ?? 0),
    ...[0, 1, 2, 3].map((i) => (x.build.n[i] ? 1 : 0)),
    x.build.s ? 1 : 0,
    x.build.final ? 1 : 0,
  ];
  const targets = (track: string): SpendTargetV2[] => [
    ...[0, 1, 2, 3].map(
      (index) => ({ kind: "fundamental", track, index }) as const,
    ),
    ...[0, 1, 2, 3].map(
      (index) => ({ kind: "notavel", track, index }) as const,
    ),
    { kind: "especial", track },
    { kind: "final", track },
  ];

  const saves = buildSlots(h);
  return {
    total: budget.total,
    free: Math.max(0, budget.free),
    marks: draft.size,
    cost: draft.cost,
    tier: h.skills.tier,
    slots: h.skills.slots,
    slot_max: MAX_SLOTS,
    skills: rows.map((r, i) => {
      const old = before[i]!;
      const s = r.content;
      const custom = h.skills.ai[s.id];
      const presets = aiPresets(r.numbers.def, resource?.max);
      const active = activeAiPreset(presets, custom);
      const kinds = kindsFor(r.ai, resource);
      const special = r.ai.filter((c) => !kinds.includes(c.kind));
      const own = (custom ?? r.ai).filter((c) => kinds.includes(c.kind));
      return {
        id: s.id,
        name: s.name,
        learned: r.learned,
        opens: t`Abre no job ${tierJob(s.tier)}: evolua no Mestre`,
        rank: r.learned ? r.rank : 0,
        was: old.learned ? old.rank : 0,
        why: r.learned ? refusal({ kind: "rank", skill: s.id }) : "",
        lines: skillLines(r.numbers.def, after, res),
        numbers: numbersOf(r, old),
        group: !!s.signature,
        support: r.numbers.main.kind === "apoio",
        picks: r.picks.map(pickIndex),
        picks_was: old.picks.map(pickIndex),
        forks: s.forks.flatMap((f, fork) =>
          PICKS.map((pick) => [
            f[pick].name,
            f[pick].text,
            r.learned
              ? refusal({
                  kind: "bifurcacao",
                  skill: s.id,
                  fork: fork as 0 | 1,
                  pick,
                })
              : t`Abre no job ${tierJob(s.tier)}`,
          ]),
        ),
        // The third way of a worn piece takes the place of the fork while the skill is in a slot.
        via: [0, 1].map((fork) => {
          const v = worn.find(
            (x) => x.fork?.skill === s.id && x.fork.index === fork,
          );
          return v ? [v.name, v.fork!.text, v.item, !v.needs] : [];
        }),
        rule: said(custom ?? r.ai),
        custom: !!custom,
        presets: presets.map((p) => {
          const text = aiPresetText(p.id, resource?.name);
          return [text.name, text.hint];
        }),
        preset_rules: presets.map((p) => p.conditions ?? []),
        preset: active ? presets.findIndex((p) => p.id === active) : -1,
        base: said(r.ai),
        special: said(special),
        conditions: own.length > 0 ? own : [{ kind: "sempre" }],
        kinds: kinds.map((k) => {
          const first = firstOf(k, r.ai, resource);
          return [template(first, res), first, maxOf(k, resource)];
        }),
        burst: isBurst(h.cls, r.numbers.def),
      };
    }),
    hold: !h.skills.burstFree,
    guard: Math.round(B.cfg.threat.burstGuard * 100),
    nodes: tracks.flatMap(bought),
    nodes_was: tracksBefore.flatMap(bought),
    node_why: tracks.flatMap((x) =>
      targets(x.def.id).map((target) => refusal(target, x.points)),
    ),
    node_text: tracks.flatMap((x) =>
      [
        ...x.def.fundamentals,
        ...x.def.notables,
        x.def.special,
        x.def.final,
      ].map((n) => [n.name, n.text]),
    ),
    track_points: tracks.map((x) => x.points),
    track_text: tracks.map((x) => x.def.text),
    stats: derivedDiff(now, after)
      .filter((r) => r.dir !== 0)
      .map(
        (r): HuntDelta => [
          derivedName(r.key),
          derivedText(r.key, r.a),
          derivedText(r.key, r.b),
          r.dir,
        ],
      ),
    // 0: it can be chosen; 1: in use; 2: the one the Mestre still opens.
    saves: saves.map((s) => [
      s.locked
        ? t`Fechada`
        : s.active
          ? t`Em uso`
          : s.empty
            ? t`Vazia`
            : pts(s.spent),
      s.locked ? 2 : s.active ? 1 : 0,
      s.locked
        ? t`O Mestre abre a terceira vaga por ${gold(B.cfg.build.extraSlotGold)} de ouro.`
        : s.active
          ? t`A build em uso. As outras guardam pontos, slots, regras de uso e equipamento.`
          : s.gear
            ? [
                s.gear.changed === 0
                  ? t`Guarda ${s.gear.pieces} peças, e nenhuma troca ao entrar.`
                  : t`Guarda ${s.gear.pieces} peças. Trocam ao entrar: ${s.gear.changed}.`,
                ...(s.gear.missing > 0
                  ? [
                      t`Não estão mais com você: ${s.gear.missing} (nesses espaços fica o que você veste).`,
                    ]
                  : []),
              ].join(" ")
            : t`Começa em branco, com todos os pontos livres e o equipamento que você estiver vestindo.`,
    ]),
    trait: [
      ...(kit.resource
        ? [[`${kit.resource.name}. ${kit.resource.text}`, 3]]
        : []),
      ...kit.passives.map((p) => [`${p.name}: ${p.text}`, 0]),
      ...worn.map((r) => {
        const kind =
          r.kind === "elo"
            ? t`Elo`
            : r.kind === "via"
              ? t`Terceira via`
              : t`Aspecto`;
        const needs = (r.needs ?? []).join(", ");
        const idle = r.needs
          ? ` ${t`Parado: ${needs} não está num slot.`}`
          : "";
        return [
          `${kind} · ${r.name}: ${r.text} (${r.item})${idle}`,
          needs ? 4 : 1,
        ];
      }),
    ] as HuntLine[],
  };
}

export type HuntBuild = NonNullable<ReturnType<typeof projectBuild>>;
