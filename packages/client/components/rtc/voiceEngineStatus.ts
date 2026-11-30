import type { NoiseSuppresionState } from "@revolt/state/stores/Voice";

import type { VadEngineId } from "./vadPolicy";

export type VoiceEngineId =
  | "idle"
  | "deepfilter"
  | "rnnoise"
  | "bypass"
  | "browser-ns";

export interface VoiceEngineStatus {
  engine: VoiceEngineId;
  selectedMode?: NoiseSuppresionState;
  /**
   * Rate of the processing AudioContext. Always 48000 by construction —
   * ensureDfContext refuses anything else — so on its own it proves nothing.
   * Compare it against `inputSampleRate`.
   */
  sampleRate?: number;
  /**
   * Rate the capture device is actually running at. When this differs from
   * `sampleRate` the browser is resampling between two clock domains, and the
   * difference accumulates: the published timeline drifts away from real time
   * and the other side's NetEQ has to stretch or compress to keep up, which
   * is heard as robotic or sped-up speech.
   */
  inputSampleRate?: number;
  processorAttached: boolean;
  inCall: boolean;
  echoCancellation?: boolean;
  autoGainControl?: boolean;
  noiseSuppression?: boolean;
  lastError?: string;
  canUseDeepFilter?: boolean;
  inputRms?: number;
  gateOpen?: boolean;
  gateOpenThreshold?: number;
  /** DeepFilter attenuation limit currently applied (dB). */
  deepFilterAttenDb?: number;
  /** Estimated background noise before DeepFilter (dBFS). */
  noiseFloorDb?: number;
  /** Channels of the raw microphone capture (before the mono downmix). */
  inputChannelCount?: number;
  /** Slowest DeepFilter frame in the last second (ms). */
  deepFilterMaxFrameMs?: number;
  /**
   * Stat windows received from the DeepFilter worklet since the graph opened.
   * Zero while the engine is DeepFilter means the worklet is not reporting at
   * all — a different failure from "the frames are fast", and the one the
   * panel used to hide behind a dash.
   */
  deepFilterStatWindows?: number;
  /** Frames in the last window the worklet reported. */
  deepFilterStatFrames?: number;
  /** Share of slow DeepFilter frames in the last second (0-1). */
  deepFilterSlowRatio?: number;
  /** DeepFilter was replaced by RNNoise during this call because it fell behind. */
  deepFilterOverloaded?: boolean;
  /** What decides the microphone gate: Silero VAD, RMS only, or the gate is off. */
  vadEngine?: VadEngineId;
  /** Latest speech probability (0-1) while Silero is live. */
  speechProb?: number;
  /** Last Silero inference wall time (ms). */
  vadInferMs?: number;
  /** Why the VAD is not running, if it is not. */
  vadError?: string;
  /** Make-up gain applied before the suppressor (dB); 0 for a normal talker. */
  agcGainDb?: number;
  /**
   * Milliseconds of digital silence this chain published per second.
   *
   * The measurement that matters for "my voice arrives chopped": Web Audio
   * renders zeros when the source underfeeds the graph, Opus DTX then stops
   * sending, and the listener's decoder invents audio to cover the gap — which
   * is what showed up as concealment with zero packet loss. Measured at the
   * end of the chain, on the samples LiveKit actually publishes.
   */
  silentMsPerSec?: number;
  /** Longest unbroken run of published silence in the last window (ms). */
  longestSilentRunMs?: number;
  /** Loudest sample published in the last window; 0 means a dead chain. */
  outputPeak?: number;
  /** Active speech level the normalizer measured before its gain (dBFS). */
  speechLevelDb?: number;
  /** livekit stopped sending the mic (pauseUpstream): the "limbo". */
  micUpstreamPaused?: boolean;
  /** The OS/device is muting the raw capture (MediaStreamTrack.muted). */
  micSourceMuted?: boolean;
  /** readyState of the raw capture. */
  micSourceState?: MediaStreamTrackState;
  /** State of the AudioContext the mic chain renders in. */
  audioContextState?: string;
  /**
   * Audio the mic chain rendered per second of wall time (1 = real time).
   * The chain is clocked by its AudioContext, not by the microphone: when the
   * context is paced by a coarse timer instead of an audio device this drops
   * to ~0.65, a third of the captured voice is discarded and every listener
   * hears it chopped, stretched and more than a second late.
   */
  renderClockRatio?: number;
  /** Longest wall-clock gap between two render calls in the last window (ms). */
  renderMaxGapMs?: number;
  /** Output latency reported by the mic chain's context (ms). */
  outputLatencyMs?: number;
  /** The app page is visible (not minimised / fully covered). */
  pageVisible?: boolean;
  /** The app window has keyboard focus. */
  pageFocused?: boolean;
  /** Loudest level of the last 2 s after the highpass, before the make-up gain (dBFS). */
  preFilterPeakDb?: number;
  /** Loudest level of the last 2 s entering the suppressor (dBFS). */
  dfInputPeakDb?: number;
  /** Loudest level of the last 2 s entering the gate, i.e. leaving the suppressor (dBFS). */
  gateInputPeakDb?: number;
  /** Gain the make-up GainNode really applies right now (dB). */
  preGainActualDb?: number;
  /** Non-finite samples the gate silenced so far in this chain's life. */
  gateNonFinite?: number;
  /** Times the stuck-chain check rebuilt the chain (voiceChainHealth.ts). */
  chainHeals?: number;
}

export const IDLE_VOICE_ENGINE_STATUS: VoiceEngineStatus = {
  engine: "idle",
  processorAttached: false,
  inCall: false,
};
