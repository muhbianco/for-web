import assert from "node:assert/strict";
import test from "node:test";

import { MAX_SLOTS, skillPoints } from "../tree.ts";
import {
  type HeroSkillsV2,
  type SpendTargetV2,
  activeBuildSlot,
  addBuildSlotV2,
  BUILD_SLOTS,
  buildSlotCount,
  evolveV2,
  fitSkillsToJobV2,
  FREE_BUILD_SLOTS,
  freshHeroSkillsV2,
  learnableSkillsV2,
  pointsSpentV2,
  resetSkillsV2,
  savedBuildV2,
  spendV2,
  swapBuildV2,
} from "./build.ts";
import { KITS_V2 } from "./index.ts";

// As duas builds salvas da classe (GDD §8, D92): a troca não custa nada, cada build guarda os seus
// pontos, slots e IA, e as regras de tier e de pontos valem para as duas.

const CLS = "guerreiro";
const kit = KITS_V2[CLS]!;
const rank = (skill: string): SpendTargetV2 => ({ kind: "rank", skill });
const spend = (hs: HeroSkillsV2, job: number, ...targets: SpendTargetV2[]) => {
  let cur = hs;
  for (const t of targets) {
    const r = spendV2(CLS, job, cur, t);
    assert.ok(r.ok, `${JSON.stringify(t)}: ${r.ok ? "" : r.error}`);
    cur = r.skills;
  }
  return cur;
};
const swap = (hs: HeroSkillsV2, to: number) => {
  const r = swapBuildV2(CLS, hs, to);
  assert.ok(r.ok, r.ok ? "" : r.error);
  return r.skills;
};
/** Um guerreiro do job 30, T2, com 6 pontos no Golpe Provocador e uma IA escrita. */
const built = (): HeroSkillsV2 => {
  const t2 = evolveV2(CLS, 30, freshHeroSkillsV2(CLS));
  assert.ok(t2.ok);
  const hs = spend(
    t2.skills,
    30,
    ...Array.from({ length: 6 }, () => rank("golpe-provocador")),
  );
  return {
    ...hs,
    slots: ["golpe-provocador", "muralha-de-ferro"],
    ai: { "golpe-provocador": [{ kind: "soEmChefe" }] },
  };
};

test("builds salvas: a vaga nova começa em branco e a primeira fica guardada inteira", () => {
  const one = built();
  assert.equal(activeBuildSlot(one), 0);
  assert.equal(savedBuildV2(one, 1), null);
  const two = swap(one, 1);
  assert.equal(activeBuildSlot(two), 1);
  // Em branco: as skills do tier no rank 1, nada gasto, os slots na ordem da ficha, a IA padrão.
  assert.equal(pointsSpentV2(two), 0);
  const learned = learnableSkillsV2(kit, two.tier).map((s) => s.id);
  assert.deepEqual(Object.keys(two.ranks).sort(), [...learned].sort());
  assert.deepEqual(two.slots, learned.slice(0, MAX_SLOTS));
  assert.deepEqual(two.ai, {});
  // O tier e as redistribuições são da classe.
  assert.equal(two.tier, one.tier);
  assert.equal(two.resets, one.resets);
  // A primeira ficou guardada como estava.
  const kept = savedBuildV2(two, 0)!;
  assert.equal(pointsSpentV2(kept), 6);
  assert.deepEqual(kept.slots, one.slots);
  assert.deepEqual(kept.ai, one.ai);
  assert.equal(savedBuildV2(two, 1), null, "a vaga da ativa não guarda nada");
  // E o original não mudou.
  assert.equal(one.saved, undefined);
  assert.equal(pointsSpentV2(one), 6);
});

test("builds salvas: ir e voltar devolve cada build como estava, sem custo", () => {
  const one = built();
  let two = swap(one, 1);
  two = spend(two, 30, rank("grito-de-guerra"), rank("grito-de-guerra"));
  two = { ...two, slots: ["grito-de-guerra"] };
  const back = swap(two, 0);
  assert.equal(back.resets, one.resets, "trocar não gasta a redistribuição");
  assert.deepEqual(back.ranks, one.ranks);
  assert.deepEqual(back.slots, one.slots);
  assert.deepEqual(back.ai, one.ai);
  assert.deepEqual(back.tree, one.tree);
  assert.equal(pointsSpentV2(savedBuildV2(back, 1)!), 2);
  const again = swap(back, 1);
  assert.deepEqual(again.ranks, two.ranks);
  assert.deepEqual(again.slots, ["grito-de-guerra"]);
  // Cada build gasta os mesmos pontos do job por conta própria.
  assert.equal(pointsSpentV2(again), 2);
  assert.equal(pointsSpentV2(savedBuildV2(again, 0)!), 6);
});

test("builds salvas: a vaga que não existe e a que já está em uso são recusadas", () => {
  const one = built();
  const err = (to: number) => {
    const r = swapBuildV2(CLS, one, to);
    assert.ok(!r.ok);
    return r.error;
  };
  assert.equal(err(0), "vaga-ativa");
  // D149: a terceira vaga existe, mas esta classe não a abriu.
  assert.equal(err(FREE_BUILD_SLOTS), "vaga-fechada");
  assert.equal(err(BUILD_SLOTS), "vaga-invalida");
  assert.equal(err(-1), "vaga-invalida");
  assert.equal(err(0.5), "vaga-invalida");
});

test("builds salvas: a build guardada não divide nada com a ativa", () => {
  const one = built();
  const two = swap(one, 1);
  const kept = savedBuildV2(two, 0)!;
  kept.ranks["golpe-provocador"] = 1;
  kept.slots.length = 0;
  assert.equal(one.ranks["golpe-provocador"], 7);
  assert.equal(one.slots.length, 2);
});

test("builds salvas: redistribuir zera só a build em uso", () => {
  const two = spend(swap(built(), 1), 30, rank("grito-de-guerra"));
  const r = resetSkillsV2(CLS, two);
  assert.equal(pointsSpentV2(r.skills), 0);
  assert.equal(r.skills.resets, two.resets + 1);
  assert.equal(activeBuildSlot(r.skills), 1);
  assert.equal(pointsSpentV2(savedBuildV2(r.skills, 0)!), 6);
});

// D94: a regra de papel das explosões é escolha de como jogar, como os slots e a IA.
test("builds salvas: a regra das explosões é de cada build, não vaza na troca e passa pela redistribuição", () => {
  const free: HeroSkillsV2 = { ...built(), burstFree: true };
  const two = swap(free, 1);
  assert.equal(two.burstFree, undefined, "a build nova começa segurando");
  assert.equal(savedBuildV2(two, 0)!.burstFree, true);
  const back = swap(two, 0);
  assert.equal(back.burstFree, true);
  assert.equal(savedBuildV2(back, 1)!.burstFree, undefined);
  assert.equal(resetSkillsV2(CLS, back).skills.burstFree, true);
  assert.equal(fitSkillsToJobV2(CLS, 30, back).changed, false);
});

test("builds salvas: evoluir de tier ensina as skills novas nas duas builds", () => {
  const two = swap(built(), 1);
  const r = evolveV2(CLS, 45, two);
  assert.ok(r.ok);
  const t3 = learnableSkillsV2(kit, 3).map((s) => s.id);
  assert.deepEqual(Object.keys(r.skills.ranks).sort(), [...t3].sort());
  const kept = savedBuildV2(r.skills, 0)!;
  assert.deepEqual(Object.keys(kept.ranks).sort(), [...t3].sort());
  assert.equal(kept.ranks["golpe-provocador"], 7, "o que já tinha fica");
  // A guardada do herói original não foi mexida.
  assert.ok(Object.keys(savedBuildV2(two, 0)!.ranks).length < t3.length);
});

test("builds salvas: a guardada fora das regras volta em branco sozinha, sem mexer na ativa", () => {
  const two = spend(swap(built(), 1), 30, rank("grito-de-guerra"));
  // Dentro das regras: fica como está (o mesmo objeto).
  const same = fitSkillsToJobV2(CLS, 30, two);
  assert.ok(!same.changed);
  assert.equal(same.skills, two);
  // A guardada com mais pontos do que o job dá (o documento adulterado, ou a regra que mudou).
  const over = structuredClone(two);
  over.saved![0]!.ranks["golpe-provocador"] = 10;
  over.saved![0]!.ranks["muralha-de-ferro"] = 10;
  over.saved![0]!.ranks["grito-de-guerra"] = 10;
  over.saved![0]!.ranks["golpe-esmagador"] = 10;
  assert.ok(pointsSpentV2(over.saved![0]!) > skillPoints(30));
  const fit = fitSkillsToJobV2(CLS, 30, over);
  assert.ok(fit.changed);
  const kept = savedBuildV2(fit.skills, 0)!;
  assert.equal(pointsSpentV2(kept), 0);
  // Os slots dela ficam na frente; os livres recebem as outras skills, como na redistribuição.
  assert.deepEqual(kept.slots.slice(0, 2), two.saved![0]!.slots);
  assert.deepEqual(fit.skills.ranks, two.ranks, "a ativa não muda");
  assert.equal(fit.skills.resets, two.resets, "não gasta a redistribuição");
});

test("builds salvas: as vagas do documento ficam no formato certo", () => {
  const one = built();
  // Uma build na vaga da ativa e uma vaga a mais: a leitura arruma.
  const odd: HeroSkillsV2 = {
    ...one,
    active: 0,
    saved: [{ ranks: {}, forks: {}, tree: {}, slots: [], ai: {} }, null, null],
  };
  const fit = fitSkillsToJobV2(CLS, 30, odd);
  assert.ok(fit.changed);
  assert.deepEqual(fit.skills.saved, [null, null]);
  assert.equal(fit.skills.active, 0);
  assert.deepEqual(fit.skills.ranks, one.ranks);
  // O documento sem os campos (todo herói de antes) não é tocado.
  assert.ok(!fitSkillsToJobV2(CLS, 30, one).changed);
});

// A terceira vaga (GDD §8, D149): só existe na classe que a abriu no Mestre.

test("terceira vaga: aberta, começa em branco e as três builds vão e voltam inteiras", () => {
  const one = built();
  assert.equal(BUILD_SLOTS, 3);
  assert.equal(buildSlotCount(one), FREE_BUILD_SLOTS);
  const three = addBuildSlotV2(one)!;
  assert.equal(buildSlotCount(three), 3);
  // Abrir não mexe na build em uso nem troca de vaga, e a classe só abre uma.
  assert.deepEqual(
    { ...three, buildSlots: undefined },
    { ...one, buildSlots: undefined },
  );
  assert.equal(activeBuildSlot(three), 0);
  assert.equal(addBuildSlotV2(three), null);

  const c = swap(three, 2);
  assert.equal(activeBuildSlot(c), 2);
  assert.equal(pointsSpentV2(c), 0, "a terceira começa em branco");
  assert.equal(c.saved!.length, 3);
  assert.equal(pointsSpentV2(savedBuildV2(c, 0)!), 6);
  assert.equal(savedBuildV2(c, 1), null, "a segunda nunca foi usada");
  const c2 = spend(c, 30, rank("grito-de-guerra"), rank("grito-de-guerra"));
  // Da terceira para a segunda (em branco), e de volta para a primeira.
  const b = spend(swap(c2, 1), 30, rank("muralha-de-ferro"));
  assert.equal(pointsSpentV2(savedBuildV2(b, 2)!), 2);
  const a = swap(b, 0);
  assert.deepEqual(a.ranks, one.ranks);
  assert.deepEqual(a.slots, one.slots);
  assert.deepEqual(a.ai, one.ai);
  assert.equal(pointsSpentV2(savedBuildV2(a, 1)!), 1);
  assert.equal(pointsSpentV2(savedBuildV2(a, 2)!), 2);
  assert.equal(a.resets, one.resets, "nenhuma troca gasta a redistribuição");

  // A vaga é da classe: redistribuir zera só a build em uso e a vaga continua aberta.
  const reset = resetSkillsV2(CLS, a).skills;
  assert.equal(buildSlotCount(reset), 3);
  assert.equal(pointsSpentV2(reset), 0);
  assert.equal(pointsSpentV2(savedBuildV2(reset, 2)!), 2);
  // Evoluir de tier ensina as skills novas nas três.
  const t3 = evolveV2(CLS, 40, a);
  assert.ok(t3.ok);
  assert.equal(buildSlotCount(t3.skills), 3);
  const learned = learnableSkillsV2(kit, 3).map((s) => s.id);
  for (const build of [
    t3.skills,
    savedBuildV2(t3.skills, 1)!,
    savedBuildV2(t3.skills, 2)!,
  ])
    for (const id of learned) assert.ok(build.ranks[id], id);
});

test("terceira vaga: o documento só guarda build em vaga que a classe tem", () => {
  const one = built();
  const blank = { ranks: {}, forks: {}, tree: {}, slots: [], ai: {} };
  // Uma build na terceira vaga de quem não a abriu: a leitura tira só ela.
  const odd: HeroSkillsV2 = { ...one, active: 0, saved: [null, blank, blank] };
  assert.equal(savedBuildV2(odd, 2), null);
  const fit = fitSkillsToJobV2(CLS, 30, odd);
  assert.ok(fit.changed);
  assert.equal(fit.skills.saved!.length, FREE_BUILD_SLOTS);
  assert.deepEqual(fit.skills.ranks, one.ranks);
  // A ativa numa vaga que a classe não tem volta para a primeira.
  assert.equal(activeBuildSlot({ ...one, active: 2 }), 0);
  assert.equal(activeBuildSlot({ ...one, active: 2, buildSlots: 3 }), 2);
  // O número de vagas fora do que existe não abre nada a mais.
  assert.equal(buildSlotCount({ ...one, buildSlots: 7 }), BUILD_SLOTS);
  assert.equal(buildSlotCount({ ...one, buildSlots: 2.5 }), FREE_BUILD_SLOTS);
  assert.equal(buildSlotCount({ ...one, buildSlots: 0 }), FREE_BUILD_SLOTS);
  // A classe com as três em uso, dentro das regras, não é tocada na leitura.
  const full = spend(
    swap(spend(swap(addBuildSlotV2(one)!, 1), 30, rank("grito-de-guerra")), 2),
    30,
    rank("muralha-de-ferro"),
  );
  const same = fitSkillsToJobV2(CLS, 30, full);
  assert.ok(!same.changed);
  assert.equal(same.skills, full);
  // E a de duas vagas, de antes da D149, também não.
  const two = swap(one, 1);
  assert.ok(!fitSkillsToJobV2(CLS, 30, two).changed);
});
