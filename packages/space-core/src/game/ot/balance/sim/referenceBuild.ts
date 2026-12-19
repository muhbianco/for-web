import {
  type ClassId,
  type FamilyId,
  type OffhandId,
  CLASSES,
  FAMILIES,
} from "../content.ts";
import type { FighterInput } from "../combat/types.ts";
import type { BalanceHero } from "../equipment.ts";
import { type Balance, balance as gameBalance } from "../formulas.ts";
import {
  type Reference,
  type ReferenceOptions,
  reference as gameReference,
} from "../reference.ts";
import type { HeroSkillsV2 } from "../skills/v2/build.ts";
import { KITS_V2 } from "../skills/v2/index.ts";
import { planBuild } from "../skills/v2/plan.ts";
import type { BuildPlan } from "../skills/v2/schema.ts";

/**
 * O herói de referência da calibragem na build nova (D91): a build recomendada de cada classe, com a
 * arma em que ela foi medida. É ele quem mede os monstros (monsters/generate.ts) e o aperto de cada DG
 * (scripts/gen-edge.ts, sim/calibration.ts). O equipamento segue o do perfil (reference.ts): a mesma
 * raridade, refino e afixos da classe; só a arma e a mão secundária são as da build.
 */

/** "grupo": Masmorra, Região e Caçada em grupo. "solo": o herói sozinho na Caçada. */
export type ReferenceRole = "grupo" | "solo";

/**
 * A build de cada classe em cada papel. A de grupo é a primeira do kit (schema.ts: "a primeira é a de
 * grupo"); a solo é a que o kit aponta (`ClassKit.solo`) e, no guerreiro e no paladino, a de duas mãos
 * feita para caçar sozinho. Escrita por extenso para a calibragem não mudar em silêncio quando um kit
 * ganha ou reordena builds (referenceBuild.test.ts confere os ids).
 */
export const REFERENCE_PLANS: Record<ReferenceRole, Record<ClassId, string>> = {
  grupo: {
    guerreiro: "bastiao-de-masmorra",
    paladino: "egide-de-regiao",
    padre: "luz-de-masmorra",
    druida: "bosque",
    mago: "arcanista",
    cacador: "batedor",
    assassino: "envenenador",
    monge: "montanha",
    alquimista: "boticario",
  },
  solo: {
    guerreiro: "berserker-solo",
    paladino: "juiz-solo",
    padre: "inquisidor-solo",
    druida: "espinheiro-solo",
    mago: "criomante-solo",
    cacador: "armadilheiro-solo",
    assassino: "duelista-solo",
    monge: "vendaval-solo",
    alquimista: "bombardeiro-solo",
  },
};

/**
 * O tamanho da poção de vida que o herói de referência leva no cinto. O alquimista arremessa a dele
 * (o Tônico), e a grande é a que rende: cada frasco leva o triplo. Os outros levam a pequena.
 */
export const REFERENCE_BELT: Partial<
  Record<ClassId, keyof Balance["cfg"]["potions"]["sizes"]>
> = {
  alquimista: "grande",
};

/**
 * As poções do herói de referência na luta: 100 no estoque, a de vida no tamanho do cinto dele.
 * Com `base`, o valor da poção pequena vem de quem chama (o relatório que mexe nela).
 *
 * D138 (19/12/2026): o estoque é um só, de 100, e fica assim. Ele é o fôlego do grupo de um só
 * curandeiro: o gerador do aperto busca o golpe sem Cataclismo, e o que encerra a luta do trio abaixo
 * do limite é a poção de mana do padre acabar (ele bebe umas 0,6 por segundo, e 2 a 4 de vida na
 * corrida inteira). Medido sem gravar tabela: com dois estoques de 100, como o herói de verdade, o
 * padre segue sem mana em 355 de 400 corridas das Masmorras 160 a 190; com 100 de vida e 200 de mana
 * o gerador sobe o golpe das Masmorras 410 a 490 em 11% a 41% e a luta do trio com o chefe vai até
 * 425 s (com o estoque de hoje, até 300 s). Antes de mexer aqui, ler o D138 em `99-lacunas.md`.
 */
export function referencePotions(
  cls: ClassId,
  level: number,
  B: Balance = gameBalance,
  R: Pick<Reference, "potionHp" | "potionMp"> = gameReference,
  base?: { hp: number; mp: number },
): FighterInput["potions"] {
  const pot = base ?? { hp: R.potionHp(level), mp: R.potionMp(level) };
  const size = REFERENCE_BELT[cls];
  if (!size) return { ...pot, stock: 100 };
  const z = B.cfg.potions.sizes[size];
  return {
    hp: pot.hp * z.mult,
    mp: pot.mp,
    stock: 100,
    hpCooldownMs: z.cooldownMs,
  };
}

/** A build recomendada da classe com este id. */
export function planById(cls: ClassId, id: string): BuildPlan {
  const kit = KITS_V2[cls];
  if (!kit) throw new Error(`build nova sem kit para a classe ${cls}`);
  const plan = kit.plans.find((p) => p.id === id);
  if (!plan) throw new Error(`a classe ${cls} não tem a build ${id}`);
  return plan;
}

export function referencePlan(cls: ClassId, role: ReferenceRole): BuildPlan {
  return planById(cls, REFERENCE_PLANS[role][cls]);
}

/**
 * O que a build veste: a arma dela (sem o campo, a de referência da classe) e a mão secundária que
 * a empunhadura pede. Aljava com arma de distância; escudo quando a build pede escudo; nada com arma de
 * duas mãos; focus com a mágica de uma mão; no resto, a da classe quando a arma é a de referência.
 */
export function referenceGear(
  cls: ClassId,
  plan: BuildPlan,
): { weapon: FamilyId; offhand: OffhandId | null } {
  const c = CLASSES[cls];
  const weapon = plan.family ?? c.referenceWeapon;
  const fam = FAMILIES[weapon];
  const can = (o: OffhandId) => c.offhands.includes(o);
  let offhand: OffhandId | null;
  if (fam.kind === "ranged") offhand = can("aljava") ? "aljava" : null;
  else if (plan.wield === "escudo") offhand = "escudo";
  else if (fam.hands === 2) offhand = null;
  else if (fam.kind === "magic") offhand = can("focus") ? "focus" : null;
  else offhand = weapon === c.referenceWeapon ? c.referenceOffhand : null;
  return { weapon, offhand };
}

export interface ReferenceBuild {
  hero: BalanceHero;
  skills: HeroSkillsV2;
  plan: BuildPlan;
}

/**
 * O herói de referência do nível com a build do papel (ou, com o id de uma build recomendada, com
 * ela: é como a matriz mede todas): o equipamento do perfil de `R` (referência ou limite) com a arma
 * da build, e os pontos do job gastos na ordem do plano. Com `shuffled`, os slots ficam na ordem da
 * ficha no lugar dos da build (o degrau "kit fora do meta" do relatório).
 */
export function referenceBuild(
  cls: ClassId,
  level: number,
  role: ReferenceRole | { plan: string },
  B: Balance = gameBalance,
  R: Reference = gameReference,
  ref: ReferenceOptions = {},
  shuffled = false,
): ReferenceBuild {
  const plan =
    typeof role === "string"
      ? referencePlan(cls, role)
      : planById(cls, role.plan);
  const hero = R.referenceBalanceHero(cls, level, {
    ...ref,
    ...referenceGear(cls, plan),
  });
  const skills = planBuild(
    cls,
    hero.job,
    shuffled ? { ...plan, slots: [] } : plan,
    B,
  );
  return { hero, skills, plan };
}
