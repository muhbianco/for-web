import { createMemo, createSignal, For, Show } from "solid-js";

import { useLingui } from "@lingui/solid/macro";
import {
  type Affix,
  type ClassId,
  type HeroV5,
  type ItemPerk,
  type Material,
  type OwnedItem,
  type RpgHeroState,
  balance as B,
  buyBackPrice,
  CLASSES,
  dismantle,
  FAMILIES,
  isSupreme,
  isWorn,
  itemPerks,
  itemTooltip,
  KEEP_REFINE_FROM,
  perkClass,
  perkRangeText,
  perkText,
  refinable,
  refineChanceOf,
  refineCostOf,
  refineFails,
  reforgeCost,
  stoneMatters,
  supremeIngredient,
  supremeKey,
  supremeRefine,
} from "@muchat/space-core/game/ot/balance";
import { styled } from "styled-system/jsx";

import { ItemCard, ItemGrid } from "./ItemCard";
import {
  batches,
  type GameLink,
  Btn,
  Confirm,
  Delta,
  Gold,
  Muted,
  Notice,
  Panel,
  Row,
  Tabs,
  useCommands,
} from "./gameUi";
import { bagMarks, findItem, gold, num1, pct } from "./heroModel";

type Tab = "refinar" | "reforjar" | "perk" | "suprema" | "desmontar";

/** O último perk que saiu no Ferreiro (o antes e o depois, na aba do perk). */
type PerkRoll = {
  uid: string;
  slot: number;
  before: ItemPerk | null;
  after: ItemPerk;
};

type Outcome =
  | {
      kind: "subiu" | "falhou" | "caiu" | "protegido";
      from: number;
      to: number;
      /** A chance da próxima tentativa do mesmo nível nesta peça, depois da falha (D158). */
      next: number;
    }
  | { kind: "reforjou"; before: Affix[]; locks: number[] }
  | null;

/**
 * O Ferreiro (§9.6, §10, D3): refinar mostra a chance (com o que as falhas da peça já somaram, D158),
 * o que acontece se falhar (perde o custo, ou cai 1 nível do +16 em diante), o custo com o que você
 * tem, e a Pedra de Proteção só quando ela serve (P48: só é gasta se a falha derrubaria). O resultado
 * aparece na hora, com o antes e o depois. Reforjar (com as travas, D159) e desmontar não voltam
 * atrás: confirmação, e o +14 pede duas. Desmontar é em lote,
 * como a venda no Mercador: marca vários (ou tudo) e vê o minério e a Essência antes (26/11/2026).
 */
export function SmithPanel(props: {
  link: GameLink;
  npc: string;
  state: RpgHeroState;
}) {
  const { t } = useLingui();
  const cmd = useCommands(() => props.link);
  const h = () => props.state.hero;
  // Na corrida (28/11/2026) só a peça vestida espera: mexer nela muda o poder do herói. A da mochila
  // refina, reforja e rola perk na hora.
  const inRun = () => !!props.state.run;
  const [tab, setTab] = createSignal<Tab>("refinar");
  const [sel, setSel] = createSignal<string | null>(null);
  const [protect, setProtect] = createSignal(false);
  const [locks, setLocks] = createSignal<number[]>([]);
  const [outcome, setOutcome] = createSignal<Outcome>(null);
  const [many, setMany] = createSignal<string[]>([]);
  const [broke, setBroke] = createSignal<string | null>(null);
  const [perkRoll, setPerkRoll] = createSignal<PerkRoll | null>(null);
  const breaking = () => tab() === "desmontar";
  const marks = createMemo(() => (breaking() ? bagMarks(h()) : {}));
  const chosen = () => h().bag.filter((x) => many().includes(x.uid));
  const toggleMany = (uid: string) => {
    setBroke(null);
    setMany(
      many().includes(uid) ? many().filter((x) => x !== uid) : [...many(), uid],
    );
  };

  const worn = () =>
    (Object.values(h().equipment).filter(Boolean) as OwnedItem[]).filter((x) =>
      tab() === "refinar"
        ? refinable(x)
        : tab() === "perk"
          ? x.rarity === "lendario"
          : tab() === "reforjar",
    );
  const bag = () =>
    h().bag.filter((x) =>
      tab() === "refinar"
        ? refinable(x)
        : tab() === "perk"
          ? x.rarity === "lendario"
          : tab() !== "reforjar" || x.affixes.length > 0,
    );
  /** Rola o perk `slot` e guarda o antes e o depois para a caixa. */
  const perk = async (it: OwnedItem, slot: number) => {
    const before = itemPerks(it)[slot] ?? null;
    setPerkRoll(null);
    const r = await cmd.run("rpg.smith.perk", {
      npc: props.npc,
      uid: it.uid,
      action: "rolar",
      slot,
    });
    if (!r?.ok) return;
    const now = findItem(h(), it.uid)?.item;
    const after = now ? itemPerks(now)[slot] : undefined;
    if (after) setPerkRoll({ uid: it.uid, slot, before, after });
  };
  const [forged, setForged] = createSignal<string | null>(null);
  const [forgedUid, setForgedUid] = createSignal<string | null>(null);
  /** D68: forja a Suprema; o aviso diz o poder e o 2º perk que saíram. */
  const forge = async (base: string, uids: string[]) => {
    setForged(null);
    setForgedUid(null);
    const r = await cmd.run("rpg.smith.supreme", {
      npc: props.npc,
      base,
      uids,
    });
    if (!r?.ok) return false;
    const now = findItem(h(), base)?.item;
    if (now && isSupreme(now)) {
      const power = pct(now.supreme.power);
      const second = itemPerks(now)[1];
      const perk = second ? (perkText(second) ?? second.skill) : "";
      setForged(
        t`Saiu a Arma Suprema: +${power} de poder no dano da arma. 2º perk: ${perk}`,
      );
      setForgedUid(base);
    }
    return true;
  };
  const item = createMemo(() => {
    const uid = sel();
    return uid ? (findItem(h(), uid)?.item ?? null) : null;
  });
  const wornInRun = () => inRun() && !!item() && isWorn(h(), item()!.uid);
  const pick = (uid: string) => {
    setOutcome(null);
    // A Pedra e as travas são de cada item: trocar de item desmarca (26/11/2026).
    setProtect(false);
    setLocks([]);
    setSel(sel() === uid ? null : uid);
  };
  // O que vai no pedido: a Pedra só quando ela serve (item na faixa que cai) e há pedra na mão. A
  // caixa marcada sozinha não basta: ela some abaixo do +15 e fica travada quando a pedra acaba.
  const useStone = () => {
    const it = item();
    return protect() && h().stones > 0 && !!it && stoneMatters(it);
  };
  const ore = (m: string) => h().ores[m as Material] ?? 0;

  const refine = async () => {
    const it = item();
    if (!it) return;
    const from = it.refine;
    const stones = h().stones;
    const r = await cmd.run("rpg.smith", {
      npc: props.npc,
      action: "refinar",
      uid: it.uid,
      ...(useStone() ? { protect: true } : {}),
    });
    if (!r?.ok) return;
    if (h().stones < 1) setProtect(false);
    const after = findItem(h(), it.uid)?.item;
    const now = after?.refine ?? from;
    setOutcome({
      kind:
        now > from
          ? "subiu"
          : now < from
            ? "caiu"
            : h().stones < stones
              ? "protegido"
              : "falhou",
      from,
      to: now,
      next: B.refineChance(from, after?.fails?.[from + 1] ?? 0),
    });
  };

  return (
    <Wrap>
      <Row>
        <Gold n={gold(h().gold)} />
        <Muted>{t`Pedras de Proteção: ${h().stones}`}</Muted>
        <Muted>{t`Essência: ${h().essence}`}</Muted>
      </Row>
      <Tabs
        label={t`Ferreiro`}
        value={tab()}
        onChange={(v) => {
          setTab(v);
          setOutcome(null);
          setSel(null);
          setProtect(false);
          setLocks([]);
          setMany([]);
          setPerkRoll(null);
          setForged(null);
        }}
        items={[
          { id: "refinar", label: t`Refinar` },
          { id: "reforjar", label: t`Reforjar` },
          { id: "perk", label: t`Perk lendário` },
          { id: "suprema", label: t`Arma Suprema` },
          { id: "desmontar", label: t`Desmontar` },
        ]}
      />
      <Show when={tab() === "suprema"}>
        <SupremeForge
          hero={h()}
          busy={cmd.busy()}
          inRun={inRun()}
          done={forged()}
          error={cmd.error()}
          onForge={forge}
        />
        {/* A recompensa: a carta da arma que acabou de sair, com a moldura de sangue e fogo. */}
        <Show
          when={forgedUid() ? findItem(h(), forgedUid()!)?.item : undefined}
        >
          {(it) => <ItemCard hero={h()} item={it()} compare={false} />}
        </Show>
      </Show>
      <Show when={tab() !== "desmontar" && tab() !== "suprema"}>
        <ItemGrid
          label={t`Vestido`}
          items={worn()}
          selected={sel() ? [sel()!] : []}
          onToggle={pick}
          note={(it) => `+${it.refine}`}
          empty={<Muted>{t`Nada vestido serve aqui.`}</Muted>}
          hero={h()}
        />
      </Show>
      <Show when={tab() !== "suprema"}>
        <ItemGrid
          label={t`Mochila`}
          items={bag()}
          selected={breaking() ? many() : sel() ? [sel()!] : []}
          onToggle={breaking() ? toggleMany : pick}
          mark={breaking() ? (uid) => marks()[uid]?.mark : undefined}
          note={(it) => `+${it.refine}`}
          empty={<Muted>{t`Nada na mochila serve aqui.`}</Muted>}
          hero={h()}
          price={buyBackPrice}
          hint
        />
      </Show>
      <Show when={breaking() && h().bag.length > 0}>
        <Row>
          <Show when={many().length < h().bag.length}>
            <Btn
              type="button"
              data-size="sm"
              data-tone="quiet"
              onClick={() => setMany(h().bag.map((x) => x.uid))}
            >
              {t`Selecionar tudo`}
            </Btn>
          </Show>
          <Btn
            type="button"
            data-size="sm"
            data-tone="quiet"
            onClick={() =>
              setMany(
                h()
                  .bag.filter(
                    (x) =>
                      marks()[x.uid]?.mark === "blocked" &&
                      x.refine < KEEP_REFINE_FROM,
                  )
                  .map((x) => x.uid),
              )
            }
          >
            {t`Marcar o que não dá para vestir`}
          </Btn>
          <Show when={many().length > 0}>
            <Btn
              type="button"
              data-size="sm"
              data-tone="quiet"
              onClick={() => setMany([])}
            >
              {t`Limpar`}
            </Btn>
          </Show>
        </Row>
        <Muted>{t`O que está vestido não desmonta: tire antes na ficha.`}</Muted>
      </Show>
      <Show when={tab() === "refinar"}>
        <Muted>{t`Refina arma, armadura e escudo. Colar, anel, focus, aljava e punhal não refinam.`}</Muted>
      </Show>

      <Show when={wornInRun() && !breaking()}>
        <Muted role="note">
          {t`Esta peça está vestida: refinar, reforjar e rolar perk nela ficam para quando a corrida acabar. As da mochila valem agora.`}
        </Muted>
      </Show>
      <Show when={wornInRun() && !breaking() ? undefined : item()}>
        {(it) => (
          <Show
            when={tab() === "refinar"}
            fallback={
              <Show
                when={tab() === "reforjar"}
                fallback={
                  <Show when={tab() === "perk"}>
                    <PerkBox
                      item={it()}
                      cls={h().cls}
                      essence={h().essence}
                      busy={cmd.busy()}
                      last={perkRoll()?.uid === it().uid ? perkRoll() : null}
                      onRoll={(slot) => perk(it(), slot)}
                    />
                  </Show>
                }
              >
                <ReforgeBox
                  item={it()}
                  gold={h().gold}
                  ore={ore(reforgeCost(it()).ore.material)}
                  locks={locks()}
                  setLocks={setLocks}
                  busy={cmd.busy()}
                  onConfirm={async () => {
                    const before = it().affixes;
                    const held = [...locks()].sort((a, b) => a - b);
                    const r = await cmd.run("rpg.smith", {
                      npc: props.npc,
                      action: "reforjar",
                      uid: it().uid,
                      ...(held.length > 0 ? { locks: held } : {}),
                    });
                    if (r?.ok)
                      setOutcome({ kind: "reforjou", before, locks: held });
                  }}
                />
              </Show>
            }
          >
            <RefineBox
              item={it()}
              gold={h().gold}
              stones={h().stones}
              ore={ore(refineCostOf(it())?.ore.material ?? "")}
              protect={useStone()}
              setProtect={setProtect}
              busy={cmd.busy()}
              onRefine={refine}
            />
          </Show>
        )}
      </Show>
      <Show when={breaking() && chosen().length > 0}>
        <DismantleBox
          items={chosen()}
          ups={chosen().filter((x) => marks()[x.uid]?.mark === "up").length}
          busy={cmd.busy()}
          onConfirm={async () => {
            const list = chosen();
            const sum = dismantleTotals(list);
            setBroke(null);
            // Mais de 40 de uma vez (a mochila não tem limite): em pedaços de 40.
            const r = await cmd.runAll(
              batches(list.map((x) => x.uid)).map((uids) => [
                "rpg.smith.dismantle.many",
                { npc: props.npc, uids },
              ]),
            );
            if (!r?.ok) return;
            setMany([]);
            const n = list.length;
            const ores = sum.ores
              .map(([m, c]) => t`${c} minério de ${m}`)
              .join(", ");
            const essence = sum.essence;
            setBroke(
              essence > 0
                ? t`Desmontou ${n} itens: ${ores} e ${essence} Essência.`
                : t`Desmontou ${n} itens: ${ores}.`,
            );
          }}
        />
      </Show>

      {/*
       * O resultado e o erro vêm DEPOIS do botão (28/11/2026, o dono: "o botão desce um pouco; isso é
       * extremamente dolorido"): o que aparece embaixo não mexe no botão, e quem clica em série com o
       * cursor parado continua acertando. keyed: cada tentativa é um resultado novo.
       */}
      <Show when={outcome()} keyed>
        {(o) => <Result outcome={o} item={item()} />}
      </Show>
      <Show when={tab() !== "suprema"}>
        <Notice error={cmd.error()} ok={breaking() ? broke() : null} />
      </Show>
      <Show when={item()}>
        {(it) => <ItemCard hero={h()} item={it()} compare={false} />}
      </Show>
    </Wrap>
  );
}

function RefineBox(props: {
  item: OwnedItem;
  gold: number;
  stones: number;
  ore: number;
  protect: boolean;
  setProtect: (v: boolean) => void;
  busy: boolean;
  onRefine: () => void;
}) {
  const { t } = useLingui();
  const cost = () => refineCostOf(props.item);
  const r = () => props.item.refine;
  const chance = () => refineChanceOf(props.item);
  /** As falhas que a peça já tem neste nível, e quanto elas somaram à chance (D158). */
  const fails = () => refineFails(props.item);
  const added = () => chance() - B.refineChance(r());
  const perFail = () => pct(B.cfg.refine.failBonus);
  /** Até este refino a tentativa é certa. */
  const sure = B.cfg.refine.chance.filter((x) => x >= 1).length;
  const drops = () => B.refineFailure(r()) === "cai";
  const weapon = () => props.item.slot === "arma";
  const mult = (x: number) => B.refineMult(x, weapon());
  const goldOk = () => (cost()?.gold ?? 0) <= props.gold;
  const oreOk = () => (cost()?.ore.count ?? 0) <= props.ore;
  /** O primeiro refino em que falhar derruba o item (+15 → +16): daí a Pedra serve. */
  const stoneFrom = () => B.cfg.refine.dropFromTarget - 1;
  // As três frases do "se falhar" ficam no mesmo lugar e a caixa tem a altura da maior: a troca de
  // frase (+8, +15) não muda a altura em nenhuma largura de tela.
  const consequence = () =>
    r() < sure ? 0 : chance() >= 1 ? 3 : drops() ? 1 : 2;
  return (
    <Show
      when={cost()}
      fallback={<Muted>{t`Este item já está no +${B.cfg.refine.max}.`}</Muted>}
    >
      {(c) => (
        <Panel>
          <Row>
            <Big>
              +{r()} → +{r() + 1}
            </Big>
            <Chance
              data-risk={
                chance() < 0.5 ? "alto" : chance() < 1 ? "medio" : undefined
              }
            >
              {t`Chance ${pct(chance())}`}
            </Chance>
          </Row>
          <Muted>
            {t`Bônus do refino`}:{" "}
            <Delta
              a={mult(r()) - 1}
              b={mult(r() + 1) - 1}
              fmt={(x) => `+${num1(x * 100)}%`}
            />
          </Muted>
          <Consequence data-bad={drops() ? "" : undefined}>
            <For
              each={[
                t`Até o +${sure} é certo.`,
                t`Se falhar: perde o ouro e o minério e o item cai para +${r() - 1}. Nunca quebra.`,
                t`Se falhar: perde o ouro e o minério; o item continua +${r()}. Nunca quebra.`,
                t`As falhas neste nível já deixaram esta tentativa certa.`,
              ]}
            >
              {(text, i) => (
                <span
                  data-off={i() === consequence() ? undefined : ""}
                  aria-hidden={i() === consequence() ? undefined : "true"}
                >
                  {text}
                </span>
              )}
            </For>
          </Consequence>
          {/* Também no mesmo lugar: a primeira falha troca a frase sem empurrar o botão. */}
          <Stack>
            <Muted
              data-off={fails() > 0 ? "" : undefined}
              aria-hidden={fails() > 0 ? "true" : undefined}
            >
              {t`Cada falha soma ${perFail()} à chance do nível em que ela aconteceu, para sempre nesta peça.`}
            </Muted>
            <Muted
              data-off={fails() > 0 ? undefined : ""}
              aria-hidden={fails() > 0 ? undefined : "true"}
            >
              {fails() === 1
                ? t`Esta peça já falhou 1 vez no +${r() + 1}: a chance está ${pct(added())} maior.`
                : t`Esta peça já falhou ${fails()} vezes no +${r() + 1}: a chance está ${pct(added())} maior.`}
            </Muted>
          </Stack>
          <Costs>
            <span data-ok={goldOk() ? "" : undefined}>
              {goldOk() ? "✓" : "✗"} <Gold n={gold(c().gold)} />
              <Show when={!goldOk()}> {t`(você tem ${gold(props.gold)})`}</Show>
            </span>
            <span data-ok={oreOk() ? "" : undefined}>
              {oreOk() ? "✓" : "✗"}{" "}
              {t`${c().ore.count} minério de ${c().ore.material}`}
              <Muted> {t`(você tem ${props.ore})`}</Muted>
            </span>
          </Costs>
          {/*
           * A Pedra fica sempre no lugar (antes ela só aparecia onde servia e empurrava o botão):
           * abaixo disso, a caixa fica apagada e diz a partir de quando serve.
           */}
          <Toggle data-off={drops() ? undefined : ""}>
            <input
              type="checkbox"
              checked={drops() && props.protect}
              disabled={!drops() || props.stones < 1}
              onChange={(e) => props.setProtect(e.currentTarget.checked)}
            />
            <span>
              <span>{t`Usar Pedra de Proteção (você tem ${props.stones})`}</span>
              <Stack>
                <Muted
                  data-off={drops() ? undefined : ""}
                  aria-hidden={drops() ? undefined : "true"}
                >
                  {t`Se falhar, o item não cai. Só é gasta nesse caso.`}
                </Muted>
                <Muted
                  data-off={drops() ? "" : undefined}
                  aria-hidden={drops() ? "true" : undefined}
                >
                  {t`Só serve a partir do +${stoneFrom()}: antes disso, falhar não derruba o item.`}
                </Muted>
              </Stack>
            </span>
          </Toggle>
          <Show
            when={drops() && !props.protect}
            fallback={
              <Btn
                type="button"
                data-tone="primary"
                disabled={props.busy || !goldOk() || !oreOk()}
                onClick={props.onRefine}
              >
                {t`Refinar (${pct(chance())})`}
              </Btn>
            }
          >
            <Confirm
              tone="primary"
              disabled={props.busy || !goldOk() || !oreOk()}
              label={t`Refinar (${pct(chance())})`}
              confirm={t`Sem Pedra: pode cair para +${r() - 1}. Toque de novo`}
              onConfirm={props.onRefine}
            />
          </Show>
        </Panel>
      )}
    </Show>
  );
}

/**
 * Reforjar com travas (D159): os afixos da peça, cada um com a sua trava. O travado fica; os soltos são
 * sorteados de novo, e cada trava multiplica o ouro. A trava fica marcada depois da tentativa: quem
 * procura um afixo clica em série sem marcar tudo de novo.
 */
function ReforgeBox(props: {
  item: OwnedItem;
  gold: number;
  ore: number;
  locks: number[];
  setLocks: (v: number[]) => void;
  busy: boolean;
  onConfirm: () => void;
}) {
  const { t } = useLingui();
  const n = () => props.item.affixes.length;
  const c = () => reforgeCost(props.item, props.locks.length);
  const ok = () => c().gold <= props.gold && c().ore.count <= props.ore;
  const locked = (i: number) => props.locks.includes(i);
  /** O último solto não trava: sem nenhum solto não há o que sortear. */
  const last = (i: number) => !locked(i) && props.locks.length >= n() - 1;
  const toggle = (i: number) =>
    props.setLocks(
      locked(i) ? props.locks.filter((x) => x !== i) : [...props.locks, i],
    );
  const times = () => B.cfg.reforge.lockGrowth;
  return (
    <Panel>
      <strong>{t`Reforjar`}</strong>
      <Muted>
        {t`Sorteia de novo os afixos soltos. Trave os que quer manter: cada trava multiplica o ouro por ${times()}. A raridade, o refino e o efeito lendário ficam.`}
      </Muted>
      <Show
        when={n() > 0}
        fallback={<Muted role="note">{t`Esta peça não tem afixos.`}</Muted>}
      >
        <div role="group" aria-label={t`Afixos da peça`}>
          <For each={itemTooltip(props.item).affixes}>
            {(a, i) => (
              <AffixLock
                type="button"
                aria-pressed={locked(i()) ? "true" : "false"}
                disabled={props.busy || last(i())}
                title={
                  last(i())
                    ? t`Pelo menos um afixo fica solto para o sorteio.`
                    : undefined
                }
                onClick={() => toggle(i())}
              >
                <span aria-hidden="true">{locked(i()) ? "🔒" : "🔓"}</span>
                <span>{a.text}</span>
                <small>{locked(i()) ? t`Travado` : t`Solto`}</small>
              </AffixLock>
            )}
          </For>
        </div>
        <Costs>
          <span data-ok={c().gold <= props.gold ? "" : undefined}>
            {c().gold <= props.gold ? "✓" : "✗"} <Gold n={gold(c().gold)} />
            <Show when={c().gold > props.gold}>
              {" "}
              {t`(você tem ${gold(props.gold)})`}
            </Show>
          </span>
          <span data-ok={c().ore.count <= props.ore ? "" : undefined}>
            {c().ore.count <= props.ore ? "✓" : "✗"}{" "}
            {t`${c().ore.count} minério de ${c().ore.material}`}
            <Muted> {t`(você tem ${props.ore})`}</Muted>
          </span>
        </Costs>
        <Confirm
          tone="primary"
          steps={props.item.refine >= KEEP_REFINE_FROM ? 2 : 1}
          disabled={props.busy || !ok()}
          label={t`Reforjar`}
          confirm={t`Trocar os afixos soltos? Toque de novo`}
          confirm2={t`É +${props.item.refine}: toque mais uma vez`}
          onConfirm={props.onConfirm}
        />
      </Show>
    </Panel>
  );
}

/**
 * O perk do lendário (27/11/2026): o que o item tem, a faixa de cada um e as ações. Rolar troca o
 * perk por um numa skill da sua classe, com o tamanho na faixa dela (1 Essência). O 2º perk só na
 * Arma Suprema (D68), que rola os dois. A Essência sai de desmontar lendário. Nada disso mexe nos
 * afixos.
 */
function PerkBox(props: {
  item: OwnedItem;
  cls: ClassId;
  essence: number;
  busy: boolean;
  last: PerkRoll | null;
  onRoll: (slot: number) => void;
}) {
  const { t } = useLingui();
  const cfg = B.cfg.legendaryPerks;
  const need = B.cfg.supreme.inputs;
  const perks = () => itemPerks(props.item);
  const slots = () => Math.max(1, perks().length);
  const className = () => CLASSES[props.cls].titles[1];
  const off = (p: ItemPerk) => {
    const c = perkClass(p);
    return c !== null && c !== props.cls ? CLASSES[c].titles[1] : null;
  };
  const rollOk = () => props.essence >= cfg.rerollEssence;
  return (
    <Panel>
      <strong>{t`Perk lendário`}</strong>
      <Muted>
        {t`Rolar troca o perk por um de ${className()} (a sua classe): o de uma das skills, com o tamanho sorteado na faixa dela, ou o Aspecto, o Elo ou a Terceira via da classe, que não têm tamanho. Os afixos não mudam: isso é o Reforjar.`}
      </Muted>
      <Show when={isSupreme(props.item)}>
        <Muted>
          {t`Na Arma Suprema, o perk que você rola sai sempre de um tipo diferente do outro: skill, Aspecto, Elo ou Terceira via.`}
        </Muted>
      </Show>
      <For each={Array.from({ length: slots() }, (_, i) => i)}>
        {(i) => {
          const p = () => perks()[i];
          return (
            <PerkLine>
              <span>
                <strong>{t`Perk ${i + 1}`}</strong>{" "}
                <Show when={p()} fallback={<Muted>{t`(vazio)`}</Muted>}>
                  {(x) => (
                    <>
                      <PerkText data-off={off(x()) ? "" : undefined}>
                        ★ {perkText(x()) ?? x().skill}
                      </PerkText>
                      <Show when={perkRangeText(x().skill)}>
                        {(r) => <Muted> {t`(faixa ${r()})`}</Muted>}
                      </Show>
                      <Show when={off(x())}>
                        {(c) => (
                          <Muted>
                            {" "}
                            {t`— perk de ${c()}: não vale para você.`}
                          </Muted>
                        )}
                      </Show>
                    </>
                  )}
                </Show>
              </span>
              <Confirm
                tone="primary"
                disabled={props.busy || !rollOk()}
                label={t`Rolar o perk ${i + 1} (${cfg.rerollEssence} Essência)`}
                confirm={t`Trocar este perk? Toque de novo`}
                onConfirm={() => props.onRoll(i)}
              />
            </PerkLine>
          );
        }}
      </For>
      <Show when={!isSupreme(props.item)}>
        <Muted>
          {t`O 2º perk só existe na Arma Suprema: junte ${need} armas Lendárias iguais na aba Arma Suprema.`}
        </Muted>
      </Show>
      <Costs>
        <span data-ok={rollOk() ? "" : undefined}>
          {rollOk() ? "✓" : "✗"} {t`Essência: você tem ${props.essence}`}
        </span>
      </Costs>
      <Muted>{t`Desmontar um lendário dá ${cfg.dismantleEssence} Essências.`}</Muted>
      <Show when={props.last}>
        {(l) => (
          <Notice
            ok={
              l().before
                ? t`Perk ${l().slot + 1}: saiu ${perkText(l().after) ?? ""} (era: ${perkText(l().before!) ?? ""})`
                : t`Novo perk: ${perkText(l().after) ?? ""}`
            }
          />
        )}
      </Show>
    </Panel>
  );
}

/**
 * D68 A forja da Arma Suprema: as armas Lendárias (vestida e mochila) agrupadas por família e iL, com
 * o quanto falta para a receita (`supreme.inputs`; 3 desde a D111, eram 5). No grupo escolhido, a base
 * (fica, com afixos, nome e o 1º perk) e as que somem ficam em grades separadas, para não haver dúvida
 * de qual é qual. O refino da Suprema é o maior das armas da forja menos 30% (+20 → +14): a prévia
 * mostra o número antes de forjar. A escolha começa pronta (base: a vestida, senão a de mais refino; a
 * de mais refino do grupo sempre entra; o resto, as de menos refino) e o aviso aponta lendário com
 * nome entre as que somem. Forjar pede o segundo toque.
 */
function SupremeForge(props: {
  hero: HeroV5;
  busy: boolean;
  inRun: boolean;
  done: string | null;
  error: string | null;
  onForge: (base: string, uids: string[]) => Promise<boolean>;
}) {
  const { t } = useLingui();
  const need = B.cfg.supreme.inputs;
  const p = B.cfg.supreme.power;
  const groups = createMemo(() => {
    const worn = props.hero.equipment.arma;
    const list = [...(worn ? [worn] : []), ...props.hero.bag].filter(
      (x) => supremeIngredient(x) && x.slot === "arma",
    ) as (OwnedItem & { slot: "arma" })[];
    const by = new Map<string, (OwnedItem & { slot: "arma" })[]>();
    for (const x of list) {
      const k = supremeKey(x);
      by.set(k, [...(by.get(k) ?? []), x]);
    }
    return [...by.entries()]
      .map(([key, items]) => ({ key, items, first: items[0]! }))
      .sort(
        (a, b) =>
          b.items.length - a.items.length || b.first.ilvl - a.first.ilvl,
      );
  });
  const [key, setKey] = createSignal<string | null>(null);
  const [base, setBase] = createSignal<string | null>(null);
  const [eat, setEat] = createSignal<string[]>([]);
  const group = () => groups().find((g) => g.key === key()) ?? null;
  const wornUid = () => props.hero.equipment.arma?.uid;
  const inBag = (uid: string) => props.hero.bag.some((x) => x.uid === uid);
  /**
   * A escolha pronta do grupo: a base vestida (ou a de mais refino). Das que somem, a de mais refino do
   * grupo entra sempre (o refino da Suprema sai dela); o resto, as de menos refino.
   */
  const choose = (k: string) => {
    setKey(k);
    const g = groups().find((x) => x.key === k);
    if (!g) return;
    const worn = g.items.find((x) => x.uid === wornUid());
    const b = worn ?? [...g.items].sort((a, c) => c.refine - a.refine)[0]!;
    setBase(b.uid);
    const rest = g.items.filter((x) => x.uid !== b.uid && inBag(x.uid));
    const top = [...rest].sort((a, c) => c.refine - a.refine)[0];
    const keep = top && top.refine > b.refine ? [top] : [];
    const low = rest
      .filter((x) => !keep.includes(x))
      .sort((a, c) => a.refine - c.refine)
      .slice(0, need - 1 - keep.length);
    setEat([...keep, ...low].map((x) => x.uid));
  };
  const pickBase = (uid: string) => {
    setBase(uid);
    setEat(eat().filter((x) => x !== uid));
  };
  const toggleEat = (uid: string) => {
    if (eat().includes(uid)) setEat(eat().filter((x) => x !== uid));
    else if (eat().length < need - 1) setEat([...eat(), uid]);
  };
  const eaten = () =>
    (group()?.items ?? []).filter((x) => eat().includes(x.uid));
  const ready = () =>
    !!group()?.items.some((x) => x.uid === base()) && eat().length === need - 1;
  /** Na corrida, a base vestida espera (a arma muda o poder); a da mochila forja (28/11/2026). */
  const baseWorn = () => props.inRun && !!base() && base() === wornUid();
  const loss = () => {
    const out = new Set<string>();
    for (const x of eaten())
      if (x.legendary) out.add(t`uma das que somem é um lendário com nome`);
    return [...out];
  };
  /** O refino que a Suprema vai ter (o maior das escolhidas menos 30%) e o maior delas. */
  const refineOut = () => {
    const b = group()?.items.find((x) => x.uid === base());
    const picked = [...(b ? [b] : []), ...eaten()];
    return {
      top: Math.max(0, ...picked.map((x) => x.refine)),
      out: supremeRefine(picked),
    };
  };
  const range = () => `${pct(p.min)} a +${pct(p.max)}`;
  return (
    <Panel>
      <strong>{t`Arma Suprema`}</strong>
      <Muted>
        {t`Junte ${need} armas Lendárias da mesma família e do mesmo nível de item. A base fica (afixos, nome e o 1º perk) e ganha de +${range()} de poder no dano da arma, mais um 2º perk sorteado, de um tipo diferente do 1º, que depois rola como o 1º. O refino é o maior das ${need} menos 30% (+20 vira +14). As outras ${need - 1} somem.`}
      </Muted>
      <Show
        when={groups().length > 0}
        fallback={
          <Muted>
            {t`Nenhuma arma Lendária ainda. Elas caem do chefe da Masmorra e do chefe de Região.`}
          </Muted>
        }
      >
        <GroupList role="listbox" aria-label={t`Grupos de armas Lendárias`}>
          <For each={groups()}>
            {(g) => {
              const fam = () => FAMILIES[g.first.family].name;
              const n = () => g.items.length;
              return (
                <GroupBtn
                  type="button"
                  role="option"
                  aria-selected={key() === g.key}
                  data-on={key() === g.key ? "" : undefined}
                  data-ready={n() >= need ? "" : undefined}
                  onClick={() => choose(g.key)}
                >
                  <span>{t`${fam()} · nível ${g.first.ilvl}`}</span>
                  <Meter aria-hidden="true">
                    <span
                      style={{ width: `${Math.min(1, n() / need) * 100}%` }}
                    />
                  </Meter>
                  <small>
                    {n() > need
                      ? t`${n()} iguais (pede ${need}): pronto`
                      : n() === need
                        ? t`${n()} de ${need}: pronto`
                        : t`${n()} de ${need}`}
                  </small>
                </GroupBtn>
              );
            }}
          </For>
        </GroupList>
      </Show>
      <Show when={group()}>
        {(g) => (
          <>
            <strong>{t`Base (fica e vira a Suprema)`}</strong>
            <ItemGrid
              label={t`Base (fica e vira a Suprema)`}
              items={g().items}
              selected={base() ? [base()!] : []}
              onToggle={pickBase}
              note={(it) => `+${it.refine}`}
              hero={props.hero}
            />
            <strong>{t`Somem na forja (${eat().length} de ${need - 1})`}</strong>
            <ItemGrid
              label={t`Somem na forja (${eat().length} de ${need - 1})`}
              items={g().items.filter((x) => x.uid !== base() && inBag(x.uid))}
              selected={eat()}
              onToggle={toggleEat}
              note={(it) => `+${it.refine}`}
              hero={props.hero}
              empty={<Muted>{t`Faltam armas iguais na mochila.`}</Muted>}
            />
            <Show when={g().items.length < need}>
              <Muted>
                {t`Faltam ${need - g().items.length} para ${need}. A arma vestida só entra como base.`}
              </Muted>
            </Show>
            <Show when={ready()}>
              <RefinePreview>
                {refineOut().top > 0
                  ? t`Refino da Suprema: +${refineOut().out} (o maior das ${need} é +${refineOut().top}, menos 30%)`
                  : t`Refino da Suprema: +0 (nenhuma das ${need} tem refino)`}
              </RefinePreview>
            </Show>
            <Show when={loss().length > 0}>
              <Muted role="note">{t`Atenção: ${loss().join("; ")}.`}</Muted>
            </Show>
            <Show when={baseWorn()}>
              <Muted role="note">
                {t`A base é a arma vestida: forjar fica para quando a corrida acabar (ou escolha uma base da mochila).`}
              </Muted>
            </Show>
            <Confirm
              tone="danger"
              disabled={props.busy || baseWorn() || !ready()}
              label={t`Forjar a Arma Suprema`}
              confirm={t`As ${need - 1} armas somem para sempre. Toque de novo`}
              onConfirm={async () => {
                const b = base();
                if (!b) return;
                if (await props.onForge(b, eat())) {
                  setKey(null);
                  setEat([]);
                }
              }}
            />
          </>
        )}
      </Show>
      <Notice error={props.error} ok={props.done} />
    </Panel>
  );
}

const RefinePreview = styled("span", {
  base: { fontWeight: 700, color: "#ff9a5a" },
});
const GroupList = styled("div", {
  base: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))",
    gap: "8px",
  },
});
const GroupBtn = styled("button", {
  base: {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    textAlign: "left",
    padding: "8px 10px",
    borderRadius: "10px",
    cursor: "pointer",
    color: "inherit",
    background: "var(--md-sys-color-surface-container-high)",
    border: "1px solid var(--md-sys-color-outline-variant)",
    "& > small": { opacity: 0.75 },
    "&[data-ready]": { borderColor: "#e0261a" },
    "&[data-on]": {
      borderColor: "#ff4a2a",
      boxShadow: "0 0 0 2px rgba(224, 38, 26, 0.45)",
    },
    "&:focus-visible": { outline: "2px solid #ff7a3d", outlineOffset: "2px" },
  },
});
const Meter = styled("span", {
  base: {
    display: "block",
    height: "4px",
    borderRadius: "2px",
    background: "rgba(255, 255, 255, 0.12)",
    overflow: "hidden",
    "& > span": {
      display: "block",
      height: "100%",
      background: "linear-gradient(90deg, #7a0606, #e0261a, #ff8a2a)",
    },
  },
});

const PerkLine = styled("div", {
  base: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "8px",
  },
});
const PerkText = styled("span", {
  base: { color: "#ffa64d", "&[data-off]": { opacity: 0.6 } },
});

/** O que a lista vira: minério por material (na ordem em que aparece) e a Essência somada. */
function dismantleTotals(items: OwnedItem[]) {
  const ores = new Map<string, number>();
  let essence = 0;
  for (const it of items) {
    const d = dismantle(it);
    ores.set(d.ore.material, (ores.get(d.ore.material) ?? 0) + d.ore.count);
    essence += d.essence;
  }
  return { ores: [...ores], essence };
}

function DismantleBox(props: {
  items: OwnedItem[];
  ups: number;
  busy: boolean;
  onConfirm: () => void;
}) {
  const { t } = useLingui();
  const sum = () => dismantleTotals(props.items);
  const risky = () => props.items.filter((x) => x.refine >= KEEP_REFINE_FROM).length;
  const n = () => props.items.length;
  const ores = () =>
    sum()
      .ores.map(([m, c]) => t`${c} minério de ${m}`)
      .join(", ");
  return (
    <Panel>
      <strong>{t`Desmontar ${n()} itens`}</strong>
      <Muted>
        {t`Vira ${ores()}`}
        <Show when={sum().essence > 0}> {t`e ${sum().essence} Essência`}</Show>.
      </Muted>
      <Show when={props.ups > 0}>
        <Muted role="note">
          ⚠ {t`${props.ups} deles é melhor que o que você veste.`}
        </Muted>
      </Show>
      <Show when={risky() > 0}>
        <Muted role="note">⚠ {t`${risky()} item é +${KEEP_REFINE_FROM} ou mais.`}</Muted>
      </Show>
      <Confirm
        tone="danger"
        steps={risky() > 0 ? 2 : 1}
        disabled={props.busy}
        label={t`Desmontar ${n()} itens`}
        confirm={t`Os itens somem para sempre. Toque de novo`}
        confirm2={t`Tem item +${KEEP_REFINE_FROM}: toque mais uma vez`}
        onConfirm={props.onConfirm}
      />
    </Panel>
  );
}

function Result(props: {
  outcome: NonNullable<Outcome>;
  item: OwnedItem | null;
}) {
  const { t } = useLingui();
  const o = props.outcome;
  if (o.kind === "reforjou") {
    // Só o que foi sorteado: o travado não mudou.
    const loose = <T,>(list: readonly T[]) =>
      list.filter((_, i) => !o.locks.includes(i));
    const now = () =>
      props.item ? loose(itemTooltip(props.item).affixes) : [];
    const was = () =>
      loose(
        itemTooltip({ ...(props.item as OwnedItem), affixes: o.before })
          .affixes,
      );
    return (
      <Flash data-kind="ok" role="status">
        <strong>{t`Afixos novos`}</strong>
        <Pair>
          <div>
            <Muted>{t`Antes`}</Muted>
            <For each={was()}>{(a) => <span>{a.text}</span>}</For>
          </div>
          <div>
            <Muted>{t`Agora`}</Muted>
            <For each={now()}>{(a) => <span>{a.text}</span>}</For>
          </div>
        </Pair>
      </Flash>
    );
  }
  const text =
    o.kind === "subiu"
      ? t`Subiu para +${o.to}!`
      : o.kind === "caiu"
        ? t`Falhou e caiu para +${o.to}.`
        : o.kind === "protegido"
          ? t`Falhou, mas a Pedra de Proteção segurou o +${o.to}.`
          : t`Falhou: o item continua +${o.to}.`;
  return (
    <Flash data-kind={o.kind === "subiu" ? "ok" : "bad"} role="status">
      <strong>{text}</strong>
      <Show when={o.kind !== "subiu"}>
        <Muted>
          {t`A chance do +${o.from + 1} nesta peça agora é ${pct(o.next)}.`}
        </Muted>
      </Show>
    </Flash>
  );
}

const Wrap = styled("div", {
  base: { display: "flex", flexDirection: "column", gap: "12px" },
});
const Big = styled("strong", {
  base: { fontSize: "1.5rem", fontVariantNumeric: "tabular-nums" },
});
const Chance = styled("span", {
  base: {
    fontWeight: 800,
    padding: "2px 10px",
    borderRadius: "999px",
    background: "rgba(126, 224, 138, 0.15)",
    color: "#7ee08a",
    "&[data-risk=medio]": {
      background: "rgba(224, 164, 90, 0.18)",
      color: "#ffd49a",
    },
    "&[data-risk=alto]": {
      background: "rgba(255, 138, 122, 0.16)",
      color: "#ff8a7a",
    },
  },
});
/**
 * Várias frases no mesmo lugar da grade: aparece só a da vez (as outras ficam invisíveis, sem sair do
 * fluxo), e a altura é sempre a da maior. É o que segura o botão do refino parado.
 */
const Stack = styled("span", {
  base: {
    display: "grid",
    "& > *": { gridArea: "1 / 1" },
    "& > [data-off]": { visibility: "hidden" },
  },
});
const Consequence = styled("div", {
  base: {
    display: "grid",
    fontSize: "0.9em",
    "& > span": { gridArea: "1 / 1" },
    "& > span[data-off]": { visibility: "hidden" },
    "&[data-bad]": { color: "#ffcfc6" },
  },
});
const Costs = styled("div", {
  base: {
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    "& > span": { color: "#ff8a7a" },
    "& > span[data-ok]": { color: "inherit" },
  },
});
const Toggle = styled("label", {
  base: {
    display: "flex",
    gap: "8px",
    alignItems: "flex-start",
    minHeight: "44px",
    cursor: "pointer",
    "& > input": {
      width: "20px",
      height: "20px",
      marginTop: "2px",
      flexShrink: 0,
      accentColor: "#d9b45a",
    },
    "& > span": { display: "flex", flexDirection: "column", gap: "2px" },
    "&[data-off]": { cursor: "default", opacity: 0.55 },
  },
});
const Flash = styled("div", {
  base: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "12px",
    borderRadius: "12px",
    fontSize: "1.05em",
    "&[data-kind=ok]": {
      background: "rgba(126, 224, 138, 0.12)",
      border: "1px solid #7ee08a",
      "@media (prefers-reduced-motion: no-preference)": {
        animation: "gamePop 380ms ease-out",
      },
    },
    "&[data-kind=bad]": {
      background: "rgba(255, 138, 122, 0.12)",
      border: "1px solid #ff8a7a",
      "@media (prefers-reduced-motion: no-preference)": {
        animation: "gameShake 320ms ease-in-out",
      },
    },
  },
});
const AffixLock = styled("button", {
  base: {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    width: "100%",
    minHeight: "44px",
    padding: "4px 8px",
    fontSize: "0.92em",
    textAlign: "left",
    color: "inherit",
    background: "transparent",
    borderTop: "1px solid rgba(255, 255, 255, 0.08)",
    cursor: "pointer",
    "& > span:nth-child(2)": { flex: 1, minWidth: 0 },
    "& > small": { opacity: 0.7 },
    "&[aria-pressed=true]": {
      background: "rgba(217, 180, 90, 0.14)",
      color: "#f2d58a",
    },
    "&:disabled": { cursor: "default" },
    "&:focus-visible": { outline: "2px solid #d9b45a", outlineOffset: "-2px" },
  },
});
const Pair = styled("div", {
  base: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: "12px",
    fontSize: "0.88em",
    "& > div": { display: "flex", flexDirection: "column", gap: "2px" },
  },
});
