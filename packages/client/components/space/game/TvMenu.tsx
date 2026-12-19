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
  type RpgSupplyEvent,
  CLASSES,
  SIGNATURE_CATEGORIES,
  dungeonById,
} from "@muchat/space-core/game/ot/balance";
import { styled } from "styled-system/jsx";

import { ClassPicker } from "./ClassPicker";
import DungeonDetail, { Tag, xpPace, xpTone } from "./DungeonDetail";
import {
  KindFilter,
  KindLegend,
  Recommended,
  RegionBlock,
} from "./DungeonPicker";
import {
  type DungeonFilter,
  type XpView,
  askedGroupXp,
  askedParty,
  dungeonCatalog,
  dungeonRow,
  joinView,
  membersWithoutRegion,
  partySizeFor,
  readinessOf,
  shortOfFullParty,
  shortOfGroup,
  shortOfSeal,
  supplyView,
  xpParty,
  xpView,
} from "./dungeonUi";
import {
  askedGroupLabel,
  capabilityHint,
  capabilityName,
  challengeShortNote,
  groupShortNote,
  joinFillsText,
  joinGroupText,
  joinMissingText,
  riskText,
  roleName,
  signatureHint,
  signatureName,
  supplyLeftText,
  supplyShortText,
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
import {
  belowLevel,
  dungeonName,
  loopStopText,
  outcomeText,
  partyState,
  roles,
} from "./partyUi";
import RankView from "./RankView";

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

  return (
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
            onClick={() => setApp("idle")}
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
  const low = () => belowLevel(props.lobby.members, d()?.minLevel ?? 1);
  const noRegion = () => {
    const def = d();
    return def ? membersWithoutRegion(props.lobby.members, def) : [];
  };
  const few = () => props.lobby.members.length < (d()?.party.min ?? 1);
  // D127: o Chefe de Região pede o grupo cheio; com menos gente, o saguão avisa antes da largada.
  const short = () => {
    const def = d();
    return !!def && shortOfFullParty(def, props.lobby.members.length);
  };
  // D130: a Masmorra é feita para três ou mais; sozinho ou em dupla, o saguão avisa.
  const shortGroup = () => {
    const def = d();
    return !!def && shortOfGroup(def, props.lobby.members.length);
  };
  const needsRoles = () => d()?.kind !== "cacada";
  // Fase 4 (D98): o grupo diante do que o chefe pede. Na Caçada não aparece (joga-se sozinho).
  const ready = createMemo(() => {
    const def = d();
    return def && def.kind !== "cacada" ? readinessOf(props.lobby.members, def) : null;
  });
  const mark = { tem: "✓", kit: "•", falta: "✗" } as const;
  // D140: as poções que a próxima corrida pede. O servidor faz a conta para este grupo; o painel
  // pergunta quando o grupo, a DG ou o meu estoque mudam, e a cada 30 s (os outros também compram).
  // Comandos à parte: a pergunta não trava os botões nem mostra erro (servidor antigo não responde).
  const supplyCmd = useCommands(() => props.link);
  const [supplyData, setSupplyData] = createSignal<RpgSupplyEvent["d"] | null>(
    null,
  );
  let alive = true;
  let asking = false;
  let again = false;
  let unsupported = false;
  let supplyRetry: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => {
    alive = false;
    clearTimeout(supplyRetry);
  });
  const loadSupply = async (retry = true): Promise<void> => {
    if (unsupported || props.lobby.state === "running") return;
    // Um pedido por vez: o que chega no meio fica para logo depois, e nenhuma mudança se perde.
    if (asking) {
      again = true;
      return;
    }
    asking = true;
    const r = await supplyCmd.run("rpg.lobby.supply", {});
    asking = false;
    if (!alive) return;
    if (again) {
      again = false;
      return loadSupply(retry);
    }
    if (!r?.ok) {
      // Recusa que não passa com o tempo (servidor antigo, só assistindo): não pergunta mais.
      if (r && r.code !== "timeout" && r.code !== "rate_limited")
        unsupported = true;
      return;
    }
    if (r.e.t !== "rpg.supply") return;
    const d = r.e.d as unknown as RpgSupplyEvent["d"];
    setSupplyData(d);
    // Sem previsão desta vez (o servidor ainda lia o herói de alguém, ou acabou de fazer a conta
    // deste grupo): pergunta de novo em 5 s, uma vez só.
    clearTimeout(supplyRetry);
    if (retry && d.dungeon && d.members.every((m) => m.need === null))
      supplyRetry = setTimeout(() => void loadSupply(false), 5000);
  };
  const supplyKey = createMemo(() =>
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
  );
  createEffect(on(supplyKey, () => void loadSupply()));
  const supplyTimer = setInterval(() => void loadSupply(), 30_000);
  onCleanup(() => clearInterval(supplyTimer));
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
            <Muted role="note">
              {t`Sem tanque o dano morre; sem suporte o tanque cai; sem dano chega o Cataclismo do chefe. Uns 10 a 20 níveis acima compensam um papel que falta.`}
            </Muted>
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
              <Muted>
                {t`✓ alguém tem na build ativa · • alguém tem no kit, fora da build ativa · ✗ ninguém do grupo tem`}
              </Muted>
              <Show when={r().risk}>
                {(k) => <Muted role="note">⚠ {riskText(k())}</Muted>}
              </Show>
            </>
          )}
        </Show>
        <Show when={low().length > 0}>
          <Muted role="note">
            ⚠{" "}
            {d()?.kind === "regional"
              ? t`Abaixo do nível do Chefe (${d()?.minLevel}): ${low()
                  .map((m) => m.name)
                  .join(", ")}. Entra, mas a DG vai pesar.`
              : t`Abaixo do nível recomendado (${d()?.minLevel}): ${low()
                  .map((m) => m.name)
                  .join(", ")}. Entra, mas a DG vai pesar.`}
          </Muted>
        </Show>
        <Show when={short()}>
          <Muted role="note">
            ⚠{" "}
            {challengeShortNote(
              props.lobby.members.length,
              d()?.party.max ?? props.lobby.max,
            )}
          </Muted>
        </Show>
        <Show when={shortGroup()}>
          <Muted role="note">
            ⚠{" "}
            {groupShortNote(
              props.lobby.members.length,
              askedParty(d()!),
              shortOfSeal(d()!, props.lobby.members.length),
            )}
          </Muted>
        </Show>
        <Show when={supply()}>
          {(s) => (
            <>
              <For each={s().short}>
                {(x) => <Muted role="note">⚠ {supplyShortText(x)}</Muted>}
              </For>
              <Show when={s().short.length > 0}>
                <Muted>
                  {t`Quem fica sem poção no meio do chefe costuma derrubar o grupo. O Mercador vende.`}
                </Muted>
              </Show>
              <Show when={s().left}>
                {(x) => <Muted>{supplyLeftText(x())}</Muted>}
              </Show>
            </>
          )}
        </Show>
        <Show when={noRegion().length > 0}>
          <Muted role="note">
            ⚠{" "}
            {t`O Chefe de Região pede as Caçadas e Masmorras da região concluídas. Ainda sem: ${noRegion()
              .map((m) => m.name)
              .join(", ")}.`}
          </Muted>
        </Show>
        <Show when={few()}>
          <Muted role="note">{t`Esta dungeon pede pelo menos ${d()?.party.min} heróis.`}</Muted>
        </Show>
        <Show when={props.lobby.last}>
          {(last) => (
            <Muted>{t`Última: ${outcomeText(last())} · ${props.lobby.runs} corridas`}</Muted>
          )}
        </Show>
        <Show when={loopStopText(props.lobby)}>
          {(s) => <Muted role="note">⚠ {s()}</Muted>}
        </Show>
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
        <Show when={props.lobby.loop}>
          <Muted>{t`No loop, a próxima corrida começa sozinha quando a anterior acaba; para se o grupo cair.`}</Muted>
        </Show>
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
