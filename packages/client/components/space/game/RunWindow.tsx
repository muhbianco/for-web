import {
  Match,
  Show,
  Switch,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  untrack,
} from "solid-js";

import { useLingui } from "@lingui/solid/macro";
import type { RunState } from "@muchat/space-client";
import type {
  RpgHeroState,
  RpgLobbyView,
  RpgStatsEvent,
} from "@muchat/space-core/game/ot/balance";
import { styled } from "styled-system/jsx";

import { Behind } from "./HuntScreen";
import { errorText } from "./gameText";
import { type GameLink, useCommands } from "./gameUi";
import type { HuntIntent } from "./huntActions";
import {
  type GainAsk,
  planRun,
  projectCast,
  projectEnd,
  projectGain,
  projectMeter,
  projectMoment,
  projectNext,
} from "./huntRun";
import type { HuntWindow } from "./huntWindow";
import { dungeonName, outcomeText } from "./partyUi";
import { feedLine, runCast } from "./runUi";
import { sceneRunOf, useStill } from "./sceneRun";
import type { VoiceLoad } from "./sceneYield";

interface RunWindowProps {
  hunt: HuntWindow;
  /** The run on screen; null while the group's first one still has to start. */
  state: RunState | null;
  lobby: RpgLobbyView | null;
  myId: string | null;
  hero: RpgHeroState | null;
  link: GameLink;
  paletteOf?: (userId: string) => number;
  /** The load of the call, read by the page (the game never imports the call). */
  voiceLoad?: () => VoiceLoad | null | undefined;
  serverNow: () => number;
  onClose: () => void;
}

/**
 * The run in the desktop app: it lives in the game's window, from the start of the group to what each
 * one takes. Here stays a small bar that says where it is, sends what the window draws and takes to the
 * server what the player asks for there.
 */
export default function RunWindow(props: RunWindowProps) {
  return (
    <Show
      when={props.hunt.screens}
      fallback={<Behind side={props.hunt.behind} onClose={props.onClose} />}
    >
      <Followed {...props} />
    </Show>
  );
}

function Followed(props: RunWindowProps) {
  const { t } = useLingui();
  const cmd = useCommands(() => props.link);
  const [gain, setGain] = createSignal<GainAsk | null>(null);
  const [reply, setReply] = createSignal<object | null>(null);
  const still = useStill(() => props.voiceLoad?.());
  let gone = false;

  const follow = () =>
    void props.hunt.followRun({
      onAction: (intent) => void act(intent),
      onReturn() {},
    });
  untrack(follow);
  onCleanup(() => {
    gone = true;
    props.hunt.closeViewer();
  });
  // Closed in the window, by its X or by "Voltar ao MuChat": the run closes here too, and it only
  // comes back when the player asks.
  createEffect(
    on(
      () => props.hunt.status(),
      (now, before) => {
        if (now === "idle" && before === "active" && !gone) props.onClose();
      },
    ),
  );

  // The state changes at each update; each part, only with what it reads.
  const run = createMemo(() => props.state?.run ?? null);
  const frame = createMemo(() => props.state?.frame ?? null);
  const end = createMemo(() => props.state?.end ?? null);
  const hero = createMemo(() => props.hero?.hero ?? null);
  const scene = createMemo(() => {
    const r = run();
    return r ? sceneRunOf(r, props.paletteOf) : null;
  });
  const cast = createMemo(() => {
    const r = run();
    return r ? projectCast(r, props.myId, hero()) : {};
  });
  const moment = createMemo(() => {
    frame();
    end();
    const me = hero();
    const st = props.state;
    return st
      ? untrack(() => ({
          moment: projectMoment(st, props.myId, me),
          meter: projectMeter(st, props.myId),
        }))
      : {};
  });
  const ended = createMemo(() => {
    const st = end() ? props.state : null;
    const { lobby, hero: mine, myId } = props;
    return st
      ? untrack(() => projectEnd(st, myId, mine, lobby))
      : { end: {}, items: {} };
  });
  const next = createMemo(() => {
    const { lobby, hero: mine, myId } = props;
    end();
    return untrack(() =>
      projectNext(props.state, lobby, myId, props.serverNow(), mine),
    );
  });
  const level = createMemo(
    () => run()?.members.find((m) => m.user_id === props.myId)?.level,
  );

  createEffect(() => {
    if (props.hunt.status() !== "active") return;
    const r = scene();
    const hud = {
      ...cast(),
      ...moment(),
      ...ended(),
      gain: projectGain(gain(), level()),
      start: next(),
      reply: reply() ?? {},
    };
    props.hunt.send({
      run: r,
      frame: frame(),
      // The seconds that came together with the frame: the window plays them all.
      fresh: untrack(() => props.state?.fresh),
      end: end()?.outcome ?? null,
      me: props.myId,
      reducedMotion: still(),
      hud,
    });
  });

  /** The window's Gain tab, once opened, follows the runs that close. */
  let again = false;
  async function load() {
    const ask = gain();
    if (!ask || gone) return;
    if (cmd.busy()) {
      again = true;
      return;
    }
    const r = await cmd.run("rpg.stats", { days: ask.days });
    if (gone) return;
    if (r?.ok) {
      const data = r.e.d as unknown as RpgStatsEvent["d"];
      setGain((x) => (x?.days === data.days ? { ...x, data, error: null } : x));
    } else if (r) {
      const error = errorText(r.code, r.reason);
      setGain((x) => x && { ...x, error });
    }
    if (again || gain()?.days !== ask.days) {
      again = false;
      void load();
    }
  }
  createEffect(
    on([() => run()?.id, () => !!end()], () => void load(), { defer: true }),
  );

  async function act(intent: HuntIntent) {
    const plan = planRun(intent, props.state, props.lobby, props.myId);
    if (plan && intent.action === "gain") {
      const days = plan[1].days as GainAsk["days"];
      setGain((x) => ({ days, data: x?.data ?? null, error: null }));
      setReply({ id: intent.id, ok: true, text: "" });
      return void load();
    }
    if (cmd.busy()) {
      setReply({
        id: intent.id,
        ok: false,
        text: t`O pedido anterior ainda está a caminho. Tente de novo.`,
      });
      return;
    }
    const r = plan && (await cmd.run(plan[0], plan[1]));
    if (again) {
      again = false;
      void load();
    }
    if (gone) return;
    setReply({
      id: intent.id,
      ok: !!r?.ok,
      text: r?.ok
        ? ""
        : r
          ? errorText(r.code, r.reason)
          : t`A corrida mudou. Confira e tente de novo.`,
    });
    if (r?.ok && intent.action === "leave") props.onClose();
  }

  /** For who listens to the page: the room, the mechanic, the fall and the end. */
  const announce = createMemo(() => {
    const st = props.state;
    if (!st) return "";
    if (st.end) return outcomeText(st.end.outcome);
    const f = frame();
    const big = f?.e.find(
      (e) => e.k === "queda" || e.k === "mecanica" || e.k === "sala",
    );
    return big
      ? (feedLine(st, runCast(st), { ...big, at: f!.s, st: f!.st } as never)
          ?.text ?? "")
      : "";
  });
  const place = () => {
    const id = run()?.dungeon ?? props.lobby?.dungeon;
    return id ? dungeonName(id) : "Idle Hunt";
  };

  return (
    <Bar role="group" aria-label={t`Corrida na janela do Idle Hunt`}>
      <div>
        <strong>{place()}</strong>
        <small role="status">
          <Switch fallback={t`Abrindo a janela do Idle Hunt…`}>
            <Match when={props.hunt.status() === "error"}>
              {t`A janela do Idle Hunt não abriu.`}
            </Match>
            <Match when={props.hunt.status() === "active"}>
              {end()
                ? `${t`Corrida encerrada`}: ${outcomeText(end()!.outcome)}`
                : run()
                  ? t`Na janela do Idle Hunt`
                  : t`A corrida está para começar`}
            </Match>
          </Switch>
        </small>
      </div>
      <Show
        when={props.hunt.status() === "error"}
        fallback={
          <button
            type="button"
            disabled={props.hunt.status() !== "active"}
            onClick={() => props.hunt.front()}
          >{t`Ver a corrida`}</button>
        }
      >
        <button type="button" onClick={follow}>{t`Tentar de novo`}</button>
      </Show>
      <button type="button" onClick={() => props.onClose()}>
        {t`Fechar`}
      </button>
      <Hidden role="status">{announce()}</Hidden>
    </Bar>
  );
}

const Bar = styled("div", {
  base: {
    position: "absolute",
    right: "12px",
    bottom: "12px",
    zIndex: 5,
    maxWidth: "calc(100% - 24px)",
    display: "flex",
    alignItems: "center",
    gap: "8px",
    padding: "8px 10px 8px 14px",
    borderRadius: "12px",
    background: "#0d0c0b",
    color: "#f3efe6",
    fontSize: "0.88em",
    boxShadow:
      "0 8px 28px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(122, 100, 64, 0.45)",
    "& > div:first-child": {
      display: "flex",
      flexDirection: "column",
      minWidth: 0,
      marginRight: "10px",
    },
    "& small": { color: "#d8bd8b" },
    "& button": {
      padding: "7px 12px",
      borderRadius: "8px",
      border: "1px solid rgba(122, 100, 64, 0.7)",
      background: "rgba(255, 255, 255, 0.06)",
      color: "inherit",
      font: "inherit",
      cursor: "pointer",
      whiteSpace: "nowrap",
      "&:hover": { background: "rgba(255, 255, 255, 0.13)" },
      "&:focus-visible": { outline: "2px solid #e6bf7e" },
      "&:disabled": { opacity: 0.55, cursor: "default" },
    },
  },
});
const Hidden = styled("span", {
  base: {
    position: "absolute",
    width: "1px",
    height: "1px",
    overflow: "hidden",
    clip: "rect(0 0 0 0)",
    whiteSpace: "nowrap",
  },
});
