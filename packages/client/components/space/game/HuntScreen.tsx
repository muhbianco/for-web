import {
  Show,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  onMount,
} from "solid-js";

import { useLingui } from "@lingui/solid/macro";
import type { RpgHeroState } from "@muchat/space-core/game/ot/balance";
import { styled } from "styled-system/jsx";

import { Symbol } from "@revolt/ui/components/utils/Symbol";

import { createChest } from "./createChest";
import {
  type GameLink,
  Btn,
  GameDialog,
  Muted,
  Row,
  classesOf,
} from "./gameUi";
import {
  type HuntInput,
  type HuntRoute,
  HOLDS_GROUP,
  Insights,
  comparable,
  projectAccount,
  projectNewcomer,
} from "./huntAccount";
import {
  type HuntIntent,
  doneText,
  failText,
  planIntent,
  sendCommands,
} from "./huntActions";
import type { HuntSession } from "./huntSession";

/** A screen the page would open here: one opening, one key. */
export interface HuntPlace {
  key: string;
  route: HuntRoute;
  /** The NPC, the chest or the training zone; for the hero's screens, just a name. */
  instance: string;
  title: string;
}

/** Changes that arrive together go in one message. */
const UPDATE_MS = 250;
/** The comparison takes its turn: a slice, then the rest of the page (and the call). */
const SLICE_MS = 6;
const REST_MS = 6;
/** What fits before the first message: a common bag goes already compared. */
const FIRST_MS = 14;

/**
 * The place of a dialog while its screen is in the game's window: sends the account there, takes what
 * the player asks for to the server and says here where the screen is. Mounted once per opening.
 */
export default function HuntScreen(props: {
  session: HuntSession;
  link: GameLink;
  rpg: { hero: RpgHeroState | null; serverNow: number; at: number };
  place: HuntPlace;
  name: string;
  people: { id: string; name: string }[];
  inGroup: boolean;
  peers: number;
  calm: boolean;
  onClose: () => void;
  /** The player asked for the chat's version of a screen. */
  onLegacy: (screen: string) => void;
  /** The same screen, but here. */
  onHere: () => void;
  onFailed: () => void;
  /** The answer of something asked before the screen closed. */
  onNotice: (text: string) => void;
}) {
  const { t } = useLingui();
  // Solid props are getters; the opening itself never changes.
  // eslint-disable-next-line solid/reactivity
  const { session, link, place } = props;
  const insights = new Insights();
  const chest =
    place.route === "bau" ? createChest(link, place.instance) : null;
  const [open, setOpen] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  let route = place.route;
  let gone = false;
  let sent = "";
  let updating: ReturnType<typeof setTimeout> | undefined;
  let comparing: ReturnType<typeof setTimeout> | undefined;

  const input = (state: RpgHeroState): HuntInput => ({
    route,
    player: props.name,
    state,
    clock: props.rpg.serverNow + Date.now() - props.rpg.at,
    offered: classesOf(link),
    people: props.people,
    inGroup: props.inGroup,
    title: place.title,
    instance: place.instance,
    peers: props.peers,
    chest: chest?.chest() ?? null,
    insights,
  });
  const account = (compareMs = 0): object => {
    const state = props.rpg.hero;
    if (!state) return projectNewcomer(props.name, classesOf(link));
    const from = input(state);
    if (compareMs > 0) insights.work(state.hero, comparable(from), compareMs);
    return projectAccount(from);
  };

  function refresh() {
    updating ??= setTimeout(() => {
      updating = undefined;
      if (gone || busy() || !open()) return;
      const data = account();
      const text = JSON.stringify(data);
      if (text === sent) return;
      sent = text;
      session.update(place.instance, data);
    }, UPDATE_MS);
  }
  function compare() {
    clearTimeout(comparing);
    comparing = setTimeout(() => {
      const state = props.rpg.hero;
      if (gone || !open() || !state) return;
      if (insights.work(state.hero, comparable(input(state)), SLICE_MS))
        compare();
      else refresh();
    }, REST_MS);
  }

  async function act(intent: HuntIntent) {
    const before = props.rpg.hero?.hero ?? null;
    const plan = planIntent(intent, {
      route,
      instance: place.instance,
      hero: before,
    });
    let ok = false;
    let label = t`A conta mudou. Confira e tente de novo.`;
    if (plan && !busy()) {
      setBusy(true);
      const outcome = await sendCommands(link, plan);
      if (chest && !gone) await chest.load();
      setBusy(false);
      ({ ok } = outcome);
      label = outcome.ok
        ? doneText(intent, route, before, props.rpg.hero?.hero ?? null)
        : failText(outcome, intent);
      if (gone) return props.onNotice(label);
    }
    const data = account(FIRST_MS);
    sent = JSON.stringify(data);
    session.result(intent.id, ok, label, data);
    // The first hero was made at the counter of an NPC: now the counter.
    if (ok && !before && place.route !== "perfil") void show();
    else compare();
  }

  async function show() {
    setOpen(false);
    route = props.rpg.hero ? place.route : "classes";
    if (chest && !chest.chest()) await chest.settled();
    if (gone) return;
    if (chest && !chest.chest()) return props.onHere();
    const shown = await session.present(
      {
        route,
        source: place.instance,
        calm: props.calm,
        data() {
          const data = account(FIRST_MS);
          sent = JSON.stringify(data);
          return data;
        },
      },
      {
        onAction: (intent) => void act(intent),
        onReturn: (legacy) =>
          legacy ? props.onLegacy(legacy) : props.onClose(),
        onLost: (failed) => (failed ? props.onFailed() : props.onClose()),
      },
    );
    if (gone || shown === "dropped") return;
    if (shown === "failed") return props.onFailed();
    setOpen(true);
    compare();
  }

  // What the page has as text or by identity, so another patch of the map is not a change here.
  const hero = createMemo(() => props.rpg.hero);
  const around = createMemo(() =>
    JSON.stringify([
      place.route === "banqueiro" ? props.people : [],
      props.inGroup,
      props.peers,
    ]),
  );
  createEffect(
    on(
      () => [hero(), chest?.chest()],
      () => compare(),
      { defer: true },
    ),
  );
  createEffect(on(around, () => refresh(), { defer: true }));

  onMount(() => void show());
  onCleanup(() => {
    gone = true;
    clearTimeout(updating);
    clearTimeout(comparing);
    session.hide();
  });

  return (
    <GameDialog id="rpg-window" title="Idle Hunt" onClose={props.onClose}>
      <Where role="status">
        <Symbol size={26}>
          {open() ? "desktop_windows" : "hourglass_top"}
        </Symbol>
        <span>
          {open()
            ? t`Esta tela está aberta na janela do Idle Hunt.`
            : t`Abrindo a janela do Idle Hunt…`}
        </span>
      </Where>
      <Show when={props.inGroup && HOLDS_GROUP.includes(place.route)}>
        <Muted role="note">
          {t`Enquanto esta janela estiver aberta, a próxima corrida do seu grupo espera por você.`}
        </Muted>
      </Show>
      <Row>
        <Btn
          type="button"
          data-tone="primary"
          disabled={!open() || busy()}
          onClick={() => void show()}
        >
          {t`Trazer para a frente`}
        </Btn>
        <Btn type="button" onClick={props.onHere}>
          {t`Abrir aqui no chat`}
        </Btn>
        <Btn type="button" onClick={props.onClose}>
          {t`Fechar`}
        </Btn>
      </Row>
    </GameDialog>
  );
}

const Where = styled("p", {
  base: {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    margin: "4px 0 14px",
    fontSize: "1rem",
  },
});
