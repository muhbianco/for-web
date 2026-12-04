import { For, Show, createMemo } from "solid-js";

import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/solid/macro";
import {
  type StatusTone,
  STATUS_COLOR,
  sortStatuses,
  statusGood,
  statusTone,
} from "@muchat/space-client";
import {
  type ClassId,
  type FrameStatus,
  type RpgRunMemberView,
  skillInfoOf,
} from "@muchat/space-core/game/ot/balance";
import { styled } from "styled-system/jsx";

import { Symbol } from "@revolt/ui/components/utils/Symbol";

import { mechanicName, weaponSourceName } from "./gameText";
import { num } from "./heroModel";
import { skillIcon } from "./skillText";

/**
 * Os efeitos ativos de um herói ou monstro na corrida (26/11/2026). As referências (Last Epoch,
 * as nameplates do WoW) separam o bom do ruim pela forma, não só pela cor: círculo é bom (buff,
 * cura, escudo), quadrado é ruim (veneno, fogo, maldição, lentidão). O tempo que falta fica
 * embaixo à direita e as camadas em cima, em cantos diferentes para não se cobrirem. O detalhe
 * (nome, de quem, quanto falta) vai no title e no rótulo para leitor de tela.
 */

const ICON: Record<StatusTone, string> = {
  buff: "trending_up",
  hot: "spa",
  shield: "shield",
  mana: "auto_awesome",
  poison: "science",
  burn: "local_fire_department",
  magic: "cyclone",
  bleed: "water_drop",
  holy: "flare",
  debuff: "trending_down",
  curse: "skull",
  stun: "flash_on",
  taunt: "campaign",
  frost: "ac_unit",
};

const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;

function toneText(tone: StatusTone): string {
  switch (tone) {
    case "buff":
      return t`bônus`;
    case "hot":
      return t`cura por segundo`;
    case "shield":
      return t`escudo`;
    case "mana":
      return t`escudo de mana`;
    case "poison":
      return t`veneno`;
    case "burn":
      return t`queimadura`;
    case "magic":
      return t`dano mágico por segundo`;
    case "bleed":
      return t`sangramento`;
    case "holy":
      return t`dano sagrado por segundo`;
    case "debuff":
      return t`enfraquecido`;
    case "curse":
      return t`maldição`;
    case "stun":
      return t`atordoado`;
    case "taunt":
      return t`provocado`;
    case "frost":
      return t`gelo`;
  }
}

function statText(stat: string | undefined): string | null {
  switch (stat) {
    case "reducao":
    case "reducaoFisica":
    case "reducaoMagica":
    case "reducaoCerteiro":
      return t`recebe menos dano`;
    case "dano":
      return t`causa mais dano`;
    case "poder":
      return t`ataque e magia mais fortes`;
    case "critico":
    case "multCritico":
      return t`mais crítico`;
    case "fuga":
    case "esquiva":
      return t`esquiva mais`;
    case "precisao":
      return t`mexe na precisão`;
    case "hpMaxPct":
      return t`vida máxima maior`;
    case "curaRecebida":
      return t`recebe mais cura`;
    case "regenManaPct":
      return t`recupera mana`;
    case "regenVidaPct":
      return t`recupera vida`;
    case "ameacaArea":
      return t`ameaça em todos os monstros`;
    case "danoCausado":
      return t`causa menos dano`;
    case "danoRecebido":
      return t`recebe mais dano`;
    case "velocidade":
      return t`ataca mais devagar`;
    case "defesa":
      return t`defesa menor`;
    case "devocao":
      return t`parte do dano vai para o paladino`;
    case "reducaoFerido":
      return t`recebe menos dano com a vida baixa`;
    case "anjo":
      return t`o golpe que mataria deixa de pé`;
    case "espinhos":
      return t`quem bate leva dano de volta`;
    case "velocidadeAtaque":
      return t`golpe básico mais rápido`;
    case "reducaoInvestida":
      return t`a Investida do chefe entra mais fraca`;
    case "criticoRecebido":
      return t`leva mais crítico`;
    case "escolaLivre":
      return t`toda magia continua a sequência`;
    case "custoMana":
      return t`as skills custam menos mana`;
    case "escola":
      return t`magias seguidas do mesmo elemento`;
    default:
      return null;
  }
}

export interface StatusView {
  st: FrameStatus;
  tone: StatusTone;
  name: string;
  icon: string;
  /** A frase do title e do leitor de tela. */
  text: string;
}

/** Os efeitos com nome, ícone e frase (pronto para a tela e para o teste). */
export function statusViews(
  list: readonly FrameStatus[] | undefined,
  members: readonly Pick<RpgRunMemberView, "cls" | "name">[],
  own: ClassId | null,
): StatusView[] {
  if (!list?.length) return [];
  const views = list.map((st): StatusView => {
    const authorCls =
      (st.a !== undefined ? members[st.a]?.cls : undefined) ?? own;
    const tone = statusTone(st, authorCls);
    const skill = authorCls ? skillInfoOf(authorCls, st.s) : undefined;
    const name =
      st.s === "maldicao" ||
      st.s === "sangramento" ||
      st.s === "veneno" ||
      st.s === "peste" ||
      st.s === "marca"
        ? mechanicName(st.s)
        : st.s === "drenar"
          ? mechanicName("dreno")
          : st.k === "atordoado"
            ? t`Atordoado`
            : st.s === "vulneravel"
              ? t`Vulnerável`
              : st.s === "carapaca"
                ? t`Carapaça`
                : st.k === "provocado"
                  ? t`Provocado`
                  : st.k === "estado"
                    ? (weaponSourceName(st.s) ?? st.s)
                    : (skill?.name ??
                      weaponSourceName(st.s) ??
                      (st.k === "escudo" ? t`Escudo` : st.s));
    const icon =
      st.s === "carapaca"
        ? ICON.shield
        : st.k === "estado"
          ? st.s === "marcado"
            ? "my_location"
            : st.s === "corroido"
              ? "science"
              : tone === "frost"
                ? ICON.frost
                : "gavel"
          : st.st === "escola"
            ? st.s === "gelo"
              ? ICON.frost
              : st.s === "fogo"
                ? ICON.burn
                : ICON.mana
            : tone === "buff" && authorCls && skill
              ? skillIcon(authorCls, st.s)
              : ICON[tone];
    const by = st.a !== undefined && members[st.a] ? members[st.a]!.name : null;
    const bits = [
      // A marca não é dano por segundo: é o que as skills e os nós de quem a pôs leem.
      `${name}: ${st.k === "estado" ? t`marca` : toneText(tone)}`,
      statText(st.st),
      st.k === "escudo" && st.v ? t`segura ${num(st.v)}` : null,
      st.n && st.n > 1
        ? st.st === "escola"
          ? t`${st.n} seguidas`
          : t`${st.n} camadas`
        : null,
      // 999 é o teto do quadro: o efeito que não tem prazo (aura, proteção contínua).
      st.t >= 999
        ? st.s === "carapaca"
          ? t`até a Postura quebrar`
          : t`enquanto durar`
        : t`${st.t} s`,
      by && st.k !== "provocado" ? t`de ${by}` : null,
      by && st.k === "provocado" ? t`preso em ${by}` : null,
    ].filter(Boolean);
    return { st, tone, name, icon, text: bits.join(" · ") };
  });
  return sortStatuses(views);
}

/** A fileira de ícones; `max`: quantos cabem (o resto vira "+N"). */
export function StatusIcons(props: {
  list: readonly FrameStatus[] | undefined;
  members: readonly Pick<RpgRunMemberView, "cls" | "name">[];
  own: ClassId | null;
  label: string;
  max?: number;
  size?: "sm" | "md";
}) {
  const { t } = useLingui();
  const views = createMemo(() =>
    statusViews(props.list, props.members, props.own),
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
              title={v.text}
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
              .map((v) => v.text)
              .join("\n")}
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
