import assert from "node:assert/strict";
import test from "node:test";

import { type ClassId, CLASSES, CLASS_IDS } from "../content.ts";
import type { BalanceHero } from "../equipment.ts";
import { heroFighter } from "../fighter.ts";
import { reference as R } from "../reference.ts";
import { ENGINE_VERSION } from "../run/simulate.ts";
import { encounters as E, referenceSkills } from "../sim/encounters.ts";
import { fight } from "./fight.ts";
import type {
  EnemyInput,
  FightResult,
  FighterInput,
  HeroCarry,
  SkillDef,
} from "./types.ts";

/**
 * D76 (02/12/2026): o traço do mago é o Véu de Mana. 10% de cada golpe que ele sofre sai da mana em
 * vez da vida, 1 de mana por ponto de dano, enquanto a mana estiver acima de 30%. Com o Escudo de Mana
 * ativo vale o maior dos dois. O dano do mago não muda (a tabela de monstros é calibrada por ele).
 */

const L = 150;
const VEIL = { pct: 0.1, floor: 0.3 };

const near = (a: number, b: number, tol: number, msg: string) =>
  assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} (esperado ${b} ± ${tol})`);

const refHero = (cls: ClassId): BalanceHero =>
  structuredClone(R.referenceBalanceHero(cls, L));
const refSkills = (cls: ClassId) => {
  const ref = R.referenceHero(cls, L);
  return referenceSkills(cls, ref.tier, ref.job, false);
};
const mage = (): FighterInput =>
  heroFighter(refHero("mago"), refSkills("mago"));

/** O mago de referência só apanhando: sem skills, sem poção e sem regeneração de vida. */
function target(skills: SkillDef[] = []): FighterInput {
  const f = mage();
  return {
    ...f,
    skills,
    stats: { ...f.stats, hpRegenPct: 0 },
    potions: { hp: f.potions.hp, mp: f.potions.mp, stock: 0 },
  };
}
/** O mesmo lutador sem o traço. */
function bare(f: FighterInput): FighterInput {
  const g = { ...f };
  delete g.manaGuard;
  return g;
}

/** Golpe mágico (não esquiva nem bloqueia): no modo esperado todo golpe entra inteiro. */
const brute = (autoRaw: number, attacksPerSecond = 1): EnemyInput => ({
  archetype: "lacaio",
  level: L,
  hp: 1e15,
  autoRaw,
  attacksPerSecond,
  magicAuto: true,
});
const carry = (f: FighterInput, mpPct: number): HeroCarry => ({
  hp: f.stats.hp,
  mp: f.stats.mp * mpPct,
  alive: true,
  pots: 0,
  cooldowns: {},
  revived: false,
  cheatedDeath: false,
});
const duel = (
  f: FighterInput,
  foe: EnemyInput,
  mpPct = 1,
  maxSeconds = 10,
): FightResult =>
  fight([f], [foe], {
    maxSeconds,
    mode: "esperado",
    carry: [carry(f, mpPct)],
  });
const lost = (r: FightResult, f: FighterInput) =>
  (1 - r.heroes[0]!.hpPct) * f.stats.hp;
const mana = (r: FightResult) => r.heroes[0]!.carry.mp;

test("o Véu de Mana é o traço do mago e só dele", () => {
  assert.equal(CLASSES.mago.trait.id, "veu-de-mana");
  assert.equal(CLASSES.mago.trait.manaGuard, VEIL.pct);
  assert.equal(CLASSES.mago.trait.manaGuardFloor, VEIL.floor);
  for (const cls of CLASS_IDS) {
    const f = heroFighter(refHero(cls), refSkills(cls));
    if (cls === "mago") assert.deepEqual(f.manaGuard, VEIL);
    else assert.equal(f.manaGuard, undefined, cls);
  }
  // O lutador do gabarito (calibragem, relatório) leva o mesmo traço.
  assert.deepEqual(E.fighter("mago", L).manaGuard, VEIL);
  assert.equal(E.fighter("padre", L).manaGuard, undefined);
  assert.equal(ENGINE_VERSION, 31);
});

test("10% de cada golpe sai da mana, 1 de mana por ponto de dano", () => {
  const f = target();
  const foe = brute(f.stats.hp * 0.08);
  // Mana a 60%: longe do teto (a regeneração não esconde o gasto) e longe do piso.
  const off = duel(bare(f), foe, 0.6);
  const on = duel(f, foe, 0.6);
  assert.ok(off.heroes[0]!.alive && on.heroes[0]!.alive, "o mago morreu");
  assert.ok(lost(off, f) > f.stats.hp * 0.2, "o golpe de teste não doeu");
  near(lost(on, f) / lost(off, f), 1 - VEIL.pct, 1e-9, "vida perdida");
  near(mana(off) - mana(on), lost(off, f) - lost(on, f), 1e-6, "mana paga");
});

test("abaixo do piso de 30% de mana o véu não paga nada", () => {
  const f = target();
  const foe = brute(f.stats.hp * 0.08);
  const off = duel(bare(f), foe, 0.1);
  const on = duel(f, foe, 0.1);
  near(lost(on, f), lost(off, f), 1e-9, "vida perdida");
  near(mana(on), mana(off), 1e-9, "mana");
});

test("o véu não leva a mana abaixo do piso", () => {
  const f = target();
  // Vida de sobra e golpes que pediriam meia barra de mana cada: o véu gasta só o que está acima do
  // piso e depois só o que a regeneração devolve.
  const tank: FighterInput = {
    ...f,
    stats: { ...f.stats, hp: f.stats.mp * 1000 },
  };
  const r = duel(tank, brute(f.stats.mp * 20), 0.32);
  const floor = VEIL.floor * f.stats.mp;
  assert.ok(mana(r) >= floor - 1e-6, `mana ${mana(r)} abaixo do piso ${floor}`);
  assert.ok(mana(r) < f.stats.mp * 0.32, "o véu não gastou a mana acima do piso");
});

test("com o Escudo de Mana ativo vale o maior dos dois, não a soma", () => {
  const shield: SkillDef = {
    id: "escudo-de-teste",
    name: "escudo-de-teste",
    cooldownMs: 600_000,
    manaPct: 0,
    condition: { kind: "sempre" },
    effects: [{ type: "escudoDeMana", pct: 0.4, durationMs: 600_000 }],
  };
  const f = target([shield]);
  const naked = target();
  // Um golpe a cada 4 s. O monstro bate antes de o mago lançar o escudo, então a conta é só dos
  // golpes depois do 1º segundo (a luta de 16 s menos a de 1 s), todos já com o escudo de pé.
  const foe = brute(f.stats.hp * 0.15, 0.25);
  const late = (x: FighterInput) => {
    const short = duel(x, foe, 1, 1);
    const long = duel(x, foe, 1, 16);
    assert.ok(long.heroes[0]!.alive, "o mago morreu");
    return {
      hp: lost(long, x) - lost(short, x),
      mp: mana(short) - mana(long),
    };
  };
  const plain = late(bare(naked));
  const off = late(bare(f));
  const on = late(f);
  assert.ok(plain.hp > f.stats.hp * 0.2, "o golpe de teste não doeu");
  near(off.hp / plain.hp, 0.6, 1e-9, "só o escudo paga 40%");
  near(on.hp, off.hp, 1e-9, "escudo + véu na vida");
  near(on.mp, off.mp, 1e-6, "escudo + véu na mana");
});

test("o véu não mexe no dano do mago", () => {
  const dummy: EnemyInput = {
    archetype: "chefe",
    level: L,
    hp: 1e15,
    autoRaw: 0,
    attacksPerSecond: 0.5,
  };
  const dps = (f: FighterInput) =>
    fight([f], [dummy], { maxSeconds: 60, mode: "esperado" }).damage;
  assert.equal(dps(mage()), dps(bare(mage())));
});
