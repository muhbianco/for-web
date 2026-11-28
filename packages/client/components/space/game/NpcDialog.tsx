import { Match, Show, Switch } from "solid-js";

import { useLingui } from "@lingui/solid/macro";
import type { NpcKind } from "@muchat/space-core";
import type { RpgHeroState } from "@muchat/space-core/game/ot/balance";

import { MulePanel } from "./BankPanel";
import { ClassPicker } from "./ClassPicker";
import { MasterPanel } from "./MasterPanel";
import { MerchantPanel } from "./MerchantPanel";
import { SmithPanel } from "./SmithPanel";
import { VaultPanel } from "./VaultPanel";
import { type GameLink, GameDialog, Muted } from "./gameUi";

/**
 * Os NPCs do Idle Hunt (§10): Mercador, Ferreiro, Mula (transferência para outra pessoa), Banqueiro (o
 * cofre da conta, de volta em 28/11/2026) e Mestre da evolução, cada um no seu painel. O servidor confere
 * que o herói está perto (`not_near`); na corrida, só o que mexe no poder do herói espera.
 */
export default function NpcDialog(props: {
  link: GameLink;
  request: { instance: string; title: string; npc: NpcKind };
  rpg: { hero: RpgHeroState | null } | null;
  people: { id: string; name: string }[];
  /** Estou num grupo: a janela aberta segura a largada (menos a do Mercador). */
  inGroup?: boolean;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const state = () => props.rpg?.hero ?? null;
  const role = () => {
    switch (props.request.npc) {
      case "mercador":
        return t`Mercador`;
      case "ferreiro":
        return t`Ferreiro`;
      case "banqueiro":
        return t`Mula`;
      case "cofre":
        return t`Banqueiro`;
      case "mestre":
        return t`Mestre da evolução`;
    }
  };
  return (
    <GameDialog
      id={`rpg-npc-${props.request.npc}`}
      title={props.request.title || role()}
      subtitle={props.request.title ? role() : undefined}
      onClose={props.onClose}
    >
      <Show when={state()} fallback={<ClassPicker link={props.link} />}>
        {(s) => (
          <>
            <Show
              when={
                s().run &&
                props.request.npc !== "banqueiro" &&
                props.request.npc !== "cofre"
              }
            >
              <Muted role="note">
                {props.request.npc === "mercador"
                  ? t`Seu herói está numa dungeon. Comprar e vender valem agora; poção e munição compradas entram a partir da próxima corrida, porque esta já saiu calculada.`
                  : props.request.npc === "ferreiro"
                    ? t`Seu herói está numa dungeon. Refinar, reforjar, rolar perk e desmontar o que está na mochila valem agora; a peça vestida espera a corrida acabar.`
                    : t`Seu herói está numa dungeon: evoluir e redistribuir ficam para quando a corrida acabar.`}
              </Muted>
            </Show>
            <Show
              when={
                !s().run &&
                props.request.npc !== "mercador" &&
                props.request.npc !== "banqueiro" &&
                props.request.npc !== "cofre" &&
                props.inGroup
              }
            >
              <Muted role="note">
                {t`Enquanto esta janela estiver aberta, a próxima corrida do seu grupo espera por você.`}
              </Muted>
            </Show>
            <Switch>
              <Match when={props.request.npc === "mercador"}>
                <MerchantPanel
                  link={props.link}
                  npc={props.request.instance}
                  state={s()}
                />
              </Match>
              <Match when={props.request.npc === "ferreiro"}>
                <SmithPanel
                  link={props.link}
                  npc={props.request.instance}
                  state={s()}
                />
              </Match>
              <Match when={props.request.npc === "banqueiro"}>
                <MulePanel
                  link={props.link}
                  npc={props.request.instance}
                  state={s()}
                  people={props.people}
                />
              </Match>
              <Match when={props.request.npc === "cofre"}>
                <VaultPanel
                  link={props.link}
                  npc={props.request.instance}
                  state={s()}
                />
              </Match>
              <Match when={props.request.npc === "mestre"}>
                <MasterPanel
                  link={props.link}
                  npc={props.request.instance}
                  state={s()}
                />
              </Match>
            </Switch>
          </>
        )}
      </Show>
    </GameDialog>
  );
}
