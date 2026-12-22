import { createSignal, onCleanup, onMount } from "solid-js";

import type { RpgChestEvent } from "@muchat/space-core/game/ot/balance";

import { errorText } from "./gameText";
import { type GameLink, useCommands } from "./gameUi";

export type Chest = RpgChestEvent["d"];

/** O baú compartilhado como o servidor o vê: pedido ao abrir e de novo a cada aviso de que mudou. */
export function createChest(link: GameLink, id: string) {
  const sync = useCommands(() => link);
  const [chest, setChest] = createSignal<Chest | null>(null);
  /** A leitura do baú falhou (longe, jogo desligado…): o motivo fica até a próxima tentativa. */
  const [error, setError] = createSignal<string | null>(null);
  const accept = (d: Chest) => {
    const cur = chest();
    if (!cur || d.rev >= cur.rev) setChest(d);
  };
  let loading: Promise<void> | null = null;
  let again = false;
  const ask = async () => {
    do {
      again = false;
      const r = await sync.run("rpg.chest", { chest: id });
      if (r?.ok) {
        setError(null);
        accept(r.e.d as unknown as Chest);
      } else if (r) setError(errorText(r.code, r.reason));
    } while (again);
    loading = null;
  };
  /** Pede o baú; um pedido por vez (o aviso que chega no meio pede mais uma vez no fim). */
  const load = () => {
    if (loading) again = true;
    else loading = ask();
    return loading;
  };
  onMount(() => {
    void load();
    const off = link.onGame((e) => {
      if (e.t === "rpg.chest" && !e.re) accept(e.d as unknown as Chest);
      else if (e.t === "rpg.chest.changed") {
        const rev = (e.d as { rev?: number }).rev ?? 0;
        if (rev > (chest()?.rev ?? -1)) void load();
      }
    });
    onCleanup(off);
  });
  /** O fim da leitura em andamento. */
  const settled = () => loading ?? Promise.resolve();
  return { chest, error, load, settled };
}
