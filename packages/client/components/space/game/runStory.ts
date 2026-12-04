import type { RunMeter } from "@muchat/space-core/game/ot/balance";

/**
 * O resumo que conta a corrida (Fase 7 do rework): do medidor, quem fez o quê. Só o que o medidor
 * prova: sem a linha do tempo na tela, o resumo não diz "o momento em que quase caiu".
 */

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
  /** A Postura do chefe: quantas vezes quebrou e quem mais encheu a barra. */
  posture: { breaks: number; lead: StoryLead | null } | null;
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
    posture: m.breaks > 0 || impact ? { breaks: m.breaks, lead: impact } : null,
  };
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
