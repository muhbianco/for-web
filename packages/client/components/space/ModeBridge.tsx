import { createEffect, onCleanup, onMount } from "solid-js";

import { useLingui } from "@lingui/solid/macro";

import { useClient, useClientLifecycle } from "@revolt/client";
import { useLocation, useNavigate } from "@revolt/routing";
import { useVoice } from "@revolt/rtc";
import { useSnackbar } from "@revolt/ui";

import { onSpaceMode } from "@muchat/space-client/presence";

import {
  type ServerMode,
  isSpaceServer,
  refreshSpaceConfig,
  setServerMode,
  spaceSessions,
} from "./config";
import { dropServerLink, holdServerWatch } from "./presence";

const spaceRoomWithAudio = (sid: string) =>
  spaceSessions()?.roomWithAudio(sid) ?? null;
const closeSpaceSession = (sid: string) => spaceSessions()?.close(sid);

/** O mesmo aviso chega por mais de uma conexão (o mapa e a barra lateral): trata uma vez. */
const SAME_EVENT_MS = 5_000;

/**
 * A troca do tipo do servidor ao vivo (29/11/2026, pedido do dono: "teste tudo isso para que toda a
 * conversão em real time seja soft"). Montada uma vez, perto da voz:
 *
 * - **Virou Espaço** com a pessoa numa chamada convencional dele: a chamada sai e o mapa abre na sala
 *   do mesmo canal (o servidor espera 15 s antes de fechar a chamada que sobrar).
 * - **Virou convencional** com a pessoa numa sala do mapa com áudio: o mapa fecha e a chamada volta
 *   no canal de voz da mesma sala (a voz convencional já foi religada antes do aviso). Quem estava
 *   só olhando o mapa vai para o servidor.
 * - Em qualquer caso a barra lateral muda na hora, e a lista do serviço é relida para confirmar.
 *
 * A chamada convencional em andamento segura a vigia do servidor dela, mesmo com a pessoa olhando
 * outro servidor: o aviso chega a quem precisa mudar de chamada.
 */
export function SpaceModeBridge() {
  const client = useClient();
  const { isLoggedIn } = useClientLifecycle();
  const voice = useVoice();
  const navigate = useNavigate();
  const location = useLocation();
  const snackbar = useSnackbar();
  const { t } = useLingui();
  const handled = new Map<string, { mode: ServerMode; at: number }>();

  createEffect(() => {
    if (isLoggedIn()) void refreshSpaceConfig(client());
  });

  // A vigia do servidor da chamada convencional (só enquanto ela existe).
  createEffect(() => {
    if (!isLoggedIn()) return;
    const sid = voice.channel()?.serverId;
    if (!sid || isSpaceServer(sid)) return;
    const release = holdServerWatch(client(), sid);
    onCleanup(release);
  });

  const onServerPage = (sid: string) =>
    location.pathname.includes(`/server/${sid}`);
  const onMapPage = (sid: string) =>
    location.pathname.includes(`/server/${sid}/space`);

  async function toSpace(sid: string) {
    const call = voice.channel();
    // Chamada deste servidor que não é de sala do mapa (a do mapa tem o espaço guardado com áudio).
    const wasClassicCall =
      !!call && call.serverId === sid && spaceRoomWithAudio(sid) === null;
    dropServerLink(sid);
    setServerMode(sid, "space");
    if (wasClassicCall && call) {
      // A chamada convencional fica enquanto o boneco anda até a sala: ao entrar, o áudio do mapa
      // troca de chamada sozinho (sem buraco de silêncio). Se a pessoa não chegar, o servidor fecha
      // a chamada que sobrou depois de 15 s.
      navigate(`/server/${sid}/space?sala=${call.id}`);
      snackbar.show({
        message: t`Este servidor virou Espaço: sua conversa continua na sala ${call.name ?? ""} do mapa.`,
      });
    } else if (onServerPage(sid)) {
      snackbar.show({
        message: t`Este servidor virou Espaço: os canais de voz agora são salas do mapa.`,
      });
    }
  }

  async function toClassic(sid: string) {
    const room = spaceRoomWithAudio(sid);
    const wasOnMap = onMapPage(sid);
    dropServerLink(sid);
    setServerMode(sid, "classic");
    if (wasOnMap)
      navigate(room ? `/server/${sid}/channel/${room}` : `/server/${sid}`);
    // Depois que a página do mapa saiu: o espaço guardado fecha (e a chamada da sala com ele).
    await new Promise((r) => setTimeout(r, 0));
    closeSpaceSession(sid);
    if (room) {
      const channel = client().channels.get(room);
      if (channel) await rejoinClassic(channel);
      snackbar.show({
        message: t`Este servidor ficou convencional: sua conversa continua no canal de voz ${channel?.name ?? ""}.`,
      });
    } else if (wasOnMap || onServerPage(sid)) {
      snackbar.show({
        message: t`Este servidor ficou convencional: só voz e texto, sem o mapa.`,
      });
    }
  }

  /** A chamada no canal de voz; uma segunda tentativa se a primeira esbarrar no instante da troca. */
  async function rejoinClassic(channel: Parameters<typeof voice.connect>[0]) {
    try {
      await voice.connect(channel, undefined, { rethrow: true });
    } catch {
      await new Promise((r) => setTimeout(r, 1_500));
      await voice.connect(channel);
    }
  }

  onMount(() => {
    const off = onSpaceMode((sid, mode) => {
      const last = handled.get(sid);
      const now = Date.now();
      if (last && last.mode === mode && now - last.at < SAME_EVENT_MS) return;
      handled.set(sid, { mode, at: now });
      const run = mode === "space" ? toSpace(sid) : toClassic(sid);
      void run
        .catch((err) => console.error("[space] mode change failed", err))
        .finally(() => void refreshSpaceConfig(client(), { force: true }));
    });
    onCleanup(off);
  });

  return null;
}
