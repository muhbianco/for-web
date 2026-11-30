import type { CallStatsSnapshot, ParticipantCallStats } from "./callStats";

/**
 * Turns the raw call stats into one sentence a person can act on.
 *
 * The whole point of the diagnostics work is that "the voice is chopping" has
 * several different causes that look identical to the ear:
 *
 *   local-cpu        this machine cannot encode/decode/denoise fast enough
 *   local-origin     our own DSP chain is emitting silence (gate / glitches),
 *                    so the gaps leave this machine already in the signal
 *   local-clock      our microphone chain renders slower than real time: the
 *                    voice leaves this machine chopped and late for everyone
 *   remote-source    one peer's audio leaves *their* machine late: nothing was
 *                    lost on the wire, yet our buffer has to stretch and grow
 *   local-uplink     our upload is losing packets
 *   local-downlink   our download is losing packets (everyone sounds bad)
 *   local-playout    packets arrive fine (no loss, low jitter) but our decoder
 *                    still conceals / time-stretches: the problem is at the
 *                    destination (playout starving, clock, busy audio thread)
 *   remote-network   one specific peer's connection is bad (only they do)
 *
 * Downlink and remote are told apart by counting how many peers are affected:
 * one bad peer out of several is their problem, everyone bad at once is ours.
 */

/**
 * Audio removed per second before it is audible as "sped up speech". 20 ms/s
 * is 2% time compression; below that NetEQ is just doing its job.
 */
export const ACCELERATED_MS_PER_SEC_BAD = 20;

/** Audio invented per second to paper over loss, excluding silence. */
export const CONCEALED_MS_PER_SEC_BAD = 20;

/** Packet loss where Opus + RED stops being able to hide the gaps. */
export const LOSS_PCT_BAD = 3;

/** Jitter that forces the buffer to grow enough to be heard. */
export const JITTER_MS_BAD = 30;

/**
 * Share of late DSP frames that means this machine is the bottleneck. Kept as
 * its own constant rather than imported from deepFilterHealth so this module
 * has no runtime imports and can be unit tested under `node --test`; it is
 * deliberately the same value as DF_SLOW_RATIO there.
 */
export const DSP_SLOW_RATIO_BAD = 0.25;

/**
 * Digital silence leaving our own chain, per second of call, while the gate
 * says someone is talking. The production meter counts zeros at the point
 * LiveKit publishes; 20 ms/s of them during speech is already audible as a
 * missing syllable per minute of talk.
 */
export const SILENT_MS_PER_SEC_BAD = 20;

/**
 * Share of real time below which our own mic chain is not keeping up with the
 * microphone. Same value as productionMeterProcessor.RENDER_CLOCK_RATIO_BAD,
 * repeated here so this module stays import-free.
 */
export const RENDER_CLOCK_RATIO_BAD = 0.93;

/**
 * Audio NetEQ had to *insert* per second to wait for packets that were not
 * there yet. Loss makes it conceal; stretching means the packets do arrive,
 * just later than their own timestamps say: the sender is behind.
 */
export const DECELERATED_MS_PER_SEC_BAD = 20;

/**
 * A jitter buffer this deep with a clean network is the scar of a sender that
 * fell behind: the 30/11/2026 call sat at ~1050 ms for minutes on one peer
 * while another, same network, stayed at 36 ms.
 */
export const JITTER_BUFFER_MS_BAD = 250;

/**
 * Packets a 2 s window needs before a verdict means anything. Continuous
 * speech is ~50 packets/s; DTX during silence drops to a couple of
 * comfort-noise packets a second. Below this the window is silence, every
 * rate reads zero, and "healthy" would be a lie — which is exactly what the
 * panel said the first time it was pointed at a real problem.
 */
export const MIN_PACKETS_FOR_VERDICT = 25;

export type CallVerdictKind =
  | "waiting"
  | "no-data"
  | "ok"
  | "local-cpu"
  | "local-origin"
  | "local-clock"
  | "local-uplink"
  | "local-downlink"
  | "local-playout"
  | "remote-source"
  | "remote-network";

export interface CallVerdict {
  kind: CallVerdictKind;
  /** Whose connection it is, when the problem belongs to one peer. */
  who?: string;
  /** The measurement behind the verdict, so the UI can show its evidence. */
  detail?: string;
}

/** The slice of the DSP status this module needs. */
export interface DspHealth {
  deepFilterSlowRatio?: number;
  deepFilterOverloaded?: boolean;
  /** Digital silence the local chain emitted (ms/s), from the production meter. */
  silentMsPerSec?: number;
  /** True while the local gate is open (someone is talking into the mic). */
  gateOpen?: boolean;
  /** Audio the local mic chain rendered per wall second (1 = real time). */
  renderClockRatio?: number;
}

/**
 * The stream arrives complete but behind its own clock: no loss to speak of,
 * yet the decoder is stretching audio or holding a very deep buffer. Packet
 * loss and network jitter look different (concealment, a high jitter figure);
 * this is what a sender whose audio source stalls or runs slow looks like
 * from the receiving end.
 */
export function senderIsLate(participant: ParticipantCallStats): boolean {
  const audio = participant.audio;
  if (!audio) return false;
  if ((audio.lossPct ?? 0) >= LOSS_PCT_BAD) return false;
  return (
    (audio.deceleratedMsPerSec ?? 0) >= DECELERATED_MS_PER_SEC_BAD ||
    (audio.jitterBufferMs ?? 0) >= JITTER_BUFFER_MS_BAD
  );
}

/** True when this peer's inbound audio is visibly suffering. */
export function audioIsSuffering(participant: ParticipantCallStats): boolean {
  const audio = participant.audio;
  if (!audio) return false;
  return (
    (audio.acceleratedMsPerSec ?? 0) >= ACCELERATED_MS_PER_SEC_BAD ||
    (audio.concealedMsPerSec ?? 0) >= CONCEALED_MS_PER_SEC_BAD ||
    (audio.lossPct ?? 0) >= LOSS_PCT_BAD ||
    (audio.jitterMs ?? 0) >= JITTER_MS_BAD ||
    senderIsLate(participant)
  );
}

/**
 * Suffering with a clean network: no loss, low jitter, yet the decoder is
 * concealing or time-stretching. That cannot be the network's doing.
 */
export function sufferingWithCleanNetwork(
  participant: ParticipantCallStats,
): boolean {
  const audio = participant.audio;
  if (!audio) return false;
  const cleanNetwork =
    (audio.lossPct ?? 0) < LOSS_PCT_BAD &&
    (audio.jitterMs ?? 0) < JITTER_MS_BAD;
  const degraded =
    (audio.acceleratedMsPerSec ?? 0) >= ACCELERATED_MS_PER_SEC_BAD ||
    (audio.concealedMsPerSec ?? 0) >= CONCEALED_MS_PER_SEC_BAD;
  return cleanNetwork && degraded;
}

/** How bad, so we can name the worst offender rather than an arbitrary one. */
function sufferingScore(participant: ParticipantCallStats): number {
  const audio = participant.audio;
  if (!audio) return 0;
  return (
    (audio.acceleratedMsPerSec ?? 0) +
    (audio.concealedMsPerSec ?? 0) +
    (audio.lossPct ?? 0) * 10 +
    (audio.jitterMs ?? 0) +
    (audio.deceleratedMsPerSec ?? 0) +
    (audio.jitterBufferMs ?? 0) / 10
  );
}

function describe(participant: ParticipantCallStats): string {
  const audio = participant.audio;
  if (!audio) return "";
  const parts: string[] = [];
  if ((audio.acceleratedMsPerSec ?? 0) >= ACCELERATED_MS_PER_SEC_BAD) {
    parts.push(`${audio.acceleratedMsPerSec} ms/s acelerado`);
  }
  if ((audio.concealedMsPerSec ?? 0) >= CONCEALED_MS_PER_SEC_BAD) {
    parts.push(`${audio.concealedMsPerSec} ms/s reconstruído`);
  }
  if ((audio.lossPct ?? 0) >= LOSS_PCT_BAD) {
    parts.push(`${audio.lossPct}% de perda`);
  }
  if ((audio.jitterMs ?? 0) >= JITTER_MS_BAD) {
    parts.push(`${audio.jitterMs} ms de jitter`);
  }
  if ((audio.deceleratedMsPerSec ?? 0) >= DECELERATED_MS_PER_SEC_BAD) {
    parts.push(`${audio.deceleratedMsPerSec} ms/s esticado`);
  }
  if ((audio.jitterBufferMs ?? 0) >= JITTER_BUFFER_MS_BAD) {
    parts.push(`${audio.jitterBufferMs} ms de buffer`);
  }
  return parts.join(", ");
}

export function diagnoseCall(
  stats: CallStatsSnapshot,
  dsp?: DspHealth,
): CallVerdict {
  if (!stats.inCall || !stats.updatedAt) return { kind: "waiting" };

  // CPU first: a saturated machine also produces loss-like symptoms, so
  // blaming the network while the encoder is screaming "cpu" is wrong.
  const cpuLimited = stats.self.video.find((v) => v.limitedBy === "cpu");
  if (cpuLimited) {
    return {
      kind: "local-cpu",
      detail: `o encoder de ${cpuLimited.source === "camera" ? "câmera" : "tela"} está limitado por CPU`,
    };
  }
  if (dsp?.deepFilterOverloaded) {
    return {
      kind: "local-cpu",
      detail: "o filtro de ruído não acompanhou e caiu para o RNNoise",
    };
  }
  if ((dsp?.deepFilterSlowRatio ?? 0) >= DSP_SLOW_RATIO_BAD) {
    const pct = Math.round((dsp?.deepFilterSlowRatio ?? 0) * 100);
    return {
      kind: "local-cpu",
      detail: `${pct}% dos quadros de áudio estão atrasados`,
    };
  }
  // Our own chain is not rendering in real time: whatever we say leaves
  // chopped and behind, and no network number will ever show it.
  if (
    dsp?.renderClockRatio !== undefined &&
    dsp.renderClockRatio < RENDER_CLOCK_RATIO_BAD
  ) {
    const pct = Math.round(dsp.renderClockRatio * 100);
    return {
      kind: "local-clock",
      detail: `o áudio do seu microfone está sendo processado a ${pct}% do tempo real`,
    };
  }
  // Our own chain is handing LiveKit silence while the gate says we are
  // talking: the gaps are made here, before any network is involved.
  if (
    dsp?.gateOpen === true &&
    (dsp.silentMsPerSec ?? 0) >= SILENT_MS_PER_SEC_BAD
  ) {
    return {
      kind: "local-origin",
      detail: `${dsp.silentMsPerSec} ms/s de silêncio saindo do seu microfone processado`,
    };
  }

  const uplinkLoss = stats.self.audio?.lossPct ?? 0;
  const bandwidthLimited = stats.self.video.find(
    (v) => v.limitedBy === "bandwidth",
  );
  if (uplinkLoss >= LOSS_PCT_BAD) {
    return {
      kind: "local-uplink",
      detail: `${uplinkLoss}% do seu áudio não está chegando`,
    };
  }
  if (bandwidthLimited) {
    return {
      kind: "local-uplink",
      detail: "o vídeo está sendo limitado pela sua banda de subida",
    };
  }

  // Only windows with real speech in them can support a verdict about audio.
  const withAudio = stats.participants.filter(
    (p) => (p.audio?.packetsInWindow ?? 0) >= MIN_PACKETS_FOR_VERDICT,
  );
  if (!withAudio.length) {
    return {
      kind: "no-data",
      detail: "ninguém falou nesta janela de medição",
    };
  }

  const suffering = withAudio.filter(audioIsSuffering);
  if (!suffering.length) return { kind: "ok" };

  const worst = suffering.reduce((best, p) =>
    sufferingScore(p) > sufferingScore(best) ? p : best,
  );

  // Everyone at once is far more likely to be our own download than every
  // peer having gone bad simultaneously. If the network numbers are clean for
  // all of them, it is not the download either: it is our playout.
  if (withAudio.length > 1 && suffering.length === withAudio.length) {
    if (suffering.every(sufferingWithCleanNetwork)) {
      return { kind: "local-playout", detail: describe(worst) };
    }
    return { kind: "local-downlink", detail: describe(worst) };
  }

  // Late, not lost: the packets of this one peer come in behind their own
  // timestamps. Our playout cannot cause that (a starving playout makes the
  // buffer shrink, not stretch), and a shared download would hit everyone.
  if (senderIsLate(worst)) {
    return { kind: "remote-source", who: worst.name, detail: describe(worst) };
  }

  // A single peer with clean network numbers but concealment on our side is
  // still us, not them: nothing was lost or late on the wire.
  if (withAudio.length === 1 && sufferingWithCleanNetwork(worst)) {
    return { kind: "local-playout", detail: describe(worst) };
  }

  return { kind: "remote-network", who: worst.name, detail: describe(worst) };
}
