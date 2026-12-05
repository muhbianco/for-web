import { FOE_BASE } from "../combat/types.ts";
import type { RunFrame } from "./simulate.ts";

/**
 * O medidor da corrida (26/11/2026, o "Details" do jogo): o dano que cada herói causou, o que
 * recebeu e o que curou, somados dos eventos dos quadros (golpes, skills, DoTs, curas e poções).
 * Puro: o servidor manda o total até agora para quem chega no meio, e o app soma os quadros que
 * chegam depois. O divisor do DPS e do HPS é o segundo da corrida (desde a D40 não há descanso
 * entre as salas).
 */
/**
 * O pior momento do grupo na corrida (Fase 7 do rework, D113): o segundo em que a vida somada dos
 * heróis ficou mais baixa. É o que o resumo do fim conta ("por um fio aos 2 min 48 s, no chefe").
 */
export interface MeterLow {
  /** O primeiro segundo que entrou na conta (1: a corrida inteira; mais que isso, só um pedaço). */
  from: number;
  /** O segundo da corrida e a sala do pior momento. */
  s: number;
  st: number;
  /** A vida do grupo naquele segundo sobre a máxima, de 0 a 1 (quem caiu conta zero). */
  hp: number;
  /** Quantos heróis estavam de pé. */
  up: number;
  /** O herói de pé com menos vida (−1: ninguém) e a vida dele sobre a máxima. */
  weak: number;
  weakHp: number;
}

export interface RunMeter {
  /** O último segundo da corrida somado. */
  s: number;
  dmg: number[];
  taken: number[];
  heal: number[];
  /** O dano de cada herói por origem: o id da skill, ou "auto" (ataque básico). */
  dmgBy: Record<string, number>[];
  /** A cura de cada herói por origem: o id da skill, ou "pocao". */
  healBy: Record<string, number>[];
  /** Fase 4 (D99): o que cada herói pôs na Postura dos chefes, em pontos da barra. */
  impact: number[];
  /** Quantas vezes a Postura quebrou na corrida. */
  breaks: number;
  /** A vida máxima de cada herói (D113): sem ela o medidor não acha o pior momento. */
  hpMax?: number[];
  /** O pior momento até agora (D113); nasce no primeiro segundo somado com `hpMax`. */
  low?: MeterLow;
}

const validMax = (max: unknown, heroes: number): max is number[] =>
  Array.isArray(max) &&
  max.length === heroes &&
  max.every((x) => typeof x === "number" && x > 0 && Number.isFinite(x));

const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

export function emptyMeter(heroes: number, hpMax?: number[]): RunMeter {
  return {
    ...(validMax(hpMax, heroes) ? { hpMax: [...hpMax] } : {}),
    s: 0,
    dmg: Array.from({ length: heroes }, () => 0),
    taken: Array.from({ length: heroes }, () => 0),
    heal: Array.from({ length: heroes }, () => 0),
    dmgBy: Array.from({ length: heroes }, () => ({})),
    healBy: Array.from({ length: heroes }, () => ({})),
    impact: Array.from({ length: heroes }, () => 0),
    breaks: 0,
  };
}

const bump = (m: Record<string, number> | undefined, k: string, v: number) => {
  if (m) m[k] = (m[k] ?? 0) + v;
};

/**
 * O pior momento: a vida no fim do segundo, somada (a de cada herói conta até a máxima dele; quem
 * caiu conta zero). No empate fica o primeiro. Quem começou a contar no meio guarda em `from` o
 * segundo em que começou, e o resumo só fala do pior momento de quem viu a corrida inteira.
 */
function trackLow(m: RunMeter, f: RunFrame): void {
  const max = m.hpMax;
  if (!max || max.length !== m.dmg.length) return;
  let total = 0;
  let sum = 0;
  let up = 0;
  let weak = -1;
  let weakHp = 0;
  for (let i = 0; i < max.length; i++) {
    const cap = max[i]!;
    const hp = Math.min(Math.max(f.h[i] ?? 0, 0), cap);
    total += cap;
    sum += hp;
    if (hp <= 0) continue;
    up++;
    if (weak < 0 || hp / cap < weakHp) {
      weak = i;
      weakHp = hp / cap;
    }
  }
  if (!(total > 0)) return;
  const hp = round4(sum / total);
  const cur = m.low;
  if (cur && hp >= cur.hp) return;
  m.low = {
    from: cur?.from ?? f.s,
    s: f.s,
    st: f.st,
    hp,
    up,
    weak,
    weakHp: round4(weakHp),
  };
}

/**
 * Soma um segundo ao medidor (muda `m`). Um quadro já somado (`f.s <= m.s`) fica de fora, então
 * repetir um envio não conta duas vezes.
 */
export function addFrame(m: RunMeter, f: RunFrame): void {
  if (f.s <= m.s) return;
  m.s = f.s;
  trackLow(m, f);
  const n = m.dmg.length;
  if (f.ip) for (let i = 0; i < n; i++) m.impact[i]! += f.ip[i] ?? 0;
  for (const ev of f.e) {
    if (ev.k === "mecanica" && ev.s === "quebra") m.breaks++;
    if (ev.k !== "golpe" && ev.k !== "magia") continue;
    if (!(ev.v > 0)) continue;
    if (ev.k === "magia" && ev.cura) {
      // Cura de herói (skills, HoTs, roubo de vida e poção: a poção vem como cura de "pocao").
      if (ev.a < n) {
        m.heal[ev.a]! += ev.v;
        bump(m.healBy[ev.a], ev.s, ev.v);
      }
      continue;
    }
    if (ev.a < FOE_BASE && ev.b >= FOE_BASE) {
      if (ev.a < n) {
        m.dmg[ev.a]! += ev.v;
        bump(m.dmgBy[ev.a], ev.k === "golpe" ? "auto" : ev.s, ev.v);
      }
    } else if (ev.a >= FOE_BASE && ev.b < n) m.taken[ev.b]! += ev.v;
  }
}

/**
 * O medidor dos primeiros `upTo` segundos (o servidor, para quem chega no meio). Com `hpMax` (a
 * vida máxima de cada herói), leva também o pior momento.
 */
export function meterOf(
  frames: readonly RunFrame[],
  heroes: number,
  upTo: number = frames.length,
  hpMax?: number[],
): RunMeter {
  const m = emptyMeter(heroes, hpMax);
  for (let i = 0; i < Math.min(upTo, frames.length); i++)
    addFrame(m, frames[i]!);
  return m;
}

/** Uma cópia que dá para somar sem mexer na original (o estado do app é imutável). */
export function cloneMeter(m: RunMeter): RunMeter {
  const low = m.low;
  // O que vem da rede pode ser de um servidor de antes do D113 (sem os campos) ou vir torto.
  const lowOk =
    !!low &&
    [low.from, low.s, low.st, low.hp, low.up, low.weak, low.weakHp].every(
      (x) => typeof x === "number" && Number.isFinite(x),
    );
  return {
    ...(validMax(m.hpMax, m.dmg.length) ? { hpMax: [...m.hpMax] } : {}),
    ...(lowOk ? { low: { ...low } } : {}),
    s: m.s,
    dmg: [...m.dmg],
    taken: [...m.taken],
    heal: [...m.heal],
    dmgBy: m.dmgBy.map((x) => ({ ...x })),
    healBy: m.healBy.map((x) => ({ ...x })),
    // O medidor que vem de um servidor anterior à Fase 4 não traz a Postura: começa do zero.
    impact:
      Array.isArray(m.impact) && m.impact.length === m.dmg.length
        ? [...m.impact]
        : m.dmg.map(() => 0),
    breaks: typeof m.breaks === "number" ? m.breaks : 0,
  };
}
