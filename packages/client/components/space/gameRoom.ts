import type { Server } from "stoat.js";

/**
 * A sala do Idle Hunt (a mesma regra do mapa, space-core decor/theme.ts `isGameRoom`): o nome decide,
 * sem acento nem maiúscula; "Iddle Hunt" também vale. O mapa mobilia a sala sozinho pelo nome (TV,
 * bonecos de treino, Mercador, Ferreiro, Mula, Banqueiro, Mestre e o baú).
 *
 * Até 29/11/2026 o invite-bot criava essa sala em todo servidor. Agora ela só nasce quando o dono
 * escolhe o Espaço e responde que quer a sala pronta (na criação ou na Visão geral).
 */
export const GAME_ROOM_NAME = "Idle Hunt";

export function isGameRoomName(name: string): boolean {
  const n = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  return n === "idle hunt" || n === "iddle hunt";
}

/** O servidor já tem a sala do jogo (um canal de voz com o nome). */
export function hasGameRoom(server: Server): boolean {
  return server.channels.some(
    (c) => !!c && c.isVoice && isGameRoomName(c.name ?? ""),
  );
}

/** Cria a sala do jogo (canal de voz). O dono tem a permissão: a criação usa a conta dele. */
export async function createGameRoom(server: Server): Promise<void> {
  await server.createChannel({ type: "Voice", name: GAME_ROOM_NAME });
}
