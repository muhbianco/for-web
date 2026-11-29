import { createFormControl, createFormGroup } from "solid-forms";
import { createSignal } from "solid-js";

import { Trans, useLingui } from "@lingui/solid/macro";

import { useNavigate } from "@revolt/routing";
import { type ServerMode, putServerMode } from "@revolt/space/config";
import { createGameRoom } from "@revolt/space/gameRoom";
import { ServerTypePicker } from "@revolt/space/ServerTypePicker";
import {
  Column,
  Dialog,
  DialogProps,
  Form2,
  Text,
  useSnackbar,
} from "@revolt/ui";

import { useModals } from "..";
import { Modals } from "../types";

/**
 * Modal to create a new server
 *
 * Desde 29/11/2026 a pessoa escolhe o tipo (Espaço com avatares ou convencional) e, no Espaço, se
 * quer a sala do Idle Hunt pronta. A escolha já vem marcada como era antes (Espaço com a sala).
 */
export function CreateServerModal(
  props: DialogProps & Modals & { type: "create_server" },
) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const { showError } = useModals();
  const snackbar = useSnackbar();
  const [mode, setMode] = createSignal<ServerMode>("space");
  const [gameRoom, setGameRoom] = createSignal(true);
  const [busy, setBusy] = createSignal(false);

  const group = createFormGroup({
    name: createFormControl("", { required: true }),
  });

  async function onSubmit() {
    if (busy()) return;
    setBusy(true);
    try {
      const server = await props.client.servers.createServer({
        name: group.controls.name.value,
      });
      const chosen = mode();
      // O tipo: o serviço do Espaço pode levar um instante para conhecer o servidor novo
      // (putServerMode tenta de novo). Espaço é o padrão; a escolha fica gravada assim mesmo.
      const set = await putServerMode(props.client, server.id, chosen);
      if (chosen === "space" && gameRoom()) {
        await createGameRoom(server).catch(() =>
          snackbar.show({
            message: t`O servidor foi criado, mas a sala do Idle Hunt não. Crie um canal de voz chamado Idle Hunt.`,
          }),
        );
      }
      if (!set.ok && chosen === "classic") {
        snackbar.show({
          message: t`O servidor foi criado como Espaço: não deu para deixá-lo convencional agora. Troque em Configurações → Visão geral.`,
        });
      }

      setTimeout(() => navigate(`/server/${server.id}`));
      props.onClose();
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  }

  const submit = Form2.useSubmitHandler(group, onSubmit);

  return (
    <Dialog
      show={props.show}
      onClose={props.onClose}
      title={<Trans>Create server</Trans>}
      actions={[
        { text: <Trans>Close</Trans> },
        {
          text: <Trans>Create</Trans>,
          onClick: () => {
            onSubmit();
            return false;
          },
          isDisabled: !Form2.canSubmit(group) || busy(),
        },
      ]}
      isDisabled={group.isPending || busy()}
    >
      <form onSubmit={submit}>
        <Column>
          <Text>
            <Trans>
              By creating this server, you agree to the{" "}
              <a href="https://stoat.chat/aup" target="_blank" rel="noreferrer">
                <Trans>Acceptable Use Policy</Trans>
              </a>
              .
            </Trans>
          </Text>
          <Form2.TextField
            minlength={1}
            maxlength={32}
            counter
            name="name"
            control={group.controls.name}
            label={t`Server Name`}
          />
          <ServerTypePicker
            mode={mode()}
            onMode={setMode}
            askGameRoom
            gameRoom={gameRoom()}
            onGameRoom={setGameRoom}
            disabled={busy()}
          />
        </Column>
      </form>
    </Dialog>
  );
}
