import { For, Show } from "solid-js";

import { useLingui } from "@lingui/solid/macro";
import { styled } from "styled-system/jsx";

import { Symbol } from "@revolt/ui/components/utils/Symbol";

import type { ServerMode } from "./config";

/**
 * A escolha do tipo do servidor (29/11/2026, pedido do dono: "criar o painel customizado pro
 * usuário escolher qual tipo de servidor quer: Espaço com avatares; ambiente convencional, apenas
 * voz e texto. Caso escolha avatar, pergunte se ele quer uma sala pré-configurada pro Idle Hunt").
 * Usada na criação do servidor e na Visão geral (o dono troca a qualquer momento).
 */
export function ServerTypePicker(props: {
  mode: ServerMode;
  onMode: (mode: ServerMode) => void;
  /**
   * Mostra a pergunta da sala do jogo (o servidor ainda sem a sala). No convencional ela fica no
   * lugar, apagada: a altura não muda ao trocar de tipo.
   */
  askGameRoom: boolean;
  gameRoom: boolean;
  onGameRoom: (yes: boolean) => void;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const space = () => props.mode === "space";
  const options = (): {
    mode: ServerMode;
    icon: string;
    title: string;
    text: string;
  }[] => [
    {
      mode: "space",
      icon: "map",
      title: t`Espaço com avatares`,
      text: t`Um mapa onde cada canal de voz é uma sala: você anda com o seu boneco e conversa com quem está na mesma sala.`,
    },
    {
      mode: "classic",
      icon: "forum",
      title: t`Convencional`,
      text: t`Só voz e texto, como um servidor comum. Os canais de voz são chamadas.`,
    },
  ];

  return (
    <Wrap>
      <Group role="radiogroup" aria-label={t`Tipo do servidor`}>
        <For each={options()}>
          {(o) => (
            <Card
              type="button"
              role="radio"
              aria-checked={props.mode === o.mode}
              data-on={props.mode === o.mode ? "" : undefined}
              disabled={props.disabled}
              onClick={() => props.onMode(o.mode)}
            >
              <Icon>
                <Symbol>{o.icon}</Symbol>
              </Icon>
              <span>
                <strong>{o.title}</strong>
                <small>{o.text}</small>
              </span>
            </Card>
          )}
        </For>
      </Group>
      {/*
       * A pergunta fica no lugar também no convencional, apagada (29/11/2026): sumir e voltar mudava a
       * altura da janela e o campo do nome pulava ("o layout tem que ser fixo"). As duas frases ficam
       * no mesmo espaço (a maior manda na altura).
       */}
      <Show when={props.askGameRoom}>
        <Question data-off={space() ? undefined : ""}>
          <strong>{t`Quer uma sala pronta para o Idle Hunt?`}</strong>
          <Stack>
            <small
              data-hide={space() ? undefined : ""}
              aria-hidden={space() ? undefined : "true"}
            >
              {t`A sala já vem com tudo do jogo: Mercador, Ferreiro, Mula, Banqueiro, Mestre e bonecos de treino.`}
            </small>
            <small
              data-hide={space() ? "" : undefined}
              aria-hidden={space() ? "true" : undefined}
            >
              {t`Só no Espaço com avatares: o servidor convencional não tem mapa nem salas do jogo.`}
            </small>
          </Stack>
          <Answers role="radiogroup" aria-label={t`Sala do Idle Hunt`}>
            <Answer
              type="button"
              role="radio"
              aria-checked={space() && props.gameRoom}
              data-on={space() && props.gameRoom ? "" : undefined}
              disabled={props.disabled || !space()}
              onClick={() => props.onGameRoom(true)}
            >
              {t`Sim, criar a sala`}
            </Answer>
            <Answer
              type="button"
              role="radio"
              aria-checked={space() && !props.gameRoom}
              data-on={space() && !props.gameRoom ? "" : undefined}
              disabled={props.disabled || !space()}
              onClick={() => props.onGameRoom(false)}
            >
              {t`Agora não`}
            </Answer>
          </Answers>
        </Question>
      </Show>
    </Wrap>
  );
}

const Wrap = styled("div", {
  base: { display: "flex", flexDirection: "column", gap: "12px" },
});
const Group = styled("div", {
  base: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
    gap: "10px",
  },
});
const Card = styled("button", {
  base: {
    display: "flex",
    gap: "12px",
    alignItems: "flex-start",
    textAlign: "start",
    padding: "14px",
    borderRadius: "14px",
    border: "2px solid var(--md-sys-color-outline-variant)",
    background: "var(--md-sys-color-surface-container-low)",
    color: "var(--md-sys-color-on-surface)",
    cursor: "pointer",
    font: "inherit",
    transition: "border-color 120ms, background 120ms",
    "& > span": { display: "flex", flexDirection: "column", gap: "4px" },
    "& small": {
      color: "var(--md-sys-color-on-surface-variant)",
      fontSize: "0.88em",
      lineHeight: 1.35,
    },
    "&:hover:not(:disabled)": {
      background: "var(--md-sys-color-surface-container)",
    },
    "&[data-on]": {
      borderColor: "var(--md-sys-color-primary)",
      background: "var(--md-sys-color-secondary-container)",
      color: "var(--md-sys-color-on-secondary-container)",
    },
    "&:focus-visible": {
      outline: "2px solid var(--md-sys-color-primary)",
      outlineOffset: "2px",
    },
    "&:disabled": { cursor: "default", opacity: 0.6 },
  },
});
const Icon = styled("span", {
  base: {
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
    width: "40px",
    height: "40px",
    borderRadius: "12px",
    background: "var(--md-sys-color-surface-container-high)",
    fontSize: "22px",
  },
});
const Question = styled("div", {
  base: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "12px 14px",
    borderRadius: "14px",
    background: "var(--md-sys-color-surface-container)",
    color: "var(--md-sys-color-on-surface)",
    "& small": {
      color: "var(--md-sys-color-on-surface-variant)",
      fontSize: "0.88em",
    },
    "&[data-off] > strong": { opacity: 0.55 },
  },
});
/** Frases no mesmo lugar da grade: aparece a da vez, a altura é a da maior. */
const Stack = styled("span", {
  base: {
    display: "grid",
    "& > *": { gridArea: "1 / 1" },
    "& > [data-hide]": { visibility: "hidden" },
  },
});
const Answers = styled("div", {
  base: { display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "4px" },
});
const Answer = styled("button", {
  base: {
    padding: "8px 14px",
    minHeight: "40px",
    borderRadius: "999px",
    border: "1px solid var(--md-sys-color-outline)",
    background: "transparent",
    color: "var(--md-sys-color-on-surface)",
    cursor: "pointer",
    font: "inherit",
    "&[data-on]": {
      background: "var(--md-sys-color-primary)",
      borderColor: "var(--md-sys-color-primary)",
      color: "var(--md-sys-color-on-primary)",
      fontWeight: 600,
    },
    "&:focus-visible": {
      outline: "2px solid var(--md-sys-color-primary)",
      outlineOffset: "2px",
    },
    "&:disabled": { cursor: "default", opacity: 0.6 },
  },
});
