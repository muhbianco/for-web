import { For, Show, createMemo, createSignal } from "solid-js";

import { useLingui } from "@lingui/solid/macro";
import type { RunState } from "@muchat/space-client";
import { type ClassId, skillInfoOf } from "@muchat/space-core/game/ot/balance";
import { styled } from "styled-system/jsx";

import { Symbol } from "@revolt/ui/components/utils/Symbol";

import GainTab from "./GainTab";
import { CLASS_ICON } from "./RunHud";
import { AGGRO_SWITCH_PCT, type AggroLevel, aggroFill, aggroViews } from "./aggro";
import { weaponSourceName } from "./gameText";
import { gameFrame } from "./gameTheme";
import { type GameLink, Grip, Tabs } from "./gameUi";
import { num } from "./heroModel";
import { dungeonName } from "./partyUi";
import { runCast } from "./runUi";
import { useWide, useWindowDrag } from "./windowDrag";

type Tab = "dmg" | "taken" | "heal" | "posture" | "threat" | "gain";

/** A cor da barra de ameaça pelo nível (o número em % vai junto: a cor nunca é o único sinal). */
const AGGRO_COLOR: Record<AggroLevel, string> = {
  seguro: "#6ee07a",
  alerta: "#f3c04b",
  perigo: "#ff5c5c",
};

/** As cores das classes nas barras do medidor (com o nome escrito: a cor nunca é o único sinal). */
export const CLASS_COLOR: Record<ClassId, string> = {
  guerreiro: "#c79c6e",
  paladino: "#f58cba",
  padre: "#e8e8e8",
  druida: "#ff9a3c",
  mago: "#69ccf0",
  cacador: "#abd473",
  assassino: "#fff27a",
  monge: "#3fe0a8",
  alquimista: "#b48cf2",
};

/** "1 min 23 s" / "45 s" (o tempo da corrida até agora). */
function clock(s: number): string {
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return m > 0 ? `${m} min ${r} s` : `${r} s`;
}

/**
 * O medidor da corrida (26/11/2026, no jeito do Details!/Recount e do medidor nativo do WoW):
 * uma janela à parte, que o jogador abre se quiser e arrasta para onde não atrapalha. Uma métrica
 * por aba (dano causado, dano recebido, cura), cada herói com o total, o por segundo e a fatia do
 * grupo; clicar no herói abre de onde veio (skill a skill). Embaixo, o dano e a cura do grupo
 * por segundo e o tempo da corrida. A aba Ameaça (26/11/2026) mostra cada monstro vivo da sala, quem
 * ele mira e quem está mais perto de puxar, com a barra até o ponto da troca de alvo. A aba Ganho
 * (27/11/2026) mostra o XP e o ouro por hora de cada DG nas corridas do herói (`GainTab`). A aba
 * Postura (Fase 4, D99) aparece quando a corrida tem chefe com barra: quanto cada herói pôs nela e
 * quantas vezes ela quebrou.
 */
export default function RunMeter(props: {
  state: RunState;
  myId: string | null;
  /** Para a aba Ganho, que pede as contas ao servidor (sem ela, a aba não aparece). */
  link?: GameLink;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const [tab, setTab] = createSignal<Tab>("dmg");
  const [open, setOpen] = createSignal<number | null>(null);
  let win: HTMLDivElement | undefined;
  const wide = useWide(() => win?.parentElement ?? undefined, 600);
  const drag = useWindowDrag({
    id: "rpg-meter",
    win: () => win,
    bounds: () => win?.parentElement,
    enabled: wide,
  });

  const m = () => props.state.meter;
  const secs = () => Math.max(1, m().s);
  const values = () =>
    tab() === "dmg"
      ? m().dmg
      : tab() === "taken"
        ? m().taken
        : tab() === "posture"
          ? m().impact
          : m().heal;
  /** Só o dano e a cura abrem de onde veio (skill a skill). */
  const expandable = () => tab() === "dmg" || tab() === "heal";
  /** A aba Postura: quando o chefe na tela tem barra, ou o grupo já pôs algo numa. */
  const hasPosture = createMemo(
    () =>
      m().breaks > 0 ||
      m().impact.some((v) => v > 0) ||
      (props.state.frame?.pp?.some((v) => v >= 0) ?? false),
  );
  // Num memo: a lista só é refeita quando a aba Postura entra, não a cada segundo da corrida
  // (refazer os botões tiraria o foco de quem navega pelo teclado).
  const tabItems = createMemo(() => [
    { id: "dmg" as const, label: t`Dano` },
    { id: "taken" as const, label: t`Recebido` },
    { id: "heal" as const, label: t`Cura` },
    ...(hasPosture() ? [{ id: "posture" as const, label: t`Postura` }] : []),
    { id: "threat" as const, label: t`Ameaça` },
    ...(props.link ? [{ id: "gain" as const, label: t`Ganho` }] : []),
  ]);
  const rows = createMemo(() => {
    const v = values();
    const total = v.reduce((a, b) => a + b, 0);
    const top = Math.max(1, ...v);
    return props.state.run.members
      .map((mem, i) => ({
        i,
        mem,
        v: v[i] ?? 0,
        frac: (v[i] ?? 0) / top,
        share: total > 0 ? (v[i] ?? 0) / total : 0,
      }))
      .sort((a, b) => b.v - a.v);
  });
  const sources = (i: number) => {
    const by =
      tab() === "dmg"
        ? m().dmgBy[i]
        : tab() === "heal"
          ? m().healBy[i]
          : undefined;
    if (!by) return [];
    const cls = props.state.run.members[i]!.cls;
    const total = Object.values(by).reduce((a, b) => a + b, 0) || 1;
    return Object.entries(by)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([s, v]) => ({
        name:
          s === "auto"
            ? t`Ataque básico`
            : s === "pocao"
              ? t`Poção`
              : (skillInfoOf(cls, s)?.name ?? weaponSourceName(s) ?? s),
        v,
        share: v / total,
      }));
  };
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const cast = createMemo(() => runCast(props.state));
  const threat = createMemo(() => {
    const f = props.state.frame;
    return f ? aggroViews(f.g, f.x) : [];
  });
  const heroName = (i: number) => props.state.run.members[i]?.name ?? "?";
  const foeName = (i: number) => cast().enemyName(props.state.frame?.st ?? 0, i);

  return (
    <Win
      ref={win}
      style={{ ...gameFrame, ...drag.style() }}
      data-dragging={drag.dragging() ? "" : undefined}
      role="dialog"
      aria-label={t`Medidor da corrida`}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          props.onClose();
        }
      }}
    >
      <Head {...drag.handle} data-draggable={wide() ? "" : undefined}>
        <Show when={wide()}>
          <Grip onKey={drag.onGripKey} />
        </Show>
        <div>
          <strong>{t`Medidor`}</strong>
          <small>{dungeonName(props.state.run.dungeon)}</small>
        </div>
        <Close type="button" aria-label={t`Fechar`} onClick={props.onClose}>
          <Symbol size={18}>close</Symbol>
        </Close>
      </Head>
      <Tabs
        label={t`Medidor`}
        value={tab()}
        onChange={(v) => {
          setTab(v);
          setOpen(null);
        }}
        items={tabItems()}
      />
      <Show when={tab() === "threat"}>
        <Show
          when={threat().length > 0}
          fallback={<Empty>{t`Nenhum monstro na luta agora.`}</Empty>}
        >
          <List role="list">
            <For each={threat()}>
              {(v) => (
                <li>
                  <Row
                    type="button"
                    aria-expanded={open() === v.i}
                    onClick={() => setOpen(open() === v.i ? null : v.i)}
                    style={{ "--c": AGGRO_COLOR[v.level] }}
                  >
                    <Fill
                      style={{
                        width: `${Math.round(aggroFill(v.rival?.pct ?? 0) * 100)}%`,
                      }}
                    />
                    <span data-name="">{foeName(v.i)}</span>
                    <span data-aim="">
                      <Show
                        when={v.target >= 0}
                        fallback={<small>{t`sem alvo`}</small>}
                      >
                        <Symbol size={14}>
                          {CLASS_ICON[props.state.run.members[v.target]!.cls]}
                        </Symbol>
                        {heroName(v.target)}
                      </Show>
                      <Show when={v.rival}>
                        {(r) => (
                          <small>
                            · {heroName(r().i)} <b>{r().pct}%</b>
                          </small>
                        )}
                      </Show>
                    </span>
                  </Row>
                  <Show when={open() === v.i}>
                    <Sources>
                      <For each={v.all}>
                        {(r) => (
                          <li>
                            <span>
                              {heroName(r.i)}
                              {r.i === v.target ? ` (${t`alvo`})` : ""}
                            </span>
                            <span>{r.pct}%</span>
                          </li>
                        )}
                      </For>
                    </Sources>
                  </Show>
                </li>
              )}
            </For>
          </List>
          <Empty>
            {t`O monstro troca de alvo quando alguém passa de ${AGGRO_SWITCH_PCT}% da ameaça de quem ele está batendo.`}
          </Empty>
        </Show>
      </Show>
      <Show when={tab() === "gain" ? props.link : undefined}>
        {(link) => (
          <GainTab link={link()} state={props.state} myId={props.myId} />
        )}
      </Show>
      <Show when={tab() !== "threat" && tab() !== "gain"}>
      <List role="list">
        <For each={rows()}>
          {(r) => (
            <li>
              <Row
                type="button"
                aria-expanded={expandable() ? open() === r.i : undefined}
                disabled={!expandable()}
                data-me={r.mem.user_id === props.myId ? "" : undefined}
                onClick={() => setOpen(open() === r.i ? null : r.i)}
                style={{ "--c": CLASS_COLOR[r.mem.cls] }}
              >
                <Fill style={{ width: `${Math.round(r.frac * 100)}%` }} />
                <span data-name="">
                  <Symbol size={14}>{CLASS_ICON[r.mem.cls]}</Symbol>
                  {r.mem.name}
                </span>
                <span data-num="">
                  {num(r.v)}{" "}
                  <small>
                    <Show
                      when={tab() !== "posture"}
                      fallback={<>({Math.round(r.share * 100)}%)</>}
                    >
                      ({num(r.v / secs())}/s · {Math.round(r.share * 100)}%)
                    </Show>
                  </small>
                </span>
              </Row>
              <Show when={open() === r.i && expandable()}>
                <Sources>
                  <For each={sources(r.i)}>
                    {(s) => (
                      <li>
                        <span>{s.name}</span>
                        <span>
                          {num(s.v)} <small>{Math.round(s.share * 100)}%</small>
                        </span>
                      </li>
                    )}
                  </For>
                </Sources>
              </Show>
            </li>
          )}
        </For>
      </List>
      <Show when={tab() === "posture"}>
        <Empty>
          {m().breaks > 0
            ? t`Postura quebrada ${m().breaks}× nesta corrida.`
            : t`A Postura ainda não quebrou nesta corrida.`}{" "}
          {t`Os pontos são o quanto cada um encheu a barra do chefe: todo dano enche, e o impacto das skills soma por cima.`}
        </Empty>
      </Show>
      </Show>
      <Show when={tab() !== "gain"}>
      <Foot>
        <span>
          {t`Grupo`}: <strong>{num(sum(m().dmg) / secs())}</strong>{" "}
          {t`de dano/s`} · <strong>{num(sum(m().heal) / secs())}</strong>{" "}
          {t`de cura/s`}
        </span>
        <span>{clock(m().s)}</span>
        <Show when={!props.state.meterFromStart}>
          <small>{t`Contando desde que você abriu a corrida.`}</small>
        </Show>
      </Foot>
      </Show>
    </Win>
  );
}

const Win = styled("div", {
  base: {
    position: "absolute",
    left: "12px",
    top: "64px",
    // 372 px: as cinco abas cabem sem rolar (a Ganho entrou em 27/11/2026; medido 351 px de abas).
    width: "372px",
    maxWidth: "calc(100% - 24px)",
    maxHeight: "calc(100% - 80px)",
    overflow: "auto",
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "6px 8px 8px",
    borderRadius: "12px",
    zIndex: 6,
    fontSize: "0.85em",
    "@media (max-width: 600px)": {
      left: "8px",
      right: "8px",
      width: "auto",
      top: "56px",
    },
  },
});
const Head = styled("div", {
  base: {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    "& > div": {
      flex: 1,
      display: "flex",
      flexDirection: "column",
      lineHeight: 1.2,
      minWidth: 0,
    },
    "& small": {
      color: "#c4b8a2",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
    },
    "&[data-draggable]": { cursor: "grab" },
  },
});
const Close = styled("button", {
  base: {
    display: "grid",
    placeItems: "center",
    width: "30px",
    height: "30px",
    borderRadius: "999px",
    border: "none",
    background: "transparent",
    color: "inherit",
    cursor: "pointer",
    "&:hover": { background: "rgba(255,255,255,0.08)" },
  },
});
const List = styled("ul", {
  base: {
    listStyle: "none",
    margin: 0,
    padding: 0,
    display: "flex",
    flexDirection: "column",
    gap: "3px",
  },
});
const Row = styled("button", {
  base: {
    position: "relative",
    width: "100%",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: "8px",
    padding: "4px 8px",
    minHeight: "26px",
    border: "none",
    borderRadius: "6px",
    background: "rgba(255,255,255,0.05)",
    color: "#f3efe6",
    font: "inherit",
    cursor: "pointer",
    overflow: "hidden",
    "&:disabled": { cursor: "default" },
    "&[data-me]": { boxShadow: "inset 0 0 0 1px rgba(217,180,90,0.7)" },
    "& > span": {
      position: "relative",
      zIndex: 1,
      display: "flex",
      gap: "4px",
      alignItems: "center",
    },
    "& small": { color: "#d8ceb9", fontWeight: 400 },
    "& [data-num]": { fontVariantNumeric: "tabular-nums", fontWeight: 700 },
    "& [data-name]": {
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
    },
  },
});
const Fill = styled("i", {
  base: {
    position: "absolute",
    inset: "0 auto 0 0",
    background: "var(--c)",
    opacity: 0.28,
    borderRadius: "6px",
  },
});
const Sources = styled("ul", {
  base: {
    listStyle: "none",
    margin: "2px 0 4px",
    padding: "0 8px 0 26px",
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    fontSize: "0.92em",
    "& li": { display: "flex", justifyContent: "space-between", gap: "8px" },
    "& small": { color: "#c4b8a2" },
  },
});
const Empty = styled("p", {
  base: { margin: "2px 4px", color: "#c4b8a2", fontSize: "0.92em" },
});
const Foot = styled("div", {
  base: {
    display: "flex",
    flexWrap: "wrap",
    justifyContent: "space-between",
    gap: "4px 10px",
    paddingTop: "4px",
    borderTop: "1px solid rgba(122,100,64,0.4)",
    color: "#d8ceb9",
    "& small": { width: "100%", color: "#c4b8a2" },
    "& strong": { color: "#f3efe6" },
  },
});
