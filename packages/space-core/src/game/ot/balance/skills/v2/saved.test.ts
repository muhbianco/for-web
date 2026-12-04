import assert from "node:assert/strict";
import test from "node:test";

import { MAX_SLOTS, skillPoints } from "../tree.ts";
import {
  type HeroSkillsV2,
  type SpendTargetV2,
  activeBuildSlot,
  BUILD_SLOTS,
  evolveV2,
  fitSkillsToJobV2,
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
