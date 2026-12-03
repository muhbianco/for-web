import assert from "node:assert/strict";
import test from "node:test";

import { balance as B } from "../../formulas.ts";
import { freshHeroSkills, skillPoints } from "../tree.ts";
import {
  type HeroSkillsV2,
  type SpendTargetV2,
  evolveV2,
  finalTrack,
  fitSkillsToJobV2,
  freshHeroSkillsV2,
  isV2,
  pointsSpentV2,
  resetSkillsV2,
  setSlotsV2,
  spendV2,
  totalAbsorbableV2,
  trackBuild,
  trackPoints,
} from "./build.ts";
import { KITS_V2 } from "./index.ts";

/**
 * As regras de pontos da build nova (GDD §8), com o Guerreiro: custos, portas, exclusividade e o
 * que a redistribuição devolve.
 */

const CLS = "guerreiro";
const kit = KITS_V2[CLS]!;

/** Gasta e exige que tenha dado certo. */
function spend(
  hs: HeroSkillsV2,
  job: number,
  ...targets: SpendTargetV2[]
): HeroSkillsV2 {
  let cur = hs;
  for (const t of targets) {
    const r = spendV2(CLS, job, cur, t);
    assert.ok(r.ok, `${JSON.stringify(t)}: ${r.ok ? "" : r.error}`);
    cur = r.skills;
  }
  return cur;
}
const refuse = (hs: HeroSkillsV2, job: number, t: SpendTargetV2) => {
  const r = spendV2(CLS, job, hs, t);
  assert.ok(!r.ok, `${JSON.stringify(t)} devia ser recusado`);
  return r.error;
};
const times = <T>(n: number, t: T): T[] => Array.from({ length: n }, () => t);
const rank = (skill: string): SpendTargetV2 => ({ kind: "rank", skill });
const fund = (track: string, index: number): SpendTargetV2 => ({
  kind: "fundamental",
  track,
  index,
});
const notable = (track: string, index: number): SpendTargetV2 => ({
  kind: "notavel",
  track,
  index,
});

/** Um herói no tier 4 com tudo aprendido, sem pontos gastos. */
function tier4(): HeroSkillsV2 {
  const hs = freshHeroSkillsV2(CLS);
  for (const s of kit.skills) hs.ranks[s.id] = 1;
  return { ...hs, tier: 4 };
}

test("o herói novo começa no T1 com as três skills do T1 no rank 1 e nos slots", () => {
  const hs = freshHeroSkillsV2(CLS);
  assert.equal(hs.v, 2);
  assert.equal(hs.tier, 1);
  assert.deepEqual(Object.keys(hs.ranks), [
    "golpe-provocador",
    "grito-de-guerra",
    "golpe-esmagador",
  ]);
  assert.deepEqual(hs.slots, Object.keys(hs.ranks));
  assert.equal(pointsSpentV2(hs), 0);
  assert.ok(isV2(hs));
  assert.ok(!isV2(freshHeroSkills(CLS)));
});

test("cabem 280 pontos na classe e o herói no teto tem 149", () => {
  assert.equal(totalAbsorbableV2(kit), 280);
  assert.equal(skillPoints(B.cfg.levels.maxJob), 149);
});

test("rank: 1 ponto por rank até o 10", () => {
  let hs = freshHeroSkillsV2(CLS);
  hs = spend(hs, 150, ...times(9, rank("golpe-provocador")));
  assert.equal(hs.ranks["golpe-provocador"], 10);
  assert.equal(pointsSpentV2(hs), 9);
  assert.equal(refuse(hs, 150, rank("golpe-provocador")), "rank-no-teto");
});

test("sem pontos, nada é gasto; skill de tier acima não é aprendida", () => {
  const hs = freshHeroSkillsV2(CLS);
  assert.equal(refuse(hs, 1, rank("golpe-provocador")), "sem-pontos");
  assert.equal(
    refuse(hs, 150, rank("muralha-de-ferro")),
    "skill-nao-aprendida",
  );
  assert.equal(refuse(hs, 150, rank("nao-existe")), "skill-nao-aprendida");
});

test("bifurcação: I no rank 4 e II no rank 8, 3 pontos, A ou B e não troca", () => {
  let hs = freshHeroSkillsV2(CLS);
  const pick = (fork: 0 | 1, p: "a" | "b"): SpendTargetV2 => ({
    kind: "bifurcacao",
    skill: "golpe-provocador",
    fork,
    pick: p,
  });
  assert.equal(refuse(hs, 150, pick(0, "a")), "rank-insuficiente");
  hs = spend(hs, 150, ...times(3, rank("golpe-provocador")), pick(0, "b"));
  assert.deepEqual(hs.forks["golpe-provocador"], ["b", null]);
  assert.equal(pointsSpentV2(hs), 3 + 3);
  assert.equal(refuse(hs, 150, pick(0, "a")), "bifurcacao-escolhida");
  assert.equal(refuse(hs, 150, pick(1, "a")), "rank-insuficiente");
  hs = spend(hs, 150, ...times(4, rank("golpe-provocador")), pick(1, "a"));
  assert.deepEqual(hs.forks["golpe-provocador"], ["b", "a"]);
  assert.equal(pointsSpentV2(hs), 7 + 6);
  // Com 2 pontos livres a bifurcação de 3 não sai.
  const poor = spend(
    freshHeroSkillsV2(CLS),
    6,
    ...times(3, rank("grito-de-guerra")),
  );
  assert.equal(
    refuse(poor, 6, {
      kind: "bifurcacao",
      skill: "grito-de-guerra",
      fork: 0,
      pick: "a",
    }),
    "sem-pontos",
  );
});

test("trilha: fundamentais de 5 ranks; notáveis abrem com 0, 10, 20 e 30 pontos", () => {
  let hs = freshHeroSkillsV2(CLS);
  const T = "bastiao";
  // O primeiro notável abre com a trilha vazia.
  assert.equal(refuse(hs, 150, notable(T, 1)), "porta-fechada");
  hs = spend(hs, 150, notable(T, 0));
  assert.equal(trackPoints(trackBuild(hs, T)), 5);
  assert.equal(refuse(hs, 150, notable(T, 0)), "no-comprado");
  hs = spend(hs, 150, ...times(5, fund(T, 0)));
  assert.equal(refuse(hs, 150, fund(T, 0)), "no-no-teto");
  assert.equal(trackPoints(trackBuild(hs, T)), 10);
  hs = spend(hs, 150, notable(T, 1));
  assert.equal(refuse(hs, 150, notable(T, 2)), "porta-fechada");
  hs = spend(hs, 150, ...times(5, fund(T, 1)), notable(T, 2));
  assert.equal(trackPoints(trackBuild(hs, T)), 25);
  assert.equal(refuse(hs, 150, notable(T, 3)), "porta-fechada");
  hs = spend(hs, 150, ...times(5, fund(T, 2)), notable(T, 3));
  assert.equal(trackPoints(trackBuild(hs, T)), 35);
  assert.equal(refuse(hs, 150, fund("nao-existe", 0)), "trilha-inexistente");
  assert.equal(refuse(hs, 150, fund(T, 9)), "no-inexistente");
});

test("nó especial: 10 pontos com 25 na trilha", () => {
  let hs = freshHeroSkillsV2(CLS);
  const T = "berserker";
  hs = spend(hs, 150, ...[0, 1, 2, 3].flatMap((i) => times(5, fund(T, i))));
  assert.equal(
    refuse(hs, 150, { kind: "especial", track: T }),
    "porta-fechada",
  );
  hs = spend(hs, 150, notable(T, 0), { kind: "especial", track: T });
  assert.equal(trackPoints(trackBuild(hs, T)), 35);
  assert.equal(refuse(hs, 150, { kind: "especial", track: T }), "no-comprado");
});

test("especialização final: 40 na trilha, job 70, e o herói só tem uma", () => {
  const full = (hs: HeroSkillsV2, T: string) =>
    spend(
      hs,
      150,
      ...[0, 1, 2, 3].flatMap((i) => times(5, fund(T, i))),
      ...[0, 1, 2, 3].map((i) => notable(T, i)),
    );
  let hs = full(freshHeroSkillsV2(CLS), "bastiao");
  assert.equal(trackPoints(trackBuild(hs, "bastiao")), 40);
  assert.equal(
    refuse(hs, 69, { kind: "final", track: "bastiao" }),
    "job-insuficiente",
  );
  assert.equal(
    refuse(hs, 150, { kind: "final", track: "berserker" }),
    "porta-fechada",
  );
  hs = spend(hs, 150, { kind: "final", track: "bastiao" });
  assert.equal(finalTrack(hs), "bastiao");
  assert.equal(
    refuse(hs, 150, { kind: "final", track: "bastiao" }),
    "no-comprado",
  );
  // A segunda trilha chega aos 40, mas a final dela não sai.
  hs = full(hs, "berserker");
  assert.equal(
    refuse(hs, 150, { kind: "final", track: "berserker" }),
    "final-escolhida",
  );
});

test("o teto do job fecha a conta: 149 pontos, nem um a mais", () => {
  let hs = tier4();
  const job = B.cfg.levels.maxJob;
  // As 4 skills dos slots no máximo (60) e a trilha principal com a final (60): 120.
  for (const id of [
    "golpe-provocador",
    "muralha-de-ferro",
    "estandarte-de-guerra",
    "ultima-resistencia",
  ]) {
    hs = spend(hs, job, ...times(9, rank(id)));
    hs = spend(
      hs,
      job,
      { kind: "bifurcacao", skill: id, fork: 0, pick: "a" },
      { kind: "bifurcacao", skill: id, fork: 1, pick: "b" },
    );
  }
  assert.equal(pointsSpentV2(hs), 60);
  const T = "bastiao";
  hs = spend(
    hs,
    job,
    ...[0, 1, 2, 3].flatMap((i) => times(5, fund(T, i))),
    ...[0, 1, 2, 3].map((i) => notable(T, i)),
    { kind: "especial", track: T },
    { kind: "final", track: T },
  );
  assert.equal(pointsSpentV2(hs), 120);
  // Sobram 29: meia segunda trilha.
  hs = spend(
    hs,
    job,
    ...[0, 1, 2, 3].flatMap((i) => times(5, fund("berserker", i))),
  );
  hs = spend(hs, job, notable("berserker", 0));
  assert.equal(pointsSpentV2(hs), 145);
  hs = spend(hs, job, ...times(4, rank("contra-golpe")));
  assert.equal(pointsSpentV2(hs), 149);
  assert.equal(refuse(hs, job, rank("contra-golpe")), "sem-pontos");
});

test("gastar nunca muda o original", () => {
  const hs = freshHeroSkillsV2(CLS);
  const before = JSON.stringify(hs);
  spend(
    hs,
    150,
    rank("golpe-provocador"),
    fund("bastiao", 0),
    notable("bastiao", 0),
  );
  assert.equal(JSON.stringify(hs), before);
});

test("slots: até 4, sem repetir, só skill aprendida", () => {
  const hs = tier4();
  const ok = setSlotsV2(CLS, hs, [
    "ultima-resistencia",
    "golpe-esmagador",
    "redemoinho",
    "contra-golpe",
  ]);
  assert.ok(ok.ok);
  const err = (slots: string[], h = hs) => {
    const r = setSlotsV2(CLS, h, slots);
    return r.ok ? null : r.error;
  };
  assert.equal(err(["a", "b", "c", "d", "e"]), "slots-demais");
  assert.equal(err(["redemoinho", "redemoinho"]), "slot-repetido");
  assert.equal(err(["nao-existe"]), "slot-invalido");
  assert.equal(err(["redemoinho"], freshHeroSkillsV2(CLS)), "slot-invalido");
});

test("evolução: no marco de job, com ponto guardado ou não; aprende as skills do tier", () => {
  let hs = freshHeroSkillsV2(CLS);
  const err = (job: number, h: HeroSkillsV2) => {
    const r = evolveV2(CLS, job, h);
    return r.ok ? null : r.error;
  };
  assert.equal(err(19, hs), "marco-nao-alcancado");
  // Ponto guardado não segura a evolução (a regra da build antiga não vale aqui).
  assert.equal(err(20, hs), null);
  hs = spend(
    hs,
    20,
    ...times(9, rank("golpe-provocador")),
    ...times(9, rank("grito-de-guerra")),
    fund("bastiao", 0),
  );
  const r = evolveV2(CLS, 20, hs);
  assert.ok(r.ok);
  assert.equal(r.skills.tier, 2);
  assert.equal(r.skills.ranks["muralha-de-ferro"], 1);
  assert.equal(r.skills.ranks["estandarte-de-guerra"], 1);
  // O slot livre recebe a primeira skill nova, na ordem da ficha.
  assert.deepEqual(r.skills.slots, [
    "golpe-provocador",
    "grito-de-guerra",
    "golpe-esmagador",
    "muralha-de-ferro",
  ]);
  assert.equal(err(150, { ...tier4() }), "tier-maximo");
});

test("fora das regras, o herói recebe tudo de volta sem gastar a redistribuição", () => {
  // Tier acima do que o job dá.
  let hs = spend(
    tier4(),
    150,
    ...times(9, rank("redemoinho")),
    notable("bastiao", 0),
  );
  hs = { ...hs, slots: ["redemoinho", "golpe-provocador"], resets: 2 };
  const fit = fitSkillsToJobV2(CLS, 25, hs);
  assert.ok(fit.changed);
  assert.equal(fit.skills.tier, 2);
  assert.equal(pointsSpentV2(fit.skills), 0);
  assert.deepEqual(fit.skills.tree, {});
  assert.equal(fit.skills.ranks.redemoinho, undefined);
  assert.equal(fit.skills.resets, 2);
  assert.deepEqual(fit.skills.slots.slice(0, 1), ["golpe-provocador"]);
  assert.equal(fit.skills.slots.length, 4);
  // Gasto acima dos pontos do job.
  const over = spend(
    freshHeroSkillsV2(CLS),
    150,
    ...times(9, rank("golpe-provocador")),
  );
  assert.ok(fitSkillsToJobV2(CLS, 5, over).changed);
  // Dentro das regras, fica como está (o mesmo objeto).
  const fine = spend(freshHeroSkillsV2(CLS), 10, rank("golpe-provocador"));
  const same = fitSkillsToJobV2(CLS, 10, fine);
  assert.ok(!same.changed);
  assert.equal(same.skills, fine);
});

test("redistribuir: a 1ª é grátis, depois ouro fixo; os slots e a IA ficam", () => {
  let hs = spend(
    tier4(),
    150,
    ...times(9, rank("redemoinho")),
    notable("bastiao", 0),
  );
  hs = {
    ...hs,
    slots: ["redemoinho"],
    ai: { redemoinho: [{ kind: "sempre" }] },
  };
  const a = resetSkillsV2(CLS, hs);
  assert.equal(a.cost, 0);
  assert.equal(pointsSpentV2(a.skills), 0);
  assert.equal(a.skills.resets, 1);
  assert.equal(a.skills.tier, 4);
  assert.equal(a.skills.slots[0], "redemoinho");
  assert.deepEqual(a.skills.ai, { redemoinho: [{ kind: "sempre" }] });
  assert.equal(Object.keys(a.skills.ranks).length, 8);
  const b = resetSkillsV2(CLS, a.skills);
  assert.equal(b.cost, B.cfg.respec.fixedGold);
});

test("classe que ainda não virou não tem build nova", () => {
  // Com as sete classes na build nova (Fase 3, peças 9 a 11), o teste tira o kit de uma classe
  // e devolve no fim.
  const kit = KITS_V2.cacador;
  delete KITS_V2.cacador;
  try {
    const hs = freshHeroSkillsV2("cacador");
    assert.deepEqual(hs.ranks, {});
    const r = spendV2("cacador", 150, hs, rank("tiro-perfurante"));
    assert.ok(!r.ok && r.error === "classe-sem-kit");
  } finally {
    if (kit) KITS_V2.cacador = kit;
  }
});
