/**
 * Keeps the microphone chain's AudioContext on a real audio device.
 *
 * The chain never plays anything: it ends in a MediaStreamAudioDestinationNode
 * and the context's own destination only ever sees digital silence. Chromium
 * watches for exactly that. After 30 s of silence at the destination it pauses
 * the device and drives the graph from a fake sink instead, a 10 ms timer on a
 * thread-pool thread (media::SilentSinkSuspender, media::FakeAudioWorker).
 * A graph with a MediaStreamAudioDestinationNode is meant to be exempt, but in
 * Chromium 138 (Electron 37) the exemption is forgotten whenever the sink is
 * restarted: suspend()/resume(), the default output device changing, the first
 * addModule() on a running context. Upstream fixed it in September 2026
 * (b7daad63, re-applying the flag in InitializeSink); what we ship has not.
 *
 * On the fake sink the published voice is clocked by that timer. Windows 11
 * stops honouring timer resolution for an app whose window is covered or
 * minimised and silent, the 10 ms timer lands on the 15.625 ms system tick,
 * and FakeAudioWorker renders one 480-frame buffer per wake-up and skips the
 * intervals it missed: 64 x 480 = 30720 frames a second instead of 48000. A
 * third of the captured voice is dropped before the chain, packets leave at
 * two thirds of real time and every listener's jitter buffer stretches past a
 * second. Measured on a real call on 30/11/2026 (muchat/docs/voz/13): RTP
 * clock at 30.7-32.2 kHz in LiveKit, zero packet loss, 1050 ms of jitter
 * buffer on the listener for that one speaker.
 *
 * The suspender only leaves the device while the destination is silent, so
 * the context is given something that is not: a constant at -100 dBFS. It is
 * inaudible, it reaches the context's destination only (never the published
 * track), and it costs one node. This is the workaround in crbug 1157478.
 */

/** -100 dBFS: far below any converter's noise floor, and not zero. */
export const KEEP_ALIVE_LEVEL = 1e-5;

/** The slice of AudioContext this needs (tests pass a fake). */
export interface KeepAliveContext {
  readonly destination: unknown;
  createConstantSource(): {
    offset: { value: number };
    connect(destination: unknown): unknown;
    start(): void;
  };
}

const kept = new WeakSet<object>();

/**
 * Idempotent per context. Returns false when the context cannot take the
 * source; the chain still works, it just is not protected.
 */
export function keepContextOnDevice(context: KeepAliveContext): boolean {
  if (kept.has(context)) return true;
  try {
    const source = context.createConstantSource();
    source.offset.value = KEEP_ALIVE_LEVEL;
    source.connect(context.destination);
    source.start();
    kept.add(context);
    return true;
  } catch (error) {
    console.warn(
      "[voice] could not keep the audio context on its device",
      error,
    );
    return false;
  }
}

export function isKeptOnDevice(context: object): boolean {
  return kept.has(context);
}
