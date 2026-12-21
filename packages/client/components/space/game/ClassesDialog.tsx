import { For, Show, createMemo, createSignal } from "solid-js";

import { useLingui } from "@lingui/solid/macro";
import {
  type ClassId,
  type GearSlot,
  type HeroV5,
  type OwnedItem,
  type RpgHeroState,
  CLASSES,
  CLASS_IDS,
  FAMILIES,
  balanceHero,
  heroAs,
  heroDerived,
} from "@muchat/space-core/game/ot/balance";
import { styled } from "styled-system/jsx";

import { ClassEmblem } from "./ClassEmblem";
import {
  classBlurb,
  roleName,
  slotName,
  traitText,
  weightName,
} from "./gameText";
import {
  type GameLink,
  Btn,
  Confirm,
  GameDialog,
  ItemIcon,
  Muted,
  Notice,
  classesOf,
  useCommands,
} from "./gameUi";
import { freePoints, num } from "./heroModel";

const ROLES = ["tanque", "suporte", "dps"] as const;
const SLOTS: GearSlot[] = [
  "arma",
  "secundaria",
  "elmo",
  "armadura",
  "calcas",
  "botas",
  "colar",
  "anel",
];

/** O título da classe no tier em que ela está (a classe nova começa no 1º). */
const titleOf = (cls: ClassId, h: HeroV5 | null) =>
  CLASSES[cls].titles[(h?.skills.tier ?? 1) - 1];

/**
 * As classes da conta (28/11/2026, o dono: "a mesma conta joga com quantos bonecos quiser; o nível é
 * global; job e proficiência acompanham cada herói"; "ao lado do botão Herói, o botão Classes, e a tela
 * para gerenciar todas as classes e trocá-las"). Um herói por classe: cada um com job, proficiência,
 * atributos, habilidades e o kit vestido; o nível, o ouro, a mochila e o cofre são da conta. Trocar não
 * desveste nada; a classe que a conta ainda não tem nasce no job 1, com o kit inicial. Na corrida, a
 * troca espera (muda o poder do herói).
 */
export default function ClassesDialog(props: {
  link: GameLink;
  state: RpgHeroState;
  /** Estou num grupo: a tela aberta segura a largada, como a ficha. */
  inGroup?: boolean;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const cmd = useCommands(() => props.link);
  const h = () => props.state.hero;
  const [pick, setPick] = createSignal<ClassId>(h().cls);
  const [ok, setOk] = createSignal<string | null>(null);
  const owned = (c: ClassId) => heroAs(h(), c);
  // As classes da tela: as que o servidor deixa criar e as que a conta já tem (a classe nova que
  // o operador fechou de novo continua jogável para quem a criou).
  const shown = () => {
    const offered = classesOf(props.link);
    return CLASS_IDS.filter((c) => offered.includes(c) || !!owned(c));
  };
  const count = () => shown().filter((c) => owned(c)).length;
  const inRun = () => !!props.state.run;

  const play = async (cls: ClassId) => {
    setOk(null);
    const isNew = !owned(cls);
    const r = await cmd.run("rpg.hero.switch", { cls });
    if (r?.ok)
      setOk(
        isNew
          ? t`Pronto: ${CLASSES[cls].titles[0]} criado. Distribua os atributos na ficha (os pontos do nível ${h().level} estão livres).`
          : t`Agora você joga de ${titleOf(cls, owned(cls))}. A ficha mostra o kit desta classe.`,
      );
  };

  return (
    <GameDialog
      id="rpg-classes"
      wide
      title={t`Classes`}
      subtitle={t`Nível ${h().level} da conta · ${count()} de ${shown().length} classes`}
      onClose={props.onClose}
    >
      <Wrap>
        <Muted>
          {t`Cada classe é um herói seu: job, proficiência, atributos, habilidades e o equipamento vestido são dela. O nível, o ouro, a mochila, o cofre e as poções são da conta. Trocar não desveste nada.`}
        </Muted>
        <Show when={inRun()}>
          <Note role="note">
            {t`Seu herói está numa dungeon: trocar de classe fica para quando a corrida acabar.`}
          </Note>
        </Show>
        <Show when={!inRun() && props.state.dojo}>
          <Note role="note">
            {t`Trocar de classe para o treino no Dojô; o tempo treinado entra na classe de agora.`}
          </Note>
        </Show>
        <Show when={!inRun() && props.inGroup}>
          <Note role="note">
            {t`Enquanto esta tela estiver aberta, a próxima corrida do seu grupo espera por você.`}
          </Note>
        </Show>
        <For each={ROLES}>
          {(role) => (
            <Group aria-label={roleName(role)}>
              <h3>{roleName(role)}</h3>
              <Cards>
                <For each={shown().filter((c) => CLASSES[c].role === role)}>
                  {(cls) => {
                    const mine = () => owned(cls);
                    const todo = createMemo(() =>
                      mine() ? freePoints(mine()!) : null,
                    );
                    return (
                      <Card
                        type="button"
                        aria-pressed={pick() === cls}
                        data-active={cls === h().cls ? "" : undefined}
                        data-new={mine() ? undefined : ""}
                        onClick={() => {
                          setOk(null);
                          setPick(cls);
                          // No celular o detalhe fica embaixo da lista: leva até ele.
                          requestAnimationFrame(() =>
                            document
                              .getElementById("rpg-classes-detail")
                              ?.scrollIntoView({
                                block: "nearest",
                                behavior: "smooth",
                              }),
                          );
                        }}
                      >
                        <Head>
                          <strong>
                            <ClassEmblem cls={cls} emblemOnly />{" "}
                            {titleOf(cls, mine())}
                          </strong>
                          <Show when={cls === h().cls}>
                            <Badge data-kind="on">{t`Em uso`}</Badge>
                          </Show>
                          <Show when={!mine()}>
                            <Badge>{t`Nova`}</Badge>
                          </Show>
                        </Head>
                        <Show
                          when={mine()}
                          fallback={<span>{classBlurb(cls)}</span>}
                        >
                          {(m) => (
                            <span>
                              {t`Job ${m().job} · T${m().skills.tier} · Proficiência ${num(m().proficiency)}`}
                            </span>
                          )}
                        </Show>
                        <Show
                          when={
                            (todo()?.attrPoints ?? 0) +
                              (todo()?.skillPoints ?? 0) >
                            0
                          }
                        >
                          <Pending>
                            {[
                              todo()!.attrPoints > 0
                                ? t`${todo()!.attrPoints} pontos de atributo`
                                : null,
                              todo()!.skillPoints > 0
                                ? t`${todo()!.skillPoints} de habilidade`
                                : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}{" "}
                            {t`para gastar`}
                          </Pending>
                        </Show>
                      </Card>
                    );
                  }}
                </For>
              </Cards>
            </Group>
          )}
        </For>

        <Show when={pick()} keyed>
          {(cls) => (
            <Detail
              cls={cls}
              hero={h()}
              mine={owned(cls)}
              active={cls === h().cls}
              inRun={inRun()}
              busy={cmd.busy()}
              error={cmd.error()}
              ok={ok()}
              onPlay={() => play(cls)}
            />
          )}
        </Show>
      </Wrap>
    </GameDialog>
  );
}

function Detail(props: {
  cls: ClassId;
  hero: HeroV5;
  mine: HeroV5 | null;
  active: boolean;
  inRun: boolean;
  busy: boolean;
  error: string | null;
  ok: string | null;
  onPlay: () => void;
}) {
  const { t } = useLingui();
  const c = () => CLASSES[props.cls];
  const d = createMemo(() =>
    props.mine ? heroDerived(balanceHero(props.mine)) : null,
  );
  const worn = () =>
    props.mine
      ? (SLOTS.map((s) => props.mine!.equipment[s]).filter(
          Boolean,
        ) as OwnedItem[])
      : [];
  const ilvl = () => {
    const w = worn();
    return w.length > 0
      ? Math.round(w.reduce((a, x) => a + x.ilvl, 0) / w.length)
      : 0;
  };
  return (
    <Box id="rpg-classes-detail" aria-live="polite">
      <strong>
        <ClassEmblem cls={props.cls} size={32} emblemOnly />{" "}
        {titleOf(props.cls, props.mine)} · {roleName(c().role)}
      </strong>
      <Show
        when={props.mine}
        fallback={
          <>
            <Muted>{classBlurb(props.cls)}</Muted>
            <Facts>
              <span>
                {t`Armas`}:{" "}
                {c()
                  .weapons.map((w) => FAMILIES[w].name)
                  .join(", ")}
              </span>
              <span>
                {t`Armadura`}: {weightName(c().armor)}
              </span>
            </Facts>
            <Muted>
              {t`Nasce no nível ${props.hero.level} da conta, no job 1 e na proficiência 1, com os pontos de atributo livres para distribuir e o kit inicial vestido. Com o "escolher o melhor" ligado, veste o que servir melhor da mochila.`}
            </Muted>
          </>
        }
      >
        {(m) => (
          <>
            <Facts>
              <span>
                {t`Job ${m().job}`} · T{m().skills.tier}
              </span>
              <span>{t`Proficiência ${num(m().proficiency)}`}</span>
              <span>{t`Vida ${num(d()!.hp)} · Mana ${num(d()!.mp)}`}</span>
              <span>
                {t`Atributos`}:{" "}
                {(Object.keys(m().attrs) as (keyof HeroV5["attrs"])[])
                  .map((k) => `${k} ${m().attrs[k]}`)
                  .join(" · ")}
              </span>
            </Facts>
            <Kit aria-label={t`Equipamento vestido`}>
              <For each={worn()}>
                {(it) => (
                  <ItemIcon item={it} title={slotName(it.slot as GearSlot)} />
                )}
              </For>
              <Show
                when={worn().length > 0}
                fallback={<Muted>{t`Nada vestido.`}</Muted>}
              >
                <Muted>{t`${worn().length} peças · nível de item médio ${ilvl()}`}</Muted>
              </Show>
            </Kit>
          </>
        )}
      </Show>
      <Muted>
        {t`Traço`} · {c().trait.name}: {traitText(props.cls)}
      </Muted>
      <Notice error={props.error} ok={props.ok} />
      <Actions>
        <Show
          when={!props.active}
          fallback={<Muted>{t`Esta é a classe em uso.`}</Muted>}
        >
          <Show
            when={props.mine}
            fallback={
              <Confirm
                tone="primary"
                disabled={props.busy || props.inRun}
                label={t`Criar ${c().titles[0]} e jogar`}
                confirm={t`Toque de novo para criar`}
                onConfirm={props.onPlay}
              />
            }
          >
            <Btn
              type="button"
              data-tone="primary"
              disabled={props.busy || props.inRun}
              onClick={props.onPlay}
            >
              {t`Jogar de ${titleOf(props.cls, props.mine)}`}
            </Btn>
          </Show>
        </Show>
      </Actions>
    </Box>
  );
}

const Wrap = styled("div", {
  base: { display: "flex", flexDirection: "column", gap: "12px" },
});
const Note = styled("div", {
  base: {
    padding: "8px 12px",
    borderRadius: "10px",
    background: "rgba(79, 143, 240, 0.12)",
    border: "1px solid rgba(79, 143, 240, 0.4)",
    fontSize: "0.9em",
  },
});
const Group = styled("section", {
  base: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    "& > h3": {
      margin: 0,
      fontSize: "0.8rem",
      letterSpacing: "0.08em",
      textTransform: "uppercase",
      color: "var(--md-sys-color-on-surface-variant)",
    },
  },
});
const Cards = styled("div", {
  base: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))",
    gap: "8px",
  },
});
const Card = styled("button", {
  base: {
    textAlign: "left",
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    minHeight: "72px",
    padding: "10px 12px",
    borderRadius: "12px",
    border: "1px solid var(--md-sys-color-outline-variant)",
    background: "var(--md-sys-color-surface-container)",
    color: "inherit",
    font: "inherit",
    cursor: "pointer",
    "& > span": {
      fontSize: "0.85em",
      color: "var(--md-sys-color-on-surface-variant)",
    },
    "&[data-new]": { opacity: 0.85 },
    "&[data-active]": { borderColor: "rgba(126, 224, 138, 0.7)" },
    "&[aria-pressed=true]": {
      borderColor: "var(--md-sys-color-primary)",
      boxShadow: "inset 0 0 0 1px var(--md-sys-color-primary)",
      background: "var(--md-sys-color-primary-container)",
      opacity: 1,
    },
    "&:focus-visible": {
      outline: "2px solid var(--md-sys-color-primary)",
      outlineOffset: "2px",
    },
  },
});
const Head = styled("span", {
  base: {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    flexWrap: "wrap",
  },
});
const Badge = styled("small", {
  base: {
    padding: "1px 6px",
    borderRadius: "999px",
    fontSize: "0.72rem",
    border: "1px solid var(--md-sys-color-outline)",
    color: "var(--md-sys-color-on-surface-variant)",
    "&[data-kind=on]": {
      borderColor: "rgba(126, 224, 138, 0.7)",
      color: "#7ee08a",
    },
  },
});
const Pending = styled("small", {
  base: { color: "#ffd36b", fontSize: "0.8em" },
});
const Box = styled("div", {
  base: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "12px",
    borderRadius: "12px",
    border: "1px solid var(--md-sys-color-primary)",
    background: "var(--md-sys-color-surface-container)",
  },
});
const Facts = styled("div", {
  base: {
    display: "flex",
    flexWrap: "wrap",
    gap: "4px 14px",
    fontSize: "0.9em",
    fontVariantNumeric: "tabular-nums",
  },
});
const Kit = styled("div", {
  base: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "6px",
  },
});
const Actions = styled("div", {
  base: { display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" },
});
