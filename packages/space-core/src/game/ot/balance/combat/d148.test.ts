import assert from "node:assert/strict";
import test from "node:test";

import { balance as B } from "../formulas.ts";
import { encounters as E } from "../sim/encounters.ts";
import { fight } from "./fight.ts";
import type { Effect, EnemyInput, FighterInput, SkillDef } from "./types.ts";

// D148: a Terceira via, o terceiro tipo novo de perk. Aqui, as duas regras novas do motor: o salto
// de cura que leva só uma parte (a Onda de Luz do Padre) e a purga que cai no alvo (a Dívida Alheia
// do Monge). O que cada via põe na skill está em items/perks.test.ts.

const L = 300;

/** O lutador de referência só com as skills dadas, sem talentos, sem recurso e sem regeneração. */
const bare = (cls: "padre" | "monge", skills: SkillDef[]): FighterInput => {
  const ref = E.fighter(cls, L);
  const f: FighterInput = {
    ...ref,
    stats: { ...ref.stats, hp: ref.stats.hp * 1000, hpRegenPct: 0 },
    skills,
  };
  delete f.talents;
  delete f.resource;
  return f;
};
const skill = (
  id: string,
  cooldownMs: number,
  effects: Effect[],
): SkillDef => ({
  id,
  name: id,
  cooldownMs,
  manaPct: 0,
  condition: { kind: "sempre" },
  effects,
});
const near = (actual: number, expected: number, what: string) =>
  assert.ok(
    Math.abs(actual - expected) <= 0.02 * Math.abs(expected),
    `${what}: ${actual} contra ${expected}`,
  );

test("D148: o salto de cura com `jumpScale` leva só essa parte; sem o campo, a cura inteira", () => {
  // Três heróis com a vida muito acima da conta (nenhuma cura sobra) e um chefe que conjura em
  // todos no segundo 2: a partir dali, todos estão feridos.
  const healed = (jump: { jumps?: number; jumpScale?: number }): number => {
    const healer = bare("padre", [
      skill("cura", 2000, [
        { type: "cura", target: "aliado", coefMatk: 0.3, ...jump },
      ]),
    ]);
    const idle = bare("padre", []);
    const boss: EnemyInput = {
      archetype: "chefe",
      level: L,
      hp: 1e15,
      autoRaw: 1,
      attacksPerSecond: 0.001,
      conjure: { everySeconds: 2, castSeconds: 1, raw: healer.stats.hp / 10 },
    };
    const r = fight(
      [healer, idle, idle],
      [boss],
      { maxSeconds: 40, mode: "esperado" },
      B,
    );
    return r.heroes[0]!.healed;
  };
  const one = healed({});
  assert.ok(one > 0);
  near(healed({ jumps: 1 }) / one, 2, "o salto inteiro dobra a cura");
  near(healed({ jumps: 1, jumpScale: 0.5 }) / one, 1.5, "o salto pela metade");
  near(
    healed({ jumps: 1, jumpScale: 1 / 3 }) / one,
    4 / 3,
    "o salto de um terço",
  );
});

test("D155: o salto com `jumpBelow` só cai em aliado abaixo dessa fração da vida", () => {
  // Um golpe só, no segundo 30, deixa os três com a mesma fração da vida; depois ninguém mais apanha
  // e a cura (pequena perto da vida de teste) não tira ninguém do lugar.
  const run = (jump: {
    jumps?: number;
    jumpScale?: number;
    jumpBelow?: number;
  }): { healed: number; left: number } => {
    const healer = bare("padre", [
      skill("cura", 2000, [
        { type: "cura", target: "aliado", coefMatk: 0.3, ...jump },
      ]),
    ]);
    const idle = bare("padre", []);
    const boss: EnemyInput = {
      archetype: "chefe",
      level: L,
      hp: 1e15,
      autoRaw: 1,
      attacksPerSecond: 0.001,
      conjure: { everySeconds: 30, castSeconds: 1, raw: healer.stats.hp * 0.6 },
    };
    const r = fight(
      [healer, idle, idle],
      [boss],
      { maxSeconds: 50, mode: "esperado" },
      B,
    );
    return {
      healed: r.heroes[0]!.healed,
      left: 1 - r.heroes[1]!.taken / idle.stats.hp,
    };
  };
  const one = run({});
  assert.ok(one.healed > 0, "a cura entra depois do golpe");
  assert.ok(one.left > 0.1 && one.left < 0.9, `sobrou ${one.left} da vida`);
  const jump = { jumps: 1, jumpScale: 1 / 3 };
  near(
    run({ ...jump, jumpBelow: one.left + 0.05 }).healed / one.healed,
    4 / 3,
    "aliado abaixo da linha: a cura salta",
  );
  near(
    run({ ...jump, jumpBelow: one.left - 0.05 }).healed / one.healed,
    1,
    "aliado acima da linha: não salta",
  );
});

test("D148: a purga com `focusPct` vira dano no alvo do monge, na proporção do que apagou", () => {
  const dealt = (purga: { burstPct?: number; focusPct?: number }): number => {
    const ref = E.fighter("monge", L);
    const monk: FighterInput = {
      ...ref,
      stats: { ...ref.stats, hp: ref.stats.hp * 1000, hpRegenPct: 0 },
      skills: [skill("purga", 4000, [{ type: "purga", pct: 0.5, ...purga }])],
      // O Dano Adiado: 40% de cada golpe vira dívida, paga em 10 s. É o que a purga apaga.
      talents: { stagger: { pct: 0.4, seconds: 10 } },
    };
    delete monk.resource;
    const foe = (): EnemyInput => ({
      archetype: "lacaio",
      level: L,
      hp: 1e15,
      autoRaw: ref.stats.hp / 5,
      attacksPerSecond: 1,
    });
    const r = fight(
      [monk],
      [foe(), foe()],
      { maxSeconds: 40, mode: "esperado" },
      B,
    );
    return r.heroes[0]!.damage;
  };
  const none = dealt({});
  const focus = dealt({ focusPct: 1 }) - none;
  const half = dealt({ focusPct: 0.5 }) - none;
  const burst = dealt({ burstPct: 1 }) - none;
  // O Dano Adiado do monge gera dívida; a purga com o campo bate, e bate na proporção.
  assert.ok(focus > 0, "a purga no alvo causa dano");
  near(half / focus, 0.5, "metade do campo, metade do dano");
  // Num alvo só: contra dois inimigos, o Eco da Dor (`burstPct`) causa o dobro.
  near(burst / focus, 2, "o eco pega os dois; a dívida alheia, um");
});
