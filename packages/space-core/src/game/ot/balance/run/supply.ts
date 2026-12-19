import type { FighterInput } from "../combat/types.ts";
import type { DungeonDef } from "../dungeons/catalog.ts";
import { type Balance, balance as gameBalance } from "../formulas.ts";
import { type Monsters, createMonsters } from "../monsters/generate.ts";
import { simulateRun } from "./simulate.ts";

/**
 * As poções que a corrida pede (D140, 19/12/2026): o aviso de antes da largada.
 *
 * O herói de verdade larga com as poções que tem no cinto, e a corrida gasta do estoque dele. Quem
 * fica sem poção de mana no meio do chefe para de curar ou de bater, e o grupo cai nos últimos
 * segundos (D137). O resumo do fim já conta de quem as poções acabaram; isto aqui avisa antes.
 *
 * Quanto cada herói bebe depende do grupo inteiro, e não só da Masmorra. Medido com os heróis de
 * referência e estoque sem fim, em 30 corridas por célula: na Masmorra 190 o padre bebe 119 poções
 * de mana no trio com guerreiro e mago, 70 com mais um caçador e 56 com mais um assassino; o caçador
 * bebe 96 no trio com paladino e padre e 76 no trio com paladino e druida, e na Masmorra 490, 132 e
 * 19. Uma tabela por Masmorra erraria por um fator de 2 a 7. Por isso a conta é feita para o grupo
 * que vai largar: uma corrida no modo esperado, com os lutadores de verdade e sem limite de poção.
 *
 * O modo esperado acerta a média das corridas sorteadas na mana (mediana 1,00 vez; de 0,93 a 1,12 em
 * 8 de cada 10 heróis) e fica um pouco abaixo na vida (mediana 0,93), que se bebe nos sustos e não
 * no ritmo da luta. A corrida sorteada passa da média, e a folga cobre isso: um quarto a mais
 * (`SUPPLY_MARGIN`) e mais 5 poções (`SUPPLY_SPARE`). Com ela a conta alcança o que 9 em cada 10
 * corridas pedem em 95% dos 944 heróis medidos na mana e em 89% dos 731 na vida; só o quarto a mais
 * dava 91% e 36%. Onde ela erra para menos é em quem cura, mais nas Masmorras 310 a 480: bebe pouco
 * na maioria das corridas e muito em algumas. Previsão zero não avisa: nesses heróis a corrida
 * sorteada pede até 3 poções de vida e 1 de mana em 9 de cada 10 casos.
 */
export interface SupplyNeed {
  /** Poções de vida que o herói bebe na corrida, no tamanho que ele leva no cinto. */
  hp: number;
  /** Poções de mana, idem. */
  mp: number;
}

export interface SupplyForecast {
  /**
   * O grupo vence a previsão. Quando cai nela mesmo sem limite de poção, `need` é só o que cada um
   * bebeu até cair: um piso do que a corrida pede, e não a conta inteira.
   */
  won: boolean;
  /** Na ordem em que os heróis vieram. */
  need: SupplyNeed[];
}

/** A folga sobre a previsão: a corrida sorteada pede mais que a média. */
export const SUPPLY_MARGIN = 1.25;
/** E mais estas poções por cima: a vida se bebe nos sustos, que a previsão alisa. */
export const SUPPLY_SPARE = 5;

/** Estoque que não acaba na previsão (nenhuma corrida bebe perto disso). */
const OPEN_STOCK = 100_000;

/** O que a corrida pede de cada herói do grupo. `null`: grupo vazio. */
export function supplyForecast(
  d: DungeonDef,
  party: readonly FighterInput[],
  B: Balance = gameBalance,
  M: Monsters = createMonsters(B),
): SupplyForecast | null {
  if (party.length === 0) return null;
  const open = party.map(
    (f): FighterInput => ({
      ...f,
      potions: {
        ...f.potions,
        stock: 2 * OPEN_STOCK,
        hpStock: OPEN_STOCK,
        mpStock: OPEN_STOCK,
      },
    }),
  );
  const run = simulateRun(d, open, { mode: "esperado" }, B, M);
  return {
    won: run.outcome === "vitoria",
    need: run.heroes.map((h) => ({
      hp: Math.max(0, Math.round(OPEN_STOCK - (h.hpPots ?? OPEN_STOCK))),
      mp: Math.max(0, Math.round(OPEN_STOCK - (h.mpPots ?? OPEN_STOCK))),
    })),
  };
}

export interface SupplyCheck {
  /** O que a corrida pede com a folga: abaixo disto o estoque pode não dar. No piso, o próprio piso. */
  asked: number;
  /** O estoque não dá para a próxima corrida. */
  short: boolean;
  /** Quantas corridas o estoque aguenta no ritmo previsto; `null` quando a corrida não bebe ou no piso. */
  runs: number | null;
}

/**
 * O estoque de um tipo de poção diante do que a corrida pede. Com `won` falso a previsão é um piso:
 * sem folga e sem conta de corridas, só "não chega nem ao que o grupo bebe até cair".
 */
export function supplyCheck(
  stock: number,
  need: number,
  won = true,
): SupplyCheck {
  if (need <= 0) return { asked: 0, short: false, runs: null };
  if (!won) return { asked: need, short: stock < need, runs: null };
  const asked = Math.ceil(need * SUPPLY_MARGIN) + SUPPLY_SPARE;
  return { asked, short: stock < asked, runs: Math.floor(stock / need) };
}
