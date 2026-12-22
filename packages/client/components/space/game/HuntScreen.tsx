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

import {
  useDesktopUpdate,
  useWebClientStale,
} from "@revolt/ui/components/features/desktop/DesktopUpdate";
import { Symbol } from "@revolt/ui/components/utils/Symbol";

import { createChest } from "./createChest";
import { supplyShopping } from "./dungeonUi";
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
  type HuntRaise,
  type HuntRoute,
  HOLDS_GROUP,
  HUNT_CLASSES,
  Insights,
  comparable,
  projectAccount,
  projectBattle,
  projectNewcomer,
  projectPlan,
  projectRaise,
} from "./huntAccount";
import {
  type HuntIntent,
  doneText,
  failText,
  planIntent,
  sendCommands,
  studyIntent,
} from "./huntActions";
import { HuntBar } from "./HuntBar";
import { BuildDraft, projectBuild } from "./huntBuild";
import type { HuntSession } from "./huntSession";
import { type TvData, planTv } from "./huntTv";
import { useSupply } from "./useSupply";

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
/** How often the numbers of the training go again. */
const TRAINING_MS = 5_000;
/** An opening faster than this says nothing in the chat: the panel is already the answer. */
const SLOW_MS = 400;

interface HuntScreenProps {
  link: GameLink;
  rpg: { hero: RpgHeroState | null; serverNow: number; at: number };
  place: HuntPlace;
  name: string;
  people: { id: string; name: string }[];
  inGroup: boolean;
  peers: number;
  calm: boolean;
  /** The TV: the group and the destinations, one of them in full. */
  tv?: TvData | null;
  look?: (dungeon: string, size: number) => object;
  /** The runs to watch, and the hero's own ("Batalha", on every screen). */
  watch?: (id: string) => void;
  knows?: (id: string) => boolean;
  /** The page saw the hero's run end; the account may still say otherwise. */
  over?: boolean;
  onClose: () => void;
  /** The answer of something asked before the screen closed. */
  onNotice: (text: string) => void;
}

/** A screen that lives in the game's window: the card that stands for it here. */
export default function HuntScreen(
  props: HuntScreenProps & {
    /** Null when the app and this page speak different versions of the screens. */
    session: HuntSession | null;
    behind: "app" | "page";
  },
) {
  return (
    <Show
      when={props.session}
      fallback={<Behind side={props.behind} onClose={props.onClose} />}
    >
      {(session) => <Opened {...props} session={session()} />}
    </Show>
  );
}

/** The account has not come from the server yet. */
export function Waiting(props: { title: string; onClose: () => void }) {
  const { t } = useLingui();
  return (
    <GameDialog id="rpg-window" title={props.title} onClose={props.onClose}>
      <Where role="status">{t`Carregando…`}</Where>
    </GameDialog>
  );
}

/** The new side waits for the other: the app updates itself, the page only has to load again. */
export function Behind(props: { side: "app" | "page"; onClose: () => void }) {
  const { t } = useLingui();
  const update = useDesktopUpdate();
  const web = useWebClientStale();
  return (
    <GameDialog id="rpg-window" title="Idle Hunt" onClose={props.onClose}>
      <Where role="status">
        <Symbol size={26}>system_update_alt</Symbol>
        <span>
          {props.side === "app"
            ? t`As telas do Idle Hunt pedem a versão nova do MuChat. Ela baixa sozinha; quando estiver pronta, é só reiniciar.`
            : t`O MuChat já atualizou. Recarregue a página para abrir as telas do Idle Hunt.`}
        </span>
      </Where>
      <Row>
        <Show
          when={props.side === "app"}
          fallback={
            <Btn type="button" data-tone="primary" onClick={web.apply}>
              {t`Recarregar`}
            </Btn>
          }
        >
          <Btn
            type="button"
            data-tone="primary"
            disabled={update.state() !== "ready"}
            onClick={update.install}
          >
            {update.state() === "ready"
              ? t`Reiniciar e atualizar`
              : t`Aguardando a atualização`}
          </Btn>
        </Show>
        <Btn type="button" onClick={props.onClose}>
          {t`Fechar`}
        </Btn>
      </Row>
    </GameDialog>
  );
}

/**
 * Sends the account to the window, takes what the player asks for to the server and says here where
 * the screen is. Mounted once per opening.
 */
function Opened(props: HuntScreenProps & { session: HuntSession }) {
  const { t } = useLingui();
  // Solid props are getters; the opening itself never changes.
  // eslint-disable-next-line solid/reactivity
  const { session, link, place } = props;
  const insights = new Insights();
  const draft = new BuildDraft();
  const chest =
    place.route === "bau" ? createChest(link, place.instance) : null;
  const supply =
    place.route === "mercador"
      ? useSupply(() => link, {
          key: () => JSON.stringify(props.rpg.hero?.hero.belt ?? null),
          paused: () =>
            !props.inGroup || !props.rpg.hero || !!props.rpg.hero.run,
        })
      : null;
  const [phase, setPhase] = createSignal<"opening" | "open" | "failed">(
    "opening",
  );
  const [busy, setBusy] = createSignal(false);
  const [slow, setSlow] = createSignal(false);
  const open = () => phase() === "open";
  let route = place.route;
  let raise: HuntRaise | null = null;
  let gone = false;
  let sent = "";
  let slowly: ReturnType<typeof setTimeout> | undefined;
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
    draft,
    raise,
    shopping: props.inGroup ? supplyShopping(supply?.(), state.hero) : null,
    over: props.over,
  });
  const account = (compareMs = 0): object => {
    const state = props.rpg.hero;
    if (!state) return projectNewcomer(props.name, classesOf(link));
    if (route === "tv") {
      const active = HUNT_CLASSES.indexOf(state.hero.cls);
      return {
        active,
        classes: { [active]: {} },
        player: props.name,
        level: state.hero.level,
        expedition: props.tv,
        battle: projectBattle(state, props.over),
      };
    }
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
    if (route === "tv") return refresh();
    clearTimeout(comparing);
    comparing = setTimeout(() => {
      const state = props.rpg.hero;
      if (gone || !open() || !state) return;
      if (insights.work(state.hero, comparable(input(state)), SLICE_MS))
        compare();
      else refresh();
    }, REST_MS);
  }

  /** What the page answers by itself: only the part of the account that it changes. */
  function study(intent: HuntIntent, hero: RpgHeroState["hero"]): boolean {
    const asked = studyIntent(intent, {
      route,
      instance: place.instance,
      hero,
      draft,
    });
    if (!asked) return false;
    if (asked.kind === "raise") ({ raise } = asked);
    session.update(place.instance, {
      partial: true,
      ...(asked.kind === "draft"
        ? { build: projectBuild(hero, draft) ?? {} }
        : asked.kind === "raise"
          ? { raise: projectRaise(hero, raise) }
          : { gear_plan: projectPlan(hero) }),
    });
    return true;
  }

  /** "Batalha": the hero's run takes the window, and this screen is over. */
  async function battle(intent: HuntIntent) {
    const mine = props.over ? undefined : props.rpg.hero?.run?.id;
    setBusy(true);
    // From another device, or after a reload, the page may not follow it yet.
    if (mine && !props.knows?.(mine))
      await sendCommands(link, [["rpg.run.watch", { id: mine }]]);
    const id = !gone && mine && props.knows?.(mine) ? mine : null;
    if (id) await session.awaitRun();
    setBusy(false);
    if (id) {
      // The window already changed to the run: its bar has to come even if this screen went meanwhile.
      props.watch?.(id);
      // The TV closes by itself: watching a run is leaving it.
      if (!gone && route !== "tv") props.onClose();
    } else if (!gone) {
      const label = t`A batalha já terminou.`;
      session.result(intent.id, false, label, account());
    }
  }

  async function act(intent: HuntIntent) {
    const before = props.rpg.hero?.hero ?? null;
    if (busy() || gone) return;
    if (intent.action === "battle") return void battle(intent);
    const tv = route === "tv" && before ? props.tv : null;
    if (before && !tv && study(intent, before)) return;
    if (tv && intent.action === "look") {
      const { dungeon, size } = intent.params;
      session.update(place.instance, {
        partial: true,
        dungeon: props.look?.(String(dungeon), Number(size)) ?? {},
      });
      return;
    }
    const plan = tv
      ? planTv(intent, place.instance, tv)
      : planIntent(intent, {
          route,
          instance: place.instance,
          hero: before,
          draft,
        });
    let ok = false;
    let label = t`A conta mudou. Confira e tente de novo.`;
    if (plan && !busy()) {
      setBusy(true);
      const watchId =
        tv && intent.action === "watch" ? String(intent.params.id) : null;
      const outcome =
        watchId && props.knows?.(watchId)
          ? { ok: true as const }
          : await sendCommands(link, plan);
      if (!gone && watchId && outcome.ok) {
        if (!props.knows?.(watchId)) {
          setBusy(false);
          session.result(
            intent.id,
            false,
            t`A corrida saiu do ar. Escolha outra.`,
            account(),
          );
          return;
        }
        // watchRun closes the TV at once: the run takes the window before that, and its panel, the
        // answers.
        await session.awaitRun();
        setBusy(false);
        if (!gone) props.watch?.(watchId);
        return;
      }
      if (chest && !gone) await chest.load();
      setBusy(false);
      ({ ok } = outcome);
      if (intent.action === "spend") {
        // Without an answer nobody knows what was bought: the marks go out, never twice.
        if (outcome.ok || outcome.code === "timeout") draft.clear();
        else draft.sent(outcome.done);
      }
      if (ok && intent.action === "attrs") raise = null;
      label = outcome.ok
        ? tv
          ? intent.action === "start"
            ? t`Preparando a caçada…`
            : t`Grupo atualizado.`
          : doneText(intent, route, before, props.rpg.hero?.hero ?? null)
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
    setPhase("opening");
    clearTimeout(slowly);
    setSlow(false);
    slowly = setTimeout(() => setSlow(true), SLOW_MS);
    route = props.rpg.hero ? place.route : "classes";
    if (chest && !chest.chest())
      await (chest.error() ? chest.load() : chest.settled());
    if (gone) return;
    if (chest && !chest.chest()) return void setPhase("failed");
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
        onReturn: props.onClose,
        onLost: (failed) => (failed ? setPhase("failed") : props.onClose()),
      },
    );
    if (gone || shown === "dropped") return;
    setPhase(shown === "shown" ? "open" : "failed");
    if (open()) compare();
  }

  // What the page has as text or by identity, so another patch of the map is not a change here.
  const hero = createMemo(() => props.rpg.hero);
  const around = createMemo(() =>
    JSON.stringify([
      place.route === "banqueiro" ? props.people : [],
      props.inGroup,
      props.peers,
      supply?.() ?? null,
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
  createEffect(
    on(
      () => props.tv,
      () => refresh(),
      { defer: true },
    ),
  );

  const over = createMemo(() => !!props.over);
  createEffect(on(over, () => refresh(), { defer: true }));

  const training =
    place.route === "treino" ? setInterval(refresh, TRAINING_MS) : undefined;
  onMount(() => void show());
  onCleanup(() => {
    gone = true;
    clearTimeout(slowly);
    clearTimeout(updating);
    clearTimeout(comparing);
    clearInterval(training);
    session.hide();
  });

  const name = () =>
    place.route === "perfil"
      ? t`Herói`
      : place.route === "classes"
        ? t`Classes`
        : place.route === "tv" || !place.title
          ? "Idle Hunt"
          : place.title;
  const waits = () => props.inGroup && HOLDS_GROUP.includes(place.route);

  /** The panel is there to be seen: the map stays free, with a small bar in its corner. */
  const bar = () => (
    <Show when={open() || slow()}>
      <HuntBar role="group" aria-label={t`Tela do Idle Hunt`}>
        <div>
          <strong>{name()}</strong>
          <small role="status">
            {!open()
              ? t`Abrindo a janela do Idle Hunt…`
              : waits()
                ? t`A próxima corrida do grupo espera você fechar.`
                : t`Na janela do Idle Hunt`}
          </small>
        </div>
        <button
          type="button"
          disabled={!open()}
          onClick={() => session.reveal()}
        >
          {t`Ver`}
        </button>
        <button type="button" onClick={() => props.onClose()}>
          {t`Fechar`}
        </button>
      </HuntBar>
    </Show>
  );
  const card = () => (
    <GameDialog id="rpg-window" title="Idle Hunt" onClose={props.onClose}>
      <Where role="status">
        <Symbol size={26}>
          {open()
            ? "desktop_windows"
            : phase() === "failed"
              ? "error"
              : "hourglass_top"}
        </Symbol>
        <span>
          {open()
            ? t`Esta tela está aberta na janela do Idle Hunt.`
            : phase() === "failed"
              ? (chest?.error() ?? t`A janela do Idle Hunt não abriu.`)
              : t`Abrindo a janela do Idle Hunt…`}
        </span>
      </Where>
      <Show when={waits()}>
        <Muted role="note">
          {t`Enquanto esta janela estiver aberta, a próxima corrida do seu grupo espera por você.`}
        </Muted>
      </Show>
      <Row>
        <Btn
          type="button"
          data-tone="primary"
          disabled={phase() === "opening" || busy()}
          onClick={() => void show()}
        >
          {phase() === "failed" ? t`Tentar de novo` : t`Trazer para a frente`}
        </Btn>
        <Btn type="button" onClick={props.onClose}>
          {t`Fechar`}
        </Btn>
      </Row>
    </GameDialog>
  );
  return (
    <Show when={session.panel && phase() !== "failed"} fallback={card()}>
      {bar()}
    </Show>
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
