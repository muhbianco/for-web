import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  on,
} from "solid-js";

import { useLingui } from "@lingui/solid/macro";
import {
  type BuildPlan,
  type Condition,
  type ForkPick,
  type HeroSkillsV2,
  type NodeDef,
  type SpendTargetV2,
  type TreeErrorV2,
  balance as B,
  BUILD_BATCH_MAX,
  KITS_V2,
  MAX_SLOTS,
  nodeGate,
} from "@muchat/space-core/game/ot/balance";
import { styled } from "styled-system/jsx";

import { aiPresets, isBurst } from "./aiPresets";
import { GAME_UP } from "./gameTheme";
import {
  type GameLink,
  Badge,
  Btn,
  Delta,
  Muted,
  Notice,
  Panel,
  Row,
  Section,
  useCommands,
} from "./gameUi";
import {
  type BuildSkillRow,
  type BuildTrackRow,
  type NewBuildHero,
  type WornRule,
  buildBudget,
  buildCost,
  buildRows,
  buildSlots,
  buildTracks,
  classResource,
  derivedOf,
  gold,
  num,
  recommendedPlans,
  resourceName,
  stageBuildSpend,
  stagePlan,
  tierJob,
  wornRules,
} from "./heroModel";
import {
  AiSection,
  Big,
  Does,
  Footer,
  Head,
  Layout,
  List,
  Nums,
  Pips,
  SkillBtn,
  SlotsSection,
  UpRow,
  Ups,
  Wrap,
} from "./SkillsPanel";
import { skillLines } from "./skillText";
import { SkillTip, heroBuildSkillInfo } from "./SkillTip";

/**
 * Habilidades na build nova (Fase 3 do rework, GDD §8): os 4 slots; as 8 skills com rank de 1 a 10
 * e as duas bifurcações (A ou B, no rank 4 e no 8); as três trilhas da classe com os nós de número,
 * os que mudam comportamento, o especial e a especialização final. Tudo se marca antes, com o
 * número principal, a mana e a recarga antes → depois, e só vai ao servidor no "Confirmar" (em
 * lotes, tudo ou nada). Trocar slot e IA vale na hora.
 *
 * O botão de cada compra pergunta à mesma regra do servidor (`spendV2`) se ela sai agora; o motivo
 * da recusa vira a frase ao lado. A build recomendada marca as compras que cabem nos pontos livres.
 */
export function BuildPanel(props: {
  link: GameLink;
  hero: NewBuildHero;
  locked: boolean;
}) {
  const { t } = useLingui();
  const cmd = useCommands(() => props.link);
  const [draft, setDraft] = createSignal(props.hero.skills);
  const [log, setLog] = createSignal<SpendTargetV2[]>([]);
  const [sel, setSel] = createSignal<string | null>(
    props.hero.skills.slots[0] ?? null,
  );
  const [ok, setOk] = createSignal<string | null>(null);
  const base = () => props.hero.skills;

  /** Refaz as compras marcadas por cima de um estado, pela mesma regra: a que não couber mais sai. */
  const replay = (from: HeroSkillsV2, list: SpendTargetV2[]) => {
    let d = from;
    const kept: SpendTargetV2[] = [];
    for (const target of list) {
      const r = stageBuildSpend(props.hero, d, target);
      if (!r.ok) continue;
      d = r.skills;
      kept.push(target);
    }
    setDraft(d);
    setLog(kept);
  };
  // Um estado novo do servidor (trocou um slot, salvou a IA): as compras marcadas são refeitas por
  // cima dele. Durante o "Confirmar" o rascunho só acompanha o servidor, senão o que já chegou
  // contaria duas vezes.
  let confirming = false;
  const skillsKey = createMemo(() => JSON.stringify(props.hero.skills));
  createEffect(
    on(
      skillsKey,
      () => {
        if (confirming) setDraft(props.hero.skills);
        else replay(props.hero.skills, log());
      },
      { defer: true },
    ),
  );

  const before = createMemo(() => buildRows(props.hero, base()));
  const rows = createMemo(() => buildRows(props.hero, draft()));
  const tracks = createMemo(() => buildTracks(props.hero, draft()));
  const tracksBefore = createMemo(() => buildTracks(props.hero, base()));
  const budget = createMemo(() => buildBudget(props.hero, draft()));
  const plans = createMemo(() => recommendedPlans(props.hero));
  const saves = createMemo(() => buildSlots(props.hero));
  const staged = createMemo(() => log().reduce((n, x) => n + buildCost(x), 0));
  const row = () => rows().find((r) => r.content.id === sel()) ?? null;
  const old = () => before().find((r) => r.content.id === sel()) ?? null;
  const slots = () => base().slots;
  const kit = () => KITS_V2[props.hero.cls];
  const busy = () => props.locked || cmd.busy();
  const statsNow = createMemo(() => derivedOf(props.hero));
  const statsDraft = createMemo(() =>
    derivedOf({ ...props.hero, skills: draft() }),
  );

  /** Por que a compra não sai agora (a regra do servidor); null: sai. */
  const refusal = (target: SpendTargetV2): TreeErrorV2 | null => {
    const r = stageBuildSpend(props.hero, draft(), target);
    return r.ok ? null : r.error;
  };
  const spend = (target: SpendTargetV2) => {
    setOk(null);
    const r = stageBuildSpend(props.hero, draft(), target);
    if (!r.ok) return;
    cmd.setError(null);
    setDraft(r.skills);
    setLog([...log(), target]);
  };
  const usePlan = (plan: BuildPlan) => {
    setOk(null);
    const r = stagePlan(props.hero, draft(), plan);
    if (r.bought.length === 0) return;
    cmd.setError(null);
    setDraft(r.skills);
    setLog([...log(), ...r.bought]);
  };
  const undoLast = () => replay(base(), log().slice(0, -1));
  const undo = () => {
    setDraft(base());
    setLog([]);
  };
  const confirm = async () => {
    // Em pedaços (o comando leva até BUILD_BATCH_MAX compras): cada pedaço é tudo ou nada; um erro
    // no meio para ali, e o que já foi fica feito.
    const all = log();
    const list: [string, Record<string, unknown>][] = [];
    for (let i = 0; i < all.length; i += BUILD_BATCH_MAX)
      list.push([
        "rpg.build.spend",
        { targets: all.slice(i, i + BUILD_BATCH_MAX) },
      ]);
    confirming = true;
    const r = await cmd.runAll(list);
    confirming = false;
    setLog([]);
    setDraft(props.hero.skills);
    if (r?.ok) setOk(t`Pontos confirmados.`);
  };
  const setSlots = (next: string[]) => {
    setOk(null);
    void cmd.run("rpg.skill.slots", { slots: next });
  };
  /** Troca de build salva: só sem ponto marcado (o que está marcado é da build em uso). */
  const swap = (to: number) => {
    setOk(null);
    void cmd.run("rpg.build.swap", { to });
  };
  const aiOf = (r: BuildSkillRow): Condition[] =>
    props.hero.skills.ai[r.content.id] ?? r.ai;
  /** O plano marca com as skills dos slots: quantos pontos ele gastaria agora. */
  const planPoints = (plan: BuildPlan) =>
    stagePlan(props.hero, draft(), plan).bought.reduce(
      (n, x) => n + buildCost(x),
      0,
    );

  return (
    <Wrap>
      <Head>
        <strong>
          {t`Pontos de habilidade`}:{" "}
          <Big data-has={budget().free > 0 ? "" : undefined}>
            {Math.max(0, budget().free)}
          </Big>
          <Muted> {t`de ${budget().total} (1 por nível de job)`}</Muted>
        </strong>
        <Muted>
          {t`Rank de skill e nó de número: 1 ponto. Bifurcação: ${budget().rules.forkCost}. Nó notável: ${budget().rules.notableCost}. Nó especial e especialização final: ${budget().rules.specialCost}.`}
        </Muted>
        <Show when={kit()?.resource}>
          {(r) => (
            <Trait>
              <strong>{r().name}</strong>
              <span>{r().text}</span>
              <For each={kit()?.passives ?? []}>
                {(p) => (
                  <span>
                    <b>{p.name}:</b> {p.text}
                  </span>
                )}
              </For>
              <For each={wornRules(props.hero)}>
                {(r) => {
                  const needs = () => (r.needs ?? []).join(", ");
                  return (
                    <span data-rule="" data-idle={r.needs ? "" : undefined}>
                      <b>
                        ★{" "}
                        {r.kind === "elo"
                          ? t`Elo`
                          : r.kind === "via"
                            ? t`Terceira via`
                            : t`Aspecto`}{" "}
                        · {r.name}:
                      </b>{" "}
                      {r.text} <Muted>({r.item})</Muted>
                      <Show when={r.needs}>
                        {" "}
                        <em>{t`Parado: ${needs()} não está num slot.`}</em>
                      </Show>
                    </span>
                  );
                }}
              </For>
            </Trait>
          )}
        </Show>
      </Head>

      <SlotsSection
        slots={slots()}
        selected={sel()}
        locked={busy()}
        resource={resourceName(props.hero.cls)}
        item={(id) => {
          const r = rows().find((x) => x.content.id === id);
          return r
            ? {
                name: r.content.name,
                info: () => heroBuildSkillInfo(props.hero, r, draft()),
                ai: aiOf(r),
                custom: !!props.hero.skills.ai[id],
              }
            : null;
        }}
        onSelect={setSel}
        onSlots={setSlots}
      />

      <Section aria-label={t`Builds salvas`}>
        <h3>{t`Builds salvas`}</h3>
        <Muted>
          {saves().some((s) => s.locked)
            ? t`Cada classe guarda duas builds: os pontos, os slots e a IA. Trocar não custa nada e só dá fora da corrida. A vaga vazia começa em branco, com todos os pontos livres.`
            : t`Esta classe guarda três builds: os pontos, os slots e a IA. Trocar não custa nada e só dá fora da corrida. A vaga vazia começa em branco, com todos os pontos livres.`}
        </Muted>
        <Show when={saves().some((s) => s.locked)}>
          <Muted>
            {t`O Mestre abre uma terceira vaga para esta classe por ${gold(B.cfg.build.extraSlotGold)} de ouro.`}
          </Muted>
        </Show>
        <Row>
          <For each={saves()}>
            {(s) => (
              <Btn
                type="button"
                data-size="sm"
                aria-pressed={s.active}
                disabled={
                  !!s.locked || (!s.active && (busy() || log().length > 0))
                }
                onClick={() => {
                  if (!s.active && !s.locked) swap(s.slot);
                }}
              >
                {t`Build ${s.slot + 1}`}
                {" · "}
                {s.locked
                  ? t`🔒 fechada`
                  : s.active
                    ? t`em uso`
                    : s.empty
                      ? t`vazia`
                      : t`${s.spent} pontos gastos`}
              </Btn>
            )}
          </For>
        </Row>
        <Show when={log().length > 0}>
          <Muted>
            {t`Confirme ou desfaça os pontos marcados antes de trocar de build.`}
          </Muted>
        </Show>
      </Section>

      <Section aria-label={t`Builds recomendadas`}>
        <h3>{t`Builds recomendadas`}</h3>
        <Muted>
          {t`Um caminho pronto para os pontos livres, nas skills que estão nos seus slots. Marca as compras na ordem da build e para quando falta ponto; nada é gasto antes do "Confirmar".`}
        </Muted>
        <Plans>
          <For each={plans().plans}>
            {(p) => (
              <PlanCard data-fit={plans().fit?.id === p.id ? "" : undefined}>
                <Row>
                  <strong>{p.name}</strong>
                  <Show when={p.wield}>
                    <Badge>
                      {p.wield === "escudo" ? t`escudo` : t`duas mãos`}
                    </Badge>
                  </Show>
                  <Show when={plans().fit?.id === p.id}>
                    <Muted>
                      {plans().also
                        ? t`serve também à sua arma`
                        : p.wield
                          ? t`serve à sua arma`
                          : t`serve às skills dos seus slots`}
                    </Muted>
                  </Show>
                </Row>
                <small>{p.text}</small>
                <small>
                  {t`Slots da build`}:{" "}
                  {p.slots
                    .map(
                      (id) =>
                        rows().find((r) => r.content.id === id)?.content.name ??
                        id,
                    )
                    .join(", ")}
                </small>
                <Btn
                  type="button"
                  data-size="sm"
                  disabled={busy() || planPoints(p) === 0}
                  onClick={() => usePlan(p)}
                >
                  {planPoints(p) > 0
                    ? t`Marcar ${planPoints(p)} pontos por esta build`
                    : t`Nada a marcar agora`}
                </Btn>
              </PlanCard>
            )}
          </For>
        </Plans>
      </Section>

      <Layout>
        <Section aria-label={t`Skills da classe`}>
          <h3>{t`Skills da classe`}</h3>
          <List>
            <For each={rows()}>
              {(r) => (
                <SkillTip
                  info={() => heroBuildSkillInfo(props.hero, r, draft())}
                >
                  {(bind) => (
                    <SkillBtn
                      {...bind}
                      type="button"
                      aria-pressed={sel() === r.content.id}
                      data-locked={r.learned ? undefined : ""}
                      onClick={() => setSel(r.content.id)}
                    >
                      <span>
                        <strong>{r.content.name}</strong>
                        <Show when={r.slot >= 0}>
                          <Badge>{r.slot + 1}º</Badge>
                        </Show>
                      </span>
                      <small>
                        {r.learned
                          ? t`T${r.content.tier} · Rank ${r.rank}${forkTags(r, wornRules(props.hero))}`
                          : t`🔒 abre no T${r.content.tier} (job ${tierJob(r.content.tier)})`}
                      </small>
                    </SkillBtn>
                  )}
                </SkillTip>
              )}
            </For>
          </List>
        </Section>

        <Show when={row()}>
          {(r) => (
            <Detail
              row={r()}
              old={old()!}
              hero={props.hero}
              draft={draft()}
              locked={busy()}
              slotted={slots().includes(r().content.id)}
              slotsFull={slots().length >= MAX_SLOTS}
              refusal={refusal}
              onSpend={spend}
              onSlot={() => setSlots([...slots(), r().content.id])}
              onSaveAi={async (conditions) => {
                const res = await cmd.run("rpg.skill.ai", {
                  skill: r().content.id,
                  conditions,
                });
                if (res?.ok) setOk(t`IA salva.`);
              }}
              onBurstHold={async (hold) => {
                const res = await cmd.run("rpg.build.hold", { hold });
                if (res?.ok)
                  setOk(
                    hold
                      ? t`As explosões voltam a segurar pelo tanque.`
                      : t`As explosões desta build ficam soltas.`,
                  );
              }}
            />
          )}
        </Show>
      </Layout>

      <Section aria-label={t`Trilhas da classe`}>
        <h3>{t`Trilhas da classe`}</h3>
        <Muted>
          {t`Cada ponto gasto numa trilha conta para abrir as portas dela. Dá para misturar as três; a especialização final é uma só (job ${budget().rules.finalJob}).`}
        </Muted>
        <Show
          when={
            statsDraft().hp !== statsNow().hp ||
            statsDraft().def !== statsNow().def ||
            statsDraft().attacksPerSecond !== statsNow().attacksPerSecond
          }
        >
          <Nums aria-label={t`Com os pontos marcados`}>
            <span>{t`Vida`}</span>
            <Delta
              a={statsNow().hp}
              b={statsDraft().hp}
              fmt={num}
              compact={statsNow().hp === statsDraft().hp}
            />
            <span>{t`DEF`}</span>
            <Delta
              a={statsNow().def}
              b={statsDraft().def}
              fmt={num}
              compact={statsNow().def === statsDraft().def}
            />
            <span>{t`Golpes por segundo`}</span>
            <Delta
              a={statsNow().attacksPerSecond}
              b={statsDraft().attacksPerSecond}
              fmt={(x) => x.toFixed(2).replace(".", ",")}
              compact={
                statsNow().attacksPerSecond === statsDraft().attacksPerSecond
              }
            />
          </Nums>
        </Show>
        <Tracks>
          <For each={tracks()}>
            {(tr, i) => (
              <Track
                row={tr}
                old={tracksBefore()[i()]!}
                finalElsewhere={
                  budget().final !== null && budget().final !== tr.def.id
                }
                locked={busy()}
                refusal={refusal}
                onSpend={spend}
              />
            )}
          </For>
        </Tracks>
      </Section>

      {/* Fora do rodapé preso: em tela estreita ele já ocupa duas linhas só com os botões. */}
      <Muted>
        {t`Os pontos só voltam no Mestre da evolução (a 1ª redistribuição é grátis).`}
      </Muted>
      <Notice error={cmd.error()} ok={ok()} />
      <Footer>
        <Btn
          type="button"
          data-tone="primary"
          disabled={busy() || log().length === 0}
          onClick={confirm}
        >
          {staged() > 0 ? t`Confirmar ${staged()} pontos` : t`Confirmar`}
        </Btn>
        <Btn type="button" disabled={log().length === 0} onClick={undoLast}>
          {t`Desfazer a última`}
        </Btn>
        <Btn type="button" disabled={log().length === 0} onClick={undo}>
          {t`Desfazer tudo`}
        </Btn>
      </Footer>
    </Wrap>
  );
}

/**
 * " · Quebra-Guarda · Golpe Brutal": as opções de bifurcação já escolhidas, para a lista. Onde a
 * Terceira via vestida vale (D148), sai o nome dela com a estrela, no lugar da opção escolhida.
 */
const forkTags = (r: BuildSkillRow, worn: WornRule[]): string =>
  r.picks
    .flatMap((p, i) => {
      const via = worn.find(
        (w) => !w.needs && w.fork?.skill === r.content.id && w.fork.index === i,
      );
      if (via) return [` · ★ ${via.name}`];
      const fork = r.content.forks[i];
      return p && fork ? [` · ${fork[p].name}`] : [];
    })
    .join("");

function Detail(props: {
  row: BuildSkillRow;
  old: BuildSkillRow;
  hero: NewBuildHero;
  draft: HeroSkillsV2;
  locked: boolean;
  slotted: boolean;
  slotsFull: boolean;
  refusal: (t: SpendTargetV2) => TreeErrorV2 | null;
  onSpend: (t: SpendTargetV2) => void;
  onSlot: () => void;
  onSaveAi: (c: Condition[] | null) => void;
  onBurstHold: (hold: boolean) => void;
}) {
  const { t } = useLingui();
  const s = () => props.row.content;
  const n = () => props.row.numbers;
  const o = () => props.old.numbers;
  const c = B.cfg.build;
  const rankTarget = (): SpendTargetV2 => ({ kind: "rank", skill: s().id });
  const mainLabel = () =>
    n().main.kind === "dano"
      ? t`Dano esperado`
      : n().main.kind === "cura"
        ? t`Cura esperada`
        : n().main.kind === "escudo"
          ? t`Escudo`
          : t`Efeito de apoio (o rank aumenta os bônus)`;
  return (
    <Panel aria-live="polite">
      <Row>
        <strong>{s().name}</strong>
        <Muted>
          T{s().tier} · {s().target}
        </Muted>
        <Show when={s().signature}>
          <Badge>{t`assinatura de grupo`}</Badge>
        </Show>
      </Row>
      <Show when={!props.row.learned}>
        <Muted>{t`Abre no T${s().tier}: evolua no Mestre da evolução.`}</Muted>
      </Show>
      <Does aria-label={t`O que faz`}>
        <For
          each={skillLines(
            n().def,
            derivedOf({ ...props.hero, skills: props.draft }),
            resourceName(props.hero.cls),
          )}
        >
          {(l) => <li>{l}</li>}
        </For>
      </Does>
      <Nums>
        <Show
          when={n().main.kind !== "apoio"}
          fallback={<span>{mainLabel()}</span>}
        >
          <span>{mainLabel()}</span>
          <Delta
            a={o().main.value}
            b={n().main.value}
            fmt={num}
            compact={o().main.value === n().main.value}
          />
        </Show>
        <span>{t`Mana`}</span>
        <Delta
          a={o().mana}
          b={n().mana}
          fmt={num}
          dir={
            n().mana < o().mana - 0.5 ? 1 : n().mana > o().mana + 0.5 ? -1 : 0
          }
          compact={Math.abs(o().mana - n().mana) < 0.5}
        />
        <span>{t`Recarga`}</span>
        <Delta
          a={o().cooldownS}
          b={n().cooldownS}
          fmt={(x) => `${x.toFixed(1).replace(".", ",")} s`}
          dir={
            n().cooldownS < o().cooldownS - 0.01
              ? 1
              : n().cooldownS > o().cooldownS + 0.01
                ? -1
                : 0
          }
          compact={Math.abs(o().cooldownS - n().cooldownS) < 0.01}
        />
      </Nums>

      <Show when={props.row.learned}>
        <Ups>
          <UpRow data-staged={props.row.rank > props.old.rank ? "" : undefined}>
            <div>
              <strong>{t`Rank`}</strong>
              <small>
                {n().main.kind === "apoio"
                  ? t`+3% nos bônus da skill por rank e +2% de mana.`
                  : t`+6% no número principal por rank e +2% de mana.`}
              </small>
            </div>
            <Pips aria-label={t`${props.row.rank} de ${c.rankMax}`}>
              {props.row.rank}/{c.rankMax}
              <Show when={props.row.rank > props.old.rank}>
                <span style={{ color: GAME_UP }}>
                  {" "}
                  (+{props.row.rank - props.old.rank})
                </span>
              </Show>
            </Pips>
            <Btn
              type="button"
              data-size="sm"
              data-tone={
                props.locked || props.refusal(rankTarget())
                  ? undefined
                  : "primary"
              }
              aria-label={t`Subir 1 rank de ${s().name}`}
              disabled={props.locked || props.refusal(rankTarget()) !== null}
              onClick={() => props.onSpend(rankTarget())}
            >
              +1
            </Btn>
          </UpRow>
          <For each={[0, 1] as const}>
            {(i) => (
              <ForkBox
                index={i}
                row={props.row}
                via={wornRules(props.hero).find(
                  (r) =>
                    r.fork?.skill === props.row.content.id &&
                    r.fork.index === i,
                )}
                staged={!!props.row.picks[i] && !props.old.picks[i]}
                locked={props.locked}
                refusal={props.refusal}
                onSpend={props.onSpend}
              />
            )}
          </For>
        </Ups>
      </Show>

      <Show when={props.row.learned && !props.slotted}>
        <Btn
          type="button"
          disabled={props.locked || props.slotsFull}
          onClick={props.onSlot}
        >
          {props.slotsFull
            ? t`Slots cheios: tire uma skill antes`
            : t`Pôr no slot`}
        </Btn>
      </Show>

      <Show when={props.row.learned}>
        <AiSection
          ai={props.hero.skills.ai[s().id] ?? props.row.ai}
          custom={!!props.hero.skills.ai[s().id]}
          fallback={props.row.ai}
          locked={props.locked}
          resource={classResource(props.hero.cls)}
          presets={aiPresets(n().def, classResource(props.hero.cls)?.max)}
          burst={
            isBurst(props.hero.cls, n().def)
              ? {
                  hold: !props.hero.skills.burstFree,
                  guard: B.cfg.threat.burstGuard,
                  onSet: props.onBurstHold,
                }
              : undefined
          }
          onSave={props.onSaveAi}
        />
      </Show>
    </Panel>
  );
}

/**
 * Uma bifurcação: A ou B, uma só; a outra some da build até a redistribuição. Com a Terceira via
 * dela vestida (D148), a opção C do item aparece embaixo e é a que vale: A e B ficam apagadas.
 */
function ForkBox(props: {
  index: 0 | 1;
  row: BuildSkillRow;
  via?: WornRule;
  staged: boolean;
  locked: boolean;
  refusal: (t: SpendTargetV2) => TreeErrorV2 | null;
  onSpend: (t: SpendTargetV2) => void;
}) {
  const { t } = useLingui();
  const c = B.cfg.build;
  const need = () => c.forkRanks[props.index] ?? c.rankMax;
  const fork = () => props.row.content.forks[props.index];
  const picked = () => props.row.picks[props.index] ?? null;
  const open = () => props.row.rank >= need();
  // A Terceira via só toma o lugar com a skill num slot: parada, a bifurcação segue como está.
  const taken = () => !!props.via && !props.via.needs;
  const target = (pick: ForkPick): SpendTargetV2 => ({
    kind: "bifurcacao",
    skill: props.row.content.id,
    fork: props.index,
    pick,
  });
  return (
    <Fork
      data-open={open() ? "" : undefined}
      data-staged={props.staged ? "" : undefined}
    >
      <ForkHead>
        <strong>
          {props.index === 0 ? t`Bifurcação I` : t`Bifurcação II`}
        </strong>
        <Muted>
          {taken()
            ? t`vale a Terceira via`
            : picked()
              ? t`escolhida`
              : open()
                ? t`escolha uma (${c.forkCost} pontos)`
                : t`🔒 abre no rank ${need()}`}
        </Muted>
      </ForkHead>
      <For each={["a", "b"] as const}>
        {(pick) => (
          <Option
            data-picked={!taken() && picked() === pick ? "" : undefined}
            data-out={
              taken() || (picked() && picked() !== pick) ? "" : undefined
            }
          >
            <div>
              <strong>{fork()[pick].name}</strong>
              <small>{fork()[pick].text}</small>
            </div>
            <Show
              when={!picked()}
              fallback={
                <Pips>{picked() === pick ? t`✓ sua escolha` : "—"}</Pips>
              }
            >
              <Btn
                type="button"
                data-size="sm"
                data-tone={
                  props.locked || props.refusal(target(pick))
                    ? undefined
                    : "primary"
                }
                aria-label={t`Escolher ${fork()[pick].name}`}
                disabled={props.locked || props.refusal(target(pick)) !== null}
                onClick={() => props.onSpend(target(pick))}
              >
                {t`Escolher`}
              </Btn>
            </Show>
          </Option>
        )}
      </For>
      <Show when={props.via}>
        {(v) => (
          <Option
            data-picked={v().needs ? undefined : ""}
            data-via={v().needs ? "idle" : ""}
          >
            <div>
              <strong>★ {v().name}</strong>
              <small>{v().fork?.text}</small>
              <small>
                {v().needs
                  ? t`Opção do item ${v().item}. Parada: a skill não está num slot.`
                  : t`Opção do item ${v().item}: vale no lugar da escolhida aqui.`}
              </small>
            </div>
            <Pips>{v().needs ? "—" : t`✓ em uso`}</Pips>
          </Option>
        )}
      </Show>
    </Fork>
  );
}

/** Uma trilha: os 4 nós de número, os 4 notáveis, o especial e a especialização final. */
function Track(props: {
  row: BuildTrackRow;
  old: BuildTrackRow;
  /** A especialização final já está em outra trilha. */
  finalElsewhere: boolean;
  locked: boolean;
  refusal: (t: SpendTargetV2) => TreeErrorV2 | null;
  onSpend: (t: SpendTargetV2) => void;
}) {
  const { t } = useLingui();
  const c = B.cfg.build;
  const id = () => props.row.def.id;
  return (
    <TrackCol aria-label={props.row.def.name}>
      <Row>
        <strong>{props.row.def.name}</strong>
        <Badge>
          {props.row.points === 1 ? t`1 ponto` : t`${props.row.points} pontos`}
        </Badge>
      </Row>
      <small>{props.row.def.text}</small>

      <For each={props.row.def.fundamentals}>
        {(node, i) => {
          const target = (): SpendTargetV2 => ({
            kind: "fundamental",
            track: id(),
            index: i(),
          });
          const value = () => props.row.build.f[i()] ?? 0;
          const was = () => props.old.build.f[i()] ?? 0;
          return (
            <UpRow data-staged={value() > was() ? "" : undefined}>
              <div>
                <strong>{node.name}</strong>
                <small>{node.text}</small>
              </div>
              <Pips aria-label={t`${value()} de ${c.fundamentalRanks}`}>
                {value()}/{c.fundamentalRanks}
                <Show when={value() > was()}>
                  <span style={{ color: GAME_UP }}> (+{value() - was()})</span>
                </Show>
              </Pips>
              <Btn
                type="button"
                data-size="sm"
                data-tone={
                  props.locked || props.refusal(target())
                    ? undefined
                    : "primary"
                }
                aria-label={t`Marcar 1 ponto em ${node.name}`}
                disabled={props.locked || props.refusal(target()) !== null}
                onClick={() => props.onSpend(target())}
              >
                +1
              </Btn>
            </UpRow>
          );
        }}
      </For>

      <For each={props.row.def.notables}>
        {(node, i) => (
          <Node
            node={node}
            kind={t`Notável`}
            cost={c.notableCost}
            target={{ kind: "notavel", track: id(), index: i() }}
            bought={props.row.build.n[i()] === true}
            staged={props.row.build.n[i()] === true && !props.old.build.n[i()]}
            points={props.row.points}
            locked={props.locked}
            refusal={props.refusal}
            onSpend={props.onSpend}
          />
        )}
      </For>
      <Node
        node={props.row.def.special}
        kind={t`Especial`}
        cost={c.specialCost}
        target={{ kind: "especial", track: id() }}
        bought={props.row.build.s}
        staged={props.row.build.s && !props.old.build.s}
        points={props.row.points}
        locked={props.locked}
        refusal={props.refusal}
        onSpend={props.onSpend}
      />
      <Node
        node={props.row.def.final}
        kind={t`Especialização final`}
        cost={c.finalCost}
        target={{ kind: "final", track: id() }}
        bought={props.row.build.final}
        staged={props.row.build.final && !props.old.build.final}
        points={props.row.points}
        locked={props.locked}
        refusal={props.refusal}
        onSpend={props.onSpend}
        final
      />
    </TrackCol>
  );
}

/** Um nó que se compra inteiro (notável, especial ou a final), com o que falta para ele abrir. */
function Node(props: {
  node: NodeDef;
  kind: string;
  cost: number;
  target: Extract<SpendTargetV2, { kind: "notavel" | "especial" | "final" }>;
  bought: boolean;
  staged: boolean;
  /** Os pontos já gastos na trilha. */
  points: number;
  locked: boolean;
  refusal: (t: SpendTargetV2) => TreeErrorV2 | null;
  onSpend: (t: SpendTargetV2) => void;
  final?: boolean;
}) {
  const { t } = useLingui();
  const why = () => (props.bought ? null : props.refusal(props.target));
  const gate = () => nodeGate(props.target);
  const status = () => {
    if (props.bought) return t`✓ comprado`;
    switch (why()) {
      case "porta-fechada":
        return t`🔒 abre com ${gate()} pontos na trilha (tem ${props.points})`;
      case "job-insuficiente":
        return t`🔒 pede job ${B.cfg.build.finalJob}`;
      case "final-escolhida":
        return t`🔒 você já tem uma especialização final`;
      case "sem-pontos":
        return t`faltam pontos (custa ${props.cost})`;
      default:
        return props.cost === 1
          ? t`custa 1 ponto`
          : t`custa ${props.cost} pontos`;
    }
  };
  return (
    <NodeRow
      data-bought={props.bought ? "" : undefined}
      data-staged={props.staged ? "" : undefined}
      data-final={props.final ? "" : undefined}
      data-shut={
        !props.bought && why() !== null && why() !== "sem-pontos"
          ? ""
          : undefined
      }
    >
      <div>
        <span>
          <strong>{props.node.name}</strong>
          <Kind>{props.kind}</Kind>
        </span>
        <small>{props.node.text}</small>
        <Status>{status()}</Status>
      </div>
      <Show when={!props.bought}>
        <Btn
          type="button"
          data-size="sm"
          data-tone={props.locked || why() ? undefined : "primary"}
          aria-label={t`Comprar ${props.node.name}`}
          disabled={props.locked || why() !== null}
          onClick={() => props.onSpend(props.target)}
        >
          {t`Comprar`}
        </Btn>
      </Show>
    </NodeRow>
  );
}

const Trait = styled("div", {
  base: {
    marginTop: "6px",
    padding: "8px 10px",
    borderRadius: "10px",
    border: "1px solid rgba(217,180,90,0.4)",
    background: "rgba(217,180,90,0.08)",
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    fontSize: "0.88em",
    "& > strong": { color: "#e7c873" },
    // A Regra e o Elo vestidos (D146, D147): a cor do Lendário, para separar do que é do kit.
    "& > span[data-rule] > b": { color: "#f0a04b" },
    // O Elo parado (a skill que o dispara está fora dos slots): apagado, com o aviso em vermelho.
    "& > span[data-idle]": { opacity: 0.75 },
    "& > span[data-idle] > em": { color: "#e07a6a", fontStyle: "normal" },
  },
});
const Plans = styled("div", {
  base: {
    display: "grid",
    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
    gap: "8px",
    "@container (max-width: 760px)": {
      gridTemplateColumns: "minmax(0, 1fr)",
    },
  },
});
const PlanCard = styled("div", {
  base: {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    padding: "8px 10px",
    borderRadius: "12px",
    border: "1px solid var(--md-sys-color-outline-variant)",
    background: "var(--md-sys-color-surface-container)",
    "& small": {
      fontSize: "0.78em",
      color: "var(--md-sys-color-on-surface-variant)",
    },
    "& > button": { marginTop: "auto", alignSelf: "flex-start" },
    "&[data-fit]": { borderColor: "var(--md-sys-color-primary)" },
  },
});
const Fork = styled("div", {
  base: {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    padding: "6px 8px",
    borderRadius: "8px",
    background: "rgba(0,0,0,0.2)",
    opacity: 0.7,
    "&[data-open]": { opacity: 1 },
    "&[data-staged]": { outline: "1px solid var(--md-sys-color-primary)" },
  },
});
const ForkHead = styled("div", {
  base: {
    display: "flex",
    gap: "8px",
    alignItems: "baseline",
    justifyContent: "space-between",
    "& > span": { fontSize: "0.8em" },
  },
});
const Option = styled("div", {
  base: {
    display: "grid",
    gridTemplateColumns: "1fr auto",
    gap: "8px",
    alignItems: "center",
    padding: "4px 6px",
    borderRadius: "6px",
    border: "1px solid transparent",
    "& > div": {
      display: "flex",
      flexDirection: "column",
      gap: "1px",
      minWidth: 0,
    },
    "& small": {
      fontSize: "0.75em",
      color: "var(--md-sys-color-on-surface-variant)",
    },
    "&[data-picked]": {
      borderColor: "var(--md-sys-color-primary)",
      background: "var(--md-sys-color-primary-container)",
    },
    "&[data-out]": { opacity: 0.45 },
    "&[data-via='idle']": { opacity: 0.6 },
  },
});
const Tracks = styled("div", {
  base: {
    display: "grid",
    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
    gap: "10px",
    alignItems: "start",
    "@container (max-width: 760px)": {
      gridTemplateColumns: "minmax(0, 1fr)",
    },
  },
});
const TrackCol = styled("div", {
  base: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "8px",
    borderRadius: "12px",
    border: "1px solid var(--md-sys-color-outline-variant)",
    background: "var(--md-sys-color-surface-container)",
    "& > small": {
      fontSize: "0.78em",
      color: "var(--md-sys-color-on-surface-variant)",
    },
  },
});
const NodeRow = styled("div", {
  base: {
    display: "grid",
    gridTemplateColumns: "1fr auto",
    gap: "8px",
    alignItems: "center",
    padding: "6px 8px",
    borderRadius: "8px",
    border: "1px solid rgba(79, 143, 240, 0.35)",
    background: "rgba(79, 143, 240, 0.08)",
    "& > div": {
      display: "flex",
      flexDirection: "column",
      gap: "1px",
      minWidth: 0,
    },
    "& > div > span": {
      display: "flex",
      flexWrap: "wrap",
      gap: "6px",
      alignItems: "baseline",
    },
    "& small": {
      fontSize: "0.75em",
      color: "var(--md-sys-color-on-surface-variant)",
    },
    "&[data-final]": {
      borderColor: "rgba(217,180,90,0.5)",
      background: "rgba(217,180,90,0.08)",
    },
    "&[data-shut]": { opacity: 0.6 },
    "&[data-bought]": {
      borderColor: "var(--md-sys-color-primary)",
      background: "var(--md-sys-color-primary-container)",
    },
    "&[data-staged]": { outline: "1px solid var(--md-sys-color-primary)" },
  },
});
const Kind = styled("span", {
  base: {
    fontSize: "0.68rem",
    textTransform: "uppercase",
    letterSpacing: "0.04em",
    color: "var(--md-sys-color-on-surface-variant)",
  },
});
const Status = styled("span", {
  base: { fontSize: "0.75em", fontWeight: 600 },
});
