import assert from "node:assert/strict";
import test from "node:test";

import { Rng } from "../../../rng.ts";
import { randomSource } from "../combat/fight.ts";
import type { ItemInstance } from "../equipment.ts";
import { balance as B } from "../formulas.ts";
import { type HeroV5, createHero, reforgeItem } from "../hero.ts";
import { checkHero } from "../heroSchema.ts";
import { RpgSmithCmd } from "../protocol.ts";
import {
  affixCount,
  affixRange,
  allowedAffixes,
  generateItem,
  materialOf,
  rollAffixes,
} from "./generate.ts";
import { reforge, reforgeCost, validLocks } from "./smith.ts";

/**
 * Reforjar com travas (D159): os afixos travados ficam no lugar, os soltos são sorteados de novo, e
 * cada trava encarece a tentativa. Tomou o lugar do Reencantar.
 */

let n = 0;
const id = () => `f${++n}`;
const rng = (seed = 1) => randomSource(new Rng(seed));
const L = 150;
const ring = (seed = 7): ItemInstance =>
  generateItem({ slot: "anel" }, L, "epico", rng(seed));
const owner = (item: ItemInstance, o: Partial<HeroV5> = {}) => {
  const owned = { ...item, uid: id() };
  const h: HeroV5 = {
    ...createHero("guerreiro", id),
    level: L,
    gold: 1e9,
    bag: [owned],
    ores: { [materialOf(L)]: 99 },
    ...o,
  };
  return { h, uid: owned.uid };
};

test("reforjar: o travado fica no lugar com o mesmo valor; o solto sai de novo, na faixa, sem repetir afixo", () => {
  const item = { ...ring(), refine: 0 };
  assert.ok(item.affixes.length >= 3, "o anel épico tem afixos para travar");
  let sameId = false;
  let otherId = false;
  for (let seed = 1; seed <= 200; seed++) {
    const free = seed % item.affixes.length;
    const locks = item.affixes.map((_, i) => i).filter((i) => i !== free);
    const got = reforge(item, rng(seed), locks);
    assert.equal(got.affixes.length, item.affixes.length);
    for (const i of locks) assert.deepEqual(got.affixes[i], item.affixes[i]);
    const a = got.affixes[free]!;
    if (a.id === item.affixes[free]!.id) sameId = true;
    else otherId = true;
    assert.equal(new Set(got.affixes.map((x) => x.id)).size, got.affixes.length);
    assert.ok(allowedAffixes("anel").includes(a.id));
    const range = affixRange(a.id, item.ilvl, item.rarity);
    assert.ok(a.value >= range.min - 1e-4 && a.value <= range.max + 1e-4);
    assert.equal(got.rarity, item.rarity);
    assert.equal(got.refine, item.refine);
  }
  // O que saiu pode voltar com outro número: é o caminho de quem já tem o afixo que quer, no piso.
  assert.ok(sameId && otherId);
});

test("reforjar com uma trava no meio: os dois soltos mudam em volta dela", () => {
  const item = ring(11);
  const got = reforge(item, rng(4), [1]);
  assert.deepEqual(got.affixes[1], item.affixes[1]);
  assert.ok(![got.affixes[0]!.id, got.affixes[2]!.id].includes(item.affixes[1]!.id));
});

test("reforjar sem trava: o sorteio da peça inteira é o de sempre", () => {
  for (let seed = 1; seed <= 30; seed++) {
    const item = ring(seed);
    assert.deepEqual(
      reforge(item, rng(seed + 100)).affixes,
      rollAffixes(
        item.slot,
        item.ilvl,
        affixCount(item.slot, item.rarity),
        rng(seed + 100),
        undefined,
        B,
        item.rarity,
      ),
    );
  }
});

test("reforjar: cada trava triplica o ouro; o minério é o mesmo", () => {
  const item = ring();
  const cost = [0, 1, 2, 3].map((k) => reforgeCost(item, k));
  assert.equal(cost[0]!.gold, 30 * B.lacaioGold(L));
  assert.deepEqual(
    cost.map((c) => c.gold / cost[0]!.gold),
    [1, 3, 9, 27],
  );
  assert.ok(cost.every((c) => c.ore.count === 5 && c.ore.material === materialOf(L)));
});

test("reforjar no herói: cobra pelas travas, não guarda contagem e o herói passa no esquema", () => {
  const { h, uid } = owner(ring());
  const r = reforgeItem(h, uid, rng(5), [0, 2]);
  assert.ok(r.ok);
  const cost = reforgeCost(h.bag[0]!, 2);
  assert.equal(r.hero.gold, h.gold - cost.gold);
  assert.equal(r.hero.ores[materialOf(L)], 99 - cost.ore.count);
  const now = r.hero.bag[0]!;
  assert.equal(now.uid, uid);
  assert.deepEqual(now.affixes[0], h.bag[0]!.affixes[0]);
  assert.deepEqual(now.affixes[2], h.bag[0]!.affixes[2]);
  assert.ok(checkHero(r.hero).ok);
  // A mesma jogada de novo custa a mesma coisa.
  const again = reforgeItem(r.hero, uid, rng(6), [0, 2]);
  assert.ok(again.ok);
  assert.equal(again.hero.gold, r.hero.gold - cost.gold);
});

test("o pedido: as travas vão por posição; o Reencantar de uma aba antiga é recusado antes de chegar ao herói", () => {
  const cmd = (d: object) =>
    RpgSmithCmd.safeParse({ v: 1, id: "c1", t: "rpg.smith", d }).success;
  const at = { npc: "ferreiro-1", uid: "i1" };
  assert.ok(cmd({ ...at, action: "reforjar" }));
  assert.ok(cmd({ ...at, action: "reforjar", locks: [0, 2] }));
  assert.ok(!cmd({ ...at, action: "reforjar", locks: [6] }));
  assert.ok(!cmd({ ...at, action: "reforjar", locks: [1.5] }));
  assert.ok(!cmd({ ...at, action: "reencantar", affix: 0 }));
});

test("reforjar no herói: as recusas, sem cobrar nada", () => {
  const item = ring();
  const all = item.affixes.map((_, i) => i);
  for (const bad of [all, [0, 0], [9], [-1], [0.5]])
    assert.equal(validLocks(item, bad), false, JSON.stringify(bad));
  const fine = owner(item);
  assert.deepEqual(reforgeItem(fine.h, fine.uid, rng(), all), {
    ok: false,
    error: "travas-invalidas",
  });
  assert.deepEqual(reforgeItem(fine.h, "nao-existe", rng()), {
    ok: false,
    error: "item-nao-encontrado",
  });
  // O ouro que paga sem trava não paga com duas.
  const short = owner(item, { gold: reforgeCost(item).gold });
  assert.ok(reforgeItem(short.h, short.uid, rng()).ok);
  assert.deepEqual(reforgeItem(short.h, short.uid, rng(), [0, 1]), {
    ok: false,
    error: "sem-ouro",
  });
  const noOre = owner(item, { ores: {} });
  assert.deepEqual(reforgeItem(noOre.h, noOre.uid, rng()), {
    ok: false,
    error: "sem-minerio",
  });
  const plain = owner({ ...item, rarity: "comum", affixes: [] });
  assert.deepEqual(reforgeItem(plain.h, plain.uid, rng()), {
    ok: false,
    error: "sem-afixo",
  });
});
