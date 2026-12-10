import assert from "node:assert/strict";
import test from "node:test";

import { type ClassId, CLASSES } from "../../content.ts";
import { balance as B } from "../../formulas.ts";
import { SENDO_ALVO } from "../dsl.ts";
import { type HeroSkills, skillPoints } from "../tree.ts";
import {
  type HeroSkillsV2,
  evolveV2,
  evolvedSlots,
  fitSkillsToJobV2,
  freshHeroSkillsV2,
  pointsSpentV2,
  spendV2,
  trackBuild,
} from "./build.ts";
import { KITS_V2 } from "./index.ts";
import {
  applyPlan,
  migrateSkillsV1,
  planBuild,
  planFor,
  planPurchases,
  planTargets,
} from "./plan.ts";
import type { BuildPlan } from "./schema.ts";

/** Um herói da build antiga, com as mecânicas dadas. */
function v1(
  tier: HeroSkills["tier"],
  slots: string[],
  mechanics: Record<string, Record<string, number>> = {},
): HeroSkills {
  const builds: HeroSkills["builds"] = {};
  for (const id of new Set([...slots, ...Object.keys(mechanics)]))
    builds[id] = { potency: 5, efficiency: 0, mechanics: mechanics[id] ?? {} };
  return { tier, builds, slots, ai: {}, resets: 3 };
}

for (const kit of Object.values(KITS_V2)) {
  const cls = kit.cls;
  const ids = kit.skills.map((s) => s.id);
  /** A build zerada no último tier, com os slots dados. */
  const blankAt4 = (slots: string[]): HeroSkillsV2 => ({
    v: 2,
    tier: 4,
    ranks: Object.fromEntries(ids.map((id) => [id, 1])),
    forks: {},
    tree: {},
    slots: [...slots],
    ai: {},
    resets: 0,
  });

  test(`${cls}: as builds recomendadas falam de coisas que existem`, () => {
    assert.equal(new Set(kit.plans.map((p) => p.id)).size, kit.plans.length);
    for (const p of kit.plans) {
      assert.equal(p.slots.length, 4, `${p.id}: quatro slots`);
      assert.equal(new Set(p.slots).size, 4, `${p.id}: slots sem repetir`);
      for (const id of p.slots)
        assert.ok(ids.includes(id), `${p.id}: slot ${id}`);
      // Uma opção por bifurcação de cada skill: vale com os slots que o jogador escolher.
      assert.deepEqual(Object.keys(p.forks).sort(), [...ids].sort(), p.id);
      for (const t of p.tracks) {
        assert.ok(
          kit.tracks.some((x) => x.id === t.track),
          `${p.id}: trilha ${t.track}`,
        );
        for (const list of [t.f, t.n]) {
          assert.equal(new Set(list).size, list.length, `${p.id}: repetido`);
          assert.ok(
            list.every((i) => i >= 0 && i < 4),
            `${p.id}: índice`,
          );
        }
      }
      assert.equal(
        new Set(p.tracks.map((t) => t.track)).size,
        p.tracks.length,
        `${p.id}: trilha repetida`,
      );
      assert.ok(
        p.tracks.filter((t) => t.final).length <= 1,
        `${p.id}: uma especialização final`,
      );
    }
  });

  test(`${cls}: no job 150 cada build recomendada gasta os 149 pontos, sem compra recusada`, () => {
    for (const p of kit.plans) {
      // A compra uma a uma, para ver cada recusa.
      let cur = blankAt4(p.slots);
      const refused: string[] = [];
      for (const t of planTargets(p, cur.slots)) {
        const r = spendV2(cls, 150, cur, t);
        if (r.ok) cur = r.skills;
        else if (r.error === "sem-pontos") break;
        else refused.push(`${JSON.stringify(t)}: ${r.error}`);
      }
      assert.deepEqual(refused, [], p.id);
      assert.equal(pointsSpentV2(cur), 149, p.id);
      assert.deepEqual(cur.slots, p.slots, p.id);
      assert.deepEqual(cur, planBuild(cls, 150, p), p.id);
      // As skills dos slots no teto, com as duas bifurcações do plano.
      for (const id of p.slots) {
        assert.equal(cur.ranks[id], 10, `${p.id}: ${id}`);
        assert.deepEqual(cur.forks[id], p.forks[id], `${p.id}: ${id}`);
      }
    }
  });

  test(`${cls}: em qualquer job a build recomendada é legal e não guarda ponto à toa`, () => {
    for (const p of kit.plans)
      for (let job = 1; job <= 150; job++) {
        const hs = planBuild(cls, job, p);
        const free = skillPoints(job) - pointsSpentV2(hs);
        assert.ok(free >= 0, `${p.id} job ${job}: gastou demais`);
        // Para só quando falta ponto para a próxima compra (a mais cara custa 10).
        assert.ok(free < 10, `${p.id} job ${job}: ${free} pontos parados`);
        assert.equal(hs.tier, B.tierFor(job));
        assert.equal(
          fitSkillsToJobV2(cls, job, hs).changed,
          false,
          `${p.id} job ${job}: fora das regras`,
        );
      }
  });

  test(`${cls}: o plano não devolve ponto e não passa do que o herói tem`, () => {
    const p = kit.plans[0];
    const half = planBuild(cls, 60, p);
    // Os mesmos pontos, aplicados de novo: nada muda.
    assert.deepEqual(applyPlan(cls, 60, half, p), half);
    // Com mais job, continua de onde parou.
    const more = applyPlan(cls, 90, half, p);
    assert.ok(pointsSpentV2(more) > pointsSpentV2(half));
    for (const [id, rank] of Object.entries(half.ranks))
      assert.ok(more.ranks[id]! >= rank);
  });

  test(`${cls}: aplicar o plano por partes dá a mesma build que aplicar de uma vez`, () => {
    for (const p of kit.plans) {
      // No último tier (os slots já são os do plano), subindo o job de 7 em 7 por cima do que já
      // tem: é a build do job, sem rank fora da ordem (um passo do plano é um ponto de chegada,
      // não "mais um").
      let cur = blankAt4(p.slots);
      for (const job of [
        70, 77, 84, 91, 98, 105, 112, 119, 126, 133, 140, 150,
      ]) {
        cur = planPurchases(cls, job, cur, p).skills;
        assert.deepEqual(cur, planBuild(cls, job, p), `${p.id} job ${job}`);
        // De novo por cima: nada a comprar.
        assert.equal(planPurchases(cls, job, cur, p).bought.length, 0);
      }
    }
  });

  test(`${cls}: quem já gastou por conta própria continua do ponto em que o plano está`, () => {
    const p = kit.plans[0];
    const first = p.slots[0]!;
    // Sete ranks na primeira skill, à mão.
    let cur = blankAt4(p.slots);
    for (let i = 0; i < 7; i++) {
      const r = spendV2(cls, 150, cur, { kind: "rank", skill: first });
      assert.ok(r.ok);
      if (r.ok) cur = r.skills;
    }
    const { bought } = planPurchases(cls, 150, cur, p);
    // O plano não compra de novo os ranks que o herói já tem: só os 2 que faltam para o teto.
    assert.equal(
      bought.filter((t) => t.kind === "rank" && t.skill === first).length,
      2,
    );
    assert.equal(pointsSpentV2(planPurchases(cls, 150, cur, p).skills), 149);
  });
}

test("a build recomendada sai da empunhadura; sem nenhuma que sirva, a de grupo", () => {
  const kit = KITS_V2.guerreiro!;
  assert.equal(planFor(kit, { hands: 1, shield: true }).id, kit.plans[0].id);
  assert.equal(planFor(kit, { hands: 2, shield: false }).id, "berserker-solo");
  // Uma mão sem escudo: nenhuma pede isso, vale a de grupo.
  assert.equal(planFor(kit, { hands: 1, shield: false }).id, kit.plans[0].id);
});

// D120: ao evoluir, o jogo põe a skill nova no slot livre. Ela não é escolha do jogador: o padre
// ganhava o Purificar no job 20 e, por ele, a build de quem previne no lugar da de grupo.
test("D120: a skill que o jogo pôs no slot livre não muda a build recomendada de quem só evoluiu", () => {
  const wields = [
    { hands: 2, shield: false },
    { hands: 1, shield: false },
    { hands: 1, shield: true },
  ] as const;
  for (const kit of Object.values(KITS_V2)) {
    const cls = kit.cls;
    let hs = freshHeroSkillsV2(cls);
    assert.deepEqual(
      hs.slots,
      evolvedSlots(kit, 1),
      `${cls}: os slots de quem nasce`,
    );
    const born = wields.map((w) => planFor(kit, w, hs.slots).id);
    for (const job of [20, 40, 70]) {
      const e = evolveV2(cls, job, hs);
      assert.ok(e.ok, `${cls}: evolui no job ${job}`);
      if (!e.ok) continue;
      hs = e.skills;
      assert.deepEqual(
        hs.slots,
        evolvedSlots(kit, hs.tier),
        `${cls} T${hs.tier}`,
      );
      assert.deepEqual(
        wields.map((w) => planFor(kit, w, hs.slots).id),
        born,
        `${cls} T${hs.tier}: [${hs.slots.join(", ")}]`,
      );
    }
  }
});

test("migração: os slots ficam, os pontos voltam gastos e a redistribuição grátis volta", () => {
  const slots = [
    "grito-de-guerra",
    "golpe-provocador",
    "muralha-de-ferro",
    "estandarte-de-guerra",
  ];
  const old = v1(4, slots);
  old.ai["grito-de-guerra"] = [SENDO_ALVO];
  old.ai["skill-que-sumiu"] = [SENDO_ALVO];
  const hs = migrateSkillsV1("guerreiro", 150, old, { hands: 1, shield: true });
  assert.ok(hs);
  assert.equal(hs.v, 2);
  assert.equal(hs.tier, 4);
  assert.deepEqual(hs.slots, slots);
  assert.equal(hs.resets, 0);
  assert.deepEqual(hs.ai, { "grito-de-guerra": [SENDO_ALVO] });
  assert.equal(pointsSpentV2(hs), 149);
  // Os pontos de skill foram para as skills que ele usa, não para as do plano.
  for (const id of slots) assert.equal(hs.ranks[id], 10, id);
  assert.equal(hs.ranks["contra-golpe"], 1);
  // De escudo: a trilha do Bastião inteira.
  assert.equal(trackBuild(hs, "bastiao").final, true);
  assert.equal(fitSkillsToJobV2("guerreiro", 150, hs).changed, false);
});

test("migração: a bifurcação com nome de mecânica antiga segue a que ele tinha mais evoluída", () => {
  const old = v1(
    4,
    ["golpe-provocador", "grito-de-guerra", "muralha-de-ferro", "redemoinho"],
    {
      "golpe-provocador": { desafio: 2, "quebra-guarda": 5 },
      "muralha-de-ferro": { "espinhos-de-aco": 4 },
      // Empate: vale a do plano.
      "grito-de-guerra": { intimidar: 0 },
    },
  );
  const hs = migrateSkillsV1("guerreiro", 150, old, {
    hands: 1,
    shield: true,
  })!;
  const plan = KITS_V2.guerreiro!.plans[0];
  // Quebra-Guarda (B) tinha mais ups que Desafio (A), a do plano.
  assert.equal(plan.forks["golpe-provocador"]![0], "a");
  assert.deepEqual(hs.forks["golpe-provocador"], ["b", "a"]);
  // Espinhos de Aço (A) contra a Muralha Viva (B) do plano; a II sem mecânica antiga segue o plano.
  assert.equal(plan.forks["muralha-de-ferro"]![0], "b");
  assert.deepEqual(hs.forks["muralha-de-ferro"], [
    "a",
    plan.forks["muralha-de-ferro"]![1],
  ]);
  assert.deepEqual(hs.forks["grito-de-guerra"], plan.forks["grito-de-guerra"]);
});

test("migração: de duas mãos o herói recebe a build de duas mãos", () => {
  const old = v1(4, ["golpe-provocador", "redemoinho"]);
  const hs = migrateSkillsV1("guerreiro", 150, old, {
    hands: 2,
    shield: false,
  })!;
  assert.equal(trackBuild(hs, "berserker").final, true);
  // Nenhum ponto no bloqueio, que pede escudo.
  assert.equal(trackBuild(hs, "bastiao").f[0], 0);
  // Os slots dele primeiro; os buracos, com as skills do plano.
  assert.deepEqual(hs.slots.slice(0, 2), ["golpe-provocador", "redemoinho"]);
  assert.equal(hs.slots.length, 4);
  assert.equal(pointsSpentV2(hs), 149);
});

test("migração: skill que mudou de tier sai do slot e o buraco é preenchido", () => {
  // Na build antiga a Última Resistência é T3; na nova, T4.
  const old = v1(3, [
    "golpe-provocador",
    "ultima-resistencia",
    "muralha-de-ferro",
    "redemoinho",
  ]);
  const hs = migrateSkillsV1("guerreiro", 50, old, { hands: 1, shield: true })!;
  assert.equal(hs.tier, 3);
  assert.equal(hs.ranks["ultima-resistencia"], undefined);
  assert.equal(hs.slots.length, 4);
  assert.ok(!hs.slots.includes("ultima-resistencia"));
  assert.deepEqual(hs.slots.slice(0, 3), [
    "golpe-provocador",
    "muralha-de-ferro",
    "redemoinho",
  ]);
  assert.ok(pointsSpentV2(hs) <= skillPoints(50));
  assert.equal(fitSkillsToJobV2("guerreiro", 50, hs).changed, false);
});

test("migração: o tier não passa do que o job dá, e classe que não virou não migra", () => {
  const old = v1(4, ["golpe-provocador"]);
  const hs = migrateSkillsV1("guerreiro", 25, old, { hands: 1, shield: true })!;
  assert.equal(hs.tier, 2);
  const waiting = (Object.keys(CLASSES) as ClassId[]).find((c) => !KITS_V2[c]);
  if (waiting)
    assert.equal(
      migrateSkillsV1(waiting, 150, v1(4, []), { hands: 2, shield: false }),
      null,
    );
});

// --- As opções do plano que o Mago trouxe (D84): as skills primeiro e a especialização que pede
// uma skill. Valem para qualquer classe; os testes usam o plano do Guerreiro. ---

const isSkillBuy = (t: { kind: string }) =>
  t.kind === "rank" || t.kind === "bifurcacao";

test("plano: com skillsFirst as compras são as mesmas, e as das skills vêm logo depois do primeiro nó", () => {
  const usual = KITS_V2.guerreiro!.plans[0]!;
  const plan: BuildPlan = { ...usual, skillsFirst: true };
  const a = planTargets(usual, usual.slots);
  const b = planTargets(plan, plan.slots);
  const key = (t: unknown) => JSON.stringify(t);
  assert.deepEqual(b.map(key).sort(), a.map(key).sort());
  // O primeiro nó da trilha principal continua na frente.
  assert.deepEqual(b[0], a[0]);
  assert.ok(!isSkillBuy(b[0]!));
  // Depois dele, todas as compras de skill, e só então o resto das trilhas.
  const skillBuys = b.filter(isSkillBuy).length;
  assert.ok(b.slice(1, 1 + skillBuys).every(isSkillBuy));
  assert.ok(!b.slice(1 + skillBuys).some(isSkillBuy));
  // Na ordem de sempre a trilha principal entra no meio das skills.
  assert.ok(!a.slice(1, 1 + skillBuys).every(isSkillBuy));
});

test("plano: com skillsFirst o job 66 tem as quatro skills no teto, e o 150 gasta o mesmo", () => {
  const usual = KITS_V2.guerreiro!.plans[0]!;
  const plan: BuildPlan = { ...usual, skillsFirst: true };
  const max = B.cfg.build.rankMax;
  const hs = planBuild("guerreiro", 66, plan);
  assert.equal(hs.slots.length, 4);
  for (const id of hs.slots) {
    assert.equal(hs.ranks[id], max, id);
    assert.equal(hs.forks[id]?.length, 2, id);
  }
  assert.ok(pointsSpentV2(hs) <= skillPoints(66));
  // Sem a opção, no mesmo job alguma skill ainda está no meio do caminho.
  const mid = planBuild("guerreiro", 66, usual);
  assert.ok(mid.slots.some((id) => (mid.ranks[id] ?? 1) < max));
  assert.equal(
    pointsSpentV2(planBuild("guerreiro", 150, plan)),
    pointsSpentV2(planBuild("guerreiro", 150, usual)),
  );
});

test("plano: a especialização com specialIfSlot só entra com a skill no slot", () => {
  const g = KITS_V2.guerreiro!.plans[0]!;
  const main = g.tracks[0]!;
  const [asks, bars, other] = g.slots as [string, string, string];
  const plan: BuildPlan = {
    ...g,
    tracks: [
      {
        track: main.track,
        f: main.f,
        n: main.n,
        special: true,
        specialIfSlot: asks,
        specialUnlessSlot: bars,
      },
    ],
  };
  const special = (slots: string[]) =>
    planTargets(plan, slots).some((t) => t.kind === "especial");
  assert.equal(special([asks]), true);
  assert.equal(special([asks, other]), true);
  // Sem a skill que ela pede, fica de fora, e os pontos sobram para o resto do plano.
  assert.equal(special([other]), false);
  assert.equal(special([]), false);
  // A skill que barra (specialUnlessSlot) vence a que pede.
  assert.equal(special([asks, bars]), false);
});
