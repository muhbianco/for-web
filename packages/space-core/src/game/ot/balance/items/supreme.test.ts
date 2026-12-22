import assert from "node:assert/strict";
import test from "node:test";

import { PROTOCOL_VERSION } from "../../../../protocol/messages.ts";
import { Rng } from "../../../rng.ts";
import { randomSource } from "../combat/fight.ts";
import type { ItemInstance, WeaponItem } from "../equipment.ts";
import { heroLoadout } from "../equipment.ts";
import { balance as B } from "../formulas.ts";
import { type HeroV5, type OwnedItem, createHero, forgeSupreme, rerollPerk } from "../hero.ts";
import { checkHero } from "../heroSchema.ts";
import { buyBackPrice } from "../npcs/merchant.ts";
import { generateItem } from "./generate.ts";
import { itemPerks } from "./legendary.ts";
import { perkKind } from "./perks.ts";
import { dismantle } from "./smith.ts";
import { RpgSmithSupremeCmd } from "../protocol.ts";
import { isSupreme, rollSupremePower, supremeRecipeError, supremeWorth } from "./supreme.ts";
import { itemTooltip } from "./view.ts";

// D68 Arma Suprema (27/11/2026): lendárias iguais no Ferreiro viram uma, com +10–20% de poder e 2 perks.
// D111 (04/12/2026): são 3, não 5; a arma guarda quantas a forja consumiu, e a de antes segue valendo 5.

let n = 0;
const id = () => `s${++n}`;
const rng = (seed = 1) => randomSource(new Rng(seed));
const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
  assert.ok(r.ok, JSON.stringify(r));
  return r as Extract<T, { ok: true }>;
};
const sword = (ilvl = 200, seed = 1, rarity: "lendario" | "epico" = "lendario"): OwnedItem =>
  ({ ...generateItem({ slot: "arma", family: "espada" }, ilvl, rarity, rng(seed), B), uid: id() }) as OwnedItem;
const hero = (bag: OwnedItem[]): HeroV5 => ({ ...createHero("guerreiro", id), level: 200, bag });

test("Suprema: 3 lendárias iguais; a base fica (afixos, 1º perk), ganha o poder e o 2º perk; as outras 2 somem", () => {
  assert.equal(B.cfg.supreme.inputs, 3);
  const three = [1, 2, 3].map((s) => sword(200, s));
  const base = { ...three[0]!, refine: 14, perks: [{ skill: "grito-de-guerra", value: 0.5 }] } as OwnedItem;
  const h = hero([base, ...three.slice(1), sword(200, 9, "epico")]);
  const r = ok(forgeSupreme(h, base.uid, three.slice(1).map((x) => x.uid), rng(3)));
  assert.equal(r.hero.bag.length, 2, "a mochila não perdeu exatamente as 2");
  const got = r.hero.bag.find((x) => x.uid === base.uid)! as WeaponItem;
  assert.ok(isSupreme(got));
  assert.deepEqual(got.affixes, base.affixes);
  // O refino: o maior das 3 (+14, a base) menos 30%, para baixo: +9.
  assert.equal(got.refine, 9);
  // A arma guarda quantas a forja consumiu (é o que ela vale no desmonte e na venda).
  assert.equal(got.supreme!.inputs, 3);
  const p = itemPerks(got);
  assert.equal(p.length, 2);
  assert.deepEqual(p[0], itemPerks(base)[0]);
  assert.notEqual(p[0]!.skill, p[1]!.skill);
  assert.ok(got.supreme!.power >= 0.1 && got.supreme!.power <= 0.2);
  // O poder entra no dano base da arma (o que a dica mostra como ATQ).
  const eq = (w: ItemInstance) => heroLoadout({ ...h, equipment: { arma: w as WeaponItem } } as never, B).weaponBase;
  // Contra a base no mesmo refino (o da Suprema): só o poder muda.
  const same = { ...base, refine: got.refine } as OwnedItem;
  assert.ok(Math.abs(eq(got) / eq(same) - (1 + got.supreme!.power)) < 1e-9);
  // D79: a espada mostra dois ATQ (golpe e skill); o poder entra nos dois.
  const atq = (w: ItemInstance) => itemTooltip(w).base.find((x) => x.label === "ATQ (skill)")!.value;
  const hit = (w: ItemInstance) => itemTooltip(w).base.find((x) => x.label === "ATQ (golpe)")!.value;
  assert.ok(Math.abs(hit(got) / hit(same) - (1 + got.supreme!.power)) < 0.01);
  assert.ok(Math.abs(atq(got) / atq(same) - (1 + got.supreme!.power)) < 0.01);
  // O herói forjado passa no esquema; o 2º perk rola no Ferreiro como o 1º.
  const check = checkHero(r.hero);
  assert.ok(check.ok, check.ok ? "" : check.reason);
  const rolled = ok(rerollPerk({ ...r.hero, essence: 1 }, base.uid, 1, rng(8)));
  const again = itemPerks(rolled.hero.bag.find((x) => x.uid === base.uid)!);
  assert.deepEqual(again[0], p[0]);
  assert.notEqual(again[1]!.skill, again[0]!.skill);
});

test("Suprema: o refino é o maior das 3 menos 30% (+20 → +14, +18 → +12), venha da base ou das que somem", () => {
  const three = [1, 2, 3].map((s) => sword(200, s));
  const forge = (refines: number[]) => {
    const items = three.map((x, i) => ({ ...x, refine: refines[i]! }) as OwnedItem);
    const r = ok(forgeSupreme(hero(items), items[0]!.uid, items.slice(1).map((x) => x.uid), rng(9)));
    return r.hero.bag.find((x) => x.uid === items[0]!.uid)!.refine;
  };
  assert.equal(forge([0, 20, 0]), 14, "a de +20 era das que somem");
  assert.equal(forge([20, 0, 0]), 14, "a de +20 era a base");
  assert.equal(forge([4, 18, 6]), 12);
  assert.equal(forge([0, 0, 0]), 0);
  assert.equal(forge([1, 1, 1]), 0);
});

test("Suprema: a base pode estar vestida; as outras, só da mochila", () => {
  const three = [1, 2, 3].map((s) => sword(300, s));
  const h: HeroV5 = { ...hero(three.slice(1)), level: 300, equipment: { arma: three[0]! as never } };
  const r = ok(forgeSupreme(h, three[0]!.uid, three.slice(1).map((x) => x.uid), rng(4)));
  assert.ok(isSupreme(r.hero.equipment.arma));
  assert.equal(r.hero.bag.length, 0);
  // Vestida como uma das 2 que somem: recusa.
  const h2: HeroV5 = { ...hero([three[0]!, ...three.slice(2)]), equipment: { arma: three[1]! as never } };
  assert.deepEqual(forgeSupreme(h2, three[0]!.uid, three.slice(1).map((x) => x.uid), rng()), {
    ok: false,
    error: "suprema-fora-da-mochila",
  });
});

test("Suprema: a receita recusa família ou iL diferente, épico, Suprema de ingrediente e quantidade errada", () => {
  const five = [1, 2, 3, 4, 5].map((s) => sword(200, s));
  const [a, b, c] = five as [OwnedItem, OwnedItem, OwnedItem, OwnedItem, OwnedItem];
  const uids = [b.uid, c.uid];
  const err = (bag: OwnedItem[], base: string, others: string[]) => forgeSupreme(hero(bag), base, others, rng());
  const axe = { ...generateItem({ slot: "arma", family: "machado" }, 200, "lendario", rng(7), B), uid: id() } as OwnedItem;
  assert.deepEqual(err([a, b, axe], a.uid, [b.uid, axe.uid]), { ok: false, error: "suprema-armas-diferentes" });
  const low = sword(190, 6);
  assert.deepEqual(err([a, b, low], a.uid, [b.uid, low.uid]), { ok: false, error: "suprema-armas-diferentes" });
  const epic = sword(200, 8, "epico");
  assert.deepEqual(err([a, b, epic], a.uid, [b.uid, epic.uid]), { ok: false, error: "suprema-nao-lendaria" });
  const sup = { ...c, supreme: { power: 0.1, inputs: 3 } } as OwnedItem;
  assert.deepEqual(err([a, b, sup], a.uid, [b.uid, sup.uid]), { ok: false, error: "suprema-nao-lendaria" });
  // A quantidade: uma a menos, a base repetida entre as que somem e as 4 da receita de antes (o
  // cliente antigo) dão o erro da receita, e nada some da mochila.
  assert.deepEqual(err(five, a.uid, [b.uid]), { ok: false, error: "suprema-quantidade" });
  assert.deepEqual(err(five, a.uid, [a.uid, b.uid]), { ok: false, error: "suprema-quantidade" });
  assert.deepEqual(err(five, a.uid, five.slice(1).map((x) => x.uid)), { ok: false, error: "suprema-quantidade" });
  assert.deepEqual(err(five, "nada", uids), { ok: false, error: "item-nao-encontrado" });
  assert.equal(supremeRecipeError(a, [b, c], B), null);
  assert.equal(supremeRecipeError(a, five.slice(1), B), "suprema-quantidade");
  // O fio aceita de 1 a 8 uids (quem diz quantas é a receita) e recusa a lista vazia.
  const cmd = (n: number) =>
    RpgSmithSupremeCmd.safeParse({ v: PROTOCOL_VERSION, t: "rpg.smith.supreme", id: "1", d: { npc: "ferreiro", base: "x", uids: Array.from({ length: n }, (_, i) => `u${i}`) } }).success;
  assert.deepEqual([0, 1, 2, 4, 8, 9].map(cmd), [false, true, true, true, true, false]);
});

test("Suprema: o poder sai de 10% a 20% em passos de 1%, média 15%", () => {
  const seen = new Map<number, number>();
  let sum = 0;
  const r = rng(11);
  const N = 22_000;
  for (let i = 0; i < N; i++) {
    const p = rollSupremePower(r, B);
    sum += p;
    seen.set(p, (seen.get(p) ?? 0) + 1);
  }
  assert.equal(seen.size, 11);
  assert.ok(Math.min(...seen.keys()) === 0.1 && Math.max(...seen.keys()) === 0.2);
  assert.ok(Math.abs(sum / N - 0.15) < 0.002, `média ${sum / N}`);
});

test("Suprema: desmontar e vender valem as lendárias que a forja consumiu (3; a de antes da D111, 5); o lendário comum tem 1 perk", () => {
  const s = sword(200, 1);
  // A de hoje guarda as 3; a de antes não tem o campo e segue valendo as 5 que custou.
  const sup = { ...s, supreme: { power: 0.15, inputs: 3 } } as OwnedItem;
  const old = { ...s, supreme: { power: 0.15 } } as OwnedItem;
  assert.equal(supremeWorth(s), 1);
  assert.equal(supremeWorth(sup), 3);
  assert.equal(supremeWorth(old), 5);
  assert.equal(dismantle(sup).essence, 3 * dismantle(s).essence);
  assert.equal(dismantle(sup).ore.count, 3 * dismantle(s).ore.count);
  assert.equal(buyBackPrice(sup), 3 * buyBackPrice(s));
  assert.equal(dismantle(old).essence, 5 * dismantle(s).essence);
  assert.equal(dismantle(old).ore.count, 5 * dismantle(s).ore.count);
  assert.equal(buyBackPrice(old), 5 * buyBackPrice(s));
  // As duas passam no esquema do herói gravado; um número fora da faixa, não.
  for (const w of [sup, old]) {
    const check = checkHero(hero([w]));
    assert.ok(check.ok, check.ok ? "" : check.reason);
  }
  assert.equal(checkHero(hero([{ ...s, supreme: { power: 0.15, inputs: 1 } } as OwnedItem])).ok, false);
  const two = [
    { skill: "golpe-provocador", value: 0.1 },
    { skill: "grito-de-guerra", value: 0.5 },
  ];
  assert.equal(itemPerks({ ...s, perks: two }).length, 1);
  assert.equal(itemPerks({ ...sup, perks: two }).length, 2);
  assert.equal(B.cfg.legendaryPerks.maxPerks, 1);
});

test("D148: na Suprema os dois perks são de tipos diferentes, na forja e na troca do Ferreiro", () => {
  const kinds = (it: OwnedItem) => itemPerks(it).map(perkKind);
  const forge = (first: string, seed: number) => {
    const three = [1, 2, 3].map((s) => sword(200, s));
    const base = { ...three[0]!, perks: [{ skill: first, value: 1, v: 2 }] } as OwnedItem;
    const h = hero([base, ...three.slice(1)]);
    const r = ok(forgeSupreme(h, base.uid, three.slice(1).map((x) => x.uid), rng(seed)));
    return { hero: r.hero, uid: base.uid, item: r.hero.bag.find((x) => x.uid === base.uid)! };
  };
  for (let seed = 1; seed <= 40; seed++) {
    // O 1º é de número: o 2º é o Aspecto, o Elo ou a Terceira via.
    const a = forge("grito-de-guerra", seed);
    assert.equal(kinds(a.item)[0], "numero");
    assert.notEqual(kinds(a.item)[1], "numero", String(seed));
    // O 1º é a Terceira via: o 2º é de outro tipo.
    const b = forge("avalanche", seed);
    assert.deepEqual(kinds(b.item)[0], "via");
    assert.notEqual(kinds(b.item)[1], "via", String(seed));
    // Trocar um dos dois no Ferreiro: o novo foge do tipo do que ficou.
    for (const slot of [0, 1]) {
      const rolled = ok(rerollPerk({ ...a.hero, essence: 1 }, a.uid, slot, rng(seed * 7 + slot)));
      const k = kinds(rolled.hero.bag.find((x) => x.uid === a.uid)!);
      assert.notEqual(k[0], k[1], `${seed} ${slot}: ${k.join(" ")}`);
    }
  }
  // A Suprema de antes, com dois perks de número, segue valendo como está; a regra entra no perk trocado.
  const old = forge("grito-de-guerra", 1);
  const legacy = {
    ...old.item,
    perks: [
      { skill: "grito-de-guerra", value: 0.8, v: 2 },
      { skill: "golpe-esmagador", value: 0.1, v: 2 },
    ],
  } as OwnedItem;
  const h = { ...old.hero, bag: [legacy], essence: 5 };
  assert.ok(checkHero(h).ok);
  for (let seed = 1; seed <= 20; seed++) {
    const rolled = ok(rerollPerk(h, legacy.uid, 1, rng(seed)));
    const k = kinds(rolled.hero.bag[0]!);
    assert.equal(k[0], "numero");
    assert.notEqual(k[1], "numero", String(seed));
  }
  // No lendário comum, de um perk só, não há outro tipo para fugir: sai qualquer um.
  const one = { ...sword(200, 5), perks: [{ skill: "grito-de-guerra", value: 0.8, v: 2 }] } as OwnedItem;
  const seen = new Set<string>();
  for (let seed = 1; seed <= 120; seed++) {
    const rolled = ok(rerollPerk({ ...hero([one]), essence: 1 }, one.uid, 0, rng(seed)));
    seen.add(kinds(rolled.hero.bag[0]!)[0]!);
  }
  assert.ok(seen.has("numero") && seen.size >= 3, [...seen].join(","));
});
