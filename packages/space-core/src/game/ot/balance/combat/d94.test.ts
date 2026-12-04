import assert from "node:assert/strict";
import test from "node:test";

import { balance as B } from "../formulas.ts";
import { encounters as E } from "../sim/encounters.ts";
import { GABARITO_KITS } from "../sim/kits.ts";
import { fight, skillTotalMultiplier } from "./fight.ts";
import type { EnemyInput, FighterInput, HeroCarry, SkillDef } from "./types.ts";

// D94: as duas regras de papel escritas à mão na luta ficam à mostra e trocáveis. A explosão segura
// quando a ameaça do herói chega perto da do tanque, e a build pode soltar; a cura que "rende" vai no
// tanque primeiro, e a regra "em quem mais precisa" tira a vez dele.

const L = 100;
const dummy: EnemyInput = {
  archetype: "chefe",
  level: L,
  hp: 1e15,
  autoRaw: 0,
  attacksPerSecond: 0.5,
};
const at = (f: FighterInput, pct: number): HeroCarry => ({
  hp: f.stats.hp * pct,
  mp: f.stats.mp,
  alive: true,
  pots: 0,
  cooldowns: {},
  revived: false,
  cheatedDeath: false,
});

test("D94: a explosão segura quando a ameaça chega perto da do tanque; a build que solta não segura", () => {
  const nuke = GABARITO_KITS.mago.find(
    (s) => skillTotalMultiplier(s) >= B.cfg.threat.burstMultiplierFrom,
  );
  assert.ok(nuke, "o mago de gabarito não tem skill de explosão");
  const always: SkillDef = { ...nuke, condition: { kind: "sempre" } };
  const tank: FighterInput = { ...E.fighter("guerreiro", L), skills: [] };
  const base = E.fighter("mago", L);
  // Ameaça alta de propósito: o mago passa do tanque no primeiro golpe e não volta para trás dele.
  const mage = (burstFree: boolean): FighterInput => ({
    ...base,
    stats: { ...base.stats, threat: base.stats.threat * 50 },
    skills: [always],
    ...(burstFree ? { burstFree } : {}),
  });
  const casts = (m: FighterInput) =>
    fight([tank, m], [dummy], { maxSeconds: 300, mode: "esperado" }).heroes[1]!
      .casts[always.id] ?? 0;
  const held = casts(mage(false));
  const free = casts(mage(true));
  assert.ok(held <= 1, `segurando, soltou ${held} vezes`);
  assert.ok(free >= held + 3, `solta, soltou só ${free} vezes`);
  // Sozinho não há tanque para respeitar: a regra não muda nada.
  const solo = (m: FighterInput) =>
    fight([m], [dummy], { maxSeconds: 300, mode: "esperado" }).heroes[0]!.casts[
      always.id
    ] ?? 0;
  assert.equal(solo(mage(false)), solo(mage(true)));
});

test('D94: "quando a cura rende" vai no tanque primeiro; com `anyone`, em quem a cura mais rende', () => {
  const heal = GABARITO_KITS.padre.find((s) => s.id === "curar");
  assert.ok(heal, "o padre de gabarito não tem o Curar");
  const tank: FighterInput = { ...E.fighter("guerreiro", L), skills: [] };
  const dps: FighterInput = { ...E.fighter("mago", L), skills: [] };
  const priest = (anyone: boolean): FighterInput => ({
    ...E.fighter("padre", L),
    skills: [
      {
        ...heal,
        condition: { kind: "precisaCura", ...(anyone ? { anyone } : {}) },
      },
    ],
  });
  /** Quem recebeu a primeira cura: o tanque (0) ou o mago (1). */
  const first = (anyone: boolean): number => {
    const p = priest(anyone);
    const r = fight([tank, dps, p], [dummy], {
      maxSeconds: 5,
      mode: "esperado",
      record: true,
      // O tanque pouco ferido (a cura ainda rende nele) e o mago com mais vida faltando, mas acima
      // da linha de emergência (60%), que passaria o mago na frente nas duas regras.
      carry: [at(tank, 0.93), at(dps, 0.62), at(p, 1)],
    });
    for (const f of r.frames!)
      for (const e of f.e)
        if (e.k === "magia" && e.cura && e.s === heal.id) return e.b;
    return -1;
  };
  assert.equal(first(false), 0, "o tanque vem primeiro");
  assert.equal(first(true), 1, "sem a vez do tanque, quem mais precisa");
});
