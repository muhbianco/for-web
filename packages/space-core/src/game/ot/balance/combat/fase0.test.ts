import assert from "node:assert/strict";
import test from "node:test";

import { ENGINE_VERSION } from "../run/simulate.ts";
import { encounters as E } from "../sim/encounters.ts";
import { compileSkill } from "../skills/compile.ts";
import { skillOf } from "../skills/index.ts";
import { fight } from "./fight.ts";
import type { EnemyInput, FighterInput, HeroCarry, SkillDef } from "./types.ts";

/**
 * Fase 0 do rework (02/12/2026): dois defeitos da luta achados na leitura do `05-idle-hunt-hoje.md`.
 *  - A exceção da cura (D26/D27: quem está sem poção passa à frente do tanque) contava a poção de mana
 *    como poção: o herói só com mana no cinto nunca passava à frente.
 *  - O herói revivido voltava com o DoT do chefe (e o Drenar Mana) que estava nele quando caiu.
 */

const L = 100;

const hero = (
  cls: FighterInput["cls"],
  skills: SkillDef[] = [],
): FighterInput => ({
  ...E.fighter(cls, L),
  skills,
  potencyRank: 1,
});
/** A skill com a IA do conteúdo (o Curar "quando rende", a Ressurreição "aliado caído"). */
const withAi = (cls: FighterInput["cls"], id: string): SkillDef =>
  compileSkill(skillOf(cls, id)!, { potency: 1, efficiency: 0, mechanics: {} });
const dummy = (extra: Partial<EnemyInput> = {}): EnemyInput => ({
  archetype: "chefe",
  level: L,
  hp: 1e15,
  autoRaw: 0,
  attacksPerSecond: 0.5,
  ...extra,
});
const carry = (
  f: FighterInput,
  hpPct: number,
  more: Partial<HeroCarry> = {},
): HeroCarry => ({
  hp: f.stats.hp * hpPct,
  mp: f.stats.mp,
  alive: true,
  pots: 0,
  cooldowns: {},
  revived: false,
  cheatedDeath: false,
  ...more,
});

test("o motor da Fase 0 é o 32 ou mais novo", () => {
  assert.ok(ENGINE_VERSION >= 32);
});

/** Guerreiro a 70%, mago a `magePct` com o cinto dado, padre só com o Curar. */
function healRound(magePct: number, belt: Partial<HeroCarry>, heal: boolean) {
  const party = [
    hero("guerreiro"),
    hero("mago"),
    hero("padre", heal ? [withAi("padre", "curar")] : []),
  ];
  return fight(party, [dummy()], {
    maxSeconds: 2,
    mode: "esperado",
    carry: [
      carry(party[0]!, 0.7),
      carry(party[1]!, magePct, belt),
      carry(party[2]!, 1),
    ],
  });
}

test("cura inteligente: quem só tem poção de mana conta como sem poção e passa à frente do tanque", () => {
  const belt = { pots: 5, hpPots: 0, mpPots: 5 };
  const r = healRound(0.3, belt, true);
  const base = healRound(0.3, belt, false);
  assert.equal(r.heroes[1]!.potionsUsed, 0, "o mago não tinha o que beber");
  assert.ok(
    r.heroes[1]!.hpPct > base.heroes[1]!.hpPct + 0.3,
    "o mago não foi curado",
  );
  assert.ok(
    r.heroes[0]!.hpPct < base.heroes[0]!.hpPct + 0.01,
    "a cura foi no tanque",
  );
});

test("cura inteligente: com poção de vida pronta no cinto separado, o tanque continua primeiro", () => {
  // A 55% o mago ainda não bebe (bebe abaixo de 50%): a poção de vida está pronta.
  const belt = { pots: 5, hpPots: 5, mpPots: 0 };
  const r = healRound(0.55, belt, true);
  const base = healRound(0.55, belt, false);
  assert.equal(r.heroes[1]!.potionsUsed, 0);
  assert.ok(
    r.heroes[0]!.hpPct > base.heroes[0]!.hpPct + 0.1,
    "o tanque não foi curado",
  );
  assert.ok(
    r.heroes[1]!.hpPct < base.heroes[1]!.hpPct + 0.01,
    "a cura foi no mago",
  );
});

test("o revivido volta sem o DoT do chefe que estava nele quando caiu", () => {
  // Aos 15 s o chefe põe no grupo um DoT de 5% da vida por segundo, por 40 s. O mago entra com 15% e
  // cai em 3 s; o padre revive com 30%. Com o DoT ainda nele, o mago cairia de novo em 6 s; limpo, ele
  // chega vivo aos 28 s (o segundo DoT só sai aos 30 s).
  const party = [
    hero("mago"),
    hero("padre", [withAi("padre", "ressurreicao")]),
  ];
  const boss = dummy({
    curse: {
      everySeconds: 15,
      maxSeconds: 40,
      pctPerSecond: 0.05,
      targets: "grupo",
    },
  });
  const r = fight(party, [boss], {
    maxSeconds: 28,
    mode: "esperado",
    carry: [carry(party[0]!, 0.15), carry(party[1]!, 1)],
  });
  assert.equal(r.heroes[1]!.casts["ressurreicao"], 1, "o padre não reviveu");
  assert.equal(r.deaths, 1, "o mago caiu de novo depois de revivido");
  assert.ok(r.heroes[0]!.alive, "o mago não chegou vivo ao fim");
  assert.ok(r.heroes[1]!.alive, "o padre caiu (o teste perdeu o sentido)");
});
