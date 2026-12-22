import assert from "node:assert/strict";
import test from "node:test";

import { encounters as E } from "../sim/encounters.ts";
import { fight } from "./fight.ts";
import {
  type EnemyInput,
  type FighterInput,
  type FrameStatus,
  type SkillDef,
  FOE_BASE,
} from "./types.ts";

// A explicação do ícone (22/12/2026): o quadro diz o valor do efeito, de onde ele veio e de quem.

const L = 300;

const bare = (
  cls: "guerreiro" | "padre" | "mago",
  skills: SkillDef[] = [],
): FighterInput => {
  const ref = E.fighter(cls, L);
  const f: FighterInput = {
    ...ref,
    stats: { ...ref.stats, hp: ref.stats.hp * 1000 },
    skills,
  };
  delete f.talents;
  delete f.resource;
  return f;
};
const skill = (id: string, effects: SkillDef["effects"]): SkillDef => ({
  id,
  name: id,
  cooldownMs: 1000,
  manaPct: 0,
  condition: { kind: "sempre" },
  effects,
});
const foe = (extra: Partial<EnemyInput> = {}): EnemyInput => ({
  archetype: "lacaio",
  level: L,
  hp: 1e15,
  autoRaw: 1,
  attacksPerSecond: 0.5,
  armor: { reduction: 0 },
  ...extra,
});
/** Os efeitos vistos em uma unidade durante a luta inteira. */
const seen = (
  party: FighterInput[],
  enemies: EnemyInput[],
  side: "h" | "x",
  i: number,
): FrameStatus[] =>
  fight(party, enemies, {
    mode: "esperado",
    maxSeconds: 30,
    record: true,
  }).frames!.flatMap((f) => f.u?.[side][i] ?? []);

test("efeitos: o bônus leva o valor, e o do aliado diz quem pôs", () => {
  const party = [
    bare("guerreiro"),
    bare("padre", [
      skill("bencao", [
        {
          type: "buff",
          stat: "dano",
          value: 0.15,
          durationMs: 5000,
          target: "grupo",
        },
      ]),
    ]),
  ];
  const buff = seen(party, [foe()], "h", 0).find((x) => x.s === "bencao");
  assert.deepEqual([buff?.st, buff?.p, buff?.a], ["dano", 0.15, 1]);
});

test("efeitos: o escudo que veio de outro herói diz de quem é; o próprio não repete", () => {
  const ward = skill("escudo-da-fe", [
    { type: "escudo", target: "grupo", coefMatk: 1, durationMs: 5000 },
  ]);
  const party = [bare("guerreiro"), bare("padre", [ward])];
  const on = (i: number) =>
    seen(party, [foe()], "h", i).find((x) => x.k === "escudo");
  assert.equal(on(0)?.a, 1);
  assert.ok(on(1) && on(1)!.a === undefined);
});

test("efeitos: o atordoamento diz a skill e o herói que o puseram", () => {
  const bash = skill("escudada", [{ type: "atordoar", durationMs: 2000 }]);
  const dazed = seen(
    [bare("padre"), bare("guerreiro", [bash])],
    [foe()],
    "x",
    0,
  );
  const stun = dazed.find((x) => x.k === "atordoado");
  assert.deepEqual([stun?.a, stun?.o], [1, "escudada"]);
});

test("efeitos: a Marca de Execução diz qual inimigo marcou", () => {
  const exec = { everySeconds: 10, delaySeconds: 3, mult: 2 };
  const party = [bare("guerreiro"), bare("mago")];
  const marks = seen(
    party,
    [foe(), foe({ archetype: "chefe", execution: exec })],
    "h",
    1,
  ).filter((x) => x.s === "marca");
  assert.ok(marks.length > 0, "ninguém foi marcado");
  assert.ok(marks.every((x) => x.a === FOE_BASE + 1));
});
