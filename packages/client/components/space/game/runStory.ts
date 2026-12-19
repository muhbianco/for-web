import type {
  MeterLow,
  MeterWindow,
  RunMeter,
} from "@muchat/space-core/game/ot/balance";

/**
 * O resumo que conta a corrida (Fase 7 do rework): do medidor, quem fez o quê, o pior momento do
 * grupo (D113) e a melhor janela da Postura quebrada (D114). Só o que o medidor prova.
 */

/**
 * Como o resumo conta o pior momento:
 * - "fio" (por um fio): naquele segundo havia alguém caído, ou o herói de pé com menos vida estava
 *   com `LOW_TIGHT_HERO` ou menos, ou o grupo somava `LOW_TIGHT_GROUP` ou menos;
 * - "folga": a vida do grupo nunca ficou abaixo de `LOW_CALM`;
 * - "meio": o resto.
 * Os limites saíram de corridas de referência: quem vence no nível desce a 68–83% da vida do grupo,
 * com o herói mais baixo entre 33% e 55%; dez níveis abaixo, o grupo desce a 31–59% e alguém a 3–23%.
 */
export type LowKind = "fio" | "meio" | "folga";
export const LOW_TIGHT_HERO = 0.15;
export const LOW_TIGHT_GROUP = 0.35;
export const LOW_CALM = 0.9;

export interface StoryLow extends Omit<MeterLow, "from"> {
  kind: LowKind;
}

/**
 * A janela de Vulnerável só entra no resumo quando tirou pelo menos isto da vida do chefe: abaixo
 * disso o número arredondado ("1%") diria mais do que aconteceu.
 */
export const WINDOW_MIN_CUT = 0.005;

/** Quem liderou uma conta do medidor. */
export interface StoryLead {
  /** O índice do herói na corrida. */
  hero: number;
  total: number;
  /** A fatia dele no total do grupo (1 quando corre sozinho). */
  share: number;
  /** A origem que mais pesou (id de skill, "auto", "pocao"…) e a fatia dela no total DELE. */
  by: string | null;
  byShare: number;
}

export interface RunStory {
  /** Os segundos de corrida que o medidor somou. */
  seconds: number;
  /** O dano do grupo por segundo. */
  dps: number;
  damage: StoryLead | null;
  /** Quem mais recebeu dano. Só em grupo: sozinho é sempre o próprio herói. */
  taken: StoryLead | null;
  heal: StoryLead | null;
  /**
   * A Postura do chefe: quantas vezes quebrou, quem mais encheu a barra e a janela de Vulnerável em
   * que mais saiu vida dele (D114; só de quem contou a corrida inteira).
   */
  posture: {
    breaks: number;
    lead: StoryLead | null;
    window: MeterWindow | null;
  } | null;
  /**
   * O pior momento do grupo. Só de quem contou a corrida inteira, e nunca o segundo em que todos
   * caíram: esse é a derrota, que o resumo conta de outro jeito.
   */
  low: StoryLow | null;
}

function lowOf(m: RunMeter): StoryLow | null {
  const l = m.low;
  if (!l || l.from > 1 || l.up <= 0 || l.weak < 0) return null;
  const heroes = m.dmg.length;
  const kind: LowKind =
    l.up < heroes ||
    l.weakHp <= LOW_TIGHT_HERO ||
    (heroes > 1 && l.hp <= LOW_TIGHT_GROUP)
      ? "fio"
      : l.hp >= LOW_CALM
        ? "folga"
        : "meio";
  return {
    s: l.s,
    st: l.st,
    hp: l.hp,
    up: l.up,
    weak: l.weak,
    weakHp: l.weakHp,
    kind,
  };
}

function windowOf(m: RunMeter): MeterWindow | null {
  const w = m.win;
  if (!w || w.from > 1 || !w.best || w.best.cut < WINDOW_MIN_CUT) return null;
  return { s: w.best.s, st: w.best.st, cut: w.best.cut };
}

/** O herói com o maior valor (no empate, o primeiro) e a origem que mais pesou no total dele. */
function lead(
  values: number[],
  by?: Record<string, number>[],
): StoryLead | null {
  let hero = -1;
  let sum = 0;
  values.forEach((v, i) => {
    sum += v;
    if (v > 0 && (hero < 0 || v > values[hero]!)) hero = i;
  });
  if (hero < 0) return null;
  let top: string | null = null;
  let topValue = 0;
  let own = 0;
  for (const [k, v] of Object.entries(by?.[hero] ?? {})) {
    own += v;
    if (v > topValue) {
      top = k;
      topValue = v;
    }
  }
  return {
    hero,
    total: values[hero]!,
    share: values[hero]! / sum,
    by: top,
    byShare: own > 0 ? topValue / own : 0,
  };
}

export function runStory(m: RunMeter): RunStory {
  const dmg = m.dmg.reduce((a, b) => a + b, 0);
  const impact = lead(m.impact);
  return {
    seconds: m.s,
    dps: dmg / Math.max(1, m.s),
    damage: lead(m.dmg, m.dmgBy),
    taken: m.dmg.length > 1 ? lead(m.taken) : null,
    heal: lead(m.heal, m.healBy),
    posture:
      m.breaks > 0 || impact
        ? { breaks: m.breaks, lead: impact, window: windowOf(m) }
        : null,
    low: lowOf(m),
  };
}

/** Um estoque de poções que acabou durante a corrida (D137). */
export interface StoryDry {
  /** O índice do herói na corrida. */
  hero: number;
  mana: boolean;
  /** O segundo do último gole (0: o medidor não viu, e o resumo não diz quando). */
  s: number;
}

/** Quantos estoques acabados o resumo conta, no máximo. */
export const DRY_MAX = 3;

/**
 * Os estoques de poção que acabaram (D137): quem largou com poções de um tipo e bebeu todas. Vem do
 * que o servidor conta no fim (`used`) contra o que havia no cinto no começo (`start`), então vale
 * também para quem não assistiu à corrida. O segundo é o do último gole, do medidor. Primeiro o que
 * acabou mais cedo; sem o segundo, por último.
 *
 * Nas corridas de referência é o que derruba o trio de um só curandeiro nas Masmorras 160 a 190: com
 * 100 poções ele perde 30 de 400 corridas lá, e com 150, nenhuma. Não é sempre a causa: numa luta já
 * perdida, que se arrasta, o estoque também acaba. Por isso a frase conta o fato e não culpa ninguém.
 */
export function potionsDry(
  start: readonly { hp: number; mp: number }[],
  used: readonly ({ hp: number; mp: number } | undefined)[],
  m: Pick<RunMeter, "pot">,
): StoryDry[] {
  const out: StoryDry[] = [];
  start.forEach((had, hero) => {
    const spent = used[hero];
    if (!spent) return;
    for (const kind of ["mp", "hp"] as const) {
      if (!(had[kind] > 0) || spent[kind] < had[kind]) continue;
      const s = m.pot?.[hero]?.[kind] ?? 0;
      out.push({ hero, mana: kind === "mp", s: s > 0 ? s : 0 });
    }
  });
  const order = (d: StoryDry) => (d.s > 0 ? d.s : Number.POSITIVE_INFINITY);
  return out
    .sort((a, b) => {
      const x = order(a);
      const y = order(b);
      return x < y ? -1 : x > y ? 1 : 0;
    })
    .slice(0, DRY_MAX);
}

/** "1 min 23 s" / "45 s". */
export function clockText(s: number): string {
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return m > 0 ? `${m} min ${r} s` : `${r} s`;
}

/** "46%" (a fatia de um total; nunca "0%" para quem fez alguma coisa). */
export function shareText(share: number): string {
  const pct = Math.round(share * 100);
  return `${share > 0 ? Math.max(1, pct) : 0}%`;
}
