import { Show, createEffect, createSignal, on, onMount } from "solid-js";

import { useLingui } from "@lingui/solid/macro";
import type { Server } from "stoat.js";
import { styled } from "styled-system/jsx";

import { useClient } from "@revolt/client";
import { Button, CircularProgress, Column, Row, Text } from "@revolt/ui";

import {
  type ServerMode,
  ensureKnownServer,
  putServerMode,
  serverMode,
} from "./config";
import { createGameRoom, hasGameRoom } from "./gameRoom";
import { ServerTypePicker } from "./ServerTypePicker";

/**
 * O tipo do servidor na Visão geral (29/11/2026, pedido do dono: "uma opção do servidor pro owner
 * mudar a configuração a qualquer momento"). Só o dono vê. A troca vale na hora para todo mundo:
 * quem está no mapa vai para o canal de voz da mesma sala, quem está numa chamada vai para a sala
 * do mapa (ModeBridge). No Espaço sem a sala do Idle Hunt, pergunta se cria.
 */
export function ServerTypeSettings(props: { server: Server }) {
  const { t } = useLingui();
  const client = useClient();
  const current = () => serverMode(props.server.id);
  const [chosen, setChosen] = createSignal<ServerMode>(current());
  const [gameRoom, setGameRoom] = createSignal(true);
  const [busy, setBusy] = createSignal(false);
  const [done, setDone] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  onMount(() => ensureKnownServer(client(), props.server.id));
  // Mudou por fora (outra aba do dono, a lista relida): a escolha acompanha enquanto não há troca pendente.
  createEffect(
    on(current, (now) => {
      if (!busy()) setChosen(now);
    }),
  );

  const isOwner = () => props.server.ownerId === client().user?.id;
  const needsRoom = () => chosen() === "space" && !hasGameRoom(props.server);
  const changes = () => chosen() !== current() || (needsRoom() && gameRoom());

  const errorText = (code: string) =>
    ({
      not_owner: t`Só o dono do servidor troca o tipo.`,
      not_available: t`O Espaço não está liberado para este servidor.`,
      store_unavailable: t`Não deu para gravar agora. Tente de novo em instantes.`,
      unknown_server: t`O Espaço ainda não conhece este servidor. Tente de novo em instantes.`,
    })[code] ?? t`Não deu para trocar agora. Tente de novo em instantes.`;

  async function apply() {
    if (busy() || !changes()) return;
    setBusy(true);
    setDone(null);
    setError(null);
    const target = chosen();
    try {
      if (target !== current()) {
        const r = await putServerMode(client(), props.server.id, target);
        if (!r.ok) {
          setError(errorText(r.error));
          return;
        }
      }
      if (target === "space" && needsRoom() && gameRoom()) {
        try {
          await createGameRoom(props.server);
        } catch {
          setError(
            t`O tipo mudou, mas a sala do Idle Hunt não foi criada. Crie um canal de voz chamado Idle Hunt.`,
          );
          return;
        }
      }
      setDone(
        target === "space"
          ? t`Pronto: o servidor agora é Espaço com avatares.`
          : t`Pronto: o servidor agora é convencional, só voz e texto.`,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Show when={isOwner()}>
      <Column>
        <Text class="title" size="small">
          {t`Tipo do servidor`}
        </Text>
        <ServerTypePicker
          mode={chosen()}
          onMode={(m) => {
            setChosen(m);
            setDone(null);
            setError(null);
          }}
          askGameRoom={!hasGameRoom(props.server)}
          gameRoom={gameRoom()}
          onGameRoom={setGameRoom}
          disabled={busy()}
        />
        <Show when={chosen() !== current()}>
          <Note>
            {chosen() === "classic"
              ? t`Quem estiver no mapa sai dele na hora. Quem estiver numa sala com voz continua a conversa no canal de voz da mesma sala. O mapa e a decoração ficam guardados para quando voltar a ser Espaço.`
              : t`Os canais de voz viram salas do mapa. Quem estiver numa chamada vai para a sala do mesmo canal.`}
          </Note>
        </Show>
        {/* Nada a aplicar (o tipo de agora, e a sala já existe ou a resposta é "agora não"): sem botão. */}
        <Show when={changes() || busy()}>
          <Row>
            <Button onPress={() => void apply()} isDisabled={busy()}>
              {chosen() !== current()
                ? chosen() === "space"
                  ? t`Transformar em Espaço`
                  : t`Transformar em convencional`
                : t`Criar a sala do Idle Hunt`}
            </Button>
            <Show when={busy()}>
              <CircularProgress />
            </Show>
          </Row>
        </Show>
        <Show when={error()}>
          <Status role="alert" data-kind="error">
            {error()}
          </Status>
        </Show>
        <Show when={done()}>
          <Status role="status">{done()}</Status>
        </Show>
      </Column>
    </Show>
  );
}

const Note = styled("p", {
  base: {
    margin: 0,
    fontSize: "0.9em",
    color: "var(--md-sys-color-on-surface-variant)",
  },
});
const Status = styled("div", {
  base: {
    padding: "8px 12px",
    borderRadius: "10px",
    background: "var(--md-sys-color-secondary-container)",
    color: "var(--md-sys-color-on-secondary-container)",
    "&[data-kind=error]": {
      background: "var(--md-sys-color-error-container)",
      color: "var(--md-sys-color-on-error-container)",
    },
  },
});
