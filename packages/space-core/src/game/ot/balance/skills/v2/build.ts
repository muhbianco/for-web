import type { Condition } from "../../combat/types.ts";
import type { ClassId } from "../../content.ts";
import {
  type Balance,
  type Tier,
  balance as gameBalance,
} from "../../formulas.ts";
import { type HeroSkills, MAX_SLOTS, skillPoints } from "../tree.ts";
import { KITS_V2 } from "./index.ts";
import type { ClassKit, ForkPick, SkillContentV2, TrackDef } from "./schema.ts";

/**
 * As regras da build nova (GDD §8): 1 ponto por nível de job acima do 1 (149 no teto), gasto em
 *
 * - rank da skill, 1 a 10, 1 ponto por rank;
 * - bifurcação I (rank 4) e II (rank 8), A ou B, 3 pontos cada, exclusivas;
 * - nó fundamental da trilha, 5 ranks de 1 ponto;
 * - nó notável, 5 pontos, com 0, 10, 20 e 30 pontos na trilha;
 * - nó especial, 10 pontos, com 25 na trilha;
 * - especialização final, 10 pontos, com 40 na trilha e job 70; o herói só tem uma.
 *
 * Cabem 280 pontos na classe e o herói no teto tem 149: é a escolha. Ponto gasto só volta na
 * redistribuição do Mestre (ou trocando de build salva). Nenhuma função muda o original.
 */

/** O que o jogador gastou numa trilha. */
export interface TrackBuild {
  /** Rank de cada nó fundamental (0 a 5), na ordem do conteúdo. */
  f: number[];
  /** Os nós notáveis comprados, na ordem do conteúdo. */
  n: boolean[];
  /** O nó especial. */
  s: boolean;
  /** A especialização final. */
  final: boolean;
}

/** Uma build: o que troca inteiro quando o jogador muda de build salva. */
export interface BuildV2 {
  /** Uma entrada por skill aprendida (as do tier e abaixo, de graça no rank 1): 1 a 10. */
  ranks: Record<string, number>;
  /** A opção de cada bifurcação da skill, [I, II]; sem entrada ou `null` = não escolhida. */
  forks: Record<string, (ForkPick | null)[]>;
  /** Por trilha (id); sem entrada = nada gasto nela. */
  tree: Record<string, TrackBuild>;
  /** Até 4, em ordem de prioridade. */
  slots: string[];
  /** IA escolhida pelo jogador para a skill (sem entrada = a padrão). */
  ai: Record<string, Condition[]>;
}

export interface HeroSkillsV2 extends BuildV2 {
  /** O que distingue da build antiga (`HeroSkills`), que não tem o campo. */
  v: 2;
  tier: Tier;
  /** Quantas redistribuições já fez (a 1ª é grátis). */
  resets: number;
}

/** As duas builds convivem até a última classe virar: quem lê pergunta qual é. */
export type AnyHeroSkills = HeroSkills | HeroSkillsV2;

export function isV2(hs: AnyHeroSkills): hs is HeroSkillsV2 {
  return (hs as Partial<HeroSkillsV2>).v === 2;
}

export type SpendTargetV2 =
  | { kind: "rank"; skill: string }
  | { kind: "bifurcacao"; skill: string; fork: 0 | 1; pick: ForkPick }
  | { kind: "fundamental"; track: string; index: number }
  | { kind: "notavel"; track: string; index: number }
  | { kind: "especial"; track: string }
  | { kind: "final"; track: string };

export type TreeErrorV2 =
  | "classe-sem-kit"
  | "skill-nao-aprendida"
  | "sem-pontos"
  | "rank-no-teto"
  | "rank-insuficiente"
  | "bifurcacao-inexistente"
  | "bifurcacao-escolhida"
  | "trilha-inexistente"
  | "no-inexistente"
  | "no-no-teto"
  | "no-comprado"
  | "porta-fechada"
  | "job-insuficiente"
  | "final-escolhida"
  | "slot-invalido"
  | "slot-repetido"
  | "slots-demais";

export type EvolveErrorV2 =
  | "classe-sem-kit"
  | "tier-maximo"
  | "marco-nao-alcancado";

type Result<E> = { ok: true; skills: HeroSkillsV2 } | { ok: false; error: E };

export function emptyTrack(): TrackBuild {
  return {
    f: [0, 0, 0, 0],
    n: [false, false, false, false],
    s: false,
    final: false,
  };
}

function trackOf(hs: BuildV2, id: string): TrackBuild {
  const t = hs.tree[id];
  if (!t) return emptyTrack();
  return {
    f: [0, 1, 2, 3].map((i) => t.f[i] ?? 0),
    n: [0, 1, 2, 3].map((i) => t.n[i] === true),
    s: t.s === true,
    final: t.final === true,
  };
}

/** Os pontos gastos numa trilha (é o que as portas leem). */
export function trackPoints(tb: TrackBuild, B: Balance = gameBalance): number {
  const c = B.cfg.build;
  let n = 0;
  for (const r of tb.f) n += r;
  for (const got of tb.n) if (got) n += c.notableCost;
  if (tb.s) n += c.specialCost;
  if (tb.final) n += c.finalCost;
  return n;
}

/** Os pontos gastos numa skill: os ranks acima do 1 e as bifurcações escolhidas. */
export function skillCostV2(
  hs: BuildV2,
  skill: string,
  B: Balance = gameBalance,
): number {
  const rank = hs.ranks[skill];
  if (!rank) return 0;
  const picks = (hs.forks[skill] ?? []).filter((p) => p === "a" || p === "b");
  return rank - 1 + picks.length * B.cfg.build.forkCost;
}

export function pointsSpentV2(hs: BuildV2, B: Balance = gameBalance): number {
  let n = 0;
  for (const id of Object.keys(hs.ranks)) n += skillCostV2(hs, id, B);
  for (const id of Object.keys(hs.tree)) n += trackPoints(trackOf(hs, id), B);
  return n;
}

/** As skills da classe que o tier já liberou. */
export function learnableSkillsV2(kit: ClassKit, tier: Tier): SkillContentV2[] {
  return kit.skills.filter((s) => s.tier <= tier);
}

/** Tudo o que cabe na classe: 8 skills no teto, as 3 trilhas e uma especialização final (280). */
export function totalAbsorbableV2(
  kit: ClassKit,
  B: Balance = gameBalance,
): number {
  const c = B.cfg.build;
  const perSkill = c.rankMax - 1 + c.forkRanks.length * c.forkCost;
  const perTrack = 4 * c.fundamentalRanks + 4 * c.notableCost + c.specialCost;
  return (
    kit.skills.length * perSkill + kit.tracks.length * perTrack + c.finalCost
  );
}

/** As skills do herói recém-criado (T1): as do T1 aprendidas no rank 1 e nos slots. */
export function freshHeroSkillsV2(cls: ClassId): HeroSkillsV2 {
  const hs: HeroSkillsV2 = {
    v: 2,
    tier: 1,
    ranks: {},
    forks: {},
    tree: {},
    slots: [],
    ai: {},
    resets: 0,
  };
  const kit = KITS_V2[cls];
  if (kit) learnNewSkills(kit, hs);
  return hs;
}

/** Aprende de graça (rank 1) o que o tier liberou e põe nos slots livres, na ordem da ficha. */
function learnNewSkills(kit: ClassKit, hs: HeroSkillsV2): void {
  for (const s of learnableSkillsV2(kit, hs.tier)) {
    if (hs.ranks[s.id]) continue;
    hs.ranks[s.id] = 1;
    if (hs.slots.length < MAX_SLOTS) hs.slots.push(s.id);
  }
}

/** A porta de um nó: quantos pontos a trilha precisa ter. */
export function nodeGate(
  target: Extract<
    SpendTargetV2,
    { kind: "notavel" | "especial" | "final" | "fundamental" }
  >,
  B: Balance = gameBalance,
): number {
  const c = B.cfg.build;
  switch (target.kind) {
    case "fundamental":
      return 0;
    case "notavel":
      return c.notableGates[target.index] ?? Infinity;
    case "especial":
      return c.specialGate;
    case "final":
      return c.finalGate;
  }
}

/** A trilha em que o herói já tem a especialização final (só pode uma). */
export function finalTrack(hs: BuildV2): string | null {
  for (const [id, t] of Object.entries(hs.tree)) if (t.final) return id;
  return null;
}

/**
 * Gasta pontos num alvo (1 no rank e no nó fundamental; 3 na bifurcação; 5 no notável; 10 no
 * especial e na final). Recusa com o motivo.
 */
export function spendV2(
  cls: ClassId,
  job: number,
  hs: HeroSkillsV2,
  target: SpendTargetV2,
  B: Balance = gameBalance,
): Result<TreeErrorV2> {
  const kit = KITS_V2[cls];
  if (!kit) return { ok: false, error: "classe-sem-kit" };
  const c = B.cfg.build;
  const free = skillPoints(job, B) - pointsSpentV2(hs, B);
  const pay = (cost: number) => free >= cost;

  if (target.kind === "rank" || target.kind === "bifurcacao") {
    const s = kit.skills.find((x) => x.id === target.skill);
    const rank = hs.ranks[target.skill];
    if (!s || !rank || s.tier > hs.tier)
      return { ok: false, error: "skill-nao-aprendida" };
    if (target.kind === "rank") {
      if (rank >= c.rankMax) return { ok: false, error: "rank-no-teto" };
      if (!pay(1)) return { ok: false, error: "sem-pontos" };
      return {
        ok: true,
        skills: { ...hs, ranks: { ...hs.ranks, [s.id]: rank + 1 } },
      };
    }
    const need = c.forkRanks[target.fork];
    if (need === undefined || !s.forks[target.fork])
      return { ok: false, error: "bifurcacao-inexistente" };
    const picks = [0, 1].map((i) => hs.forks[s.id]?.[i] ?? null);
    if (picks[target.fork]) return { ok: false, error: "bifurcacao-escolhida" };
    if (rank < need) return { ok: false, error: "rank-insuficiente" };
    if (!pay(c.forkCost)) return { ok: false, error: "sem-pontos" };
    picks[target.fork] = target.pick;
    return {
      ok: true,
      skills: { ...hs, forks: { ...hs.forks, [s.id]: picks } },
    };
  }

  const track = kit.tracks.find((x) => x.id === target.track);
  if (!track) return { ok: false, error: "trilha-inexistente" };
  const tb = trackOf(hs, track.id);
  const inTrack = trackPoints(tb, B);
  const done = (next: TrackBuild): Result<TreeErrorV2> => ({
    ok: true,
    skills: { ...hs, tree: { ...hs.tree, [track.id]: next } },
  });

  switch (target.kind) {
    case "fundamental": {
      const cur = tb.f[target.index];
      if (cur === undefined || !track.fundamentals[target.index])
        return { ok: false, error: "no-inexistente" };
      if (cur >= c.fundamentalRanks) return { ok: false, error: "no-no-teto" };
      if (!pay(1)) return { ok: false, error: "sem-pontos" };
      const f = [...tb.f];
      f[target.index] = cur + 1;
      return done({ ...tb, f });
    }
    case "notavel": {
      if (!track.notables[target.index])
        return { ok: false, error: "no-inexistente" };
      if (tb.n[target.index]) return { ok: false, error: "no-comprado" };
      if (inTrack < nodeGate(target, B))
        return { ok: false, error: "porta-fechada" };
      if (!pay(c.notableCost)) return { ok: false, error: "sem-pontos" };
      const n = [...tb.n];
      n[target.index] = true;
      return done({ ...tb, n });
    }
    case "especial": {
      if (tb.s) return { ok: false, error: "no-comprado" };
      if (inTrack < c.specialGate) return { ok: false, error: "porta-fechada" };
      if (!pay(c.specialCost)) return { ok: false, error: "sem-pontos" };
      return done({ ...tb, s: true });
    }
    case "final": {
      if (tb.final) return { ok: false, error: "no-comprado" };
      if (finalTrack(hs)) return { ok: false, error: "final-escolhida" };
      if (job < c.finalJob) return { ok: false, error: "job-insuficiente" };
      if (inTrack < c.finalGate) return { ok: false, error: "porta-fechada" };
      if (!pay(c.finalCost)) return { ok: false, error: "sem-pontos" };
      return done({ ...tb, final: true });
    }
  }
}

/** Troca os slots (fora da corrida): até 4, sem repetir, só skills aprendidas. */
export function setSlotsV2(
  cls: ClassId,
  hs: HeroSkillsV2,
  slots: string[],
): Result<TreeErrorV2> {
  const kit = KITS_V2[cls];
  if (!kit) return { ok: false, error: "classe-sem-kit" };
  if (slots.length > MAX_SLOTS) return { ok: false, error: "slots-demais" };
  if (new Set(slots).size !== slots.length)
    return { ok: false, error: "slot-repetido" };
  const learned = new Set(learnableSkillsV2(kit, hs.tier).map((s) => s.id));
  if (slots.some((id) => !learned.has(id) || !hs.ranks[id]))
    return { ok: false, error: "slot-invalido" };
  return { ok: true, skills: { ...hs, slots: [...slots] } };
}

/**
 * Evolução no Mestre (D51): T2 no job 20, T3 no 40, T4 no 70. Grátis; aprende as skills novas.
 *
 * Só o marco de job. A build antiga pedia os pontos gastos porque o tier tinha um teto (a Potência
 * parava em 5, 10, 15) e evoluir era encher o tier; na nova não há teto por tier e sempre cabe mais
 * um ponto, então a regra só obrigaria a gastar os pontos que o jogador guarda para um nó de 5 ou 10.
 */
export function evolveV2(
  cls: ClassId,
  job: number,
  hs: HeroSkillsV2,
  B: Balance = gameBalance,
): Result<EvolveErrorV2> {
  const kit = KITS_V2[cls];
  if (!kit) return { ok: false, error: "classe-sem-kit" };
  if (hs.tier >= 4) return { ok: false, error: "tier-maximo" };
  const next = (hs.tier + 1) as Tier;
  if (B.tierFor(job) < next) return { ok: false, error: "marco-nao-alcancado" };
  const out: HeroSkillsV2 = {
    ...hs,
    tier: next,
    ranks: { ...hs.ranks },
    slots: [...hs.slots],
  };
  learnNewSkills(kit, out);
  return { ok: true, skills: out };
}

/** A build zerada no tier: todas as skills do tier no rank 1, nada escolhido, os slots que valem. */
function cleared(
  kit: ClassKit,
  hs: HeroSkillsV2,
  tier: Tier,
  resets: number,
): HeroSkillsV2 {
  const allowed = learnableSkillsV2(kit, tier).map((s) => s.id);
  const ranks: Record<string, number> = {};
  for (const id of allowed) ranks[id] = 1;
  const slots = hs.slots.filter((id) => allowed.includes(id));
  for (const id of allowed)
    if (slots.length < MAX_SLOTS && !slots.includes(id)) slots.push(id);
  const ai: BuildV2["ai"] = {};
  for (const [id, c] of Object.entries(hs.ai))
    if (allowed.includes(id)) ai[id] = c;
  return { v: 2, tier, ranks, forks: {}, tree: {}, slots, ai, resets };
}

/**
 * A build dentro das regras de agora (a D51 na build nova): o tier não passa do que o job dá, só
 * ficam as skills do tier e o gasto não passa dos pontos do job. Quem está fora recebe tudo de
 * volta, sem gastar a redistribuição. Quem está dentro fica como está (`changed: false`).
 */
export function fitSkillsToJobV2(
  cls: ClassId,
  job: number,
  hs: HeroSkillsV2,
  B: Balance = gameBalance,
): { skills: HeroSkillsV2; changed: boolean } {
  const kit = KITS_V2[cls];
  if (!kit) return { skills: hs, changed: false };
  const tier = Math.min(hs.tier, B.tierFor(job)) as Tier;
  const allowed = learnableSkillsV2(kit, tier).map((s) => s.id);
  const above = Object.keys(hs.ranks).some((id) => !allowed.includes(id));
  const missing = allowed.some((id) => !hs.ranks[id]);
  const over = pointsSpentV2(hs, B) > skillPoints(job, B);
  const earlyFinal = finalTrack(hs) !== null && job < B.cfg.build.finalJob;
  if (tier === hs.tier && !above && !missing && !over && !earlyFinal)
    return { skills: hs, changed: false };
  return { skills: cleared(kit, hs, tier, hs.resets), changed: true };
}

/** Redistribuir no Mestre: a 1ª é grátis; depois, o ouro fixo (D25). Os slots e a IA ficam. */
export function resetSkillsV2(
  cls: ClassId,
  hs: HeroSkillsV2,
  B: Balance = gameBalance,
): { skills: HeroSkillsV2; cost: number } {
  const kit = KITS_V2[cls];
  const cost = B.respecCost(hs.resets);
  if (!kit) return { skills: { ...hs, resets: hs.resets + 1 }, cost };
  return { skills: cleared(kit, hs, hs.tier, hs.resets + 1), cost };
}

/** A trilha pelo id, para a tela e para os testes. */
export function trackById(kit: ClassKit, id: string): TrackDef | undefined {
  return kit.tracks.find((t) => t.id === id);
}

/** O estado de uma trilha do herói, com os buracos preenchidos. */
export function trackBuild(hs: BuildV2, id: string): TrackBuild {
  return trackOf(hs, id);
}
