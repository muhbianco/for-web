import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
} from "solid-js";

import { useLingui } from "@lingui/solid/macro";
import type { SpaceUiState } from "@muchat/space-client";
import {
  type DungeonDef,
  type RpgHeroState,
  type RpgLobbyView,
  CLASSES,
  SIGNATURE_CATEGORIES,
  dungeonById,
} from "@muchat/space-core/game/ot/balance";
import { styled } from "styled-system/jsx";

import { ClassPicker } from "./ClassPicker";
import DungeonDetail, { Tag, xpTone } from "./DungeonDetail";
import {
  KindFilter,
  KindLegend,
  Recommended,
  RegionBlock,
} from "./DungeonPicker";
import { askedLegend, lobbyNotes, rolesNote, xpPace } from "./dungeonText";
import {
  type DungeonFilter,
  type XpView,
  askedGroupXp,
  dungeonCatalog,
  dungeonRow,
  joinView,
  membersWithoutRegion,
  partySizeFor,
  readinessOf,
  supplyView,
  xpParty,
  xpView,
} from "./dungeonUi";
import {
  askedGroupLabel,
  capabilityHint,
  capabilityName,
  joinFillsText,
  joinGroupText,
  joinMissingText,
  roleName,
  signatureHint,
  signatureName,
  xpHoldsText,
  xpPerLevel,
  xpPerWin,
  xpTag,
} from "./gameText";
import {
  type GameLink,
  Btn,
  GameDialog,
  Muted,
  Notice,
  Panel,
  Row,
  Section,
  useCommands,
} from "./gameUi";
import HuntScreen, { Waiting } from "./HuntScreen";
import { destinations, projectDungeon, projectTv, regionsOf } from "./huntTv";
import type { HuntWindow } from "./huntWindow";
import { dungeonName, partyState, roles } from "./partyUi";
import RankView from "./RankView";
import { useSupply } from "./useSupply";

/** O que a TV usa do SpaceView além dos comandos. */
export interface TvLink extends GameLink {
  requestBoard(): void;
  knowsRun(id: string): boolean;
  watchRun(id: string): void;
  watchTv(): void;
}

/**
 * A TV com o Idle Hunt (§12): o meu grupo primeiro (o que importa agora), com os papéis cobertos e
 * o que falta para começar; os grupos desta TV para entrar; as corridas do Espaço para assistir; e
 * a escolha de DG (26/11/2026): as recomendadas para o nível, a legenda dos tipos, o catálogo por
 * região com "Concluída" e a trava do Chefe de Região, e o detalhe de cada DG com o que cai e a
 * chance de cada raridade. Em cada DG, o XP de uma vitória no nível do herói (D129). Sem relógio em
 * lugar nenhum (D21). Em cada grupo aberto, o que entrar dá a mim e ao grupo (D132).
 */
export default function TvMenu(props: {
  link: TvLink;
  native?: {
    window: HuntWindow;
    rpg: { hero: RpgHeroState | null; serverNow: number; at: number } | null;
    name: string;
    calm: boolean;
    notice: (label: string) => void;
    runId: string | undefined;
    /** The page saw the hero's own run end. */
    over: boolean;
  };
  request: { instance: string; title: string };
  hero: RpgHeroState | null;
  lobbies: RpgLobbyView[];
  mine: RpgLobbyView | null;
  board: SpaceUiState["board"];
  roomTitle: (roomId: string) => string | null;
  myId: string | null;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const cmd = useCommands(() => props.link);
  const [app, setApp] = createSignal<"home" | "idle" | "rank">("home");
  const [filter, setFilter] = createSignal<DungeonFilter>("todas");
  const [open, setOpen] = createSignal<number | null>(null);
  const [changing, setChanging] = createSignal(false);
  /** A DG aberta no detalhe (o que cai e as chances). */
  const [detail, setDetail] = createSignal<string | null>(null);
  props.link.requestBoard();
  const timer = setInterval(() => props.link.requestBoard(), 5000);
  onCleanup(() => clearInterval(timer));

  const level = () => props.hero?.hero.level ?? 1;
  const cls = () => props.hero?.hero.cls ?? "guerreiro";
  const cleared = () => props.hero?.cleared ?? [];
  const leader = () => props.mine?.leader === props.myId;
  /** D140: as minhas poções e o cinto; quando mudam, o aviso de poções do grupo pergunta de novo. */
  const myPotions = createMemo(() => {
    const h = props.hero?.hero;
    return h ? JSON.stringify([h.potions, h.belt, h.supplies]) : "";
  });
  const joinable = () => props.lobbies.filter((l) => l.id !== props.mine?.id);
  const runs = () => props.board?.runs ?? [];
  const where = (room: string) => props.roomTitle(room) ?? t`outra sala`;
  const groups = createMemo(() => dungeonCatalog(level(), cleared(), filter()));
  const isOpen = (index: number, current: boolean) =>
    open() === index || (open() === null && current);
  /** As chances abrem no tamanho do meu grupo; sem grupo, no que a DG pede (D130). */
  const partyOf = (d: DungeonDef) =>
    partySizeFor(d, props.mine?.members.length);
  /** D129: o meu grupo para a conta do XP (os níveis e qual deles sou eu); sem grupo, sozinho. */
  const xpGroup = createMemo(() => {
    const members = props.mine?.members;
    if (!members) return null;
    const me = members.findIndex((m) => m.user_id === props.myId);
    return me < 0 ? null : { levels: members.map((m) => m.level), me };
  });
  /** O XP de uma vitória na DG, para mim, com a taxa do servidor em vigor. */
  const xpOf = (d: DungeonDef, size = partyOf(d)) =>
    xpView(d, xpParty(d, level(), size, xpGroup()), props.hero?.rates.exp ?? 1);
  /** D132: o XP de uma vitória para mim com o grupo que a DG pede, quando o meu é menor. */
  const askedXpOf = (d: DungeonDef, size: number) =>
    askedGroupXp(
      d,
      xpParty(d, level(), size, xpGroup()),
      props.hero?.rates.exp ?? 1,
    );
  const picking = () => !props.mine || (leader() && changing());
  const shown = () => {
    const id = detail();
    return id ? (dungeonById(id) ?? null) : null;
  };

  const choose = (d: DungeonDef) => {
    if (props.mine && leader()) {
      void cmd.run("rpg.lobby.dungeon", { dungeon: d.id }).then((r) => {
        if (!r?.ok) return;
        setChanging(false);
        setDetail(null);
      });
      return;
    }
    void cmd
      .run("rpg.lobby.create", {
        tv: props.request.instance,
        dungeon: d.id,
      })
      .then((r) => r?.ok && setDetail(null));
  };
  /** O botão do detalhe: criar o grupo, levar o meu grupo para ela, ou nada (não sou o líder). */
  const actionFor = (d: DungeonDef) => {
    const row = dungeonRow(d, level(), cleared());
    if (props.mine && !leader())
      return {
        label: t`Só quem lidera o grupo troca a dungeon`,
        disabled: true,
      };
    if (props.mine?.dungeon === d.id)
      return { label: t`O seu grupo já está aqui`, disabled: true };
    return {
      label: props.mine
        ? t`Levar o grupo para esta dungeon`
        : t`Criar um grupo nesta dungeon`,
      disabled: row.lock !== null,
    };
  };
  const watch = (id: string) => {
    if (props.link.knowsRun(id)) return props.link.watchRun(id);
    void cmd
      .run("rpg.run.watch", { id })
      .then((r) => r?.ok && props.link.watchRun(id));
  };

  const windowOn = () => app() === "idle" && !!props.native?.window.app;
  const forecast = useSupply(() => props.link, {
    key: () =>
      JSON.stringify([
        windowOn(),
        props.mine?.id,
        props.mine?.members,
        props.mine?.dungeon,
        props.mine?.runs,
        myPotions(),
      ]),
    paused: () => !windowOn() || !props.mine || props.mine.state === "running",
  });
  // Changes to the room, chat and board do not invalidate 197 XP calculations.
  const catalogKey = createMemo(() =>
    windowOn() && props.hero
      ? JSON.stringify([
          props.hero.hero.level,
          props.hero.rates.exp,
          props.hero.cleared,
          props.myId,
          props.mine?.members.map((m) => [m.user_id, m.level, m.regions]),
        ])
      : "",
  );
  const routes = createMemo(
    on(catalogKey, (key) =>
      key && props.hero ? destinations(props.hero, props.mine, props.myId) : [],
    ),
  );
  const regions = createMemo(
    on(catalogKey, (key) => (key && props.hero ? regionsOf(props.hero) : [])),
  );
  const tv = createMemo(() => {
    const clock = props.native?.rpg;
    if (!windowOn() || !props.hero || !clock) return null;
    return projectTv(
      {
        instance: props.request.instance,
        me: props.myId,
        hero: props.hero,
        mine: props.mine,
        lobbies: props.lobbies,
        board: props.board,
        supply: props.mine ? supplyView(props.mine, forecast()) : null,
        now: clock.serverNow + Date.now() - clock.at,
        roomTitle: props.roomTitle,
      },
      routes(),
      regions(),
    );
  });
  let previousRun: string | undefined;
  function openHunt() {
    previousRun = props.native?.runId;
    setApp("idle");
  }
  // Keep the portal up during preparation. Only hand off once the viewer owns the run.
  createEffect(() => {
    const host = props.native;
    if (
      windowOn() &&
      host?.runId &&
      host.runId !== previousRun &&
      (host.window.status() === "active" || host.window.status() === "error")
    )
      props.onClose();
  });
  const local = () => (
    <GameDialog
      id="rpg-tv"
      title={
        app() === "idle"
          ? t`Idle Hunt`
          : app() === "rank"
            ? t`Ranking`
            : props.request.title
      }
      subtitle={
        app() === "idle"
          ? t`Dungeons em grupo`
          : app() === "rank"
            ? t`Quem foi mais longe nas dungeons, em todo o Muchat`
            : undefined
      }
      onClose={props.onClose}
    >
      <Show when={app() === "home"}>
        <Apps role="list" aria-label={t`Apps da TV`}>
          <AppTile
            type="button"
            role="listitem"
            onClick={() => props.link.watchTv()}
          >
            <strong>♪ {t`Music`}</strong>
            <Muted>{t`O vídeo ou a música da sala, para todos`}</Muted>
          </AppTile>
          <AppTile
            type="button"
            role="listitem"
            data-app="idle"
            onClick={openHunt}
          >
            <strong>⚔ {t`Idle Hunt`}</strong>
            <Muted>
              {props.mine
                ? t`Seu grupo: ${dungeonName(props.mine.dungeon)}`
                : runs().length > 0
                  ? t`${runs().length} corridas rolando`
                  : t`Dungeons em grupo`}
            </Muted>
          </AppTile>
          <AppTile
            type="button"
            role="listitem"
            data-app="rank"
            onClick={() => setApp("rank")}
          >
            <strong>🏆 {t`Ranking`}</strong>
            <Muted>{t`Quem foi mais longe, sozinho e em grupo`}</Muted>
          </AppTile>
        </Apps>
      </Show>

      <Show when={app() === "rank"}>
        <Row>
          <Btn
            type="button"
            data-size="sm"
            data-tone="quiet"
            onClick={() => setApp("home")}
          >
            ← {t`Apps`}
          </Btn>
        </Row>
        <RankView link={props.link} myId={props.myId} />
      </Show>

      <Show when={app() === "idle"}>
        <Show when={props.hero} fallback={<ClassPicker link={props.link} />}>
          <Show when={shown()}>
            {(d) => {
              const row = () => dungeonRow(d(), level(), cleared());
              return (
                <>
                  <Notice error={cmd.error()} />
                  <DungeonDetail
                    def={d()}
                    cls={cls()}
                    done={row().done}
                    lock={row().lock}
                    recommended={row().recommended}
                    challenge={row().challenge}
                    party={partyOf(d())}
                    xp={(size) => xpOf(d(), size)}
                    action={actionFor(d())}
                    busy={cmd.busy()}
                    onAction={() => choose(d())}
                    onBack={() => setDetail(null)}
                  />
                </>
              );
            }}
          </Show>
          <Show when={!shown()}>
            <Row>
              <Btn
                type="button"
                data-size="sm"
                data-tone="quiet"
                onClick={() => setApp("home")}
              >
                ← {t`Apps`}
              </Btn>
              <Muted>{t`Seu herói: nível ${level()}`}</Muted>
            </Row>
            <Notice error={cmd.error()} />

            <Show when={props.mine}>
              {(l) => (
                <MyGroup
                  link={props.link}
                  lobby={l()}
                  myPotions={myPotions()}
                  myId={props.myId}
                  leader={leader()}
                  busy={cmd.busy()}
                  onStart={() =>
                    void cmd
                      .run("rpg.lobby.start", {})
                      .then((r) => r?.ok && props.onClose())
                  }
                  onLoop={(on) => void cmd.run("rpg.lobby.loop", { on })}
                  onLeave={(disband) =>
                    void cmd.run(
                      "rpg.lobby.leave",
                      disband ? { disband: true } : {},
                    )
                  }
                  onChange={() => setChanging(!changing())}
                  changing={changing()}
                  xp={(() => {
                    const def = dungeonById(l().dungeon);
                    return def ? xpOf(def, l().members.length) : null;
                  })()}
                  askedXp={(() => {
                    const def = dungeonById(l().dungeon);
                    return def ? askedXpOf(def, l().members.length) : null;
                  })()}
                  onShow={() => setDetail(l().dungeon)}
                />
              )}
            </Show>

            <Show when={!props.mine && joinable().length > 0}>
              <Section aria-label={t`Grupos nesta TV`}>
                <h3>{t`Grupos nesta TV`}</h3>
                <For each={joinable()}>
                  {(l) => {
                    const d = () => dungeonById(l.dungeon);
                    const lock = () => {
                      const def = d();
                      return def
                        ? dungeonRow(def, level(), cleared()).lock
                        : null;
                    };
                    // D132: o que entrar dá a mim e ao grupo, só onde dá para entrar.
                    const join = createMemo(() => {
                      const def = d();
                      const hero = props.hero?.hero;
                      if (!def || !hero || lock() || l.members.length >= l.max)
                        return null;
                      return joinView(
                        def,
                        l.members,
                        { level: hero.level, cls: hero.cls },
                        props.hero?.rates.exp ?? 1,
                      );
                    });
                    return (
                      <Panel>
                        <Row>
                          <strong>{dungeonName(l.dungeon)}</strong>
                          <Muted>
                            {l.members.length}/{l.max} · {partyState(l)}
                          </Muted>
                        </Row>
                        <Muted>
                          {l.members
                            .map(
                              (m) =>
                                `${m.name} (${CLASSES[m.cls].titles[1]} ${m.level})`,
                            )
                            .join(", ")}
                        </Muted>
                        <Show when={join()}>
                          {(j) => (
                            <>
                              <Show when={j().xp}>
                                {(v) => (
                                  <XpRow
                                    aria-label={t`Experiência por vitória, entrando`}
                                  >
                                    <Muted>{t`Entrando, para você:`}</Muted>
                                    <strong>{xpPerWin(v())}</strong>
                                    <Show when={v().tone !== "full"}>
                                      <Tag data-tone={xpTone(v())}>
                                        {xpTag(v())}
                                      </Tag>
                                    </Show>
                                    <Show when={xpPerLevel(v())}>
                                      {(pace) => <Muted>{pace()}</Muted>}
                                    </Show>
                                  </XpRow>
                                )}
                              </Show>
                              <Show
                                when={joinGroupText(d()?.kind ?? "cacada", j())}
                              >
                                {(s) => (
                                  <Muted role="note">
                                    {j().group === "reaches" ? "✓" : "⚠"} {s()}
                                  </Muted>
                                )}
                              </Show>
                              <Show when={j().fills}>
                                {(role) => (
                                  <Muted role="note">
                                    ✓ {joinFillsText(role())}
                                  </Muted>
                                )}
                              </Show>
                              <Show when={joinMissingText(j().missing)}>
                                {(s) => <Muted role="note">⚠ {s()}</Muted>}
                              </Show>
                            </>
                          )}
                        </Show>
                        <Btn
                          type="button"
                          data-tone="primary"
                          disabled={
                            cmd.busy() || !!lock() || l.members.length >= l.max
                          }
                          onClick={() =>
                            void cmd.run("rpg.lobby.join", {
                              tv: props.request.instance,
                              id: l.id,
                            })
                          }
                        >
                          {lock()?.why === "region"
                            ? t`Conclua a região antes`
                            : t`Entrar no grupo`}
                        </Btn>
                        <Show when={d()}>
                          {(def) => (
                            <Btn
                              type="button"
                              data-size="sm"
                              data-tone="quiet"
                              onClick={() => setDetail(def().id)}
                            >
                              {t`Ver o que cai`}
                            </Btn>
                          )}
                        </Show>
                      </Panel>
                    );
                  }}
                </For>
              </Section>
            </Show>

            <Show when={runs().length > 0}>
              <Section aria-label={t`Corridas rolando`}>
                <h3>{t`Corridas rolando`}</h3>
                <For each={runs()}>
                  {(r) => (
                    <Line>
                      <span>
                        <strong>{dungeonName(r.dungeon)}</strong>{" "}
                        <Muted>{where(r.room)}</Muted>
                        <br />
                        <Muted>{r.members.map((m) => m.name).join(", ")}</Muted>
                      </span>
                      <Btn
                        type="button"
                        data-size="sm"
                        disabled={cmd.busy()}
                        onClick={() => watch(r.id)}
                      >
                        {t`Assistir`}
                      </Btn>
                    </Line>
                  )}
                </For>
              </Section>
            </Show>

            <Show when={picking()}>
              <Recommended
                level={level()}
                cls={cls()}
                cleared={cleared()}
                party={partyOf}
                xp={xpOf}
                onOpen={(d) => setDetail(d.id)}
              />
              <Section aria-label={t`Todas as dungeons`}>
                <h3>
                  {props.mine
                    ? t`Trocar a dungeon do grupo`
                    : t`Todas as dungeons`}
                </h3>
                <KindFilter value={filter()} onChange={setFilter} />
                <KindLegend filter={filter()} />
                <Muted>{t`Toque numa dungeon para ver o que cai e as chances.`}</Muted>
                <For each={groups()}>
                  {(g) => (
                    <RegionBlock
                      group={g}
                      open={isOpen(g.region.index, g.current)}
                      mineDungeon={props.mine?.dungeon ?? null}
                      xp={xpOf}
                      onToggle={() =>
                        setOpen(
                          isOpen(g.region.index, g.current)
                            ? -1
                            : g.region.index,
                        )
                      }
                      onOpen={(d) => setDetail(d.id)}
                    />
                  )}
                </For>
              </Section>
            </Show>
          </Show>
        </Show>
      </Show>
    </GameDialog>
  );
  return (
    <Show when={windowOn()} fallback={local()}>
      <Show
        when={props.native!.rpg}
        fallback={
          <Waiting title={props.request.title} onClose={props.onClose} />
        }
      >
        {(rpg) => (
          <HuntScreen
            session={props.native!.window.screens}
            behind={props.native!.window.behind}
            link={props.link}
            place={{
              key: "tv",
              route: "tv",
              instance: props.request.instance,
              title: props.request.title,
            }}
            rpg={rpg()}
            name={props.native!.name}
            inGroup={!!props.mine}
            people={[]}
            peers={0}
            calm={props.native!.calm}
            tv={tv()}
            look={(dungeon, size) =>
              props.hero
                ? projectDungeon(
                    dungeon,
                    size,
                    props.hero,
                    props.mine,
                    props.myId,
                  )
                : {}
            }
            watch={(id) => props.link.watchRun(id)}
            knows={(id) => props.link.knowsRun(id)}
            over={props.native!.over}
            onNotice={props.native!.notice}
            onClose={props.onClose}
          />
        )}
      </Show>
    </Show>
  );
}

function MyGroup(props: {
  link: TvLink;
  lobby: RpgLobbyView;
  /** D140: muda quando as minhas poções ou o meu cinto mudam. */
  myPotions: string;
  myId: string | null;
  leader: boolean;
  busy: boolean;
  changing: boolean;
  /** D129: o XP de uma vitória para mim, com este grupo. */
  xp: XpView | null;
  /** D132: o mesmo com o grupo que a DG pede, quando este é menor. */
  askedXp: XpView | null;
  onStart: () => void;
  onLoop: (on: boolean) => void;
  onLeave: (disband: boolean) => void;
  onChange: () => void;
  onShow: () => void;
}) {
  const { t } = useLingui();
  const d = () => dungeonById(props.lobby.dungeon);
  const r = () => roles(props.lobby.members.map((m) => m.cls));
  const noRegion = () => {
    const def = d();
    return def ? membersWithoutRegion(props.lobby.members, def) : [];
  };
  const few = () => props.lobby.members.length < (d()?.party.min ?? 1);
  const needsRoles = () => d()?.kind !== "cacada";
  // Fase 4 (D98): o grupo diante do que o chefe pede. Na Caçada não aparece (joga-se sozinho).
  const ready = createMemo(() => {
    const def = d();
    return def && def.kind !== "cacada"
      ? readinessOf(props.lobby.members, def)
      : null;
  });
  const mark = { tem: "✓", kit: "•", falta: "✗" } as const;
  // D140: as poções que a próxima corrida pede. O servidor faz a conta para este grupo; o painel
  // pergunta quando o grupo, a DG ou o meu estoque mudam (e a cada 30 s, dentro do `useSupply`).
  const supplyData = useSupply(() => props.link, {
    key: () =>
      [
        props.lobby.id,
        props.lobby.dungeon,
        props.lobby.state,
        props.lobby.runs,
        props.lobby.members
          .map((m) => `${m.user_id}:${m.cls}:${m.level}`)
          .join(","),
        props.myPotions,
      ].join("|"),
    paused: () => props.lobby.state === "running",
  });
  const supply = createMemo(() =>
    props.lobby.state === "running"
      ? null
      : supplyView(props.lobby, supplyData()),
  );
  return (
    <Section aria-label={t`Seu grupo`}>
      <h3>{t`Seu grupo`}</h3>
      <Panel data-mine="">
        <Row>
          <strong>{dungeonName(props.lobby.dungeon)}</strong>
          <Muted>
            {props.lobby.members.length}/{props.lobby.max} ·{" "}
            {partyState(props.lobby)}
          </Muted>
          <Btn
            type="button"
            data-size="sm"
            data-tone="quiet"
            onClick={() => props.onShow()}
          >
            {t`Ver o que cai`}
          </Btn>
        </Row>
        <Members>
          <For each={props.lobby.members}>
            {(m) => (
              <li data-low={m.level < (d()?.minLevel ?? 1) ? "" : undefined}>
                <strong>{m.name}</strong> {CLASSES[m.cls].titles[1]} {m.level}
                <Muted> · {roleName(CLASSES[m.cls].role)}</Muted>
                <Show when={m.user_id === props.lobby.leader}> ⚑</Show>
              </li>
            )}
          </For>
        </Members>
        <Show when={props.xp}>
          {(v) => (
            <XpRow aria-label={t`Experiência por vitória`}>
              <Muted>{t`Para você:`}</Muted>
              <strong>{xpPerWin(v())}</strong>
              <Show when={v().tone !== "full"}>
                <Tag data-tone={xpTone(v())}>{xpTag(v())}</Tag>
              </Show>
              <Show when={xpPace(v())}>
                {(pace) => <Muted>{pace()}</Muted>}
              </Show>
            </XpRow>
          )}
        </Show>
        <Show when={props.askedXp}>
          {(v) => (
            <XpRow aria-label={t`Experiência por vitória com o grupo pedido`}>
              <Muted>
                {askedGroupLabel(d()?.kind ?? "masmorra", v().party)}
              </Muted>
              <strong>{xpPerWin(v())}</strong>
              <Tag data-tone={xpTone(v())}>{xpTag(v())}</Tag>
              <Show when={v().holdsTo}>
                {(to) => <Muted>{xpHoldsText(to())}</Muted>}
              </Show>
            </XpRow>
          )}
        </Show>
        <Show when={needsRoles()}>
          <RolesRow aria-label={t`Papéis no grupo`}>
            <span data-ok={r().tanque ? "" : undefined}>
              {r().tanque ? "✓" : "✗"} {t`Tanque`}
            </span>
            <span data-ok={r().suporte ? "" : undefined}>
              {r().suporte ? "✓" : "✗"} {t`Suporte`}
            </span>
            <span data-ok={r().dps ? "" : undefined}>
              {r().dps ? "✓" : "✗"} {t`Dano`}
            </span>
          </RolesRow>
          <Show when={!r().tanque || !r().suporte || !r().dps}>
            <Muted role="note">{rolesNote()}</Muted>
          </Show>
        </Show>
        <Show when={ready()}>
          {(r) => (
            <>
              <CapsRow aria-label={t`Assinaturas de grupo`}>
                <Muted>{t`Assinaturas:`}</Muted>
                <For each={SIGNATURE_CATEGORIES}>
                  {(c) => (
                    <span
                      data-state={r().signatures[c] ? "tem" : "apagada"}
                      title={signatureHint(c)}
                    >
                      {r().signatures[c] ? "●" : "○"} {signatureName(c)}
                    </span>
                  )}
                </For>
              </CapsRow>
              <CapsRow aria-label={t`O que o chefe pede`}>
                <Muted>{t`O chefe pede:`}</Muted>
                <For each={r().asked}>
                  {(a) => (
                    <span data-state={a.state} title={capabilityHint(a.cap)}>
                      {mark[a.state]} {capabilityName(a.cap)}
                    </span>
                  )}
                </For>
              </CapsRow>
              <Muted>{askedLegend()}</Muted>
            </>
          )}
        </Show>
        <For
          each={lobbyNotes(props.lobby, d(), ready()?.risk ?? null, supply())}
        >
          {(n) => (
            <Muted role={n.warn ? "note" : undefined}>
              {n.warn ? "⚠ " : ""}
              {n.text}
            </Muted>
          )}
        </For>
        <Row>
          <Show when={props.leader}>
            <Btn
              type="button"
              data-tone="primary"
              disabled={
                props.busy ||
                props.lobby.state === "running" ||
                noRegion().length > 0 ||
                few()
              }
              onClick={props.onStart}
            >
              {t`Começar`}
            </Btn>
            <Btn
              type="button"
              aria-pressed={props.lobby.loop}
              disabled={props.busy}
              onClick={() => props.onLoop(!props.lobby.loop)}
            >
              {props.lobby.loop ? t`Loop ligado` : t`Ligar o loop`}
            </Btn>
            <Btn
              type="button"
              aria-pressed={props.changing}
              disabled={props.busy}
              onClick={props.onChange}
            >
              {t`Trocar a dungeon`}
            </Btn>
          </Show>
          <Btn
            type="button"
            disabled={props.busy}
            onClick={() => props.onLeave(false)}
          >
            {t`Sair do grupo`}
          </Btn>
          <Show when={props.leader && props.lobby.members.length > 1}>
            <Btn
              type="button"
              data-tone="quiet"
              disabled={props.busy}
              onClick={() => props.onLeave(true)}
            >
              {t`Desfazer o grupo`}
            </Btn>
          </Show>
        </Row>
      </Panel>
    </Section>
  );
}

const Apps = styled("div", {
  base: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
    gap: "10px",
  },
});
const AppTile = styled("button", {
  base: {
    textAlign: "left",
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    minHeight: "96px",
    padding: "14px",
    borderRadius: "14px",
    border: "1px solid var(--md-sys-color-outline-variant)",
    background: "var(--md-sys-color-surface-container)",
    color: "inherit",
    font: "inherit",
    fontSize: "1.05em",
    cursor: "pointer",
    "&[data-app=idle]": {
      background:
        "linear-gradient(135deg, rgba(217,180,90,0.2), rgba(0,0,0,0.2))",
      borderColor: "var(--md-sys-color-outline)",
    },
    "&:focus-visible": { outline: "2px solid var(--md-sys-color-primary)" },
  },
});
const Line = styled("div", {
  base: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: "8px",
    padding: "8px 10px",
    borderRadius: "10px",
    background: "var(--md-sys-color-surface-container)",
  },
});
const Members = styled("ul", {
  base: {
    margin: 0,
    padding: 0,
    listStyle: "none",
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    "& > li[data-low]": { color: "#ff8a7a" },
  },
});
/** D129: o XP de uma vitória para mim, no saguão. */
const XpRow = styled("div", {
  base: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "baseline",
    gap: "4px 8px",
    fontVariantNumeric: "tabular-nums",
  },
});
/** As assinaturas e as capacidades pedidas: verde tem, amarelo está no kit, vermelho falta. */
const CapsRow = styled("div", {
  base: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "baseline",
    gap: "4px 12px",
    fontWeight: 700,
    "& > span[data-state=tem]": { color: "#7ee08a" },
    "& > span[data-state=kit]": { color: "#e8c66a" },
    "& > span[data-state=falta]": { color: "#ff8a7a" },
    // Assinatura sem ninguém: é bônus que o grupo não leva, não um buraco.
    "& > span[data-state=apagada]": { color: "#8a8f98", fontWeight: 400 },
  },
});

const RolesRow = styled("div", {
  base: {
    display: "flex",
    flexWrap: "wrap",
    gap: "4px 14px",
    fontWeight: 700,
    "& > span": { color: "#ff8a7a" },
    "& > span[data-ok]": { color: "#7ee08a" },
  },
});
