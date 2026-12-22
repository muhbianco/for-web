import { For, Show, createMemo } from "solid-js";

import { useLingui } from "@lingui/solid/macro";
import { STATUS_COLOR, statusGood } from "@muchat/space-client";
import type {
  ClassId,
  FrameStatus,
  RpgRunMemberView,
} from "@muchat/space-core/game/ot/balance";
import { styled } from "styled-system/jsx";

import { Symbol } from "@revolt/ui/components/utils/Symbol";

import { type StatusCast, statusViews } from "./statusView";

/**
 * Os efeitos ativos de um herói ou monstro na corrida (26/11/2026). As referências (Last Epoch,
 * as nameplates do WoW) separam o bom do ruim pela forma, não só pela cor: círculo é bom (buff,
 * cura, escudo), quadrado é ruim (veneno, fogo, maldição, lentidão). O tempo que falta fica
 * embaixo à direita e as camadas em cima, em cantos diferentes para não se cobrirem. O detalhe
 * (o que é, quanto falta e de onde veio) vai no title; o leitor de tela lê em uma frase.
 */
const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;

/** A fileira de ícones; `max`: quantos cabem (o resto vira "+N"). */
export function StatusIcons(props: {
  list: readonly FrameStatus[] | undefined;
  members: readonly Pick<RpgRunMemberView, "cls" | "name">[];
  own: ClassId | null;
  /** Quem carrega e o nome dos inimigos, para dizer a origem. */
  cast?: StatusCast;
  label: string;
  max?: number;
  size?: "sm" | "md";
}) {
  const { t } = useLingui();
  const views = createMemo(() =>
    statusViews(props.list, props.members, props.own, props.cast),
  );
  const max = () => props.max ?? 8;
  return (
    <Show when={views().length > 0}>
      <Row role="list" aria-label={props.label} data-size={props.size ?? "md"}>
        <For each={views().slice(0, max())}>
          {(v) => (
            <Tile
              role="listitem"
              aria-label={v.text}
              title={v.tip}
              data-good={statusGood(v.tone) ? "" : undefined}
              style={{ "--tone": hex(STATUS_COLOR[v.tone]) }}
            >
              <Symbol size={props.size === "sm" ? 11 : 15}>{v.icon}</Symbol>
              <Show when={(v.st.n ?? 1) > 1}>
                <Stacks aria-hidden="true">{v.st.n}</Stacks>
              </Show>
              <Time aria-hidden="true">{v.st.t >= 999 ? "∞" : v.st.t}</Time>
            </Tile>
          )}
        </For>
        <Show when={views().length > max()}>
          <More
            role="listitem"
            title={views()
              .slice(max())
              .map((v) => v.tip)
              .join("\n\n")}
            aria-label={t`Mais ${views().length - max()} efeitos`}
          >
            +{views().length - max()}
          </More>
        </Show>
      </Row>
    </Show>
  );
}

const Row = styled("div", {
  base: {
    display: "flex",
    flexWrap: "wrap",
    gap: "3px",
    "--tile": "22px",
    "&[data-size=sm]": { "--tile": "16px", gap: "2px" },
  },
});
const Tile = styled("span", {
  base: {
    position: "relative",
    display: "inline-grid",
    placeItems: "center",
    width: "var(--tile)",
    height: "var(--tile)",
    color: "var(--tone)",
    background: "rgba(10, 9, 8, 0.82)",
    border: "1.5px solid var(--tone)",
    // Ruim: quadrado; bom: círculo (a forma diz antes da cor).
    borderRadius: "3px",
    "&[data-good]": { borderRadius: "999px" },
    cursor: "help",
  },
});
const Time = styled("span", {
  base: {
    position: "absolute",
    right: "-3px",
    bottom: "-4px",
    fontSize: "9px",
    lineHeight: 1,
    fontWeight: 800,
    color: "#fff",
    textShadow: "0 0 2px #000, 0 0 2px #000",
    fontVariantNumeric: "tabular-nums",
    "[data-size=sm] &": { fontSize: "8px" },
  },
});
const Stacks = styled("span", {
  base: {
    position: "absolute",
    right: "-3px",
    top: "-4px",
    fontSize: "9px",
    lineHeight: 1,
    fontWeight: 900,
    color: "#ffe7a8",
    textShadow: "0 0 2px #000, 0 0 2px #000",
    "[data-size=sm] &": { fontSize: "8px" },
  },
});
const More = styled("span", {
  base: {
    display: "inline-grid",
    placeItems: "center",
    minWidth: "var(--tile)",
    height: "var(--tile)",
    fontSize: "10px",
    fontWeight: 800,
    color: "#c4b8a2",
    cursor: "help",
  },
});
