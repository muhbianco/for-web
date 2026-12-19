import type { KillEvent } from "../combat/types.ts";
import {
  type DungeonDef,
  dungeonType,
  sealWindow,
} from "../dungeons/catalog.ts";
import {
  type ArchetypeId,
  type Balance,
  type DungeonType,
  balance as gameBalance,
} from "../formulas.ts";
import { potionPrice } from "../npcs/merchant.ts";
import type { RunResult } from "./simulate.ts";

/**
 * O que a corrida rende para cada herói (spec §13 e D4): XP, job e ouro de cada criatura divididos
 * entre quem estava vivo no abate; o bônus de fim só com vitória e, na derrota, só uma parte do XP e
 * do ouro (D130). Loot e minérios entram à parte (`loot.ts`), porque saem do RNG.
 */

export interface HeroReward {
  xp: number;
  jobXp: number;
  gold: number;
}

export interface RunRewards {
  success: boolean;
  heroes: HeroReward[];
}

/** Um abate que rende: os invocados não contam (P65). */
export interface RewardKill {
  archetype: ArchetypeId;
  level: number;
  summoned: boolean;
  alive: boolean[];
}

/**
 * D125 e D126: a janela do selo que vale para o XP. Enquanto a DG é a recomendada do tipo dela para
 * o nível do herói, a diferença de nível do XP é a do primeiro nível da janela e não cresce a cada
 * nível que ele sobe. Passada a janela (a próxima do tipo já é a recomendada) vale a regra de
 * sempre, e abaixo dela também.
 *
 * A Caçada (D125) é a única DG que o jogo recomenda acima do nível dos monstros (10 acima, depois da
 * zona de entrada): sem a janela o jogo mandava o herói para ela e cortava o XP nível a nível. Do 40
 * ao 49 a recomendada era a Caçada 30, que pagava de 70% a 16%, e dali em diante toda recomendada
 * pagava de 70% (nos monstros do nível dela) a 10%.
 *
 * A Masmorra (D126) é recomendada no próprio nível, mas não existe Masmorra no X50 (ali fica o Chefe
 * de Região): a X40 tem o selo por vinte níveis e do X50 ao X59 pagava de 70% a 10%. O grupo que
 * farma Masmorra (o trio da D53) fazia 156 corridas e 3,3 h de luta para dez níveis, contra 35 a 60
 * corridas nos trechos vizinhos, e o Chefe só cobre o buraco para o grupo de cinco ou o de quatro no
 * limite. Nas janelas de dez níveis a mudança é pequena (a Masmorra 60 caía a 52% no 69).
 *
 * O Chefe de Região fica de fora: ele é o desafio e não o farm (D53), não leva selo (D127) e, vencido
 * de 5 a 12 níveis acima, já paga mais por hora que a Masmorra do nível.
 *
 * D128: `ramp`, a ponte entre a zona de entrada e o aperto. A troca de selo do 50 (da Caçada 30 para
 * a 40) era a única do jogo em que a Caçada nova pagava menos por corrida que a anterior (6.905 de XP
 * no 49, 6.493 no 50; nas outras trocas sobe de 1% a 489%), no mesmo dia em que a luta deixa de ser
 * passeio (de 54 s para 93 s por corrida, guerreiro): o nível 49 custava 12 minutos de luta e o 50,
 * 22. É ali que a regra muda de "no próprio nível" para "dez acima", e a distância inteira entrava
 * de uma vez. Com `ramp`, a janela cobra a distância aos poucos: no primeiro nível dela o herói
 * conta como `ramp` níveis abaixo (o nível da Caçada), e sobe um por nível até o primeiro nível da
 * janela, que é o que as outras contam o tempo todo. Só a Caçada 40 tem `ramp` (`sealWindow`).
 */
export interface XpSeal {
  from: number;
  to: number;
  ramp?: number;
}

/**
 * O selo que vale para a corrida. D131: o da Masmorra só segura o XP para o grupo que ela pede
 * (`rewards.sealMinParty`); com menos gente vale a regra da diferença de nível. `members`: quantos
 * entraram na corrida, não quantos seguem vivos.
 */
export function xpSealOf(
  d: DungeonDef,
  members: number,
  B: Balance = gameBalance,
): XpSeal | undefined {
  if (d.kind === "masmorra" && members < B.cfg.rewards.sealMinParty)
    return undefined;
  return sealWindow(d);
}

/**
 * Δ de XP de cada herói contra um monstro de nível `m`: numa PT com até `sharedDeltaSpread` níveis de
 * diferença, todos usam a média da PT; acima disso, cada um usa o próprio nível (§13, P66). Com
 * `seal` (D125), o nível dentro da janela do selo conta como o primeiro dela; na ponte (`ramp`, D128)
 * conta como `ramp` níveis abaixo do herói, até chegar ao primeiro da janela.
 */
export function xpDeltas(
  levels: number[],
  m: number,
  B: Balance = gameBalance,
  seal?: XpSeal,
): number[] {
  const at = (l: number) => {
    if (!seal || l < seal.from || l > seal.to) return l;
    return seal.ramp ? Math.min(seal.from, l - seal.ramp) : seal.from;
  };
  const spread = Math.max(...levels) - Math.min(...levels);
  if (spread > B.cfg.rewards.sharedDeltaSpread)
    return levels.map((l) => at(l) - m);
  const mean = Math.round(levels.reduce((a, b) => a + b, 0) / levels.length);
  return levels.map(() => at(mean) - m);
}

/** XP total de uma criatura (antes de dividir): base × arquétipo × escala(n) × tipo × grupo. */
export function creatureXpTotal(
  m: number,
  arch: ArchetypeId,
  members: number,
  type: DungeonType,
  B: Balance = gameBalance,
): number {
  return B.creatureXpEach(m, arch, members, type) * members;
}

/** Ouro total de uma criatura: ouroLacaio(m) × arquétipo × tipo, com a escala(n) do grupo (P67). */
export function creatureGoldTotal(
  m: number,
  arch: ArchetypeId,
  members: number,
  type: DungeonType,
  B: Balance = gameBalance,
): number {
  const cfg = B.cfg;
  const scale = cfg.rewards.goldPartyScale ? B.partyScale(members, type) : 1;
  return (
    B.lacaioGold(m) * cfg.archetypes[arch].xp * cfg.dungeonType[type] * scale
  );
}

/** O XP e o ouro que os abates somam para cada herói, antes do fechamento da corrida. */
function killShares(
  kills: RewardKill[],
  levels: number[],
  type: DungeonType,
  B: Balance,
  seal?: XpSeal,
): { xp: number[]; gold: number[] } {
  const n = levels.length;
  const xp = levels.map(() => 0);
  const gold = levels.map(() => 0);
  for (const k of kills) {
    if (k.summoned) continue;
    const alive = k.alive.map((a, i) => (a ? i : -1)).filter((i) => i >= 0);
    if (alive.length === 0) continue;
    const deltas = xpDeltas(levels, k.level, B, seal);
    const xpShare =
      creatureXpTotal(k.level, k.archetype, n, type, B) / alive.length;
    const goldShare =
      creatureGoldTotal(k.level, k.archetype, n, type, B) / alive.length;
    for (const i of alive) {
      xp[i]! += xpShare * B.xpLevelDiffMult(deltas[i]!);
      gold[i]! += goldShare;
    }
  }
  return { xp, gold };
}

/**
 * O XP de um abate para cada herói, como a barra da corrida mostra na hora (os quadros da tela): sem
 * o fechamento. O bônus de fim da vitória e a parte da derrota (D130) só entram quando a corrida
 * fecha (`rewardsFor`).
 */
export function killXp(
  k: RewardKill,
  levels: number[],
  type: DungeonType,
  B: Balance = gameBalance,
  seal?: XpSeal,
): number[] {
  return killShares([k], levels, type, B, seal).xp.map((x) => Math.floor(x));
}

/**
 * Recompensa de uma lista de abates (as salas de uma corrida, em ordem), com o fechamento: na
 * vitória o XP leva o bônus de fim; na derrota fica a parte `rewards.defeatShare` do XP e do ouro
 * (D130).
 */
export function rewardsFor(
  kills: RewardKill[],
  levels: number[],
  type: DungeonType,
  success: boolean,
  B: Balance = gameBalance,
  seal?: XpSeal,
): RunRewards {
  const { xp, gold } = killShares(kills, levels, type, B, seal);
  const kept = success ? 1 : B.cfg.rewards.defeatShare;
  const end = success ? 1 + B.cfg.xp.endBonus : kept;
  return {
    success,
    heroes: levels.map((_, i) => {
      const total = Math.floor(xp[i]! * end);
      return {
        xp: total,
        jobXp: Math.floor(total * B.cfg.xp.jobShare),
        gold: Math.floor(gold[i]! * kept),
      };
    }),
  };
}

/** Recompensa da corrida simulada: os abates de todas as salas; vitória = sucesso. */
export function runRewards(
  d: DungeonDef,
  levels: number[],
  run: RunResult,
  B: Balance = gameBalance,
): RunRewards {
  const kills: RewardKill[] = [];
  for (const room of run.rooms)
    for (const k of room.kills as KillEvent[]) kills.push(k);
  return rewardsFor(
    kills,
    levels,
    dungeonType(d),
    run.outcome === "vitoria",
    B,
    xpSealOf(d, levels.length, B),
  );
}

type PotionSizeId = keyof Balance["cfg"]["potions"]["sizes"];

/** D142: o que um herói bebeu na corrida, para o rateio. */
export interface PotionBill {
  /** O nível e o cinto dão o preço: o do Mercador para ele. */
  level: number;
  belt: { hp: PotionSizeId; mp: PotionSizeId };
  used: { hp: number; mp: number };
  /** O ouro que a corrida pagou a ele: o que ele põe no rateio sai daqui e tem teto. */
  gold: number;
}

/** Quanto valem, no Mercador, as poções que o herói bebeu. */
export function potionCost(
  b: Pick<PotionBill, "level" | "belt" | "used">,
  B: Balance = gameBalance,
): number {
  const price = potionPrice(b.level, B);
  const sizes = B.cfg.potions.sizes;
  return (
    b.used.hp * price.hp * sizes[b.belt.hp].mult +
    b.used.mp * price.mp * sizes[b.belt.mp].mult
  );
}

/**
 * D142: o rateio das poções. Devolve, por herói, o ouro que entra (positivo) ou sai (negativo) do
 * que a corrida pagou a ele. A conta do grupo é a soma do que cada um bebeu, ao preço do Mercador, e
 * a parte de cada um é essa soma dividida por igual. Quem bebeu menos que a parte dele paga a
 * diferença, até `rewards.potionShareCap` do ouro que a corrida lhe pagou; o que foi pago vai para
 * quem bebeu mais, na proporção do que cada um passou da parte. Nenhum ouro é criado: o teto e o
 * arredondamento só fazem quem bebeu mais receber um pouco menos. Sozinho não há rateio.
 */
export function potionShares(
  bills: PotionBill[],
  B: Balance = gameBalance,
): number[] {
  const cap = B.cfg.rewards.potionShareCap;
  const none = bills.map(() => 0);
  if (bills.length < 2 || cap <= 0) return none;
  const cost = bills.map((b) => potionCost(b, B));
  const fair = cost.reduce((a, c) => a + c, 0) / bills.length;
  const pays = bills.map((b, i) =>
    cost[i]! < fair
      ? Math.min(
          Math.floor(fair - cost[i]!),
          Math.floor(cap * Math.max(0, b.gold)),
        )
      : 0,
  );
  const pool = pays.reduce((a, x) => a + x, 0);
  const owed = cost.reduce((a, c) => a + Math.max(0, c - fair), 0);
  if (pool <= 0 || owed <= 0) return none;
  return bills.map((_, i) => {
    if (cost[i]! > fair) return Math.floor((pool * (cost[i]! - fair)) / owed);
    return pays[i]! > 0 ? -pays[i]! : 0;
  });
}
