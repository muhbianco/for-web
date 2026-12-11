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
import type { RunResult } from "./simulate.ts";

/**
 * O que a corrida rende para cada herói (spec §13 e D4): XP, job e ouro de cada criatura divididos
 * entre quem estava vivo no abate; o bônus de fim só com vitória. Loot e minérios entram à parte
 * (`loot.ts`), porque saem do RNG.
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
 * D125: a janela do selo que vale para o XP. Só a Caçada tem: é o conteúdo de quem vai sozinho, e a
 * única DG que o jogo recomenda acima do nível dos monstros (10 acima, depois da zona de entrada).
 * Enquanto a Caçada é a recomendada para o nível do herói, a diferença de nível do XP é a do nível
 * recomendado dela e não cresce a cada nível que ele sobe. Sem isso o jogo mandava o herói para a
 * Caçada e cortava o XP dela nível a nível: do 40 ao 49 a recomendada era a Caçada 30, que pagava de
 * 70% a 16%, e dali em diante toda recomendada pagava de 70% (nos monstros do nível dela) a 10%.
 * Passada a janela (a próxima Caçada já é a recomendada) vale a regra de sempre, e abaixo dela também.
 */
export interface XpSeal {
  from: number;
  to: number;
}

export function xpSealOf(d: DungeonDef): XpSeal | undefined {
  return d.kind === "cacada" ? sealWindow(d) : undefined;
}

/**
 * Δ de XP de cada herói contra um monstro de nível `m`: numa PT com até `sharedDeltaSpread` níveis de
 * diferença, todos usam a média da PT; acima disso, cada um usa o próprio nível (§13, P66). Com
 * `seal` (D125), o nível dentro da janela do selo conta como o primeiro dela.
 */
export function xpDeltas(
  levels: number[],
  m: number,
  B: Balance = gameBalance,
  seal?: XpSeal,
): number[] {
  const at = (l: number) =>
    seal && l >= seal.from && l <= seal.to ? seal.from : l;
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

/** Recompensa de uma lista de abates (as salas de uma corrida, em ordem). */
export function rewardsFor(
  kills: RewardKill[],
  levels: number[],
  type: DungeonType,
  success: boolean,
  B: Balance = gameBalance,
  seal?: XpSeal,
): RunRewards {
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
  const end = success ? 1 + B.cfg.xp.endBonus : 1;
  return {
    success,
    heroes: levels.map((_, i) => {
      const total = Math.floor(xp[i]! * end);
      return {
        xp: total,
        jobXp: Math.floor(total * B.cfg.xp.jobShare),
        gold: Math.floor(gold[i]!),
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
    xpSealOf(d),
  );
}
