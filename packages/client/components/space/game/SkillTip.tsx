import { type JSX, For, Show } from "solid-js";

import { useLingui } from "@lingui/solid/macro";
import { balance as B } from "@muchat/space-core/game/ot/balance";
import { styled } from "styled-system/jsx";

import { Symbol } from "@revolt/ui/components/utils/Symbol";

import { type TipBind, HoverTip } from "./ItemTip";
import { conditionText, slotName } from "./gameText";
import { num } from "./heroModel";
import type { SkillTipInfo } from "./skillInfo";
import { type PerkLine, diffSkillLines, factDelta } from "./skillPerkDiff";
import { longestEffectMs, skillIcon, skillLines } from "./skillText";

// A cor do lendário (RARITY.lendario.color, #ffa64d) vai literal nos estilos: o Panda extrai o CSS no
// build e uma cor vinda de constante importada some do CSS em silêncio.

/** O detalhe ao parar em cima de uma skill (mouse, Tab, toque longo), como o dos itens. */
export function SkillTip(props: {
  info: () => SkillTipInfo | null;
  children: (bind: TipBind) => JSX.Element;
}) {
  return (
    <HoverTip
      enabled
      width={320}
      content={() => (
        <Show when={props.info()}>{(i) => <SkillCard info={i()} />}</Show>
      )}
    >
      {props.children}
    </HoverTip>
  );
}

const secs = (x: number) =>
  `${Number.isInteger(x) ? x : x.toFixed(1).replace(".", ",")} s`;

/**
 * O que a skill faz: mana, recarga e quanto dura; cada efeito em uma frase (com o número de quem
 * usa); quando a IA solta; os pontos e as Mecânicas que já estão nela.
 */
export function SkillCard(props: { info: SkillTipInfo }) {
  const { t } = useLingui();
  const i = () => props.info;
  const lines = (): PerkLine[] => {
    const now = skillLines(i().def, i().stats, i().resource);
    const without = i().baseDef;
    return without
      ? diffSkillLines(skillLines(without, i().stats, i().resource), now)
      : now.map((text) => ({ kind: "same", text, parts: [{ text }] }));
  };
  const lasts = () => longestEffectMs(i().def);
  const perks = () => i().perks ?? [];
  // O que os perks mudaram no cabeçalho (mana, recarga e duração), no formato da ficha.
  const manaDelta = () =>
    i().baseMana === undefined ? null : factDelta(i().baseMana!, i().mana, 0);
  const cdDelta = () =>
    i().baseCooldownS === undefined
      ? null
      : factDelta(i().baseCooldownS!, i().cooldownS, 1, " s");
  const lastsDelta = () => {
    const b = i().baseDef;
    return b
      ? factDelta(longestEffectMs(b) / 1000, lasts() / 1000, 1, " s")
      : null;
  };
  return (
    <Card data-perk={perks().length > 0 ? "" : undefined}>
      <Top>
        <Icon
          aria-hidden="true"
          data-perk={perks().length > 0 ? "" : undefined}
        >
          <Symbol size={26}>{skillIcon(i().cls, i().content.id)}</Symbol>
          <Show when={perks().length > 0}>
            <Star>★</Star>
          </Show>
        </Icon>
        <div>
          <Name>{i().content.name}</Name>
          <Meta>
            T{i().content.tier} · {i().content.target}
            <Show when={perks().length > 0}>
              {" · "}
              <PerkTag>{t`fortalecida por 1 perk`}</PerkTag>
            </Show>
          </Meta>
        </div>
      </Top>

      <Facts>
        <span>
          <small>{t`Mana`}</small>
          <b>{num(i().mana)}</b>
          <Show when={manaDelta()}>
            {(d) => (
              <Delta data-good={d().startsWith("−") ? "" : undefined}>
                {d()}
              </Delta>
            )}
          </Show>
        </span>
        <span>
          <small>{t`Recarga`}</small>
          <b>{secs(i().cooldownS)}</b>
          <Show when={cdDelta()}>
            {(d) => (
              <Delta data-good={d().startsWith("−") ? "" : undefined}>
                {d()}
              </Delta>
            )}
          </Show>
        </span>
        <span>
          <small>{t`Duração`}</small>
          <b>{lasts() > 0 ? secs(lasts() / 1000) : t`na hora`}</b>
          <Show when={lastsDelta()}>
            {(d) => (
              <Delta data-good={d().startsWith("+") ? "" : undefined}>
                {d()}
              </Delta>
            )}
          </Show>
        </span>
      </Facts>

      <Block>
        <h4>{t`O que faz`}</h4>
        <ul>
          <For each={lines()}>
            {(l) => (
              <li data-kind={l.kind}>
                <Show when={l.kind === "added" || l.kind === "changed"}>
                  <Mark aria-hidden="true">★</Mark>
                </Show>
                <For each={l.parts}>
                  {(part) =>
                    part.delta ? (
                      <PerkNum>
                        {part.text}
                        <Delta data-good="">{part.delta}</Delta>
                      </PerkNum>
                    ) : (
                      part.text
                    )
                  }
                </For>
                <Show when={l.kind === "added"}>
                  <Delta data-good="">{t`perk`}</Delta>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Block>

      <Show when={perks().length > 0}>
        <PerkBlock>
          <h4>{t`Fortalecida por lendário`}</h4>
          <For each={perks()}>
            {(p) => (
              <div data-off={p.active ? undefined : ""}>
                <span>★ {p.text}</span>
                <small>
                  {p.item} · {slotName(p.slot)} ·{" "}
                  {p.range
                    ? t`saiu ${p.value} (faixa ${p.range})`
                    : t`saiu ${p.value}`}
                  <Show when={perks().length > 1}>
                    {" · "}
                    {p.active ? t`é este que vale` : t`não soma`}
                  </Show>
                </small>
              </div>
            )}
          </For>
          <Show when={perks().length > 1}>
            <small>{t`O mesmo perk em mais de um item não soma: vale o maior.`}</small>
          </Show>
        </PerkBlock>
      </Show>

      <Show when={i().ai}>
        {(ai) => (
          <Block>
            <h4>{t`Quando usa`}</h4>
            <Chips>
              <For each={ai()}>
                {(c, k) => (
                  <>
                    <Show when={k() > 0}>
                      <small>{t`ou`}</small>
                    </Show>
                    <Chip>{conditionText(c, i().resource)}</Chip>
                  </>
                )}
              </For>
              <Show when={!i().customAi}>
                <small>{t`(padrão)`}</small>
              </Show>
            </Chips>
          </Block>
        )}
      </Show>

      <Show when={i().build}>
        {(b) => (
          <Points>
            {t`Potência ${b().potency} · Eficiência ${b().efficiency}`}
            <For each={i().mechanics}>
              {(m) => (
                <>
                  {" · "}
                  {m.name} {m.ups}/{B.cfg.skills.mechanicMax}
                </>
              )}
            </For>
          </Points>
        )}
      </Show>

      <Show when={i().rank}>
        {(rank) => (
          <Points>
            {t`Rank ${rank()} de ${B.cfg.build.rankMax}`}
            <For each={i().picks}>
              {(name) => (
                <>
                  {" · "}
                  {name}
                </>
              )}
            </For>
          </Points>
        )}
      </Show>

      <Show when={i().learned === false}>
        <Note data-tone="lock">{t`🔒 Abre no T${i().content.tier}: evolua no Mestre da evolução.`}</Note>
      </Show>
      <Show when={i().learned !== false && (i().slot ?? -1) >= 0}>
        <Note>{t`No slot ${(i().slot ?? 0) + 1}º da corrida.`}</Note>
      </Show>
      <Show when={i().learned && (i().slot ?? -1) < 0}>
        <Note>{t`Fora dos slots: não sai na corrida.`}</Note>
      </Show>
      <Show when={i().base}>
        <Note>{t`Números de base: os pontos de quem joga não chegam para quem assiste.`}</Note>
      </Show>
    </Card>
  );
}

const Card = styled("div", {
  base: {
    display: "flex",
    flexDirection: "column",
    gap: "8px",
    padding: "10px 12px",
    borderRadius: "12px",
    background: "var(--md-sys-color-surface-container)",
    border: "1px solid var(--md-sys-color-outline-variant)",
    borderTop: "3px solid #4f8ff0",
    // Com perk lendário: a borda e um brilho discreto na cor do lendário.
    "&[data-perk]": {
      borderTopColor: "#ffa64d",
      boxShadow: "0 0 0 1px #ffa64d33, 0 6px 18px #ffa64d1f",
    },
  },
});
const Star = styled("span", {
  base: {
    position: "absolute",
    right: "-6px",
    top: "-7px",
    fontSize: "13px",
    lineHeight: 1,
    color: "#ffa64d",
    textShadow: "0 0 4px rgba(0, 0, 0, 0.9)",
  },
});
const Mark = styled("span", {
  base: {
    position: "absolute",
    left: "-15px",
    top: "1px",
    fontSize: "0.85em",
    color: "#ffa64d",
  },
});
const PerkTag = styled("span", {
  base: { color: "#ffa64d", fontWeight: 700 },
});
const PerkNum = styled("b", {
  base: { color: "#ffa64d", fontWeight: 700, whiteSpace: "nowrap" },
});
const Delta = styled("em", {
  base: {
    fontStyle: "normal",
    fontSize: "0.78em",
    fontWeight: 700,
    marginInlineStart: "4px",
    padding: "0 5px",
    borderRadius: "999px",
    whiteSpace: "nowrap",
    color: "#ffb3a7",
    background: "rgba(255, 122, 100, 0.14)",
    "&[data-good]": {
      color: "#ffa64d",
      background: "rgba(255, 166, 77, 0.16)",
    },
  },
});
const PerkBlock = styled("div", {
  base: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "8px 10px",
    borderRadius: "10px",
    border: "1px solid rgba(255, 166, 77, 0.38)",
    background:
      "linear-gradient(180deg, rgba(255, 166, 77, 0.12), rgba(255, 166, 77, 0.03))",
    "& h4": {
      margin: 0,
      fontSize: "0.75em",
      fontWeight: 800,
      letterSpacing: "0.04em",
      textTransform: "uppercase",
      color: "#ffa64d",
    },
    "& > div": { display: "flex", flexDirection: "column", gap: "1px" },
    "& > div > span": { fontSize: "0.88em", color: "#ffe2c4" },
    "& > div[data-off]": { opacity: 0.55 },
    "& small": {
      fontSize: "0.76em",
      color: "var(--md-sys-color-on-surface-variant)",
    },
  },
});
const Top = styled("div", {
  base: {
    display: "grid",
    gridTemplateColumns: "auto 1fr",
    gap: "10px",
    alignItems: "center",
    "& > div": {
      display: "flex",
      flexDirection: "column",
      gap: "1px",
      minWidth: 0,
    },
  },
});
const Icon = styled("span", {
  base: {
    display: "grid",
    placeItems: "center",
    width: "40px",
    height: "40px",
    borderRadius: "10px",
    background: "rgba(79, 143, 240, 0.16)",
    border: "1px solid rgba(79, 143, 240, 0.45)",
    color: "#d6e6ff",
    position: "relative",
    "&[data-perk]": { borderColor: "rgba(255, 166, 77, 0.7)" },
  },
});
const Name = styled("strong", {
  base: { fontSize: "1.05rem", lineHeight: 1.2, color: "#d6e6ff" },
});
const Meta = styled("span", {
  base: {
    fontSize: "0.82em",
    color: "var(--md-sys-color-on-surface-variant)",
  },
});
const Facts = styled("div", {
  base: {
    display: "grid",
    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
    gap: "6px",
    "& > span": {
      display: "flex",
      flexDirection: "column",
      gap: "1px",
      padding: "4px 8px",
      borderRadius: "8px",
      background: "rgba(0, 0, 0, 0.22)",
      minWidth: 0,
    },
    "& small": {
      fontSize: "0.72em",
      color: "var(--md-sys-color-on-surface-variant)",
    },
    "& b": { fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" },
  },
});
const Block = styled("div", {
  base: {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    "& h4": {
      margin: 0,
      fontSize: "0.75em",
      fontWeight: 800,
      letterSpacing: "0.04em",
      textTransform: "uppercase",
      color: "var(--md-sys-color-on-surface-variant)",
    },
    "& ul": {
      margin: 0,
      paddingInlineStart: "16px",
      display: "flex",
      flexDirection: "column",
      gap: "3px",
      fontSize: "0.9em",
    },
    "& li::marker": { color: "#4f8ff0" },
    // O diff com a skill sem perk: frase acrescentada pelo perk em laranja; tirada, riscada.
    "& li[data-kind=added]": { color: "#ffe2c4" },
    // A estrela das frases do perk é um elemento (Mark), não o ::marker: a ordem das classes atômicas
    // deixava a cor do marcador de base por cima.
    "& li[data-kind=added], & li[data-kind=changed]": {
      listStyle: "none",
      position: "relative",
    },
    "& li[data-kind=removed]": {
      color: "var(--md-sys-color-on-surface-variant)",
      textDecoration: "line-through",
    },
  },
});
const Chips = styled("div", {
  base: {
    display: "flex",
    flexWrap: "wrap",
    gap: "4px",
    alignItems: "center",
    "& small": {
      fontSize: "0.78em",
      color: "var(--md-sys-color-on-surface-variant)",
    },
  },
});
const Chip = styled("span", {
  base: {
    fontSize: "0.75rem",
    padding: "2px 8px",
    borderRadius: "999px",
    background: "rgba(79, 143, 240, 0.16)",
    border: "1px solid rgba(79, 143, 240, 0.45)",
    color: "#d6e6ff",
  },
});
const Points = styled("div", {
  base: {
    fontSize: "0.82em",
    color: "var(--md-sys-color-on-surface-variant)",
    paddingTop: "6px",
    borderTop: "1px solid var(--md-sys-color-outline-variant)",
  },
});
const Note = styled("div", {
  base: {
    fontSize: "0.82em",
    color: "var(--md-sys-color-on-surface-variant)",
    "&[data-tone=lock]": { color: "#ffcfc6" },
  },
});
