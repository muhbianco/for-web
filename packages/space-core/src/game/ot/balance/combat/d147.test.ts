import assert from "node:assert/strict";
import test from "node:test";

import type { ClassId } from "../content.ts";
import type { Equipment, ItemInstance } from "../equipment.ts";
import { heroFighter } from "../fighter.ts";
import { balance as B } from "../formulas.ts";
import { rulePerks } from "../items/perks.ts";
import { reference as R } from "../reference.ts";
import { encounters as E } from "../sim/encounters.ts";
import { KITS_V2 } from "../skills/v2/index.ts";
import { planBuild } from "../skills/v2/plan.ts";
import { fight } from "./fight.ts";
import type { EnemyInput, FighterInput, SkillDef } from "./types.ts";

// D147: o perk de Elo, o segundo tipo novo de perk. A skill que dispara faz também um pedaço de
// outra. Aqui, a luta: o escudo que não troca um maior (a única regra nova do motor) e o que cada
// Elo muda numa luta de verdade, na build recomendada que o usa.

const L = 300;

// ---------------------------------------------------------------- o escudo que não troca um maior

/** O lutador de referência só com as skills dadas, sem talentos e sem regeneração de vida. */
const bare = (skills: SkillDef[]): FighterInput => {
  const ref = E.fighter("paladino", L);
  const f: FighterInput = {
    ...ref,
    stats: { ...ref.stats, hpRegenPct: 0 },
    skills,
  };
  delete f.talents;
  delete f.resource;
  return f;
};
const shield = (
  id: string,
  pctMaxHp: number,
  cooldownMs: number,
  keep: boolean,
  durationMs = 30_000,
): SkillDef => ({
  id,
  name: id,
  cooldownMs,
  manaPct: 0,
  condition: { kind: "sempre" },
  effects: [
    {
      type: "escudo",
      target: "proprio",
      pctMaxHp,
      durationMs,
      ...(keep ? { keep: true } : {}),
    },
  ],
});
/** Um chefe que só conjura, uma vez, no segundo 8: um golpe maior que qualquer escudo do teste. */
const caster = (f: FighterInput): EnemyInput => ({
  archetype: "chefe",
  level: L,
  hp: 1e15,
  autoRaw: 1,
  attacksPerSecond: 0.001,
  conjure: { everySeconds: 8, castSeconds: 2, raw: f.stats.hp * 5 },
});
/** Quanto o escudo segurou do golpe do segundo 8 (a vida não chega a zero: o herói é de teste). */
const absorbedBy = (skills: SkillDef[]): number => {
  const f = bare(skills);
  const big: FighterInput = {
    ...f,
    stats: { ...f.stats, hp: f.stats.hp * 1000 },
  };
  const r = fight(
    [big],
    [caster(big)],
    { maxSeconds: 10, mode: "esperado" },
    B,
  );
  return r.heroes[0]!.absorbed / big.stats.hp;
};
const near = (actual: number, expected: number, what: string) =>
  assert.ok(
    Math.abs(actual - expected) <= 0.02 * expected,
    `${what}: ${actual} contra ${expected}`,
  );

test("D147 e D154: nenhum escudo de skill entra no lugar de um maior que ainda vale", () => {
  // Um escudo grande na abertura e um pequeno a cada 2 s: o golpe do segundo 8 acha o grande.
  near(
    absorbedBy([
      shield("grande", 0.3, 60_000, false),
      shield("pequeno", 0.05, 2000, true),
    ]),
    0.3,
    "com keep, o grande fica",
  );
  // D154: sem o campo também. Até o motor 53 o pequeno trocava o grande, e o golpe achava 5%.
  near(
    absorbedBy([
      shield("grande", 0.3, 60_000, false),
      shield("pequeno", 0.05, 2000, false),
    ]),
    0.3,
    "sem keep, o grande também fica",
  );
  // O maior entra sobre o menor, com ou sem o campo.
  near(
    absorbedBy([
      shield("pequeno", 0.05, 60_000, false),
      shield("grande", 0.3, 60_000, false),
    ]),
    0.3,
    "o maior sem keep entra sobre o menor",
  );
  // O igual: um escudo de 6 s lançado de novo aos 5,5 s. Sem o campo ele troca e renova o tempo, e o
  // golpe acha o escudo; o de Elo não entra sobre um igual, o primeiro vence aos 6 s e o golpe passa.
  near(
    absorbedBy([shield("igual", 0.05, 5500, false, 6000)]),
    0.05,
    "o igual sem keep renova o tempo",
  );
  assert.equal(
    absorbedBy([shield("igual", 0.05, 5500, true, 6000)]),
    0,
    "o igual com keep não renova",
  );
  // O `keep` só segura contra um maior: sem escudo nenhum ele entra, e sobre um menor também.
  near(absorbedBy([shield("pequeno", 0.05, 2000, true)]), 0.05, "sozinho");
  near(
    absorbedBy([
      shield("pequeno", 0.05, 60_000, false),
      shield("grande", 0.3, 60_000, true),
    ]),
    0.3,
    "o maior com keep entra sobre o menor",
  );
});

// ---------------------------------------------------------------- os nove Elos na luta

const item = (slot: string, cls: ClassId, on: boolean): ItemInstance =>
  ({
    slot,
    ilvl: L,
    rarity: "lendario",
    refine: 0,
    affixes: [],
    perks: on
      ? rulePerks(cls, "elo").map((skill) => ({ skill, value: 1, v: 2 }))
      : [],
  }) as never;
/** O herói de referência na build recomendada `plan`, com o Elo da classe no anel ou sem ele. */
const fighter = (cls: ClassId, plan: string, on: boolean): FighterInput => {
  const h = R.referenceBalanceHero(cls, L);
  const p = KITS_V2[cls]!.plans.find((x) => x.id === plan);
  assert.ok(p, plan);
  const hs = planBuild(cls, B.jobForLevel(L), p, B);
  const equipment = {
    ...h.equipment,
    anel: item("anel", cls, on),
  } as Equipment;
  return heroFighter({ ...h, equipment }, hs, {}, B, R);
};
/** Um minuto contra um chefe que bate uma vez por segundo, no modo esperado. */
const duel = (f: FighterInput) =>
  fight(
    [f],
    [
      {
        archetype: "chefe",
        level: L,
        hp: 1e15,
        autoRaw: f.stats.hp * 0.08,
        attacksPerSecond: 1,
      },
    ],
    { maxSeconds: 60, mode: "esperado" },
    B,
  ).heroes[0]!;
const pair = (cls: ClassId, plan: string) =>
  [duel(fighter(cls, plan, false)), duel(fighter(cls, plan, true))] as const;

test("D147: os Elos de dano somam dano na build que usa a skill", () => {
  for (const [cls, plan] of [
    // Resposta de Ferro: o bloqueio durante a Muralha devolve golpe.
    ["guerreiro", "bastiao-de-masmorra"],
    // Raiz Brava: as Raízes deixam o dano contínuo dos Espinhos.
    ["druida", "espinheiro-solo"],
    // Gatilho Ácido: o Frasco catalisa os DoTs do alvo.
    ["alquimista", "corrosivo"],
    // Choque Térmico: o Meteoro em alvo Gelado.
    ["mago", "criomante-solo"],
    // Chuva Certeira: a janela de crítico depois da Chuva.
    ["cacador", "batedor"],
    // Veia Aberta: o Estripar rompe os venenos.
    ["assassino", "envenenador"],
  ] as const) {
    const [a, b] = pair(cls, plan);
    assert.ok(
      b.damage > a.damage * 1.005,
      `${plan}: ${a.damage} -> ${b.damage}`,
    );
    // No herói de referência do nível 300 o número fixo do Elo pesa mais que no do topo (a régua
    // dos 6% é a do topo, com os perks de número no teto): aqui o teto é folgado.
    assert.ok(
      b.damage < a.damage * 1.12,
      `${plan}: ${a.damage} -> ${b.damage}`,
    );
    // No druida a Colheita sai em outra hora com um efeito a mais para colher: o resto da
    // rotação anda junto e o que ele sofre muda um pouco.
    if (cls !== "druida") assert.equal(b.taken, a.taken, plan);
  }
});

test("D147: os Elos de guarda fazem o herói sofrer menos", () => {
  // Fé que Guarda: o Juiz de duas mãos passa a ter escudo, e o escudo gasto devolve Fé.
  const [j0, j1] = pair("paladino", "juiz-solo");
  assert.equal(j0.absorbed, 0);
  assert.ok(j1.absorbed > 0 && j1.taken < j0.taken, "juiz-solo");
  assert.ok(j1.damage > j0.damage, "a Fé do escudo gasto vira Julgamento");
  // No Juiz de Escudo o Escudo da Fé do slot é maior: o Elo completa, não troca.
  const [e0, e1] = pair("paladino", "juiz-de-escudo");
  assert.ok(e1.absorbed > e0.absorbed && e1.taken < e0.taken, "juiz-de-escudo");
  // Abrigo da Luz: sozinho, o aliado com menos vida é o próprio padre.
  const [p0, p1] = pair("padre", "inquisidor-solo");
  assert.ok(p1.absorbed > p0.absorbed && p1.taken < p0.taken, "inquisidor");
  assert.equal(p1.damage, p0.damage);
  // Palma Serena: a dívida do Dano Adiado cai a cada Palma.
  const [m0, m1] = pair("monge", "montanha");
  assert.ok(m1.taken < m0.taken, "montanha");
  assert.equal(m1.damage, m0.damage);
});

test("D147: o Elo não muda nada na build que não usa a ligação", () => {
  // O Piromante não tem como deixar Gelado; o Vendaval não tem dívida do Dano Adiado para apagar;
  // o Bosque não leva as Raízes.
  for (const [cls, plan] of [
    ["mago", "piromante"],
    ["monge", "vendaval-solo"],
    ["cacador", "atirador-de-elite"],
    ["druida", "bosque"],
    ["guerreiro", "berserker-solo"],
  ] as const) {
    const [a, b] = pair(cls, plan);
    assert.deepEqual(b, a, plan);
  }
});
