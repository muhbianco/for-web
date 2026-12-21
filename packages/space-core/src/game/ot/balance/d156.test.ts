import assert from "node:assert/strict";
import test from "node:test";

import { Rng } from "../../rng.ts";
import { randomSource } from "./combat/fight.ts";
import { balance as B } from "./formulas.ts";
import {
  type HeroV5,
  type OwnedItem,
  createHero,
  discardItem,
  equipItem,
  evolveTier,
  fitHeroSkills,
  gearRefs,
  savedGearPreview,
  swapBuild,
} from "./hero.ts";
import { checkHero } from "./heroSchema.ts";
import { generateItem } from "./items/generate.ts";
import { isV2, savedBuildV2, swapBuildV2 } from "./skills/v2/build.ts";

// D156: a build guardada leva o equipamento. A que sai guarda o que o herói veste (o uid de cada
// peça); a que entra veste o que guardou. A peça não é copiada: é a mesma, na mochila ou no corpo.

let n = 0;
const id = () => `d156-${++n}`;
const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
  assert.ok(r.ok, JSON.stringify(r));
  return r as Extract<T, { ok: true }>;
};
const own = (base: Parameters<typeof generateItem>[0]): OwnedItem => ({
  ...generateItem(base, 1, "comum", randomSource(new Rng(1)), B),
  uid: id(),
});
const saved = (h: HeroV5, slot: number) => {
  assert.ok(isV2(h.skills));
  return savedBuildV2(h.skills, slot);
};
/** Tudo o que o herói tem, no corpo e na mochila: nada pode sumir nem dobrar numa troca. */
const everything = (h: HeroV5): string[] =>
  [
    ...Object.values(h.equipment).map((x) => x!.uid),
    ...h.bag.map((x) => x.uid),
  ].sort();

/** O guerreiro novo (espada e escudo) que foi para a build 2 e lá vestiu um machado de 2 mãos. */
function twoBuilds() {
  const h = createHero("guerreiro", id);
  const sword = h.equipment.arma!;
  const shield = h.equipment.secundaria!;
  assert.ok(sword && shield);
  const first = ok(swapBuild(h, 1));
  const axe = own({ slot: "arma", family: "machado" });
  const withAxe = ok(
    equipItem({ ...first.hero, bag: [...first.hero.bag, axe] }, axe.uid),
  ).hero;
  return { h, sword, shield, axe, first, withAxe };
}

test("D156: a build que sai guarda o que o herói veste; a que entra veste de volta", () => {
  const { h, sword, shield, axe, first, withAxe } = twoBuilds();
  const pieces = Object.keys(h.equipment).length;
  // A vaga 2 nunca foi usada: não guarda equipamento, e o herói segue vestido como estava.
  assert.deepEqual(first.gear, { changed: 0, missing: 0 });
  assert.deepEqual(first.hero.equipment, h.equipment);
  assert.deepEqual(saved(first.hero, 0)!.gear, gearRefs(h.equipment));
  assert.equal(Object.keys(gearRefs(h.equipment)).length, pieces);
  // A build em uso não leva o campo: o equipamento dela é o que o herói veste.
  assert.equal((first.hero.skills as { gear?: unknown }).gear, undefined);
  // Na build 2, o machado de 2 mãos mandou o escudo para a mochila.
  assert.equal(withAxe.equipment.secundaria, undefined);
  // Voltar à build 1 veste a espada e o escudo; o machado vai para a mochila.
  assert.deepEqual(savedGearPreview(withAxe, 0), {
    pieces,
    changed: 2,
    missing: 0,
  });
  const back = ok(swapBuild(withAxe, 0));
  assert.deepEqual(back.gear, { changed: 2, missing: 0 });
  assert.equal(back.hero.equipment.arma?.uid, sword.uid);
  assert.equal(back.hero.equipment.secundaria?.uid, shield.uid);
  assert.ok(back.hero.bag.some((x) => x.uid === axe.uid));
  // A build 2 guardou o machado: entrar nela de novo veste o machado e tira o escudo.
  const again = ok(swapBuild(back.hero, 1));
  assert.equal(again.hero.equipment.arma?.uid, axe.uid);
  assert.equal(again.hero.equipment.secundaria, undefined);
  assert.ok(again.hero.bag.some((x) => x.uid === shield.uid));
  // Nada some nem dobra, e o herói segue passando pela leitura do banco.
  assert.deepEqual(everything(again.hero), everything(withAxe));
  assert.deepEqual(everything(back.hero), everything(withAxe));
  const read = checkHero(JSON.parse(JSON.stringify(again.hero)));
  assert.ok(read.ok, JSON.stringify(read));
  assert.deepEqual(saved(read.hero, 0)!.gear, saved(again.hero, 0)!.gear);
});

test("D156: a peça guardada que não está mais com o herói é pulada, e fica a que ele veste", () => {
  const { sword, axe, withAxe } = twoBuilds();
  // A espada da build 1 foi descartada (vendida, no cofre e noutra classe dão no mesmo: não está na
  // mochila nem no corpo). O escudo guardado não cabe com o machado de 2 mãos, então também fica fora.
  const gone = ok(discardItem(withAxe, sword.uid)).hero;
  const preview = savedGearPreview(gone, 0)!;
  assert.equal(preview.missing, 1);
  assert.equal(preview.changed, 0);
  const r = ok(swapBuild(gone, 0));
  assert.deepEqual(r.gear, { changed: 0, missing: 1 });
  assert.equal(r.hero.equipment.arma?.uid, axe.uid);
  assert.equal(r.hero.equipment.secundaria, undefined);
  assert.deepEqual(everything(r.hero), everything(gone));
});

test("D156: a build guardada antes da regra não guarda equipamento, e a troca não mexe no que o herói veste", () => {
  const h = createHero("guerreiro", id);
  assert.ok(isV2(h.skills));
  // A build 1 guardada como era antes: sem o campo `gear`.
  const old = swapBuildV2(h.cls, h.skills, 1);
  assert.ok(old.ok);
  const axe = own({ slot: "arma", family: "machado" });
  const before = ok(
    equipItem({ ...h, skills: old.skills, bag: [axe] }, axe.uid),
  ).hero;
  assert.equal(saved(before, 0)!.gear, undefined);
  assert.equal(savedGearPreview(before, 0), null);
  const r = ok(swapBuild(before, 0));
  assert.deepEqual(r.gear, { changed: 0, missing: 0 });
  assert.deepEqual(r.hero.equipment, before.equipment);
  // A que saiu (a 2) já guarda: o machado.
  assert.equal(saved(r.hero, 1)!.gear!.arma, axe.uid);
});

test("D156: o equipamento guardado segue na build quando a classe evolui de tier ou a build volta em branco", () => {
  const { first } = twoBuilds();
  const refs = saved(first.hero, 0)!.gear;
  assert.ok(refs);
  const up = ok(evolveTier({ ...first.hero, job: 150 })).hero;
  assert.ok(isV2(up.skills) && up.skills.tier > 1);
  assert.deepEqual(saved(up, 0)!.gear, refs);
  // A leitura que acha a build guardada fora das regras (aqui, um tier que o job não paga) devolve a
  // build em branco: os pontos voltam, o equipamento dela fica.
  const down = fitHeroSkills({ ...up, job: 1 }, B, 1).hero;
  assert.ok(isV2(down.skills));
  assert.equal(down.skills.tier, 1);
  assert.deepEqual(saved(down, 0)!.gear, refs);
});
