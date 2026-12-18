import assert from "node:assert/strict";
import test from "node:test";

import { BALANCE } from "../config.ts";
import { createBalance } from "../formulas.ts";
import { encounters as E } from "../sim/encounters.ts";
import { fight } from "./fight.ts";
import type {
  Condition,
  EnemyInput,
  FighterInput,
  FightResult,
  HeroCarry,
  SkillDef,
} from "./types.ts";

// D135: a cura se prepara para o Golpe Pesado do chefe, que tem hora certa. Nos últimos segundos, o
// tanque que o golpe deixaria quase sem vida passa à frente do aliado em emergência (ligada). E a
// cura contínua conta com o golpe que cai enquanto ela dura (pronta e desligada no config: muda o
// aperto da Região; os testes dela ligam a chave). Cada teste compara com a cura como era até o
// motor 49.

const L = 100;
/** De quanto em quanto tempo o chefe do teste dá o Golpe Pesado (o primeiro cai neste segundo). */
const EVERY = 15;
/** O Golpe Pesado em golpes básicos: o básico do chefe do teste mal arranha. */
const MULT = 50;
const GUARD = BALANCE.skills.healBusterGuardSeconds;

const variant = (hot: boolean, guardSeconds: number) => {
  const cfg = structuredClone(BALANCE);
  cfg.skills.healHotBracesBuster = hot;
  cfg.skills.healBusterGuardSeconds = guardSeconds;
  return createBalance(cfg);
};
/** As duas metades desligadas: a cura como era até o motor 49. */
const OLD = variant(false, 0);
/** A cura contínua adiantada ligada (no config ela está desligada). */
const HOT_ON = variant(true, GUARD);

/** O lutador de referência só com as skills dadas, sem talentos e sem regeneração de vida. */
const bare = (cls: FighterInput["cls"], skills: SkillDef[] = []) => {
  const ref = E.fighter(cls, L);
  const f: FighterInput = {
    ...ref,
    stats: { ...ref.stats, hpRegenPct: 0 },
    skills,
  };
  delete f.talents;
  return f;
};
/**
 * Um chefe que só dá o Golpe Pesado: o básico sai uma vez, na abertura, e não volta na luta. É esse
 * básico (1/50 do golpe) que deixa o tanque com um arranhão, pouco demais para a cura render.
 */
const boss = (raw: number): EnemyInput => ({
  archetype: "chefe",
  level: L,
  hp: 1e15,
  autoRaw: raw,
  attacksPerSecond: 0.001,
  buster: { everySeconds: EVERY, mult: MULT },
});
const at = (f: FighterInput, hpPct: number): HeroCarry => ({
  hp: f.stats.hp * hpPct,
  mp: f.stats.mp,
  alive: true,
  pots: 0,
  cooldowns: {},
  revived: false,
  cheatedDeath: false,
});
const go = (
  party: FighterInput[],
  raw: number,
  carry: (HeroCarry | undefined)[] = [],
  B = createBalance(BALANCE),
) =>
  fight(
    party,
    [boss(raw)],
    { maxSeconds: EVERY + 5, mode: "esperado", record: true, carry },
    B,
  );

/** O básico bruto que faz o Golpe Pesado tirar `pct` da vida do tanque (medido numa luta dele só). */
const rawFor = (tank: FighterInput, pct: number): number => {
  const probe = 100;
  const r = go([tank], probe, [at(tank, 1)], OLD);
  const hit = r.frames![EVERY - 1]!.h[0]! - r.frames![EVERY + 1]!.h[0]!;
  assert.ok(hit > 0, "o Golpe Pesado de prova não caiu");
  return (probe * pct * tank.stats.hp) / hit;
};

/** O segundo (o quadro) em que o herói `a` soltou a skill pela primeira vez; -1 se não soltou. */
const firstCast = (r: FightResult, a: number, skill: string): number =>
  r.frames!.findIndex((f) =>
    f.e.some(
      (e) => e.k === "lanca" && e.a === a && (e as { s?: string }).s === skill,
    ),
  );
/** A cura que `to` recebeu nos quadros de `from` até antes de `until`. */
const healedIn = (r: FightResult, to: number, from: number, until: number) =>
  r
    .frames!.slice(from, until)
    .flatMap((f) => f.e)
    .reduce(
      (n, e) => n + (e.k === "magia" && e.cura && e.b === to ? e.v : 0),
      0,
    );

const NEEDS: Condition = { kind: "precisaCura" };
/** Uma cura contínua de 10 s que vale 20% da vida de quem recebe. */
const HOT: SkillDef = {
  id: "seiva",
  name: "seiva",
  cooldownMs: 2000,
  manaPct: 0,
  condition: NEEDS,
  effects: [
    {
      type: "hot",
      target: "aliado",
      pctMaxHpPerSec: 0.02,
      durationMs: 10000,
    },
  ],
};
/** Uma cura pequena (2% da vida de quem recebe): quem está em emergência segue nela a luta toda. */
const heal = (condition: Condition = NEEDS, pctMaxHp = 0.02): SkillDef => ({
  id: "prece",
  name: "prece",
  cooldownMs: 2000,
  manaPct: 0,
  condition,
  effects: [{ type: "cura", target: "aliado", pctMaxHp }],
});

test("D135: com a chave ligada, a cura contínua vai no tanque antes do Golpe Pesado que cai enquanto ela dura", () => {
  const tank = bare("guerreiro");
  const druid = bare("druida", [HOT]);
  const raw = rawFor(tank, 0.4);
  // O tanque só tem o arranhão do básico da abertura: a cura não rende nele (D25).
  const before = go([tank, druid], raw, [], OLD);
  const first = firstCast(before, 1, HOT.id);
  assert.ok(
    first >= EVERY - 1,
    `desligada, a cura devia esperar o golpe abrir a ferida (saiu no ${first})`,
  );
  // Ligada: a cura dura 10 s, então sai quando faltam 10 s para o golpe, com o tanque inteiro.
  const now = go([tank, druid], raw, [], HOT_ON);
  const cast = firstCast(now, 1, HOT.id);
  assert.ok(
    cast >= EVERY - 11 && cast <= EVERY - 9,
    `a cura contínua devia sair 10 s antes do golpe (saiu no ${cast})`,
  );
});

test("D135: com a chave ligada, a cura contínua só se adianta em quem o chefe mira", () => {
  const tank = bare("guerreiro");
  // Pelo MATQ, a cura vale o mesmo em qualquer um; e sem a vez do tanque vai em quem ela rende
  // mais (no empate, em quem tem menos vida).
  const druid = bare("druida", [
    {
      ...HOT,
      condition: { kind: "precisaCura", anyone: true },
      effects: [
        {
          type: "hot",
          target: "aliado",
          coefMatkPerSec: 0.05,
          durationMs: 10000,
        },
      ],
    },
  ]);
  const mage = bare("mago");
  const raw = rawFor(tank, 0.4);
  // Só o mago tem vida faltando (pouca, a cura não rende nele), e o golpe não é para ele: se a
  // conta do golpe valesse para qualquer um, a cura cairia nele.
  const r = go(
    [tank, druid, mage],
    raw,
    [undefined, undefined, at(mage, 0.98)],
    HOT_ON,
  );
  const cast = firstCast(r, 1, HOT.id);
  assert.ok(cast >= EVERY - 11 && cast <= EVERY - 9, `saiu no ${cast}`);
  assert.equal(healedIn(r, 2, 0, EVERY), 0, "a cura não devia ir no mago");
});

test("D135: perto do Golpe Pesado, o tanque que ele deixaria quase sem vida passa à frente da emergência", () => {
  const tank = bare("guerreiro");
  const priest = bare("padre", [heal()]);
  const mage = bare("mago");
  // O golpe tira metade da vida do tanque, que está com 60%: sobrariam 10%.
  const raw = rawFor(tank, 0.5);
  const carry = [at(tank, 0.6), undefined, at(mage, 0.2)];
  const party = [tank, priest, mage];
  // Desligada: o mago está em emergência e leva toda a cura até o golpe cair.
  const before = go(party, raw, carry, OLD);
  assert.equal(healedIn(before, 0, 0, EVERY), 0, "desligada, nada no tanque");
  assert.ok(healedIn(before, 2, 0, EVERY) > 0);
  // Ligada: fora da janela nada muda; dentro dela a cura vai no tanque.
  const now = go(party, raw, carry);
  assert.equal(
    healedIn(now, 0, 0, EVERY - GUARD - 1),
    0,
    "antes da janela, o tanque não passa à frente",
  );
  assert.ok(healedIn(now, 2, 0, EVERY - GUARD - 1) > 0);
  assert.ok(
    healedIn(now, 0, EVERY - GUARD - 1, EVERY) > 0,
    "na janela, a cura devia ir no tanque",
  );
});

test("D135: o tanque que aguenta o golpe com folga não tira a cura da emergência", () => {
  const tank = bare("guerreiro");
  const priest = bare("padre", [heal()]);
  const mage = bare("mago");
  // O golpe tira 20% da vida do tanque, que está com 60%: sobram 40%, acima da margem.
  const raw = rawFor(tank, 0.2);
  const r = go([tank, priest, mage], raw, [
    at(tank, 0.6),
    undefined,
    at(mage, 0.2),
  ]);
  assert.equal(healedIn(r, 0, 0, EVERY), 0);
  assert.ok(healedIn(r, 2, 0, EVERY) > 0);
});

test("D135: com os dois em emergência grave, vai primeiro quem ficaria pior", () => {
  const tank = bare("guerreiro");
  const priest = bare("padre", [heal(NEEDS, 0.005)]);
  const mage = bare("mago");
  // Sobrariam 10% ao tanque; o mago está com 1% e a cura (0,5% por vez) não o tira disso até o golpe.
  const raw = rawFor(tank, 0.5);
  const r = go([tank, priest, mage], raw, [
    at(tank, 0.6),
    undefined,
    at(mage, 0.01),
  ]);
  assert.equal(healedIn(r, 0, 0, EVERY), 0);
  assert.ok(healedIn(r, 2, EVERY - GUARD - 1, EVERY) > 0);
});

test('D135: a regra de uso "em quem mais precisa" segue sem a vez do tanque', () => {
  const tank = bare("guerreiro");
  const priest = bare("padre", [heal({ kind: "precisaCura", anyone: true })]);
  const mage = bare("mago");
  const raw = rawFor(tank, 0.5);
  const r = go([tank, priest, mage], raw, [
    at(tank, 0.6),
    undefined,
    at(mage, 0.2),
  ]);
  assert.equal(healedIn(r, 0, 0, EVERY), 0);
  assert.ok(healedIn(r, 2, EVERY - GUARD - 1, EVERY) > 0);
});
