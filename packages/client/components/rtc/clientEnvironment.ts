import type { ClientEnvironment } from "./callRecorder";

/**
 * The machine state a call ran on, for the call report.
 *
 * The microphone chain is clocked by its AudioContext. On 30/11/2026 a real
 * call showed that clock running at two thirds of real time for minutes on
 * one machine and never on another, with the same build. What differs is the
 * machine: OS build (Windows 11 stops honouring timer resolution for windows
 * that are covered or silent), power source (on battery Chromium gives up
 * high-resolution timers) and the audio devices in use (Bluetooth and virtual
 * devices are paced by software, not by a sound card). This reads exactly
 * those facts, once per call, so the next report says which one it is.
 *
 * Every read is optional and failure-proof: no API here may delay or break a
 * call, and none of them prompts the user.
 */

type UaData = {
  getHighEntropyValues?: (
    hints: string[],
  ) => Promise<{ platformVersion?: string; architecture?: string }>;
};

type BatteryLike = { charging: boolean; level: number };

export interface EnvironmentSources {
  navigator?: Navigator & {
    userAgentData?: UaData;
    deviceMemory?: number;
    getBattery?: () => Promise<BatteryLike>;
  };
  /** deviceId the app is capturing from / playing to, when it knows. */
  inputDeviceId?: string;
  outputDeviceId?: string;
}

function labelOf(
  devices: MediaDeviceInfo[],
  kind: MediaDeviceKind,
  wantedId: string | undefined,
): string | undefined {
  const ofKind = devices.filter((d) => d.kind === kind);
  const chosen =
    ofKind.find((d) => wantedId && d.deviceId === wantedId) ??
    ofKind.find((d) => d.deviceId === "default") ??
    ofKind[0];
  return chosen?.label || undefined;
}

export async function collectClientEnvironment(
  sources: EnvironmentSources = {},
): Promise<Partial<ClientEnvironment>> {
  const nav =
    sources.navigator ??
    (typeof navigator === "undefined"
      ? undefined
      : (navigator as EnvironmentSources["navigator"]));
  if (!nav) return {};

  const environment: Partial<ClientEnvironment> = {
    hardwareConcurrency: nav.hardwareConcurrency,
    deviceMemoryGb: nav.deviceMemory,
  };

  await Promise.all([
    (async () => {
      const ua = await nav.userAgentData?.getHighEntropyValues?.([
        "platformVersion",
        "architecture",
      ]);
      environment.platformVersion = ua?.platformVersion;
      environment.architecture = ua?.architecture;
    })().catch(() => undefined),
    (async () => {
      const battery = await nav.getBattery?.();
      if (battery) {
        environment.battery = {
          charging: battery.charging,
          level: Math.round(battery.level * 100) / 100,
        };
      }
    })().catch(() => undefined),
    (async () => {
      const devices = await nav.mediaDevices?.enumerateDevices?.();
      if (!devices) return;
      environment.audioInput = labelOf(
        devices,
        "audioinput",
        sources.inputDeviceId,
      );
      environment.audioOutput = labelOf(
        devices,
        "audiooutput",
        sources.outputDeviceId,
      );
      environment.audioInputs = devices.filter(
        (d) => d.kind === "audioinput",
      ).length;
      environment.audioOutputs = devices.filter(
        (d) => d.kind === "audiooutput",
      ).length;
    })().catch(() => undefined),
  ]);

  return environment;
}
