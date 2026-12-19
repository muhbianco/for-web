import assert from "node:assert/strict";
import test from "node:test";

import { BALANCE } from "../config.ts";
import { createBalance } from "../formulas.ts";
import { encounters as E } from "../sim/encounters.ts";
import { fight } from "./fight.ts";
import type {
  EnemyInput,
  FighterInput,
  FightResult,
  HeroCarry,
  SkillDef,
} from "./types.ts";

// D136: a cura não espera render em quem o golpe que o chefe já anunciou derrubaria. A cura
// inteligente (D25) só sai quando boa parte dela entra; num aliado de pouca vida, uma cura grande
// quase nunca "rende", e ele entrava no golpe anunciado sem ser completado. Cada teste compara com
// a cura como era até o motor 50.

const L = 100;
/** De quanto em quanto tempo o chefe do teste conjura (a primeira Conjuração cai neste segundo). */
const EVERY = 12;
/** Quantos segundos antes ele avisa. */
const CAST = 4;
const MARGIN = BALANCE.skills.healDoomedBelow;

/** A regra desligada: a cura como era até o motor 50. */
const OLD = (() => {
  const cfg = structuredClone(BALANCE);
  cfg.skills.healDoomedNoWait = false;
  return createBalance(cfg);
})();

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
/** Um chefe que só conjura: o básico sai uma vez, na abertura, e mal arranha. */
const boss = (raw: number): EnemyInput => ({
  archetype: "chefe",
  level: L,
  hp: 1e15,
  autoRaw: 1,
  attacksPerSecond: 0.001,
  conjure: { everySeconds: EVERY, castSeconds: CAST, raw },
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
    { maxSeconds: EVERY + 3, mode: "esperado", record: true, carry },
    B,
  );

/** O bruto que faz a Conjuração tirar `pct` da vida de `who` (medido numa luta dele só). */
const rawFor = (who: FighterInput, pct: number): number => {
  const probe = 100;
  const r = go([who], probe, [at(who, 1)], OLD);
  const hit = r.frames![EVERY - 1]!.h[0]! - r.frames![EVERY + 1]!.h[0]!;
  assert.ok(hit > 0, "a Conjuração de prova não caiu");
  return (probe * pct * who.stats.hp) / hit;
};

/** A cura que `to` recebeu nos quadros de `from` até antes de `until`. */
const healedIn = (r: FightResult, to: number, from: number, until: number) =>
  r
    .frames!.slice(from, until)
    .flatMap((f) => f.e)
    .reduce(
      (n, e) => n + (e.k === "magia" && e.cura && e.b === to ? e.v : 0),
      0,
    );

/** Uma cura grande: a vida inteira de quem recebe. Só "rende" em quem perdeu 30% da vida ou mais. */
const HEAL: SkillDef = {
  id: "prece",
  name: "prece",
  cooldownMs: 2000,
  manaPct: 0,
  condition: { kind: "precisaCura" },
  effects: [{ type: "cura", target: "aliado", pctMaxHp: 1 }],
};
/** O primeiro quadro do aviso da Conjuração, com um quadro de folga. */
const WARNED = EVERY - CAST - 1;

test("D136: a cura não espera render em quem a Conjuração anunciada derrubaria", () => {
  const tank = bare("guerreiro");
  const priest = bare("padre", [HEAL]);
  const mage = bare("mago");
  // O mago está com 80% da vida (a cura grande não rende nele) e a Conjuração tira 85%.
  const raw = rawFor(mage, 0.85);
  const party = [tank, priest, mage];
  const carry = [undefined, undefined, at(mage, 0.8)];
  // Desligada: ninguém o completa e ele cai na Conjuração.
  const before = go(party, raw, carry, OLD);
  assert.equal(healedIn(before, 2, 0, EVERY), 0, "desligada, nada no mago");
  assert.equal(before.heroes[2]!.alive, false, "desligada, o mago cai");
  // Ligada: fora do aviso nada muda; no aviso a cura o completa e ele aguenta o golpe.
  const now = go(party, raw, carry);
  assert.equal(healedIn(now, 2, 0, WARNED), 0, "antes do aviso, nada");
  assert.ok(healedIn(now, 2, WARNED, EVERY) > 0, "no aviso, a cura completa");
  assert.equal(now.heroes[2]!.alive, true, "ligada, o mago aguenta");
});

test("D136: quem aguenta o golpe anunciado com folga espera a cura render", () => {
  const tank = bare("guerreiro");
  const priest = bare("padre", [HEAL]);
  const mage = bare("mago");
  // A Conjuração tira metade da vida do mago, que está com 80%: sobram 30%, acima da margem.
  assert.ok(MARGIN < 0.2);
  const raw = rawFor(mage, 0.5);
  const r = go([tank, priest, mage], raw, [
    undefined,
    undefined,
    at(mage, 0.8),
  ]);
  assert.equal(healedIn(r, 2, 0, EVERY), 0);
  assert.equal(r.heroes[2]!.alive, true);
});

test("D136: com a vida cheia não há o que completar, e a cura não sai", () => {
  const tank = bare("guerreiro");
  const priest = bare("padre", [HEAL]);
  const mage = bare("mago");
  // Um golpe que o mago não aguenta nem de vida cheia: curar antes não muda nada.
  const raw = rawFor(mage, 1.2);
  const r = go([tank, priest, mage], raw, [undefined, undefined, at(mage, 1)]);
  const casts = r
    .frames!.slice(0, EVERY)
    .flatMap((f) => f.e)
    .filter((e) => e.k === "lanca" && e.a === 1).length;
  assert.equal(casts, 0, "nenhuma cura antes do golpe");
});
