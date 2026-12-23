import assert from "node:assert/strict";
import test from "node:test";

import { Rng } from "../../../rng.ts";
import { randomSource } from "../combat/fight.ts";
import type { FighterInput, TimelineEvent } from "../combat/types.ts";
import type { ClassId } from "../content.ts";
import { dungeonById } from "../dungeons/catalog.ts";
import { limitFighter } from "../sim/calibration.ts";
import { simulateRun } from "./simulate.ts";
import { packFrames, packTimeline, unpackTimeline } from "./wire.ts";

// A linha do tempo no formato de rede (Fase 7): ida e volta sem perder nada, mais leve que os
// objetos, e a volta aguenta o que não conhece.

const party = (classes: ClassId[], L: number): FighterInput[] =>
  classes.map((c) => limitFighter(c, L));
const run = (dungeon: string, classes: ClassId[], seed: number) => {
  const d = dungeonById(dungeon)!;
  return simulateRun(d, party(classes, d.level), {
    mode: "aleatorio",
    random: randomSource(new Rng(seed)),
    record: true,
    timeline: true,
  });
};
const REF: ClassId[] = ["paladino", "padre", "mago", "cacador", "assassino"];

test("rede: ida e volta devolvem a linha do tempo de corridas inteiras", () => {
  const seen = new Set<string>();
  for (const [dungeon, classes, seed] of [
    ["masmorra-110", REF, 5],
    ["masmorra-310", REF, 7],
    ["masmorra-60", ["guerreiro", "druida", "padre", "mago"], 3],
  ] as [string, ClassId[], number][]) {
    const r = run(dungeon, classes, seed);
    assert.ok(r.frames!.length > 20, dungeon);
    for (const f of r.frames!) {
      const packed = packTimeline(f.ev!);
      // Pela rede: o que chega do outro lado é o JSON.
      const back = unpackTimeline(JSON.parse(JSON.stringify(packed)));
      assert.deepEqual(back, f.ev, `${dungeon} s=${f.s}`);
      for (const e of f.ev!) seen.add(e.k);
    }
  }
  // As corridas de prova cobrem o que a tela toca; os tipos raros têm o teste de baixo.
  for (const k of ["golpe", "magia", "lanca", "abate", "pocao", "absorve"])
    assert.ok(seen.has(k), `nenhum "${k}" nas corridas de prova`);
});

test("rede: cada tipo e cada marca, um por um", () => {
  const all: TimelineEvent[] = [
    { k: "golpe", a: 0, b: 100, v: 12.5, t: 0 },
    { k: "golpe", a: 100, b: 1, v: 0, bl: "erro", t: 1 },
    { k: "golpe", a: 101, b: 0, v: 7, bl: "bloqueio", t: 1 },
    { k: "golpe", a: 3, b: 102, v: 90, cr: true, t: 2 },
    { k: "magia", a: 2, b: 100, v: 300.1, s: "seta-arcana", t: 3 },
    { k: "magia", a: 2, b: 100, v: 0, s: "seta-arcana", bl: "erro", t: 3 },
    { k: "magia", a: 2, b: 100, v: 500, s: "meteoro", cr: true, t: 4 },
    { k: "magia", a: 1, b: 0, v: 80, s: "cura", cura: true, t: 4 },
    { k: "magia", a: 1, b: 0, v: 40, s: "renovar", cura: true, t: 9, fl: true },
    { k: "magia", a: 0, b: 0, v: 6, s: "talho", cura: true, rv: true, t: 4 },
    {
      k: "magia",
      a: 0,
      b: 0,
      v: 3.2,
      s: "equipamento",
      cura: true,
      rv: true,
      t: 9,
      fl: true,
    },
    {
      k: "magia",
      a: 4,
      b: 100,
      v: 9,
      s: "veneno",
      dt: "veneno",
      t: 9,
      fl: true,
    },
    {
      k: "magia",
      a: 2,
      b: 100,
      v: 9,
      s: "brasa",
      dt: "queimadura",
      t: 9,
      fl: true,
    },
    {
      k: "magia",
      a: 0,
      b: 100,
      v: 9,
      s: "talho",
      dt: "sangramento",
      t: 9,
      fl: true,
    },
    {
      k: "magia",
      a: 100,
      b: 0,
      v: 9,
      s: "maldicao",
      dt: "dot",
      t: 9,
      fl: true,
    },
    { k: "lanca", a: 2, s: "meteoro", t: 5, c: 15 },
    { k: "lanca", a: 0, s: "provocar", t: 5 },
    { k: "abate", b: 101, t: 6 },
    { k: "queda", b: 3, t: 6 },
    { k: "pocao", a: 0, v: 400, t: 7 },
    { k: "pocao", a: 2, v: 120, mana: true, t: 7 },
    { k: "mecanica", a: 100, s: "pulso", t: 8 },
    { k: "mecanica", a: 100, s: "golpe-pesado", b: 0, t: 8 },
    { k: "aviso", a: 100, s: "golpe-pesado", b: 0, in: 20, t: 8 },
    { k: "aviso", a: 100, s: "pulso", in: 15, t: 8 },
    { k: "cataclismo", a: 100, n: 3, t: 9 },
    { k: "absorve", a: 100, b: 0, v: 55.5, s: "escudo-da-fe", t: 9 },
    { k: "absorve", a: 100, b: 0, v: 10, t: 9 },
  ];
  const back = unpackTimeline(JSON.parse(JSON.stringify(packTimeline(all))));
  assert.deepEqual(back, all);
});

test("rede: mais leve que os objetos", () => {
  const r = run("masmorra-110", REF, 5);
  let objects = 0;
  let packed = 0;
  for (const f of r.frames!) {
    objects += JSON.stringify(f.ev).length;
    packed += JSON.stringify(packTimeline(f.ev!)).length;
  }
  assert.ok(
    packed < objects * 0.55,
    `formato curto ${packed} × objetos ${objects}`,
  );
});

test("rede: os quadros saem com `tl` e sem `ev`, e o resto não muda", () => {
  const r = run("masmorra-110", REF, 5);
  const frames = r.frames!;
  const out = packFrames(frames);
  assert.equal(out.length, frames.length);
  out.forEach((f, i) => {
    assert.equal(f.ev, undefined);
    assert.ok(!("ev" in f));
    assert.deepEqual(unpackTimeline(f.tl), frames[i]!.ev);
    const { tl: _tl, ...rest } = f;
    const { ev: _ev, ...was } = frames[i]!;
    assert.deepEqual(rest, was);
  });
  // Quadro sem linha do tempo passa como veio (o mesmo objeto).
  const plain: { s: number; ev?: TimelineEvent[] }[] = [{ s: 1 }, { s: 2 }];
  const same = packFrames(plain);
  assert.equal(same[0], plain[0]);
  assert.equal(same[1], plain[1]);
});

test("rede: a volta aguenta o que não conhece", () => {
  assert.deepEqual(unpackTimeline(undefined), []);
  assert.deepEqual(unpackTimeline("x"), []);
  assert.deepEqual(unpackTimeline([null, 3, "a", {}, []]), []);
  // Tipo novo (99) e forma errada ficam de fora; o que é conhecido passa.
  const back = unpackTimeline([
    [0, 99, 1, 2, 3],
    [0, 0, 1],
    [0, 1, 0, 100, 5],
    ["0", 0, 0, 100, 5],
    [2, 3, 101],
  ]);
  assert.deepEqual(back, [{ k: "abate", b: 101, t: 2 }]);
});
