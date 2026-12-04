import assert from "node:assert/strict";
import test from "node:test";

import { Rng } from "../../../rng.ts";
import { randomSource } from "../combat/fight.ts";
import { AFFIXES } from "../content.ts";
import type { ItemInstance } from "../equipment.ts";
import { balance as B } from "../formulas.ts";
import { type HeroV5, createHero, reenchantItem } from "../hero.ts";
import { checkHero } from "../heroSchema.ts";
import {
  affixRange,
  allowedAffixes,
  generateItem,
  materialOf,
} from "./generate.ts";
import { reenchant, reenchantCost, reenchantOptions } from "./smith.ts";

/**
 * Reencantar (Fase 6, D104): trocar UM afixo da peça por outro sorteado do mesmo slot. Os outros
 * ficam, o preço dobra a cada troca na mesma peça, e há um teto de trocas.
 */

let n = 0;
const id = () => `r${++n}`;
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

test("reencantar troca só o afixo escolhido, por um que a peça não tinha, na faixa da raridade", () => {
  const item = ring();
  assert.ok(item.affixes.length >= 3, "o anel épico tem afixos para trocar");
  for (let seed = 1; seed <= 40; seed++) {
    const index = seed % item.affixes.length;
    const r = reenchant(item, index, rng(seed));
    assert.ok(r.ok);
    const now = r.item.affixes;
    assert.equal(now.length, item.affixes.length);
    now.forEach((a, i) => {
      if (i !== index) assert.deepEqual(a, item.affixes[i], "os outros ficam");
    });
    const got = now[index]!;
    assert.ok(
      !item.affixes.some((a) => a.id === got.id),
      `${got.id}: nem o que saiu nem um que a peça já tinha`,
    );
    assert.ok(allowedAffixes("anel").includes(got.id), "é do slot");
    const range = affixRange(got.id, item.ilvl, item.rarity);
    assert.ok(
      got.value >= range.min - 1e-4 && got.value <= range.max + 1e-4,
      `${got.id} ${got.value} fora de ${range.min}–${range.max}`,
    );
    assert.equal(r.item.reenchants, 1);
    assert.equal(r.item.rarity, item.rarity);
    assert.equal(r.item.refine, item.refine);
  }
});

test("reencantar: na mão secundária que não é escudo, só sai afixo que ela aceita", () => {
  const focus = generateItem(
    { slot: "secundaria", offhand: "focus" },
    L,
    "epico",
    rng(3),
  );
  for (const opt of reenchantOptions(focus))
    assert.notEqual(AFFIXES[opt].scale, "pct", opt);
  for (let seed = 1; seed <= 20; seed++) {
    const r = reenchant(focus, 0, rng(seed));
    assert.ok(r.ok);
    assert.notEqual(AFFIXES[r.item.affixes[0]!.id].scale, "pct");
  }
});

test("reencantar: o preço dobra a cada troca na mesma peça e para no teto", () => {
  const item = ring();
  const first = reenchantCost(item)!;
  assert.equal(first.gold, B.cfg.reenchant.gold * B.lacaioGold(L));
  assert.equal(first.ore.count, B.cfg.reenchant.ore);
  assert.equal(first.ore.material, materialOf(L));
  assert.equal(reenchantCost({ ...item, reenchants: 1 })!.gold, first.gold * 2);
  assert.equal(
    reenchantCost({ ...item, reenchants: 5 })!.gold,
    first.gold * 32,
  );
  const max = B.cfg.reenchant.max;
  assert.ok(reenchantCost({ ...item, reenchants: max - 1 }));
  assert.equal(reenchantCost({ ...item, reenchants: max }), null);
  assert.deepEqual(reenchant({ ...item, reenchants: max }, 0, rng()), {
    ok: false,
    error: "reencanto-no-maximo",
  });
  assert.deepEqual(reenchant(item, 9, rng()), {
    ok: false,
    error: "sem-afixo",
  });
});

test("reencantar no herói: cobra ouro e minério, guarda a contagem e o herói passa no esquema", () => {
  const { h, uid } = owner(ring());
  const cost = reenchantCost(h.bag[0]!)!;
  const r = reenchantItem(h, uid, 1, rng(5));
  assert.ok(r.ok);
  assert.equal(r.hero.gold, h.gold - cost.gold);
  assert.equal(r.hero.ores[materialOf(L)], 99 - cost.ore.count);
  const now = r.hero.bag[0]!;
  assert.equal(now.uid, uid);
  assert.equal(now.reenchants, 1);
  assert.notEqual(now.affixes[1]!.id, h.bag[0]!.affixes[1]!.id);
  assert.deepEqual(now.affixes[0], h.bag[0]!.affixes[0]);
  assert.ok(checkHero(r.hero).ok, "o herói com a peça reencantada é válido");
  // A segunda troca na mesma peça custa o dobro.
  const again = reenchantItem(r.hero, uid, 0, rng(6));
  assert.ok(again.ok);
  assert.equal(again.hero.gold, r.hero.gold - cost.gold * 2);
  assert.equal(again.hero.bag[0]!.reenchants, 2);
});

test("reencantar no herói: as recusas", () => {
  const item = ring();
  const poor = owner(item, { gold: 10 });
  assert.deepEqual(reenchantItem(poor.h, poor.uid, 0, rng()), {
    ok: false,
    error: "sem-ouro",
  });
  const noOre = owner(item, { ores: {} });
  assert.deepEqual(reenchantItem(noOre.h, noOre.uid, 0, rng()), {
    ok: false,
    error: "sem-minerio",
  });
  const fine = owner(item);
  assert.deepEqual(reenchantItem(fine.h, "nao-existe", 0, rng()), {
    ok: false,
    error: "item-nao-encontrado",
  });
  assert.deepEqual(reenchantItem(fine.h, fine.uid, 9, rng()), {
    ok: false,
    error: "sem-afixo",
  });
  const spent = owner({ ...item, reenchants: B.cfg.reenchant.max });
  assert.deepEqual(reenchantItem(spent.h, spent.uid, 0, rng()), {
    ok: false,
    error: "reencanto-no-maximo",
  });
  // Nada foi cobrado em nenhuma recusa.
  assert.equal(poor.h.gold, 10);
});
