/**
 * Source of the production meter AudioWorkletProcessor. Import-free on
 * purpose, like rmsGateProcessor, so it can be evaluated in a unit test with
 * fake worklet globals.
 *
 * What it answers: **is this chain emitting silence while someone is
 * talking?**
 *
 * The listener's side showed sustained non-silent concealment with zero
 * packet loss — the receiver inventing audio to cover packets that were never
 * sent. Opus stops sending when DTX decides the input is silent, so gaps like
 * that mean the published stream really did go quiet mid-speech.
 *
 * Web Audio never skips a quantum: when the source underfeeds the graph, it
 * renders zeros rather than producing nothing. So starvation does not show up
 * as a missing sample count, it shows up as *digital silence in the middle of
 * speech*, and the only way to see it is to look at the samples that leave the
 * chain. This sits at the end, right before the destination, and counts them.
 *
 * A quantum of exact zeros is essentially impossible on a live microphone:
 * even a muted room has a noise floor, and the chain adds a highpass and a
 * compressor. Exact zeros mean the gate closed (expected, and reported
 * separately) or the graph starved (the defect).
 */

export const PRODUCTION_METER_PROCESSOR_NAME = "stoat-production-meter";

/** `type` of the message the processor posts on its port. */
export const PRODUCTION_METER_MESSAGE = "stoat-production";

/**
 * Peak below this counts as digital silence. Not exactly zero: the compressor
 * and gain stages can leave denormal-scale residue behind a true zero input.
 */
export const SILENCE_PEAK = 1e-6;

/** Post once per second at 48 kHz (375 * 128 = 48000 samples). */
export const PRODUCTION_REPORT_QUANTA = 375;

/**
 * A wall-clock gap this long between two render calls is not a slow clock, it
 * is a stopped one: the context was suspended (microphone parked between two
 * rooms) or the machine slept. Such a window has no meaningful rate.
 */
export const RENDER_GAP_STOPPED_MS = 250;

/**
 * Below this share of real time the graph is no longer rendering every sample
 * the microphone delivers. A healthy context sits within a few hundred ppm of
 * 1; the failure this catches is nowhere near the edge: render callbacks paced
 * by a 15.6 ms OS timer tick instead of the audio device run at ~0.65.
 */
export const RENDER_CLOCK_RATIO_BAD = 0.93;

export interface ProductionStats {
  type: typeof PRODUCTION_METER_MESSAGE;
  /** Quanta rendered since the last message. */
  quanta: number;
  /** Of those, how many left the chain as digital silence. */
  silentQuanta: number;
  /** Longest run of consecutive silent quanta, in quanta. */
  longestSilentRun: number;
  /** Peak sample seen in the window, so a dead chain is distinguishable. */
  peak: number;
  /** Wall-clock time the window took (ms). Absent in older worklets. */
  wallMs?: number;
  /** Longest wall-clock gap between two render calls in the window (ms). */
  maxGapMs?: number;
}

/**
 * **Is the graph rendering in real time?**
 *
 * Everything this chain publishes is clocked by the AudioContext, not by the
 * microphone: the encoder only gets samples when the context renders a
 * quantum, and the RTP timestamp advances by exactly those samples. When the
 * context is paced by something slower than an audio device (measured on a
 * real call: 64.8 callbacks of 10 ms per second, the default Windows timer
 * tick, instead of 100), three things happen at once: a third of the captured
 * audio is thrown away before the chain (the capture FIFO overflows), packets
 * leave at two thirds of real time, and every listener's jitter buffer
 * stretches, conceals and grows past a second trying to follow.
 *
 * The meter counts quanta, the wall clock says how long they took.
 */
export interface RenderClock {
  /** Audio rendered per second of wall time; 1 = real time. */
  ratio: number;
  /** Device-sized (10 ms) blocks rendered per second; 100 = real time. */
  blocksPerSec: number;
  maxGapMs: number;
}

export function renderClock(
  stats: { quanta: number; wallMs?: number; maxGapMs?: number },
  sampleRate = 48000,
): RenderClock | undefined {
  const { wallMs, maxGapMs } = stats;
  if (wallMs === undefined || maxGapMs === undefined) return undefined;
  if (wallMs <= 0 || stats.quanta <= 0) return undefined;
  if (maxGapMs >= RENDER_GAP_STOPPED_MS) return undefined;
  const audioMs = (stats.quanta * 128 * 1000) / sampleRate;
  const ratio = audioMs / wallMs;
  return {
    ratio: Math.round(ratio * 1000) / 1000,
    blocksPerSec: Math.round(ratio * 1000) / 10,
    maxGapMs,
  };
}

export function isProductionStats(data: unknown): data is ProductionStats {
  if (!data || typeof data !== "object") return false;
  const d = data as Partial<ProductionStats>;
  return (
    d.type === PRODUCTION_METER_MESSAGE &&
    typeof d.quanta === "number" &&
    typeof d.silentQuanta === "number" &&
    typeof d.longestSilentRun === "number" &&
    typeof d.peak === "number"
  );
}

/** Milliseconds of emitted silence per second of call. */
export function silentMsPerSec(stats: {
  quanta: number;
  silentQuanta: number;
}): number {
  if (stats.quanta <= 0) return 0;
  return Math.round((stats.silentQuanta / stats.quanta) * 1000);
}

export function buildProductionMeterSource(constants: {
  name: string;
  message: string;
  silencePeak: number;
  reportQuanta: number;
}): string {
  return `
class ProductionMeterProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.quanta = 0;
    this.silentQuanta = 0;
    this.silentRun = 0;
    this.longestSilentRun = 0;
    this.peak = 0;
    this.windowStart = 0;
    this.lastCall = 0;
    this.maxGap = 0;
  }

  process(inputs, outputs) {
    // Wall clock next to the sample count: the only way to see a context
    // that renders slower than real time (see renderClock).
    const wall = Date.now();
    if (this.quanta === 0) {
      this.windowStart = this.lastCall || wall;
      this.maxGap = 0;
    }
    if (this.lastCall) {
      const gap = wall - this.lastCall;
      if (gap > this.maxGap) this.maxGap = gap;
    }
    this.lastCall = wall;

    const input = inputs[0] && inputs[0][0];
    const output = outputs[0] && outputs[0][0];
    if (!output) return true;

    if (!input) {
      // No input connected at all: pass silence through and count it, which
      // is itself the signal we are looking for.
      output.fill(0);
      this.quanta++;
      this.silentQuanta++;
      this.silentRun++;
      if (this.silentRun > this.longestSilentRun) {
        this.longestSilentRun = this.silentRun;
      }
    } else {
      let peak = 0;
      for (let i = 0; i < input.length; i++) {
        output[i] = input[i];
        const abs = input[i] < 0 ? -input[i] : input[i];
        if (abs > peak) peak = abs;
      }
      if (peak > this.peak) this.peak = peak;
      this.quanta++;
      if (peak < ${constants.silencePeak}) {
        this.silentQuanta++;
        this.silentRun++;
        if (this.silentRun > this.longestSilentRun) {
          this.longestSilentRun = this.silentRun;
        }
      } else {
        this.silentRun = 0;
      }
    }

    if (this.quanta >= ${constants.reportQuanta}) {
      this.port.postMessage({
        type: '${constants.message}',
        quanta: this.quanta,
        silentQuanta: this.silentQuanta,
        longestSilentRun: this.longestSilentRun,
        peak: this.peak,
        wallMs: wall - this.windowStart,
        maxGapMs: this.maxGap,
      });
      this.quanta = 0;
      this.silentQuanta = 0;
      this.longestSilentRun = 0;
      this.peak = 0;
    }
    return true;
  }
}

registerProcessor('${constants.name}', ProductionMeterProcessor);
`;
}
