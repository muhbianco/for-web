import type { Condition } from "../../combat/types.ts";
import { type ClassId, CLASSES } from "../../content.ts";
import {
  type Balance,
  type Tier,
  balance as gameBalance,
} from "../../formulas.ts";
import { type HeroSkills, MAX_SLOTS, skillPoints } from "../tree.ts";
import { KITS_V2 } from "./index.ts";
import type {
  BuildGoal,
  ClassKit,
  ForkPick,
  SkillContentV2,
  TrackDef,
} from "./schema.ts";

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
  /**
   * A regra de papel das explosões (D94): com `true`, a skill de dano grande sai mesmo com a ameaça
   * do herói perto da do tanque. Sem o campo, segura. É escolha de como jogar, como os slots e a IA:
   * a redistribuição não mexe nela.
   */
  burstFree?: boolean;
  /**
   * O objetivo que o jogador escolheu para a build (D112); sem o campo, vale o da trilha principal
   * (`buildGoal`). É da build, como os slots e a IA: troca junto na build salva e a redistribuição
   * não mexe nele.
   */
  goal?: BuildGoal;
  /**
   * O que o herói vestia quando a build foi guardada (D156): o `uid` da peça de cada slot. Só nas
   * builds guardadas; o da build em uso é o que o herói veste. São referências, não as peças: a
   * peça segue na mochila ou no corpo, e a que não está mais com o herói (vendida, no cofre, noutra
   * classe) só não é vestida na volta.
   */
  gear?: Record<string, string>;
}

/**
 * Quantas builds a classe pode guardar (GDD §8): as duas de graça e a terceira, que o Mestre abre por
 * ouro (D149). `buildSlotCount` diz quantas a classe tem.
 */
export const BUILD_SLOTS = 3;
/** As vagas que toda classe tem sem pagar: a ativa e a outra. */
export const FREE_BUILD_SLOTS = 2;

export interface HeroSkillsV2 extends BuildV2 {
  /** O que distingue da build antiga (`HeroSkills`), que não tem o campo. */
  v: 2;
  tier: Tier;
  /** Quantas redistribuições já fez (a 1ª é grátis). Vale para a classe, não por build. */
  resets: number;
  /** A vaga da build ativa, de 0 à última que a classe tem (sem o campo, a 0). */
  active?: number;
  /**
   * Quantas vagas de build a classe tem (D149). Sem o campo, as `FREE_BUILD_SLOTS`; o Mestre grava
   * aqui a que foi comprada. É da classe, como o tier: a redistribuição e a troca não mexem.
   */
  buildSlots?: number;
  /**
   * As builds guardadas, pelo número da vaga. A vaga da ativa e a que nunca foi usada ficam `null`
   * (a ativa mora nos campos de cima). Sem o campo, nenhuma guardada.
   */
  saved?: (BuildV2 | null)[];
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

export type SwapErrorV2 =
  | "classe-sem-kit"
  | "vaga-invalida"
  | "vaga-fechada"
  | "vaga-ativa";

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

/** O objetivo de quem não pôs ponto em trilha nenhuma: o do papel da classe. */
const ROLE_GOAL: Record<"tanque" | "suporte" | "dps", BuildGoal> = {
  tanque: "aguentar",
  suporte: "curar",
  dps: "dano",
};

/**
 * A trilha principal da build: a que tem mais pontos gastos (no empate, a primeira na ordem da
 * ficha); `null` sem ponto em trilha nenhuma.
 */
export function mainTrackV2(
  cls: ClassId,
  hs: BuildV2,
  B: Balance = gameBalance,
): TrackDef | null {
  let best: TrackDef | null = null;
  let most = 0;
  for (const t of KITS_V2[cls]?.tracks ?? []) {
    const n = trackPoints(trackOf(hs, t.id), B);
    if (n > most) {
      most = n;
      best = t;
    }
  }
  return best;
}

/**
 * O objetivo da build (D112), que é o que o "escolher o melhor sozinho" procura no equipamento: o
 * que o jogador escolheu; sem escolha, o da trilha principal; sem ponto em trilha (e na build
 * antiga), o do papel da classe. `from` diz de onde veio, para a tela.
 */
export function buildGoal(
  cls: ClassId,
  skills: AnyHeroSkills,
  B: Balance = gameBalance,
): {
  goal: BuildGoal;
  from: "jogador" | "trilha" | "classe";
  track?: TrackDef;
} {
  if (isV2(skills)) {
    if (skills.goal) return { goal: skills.goal, from: "jogador" };
    const track = mainTrackV2(cls, skills, B);
    if (track) return { goal: track.goal, from: "trilha", track };
  }
  return { goal: ROLE_GOAL[CLASSES[cls].role], from: "classe" };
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
  if (kit) learnNewSkills(kit, hs.tier, hs);
  return hs;
}

/** Aprende de graça (rank 1) o que o tier liberou e põe nos slots livres, na ordem da ficha. */
function learnNewSkills(kit: ClassKit, tier: Tier, b: BuildV2): void {
  for (const s of learnableSkillsV2(kit, tier)) {
    if (b.ranks[s.id]) continue;
    b.ranks[s.id] = 1;
    if (b.slots.length < MAX_SLOTS) b.slots.push(s.id);
  }
}

/**
 * Os slots de quem só evoluiu até o tier, na ordem em que o jogo os enche (`learnNewSkills`, tier a
 * tier): no T1 são os do herói recém-criado; depois entram as skills que acharam slot livre (D120).
 */
export function evolvedSlots(kit: ClassKit, tier: Tier = 4): string[] {
  const slots: string[] = [];
  for (const t of [1, 2, 3, 4] as const)
    if (t <= tier)
      for (const s of learnableSkillsV2(kit, t))
        if (slots.length < MAX_SLOTS && !slots.includes(s.id)) slots.push(s.id);
  return slots;
}

/** Só a build (o que troca de vaga), numa cópia que não divide nada com o original. */
function buildOf(b: BuildV2): BuildV2 {
  const tree: BuildV2["tree"] = {};
  for (const [id, t] of Object.entries(b.tree))
    tree[id] = { f: [...t.f], n: [...t.n], s: t.s, final: t.final };
  const forks: BuildV2["forks"] = {};
  for (const [id, p] of Object.entries(b.forks)) forks[id] = [...p];
  const ai: BuildV2["ai"] = {};
  for (const [id, c] of Object.entries(b.ai)) ai[id] = c.map((x) => ({ ...x }));
  return {
    ranks: { ...b.ranks },
    forks,
    tree,
    slots: [...b.slots],
    ai,
    ...(b.burstFree ? { burstFree: true } : {}),
    ...(b.goal ? { goal: b.goal } : {}),
    ...(b.gear ? { gear: { ...b.gear } } : {}),
  };
}

/** Quantas vagas de build a classe tem: as de graça e a que o Mestre abriu (D149). */
export function buildSlotCount(hs: HeroSkillsV2): number {
  const n = hs.buildSlots ?? FREE_BUILD_SLOTS;
  return Number.isInteger(n) && n > FREE_BUILD_SLOTS
    ? Math.min(n, BUILD_SLOTS)
    : FREE_BUILD_SLOTS;
}

/**
 * A vaga da build ativa (o documento sem o campo, ou com um número que não é vaga da classe, está
 * na 0).
 */
export function activeBuildSlot(hs: HeroSkillsV2): number {
  const a = hs.active ?? 0;
  return Number.isInteger(a) && a >= 0 && a < buildSlotCount(hs) ? a : 0;
}

/**
 * A build guardada numa vaga; `null` na vaga da ativa, na que nunca foi usada e na que a classe
 * não tem.
 */
export function savedBuildV2(hs: HeroSkillsV2, slot: number): BuildV2 | null {
  if (slot === activeBuildSlot(hs) || slot >= buildSlotCount(hs)) return null;
  return hs.saved?.[slot] ?? null;
}

/**
 * Abre mais uma vaga de build na classe (D149). Quem cobra é o herói (`buyBuildSlot`); aqui só a
 * regra: a vaga nova não guarda nada e começa em branco na primeira troca. `null` quando a classe
 * já tem todas.
 */
export function addBuildSlotV2(hs: HeroSkillsV2): HeroSkillsV2 | null {
  const n = buildSlotCount(hs);
  return n >= BUILD_SLOTS ? null : { ...hs, buildSlots: n + 1 };
}

/**
 * Troca de build salva (GDD §8): a ativa vai para a vaga dela e a da vaga pedida vira a ativa. Não
 * custa nada e não gasta a redistribuição. A vaga que nunca foi usada começa em branco: as skills do
 * tier no rank 1, nada escolhido, os slots na ordem da ficha e a IA padrão. A terceira vaga só
 * existe na classe que a abriu no Mestre (D149): antes disso a troca para ela é recusada.
 */
export function swapBuildV2(
  cls: ClassId,
  hs: HeroSkillsV2,
  to: number,
): Result<SwapErrorV2> {
  const kit = KITS_V2[cls];
  if (!kit) return { ok: false, error: "classe-sem-kit" };
  if (!Number.isInteger(to) || to < 0 || to >= BUILD_SLOTS)
    return { ok: false, error: "vaga-invalida" };
  const count = buildSlotCount(hs);
  if (to >= count) return { ok: false, error: "vaga-fechada" };
  const from = activeBuildSlot(hs);
  if (to === from) return { ok: false, error: "vaga-ativa" };
  const saved: (BuildV2 | null)[] = [];
  for (let i = 0; i < count; i++) saved.push(savedBuildV2(hs, i));
  saved[from] = buildOf(hs);
  const next = saved[to] ?? cleared(kit, { slots: [], ai: {} }, hs.tier);
  saved[to] = null;
  // A regra das explosões e o objetivo são da build: os da que sai não podem sobrar na que entra.
  // O equipamento guardado (D156) nunca fica na build em uso: quem veste é o herói (`swapBuild`).
  const { burstFree: _leaving, goal: _goal, gear: _gear, ...rest } = hs;
  const { gear: _worn, ...entering } = buildOf(next);
  return {
    ok: true,
    skills: { ...rest, ...entering, active: to, saved },
  };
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
  learnNewSkills(kit, next, out);
  // A build guardada aprende as mesmas skills: o tier é da classe, não da build.
  if (hs.saved)
    out.saved = hs.saved.map((b) => {
      if (!b) return null;
      const copy = buildOf(b);
      learnNewSkills(kit, next, copy);
      return copy;
    });
  return { ok: true, skills: out };
}

/** A build zerada no tier: todas as skills do tier no rank 1, nada escolhido, os slots que valem. */
function cleared(
  kit: ClassKit,
  b: Pick<BuildV2, "slots" | "ai" | "burstFree" | "goal" | "gear">,
  tier: Tier,
): BuildV2 {
  const allowed = learnableSkillsV2(kit, tier).map((s) => s.id);
  const ranks: Record<string, number> = {};
  for (const id of allowed) ranks[id] = 1;
  const slots = b.slots.filter((id) => allowed.includes(id));
  for (const id of allowed)
    if (slots.length < MAX_SLOTS && !slots.includes(id)) slots.push(id);
  const ai: BuildV2["ai"] = {};
  for (const [id, c] of Object.entries(b.ai))
    if (allowed.includes(id)) ai[id] = c;
  return {
    ranks,
    forks: {},
    tree: {},
    slots,
    ai,
    ...(b.burstFree ? { burstFree: true } : {}),
    ...(b.goal ? { goal: b.goal } : {}),
    // A build guardada que volta em branco segue com o equipamento dela (D156).
    ...(b.gear ? { gear: { ...b.gear } } : {}),
  };
}

/** A build cabe nas regras do tier e do job: só skills do tier, todas elas, e o gasto dentro dos pontos. */
function buildFits(
  kit: ClassKit,
  job: number,
  tier: Tier,
  b: BuildV2,
  B: Balance,
): boolean {
  const allowed = learnableSkillsV2(kit, tier).map((s) => s.id);
  if (Object.keys(b.ranks).some((id) => !allowed.includes(id))) return false;
  if (allowed.some((id) => !b.ranks[id])) return false;
  if (pointsSpentV2(b, B) > skillPoints(job, B)) return false;
  return !(finalTrack(b) !== null && job < B.cfg.build.finalJob);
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
  let out = hs;
  if (tier !== hs.tier || !buildFits(kit, job, tier, hs, B))
    out = { ...out, ...cleared(kit, hs, tier), tier };
  // As builds guardadas seguem a mesma regra, cada uma por si: a que saiu das regras volta em branco
  // (com os slots e a IA dela); as outras não mudam. As vagas ficam no formato certo: uma por vaga
  // que a classe tem (a guardada numa vaga que ela não tem sai).
  if (hs.saved !== undefined || hs.active !== undefined) {
    const active = activeBuildSlot(hs);
    const count = buildSlotCount(hs);
    let touched = hs.active !== active || hs.saved?.length !== count;
    const saved: (BuildV2 | null)[] = [];
    for (let i = 0; i < count; i++) {
      const b = i === active ? null : (hs.saved?.[i] ?? null);
      if ((hs.saved?.[i] ?? null) !== b) touched = true;
      if (b && !buildFits(kit, job, tier, b, B)) {
        saved.push(cleared(kit, b, tier));
        touched = true;
      } else saved.push(b);
    }
    if (touched) out = { ...out, active, saved };
  }
  return out === hs
    ? { skills: hs, changed: false }
    : { skills: out, changed: true };
}

/**
 * Redistribuir no Mestre: a 1ª é grátis; depois, o ouro fixo (D25). Os slots e a IA ficam. Só a
 * build ativa volta em branco: a guardada fica como está.
 */
export function resetSkillsV2(
  cls: ClassId,
  hs: HeroSkillsV2,
  B: Balance = gameBalance,
): { skills: HeroSkillsV2; cost: number } {
  const kit = KITS_V2[cls];
  const cost = B.respecCost(hs.resets);
  if (!kit) return { skills: { ...hs, resets: hs.resets + 1 }, cost };
  return {
    skills: { ...hs, ...cleared(kit, hs, hs.tier), resets: hs.resets + 1 },
    cost,
  };
}

/** A trilha pelo id, para a tela e para os testes. */
export function trackById(kit: ClassKit, id: string): TrackDef | undefined {
  return kit.tracks.find((t) => t.id === id);
}

/** O estado de uma trilha do herói, com os buracos preenchidos. */
export function trackBuild(hs: BuildV2, id: string): TrackBuild {
  return trackOf(hs, id);
}
