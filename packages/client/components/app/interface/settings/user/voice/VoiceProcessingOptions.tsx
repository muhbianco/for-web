import { Trans, useLingui } from "@lingui/solid/macro";
import { For, JSX, Show } from "solid-js";
import { styled } from "styled-system/jsx";

import { useVoice } from "@revolt/rtc";
import type { VoiceEngineId } from "@revolt/rtc/voiceEngineStatus";
import { useState } from "@revolt/state";
import type {
  DeepFilterSensitivity,
  NoiseSuppresionState,
  VoiceProfile,
} from "@revolt/state/stores/Voice";
import {
  DEEPFILTER_ATTEN_DB,
  DEEPFILTER_AUTO_LOUD_FLOOR_DBFS,
  DEEPFILTER_AUTO_QUIET_FLOOR_DBFS,
  rmsToMeter,
} from "@revolt/state/stores/noiseSuppressionPolicy";
import { CategoryButton, Checkbox, Column, Slider, Text } from "@revolt/ui";
import { Symbol } from "@revolt/ui/components/utils/Symbol";

/**
 * Voice processing options: noise suppression engine, DeepFilter strength,
 * microphone sensitivity (gate) and a live diagnostics card.
 */
export function VoiceProcessingOptions() {
  const { voice } = useState();
  const rtc = useVoice();
  const status = () => rtc.engineStatus();
  const isDeepFilterSelected = () => voice.noiseSupression === "advanced";
  const deepFilterLive = () =>
    status().inCall && status().engine === "deepfilter";

  return (
    <Column gap="lg">
      <VoiceProfileSection />
      <NoiseSuppressionSection />
      <Show when={isDeepFilterSelected()}>
        <DeepFilterStrengthSection />
        <MicrophoneSensitivitySection live={deepFilterLive()} />
      </Show>
      <DiagnosticsSection />
    </Column>
  );
}

export function SectionHeader(props: {
  title: JSX.Element;
  description?: JSX.Element;
}) {
  return (
    <Column gap="xs">
      <Text class="title">{props.title}</Text>
      <Show when={props.description}>
        <Text class="label" size="small">
          {props.description}
        </Text>
      </Show>
    </Column>
  );
}

/**
 * One choice instead of five settings (docs/voz/10 §8). A profile writes the
 * settings below; changing any of them by hand shows "custom".
 */
function VoiceProfileSection() {
  const { voice } = useState();

  return (
    <Column gap="sm">
      <SectionHeader
        title={<Trans>Perfil de voz</Trans>}
        description={
          <Trans>
            Escolha como a sua voz chega para os outros. As opções detalhadas
            abaixo continuam disponíveis.
          </Trans>
        }
      />
      <CategoryButton.Group>
        <CategoryButton.Select<VoiceProfile | "custom">
          icon={<Symbol>record_voice_over</Symbol>}
          title={<Trans>Perfil</Trans>}
          options={{
            natural: {
              title: <Trans>Natural</Trans>,
              description: (
                <Trans>
                  Menos processamento e mais qualidade de áudio. Para lugares
                  silenciosos e bons microfones.
                </Trans>
              ),
            },
            balanced: {
              title: <Trans>Equilibrado (recomendado)</Trans>,
              description: (
                <Trans>
                  Remove o ruído conforme o ambiente e nivela o volume da sua
                  voz.
                </Trans>
              ),
              shortDesc: <Trans>Equilibrado (recomendado)</Trans>,
            },
            strong: {
              title: <Trans>Redução forte de ruído</Trans>,
              description: (
                <Trans>
                  Ventilador, rua, gente conversando perto. Remove mais ruído,
                  com a voz um pouco menos natural.
                </Trans>
              ),
            },
            custom: {
              title: <Trans>Personalizado</Trans>,
              description: (
                <Trans>Você ajustou as opções abaixo à mão.</Trans>
              ),
            },
          }}
          value={voice.voiceProfile}
          onUpdate={(profile) => {
            if (profile !== "custom") voice.applyVoiceProfile(profile);
          }}
        />
      </CategoryButton.Group>
    </Column>
  );
}

function NoiseSuppressionSection() {
  const { voice } = useState();

  return (
    <Column gap="sm">
      <SectionHeader
        title={<Trans>Noise suppression</Trans>}
        description={
          <Trans>
            Changes what other people hear from you, not what you hear from
            them. Only one suppressor runs at a time.
          </Trans>
        }
      />
      <CategoryButton.Group>
        <CategoryButton.Select<NoiseSuppresionState>
          icon={<Symbol>graphic_eq</Symbol>}
          title={<Trans>Engine</Trans>}
          options={{
            advanced: {
              title: <Trans>DeepFilterNet (recommended)</Trans>,
              description: (
                <Trans>
                  Best against keyboard, fans and TV in the background. Uses
                  more CPU and falls back to RNNoise on weaker devices.
                </Trans>
              ),
              shortDesc: <Trans>DeepFilterNet (recommended)</Trans>,
            },
            enhanced: {
              title: <Trans>Enhanced</Trans>,
              description: <Trans>Powered by RNNoise. Light on CPU.</Trans>,
              shortDesc: <Trans>Enhanced (RNNoise)</Trans>,
            },
            browser: {
              title: <Trans>Browser</Trans>,
              description: (
                <Trans>Built-in browser noise suppression only.</Trans>
              ),
            },
            disabled: {
              title: <Trans>Disabled</Trans>,
              description: <Trans>Send the raw microphone signal.</Trans>,
            },
          }}
          value={voice.noiseSupression ?? "advanced"}
          onUpdate={(ns) => (voice.noiseSupression = ns)}
        />
        <CategoryButton
          icon={<Symbol>spatial_audio_off</Symbol>}
          description={
            <Trans>
              Stops your speakers from being heard through your mic.
            </Trans>
          }
          action={<Checkbox checked={voice.echoCancellation} />}
          onClick={() => (voice.echoCancellation = !voice.echoCancellation)}
        >
          <Trans>Echo cancellation</Trans>
        </CategoryButton>
        <CategoryButton
          icon={<Symbol>volume_up</Symbol>}
          description={
            <Trans>
              Nivela o volume da sua voz para todos ouvirem você na mesma
              altura, mesmo com microfone baixo. Com DeepFilterNet ou RNNoise o
              nivelamento é feito antes do supressor, sem aumentar o ruído
              acima do limite.
            </Trans>
          }
          action={<Checkbox checked={voice.autoGainControl} />}
          onClick={() => (voice.autoGainControl = !voice.autoGainControl)}
        >
          <Trans>Automatic gain control</Trans>
        </CategoryButton>
      </CategoryButton.Group>
    </Column>
  );
}

function DeepFilterStrengthSection() {
  const { voice } = useState();
  const { t } = useLingui();

  const fixed = (level: keyof typeof DEEPFILTER_ATTEN_DB) =>
    t`Up to ${DEEPFILTER_ATTEN_DB[level]} dB of noise removed.`;

  return (
    <Column gap="sm">
      <SectionHeader
        title={<Trans>DeepFilterNet strength</Trans>}
        description={
          <Trans>
            How aggressively background noise is removed. Stronger settings
            remove more noise but can make your voice sound less natural.
          </Trans>
        }
      />
      <CategoryButton.Group>
        <CategoryButton.Select<DeepFilterSensitivity>
          icon={<Symbol>tune</Symbol>}
          title={<Trans>Strength</Trans>}
          options={{
            auto: {
              title: <Trans>Automatic (recommended)</Trans>,
              description: (
                <Trans>
                  Measures your background noise while you are silent and
                  adjusts the strength and the microphone threshold for you.
                </Trans>
              ),
              shortDesc: <Trans>Automatic (recommended)</Trans>,
            },
            light: {
              title: <Trans>Light (quiet room)</Trans>,
              description: (
                <>
                  {t`Keeps your voice the most natural.`} {fixed("light")}
                </>
              ),
            },
            medium: {
              title: <Trans>Medium (home office)</Trans>,
              description: (
                <>
                  {t`Balanced removal for everyday calls.`} {fixed("medium")}
                </>
              ),
            },
            strong: {
              title: <Trans>Strong (noisy place)</Trans>,
              description: (
                <>
                  {t`Fans, street, other people talking.`} {fixed("strong")}
                </>
              ),
            },
          }}
          value={voice.deepFilterSensitivity ?? "auto"}
          onUpdate={(level) => (voice.deepFilterSensitivity = level)}
        />
      </CategoryButton.Group>
    </Column>
  );
}

function MicrophoneSensitivitySection(props: { live: boolean }) {
  const { voice } = useState();
  const rtc = useVoice();
  const status = () => rtc.engineStatus();
  const auto = () => voice.deepFilterSensitivity === "auto";

  const meterLevel = () => {
    if (!props.live) return 0;
    return rmsToMeter(status().inputRms ?? 0);
  };

  const meterThreshold = () => {
    const liveThreshold = status().gateOpenThreshold;
    if (auto() && liveThreshold !== undefined) {
      return rmsToMeter(liveThreshold);
    }
    return voice.inputSensitivity;
  };

  return (
    <Column gap="sm">
      <SectionHeader
        title={<Trans>Microphone sensitivity</Trans>}
        description={
          <Trans>
            Sound louder than the marker is sent to others; anything quieter is
            muted. Speak normally and check that the bar passes the marker.
          </Trans>
        }
      />
      <CategoryButton.Group>
        <CategoryButton
          icon={<Symbol>record_voice_over</Symbol>}
          description={
            <Trans>
              The microphone opens only when it hears speech, not just when
              something is loud. Dog barks, keyboards and door slams while you
              are quiet stay muted. Adds about 30 ms of delay.
            </Trans>
          }
          action={<Checkbox checked={voice.voiceGate} />}
          onClick={() => (voice.voiceGate = !voice.voiceGate)}
        >
          <Trans>Open microphone on voice only</Trans>
        </CategoryButton>
      </CategoryButton.Group>
      <Card>
        <CardRow>
          <Text class="label">
            <Trans>Your microphone</Trans>
          </Text>
          <Text class="label" size="small">
            <Show
              when={props.live}
              fallback={<Trans>Join a voice call to see the live meter.</Trans>}
            >
              <Show
                when={status().gateOpen}
                fallback={<Trans>Muted by the gate</Trans>}
              >
                <Trans>Being sent</Trans>
              </Show>
            </Show>
          </Text>
        </CardRow>
        <MeterTrack
          role="meter"
          aria-valuemin={0}
          aria-valuemax={1}
          aria-valuenow={meterLevel()}
        >
          <MeterFill
            data-open={status().gateOpen ? "true" : "false"}
            style={{ width: `${Math.round(meterLevel() * 100)}%` }}
          />
          <MeterMark
            style={{ left: `${Math.round(meterThreshold() * 100)}%` }}
          />
        </MeterTrack>
        <Show
          when={!auto()}
          fallback={
            <Text class="label" size="small">
              <Trans>
                The marker follows your background noise automatically. Pick
                Light, Medium or Strong above to set it by hand.
              </Trans>
            </Text>
          }
        >
          <Column gap="xs">
            <Text class="label" size="small">
              <Trans>Threshold</Trans>
            </Text>
            <Slider
              min={0}
              max={1}
              step={0.01}
              value={voice.inputSensitivity}
              onInput={(event) =>
                (voice.inputSensitivity = Number(event.currentTarget.value))
              }
              labelFormatter={(label) => (label * 100).toFixed(0) + "%"}
            />
            <SensitivityLabels>
              <Text class="label" size="small">
                <Trans>Picks up whispers</Trans>
              </Text>
              <Text class="label" size="small">
                <Trans>Only loud speech</Trans>
              </Text>
            </SensitivityLabels>
          </Column>
        </Show>
      </Card>
    </Column>
  );
}

function DiagnosticsSection() {
  const { t } = useLingui();
  const rtc = useVoice();
  const status = () => rtc.engineStatus();

  const engineLabel = (engine: VoiceEngineId) => {
    switch (engine) {
      case "deepfilter":
        return "DeepFilterNet";
      case "rnnoise":
        return "RNNoise";
      case "browser-ns":
        return t`Browser`;
      case "bypass":
        return t`Off`;
      default:
        return t`Not in a call`;
    }
  };

  const yesNo = (value: boolean | undefined) => {
    if (value === undefined) return "—";
    return value ? t`On` : t`Off`;
  };

  const noiseFloorLabel = () => {
    const floor = status().noiseFloorDb;
    if (floor === undefined) return "—";
    const rounded = Math.round(floor);
    if (floor <= DEEPFILTER_AUTO_QUIET_FLOOR_DBFS) {
      return t`Quiet (${rounded} dBFS)`;
    }
    if (floor >= DEEPFILTER_AUTO_LOUD_FLOOR_DBFS) {
      return t`Loud (${rounded} dBFS)`;
    }
    return t`Moderate (${rounded} dBFS)`;
  };

  /**
   * Slowest DeepFilter frame in the last second and how many were slow.
   *
   * A dash here used to mean three different things at once: not measured
   * yet, the worklet never reported, and the window was too thin to judge.
   * They are told apart now, because the middle one is a defect and it hid
   * for weeks behind the same character.
   */
  const frameTimeLabel = () => {
    const current = status();
    const windows = current.deepFilterStatWindows;
    if (windows === 0) return t`worklet não está reportando`;
    if (current.deepFilterMaxFrameMs === undefined) {
      return windows === undefined ? "—" : t`aguardando a primeira janela`;
    }
    const frames = current.deepFilterStatFrames;
    if (frames !== undefined && frames < 50) {
      const maxMs = current.deepFilterMaxFrameMs;
      return t`max ${maxMs} ms (só ${frames} quadros na janela)`;
    }
    const slowPct = Math.round((current.deepFilterSlowRatio ?? 0) * 100);
    const maxMs = current.deepFilterMaxFrameMs;
    return slowPct > 0
      ? t`max ${maxMs} ms (${slowPct}% slow)`
      : t`max ${maxMs} ms`;
  };

  /** Device rate, flagged when it disagrees with the processing context. */
  const deviceRateLabel = () => {
    const current = status();
    const device = current.inputSampleRate;
    if (device === undefined) return "—";
    const context = current.sampleRate;
    if (context !== undefined && device !== context) {
      return t`${device} Hz (não bate com ${context} Hz)`;
    }
    return `${device} Hz`;
  };

  /**
   * Silence this machine published. The number that tells the person talking
   * whether *their* chain is the source of the chopping — every other line in
   * this panel describes what arrives, which is the wrong end.
   */
  const publishedSilenceLabel = () => {
    const current = status();
    const ms = current.silentMsPerSec;
    if (ms === undefined) return "—";
    if (current.outputPeak === 0) return t`nada saindo da cadeia`;
    const run = current.longestSilentRunMs;
    if (ms === 0) return t`nenhum`;
    return run ? t`${ms} ms/s (maior trecho ${run} ms)` : t`${ms} ms/s`;
  };

  /** Whether the open mic really reaches the others (the "limbo", doc 10). */
  const micSendLabel = () => {
    const current = status();
    if (current.micSourceState === "ended") return t`microfone desconectado`;
    if (current.micSourceMuted) return t`silenciado pelo sistema`;
    if (current.micUpstreamPaused) return t`pausado (sem envio)`;
    if (current.audioContextState && current.audioContextState !== "running") {
      return t`processamento parado (${current.audioContextState})`;
    }
    return t`normal`;
  };

  /**
   * Whether the mic chain renders in real time. It is clocked by its
   * AudioContext, not by the microphone; below ~93 % the voice is leaving
   * this computer chopped and late (callDiagnosis "local-clock").
   */
  const renderClockLabel = () => {
    const ratio = status().renderClockRatio;
    if (ratio === undefined) return "—";
    const pct = Math.round(ratio * 100);
    return ratio < 0.93 ? t`${pct}% do tempo real (atrasando)` : t`${pct}%`;
  };

  const gateLabel = () => {
    const current = status();
    switch (current.vadEngine) {
      case "silero":
        return t`Voice detection (Silero)`;
      case "rms-only":
        return t`Loudness only`;
      case "off":
        return t`Loudness only (voice detection off)`;
      default:
        return "—";
    }
  };

  const speechProbLabel = () => {
    const current = status();
    if (current.speechProb === undefined) return "—";
    const pct = Math.round(current.speechProb * 100);
    const ms = current.vadInferMs;
    return ms !== undefined ? t`${pct}% (${ms.toFixed(1)} ms)` : `${pct}%`;
  };

  const rows = (): { label: string; value: string }[] => {
    const current = status();
    const list = [
      { label: t`Engine`, value: engineLabel(current.engine) },
      {
        label: t`Sample rate`,
        value: current.sampleRate ? `${current.sampleRate} Hz` : "—",
      },
      // The processing context is pinned to 48 kHz, so its rate alone says
      // nothing. The device's rate is the one that can disagree, and when it
      // does the browser resamples between two clocks and the published
      // timeline drifts away from real time.
      { label: t`Microphone sample rate`, value: deviceRateLabel() },
      // Medido no fim da cadeia, nas amostras que o LiveKit publica.
      { label: t`Silêncio publicado`, value: publishedSilenceLabel() },
      { label: t`Envio do microfone`, value: micSendLabel() },
      { label: t`Relógio do áudio`, value: renderClockLabel() },
    ];
    if (current.agcGainDb !== undefined) {
      const gain = current.agcGainDb.toFixed(1);
      const speech = current.speechLevelDb;
      list.push({
        label: t`Nivelamento de volume`,
        value:
          speech !== undefined
            ? t`+${gain} dB (sua fala em ${Math.round(speech)} dBFS)`
            : t`+${gain} dB (medindo a sua fala)`,
      });
    }
    if (current.engine === "deepfilter") {
      list.push({
        label: t`Noise removed`,
        value:
          current.deepFilterAttenDb !== undefined
            ? t`up to ${current.deepFilterAttenDb} dB`
            : "—",
      });
      list.push({ label: t`Background noise`, value: noiseFloorLabel() });
      list.push({ label: t`Frame time`, value: frameTimeLabel() });
      list.push({ label: t`Microphone gate`, value: gateLabel() });
      if (current.vadEngine === "silero") {
        list.push({ label: t`Speech probability`, value: speechProbLabel() });
      }
    }
    list.push(
      {
        label: t`Microphone channels`,
        value:
          current.inputChannelCount !== undefined
            ? String(current.inputChannelCount)
            : "—",
      },
      {
        label: t`Browser noise suppression`,
        value: yesNo(current.noiseSuppression),
      },
      {
        label: t`Browser gain control`,
        value: yesNo(current.autoGainControl),
      },
      {
        label: t`Echo cancellation`,
        value: yesNo(current.echoCancellation),
      },
    );
    return list;
  };

  const fallbackActive = () =>
    status().inCall &&
    status().selectedMode === "advanced" &&
    status().engine !== "deepfilter";

  return (
    <Column gap="sm">
      <SectionHeader
        title={<Trans>What is running right now</Trans>}
        description={
          <Trans>Live view of the audio chain while you are in a call.</Trans>
        }
      />
      <Card>
        <Show
          when={status().inCall}
          fallback={
            <Text class="label" size="small">
              <Trans>
                Join a voice call to see the live engine. Your choices above are
                saved and applied when you connect.
              </Trans>
            </Text>
          }
        >
          <For each={rows()}>
            {(row) => (
              <CardRow>
                <Text class="label" size="small">
                  {row.label}
                </Text>
                <Text class="label">{row.value}</Text>
              </CardRow>
            )}
          </For>
          <Show when={fallbackActive()}>
            <Notice>
              <Symbol size={18}>info</Symbol>
              <Text class="label" size="small">
                <Show
                  when={status().deepFilterOverloaded}
                  fallback={
                    <Trans>
                      DeepFilterNet could not start on this device, so RNNoise
                      is running instead. You still have a single noise
                      suppressor.
                    </Trans>
                  }
                >
                  <Trans>
                    DeepFilterNet could not keep up with your CPU during this
                    call, so RNNoise took over. Rejoin the call to try
                    DeepFilterNet again.
                  </Trans>
                </Show>
                <Show when={status().lastError}>
                  {" "}
                  <code>{status().lastError}</code>
                </Show>
              </Text>
            </Notice>
          </Show>
          <Show when={status().engine === "deepfilter" && status().vadError}>
            <Notice>
              <Symbol size={18}>info</Symbol>
              <Text class="label" size="small">
                <Trans>
                  Voice detection could not start, so the microphone gate is
                  using loudness only for this call.
                </Trans>{" "}
                <code>{status().vadError}</code>
              </Text>
            </Notice>
          </Show>
        </Show>
      </Card>
    </Column>
  );
}

const Card = styled("div", {
  base: {
    display: "flex",
    flexDirection: "column",
    gap: "var(--gap-md)",
    padding: "var(--gap-lg)",
    borderRadius: "var(--borderRadius-lg)",
    background: "var(--md-sys-color-surface-container)",
  },
});

const CardRow = styled("div", {
  base: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "var(--gap-md)",
    minWidth: 0,
  },
});

const Notice = styled("div", {
  base: {
    display: "flex",
    alignItems: "flex-start",
    gap: "var(--gap-sm)",
    padding: "var(--gap-md)",
    borderRadius: "var(--borderRadius-md)",
    background: "var(--md-sys-color-surface-container-highest)",
    color: "var(--md-sys-color-on-surface-variant)",
  },
});

const MeterTrack = styled("div", {
  base: {
    position: "relative",
    height: "12px",
    overflow: "hidden",
    borderRadius: "var(--borderRadius-md)",
    background: "var(--md-sys-color-surface-container-highest)",
  },
});

const MeterFill = styled("div", {
  base: {
    height: "100%",
    transition: "width 60ms linear",
    background: "var(--md-sys-color-outline)",
    "&[data-open='true']": {
      background: "var(--md-sys-color-primary)",
    },
  },
});

const MeterMark = styled("div", {
  base: {
    position: "absolute",
    top: 0,
    width: "2px",
    height: "100%",
    transform: "translateX(-1px)",
    background: "var(--md-sys-color-on-surface)",
  },
});

const SensitivityLabels = styled("div", {
  base: {
    display: "flex",
    justifyContent: "space-between",
  },
});
