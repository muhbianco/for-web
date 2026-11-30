import type { DeepFilterNet3Core } from "deepfilternet3-noise-filter";
import { AudioProcessorOptions, Track, TrackProcessor } from "livekit-client";
import { RNNoiseNode } from "livekit-rnnoise-processor";
import { createEffect, createRoot } from "solid-js";

import { CONFIGURATION } from "@revolt/common";
import { Voice } from "@revolt/state/stores/Voice";
import {
  DEEPFILTER_ATTEN_DB,
  DEEPFILTER_AUTO_STEP_DB,
  deepFilterAttenDb,
  gateThresholdsFromSensitivity,
  rmsToDbfs,
  SpeechLevelNormalizer,
} from "@revolt/state/stores/noiseSuppressionPolicy";

import { DeepFilterHealth } from "./deepFilterHealth";
import { installDeepFilterModelNormalizer } from "./deepFilterModel";
import { canUseDeepFilter } from "./deepFilterSupport";
import { keepContextOnDevice } from "./contextKeepAlive";
import { createDfContextPool } from "./dfContextPool";
import {
  addPatchedDeepFilterModule,
  isDeepFilterInitError,
  isDeepFilterStats,
} from "./patchDeepFilterWorklet";
import { ensureProductionMeterNode } from "./productionMeter";
import {
  type ProductionStats,
  RENDER_CLOCK_RATIO_BAD,
  isProductionStats,
  renderClock,
  silentMsPerSec,
} from "./productionMeterProcessor";
import {
  attachVadPort,
  detachVadPort,
  ensureRmsGateNode,
} from "./rmsGateWorklet";
import {
  SWM_TICK_MS,
  SpeakingWhileMutedDetector,
} from "./speakingWhileMuted";
import { VadClient, canUseVadWorker } from "./vadClient";
import type { VadEngineId } from "./vadPolicy";
import {
  type ChainStuckReason,
  RecentPeak,
  VoiceChainHealth,
  rmsToDb,
} from "./voiceChainHealth";
import type { VoiceEngineId } from "./voiceEngineStatus";

/**
 * Microphone processing pipeline (runs on the LocalAudioTrack, i.e. on raw
 * PCM *before* the Opus encoder and before LiveKit publishes the track).
 *
 *   getUserMedia (EC on, AGC off in ML modes, browser NS off in ML modes)
 *     -> highpass 50 Hz (explicit mono: a stereo capture is downmixed here)
 *     -> speech-level normalizer (0..+30 dB toward an active speech level of
 *        −23 dBFS, AGC2-style; follows the "auto gain" setting; see
 *        noiseSuppressionPolicy SpeechLevelNormalizer)
 *     -> ONE neural noise suppressor: DeepFilterNet3 (default) or RNNoise
 *     -> voice gate (DeepFilter only, sits *after* the suppressor)
 *          RMS + Silero VAD speech probability; 32 ms lookahead
 *     -> brickwall compressor (limiter)
 *     -> input gain
 *     -> processedTrack (mono) -> Opus -> LiveKit
 *
 * Voice gate: the RMS gate alone opens on anything loud (dog bark, keyboard).
 * A Silero VAD Worker (see vadWorker.ts) scores each 32 ms frame; the gate
 * needs "loud AND probably speech" to open. If the Worker fails to load or
 * stops answering, the worklet falls back to RMS by itself (vadEngine
 * "rms-only"); voice never goes silent because of the VAD.
 *
 * The whole graph is forced to one channel. The suppressors only look at
 * channel 0, and a 2-channel destination would make LiveKit publish
 * `stereo=1`; any node that fills channel 0 only then reaches the listener as
 * "voice in the left ear only".
 *
 * Rule: exactly one noise suppressor per signal path. Browser NS /
 * voiceIsolation are only requested when the user picks the "browser" mode
 * (see noiseSuppressionPolicy.captureBrowserNoiseSuppression); DeepFilter and
 * RNNoise are never wired at the same time. Stacking suppressors produces
 * metallic / "2004 phone" artifacts.
 *
 * Fallback: when "advanced" (DeepFilter) is selected but the device fails
 * canUseDeepFilter(), the 48 kHz context cannot be created, or the worklet
 * fails to load, we silently wire RNNoise instead and only console.warn +
 * surface `lastError` in the settings diagnostics. Never browser NS.
 *
 * DeepFilter strength: `noiseReductionLevel` / `setSuppressionLevel` map to
 * DeepFilterNet's `atten_lim_db`. The "auto" preset measures the pre-filter
 * noise floor while the gate is closed (nobody talking) and picks the limit
 * from that; fixed presets use DEEPFILTER_ATTEN_DB.
 *
 * Overload: the patched worklet reports per-frame timing once a second. When
 * DeepFilterHealth sees the model falling behind real time for several
 * seconds (cold WASM, busy CPU right after boot) the chain is rewired to
 * RNNoise on the same context, keeping the published track, and the reason is
 * surfaced in `lastError`.
 */

let sharedDeepFilterCore: Promise<DeepFilterNet3Core> | undefined;
const deepFilterNodes = new WeakMap<BaseAudioContext, AudioWorkletNode>();
/**
 * Contexts whose AudioWorkletGlobalScope already registered the DeepFilter
 * processor. The core calls addModule on every createAudioWorkletNode, and a
 * second registerProcessor with the same name throws, which would turn a
 * fresh node in the same context (the stuck-chain rebuild) into an RNNoise
 * fallback.
 */
const deepFilterModuleContexts = new WeakSet<BaseAudioContext>();

/** Shared 48 kHz DeepFilter context across rooms (see dfContextPool.ts). */
const dfContexts = createDfContextPool();
/**
 * Which processor has the (shared, per-context) DeepFilter node wired in. A
 * processor whose teardown runs late (LiveKit stops its track after the next
 * room already built a new chain) must not disconnect the node or drop the
 * stats listener out from under the new owner.
 */
const deepFilterOwners = new WeakMap<AudioWorkletNode, object>();

/**
 * Gain the normalizer learned in this app session. A new chain (next room,
 * rebuilt graph) starts from it instead of 0 dB, so a quiet talker is not
 * quiet again for the first seconds of every room.
 */
let learnedGainDb = 0;

/** How often the auto preset samples the pre-filter noise floor. */
const NOISE_FLOOR_POLL_MS = 200;
/** EMA coefficient for the noise floor (slow: fans, not keystrokes). */
const NOISE_FLOOR_EMA = 0.1;

export interface VoiceProcessorSnapshot {
  engine: VoiceEngineId;
  sampleRate?: number;
  lastError?: string;
  inputRms?: number;
  gateOpen?: boolean;
  gateOpenThreshold?: number;
  /** Current DeepFilter attenuation limit (dB). */
  deepFilterAttenDb?: number;
  /** Estimated pre-filter background noise (dBFS), auto preset only. */
  noiseFloorDb?: number;
  /** Slowest DeepFilter frame in the last second (ms). */
  deepFilterMaxFrameMs?: number;
  /** Stat windows received from the DeepFilter worklet. 0 = never reported. */
  deepFilterStatWindows?: number;
  /** Frames in the last window the worklet reported. */
  deepFilterStatFrames?: number;
  /** Milliseconds of digital silence the chain emitted per second. */
  silentMsPerSec?: number;
  /** Longest unbroken run of emitted silence in the last window (ms). */
  longestSilentRunMs?: number;
  /** Loudest sample that left the chain in the last window. */
  outputPeak?: number;
  /** Share of slow DeepFilter frames in the last second (0-1). */
  deepFilterSlowRatio?: number;
  /** True once DeepFilter was replaced by RNNoise because it fell behind. */
  deepFilterOverloaded?: boolean;
  /** Which signal decides the gate right now. */
  vadEngine?: VadEngineId;
  /** Latest Silero speech probability (0-1) while the VAD is live. */
  speechProb?: number;
  /** Last VAD inference wall time (ms). */
  vadInferMs?: number;
  /** Why the VAD is not running, if it is not. */
  vadError?: string;
  /** Make-up gain applied before the suppressor right now (dB). */
  agcGainDb?: number;
  /** Speech level the normalizer measured before its gain (dBFS, active speech). */
  speechLevelDb?: number;
  /** The raw capture is muted by the OS/device (MediaStreamTrack.muted). */
  sourceMuted?: boolean;
  /** readyState of the raw capture. */
  sourceState?: MediaStreamTrackState;
  /** State of the AudioContext the chain renders in. */
  contextState?: AudioContextState | string;
  /**
   * Audio the chain rendered per second of wall time; 1 = real time. Well
   * below 1 means the context is not being paced by an audio device and the
   * published voice is leaving this machine chopped and late
   * (productionMeterProcessor.renderClock).
   */
  renderClockRatio?: number;
  /** Longest wall-clock gap between two render calls in the last window (ms). */
  renderMaxGapMs?: number;
  /** Output latency the context reports (ms). */
  outputLatencyMs?: number;
  /** Loudest of the last 2 s after the highpass, before the make-up gain (dBFS). */
  preFilterPeakDb?: number;
  /** Loudest of the last 2 s entering the suppressor (dBFS). */
  dfInputPeakDb?: number;
  /** Loudest of the last 2 s entering the gate (dBFS). */
  gateInputPeakDb?: number;
  /** Gain the make-up GainNode really applies (dB). */
  preGainActualDb?: number;
  /** Non-finite samples the gate silenced so far. */
  gateNonFinite?: number;
  /** Chain rebuilds done by the stuck-chain check. */
  chainHeals?: number;
}

/** Diagnostics the processor reports as they happen (call report timeline). */
export type VoiceProcessorEvent =
  | "micSourceMute"
  | "micSourceUnmute"
  | "micSourceEnded"
  | "audioContext"
  /** Speech on the muted capture ("Você está mutado", speakingWhileMuted.ts). */
  | "speakingWhileMuted"
  /** The chain stopped / resumed rendering in real time (renderClock). */
  | "micClockSlow"
  | "micClockRecovered"
  /** The gate silenced NaN/Infinity samples (first time per chain). */
  | "gateNonFinite"
  /** The stuck-chain check fired (voiceChainHealth.ts); detail has the numbers. */
  | "voiceChainStuck"
  /** The chain was rebuilt after voiceChainStuck. */
  | "voiceChainRebuilt";

function deepFilterCdnUrl(): string {
  const override = CONFIGURATION.DEEPFILTERNET_CDN_URL;
  if (override) return override.replace(/\/$/, "");

  const base = import.meta.env.BASE_URL || "/";
  return new URL(
    "noise-suppression/deepfilternet3",
    `${window.location.origin}${base}`,
  )
    .toString()
    .replace(/\/$/, "");
}

function getDeepFilterCore(): Promise<DeepFilterNet3Core> {
  if (!sharedDeepFilterCore) {
    sharedDeepFilterCore = import("deepfilternet3-noise-filter")
      .then(async ({ AssetLoader, DeepFilterNet3Core }) => {
        // The web image's server marks *.gz as Content-Encoding: gzip, so the
        // browser delivers the model as a plain tar; libDF only opens gzip.
        installDeepFilterModelNormalizer(AssetLoader);
        const core = new DeepFilterNet3Core({
          sampleRate: 48000,
          // Initial atten_lim; applyDeepFilterStrength() overrides it live.
          noiseReductionLevel: DEEPFILTER_ATTEN_DB.light,
          assetConfig: { cdnUrl: deepFilterCdnUrl() },
        });
        await core.initialize();
        return core;
      })
      .catch((error) => {
        sharedDeepFilterCore = undefined;
        throw error;
      });
  }
  return sharedDeepFilterCore;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Mix whatever arrives at this node's input down to one channel. */
function forceMono(node: AudioNode) {
  node.channelCount = 1;
  node.channelCountMode = "explicit";
  node.channelInterpretation = "speakers";
}

export class VoiceProcessor implements TrackProcessor<
  Track.Kind.Audio,
  AudioProcessorOptions
> {
  readonly name = "stoat-voice-processor";
  processedTrack?: MediaStreamTrack;

  private livekitContext?: AudioContext;
  private dfContext?: AudioContext;
  private settings: Voice;
  private graphToken = 0;
  private lastError?: string;
  private engine: VoiceEngineId = "bypass";
  private onStatus?: () => void;
  private sourceTrack?: MediaStreamTrack;
  private lastRms?: number;
  private gateOpen = false;
  private gateOpenThreshold?: number;
  private deepFilterCore?: DeepFilterNet3Core;
  private deepFilterAttenDb?: number;
  private noiseFloorDb?: number;
  private noiseFloorTimer?: ReturnType<typeof setInterval>;
  private analyserNode?: AnalyserNode;
  private deepFilterHealth?: DeepFilterHealth;
  /** Set when DeepFilter fell behind on this device; stays on for the call. */
  private deepFilterOverloaded = false;
  /**
   * Set when the worklet could not load the model; stays on for the call.
   * Kept apart from deepFilterOverloaded, which the UI and the call
   * diagnosis read as "the CPU could not keep up".
   */
  private deepFilterInitFailed = false;
  private degrading = false;

  /** Stuck-chain check (voiceChainHealth.ts) and the levels it reads. */
  private chainHealth = new VoiceChainHealth();
  private rebuildingChain = false;
  private preFilterPeak = new RecentPeak(2000);
  private dfInputPeak = new RecentPeak(2000);
  private gateInputPeak = new RecentPeak(2000);
  private dfInputAnalyser?: AnalyserNode;
  private gateNonFinite = 0;
  private gateNonFiniteReported = false;

  private vadClient?: VadClient;
  private vadActive = false;
  private speechProb?: number;
  private vadInferMs?: number;
  private vadError?: string;
  /** Pre-suppressor speech-level normalizer (see SpeechLevelNormalizer). */
  private preGainNode?: GainNode;
  private normalizer = new SpeechLevelNormalizer(learnedGainDb);
  private preGainDb = 0;

  private noiseSuppressionNode?: RNNoiseNode;
  private deepFilterNode?: AudioWorkletNode;
  private gateNode?: AudioWorkletNode;
  private sourceNode?: MediaStreamAudioSourceNode;
  private highpassNode?: BiquadFilterNode;
  private compressorNode?: DynamicsCompressorNode;
  private gainNode?: GainNode;
  private destinationNode?: MediaStreamAudioDestinationNode;
  private meterNode?: AudioWorkletNode;
  private lastProduction?: ProductionStats;
  private slowClockWindows = 0;
  private clockSlow = false;

  /** Private copy of the capture, only while muted (tickMutedProbe). */
  private mutedProbe?: {
    track: MediaStreamTrack;
    source: MediaStreamAudioSourceNode;
    analyser: AnalyserNode;
    buf: Float32Array<ArrayBuffer>;
  };
  private mutedProbeContext?: AudioContext;
  private mutedProbeTimer?: ReturnType<typeof setInterval>;
  /** The probe could not be built for this graph: do not retry every tick. */
  private mutedProbeFailed = false;
  private speakingWhileMuted = new SpeakingWhileMutedDetector();

  private disposeSolidjsContext: () => void = () => {};

  private onEvent?: (kind: VoiceProcessorEvent, detail?: string) => void;
  /** Raw capture and render context we listen to (see watchSource/watchContext). */
  private watchedSource?: MediaStreamTrack;
  private watchedContext?: AudioContext;

  constructor(
    voiceSettings: Voice,
    onStatus?: () => void,
    onEvent?: (kind: VoiceProcessorEvent, detail?: string) => void,
  ) {
    this.settings = voiceSettings;
    this.onStatus = onStatus;
    this.onEvent = onEvent;
    this.preGainDb =
      voiceSettings.autoGainControl === false ? 0 : this.normalizer.gainDb();

    createRoot((dispose) => {
      createEffect(() => {
        this.setGain(this.getSettings().inputVolume);
        this.applyGateSettings();
        this.applyDeepFilterStrength();
      });
      // Toggling the voice gate mid-call starts/stops the Worker; the
      // `vadMode` param above already tells the worklet which path to use.
      createEffect(() => {
        const wanted = this.getSettings().voiceGate;
        if (!this.gateNode || this.engine !== "deepfilter") return;
        if (wanted && !this.vadClient) {
          this.startVad(this.gateNode, this.graphToken);
        } else if (!wanted && this.vadClient) {
          this.stopVad();
          this.emitStatus();
        }
      });
      this.disposeSolidjsContext = dispose;
    });
  }

  getSnapshot(): VoiceProcessorSnapshot {
    const graphContext = this.destinationNode?.context as
      | AudioContext
      | undefined;
    const clock = this.lastProduction
      ? renderClock(this.lastProduction, graphContext?.sampleRate)
      : undefined;
    const outputLatency = graphContext?.outputLatency;
    return {
      engine: this.engine,
      sampleRate: graphContext?.sampleRate,
      lastError: this.lastError,
      inputRms: this.lastRms,
      gateOpen: this.gateOpen,
      gateOpenThreshold: this.gateOpenThreshold,
      deepFilterAttenDb:
        this.engine === "deepfilter" ? this.deepFilterAttenDb : undefined,
      noiseFloorDb:
        this.engine === "deepfilter" ? this.noiseFloorDb : undefined,
      deepFilterMaxFrameMs:
        this.engine === "deepfilter"
          ? this.deepFilterHealth?.snapshot().lastMaxMs
          : undefined,
      deepFilterStatWindows:
        this.engine === "deepfilter"
          ? (this.deepFilterHealth?.snapshot().windows ?? 0)
          : undefined,
      deepFilterStatFrames:
        this.engine === "deepfilter"
          ? this.deepFilterHealth?.snapshot().lastFrames
          : undefined,
      deepFilterSlowRatio:
        this.engine === "deepfilter"
          ? this.deepFilterHealth?.snapshot().lastSlowRatio
          : undefined,
      deepFilterOverloaded: this.deepFilterOverloaded,
      vadEngine: this.vadEngine(),
      speechProb: this.vadActive ? this.speechProb : undefined,
      vadInferMs: this.vadActive ? this.vadInferMs : undefined,
      vadError: this.vadError,
      agcGainDb:
        this.engine === "deepfilter" || this.engine === "rnnoise"
          ? this.preGainDb
          : undefined,
      silentMsPerSec: this.lastProduction
        ? silentMsPerSec(this.lastProduction)
        : undefined,
      longestSilentRunMs: this.lastProduction
        ? Math.round(
            (this.lastProduction.longestSilentRun * 128 * 1000) / 48000,
          )
        : undefined,
      outputPeak: this.lastProduction?.peak,
      speechLevelDb:
        this.engine === "deepfilter" || this.engine === "rnnoise"
          ? this.normalizer.speechLevelDb()
          : undefined,
      sourceMuted: this.sourceTrack?.muted,
      sourceState: this.sourceTrack?.readyState,
      contextState: graphContext?.state,
      renderClockRatio: clock?.ratio,
      renderMaxGapMs: clock?.maxGapMs,
      outputLatencyMs:
        typeof outputLatency === "number"
          ? Math.round(outputLatency * 1000)
          : undefined,
      preFilterPeakDb: this.preFilterPeak.peak(performance.now()),
      dfInputPeakDb: this.dfInputPeak.peak(performance.now()),
      gateInputPeakDb: this.gateInputPeak.peak(performance.now()),
      preGainActualDb: this.preGainNode
        ? rmsToDb(this.preGainNode.gain.value)
        : undefined,
      gateNonFinite: this.engine === "deepfilter" ? this.gateNonFinite : undefined,
      chainHeals: this.engine === "deepfilter" ? this.chainHealth.heals() : undefined,
    };
  }

  /** Raw capture state, for the mic health check in Voice. */
  sourceTrackState():
    | { state: MediaStreamTrackState; muted: boolean }
    | undefined {
    const track = this.sourceTrack;
    return track ? { state: track.readyState, muted: track.muted } : undefined;
  }

  /**
   * Resume the render context if something suspended it. A suspended context
   * publishes nothing at all, and nothing in the chain resumes it until the
   * graph is rebuilt. Returns the state after the attempt.
   */
  async ensureRunning(): Promise<AudioContextState | string | undefined> {
    const ctx = this.destinationNode?.context as AudioContext | undefined;
    if (!ctx) return undefined;
    if (ctx.state !== "running" && ctx.state !== "closed") {
      await ctx.resume().catch(() => undefined);
    }
    return ctx.state;
  }

  private readonly onSourceMute = () => {
    this.onEvent?.("micSourceMute");
    this.emitStatus();
  };
  private readonly onSourceUnmute = () => {
    this.onEvent?.("micSourceUnmute");
    this.emitStatus();
  };
  private readonly onSourceEnded = () => {
    this.onEvent?.("micSourceEnded");
    this.emitStatus();
  };
  private readonly onContextState = () => {
    this.onEvent?.("audioContext", this.watchedContext?.state);
    this.emitStatus();
  };

  private watchSource(track: MediaStreamTrack | undefined) {
    if (this.watchedSource === track) return;
    const old = this.watchedSource;
    if (old) {
      old.removeEventListener("mute", this.onSourceMute);
      old.removeEventListener("unmute", this.onSourceUnmute);
      old.removeEventListener("ended", this.onSourceEnded);
    }
    this.watchedSource = track;
    if (track) {
      track.addEventListener("mute", this.onSourceMute);
      track.addEventListener("unmute", this.onSourceUnmute);
      track.addEventListener("ended", this.onSourceEnded);
    }
  }

  private watchContext(ctx: AudioContext | undefined) {
    if (this.watchedContext === ctx) return;
    this.watchedContext?.removeEventListener("statechange", this.onContextState);
    this.watchedContext = ctx;
    ctx?.addEventListener("statechange", this.onContextState);
  }

  private vadEngine(): VadEngineId | undefined {
    if (this.engine !== "deepfilter" || !this.gateNode) return undefined;
    if (!this.settings.voiceGate) return "off";
    return this.vadActive ? "silero" : "rms-only";
  }

  private getSettings(): Voice {
    return this.settings;
  }

  private setGain(newGain: number) {
    if (this.gainNode) {
      this.gainNode.gain.value = newGain;
    }
  }

  private applyGateSettings() {
    const auto = this.settings.autoInputSensitivity;
    const { open, close } = gateThresholdsFromSensitivity(
      this.settings.inputSensitivity,
    );
    const params = this.gateNode?.parameters;
    if (!params) return;
    const openParam = params.get("openThreshold");
    const closeParam = params.get("closeThreshold");
    const autoParam = params.get("autoMode");
    const vadParam = params.get("vadMode");
    if (openParam) openParam.value = open;
    if (closeParam) closeParam.value = close;
    if (autoParam) autoParam.value = auto ? 1 : 0;
    if (vadParam) vadParam.value = this.settings.voiceGate ? 1 : 0;
    if (!auto) this.gateOpenThreshold = open;
  }

  /**
   * Spin up the Silero Worker for this gate. Non-blocking: the gate runs as
   * a plain RMS gate until the Worker reports ready, and stays that way if
   * it never does. Failures are logged and shown in diagnostics only.
   */
  private startVad(gate: AudioWorkletNode, token: number) {
    this.stopVad();
    this.vadError = undefined;
    if (!this.settings.voiceGate) return;
    if (!canUseVadWorker()) {
      this.vadError =
        "this browser cannot run the VAD worker; using the RMS gate";
      this.emitStatus();
      return;
    }
    let client: VadClient;
    try {
      client = new VadClient();
    } catch (error) {
      this.vadError = `VAD worker failed to start: ${errorMessage(error)}`;
      console.warn("[voice]", this.vadError);
      this.emitStatus();
      return;
    }
    this.vadClient = client;
    client.ready
      .then(({ loadMs }) => {
        if (token !== this.graphToken || this.vadClient !== client) {
          client.close();
          return;
        }
        attachVadPort(gate, client.gatePort);
        console.info(`[voice] Silero VAD ready in ${Math.round(loadMs)} ms`);
      })
      .catch((error) => {
        if (this.vadClient === client) {
          this.vadClient = undefined;
          this.vadError = `VAD unavailable, using the RMS gate: ${errorMessage(error)}`;
          console.warn("[voice]", this.vadError);
        }
        client.close();
        this.emitStatus();
      });
  }

  private stopVad() {
    if (this.gateNode && this.vadClient) {
      try {
        detachVadPort(this.gateNode);
      } catch {
        // gate may already be gone
      }
    }
    this.vadClient?.close();
    this.vadClient = undefined;
    this.vadActive = false;
    this.speechProb = undefined;
    this.vadInferMs = undefined;
  }

  /**
   * Push the DeepFilter attenuation limit for the current preset. Auto uses
   * the tracked noise floor; changes smaller than DEEPFILTER_AUTO_STEP_DB are
   * ignored so the model is not re-tuned on every poll.
   */
  private applyDeepFilterStrength() {
    const sensitivity = this.settings.deepFilterSensitivity;
    if (!this.deepFilterCore || this.engine !== "deepfilter") return;
    // The suppressor sees the floor after the normalizer gain.
    const floor =
      this.noiseFloorDb === undefined
        ? undefined
        : this.noiseFloorDb + this.preGainDb;
    const target = deepFilterAttenDb(sensitivity, floor);
    if (
      this.deepFilterAttenDb !== undefined &&
      Math.abs(target - this.deepFilterAttenDb) < DEEPFILTER_AUTO_STEP_DB
    ) {
      return;
    }
    this.deepFilterAttenDb = target;
    this.deepFilterCore.setSuppressionLevel(target);
    this.emitStatus();
  }

  /**
   * Sample the pre-DeepFilter signal while the gate is closed (no speech) and
   * keep a slow EMA of the room noise floor for the auto preset.
   */
  private startNoiseFloorTracking(context: AudioContext, tap: AudioNode) {
    this.stopNoiseFloorTracking();
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    tap.connect(analyser);
    this.analyserNode = analyser;
    const buffer = new Float32Array(analyser.fftSize);
    // Second passive tap: what the suppressor really receives (after the
    // make-up gain). Diagnostics only; it outputs nowhere.
    let dfInput: AnalyserNode | undefined;
    if (this.preGainNode) {
      dfInput = context.createAnalyser();
      dfInput.fftSize = 2048;
      this.preGainNode.connect(dfInput);
      this.dfInputAnalyser = dfInput;
    }
    this.noiseFloorTimer = setInterval(() => {
      if (!this.analyserNode) return;
      if (this.engine !== "deepfilter" && this.engine !== "rnnoise") return;
      analyser.getFloatTimeDomainData(buffer);
      let sum = 0;
      for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
      const db = rmsToDbfs(Math.sqrt(sum / buffer.length));
      const now = performance.now();
      this.preFilterPeak.push(now, db);
      if (dfInput && this.dfInputAnalyser === dfInput) {
        dfInput.getFloatTimeDomainData(buffer);
        let s = 0;
        for (let i = 0; i < buffer.length; i++) s += buffer[i] * buffer[i];
        this.dfInputPeak.push(now, rmsToDbfs(Math.sqrt(s / buffer.length)));
      }
      if (this.engine === "deepfilter") {
        this.chainHealth.observeInput(now, db);
        this.checkChainHealth(now);
      }
      this.trackPreGain(context, db);
      // The floor below only drives the DeepFilter auto strength.
      if (this.engine !== "deepfilter") return;
      // Gate open = someone talking; that is not the floor.
      if (this.gateOpen) return;
      this.noiseFloorDb =
        this.noiseFloorDb === undefined
          ? db
          : this.noiseFloorDb + (db - this.noiseFloorDb) * NOISE_FLOOR_EMA;
      if (this.settings.deepFilterSensitivity === "auto") {
        this.applyDeepFilterStrength();
      }
    }, NOISE_FLOOR_POLL_MS);
  }

  /**
   * Speech-level normalizer: one poll of the pre-suppressor level in, the gain
   * of the GainNode in front of the suppressor out. Off (0 dB) when the user
   * disables auto gain.
   */
  private trackPreGain(context: AudioContext, sampleDbfs: number) {
    if (!this.preGainNode) return;
    if (this.settings.autoGainControl === false) {
      if (this.preGainDb !== 0) this.setPreGainDb(context, 0);
      return;
    }
    const next = this.normalizer.observe(sampleDbfs);
    learnedGainDb = next;
    if (next !== this.preGainDb) this.setPreGainDb(context, next);
  }

  private setPreGainDb(context: AudioContext, db: number) {
    this.preGainDb = db;
    this.preGainNode?.gain.setTargetAtTime(
      10 ** (db / 20),
      context.currentTime,
      0.1,
    );
    this.emitStatus();
  }

  private stopNoiseFloorTracking() {
    if (this.noiseFloorTimer) {
      clearInterval(this.noiseFloorTimer);
      this.noiseFloorTimer = undefined;
    }
    this.analyserNode?.disconnect();
    this.analyserNode = undefined;
    this.dfInputAnalyser?.disconnect();
    this.dfInputAnalyser = undefined;
  }

  private listenToGate(gate: AudioWorkletNode) {
    gate.port.onmessage = (event: MessageEvent) => {
      const data = event.data as {
        rms?: number;
        open?: boolean;
        threshold?: number;
        vadActive?: boolean;
        prob?: number;
        inferMs?: number;
        nonFinite?: number;
      };
      if (typeof data?.rms !== "number") return;
      if (this.gateNode !== gate) return;
      this.lastRms = data.rms;
      this.gateOpen = !!data.open;
      if (typeof data.threshold === "number") {
        this.gateOpenThreshold = data.threshold;
      }
      this.vadActive = !!data.vadActive;
      this.speechProb = typeof data.prob === "number" ? data.prob : undefined;
      this.vadInferMs =
        typeof data.inferMs === "number" ? data.inferMs : undefined;

      const now = performance.now();
      this.gateInputPeak.push(now, rmsToDb(data.rms));
      const nonFinite = typeof data.nonFinite === "number" ? data.nonFinite : 0;
      if (nonFinite > 0) {
        this.gateNonFinite += nonFinite;
        if (!this.gateNonFiniteReported) {
          this.gateNonFiniteReported = true;
          this.onEvent?.("gateNonFinite", String(nonFinite));
        }
      }
      this.chainHealth.observeGate(now, {
        open: this.gateOpen,
        rms: data.rms,
        threshold: data.threshold,
        prob: this.vadActive ? this.speechProb : undefined,
        nonFinite,
      });
      this.checkChainHealth(now);
      this.emitStatus();
    };
  }

  /**
   * The voice reaches the mic but never leaves the chain (voiceChainHealth.ts):
   * do what leaving and rejoining the room did on 30/11, without the person
   * noticing — rebuild the suppressor, the gate and the gains in place. The
   * published track stays the same, so nothing is renegotiated.
   */
  private checkChainHealth(now: number) {
    if (
      this.engine !== "deepfilter" ||
      this.rebuildingChain ||
      this.degrading
    ) {
      return;
    }
    const verdict = this.chainHealth.check(now);
    if (!verdict) return;
    console.warn("[voice] chain stuck", verdict.reason, verdict.detail);
    this.onEvent?.(
      "voiceChainStuck",
      `${verdict.reason} ${verdict.detail}${verdict.heal ? "" : " (no rebuild: limit reached)"}`,
    );
    if (verdict.heal) void this.rebuildChain(verdict.reason, now);
  }

  private async rebuildChain(reason: ChainStuckReason, now: number) {
    const context = this.destinationNode?.context as AudioContext | undefined;
    if (!context || !this.sourceNode) return;
    this.rebuildingChain = true;
    this.chainHealth.healed(now);
    try {
      // The suppressor may be the piece that broke: give this context a new
      // one instead of reusing the cached node.
      if (
        this.deepFilterNode &&
        deepFilterNodes.get(context) === this.deepFilterNode
      ) {
        deepFilterNodes.delete(context);
      }
      await this.wireGraph(context);
      this.onEvent?.("voiceChainRebuilt", `${reason} engine=${this.engine}`);
    } catch (error) {
      console.warn("[voice] chain rebuild failed", error);
      this.onEvent?.(
        "voiceChainRebuilt",
        `${reason} failed: ${errorMessage(error)}`,
      );
    } finally {
      this.rebuildingChain = false;
      this.emitStatus();
    }
  }

  /**
   * Per-second frame timing from the patched worklet. Three slow seconds in a
   * row means the CPU cannot run the model in real time right now; rewire to
   * RNNoise instead of letting the voice chop.
   *
   * The same port reports a model that failed to load. That worklet only
   * passes audio through, so it is dropped from the per-context cache (a
   * later graph must not reuse it) and RNNoise takes over.
   */
  private listenToDeepFilterStats(
    node: AudioWorkletNode,
    context: AudioContext,
  ) {
    const health = new DeepFilterHealth();
    this.deepFilterHealth = health;
    node.port.onmessage = (event: MessageEvent) => {
      if (isDeepFilterInitError(event.data)) {
        if (deepFilterNodes.get(context) === node) {
          deepFilterNodes.delete(context);
        }
        if (this.engine !== "deepfilter" || this.deepFilterNode !== node) {
          return;
        }
        if (!this.degrading) {
          void this.degradeToRnnoise(context, {
            kind: "init-failed",
            message: event.data.message,
          });
        }
        return;
      }
      if (!isDeepFilterStats(event.data)) return;
      if (this.engine !== "deepfilter" || this.deepFilterNode !== node) return;
      const overloaded = health.observe(event.data);
      this.emitStatus();
      if (overloaded && !this.degrading) {
        void this.degradeToRnnoise(context, {
          kind: "overloaded",
          maxMs: event.data.maxMs,
        });
      }
    };
  }

  private async degradeToRnnoise(
    context: AudioContext,
    cause:
      | { kind: "overloaded"; maxMs: number }
      | { kind: "init-failed"; message: string },
  ) {
    this.degrading = true;
    const token = ++this.graphToken;
    try {
      await RNNoiseNode.loadModule(
        context,
        CONFIGURATION.RNNOISE_WORKLET_CDN_URL,
      );
      if (token !== this.graphToken || !this.sourceNode || !this.gainNode)
        return;
      this.disconnectNoiseGraph();
      if (cause.kind === "overloaded") {
        this.deepFilterOverloaded = true;
      } else {
        this.deepFilterInitFailed = true;
      }
      this.connectRnnoise(context);
      this.lastError =
        cause.kind === "overloaded"
          ? `DeepFilterNet fell behind real time (slowest frame ${cause.maxMs} ms); using RNNoise for this call`
          : `DeepFilterNet could not load its model (${cause.message}); using RNNoise for this call`;
      console.warn("[voice]", this.lastError);
    } catch (error) {
      // Keep DeepFilter running rather than dropping to no suppression.
      console.warn(
        "[voice] RNNoise fallback failed; staying on DeepFilter",
        error,
      );
    } finally {
      this.degrading = false;
      this.emitStatus();
    }
  }

  private emitStatus() {
    this.onStatus?.();
  }

  async init(opts: AudioProcessorOptions): Promise<void> {
    if (opts.audioContext) {
      await RNNoiseNode.loadModule(
        opts.audioContext,
        CONFIGURATION.RNNOISE_WORKLET_CDN_URL,
      );
    }
    return this.build(opts);
  }

  async restart(opts: AudioProcessorOptions): Promise<void> {
    return this.build(opts);
  }

  async destroy(): Promise<void> {
    this.disposeSolidjsContext();
    this.watchSource(undefined);
    this.watchContext(undefined);
    this.livekitContext = undefined;
    this.sourceTrack = undefined;
    await this.teardown();
    if (this.dfContext) {
      // Back to the pool, not closed: the next room reuses its warm worklet.
      const ctx = this.dfContext;
      this.dfContext = undefined;
      dfContexts.release(ctx);
    }
    this.deepFilterNode = undefined;
    this.deepFilterCore = undefined;
    this.engine = "bypass";
    this.emitStatus();
  }

  private disconnectNoiseGraph() {
    // A new chain is judged only on what it does from its first sample.
    this.chainHealth.reset();
    this.gateNonFiniteReported = false;
    this.gateInputPeak.clear();
    this.stopVad();
    if (this.gateNode) {
      this.gateNode.port.onmessage = null;
    }
    // The DeepFilter node outlives this processor (shared context); only its
    // current owner may unhook it.
    const ownsDeepFilter =
      !!this.deepFilterNode &&
      deepFilterOwners.get(this.deepFilterNode) === this;
    if (this.deepFilterNode && ownsDeepFilter) {
      this.deepFilterNode.port.onmessage = null;
      deepFilterOwners.delete(this.deepFilterNode);
    }
    this.deepFilterHealth = undefined;
    this.stopNoiseFloorTracking();
    this.deepFilterAttenDb = undefined;
    this.noiseFloorDb = undefined;
    this.compressorNode?.disconnect();
    if (ownsDeepFilter) {
      this.deepFilterNode?.disconnect();
    } else if (this.deepFilterNode && this.gateNode) {
      // Not ours any more: cut only our own edge out of it.
      try {
        this.deepFilterNode.disconnect(this.gateNode);
      } catch {
        // that edge was already gone
      }
    }
    this.gateNode?.disconnect();
    this.noiseSuppressionNode?.disconnect();
    this.preGainNode?.disconnect();
    this.preGainNode = undefined;
    // The normalizer and its gain survive a rewire (RNNoise fallback, gate
    // toggle): the next chain starts at the level this one reached.
    this.highpassNode?.disconnect();
    this.sourceNode?.disconnect();
    this.compressorNode = undefined;
    this.gateNode = undefined;
    this.lastRms = undefined;
    this.gateOpen = false;
    this.gateOpenThreshold = undefined;
    this.noiseSuppressionNode = undefined;
    this.highpassNode = undefined;
  }

  private connectMlChain(
    nsNode: AudioNode,
    context: AudioContext,
    gate?: AudioNode,
  ) {
    this.highpassNode = context.createBiquadFilter();
    this.highpassNode.type = "highpass";
    this.highpassNode.frequency.value = 50;
    this.highpassNode.Q.value = Math.SQRT1_2;
    // Head of the chain: downmix a stereo capture to mono before any
    // suppressor sees it (they only process channel 0).
    forceMono(this.highpassNode);

    this.compressorNode = context.createDynamicsCompressor();
    this.compressorNode.threshold.value = -3;
    this.compressorNode.knee.value = 0;
    this.compressorNode.ratio.value = 20;
    this.compressorNode.attack.value = 0.003;
    this.compressorNode.release.value = 0.05;

    // Make-up gain sits after the highpass (the noise-floor tap reads the
    // highpass output, i.e. the level BEFORE this gain) and before the
    // suppressor, which needs nominal levels to keep quiet speech.
    this.preGainNode = context.createGain();
    this.preGainNode.gain.value = 10 ** (this.preGainDb / 20);
    forceMono(this.preGainNode);

    this.sourceNode!.connect(this.highpassNode);
    this.highpassNode.connect(this.preGainNode);
    this.preGainNode.connect(nsNode);
    if (gate) {
      nsNode.connect(gate);
      gate.connect(this.compressorNode);
    } else {
      nsNode.connect(this.compressorNode);
    }
    this.compressorNode.connect(this.gainNode!);
  }

  private connectRnnoise(context: AudioContext) {
    this.noiseSuppressionNode = new RNNoiseNode(context);
    this.connectMlChain(this.noiseSuppressionNode, context);
    this.engine = "rnnoise";
    // The normalizer runs on RNNoise too (it measures its own floor).
    this.startNoiseFloorTracking(context, this.highpassNode!);
  }

  private connectBypass() {
    this.sourceNode!.connect(this.gainNode!);
  }

  private async ensureDfContext(): Promise<AudioContext> {
    if (this.dfContext && this.dfContext.state !== "closed") {
      if (this.dfContext.state === "suspended") {
        await this.dfContext.resume().catch(() => undefined);
      }
      return this.dfContext;
    }
    // Held once per processor; destroy() gives it back.
    this.dfContext = await dfContexts.acquire();
    return this.dfContext;
  }

  private async ensureDeepFilterNode(
    context: AudioContext,
  ): Promise<AudioWorkletNode> {
    const cached = deepFilterNodes.get(context);
    if (cached) {
      // A previous processor built it (same shared context). Strength goes
      // through the core, which this instance has not seen yet.
      this.deepFilterCore = await getDeepFilterCore();
      this.deepFilterNode = cached;
      return cached;
    }
    const core = await getDeepFilterCore();
    this.deepFilterCore = core;
    const worklet = context.audioWorklet;
    const addModule = worklet.addModule.bind(worklet);
    worklet.addModule = (moduleURL: string | URL, options?: WorkletOptions) =>
      deepFilterModuleContexts.has(context)
        ? Promise.resolve()
        : addPatchedDeepFilterModule(addModule, moduleURL, options);
    try {
      const node = await core.createAudioWorkletNode(context);
      deepFilterModuleContexts.add(context);
      // The worklet copies channel 0 to every output channel; keep it at one
      // so the rest of the chain never widens again.
      forceMono(node);
      deepFilterNodes.set(context, node);
      this.deepFilterNode = node;
      return node;
    } finally {
      worklet.addModule = addModule;
    }
  }

  private async openGraph(
    context: AudioContext,
    track: MediaStreamTrack,
  ): Promise<void> {
    this.sourceNode = context.createMediaStreamSource(new MediaStream([track]));
    this.gainNode = context.createGain();
    this.gainNode.gain.value = this.settings.inputVolume;
    // Bypass / browser modes connect source -> gain directly, so the gain
    // node is the mono point there. The destination defaults to 2 channels,
    // which is what LiveKit reads as a stereo input.
    forceMono(this.gainNode);
    this.destinationNode = context.createMediaStreamDestination();
    this.destinationNode.channelCount = 1;

    // The meter sits between the chain and what LiveKit publishes, so it sees
    // exactly the samples that go on the wire. If it cannot be created the
    // chain still works — a missing measurement must never cost audio.
    try {
      this.meterNode = await ensureProductionMeterNode(context);
      this.listenToProduction(this.meterNode);
      this.gainNode.connect(this.meterNode);
      this.meterNode.connect(this.destinationNode);
    } catch (error) {
      console.warn("[voice] production meter unavailable", error);
      this.meterNode = undefined;
      this.gainNode.connect(this.destinationNode);
    }

    this.processedTrack = this.destinationNode.stream.getAudioTracks()[0];
  }

  /**
   * Digital silence leaving the chain is the signal the receiver sees as
   * concealment: Web Audio renders zeros when the source underfeeds it, Opus
   * DTX then stops sending, and the far end invents audio to cover the gap.
   */
  private listenToProduction(node: AudioWorkletNode) {
    node.port.onmessage = (event: MessageEvent) => {
      if (!isProductionStats(event.data)) return;
      if (this.meterNode !== node) return;
      this.lastProduction = event.data;
      this.trackRenderClock(event.data, node.context.sampleRate);
      this.emitStatus();
    };
  }

  /**
   * Call-report events for a chain that stops rendering in real time, which
   * contextKeepAlive is there to make impossible. Three windows in a row, so
   * one late quantum is not an episode.
   */
  private trackRenderClock(stats: ProductionStats, sampleRate: number) {
    const clock = renderClock(stats, sampleRate);
    if (!clock) return;
    if (clock.ratio < RENDER_CLOCK_RATIO_BAD) {
      this.slowClockWindows += 1;
      if (this.slowClockWindows === 3 && !this.clockSlow) {
        this.clockSlow = true;
        this.onEvent?.(
          "micClockSlow",
          `${Math.round(clock.ratio * 100)}% gap ${clock.maxGapMs}ms`,
        );
      }
      return;
    }
    this.slowClockWindows = 0;
    if (this.clockSlow) {
      this.clockSlow = false;
      this.onEvent?.("micClockRecovered");
    }
  }

  private async wireGraph(context: AudioContext): Promise<void> {
    const token = ++this.graphToken;
    const mode = this.settings.noiseSupression;
    this.disconnectNoiseGraph();

    if (!this.sourceNode || !this.gainNode) return;

    if (mode === "browser") {
      this.connectBypass();
      this.engine = "browser-ns";
      this.lastError = undefined;
      return;
    }

    if (mode === "disabled") {
      this.connectBypass();
      this.engine = "bypass";
      this.lastError = undefined;
      return;
    }

    if (
      mode === "advanced" &&
      (this.deepFilterOverloaded || this.deepFilterInitFailed)
    ) {
      // Already proven too slow (or unable to load) during this call; do not
      // retry on rewire.
      // `context` may be the 48 kHz DeepFilter context, which never saw
      // RNNoise's worklet; addModule with the same URL is idempotent.
      await RNNoiseNode.loadModule(
        context,
        CONFIGURATION.RNNOISE_WORKLET_CDN_URL,
      );
      if (token !== this.graphToken) return;
      this.connectRnnoise(context);
      return;
    }

    if (mode === "advanced" && canUseDeepFilter()) {
      try {
        const node = await this.ensureDeepFilterNode(context);
        const gate = await ensureRmsGateNode(context);
        if (token !== this.graphToken) return;
        if (this.settings.noiseSupression !== "advanced") return;
        this.gateNode = gate;
        this.listenToGate(gate);
        deepFilterOwners.set(node, this);
        this.listenToDeepFilterStats(node, context);
        this.applyGateSettings();
        this.connectMlChain(node, context, gate);
        this.engine = "deepfilter";
        this.lastError = undefined;
        this.startVad(gate, token);
        // Pre-filter tap for the auto preset; applies the initial atten_lim.
        this.startNoiseFloorTracking(context, this.highpassNode!);
        this.applyDeepFilterStrength();
        return;
      } catch (error) {
        this.lastError = errorMessage(error);
        console.warn("DeepFilterNet3 failed; staying on RNNoise", error);
      }
    } else if (mode === "advanced") {
      this.lastError = "device cannot run DeepFilterNet; using RNNoise";
    } else {
      this.lastError = undefined;
    }

    // RNNoise runs in the same context as the rest of the chain (the pooled
    // one, see build); addModule with the same URL is idempotent.
    try {
      await RNNoiseNode.loadModule(
        context,
        CONFIGURATION.RNNOISE_WORKLET_CDN_URL,
      );
    } catch (error) {
      this.lastError = `RNNoise could not load (${errorMessage(error)}); no noise suppression`;
      console.warn("[voice]", this.lastError);
      if (token !== this.graphToken) return;
      this.connectBypass();
      this.engine = "bypass";
      return;
    }
    if (token !== this.graphToken) return;
    this.connectRnnoise(context);
  }

  private async build(opts: AudioProcessorOptions): Promise<void> {
    await this.teardown();
    this.sourceTrack = opts.track;
    if (opts.audioContext) {
      this.livekitContext = opts.audioContext;
    }
    if (!this.sourceTrack) return;

    this.watchSource(this.sourceTrack);

    // Every mode renders in the pooled 48 kHz context, never in the Room's:
    // LiveKit closes its context when the Room disconnects, and the chain (the
    // published track with it) has to outlive the Room when the person moves
    // to another room of the Espaço (see Voice.parkMicrophone).
    let context: AudioContext | undefined;
    try {
      context = await this.ensureDfContext();
    } catch (error) {
      this.lastError = errorMessage(error);
      console.warn("[voice] 48 kHz context failed; using the Room's", error);
      context = this.livekitContext;
    }
    if (!context) return;
    // The chain is clocked by this context; it must stay on a real device
    // (see contextKeepAlive for the call that showed what happens otherwise).
    keepContextOnDevice(context);
    this.watchContext(context);

    await this.openGraph(context, this.sourceTrack);
    await this.wireGraph(context);
    this.watchMuted(context);
    this.emitStatus();
  }

  /**
   * "Você está mutado" (speakingWhileMuted.ts). LiveKit's mute disables the
   * capture this chain reads, so while muted the chain only sees zeros. Then,
   * and only then, a private clone of the capture feeds an analyser nobody
   * hears; its level never leaves the device. With the mic open there is no
   * clone and no extra node: the chain is exactly what it was before. Unmuting
   * stops the clone, so it never holds the device when the mic heal
   * (healMicrophone) needs to reopen it.
   */
  private watchMuted(context: AudioContext) {
    this.mutedProbeContext = context;
    this.mutedProbeFailed = false;
    this.mutedProbeTimer ??= setInterval(
      () => this.tickMutedProbe(),
      SWM_TICK_MS,
    );
  }

  private tickMutedProbe() {
    const source = this.sourceTrack;
    const context = this.mutedProbeContext;
    // The published capture enabled = not muted (or gone): no probe at all.
    if (
      !source ||
      !context ||
      source.readyState !== "live" ||
      source.enabled ||
      context.state === "closed"
    ) {
      this.closeMutedProbe();
      return;
    }
    const probe = this.mutedProbe ?? this.openMutedProbe(context, source);
    if (!probe || probe.track.muted) return;
    probe.analyser.getFloatTimeDomainData(probe.buf);
    let sum = 0;
    for (const x of probe.buf) sum += x * x;
    const rms = Math.sqrt(sum / probe.buf.length);
    const db = rms > 0 ? 20 * Math.log10(rms) : -Infinity;
    if (this.speakingWhileMuted.update(db)) {
      this.onEvent?.("speakingWhileMuted");
    }
  }

  private openMutedProbe(context: AudioContext, track: MediaStreamTrack) {
    if (this.mutedProbeFailed || typeof track.clone !== "function") return;
    let clone: MediaStreamTrack | undefined;
    try {
      clone = track.clone();
      clone.enabled = true;
      const source = context.createMediaStreamSource(new MediaStream([clone]));
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);
      this.speakingWhileMuted.reset();
      this.mutedProbe = {
        track: clone,
        source,
        analyser,
        buf: new Float32Array(analyser.fftSize),
      };
      return this.mutedProbe;
    } catch (error) {
      console.warn("[voice] speaking-while-muted probe unavailable", error);
      clone?.stop();
      this.mutedProbeFailed = true;
      return undefined;
    }
  }

  private closeMutedProbe() {
    const probe = this.mutedProbe;
    if (!probe) return;
    this.mutedProbe = undefined;
    probe.source.disconnect();
    probe.track.stop();
    this.speakingWhileMuted.reset();
  }

  private stopMutedWatch() {
    clearInterval(this.mutedProbeTimer);
    this.mutedProbeTimer = undefined;
    this.mutedProbeContext = undefined;
    this.closeMutedProbe();
  }

  private async teardown() {
    this.stopMutedWatch();
    this.disconnectNoiseGraph();
    this.gainNode?.disconnect();
    if (this.meterNode) {
      this.meterNode.port.onmessage = null;
      this.meterNode.disconnect();
      this.meterNode = undefined;
    }
    this.lastProduction = undefined;
    this.slowClockWindows = 0;
    this.clockSlow = false;
    this.destinationNode?.disconnect();
    this.sourceNode = undefined;
    this.gainNode = undefined;
    this.destinationNode = undefined;
    this.processedTrack = undefined;
  }
}
