import { Show, createMemo, createSignal } from "solid-js";

import { useLingui } from "@lingui/solid/macro";
import type {
  OwnedItem,
  RpgHeroState,
} from "@muchat/space-core/game/ot/balance";

import {
  Count,
  Empty,
  Ledger,
  Long,
  MoveBar,
  Pane,
  PaneHead,
  Panes,
  Search,
  Select,
  Short,
  Stash,
  Stat,
  Status,
  Tip,
  Wrap,
  marksOf,
  searchText,
} from "./BankPanel";
import { type GameLink, Btn, Muted, Row, batches, useCommands } from "./gameUi";

type Sort = "novos" | "raridade" | "nivel";

const RANK: Record<OwnedItem["rarity"], number> = {
  comum: 0,
  incomum: 1,
  raro: 2,
  epico: 3,
  lendario: 4,
};
/** Quantos itens cada coluna mostra por vez (o cofre e a mochila não têm limite). */
const PAGE = 60;

/** A coluna filtrada pela busca e ordenada (os mais novos são os do fim da lista). */
function arrange(all: OwnedItem[], query: string, sort: Sort): OwnedItem[] {
  const q = query.trim().toLocaleLowerCase("pt-BR");
  const age = new Map(all.map((x, i) => [x.uid, i]));
  const shown = q ? all.filter((x) => searchText(x).includes(q)) : [...all];
  return shown.sort((a, b) =>
    sort === "novos"
      ? (age.get(b.uid) ?? 0) - (age.get(a.uid) ?? 0)
      : sort === "raridade"
        ? RANK[b.rarity] - RANK[a.rarity] || b.ilvl - a.ilvl
        : b.ilvl - a.ilvl || RANK[b.rarity] - RANK[a.rarity],
  );
}

/**
 * O Banqueiro (de volta em 28/11/2026, o dono: "agora vai ser necessário um lugar privado pra guardar
 * itens"): o cofre da conta, sem limite e só de itens. Todos os seus heróis veem o mesmo cofre (e a
 * mesma mochila). Duas colunas, como o baú compartilhado: escolher vários (Shift amplia), clique duplo
 * move na hora, e a barra diz o efeito antes. Vale também durante a corrida.
 */
export function VaultPanel(props: {
  link: GameLink;
  npc: string;
  state: RpgHeroState;
}) {
  const { t } = useLingui();
  const cmd = useCommands(() => props.link);
  const h = () => props.state.hero;
  const vault = () => h().vault?.items ?? [];
  const [sort, setSort] = createSignal<Sort>("novos");
  const [vaultQuery, setVaultQuery] = createSignal("");
  const [bagQuery, setBagQuery] = createSignal("");
  const [vaultMax, setVaultMax] = createSignal(PAGE);
  const [bagMax, setBagMax] = createSignal(PAGE);
  const [pickVault, setPickVault] = createSignal<string[]>([]);
  const [pickBag, setPickBag] = createSignal<string[]>([]);
  const [done, setDone] = createSignal<string | null>(null);

  const vaultList = createMemo(() => arrange(vault(), vaultQuery(), sort()));
  const bagList = createMemo(() => arrange(h().bag, bagQuery(), sort()));
  const vaultShown = createMemo(() => vaultList().slice(0, vaultMax()));
  const bagShown = createMemo(() => bagList().slice(0, bagMax()));
  // ▲/▼ só do que aparece (~0,5 ms por item).
  const vaultMarks = createMemo(() => marksOf(h(), vaultShown()));
  const bagMarksNow = createMemo(() => marksOf(h(), bagShown()));
  // O que está escolhido e ainda existe.
  const vaultSel = createMemo(() => {
    const has = new Set(vault().map((x) => x.uid));
    return pickVault().filter((u) => has.has(u));
  });
  const bagSel = createMemo(() => {
    const has = new Set(h().bag.map((x) => x.uid));
    return pickBag().filter((u) => has.has(u));
  });

  const move = async (action: "guardar" | "retirar", uids: string[]) => {
    if (uids.length === 0) return;
    setDone(null);
    const r = await cmd.runAll(
      batches(uids).map((part) => [
        "rpg.vault.many",
        { npc: props.npc, action, uids: part },
      ]),
    );
    if (!r?.ok) return;
    if (action === "guardar") setPickBag([]);
    else setPickVault([]);
    setDone(
      action === "guardar"
        ? uids.length === 1
          ? t`1 item no cofre.`
          : t`${uids.length} itens no cofre.`
        : uids.length === 1
          ? t`1 item na mochila.`
          : t`${uids.length} itens na mochila.`,
    );
  };

  const count = (n: number) => (n === 1 ? t`1 item` : t`${n} itens`);
  const more = (shown: number, total: number, grow: () => void) => (
    <Show when={total > shown}>
      <Btn type="button" data-size="sm" data-tone="quiet" onClick={grow}>
        {t`Mostrar mais (${total - shown})`}
      </Btn>
    </Show>
  );

  return (
    <Wrap>
      <Ledger aria-label={t`Resumo do Banqueiro`}>
        <Stat>
          <small>{t`Itens no cofre`}</small>
          <strong>
            {vault().length} <Muted>· {t`sem limite`}</Muted>
          </strong>
        </Stat>
        <Stat>
          <small>{t`Mochila`}</small>
          <strong>{count(h().bag.length)}</strong>
        </Stat>
      </Ledger>
      <Muted>
        {t`O cofre é da sua conta: todos os seus heróis veem o mesmo. O que fica nele não aparece na mochila, no Mercador nem no Ferreiro.`}
      </Muted>
      <Row>
        <Muted>{t`Ordem`}</Muted>
        <Select
          value={sort()}
          aria-label={t`Ordem dos itens`}
          onChange={(e) => setSort(e.currentTarget.value as Sort)}
        >
          <option value="novos">{t`Mais novos`}</option>
          <option value="raridade">{t`Raridade`}</option>
          <option value="nivel">{t`Nível do item`}</option>
        </Select>
      </Row>
      <Panes>
        <Pane aria-label={t`Cofre`}>
          <PaneHead>
            <h3>
              {t`Cofre`}{" "}
              <Count>
                {vaultQuery().trim()
                  ? t`${vaultList().length} de ${vault().length}`
                  : count(vault().length)}
              </Count>
            </h3>
          </PaneHead>
          <Search
            type="search"
            value={vaultQuery()}
            placeholder={t`Buscar no cofre (nome, lugar, perk…)`}
            aria-label={t`Buscar no cofre`}
            onInput={(e) => {
              setVaultQuery(e.currentTarget.value);
              setVaultMax(PAGE);
            }}
          />
          <Show
            when={vault().length > 0}
            fallback={
              <Empty>
                <strong>{t`O cofre está vazio.`}</strong>
                <Muted>{t`Guarde aqui o que quer tirar da mochila sem vender nem perder.`}</Muted>
              </Empty>
            }
          >
            <Show
              when={vaultShown().length > 0}
              fallback={
                <Empty>
                  <Muted>{t`Nada no cofre com essa busca.`}</Muted>
                </Empty>
              }
            >
              <Stash
                label={t`Itens no cofre`}
                items={vaultShown()}
                selected={vaultSel()}
                onSelect={setPickVault}
                onQuick={(u) => void move("retirar", [u])}
                marks={vaultMarks()}
                hero={h()}
              />
            </Show>
          </Show>
          <Row>
            {more(vaultShown().length, vaultList().length, () =>
              setVaultMax(vaultMax() + PAGE),
            )}
            <Show when={vaultShown().length > 0}>
              <Btn
                type="button"
                data-size="sm"
                data-tone="quiet"
                onClick={() => setPickVault(vaultShown().map((x) => x.uid))}
              >
                {t`Escolher os que aparecem`}
              </Btn>
            </Show>
            <Show when={vaultSel().length > 0}>
              <Btn
                type="button"
                data-size="sm"
                data-tone="quiet"
                onClick={() => setPickVault([])}
              >
                {t`Limpar`}
              </Btn>
            </Show>
          </Row>
        </Pane>

        <Pane aria-label={t`Mochila`}>
          <PaneHead>
            <h3>
              {t`Mochila`}{" "}
              <Count>
                {bagQuery().trim()
                  ? t`${bagList().length} de ${h().bag.length}`
                  : count(h().bag.length)}
              </Count>
            </h3>
          </PaneHead>
          <Search
            type="search"
            value={bagQuery()}
            placeholder={t`Buscar na mochila`}
            aria-label={t`Buscar na mochila`}
            onInput={(e) => {
              setBagQuery(e.currentTarget.value);
              setBagMax(PAGE);
            }}
          />
          <Show
            when={bagShown().length > 0}
            fallback={
              <Empty>
                <Muted>
                  {h().bag.length > 0
                    ? t`Nada na mochila com essa busca.`
                    : t`A mochila está vazia.`}
                </Muted>
              </Empty>
            }
          >
            <Stash
              label={t`Itens da mochila`}
              items={bagShown()}
              selected={bagSel()}
              onSelect={setPickBag}
              onQuick={(u) => void move("guardar", [u])}
              marks={bagMarksNow()}
              hero={h()}
            />
          </Show>
          <Row>
            {more(bagShown().length, bagList().length, () =>
              setBagMax(bagMax() + PAGE),
            )}
            <Btn
              type="button"
              data-size="sm"
              data-tone="quiet"
              disabled={bagShown().length === 0}
              onClick={() =>
                setPickBag(
                  bagShown()
                    .filter((x) => bagMarksNow()[x.uid]?.mark === "blocked")
                    .map((x) => x.uid),
                )
              }
            >
              {t`Escolher o que não dá para vestir`}
            </Btn>
            <Show when={bagSel().length > 0}>
              <Btn
                type="button"
                data-size="sm"
                data-tone="quiet"
                onClick={() => setPickBag([])}
              >
                {t`Limpar`}
              </Btn>
            </Show>
          </Row>
          <Tip>{t`Clique duplo num item move na hora.`}</Tip>
        </Pane>
      </Panes>

      <MoveBar
        aria-label={t`Mover itens`}
        data-idle={
          bagSel().length === 0 &&
          vaultSel().length === 0 &&
          !done() &&
          !cmd.error()
            ? ""
            : undefined
        }
      >
        <Status
          role="status"
          data-kind={cmd.error() ? "error" : done() ? "ok" : undefined}
        >
          <span>
            {cmd.error()
              ? `⚠ ${cmd.error()}`
              : (done() ?? t`Escolha itens no cofre ou na mochila para mover.`)}
          </span>
        </Status>
        <Btn
          type="button"
          data-tone={bagSel().length > 0 ? "primary" : undefined}
          disabled={cmd.busy() || bagSel().length === 0}
          onClick={() => void move("guardar", bagSel())}
        >
          ←{" "}
          <Long>
            {bagSel().length > 0
              ? t`Guardar ${bagSel().length} no cofre`
              : t`Guardar no cofre`}
          </Long>
          <Short>
            {bagSel().length > 0 ? t`Guardar ${bagSel().length}` : t`Guardar`}
          </Short>
        </Btn>
        <Btn
          type="button"
          data-tone={vaultSel().length > 0 ? "primary" : undefined}
          disabled={cmd.busy() || vaultSel().length === 0}
          onClick={() => void move("retirar", vaultSel())}
        >
          <Long>
            {vaultSel().length > 0
              ? t`Retirar ${vaultSel().length} para a mochila`
              : t`Retirar para a mochila`}
          </Long>
          <Short>
            {vaultSel().length > 0
              ? t`Retirar ${vaultSel().length}`
              : t`Retirar`}
          </Short>{" "}
          →
        </Btn>
      </MoveBar>
    </Wrap>
  );
}
