/**
 * Is the processing chain eating a voice the microphone clearly delivers?
 *
 * 30/11/2026 (muchat-portao-travado): for a whole 2 h 42 min call the voice
 * gate never opened. The capture was live (-30 dBFS of speech before the
 * suppressor), Silero said 100 % speech, and yet every published sample was
 * zero: the voice reached the gate 20+ dB too quiet, or the gate's threshold
 * had gone NaN. Only rebuilding the chain (leaving and rejoining) fixed it.
 *
 * A healthy gate opens within ~50 ms of loud speech, so "loud input + VAD
 * speech + a gate that stays shut for seconds + the voice lost on the way"
 * never happens while the chain works. The decision is pure so it can be
 * tested; VoiceProcessor feeds it and rebuilds the chain when it says so.
 */

/** How far back the decision looks. */
export const CHAIN_STUCK_WINDOW_MS = 3000;
/** Pre-suppressor level (dBFS) that only a voice close to the mic reaches. */
export const CHAIN_LOUD_INPUT_DBFS = -32;
/** Loud pre-suppressor polls (every 200 ms) needed in the window. */
export const CHAIN_MIN_LOUD_POLLS = 5;
/** Gate reports (every ~21 ms) with the VAD sure of speech needed in the window. */
export const CHAIN_MIN_SPEECH_REPORTS = 30;
/** Speech probability that counts as "the VAD hears a voice". */
export const CHAIN_SPEECH_PROB = 0.5;
/**
 * Loss between the loudest pre-suppressor poll and the loudest gate input.
 * DeepFilter passes speech ~2 dB down and the make-up gain only adds.
 */
export const CHAIN_MIN_LOSS_DB = 20;
/** Gate reports carrying non-finite samples before the chain counts as poisoned. */
export const CHAIN_NON_FINITE_REPORTS = 5;
/** Never rebuild more often than this. */
export const CHAIN_HEAL_INTERVAL_MS = 30_000;
/** Rebuilds per processor; past this the stuck state is only reported. */
export const CHAIN_MAX_HEALS = 3;

export type ChainStuckReason =
  /** Loud speech at the mic, VAD sure, gate shut, voice lost on the way. */
  | "closed-on-speech"
  /** The gate keeps receiving NaN/Infinity (a poisoned suppressor). */
  | "non-finite"
  /** The gate reported a non-finite threshold (it can never open). */
  | "threshold";

export interface GateReport {
  open: boolean;
  /** Gate input RMS (linear). */
  rms: number;
  /** Open threshold (linear). */
  threshold?: number;
  /** Speech probability while the VAD is live. */
  prob?: number;
  /** Non-finite samples the gate silenced since its previous report. */
  nonFinite?: number;
}

export interface ChainVerdict {
  reason: ChainStuckReason;
  /** Numbers for the call report. */
  detail: string;
  /** False once the rebuild budget is spent: report, do not rebuild. */
  heal: boolean;
}

interface Timed<T> {
  t: number;
  v: T;
}

export function rmsToDb(rms: number): number {
  return rms > 0 && Number.isFinite(rms) ? 20 * Math.log10(rms) : -120;
}

export class VoiceChainHealth {
  #gate: Timed<GateReport>[] = [];
  #input: Timed<number>[] = [];
  #heals = 0;
  #lastHealAt = -Infinity;
  #exhaustedReported = false;

  observeGate(t: number, report: GateReport) {
    this.#gate.push({ t, v: report });
    this.#trim(t);
  }

  /** One poll of the level before the make-up gain and the suppressor (dBFS). */
  observeInput(t: number, preFilterDb: number) {
    if (!Number.isFinite(preFilterDb)) return;
    this.#input.push({ t, v: preFilterDb });
    this.#trim(t);
  }

  /** New chain (rebuild, mute, new graph): judge only what it does from now on. */
  reset() {
    this.#gate = [];
    this.#input = [];
  }

  healed(t: number) {
    this.#heals++;
    this.#lastHealAt = t;
    this.reset();
  }

  heals(): number {
    return this.#heals;
  }

  check(t: number): ChainVerdict | undefined {
    const verdict = this.#judge(t);
    if (!verdict) return undefined;
    const budget = this.#heals < CHAIN_MAX_HEALS;
    const spaced = t - this.#lastHealAt >= CHAIN_HEAL_INTERVAL_MS;
    if (budget && spaced) return { ...verdict, heal: true };
    if (!budget && !this.#exhaustedReported) {
      this.#exhaustedReported = true;
      return { ...verdict, heal: false };
    }
    return undefined;
  }

  #judge(t: number): Omit<ChainVerdict, "heal"> | undefined {
    const gate = this.#gate;
    if (gate.length === 0) return undefined;

    const badThreshold = gate.find(
      (g) => g.v.threshold !== undefined && !Number.isFinite(g.v.threshold),
    );
    if (badThreshold) {
      return {
        reason: "threshold",
        detail: `threshold=${badThreshold.v.threshold}`,
      };
    }

    const poisoned = gate.filter((g) => (g.v.nonFinite ?? 0) > 0);
    if (poisoned.length >= CHAIN_NON_FINITE_REPORTS) {
      const samples = poisoned.reduce((a, g) => a + (g.v.nonFinite ?? 0), 0);
      return {
        reason: "non-finite",
        detail: `reports=${poisoned.length} samples=${samples}`,
      };
    }

    // The window must be fully covered: right after a rebuild, a mute or the
    // first seconds of a call there is not enough to judge.
    if (gate[0]!.t > t - CHAIN_STUCK_WINDOW_MS + 250) return undefined;
    if (gate.some((g) => g.v.open)) return undefined;

    const speech = gate.filter((g) => (g.v.prob ?? 0) >= CHAIN_SPEECH_PROB);
    if (speech.length < CHAIN_MIN_SPEECH_REPORTS) return undefined;

    const loud = this.#input.filter((p) => p.v >= CHAIN_LOUD_INPUT_DBFS);
    if (loud.length < CHAIN_MIN_LOUD_POLLS) return undefined;

    const inputPeakDb = Math.max(...loud.map((p) => p.v));
    const gatePeakDb = Math.max(...gate.map((g) => rmsToDb(g.v.rms)));
    const lossDb = inputPeakDb - gatePeakDb;
    if (lossDb < CHAIN_MIN_LOSS_DB) return undefined;

    const maxProb = Math.max(...speech.map((g) => g.v.prob ?? 0));
    return {
      reason: "closed-on-speech",
      detail: `in=${inputPeakDb.toFixed(1)}dB gate=${gatePeakDb.toFixed(1)}dB loss=${lossDb.toFixed(1)}dB prob=${maxProb.toFixed(2)} speech=${speech.length}/${gate.length}`,
    };
  }

  #trim(t: number) {
    const from = t - CHAIN_STUCK_WINDOW_MS;
    while (this.#gate.length > 0 && this.#gate[0]!.t < from) this.#gate.shift();
    while (this.#input.length > 0 && this.#input[0]!.t < from)
      this.#input.shift();
  }
}

/** Loudest value of the last `windowMs` (diagnostics: the call report's 2 s windows). */
export class RecentPeak {
  #items: Timed<number>[] = [];
  readonly #windowMs: number;
  constructor(windowMs: number) {
    this.#windowMs = windowMs;
  }

  push(t: number, v: number) {
    if (!Number.isFinite(v)) return;
    this.#items.push({ t, v });
    const from = t - this.#windowMs;
    while (this.#items.length > 0 && this.#items[0]!.t < from)
      this.#items.shift();
  }

  peak(t: number): number | undefined {
    const from = t - this.#windowMs;
    let best: number | undefined;
    for (const it of this.#items) {
      if (it.t >= from && (best === undefined || it.v > best)) best = it.v;
    }
    return best;
  }

  clear() {
    this.#items = [];
  }
}
