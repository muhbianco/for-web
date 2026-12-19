import {
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
} from "solid-js";

import type { RpgSupplyEvent } from "@muchat/space-core/game/ot/balance";

import { type GameLink, useCommands } from "./gameUi";

/**
 * As poções que a próxima corrida do meu grupo pede (D140): pergunta ao servidor
 * (`rpg.lobby.supply`) e guarda a última resposta. Quem usa é o painel do grupo na TV e o Mercador
 * (D141).
 *
 * Pergunta quando `key` muda e a cada 30 s, porque os outros também compram e o grupo muda sem a
 * tela saber. Comandos à parte: a pergunta não trava os botões de quem usa nem mostra erro. Com
 * `paused` verdadeiro (a corrida rolando) não pergunta.
 */
export function useSupply(
  link: () => GameLink,
  opts: { key: () => string; paused?: () => boolean },
): () => RpgSupplyEvent["d"] | null {
  const cmd = useCommands(link);
  const [data, setData] = createSignal<RpgSupplyEvent["d"] | null>(null);
  let alive = true;
  let asking = false;
  let again = false;
  let unsupported = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  const load = async (retry = true): Promise<void> => {
    if (unsupported || opts.paused?.()) return;
    // Um pedido por vez: o que chega no meio fica para logo depois, e nenhuma mudança se perde.
    if (asking) {
      again = true;
      return;
    }
    asking = true;
    const r = await cmd.run("rpg.lobby.supply", {});
    asking = false;
    if (!alive) return;
    if (again) {
      again = false;
      return load(retry);
    }
    if (!r?.ok) {
      // Recusa que não passa com o tempo (servidor antigo, só assistindo): não pergunta mais.
      if (r && r.code !== "timeout" && r.code !== "rate_limited")
        unsupported = true;
      return;
    }
    if (r.e.t !== "rpg.supply") return;
    const d = r.e.d as unknown as RpgSupplyEvent["d"];
    setData(d);
    // Sem previsão desta vez (o servidor ainda lia o herói de alguém, ou acabou de fazer a conta
    // deste grupo): pergunta de novo em 5 s, uma vez só.
    clearTimeout(retryTimer);
    if (retry && d.dungeon && d.members.every((m) => m.need === null))
      retryTimer = setTimeout(() => void load(false), 5000);
  };
  // A chave vira memo: o efeito só roda quando o texto dela muda, e não a cada aviso do que ela lê.
  const key = createMemo(opts.key);
  createEffect(on(key, () => void load()));
  const timer = setInterval(() => void load(), 30_000);
  onCleanup(() => {
    alive = false;
    clearTimeout(retryTimer);
    clearInterval(timer);
  });
  return data;
}
