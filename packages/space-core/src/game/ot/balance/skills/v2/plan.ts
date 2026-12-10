import type { ClassId } from "../../content.ts";
import {
  type Balance,
  type Tier,
  balance as gameBalance,
} from "../../formulas.ts";
import { type HeroSkills, MAX_SLOTS } from "../tree.ts";
import {
  type BuildV2,
  type HeroSkillsV2,
  type SpendTargetV2,
  evolvedSlots,
  learnableSkillsV2,
  spendV2,
  trackBuild,
} from "./build.ts";
import { KITS_V2 } from "./index.ts";
import type { BuildPlan, ClassKit, ForkPick, PlanTrack } from "./schema.ts";

/**
 * A build recomendada aplicada a um herói, e a migração do herói antigo (roteiro §4.3).
 *
 * Um plano é uma lista ordenada de compras. Aplicar é comprar na ordem: o que o herói ainda não pode
 * (skill de tier acima, final antes do job 70) é pulado; quando falta ponto para a próxima compra, o
 * plano para e o resto dos pontos fica livre para a escolha seguinte. Assim o mesmo plano serve em
 * qualquer job: no 150 ele gasta tudo, antes disso entrega o começo da mesma build.
 */

/** Como o herói empunha agora. */
export interface WieldNow {
  hands: 1 | 2;
  shield: boolean;
}

/** O herói empunha assim agora? Sem empunhadura pedida, não. */
export function wieldHolds(now: WieldNow, w: BuildPlan["wield"]): boolean {
  return w === "duasMaos" ? now.hands === 2 : w === "escudo" && now.shield;
}

/**
 * A build recomendada do herói: a primeira que pede a empunhadura dele e, quando ela é a de quem
 * usa certas skills (`forSlots`), só se ele tiver alguma nos slots; sem nenhuma, a de grupo. A
 * build de quem usa certas skills nunca vai para quem não as tem só pela empunhadura, e a que não
 * pede empunhadura (as do Padre) vale só pelas skills dos slots. A que também serve a outra
 * empunhadura (`alsoWield`) vai para quem empunha assim, com as skills que tiver.
 *
 * A skill que o jogo pôs no slot livre quando o herói evoluiu não é escolha dele (D120): em quem tem
 * nos slots exatamente as que o jogo deu, só contam as com que ele nasceu. O padre que só evoluiu
 * ganha o Purificar no job 20, e por ele recebia a build de quem previne no lugar da de grupo.
 */
export function planFor(
  kit: ClassKit,
  wield: WieldNow,
  slots: readonly string[] = [],
): BuildPlan {
  const holds = (w: BuildPlan["wield"]) => wieldHolds(wield, w);
  const fits = (p: BuildPlan) =>
    p.wield ? holds(p.wield) : p.forSlots !== undefined;
  const given = evolvedSlots(kit);
  const born = evolvedSlots(kit, 1);
  const untouched =
    slots.length === given.length && slots.every((id) => given.includes(id));
  const marks = untouched ? slots.filter((id) => born.includes(id)) : slots;
  const mine = (p: BuildPlan) =>
    !p.forSlots || p.forSlots.some((id) => marks.includes(id));
  return (
    kit.plans.find((p) => holds(p.alsoWield) || (fits(p) && mine(p))) ??
    kit.plans[0]
  );
}

/** As compras de uma trilha: até a última porta (`head`) e os fundamentais que sobram (`rest`). */
function trackTargets(
  pt: PlanTrack,
  slots: string[],
  B: Balance,
): { head: SpendTargetV2[]; rest: SpendTargetV2[] } {
  const c = B.cfg.build;
  const fundamental = (index: number): SpendTargetV2 => ({
    kind: "fundamental",
    track: pt.track,
    index,
  });
  // Os fundamentais na ordem do plano, um rank por vez.
  const queue = pt.f.flatMap((i) =>
    Array.from({ length: c.fundamentalRanks }, () => i),
  );
  const head: SpendTargetV2[] = [];
  let at = 0;
  let points = 0;
  const gated: { gate: number; cost: number; target: SpendTargetV2 }[] =
    pt.n.map((index) => ({
      gate: c.notableGates[index] ?? Infinity,
      cost: c.notableCost,
      target: { kind: "notavel", track: pt.track, index },
    }));
  if (
    pt.special &&
    !(pt.specialUnlessSlot && slots.includes(pt.specialUnlessSlot)) &&
    !(pt.specialIfSlot && !slots.includes(pt.specialIfSlot))
  )
    gated.push({
      gate: c.specialGate,
      cost: c.specialCost,
      target: { kind: "especial", track: pt.track },
    });
  if (pt.final)
    gated.push({
      gate: c.finalGate,
      cost: c.finalCost,
      target: { kind: "final", track: pt.track },
    });
  gated.sort((a, b) => a.gate - b.gate);
  for (const g of gated) {
    // Fundamentais até a porta abrir.
    while (points < g.gate && at < queue.length) {
      head.push(fundamental(queue[at++]!));
      points++;
    }
    head.push(g.target);
    points += g.cost;
  }
  return { head, rest: queue.slice(at).map(fundamental) };
}

/**
 * As compras do plano, na ordem, para as skills `skills` (as dos slots do herói): o primeiro nó da
 * trilha principal; cada skill até a bifurcação I; a trilha principal até a especialização final;
 * cada skill até a bifurcação II; o resto da principal; as skills no teto; as outras trilhas.
 * Com `skillsFirst`, as skills vão ao teto logo depois do primeiro nó, e as trilhas vêm depois.
 * `prefer` troca a opção de uma bifurcação (a migração usa a mecânica em que o herói tinha mais ups).
 */
export function planTargets(
  plan: BuildPlan,
  skills: string[],
  prefer: BuildV2["forks"] = {},
  B: Balance = gameBalance,
): SpendTargetV2[] {
  const c = B.cfg.build;
  const [first = c.rankMax, second = c.rankMax] = c.forkRanks;
  const pick = (skill: string, fork: 0 | 1): ForkPick =>
    prefer[skill]?.[fork] ?? plan.forks[skill]?.[fork] ?? "a";
  const steps = (from: number, to: number, fork?: 0 | 1): SpendTargetV2[] =>
    skills.flatMap((skill) => [
      ...Array.from(
        { length: Math.max(0, to - from) },
        (): SpendTargetV2 => ({ kind: "rank", skill }),
      ),
      ...(fork === undefined
        ? []
        : [
            {
              kind: "bifurcacao",
              skill,
              fork,
              pick: pick(skill, fork),
            } as SpendTargetV2,
          ]),
    ]);
  const [main, ...others] = plan.tracks.map((t) => trackTargets(t, skills, B));
  if (plan.skillsFirst)
    return [
      ...(main?.head.slice(0, 1) ?? []),
      ...steps(1, first, 0),
      ...steps(first, second, 1),
      ...steps(second, c.rankMax),
      ...(main?.head.slice(1) ?? []),
      ...(main?.rest ?? []),
      ...others.flatMap((t) => [...t.head, ...t.rest]),
    ];
  return [
    ...(main?.head.slice(0, 1) ?? []),
    ...steps(1, first, 0),
    ...(main?.head.slice(1) ?? []),
    ...steps(first, second, 1),
    ...(main?.rest ?? []),
    ...steps(second, c.rankMax),
    ...others.flatMap((t) => [...t.head, ...t.rest]),
  ];
}

/**
 * As compras do plano que o herói ainda não tem e que cabem nos pontos livres dele, na ordem do
 * plano e nas skills dos slots dele. Cada passo do plano é um ponto de chegada ("esta skill no rank
 * 4", "este nó no 3"): o que o herói já tem é pulado, então aplicar duas vezes dá o mesmo que
 * aplicar uma, e quem já gastou por conta própria continua do ponto em que o plano está. Para na
 * primeira compra que os pontos não pagam. Não devolve ponto já gasto: quem quer a build
 * recomendada inteira aplica sobre a build zerada.
 */
export function planPurchases(
  cls: ClassId,
  job: number,
  hs: HeroSkillsV2,
  plan: BuildPlan,
  prefer: BuildV2["forks"] = {},
  B: Balance = gameBalance,
): { skills: HeroSkillsV2; bought: SpendTargetV2[] } {
  let cur = hs;
  const bought: SpendTargetV2[] = [];
  // Onde o plano está em cada rank de skill e em cada nó de número, andando do começo.
  const wantRank = new Map<string, number>();
  const wantNode = new Map<string, number>();
  for (const target of planTargets(plan, hs.slots, prefer, B)) {
    if (target.kind === "rank") {
      const want = (wantRank.get(target.skill) ?? 1) + 1;
      wantRank.set(target.skill, want);
      if ((cur.ranks[target.skill] ?? 0) >= want) continue;
    } else if (target.kind === "fundamental") {
      const key = `${target.track}/${target.index}`;
      const want = (wantNode.get(key) ?? 0) + 1;
      wantNode.set(key, want);
      if ((trackBuild(cur, target.track).f[target.index] ?? 0) >= want)
        continue;
    }
    const r = spendV2(cls, job, cur, target, B);
    if (r.ok) {
      cur = r.skills;
      bought.push(target);
    } else if (r.error === "sem-pontos") break;
  }
  return { skills: cur, bought };
}

/** Gasta os pontos livres do herói pelo plano (ver `planPurchases`). */
export function applyPlan(
  cls: ClassId,
  job: number,
  hs: HeroSkillsV2,
  plan: BuildPlan,
  prefer: BuildV2["forks"] = {},
  B: Balance = gameBalance,
): HeroSkillsV2 {
  return planPurchases(cls, job, hs, plan, prefer, B).skills;
}

/** A build zerada no tier, com os slots pedidos primeiro e o resto na ordem da ficha. */
function blank(kit: ClassKit, tier: Tier, wanted: string[]): HeroSkillsV2 {
  const allowed = learnableSkillsV2(kit, tier).map((s) => s.id);
  const ranks: Record<string, number> = {};
  for (const id of allowed) ranks[id] = 1;
  const slots: string[] = [];
  for (const id of [...wanted, ...allowed])
    if (slots.length < MAX_SLOTS && allowed.includes(id) && !slots.includes(id))
      slots.push(id);
  return { v: 2, tier, ranks, forks: {}, tree: {}, slots, ai: {}, resets: 0 };
}

/**
 * A build recomendada pronta para um job: o tier que o job dá, os slots do plano e os pontos gastos
 * na ordem dele. É a build de referência da calibragem e a que a tela oferece.
 */
export function planBuild(
  cls: ClassId,
  job: number,
  plan: BuildPlan,
  B: Balance = gameBalance,
): HeroSkillsV2 {
  const kit = KITS_V2[cls];
  if (!kit) throw new Error(`build nova sem kit para a classe ${cls}`);
  const base = blank(kit, B.tierFor(job), plan.slots);
  return applyPlan(cls, job, base, plan, {}, B);
}

/** A opção de cada bifurcação que tem o nome de uma mecânica antiga: vence a que tinha mais ups. */
function preferFromV1(kit: ClassKit, v1: HeroSkills): BuildV2["forks"] {
  const out: BuildV2["forks"] = {};
  for (const s of kit.skills) {
    const ups = v1.builds[s.id]?.mechanics ?? {};
    const picks = s.forks.map((f): ForkPick | null => {
      const a = ups[f.a.id] ?? 0;
      const b = ups[f.b.id] ?? 0;
      return a > b ? "a" : b > a ? "b" : null;
    });
    if (picks.some((p) => p !== null)) out[s.id] = picks;
  }
  return out;
}

/**
 * O herói da build antiga na build nova (roteiro §4.3). Todos os pontos voltam e são gastos pela
 * build recomendada da empunhadura dele, nas skills dos slots que ele já usava; onde uma opção de
 * bifurcação tem o nome de uma mecânica antiga, vale a que ele tinha mais evoluída. A IA que ele
 * escolheu fica. A redistribuição grátis volta para todos (`resets: 0`).
 *
 * `null` se a classe ainda não virou.
 */
export function migrateSkillsV1(
  cls: ClassId,
  job: number,
  v1: HeroSkills,
  wield: WieldNow,
  B: Balance = gameBalance,
): HeroSkillsV2 | null {
  const kit = KITS_V2[cls];
  if (!kit) return null;
  const tier = Math.min(v1.tier, B.tierFor(job)) as Tier;
  const plan = planFor(kit, wield, v1.slots);
  const base = blank(kit, tier, [...v1.slots, ...plan.slots]);
  for (const [id, conditions] of Object.entries(v1.ai))
    if (base.ranks[id]) base.ai[id] = conditions;
  return applyPlan(cls, job, base, plan, preferFromV1(kit, v1), B);
}
