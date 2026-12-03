import assert from "node:assert/strict";
import test from "node:test";

import { fight } from "../../combat/fight.ts";
import type {
  Effect,
  EnemyInput,
  FighterInput,
  SkillDef,
} from "../../combat/types.ts";
import type { FamilyId } from "../../content.ts";
import type { BalanceHero } from "../../equipment.ts";
import { heroFighter } from "../../fighter.ts";
import { balance as B } from "../../formulas.ts";
import { reference as R } from "../../reference.ts";
import { referenceSkills } from "../../sim/encounters.ts";
import { type HeroSkills, MAX_SLOTS, skillPoints } from "../tree.ts";
import {
  type HeroSkillsV2,
  type TrackBuild,
  emptyTrack,
  fitSkillsToJobV2,
  freshHeroSkillsV2,
  pointsSpentV2,
  trackBuild,
} from "./build.ts";
import { compileBuildV2, compileSkillV2 } from "./compile.ts";
import { KITS_V2 } from "./index.ts";
import { applyPlan, migrateSkillsV1, planBuild, planFor } from "./plan.ts";
import type { ForkPick, SkillContentV2 } from "./schema.ts";

/**
 * A ficha do Mago (08c) na build nova: a Sintonia, as oito skills, as três trilhas, o que a
 * compilação ganhou para elas (`soma`, `semEscola`, `conjuraEscola`, a sequência do recurso, a
 * escala por tipo de efeito, o Escudo de Mana na taxa de apoio), as builds e a migração do herói
 * antigo. As regras de luta de cada nó têm teste próprio em `combat/talents.test.ts`; a prova de
 * que nada é inerte na luta está em `inert.test.ts`.
 */

const CLS = "mago";
const kit = KITS_V2[CLS]!;
const L = 150;
const PER_RANK = B.cfg.build.rankPerPoint;
const PER_SUPPORT = B.cfg.build.supportPerPoint;
/** O número principal e o de apoio no rank dado. */
const main = (rank: number) => 1 + PER_RANK * (rank - 1);
const support = (rank: number) => 1 + PER_SUPPORT * (rank - 1);

const content = (id: string): SkillContentV2 => {
  const s = kit.skills.find((x) => x.id === id);
  assert.ok(s, `skill ${id}`);
  return s;
};
const compiled = (
  id: string,
  rank = 1,
  forks: (ForkPick | null)[] = [],
): SkillDef => compileSkillV2(content(id), { rank, forks });
const effect = <T extends Effect["type"]>(s: SkillDef, type: T, nth = 0) => {
  const e = s.effects.filter((x) => x.type === type)[nth];
  assert.ok(e, `${s.id}: efeito ${type} #${nth}`);
  return e as Extract<Effect, { type: T }>;
};
const has = (s: SkillDef, type: Effect["type"]) =>
  s.effects.some((x) => x.type === type);
const coef = (s: SkillDef) => effect(s, "dano").parts[0]!.coef;
const near = (actual: number, expected: number, what: string) =>
  assert.ok(
    Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
    `${what}: ${actual} contra ${expected}`,
  );

/** Tudo aprendido, no tier 4, com os slots dados e as trilhas dadas. */
function build(
  slots: string[],
  o: {
    rank?: number;
    forks?: Record<string, (ForkPick | null)[]>;
    tree?: Record<string, Partial<TrackBuild>>;
  } = {},
): HeroSkillsV2 {
  const hs = freshHeroSkillsV2(CLS);
  for (const s of kit.skills) hs.ranks[s.id] = o.rank ?? 1;
  const tree: HeroSkillsV2["tree"] = {};
  for (const [id, t] of Object.entries(o.tree ?? {}))
    tree[id] = { ...emptyTrack(), ...t };
  return { ...hs, tier: 4, slots, forks: o.forks ?? {}, tree };
}
const ALL = kit.skills.map((s) => s.id);
const FIRST = ALL.slice(0, MAX_SLOTS);
const LAST = ALL.slice(MAX_SLOTS);
const FUNDAMENTALS: Partial<TrackBuild> = { f: [5, 5, 5, 5] };
const NOTABLES: Partial<TrackBuild> = { n: [true, true, true, true] };
const patch = (hs: HeroSkillsV2, hands: 1 | 2 = 2) =>
  compileBuildV2(kit, hs, { hands }, B);
const skillOf = (p: ReturnType<typeof patch>, id: string): SkillDef => {
  const s = p.skills.find((x) => x.id === id);
  assert.ok(s, `skill ${id} no lutador`);
  return s;
};
const idsOf = (p: ReturnType<typeof patch>) => p.skills.map((s) => s.id);

/** O mago de referência com a arma dada, sem nada na outra mão. */
function heroWith(family: FamilyId): BalanceHero {
  const hero = structuredClone(R.referenceBalanceHero(CLS, L));
  assert.ok(hero.equipment.arma, "o mago de referência tem arma");
  hero.equipment.arma.family = family;
  delete hero.equipment.secundaria;
  return hero;
}

// ------------------------------------------------------------------ a ficha

test("ficha: 8 skills (3 no T1, 2 no T2, 2 no T3, 1 no T4), a assinatura no T2 e 3 trilhas", () => {
  assert.equal(kit.skills.length, 8);
  const perTier = [1, 2, 3, 4].map(
    (t) => kit.skills.filter((s) => s.tier === t).length,
  );
  assert.deepEqual(perTier, [3, 2, 2, 1]);
  const signature = kit.skills.filter((s) => s.signature);
  assert.deepEqual(
    signature.map((s) => [s.id, s.tier, s.signature]),
    [["convergencia-arcana", 2, "impeto"]],
  );
  assert.equal(kit.tracks.length, 3);
  const ids = [
    ...kit.skills.map((s) => s.id),
    ...kit.skills.flatMap((s) => s.forks.flatMap((f) => [f.a.id, f.b.id])),
    ...kit.tracks.flatMap((t) => [
      t.id,
      ...t.fundamentals.map((n) => n.id),
      ...t.notables.map((n) => n.id),
      t.special.id,
      t.final.id,
    ]),
  ];
  assert.equal(new Set(ids).size, ids.length, "ids repetidos na ficha");
  for (const s of kit.skills) {
    assert.equal(s.cls, CLS);
    assert.equal(s.forks.length, 2);
    assert.ok(s.text.length > 0 && s.ai.length > 0, s.id);
  }
  // A build de quem caça sozinho existe e não é a de grupo.
  assert.ok(kit.plans.some((p) => p.id === kit.solo));
  assert.notEqual(kit.solo, kit.plans[0].id);
});

test("toda skill compila em qualquer rank e combinação de bifurcação", () => {
  const picks: (ForkPick | null)[] = [null, "a", "b"];
  const finite = (v: unknown, where: string): void => {
    if (typeof v === "number") assert.ok(Number.isFinite(v), where);
    else if (v && typeof v === "object")
      for (const [k, x] of Object.entries(v)) finite(x, `${where}.${k}`);
  };
  for (const s of kit.skills)
    for (const rank of [1, 4, 8, 10])
      for (const i of picks)
        for (const ii of picks) {
          const d = compiled(s.id, rank, [i, ii]);
          const where = `${s.id} r${rank} ${i}/${ii}`;
          assert.ok(d.effects.length > 0, `${where}: sem efeito`);
          assert.ok(d.cooldownMs > 0 && d.manaPct >= 0, where);
          finite(d, where);
        }
});

test("nenhuma opção de bifurcação é inerte, e A é diferente de B", () => {
  for (const s of kit.skills) {
    const base = JSON.stringify(compiled(s.id, 10));
    s.forks.forEach((f, i) => {
      const pick = (p: ForkPick) => {
        const forks: (ForkPick | null)[] = [null, null];
        forks[i] = p;
        return JSON.stringify(compiled(s.id, 10, forks));
      };
      const a = pick("a");
      const b = pick("b");
      assert.notEqual(a, base, `${s.id}: ${f.a.id} não muda nada`);
      assert.notEqual(b, base, `${s.id}: ${f.b.id} não muda nada`);
      assert.notEqual(a, b, `${s.id}: ${f.a.id} = ${f.b.id}`);
    });
  }
});

test("nenhum nó de trilha é inerte", () => {
  const print = (hs: HeroSkillsV2) => JSON.stringify(patch(hs));
  const changes = (tree: Record<string, Partial<TrackBuild>>): boolean =>
    [FIRST, LAST].some(
      (slots) => print(build(slots, { tree })) !== print(build(slots)),
    );
  for (const t of kit.tracks) {
    t.fundamentals.forEach((n, i) => {
      const f = [0, 0, 0, 0];
      f[i] = 1;
      assert.ok(changes({ [t.id]: { f } }), `${t.id}: ${n.id} não muda nada`);
    });
    t.notables.forEach((n, i) => {
      const got = [false, false, false, false];
      got[i] = true;
      assert.ok(
        changes({ [t.id]: { n: got } }),
        `${t.id}: ${n.id} não muda nada`,
      );
    });
    assert.ok(changes({ [t.id]: { s: true } }), `${t.id}: ${t.special.id}`);
    assert.ok(changes({ [t.id]: { final: true } }), `${t.id}: ${t.final.id}`);
  }
});

// ------------------------------------------------------------------ a Sintonia e as skills

test("Sintonia: a terceira seguida do mesmo elemento, +30% e o extra de cada escola; não se guarda", () => {
  assert.deepEqual(patch(build(FIRST)).resource, {
    id: "sintonia",
    max: 2,
    start: 0,
    carryPct: 0,
    gain: [],
    streak: {
      at: 3,
      bonus: 0.3,
      extras: {
        arcano: { manaPct: 0.05 },
        gelo: { stunMs: 1000, impact: 10 },
        fogo: { spread: "queimadura" },
      },
    },
  });
  // Cada magia de dano tem um elemento; o Escudo e a Convergência não mexem na conta.
  const schools = Object.fromEntries(
    kit.skills.map((s) => [s.id, compiled(s.id).school ?? null]),
  );
  assert.deepEqual(schools, {
    "seta-arcana": "arcano",
    "explosao-de-fogo": "fogo",
    "lanca-de-gelo": "gelo",
    "escudo-de-mana": null,
    "convergencia-arcana": null,
    nevasca: "gelo",
    "raio-em-cadeia": "arcano",
    meteoro: "fogo",
  });
});

test("Seta Arcana: 120% do MATQ a cada 3 s, Seta Dupla, Seta Pesada, Fluxo e Sobrecarga Inicial", () => {
  const base = compiled("seta-arcana");
  near(coef(base), 1.2, "a seta");
  assert.equal(base.cooldownMs, 3000);
  near(coef(compiled("seta-arcana", 10)), 1.2 * main(10), "no rank 10");
  // A 2ª seta é igual à primeira, no rank dela.
  const twin = compiled("seta-arcana", 10, ["a", null]);
  assert.deepEqual(twin.hooks, [
    { on: "acerto", chance: 0.4, effects: [effect(twin, "dano")] },
  ]);
  const heavy = compiled("seta-arcana", 10, ["b", null]);
  near(coef(heavy), 2.4 * main(10), "a Seta Pesada");
  assert.equal(heavy.cooldownMs, 5000);
  assert.equal(heavy.hooks, undefined);
  assert.deepEqual(compiled("seta-arcana", 10, [null, "a"]).hooks, [
    { on: "fluxo", seconds: 0.3 },
  ]);
  assert.deepEqual(compiled("seta-arcana", 10, [null, "b"]).hooks, [
    { on: "bonus", when: "alvoAcima70", value: 0.25 },
  ]);
});

test("Explosão de Fogo: a sala e Queimando, só contra 2 ou mais; Combustão, Bola de Fogo, Inferno e Ignição", () => {
  const base = compiled("explosao-de-fogo");
  const hit = effect(base, "dano");
  near(hit.parts[0]!.coef, 0.85, "o golpe");
  assert.equal(hit.targets, "area");
  const burn = effect(base, "dot");
  near(burn.coefPerSec, 0.15, "Queimando");
  assert.equal(burn.durationMs, 4000);
  assert.equal(burn.kind, "queimadura");
  assert.equal(burn.targets, "area");
  assert.deepEqual(base.condition, [{ kind: "inimigos", min: 2 }]);
  assert.deepEqual(compiled("explosao-de-fogo", 10, ["a", null]).hooks, [
    { on: "bonus", when: "3+inimigos", value: 0.3 },
  ]);
  // A Bola de Fogo é de alvo único e sai sempre.
  const ball = compiled("explosao-de-fogo", 10, ["b", null]);
  near(coef(ball), 1.9 * main(10), "a Bola de Fogo");
  assert.equal(effect(ball, "dano").targets, undefined);
  near(effect(ball, "dot").coefPerSec, 0.3 * main(10), "a queimadura em dobro");
  assert.equal(effect(ball, "dot").targets, "alvo");
  assert.deepEqual(ball.condition, [{ kind: "sempre" }]);
  assert.equal(compiled("explosao-de-fogo", 10, [null, "a"]).cooldownMs, 7000);
  assert.equal(
    effect(compiled("explosao-de-fogo", 10, [null, "b"]), "dot").upfront,
    1,
  );
});

test("Lança de Gelo: o golpe e o Gelado com a lentidão; Estilhaçar, Gelo Fino, Lança Tripla e Coração de Gelo", () => {
  const base = compiled("lanca-de-gelo");
  near(coef(base), 1.35, "a lança");
  assert.equal(base.cooldownMs, 4000);
  assert.deepEqual(effect(base, "estado"), {
    type: "estado",
    state: "gelado",
    durationMs: 5000,
    targets: "alvo",
  });
  const slow = effect(base, "debuff");
  assert.equal(slow.stat, "velocidade");
  near(slow.value, 0.2, "a lentidão");
  near(slow.bossValue!, 0.1, "metade no chefe");
  assert.equal(slow.durationMs, 5000);
  assert.deepEqual(compiled("lanca-de-gelo", 10, ["a", null]).hooks, [
    { on: "bonus", when: "estado", state: "gelado", value: 0.3 },
  ]);
  const thin = effect(compiled("lanca-de-gelo", 10, ["b", null]), "debuff");
  near(thin.value, 0.3, "Gelo Fino");
  near(thin.bossValue!, 0.3, "inteira no chefe");
  // A Lança Tripla salta, cada salto mais fraco, e o Gelado vai em cada um dos três.
  const triple = compiled("lanca-de-gelo", 10, [null, "a"]);
  assert.deepEqual(effect(triple, "dano").targets, {
    kind: "cadeia",
    hops: 2,
    falloff: 0.4,
  });
  assert.equal(effect(triple, "estado").targets, "area");
  assert.equal(effect(triple, "estado").max, 3);
  assert.equal(effect(triple, "debuff").max, 3);
  const heart = effect(compiled("lanca-de-gelo", 10, [null, "b"]), "escudo");
  assert.equal(heart.target, "proprio");
  near(heart.coefMatk!, 0.04 * main(10), "o Coração de Gelo");
  assert.equal(heart.durationMs, 6000);
});

test("apoio: o Escudo de Mana sobe 3% por rank; Barreira, Escudo Prismático, Retorno Arcano e Implosão", () => {
  const base = compiled("escudo-de-mana");
  assert.equal(base.manaPct, 0);
  assert.deepEqual(base.condition, [
    { kind: "sendoAlvo" },
    { kind: "meuHpAbaixo", pct: 0.6 },
  ]);
  const guard = (rank: number, forks: (ForkPick | null)[] = []) =>
    effect(compiled("escudo-de-mana", rank, forks), "escudoDeMana");
  near(guard(1).pct, 0.32, "o escudo");
  assert.equal(guard(1).durationMs, 12000);
  // compila: a fração que a mana paga cresce na taxa de apoio, não na do número principal.
  near(guard(10).pct, 0.32 * support(10), "no rank 10");
  assert.ok(guard(10).pct < 0.32 * main(10));
  near(guard(10, ["a", null]).pct, 0.47 * support(10), "a Barreira");
  // O Prismático divide com o aliado, e as duas metades sobem juntas.
  const prism = compiled("escudo-de-mana", 10, ["b", null]);
  near(effect(prism, "escudoDeMana").pct, 0.16 * support(10), "no mago");
  near(effect(prism, "escudoDeMana").ally!, 0.16 * support(10), "no aliado");
  assert.deepEqual(prism.condition, [
    { kind: "sendoAlvo" },
    { kind: "meuHpAbaixo", pct: 0.6 },
    { kind: "aliadoAbaixo", pct: 0.6 },
  ]);
  assert.deepEqual(compiled("escudo-de-mana", 10, [null, "a"]).hooks, [
    { on: "manaVolta", pct: 0.5 },
  ]);
  assert.equal(guard(10, [null, "b"]).burst, 1);
});

test("apoio: a Convergência é o Ímpeto e sobe 3% por rank; Maré, Alinhamento, Mente Clara e Ressonância", () => {
  const surge = (rank: number, forks: (ForkPick | null)[] = []) =>
    effect(compiled("convergencia-arcana", rank, forks), "buff");
  assert.equal(surge(1).stat, "dano");
  assert.equal(surge(1).target, "grupo");
  near(surge(1).value, 0.08, "o Ímpeto");
  assert.equal(surge(1).durationMs, 20000);
  near(surge(10).value, 0.08 * support(10), "no rank 10");
  // A Maré não tem prazo: vale enquanto o mago viver.
  const tide = surge(10, ["a", null]);
  near(tide.value, 0.06 * support(10), "a Maré");
  assert.equal(tide.aura, true);
  near(surge(10, ["b", null]).value, 0.12 * support(10), "o Alinhamento");
  assert.equal(surge(10, ["b", null]).durationMs, 8000);
  // O que vem junto dura o que a Convergência dura, com ou sem prazo.
  const clear = compiled("convergencia-arcana", 10, [null, "a"]);
  const cost = effect(clear, "buff", 1);
  assert.equal(cost.stat, "custoMana");
  assert.equal(cost.target, "grupo");
  assert.equal(cost.durationMs, 20000);
  const free = effect(
    compiled("convergencia-arcana", 10, ["a", "b"]),
    "buff",
    1,
  );
  assert.equal(free.stat, "escolaLivre");
  assert.equal(free.target, "proprio");
  assert.equal(free.aura, true);
});

test("Nevasca: o dano por segundo e o Gelado que passa dela; Congelar, Granizo, Tempestade e Zero Absoluto", () => {
  const base = compiled("nevasca");
  const storm = effect(base, "dot");
  near(storm.coefPerSec, 0.52, "por segundo");
  assert.equal(storm.durationMs, 6000);
  assert.equal(storm.targets, "area");
  assert.equal(effect(base, "estado").durationMs, 8000);
  assert.equal(effect(base, "debuff").durationMs, 8000);
  const freeze = compiled("nevasca", 10, ["a", null]);
  assert.deepEqual(effect(freeze, "dot").tickStun, {
    chance: 0.2,
    durationMs: 1000,
  });
  assert.equal(freeze.impact, 10);
  // O Granizo troca o Gelado por dano.
  const hail = compiled("nevasca", 10, ["b", null]);
  near(effect(hail, "dot").coefPerSec, 0.52 * main(10) * 1.3, "o Granizo");
  assert.ok(!has(hail, "estado") && !has(hail, "debuff"));
  const long = compiled("nevasca", 10, [null, "a"]);
  assert.equal(effect(long, "dot").durationMs, 9000);
  assert.equal(effect(long, "estado").durationMs, 11000);
  assert.equal(effect(long, "debuff").durationMs, 11000);
  const zero = effect(compiled("nevasca", 10, [null, "b"]), "dot").end;
  assert.equal(zero?.state, "gelado");
  near(zero!.coef, 1.3 * main(10), "o Zero Absoluto no rank 10");
});

test("Raio em Cadeia: o alvo e 3 saltos; Condutor, Relâmpago, Sobretensão e Estática", () => {
  const base = compiled("raio-em-cadeia");
  near(coef(base), 1.8, "o raio");
  assert.deepEqual(effect(base, "dano").targets, {
    kind: "cadeia",
    hops: 3,
    falloff: 0.2,
  });
  assert.equal(base.cooldownMs, 10000);
  near(
    coef(compiled("raio-em-cadeia", 10, ["a", null])),
    1.8 * main(10) * 1.3,
    "Condutor",
  );
  const bolt = compiled("raio-em-cadeia", 10, ["b", null]);
  near(coef(bolt), 2.85 * main(10), "o Relâmpago");
  assert.equal(effect(bolt, "dano").targets, undefined);
  assert.equal(
    effect(compiled("raio-em-cadeia", 10, [null, "a"]), "dano").back,
    0.1,
  );
  assert.deepEqual(compiled("raio-em-cadeia", 10, [null, "b"]).hooks, [
    { on: "bonus", when: "repetido", value: 0.1, max: 3 },
  ]);
});

test("Meteoro: a sala, a conjuração e a Postura; Chuva de Meteoros, Cometa, Cratera e Impacto Certo", () => {
  const base = compiled("meteoro");
  near(coef(base), 2.25, "o meteoro");
  assert.equal(effect(base, "dano").targets, "area");
  assert.equal(base.castMs, 2000);
  assert.equal(base.cooldownMs, 30000);
  assert.equal(base.impact, 20);
  assert.deepEqual(base.condition, [
    { kind: "soEmChefe" },
    { kind: "inimigos", min: 3 },
  ]);
  const rain = compiled("meteoro", 10, ["a", null]);
  near(coef(rain), 2.25 * main(10) * 1.1, "a Chuva");
  assert.deepEqual(rain.hooks, [{ on: "repete", pct: 0.4 }]);
  // O Cometa troca a escola da skill: é o que os preços por escola leem.
  const comet = compiled("meteoro", 10, ["b", null]);
  assert.equal(comet.school, "gelo");
  near(coef(comet), 2.55 * main(10), "o Cometa");
  assert.equal(effect(comet, "atordoar").durationMs, 2000);
  assert.equal(effect(comet, "estado").durationMs, 5000);
  assert.equal(comet.impact, 60);
  const crater = effect(compiled("meteoro", 10, [null, "a"]), "dot");
  near(crater.coefPerSec, 0.12 * main(10), "a Cratera");
  assert.equal(crater.durationMs, 6000);
  assert.equal(crater.kind, "queimadura");
  assert.deepEqual(compiled("meteoro", 10, [null, "b"]).vulnerable, {
    ready: true,
    instant: true,
  });
});

// ------------------------------------------------------------------ as trilhas

test("Arcanista: MATQ, recarga, mana e arcano por rank (compila: soma), os notáveis, o Poder Bruto e a Singularidade", () => {
  const plain = patch(build(ALL));
  const f = patch(build(ALL, { tree: { arcanista: FUNDAMENTALS } }));
  near(f.mult.matk, 1.05, "Estudo");
  near(f.mult.mp, 1.1, "Reservatório");
  // compila: o `soma` do fundamental entra uma vez por rank.
  near(f.talents!.school!.arcano!, 0.05, "Fio Arcano");
  assert.deepEqual(Object.keys(f.talents!), ["school"]);
  for (const id of ["seta-arcana", "nevasca", "meteoro"])
    near(skillOf(f, id).ownCooldownCut!, 0.05, `Fôlego Curto: ${id}`);
  const n = patch(build(ALL, { tree: { arcanista: NOTABLES } }));
  assert.deepEqual(n.talents, {
    schoolCrit: { school: "arcano", pct: 0.5 },
    manaPower: { above: 0.5, per: 0.05 },
    castMana: { group: "impeto", minCooldownMs: 20000, pct: 0.03 },
  });
  // Economia (compila: a sequência do recurso): a Sobrecarregada de graça, e o arcano mais barato.
  assert.equal(n.resource!.streak!.free, true);
  assert.deepEqual(n.resource!.streak!.extras, plain.resource!.streak!.extras);
  for (const id of ["seta-arcana", "raio-em-cadeia"])
    near(
      skillOf(n, id).manaPct,
      skillOf(plain, id).manaPct * 0.9,
      `Economia: ${id}`,
    );
  near(
    skillOf(n, "meteoro").manaPct,
    skillOf(plain, "meteoro").manaPct,
    "fogo",
  );
  // O Poder Bruto: +5%, sem o Véu (o −1 soma com o traço e zera) e sem o Escudo de Mana na luta.
  const brute = patch(build(ALL, { tree: { arcanista: { s: true } } }));
  near(brute.damageMult, 1.05, "o Poder Bruto");
  assert.deepEqual(brute.talents, { veil: -1 });
  assert.ok(idsOf(plain).includes("escudo-de-mana"));
  assert.ok(!idsOf(brute).includes("escudo-de-mana"));
  assert.equal(idsOf(brute).length, idsOf(plain).length - 1);
  assert.deepEqual(
    patch(build(ALL, { tree: { arcanista: { final: true } } })).talents,
    {
      overflow: { above: 0.9, minCooldownMs: 10000, spend: 0.25, bonus: 0.25 },
    },
  );
});

test("Criomante: gelo, Gelado, Véu e vida por rank (compila: escala por tipo de efeito), os notáveis, o Inverno Eterno e a Era do Gelo", () => {
  const plain = patch(build(ALL));
  const f = patch(build(ALL, { tree: { criomante: FUNDAMENTALS } }));
  near(f.talents!.school!.gelo!, 0.15, "Frio");
  near(f.talents!.veil!, 0.05, "Véu Espesso");
  near(f.mult.hp, 1.1, "Sangue Frio");
  // compila: a escala com `only` mexe só no estado e na lentidão; o dano da Nevasca dura o mesmo.
  const lance = skillOf(f, "lanca-de-gelo");
  near(effect(lance, "estado").durationMs, 5000 * 1.15, "o Gelado da Lança");
  near(effect(lance, "debuff").durationMs, 5000 * 1.15, "a lentidão");
  near(effect(lance, "debuff").value, 0.2 * 1.15, "a força dela");
  near(effect(lance, "debuff").bossValue!, 0.1 * 1.15, "no chefe");
  const storm = skillOf(f, "nevasca");
  assert.equal(effect(storm, "dot").durationMs, 6000);
  near(effect(storm, "estado").durationMs, 8000 * 1.15, "o da Nevasca");
  // As skills que não são de gelo ficam como estavam.
  assert.deepEqual(
    skillOf(f, "explosao-de-fogo"),
    skillOf(plain, "explosao-de-fogo"),
  );
  const n = patch(build(ALL, { tree: { criomante: NOTABLES } }));
  assert.deepEqual(n.talents, {
    stateWeak: { state: "gelado", value: 0.08 },
    struckState: { state: "gelado", seconds: 4, slow: 0.2, bossSlow: 0.1 },
    slowCrit: 0.1,
  });
  // Frio Cortante (compila: a sequência do recurso): troca só o extra do gelo, e a Lança bate
  // na Postura.
  assert.deepEqual(n.resource!.streak!.extras, {
    arcano: { manaPct: 0.05 },
    gelo: { stunMs: 2000, impact: 20 },
    fogo: { spread: "queimadura" },
  });
  assert.equal(n.resource!.streak!.free, undefined);
  assert.equal(skillOf(plain, "lanca-de-gelo").impact, undefined);
  assert.equal(skillOf(n, "lanca-de-gelo").impact, 5);
  // O Inverno Eterno (compila: semEscola): o fogo não sai na luta; o Meteoro como Cometa é gelo
  // e fica.
  const winter = { criomante: { s: true } };
  const eternal = patch(build(ALL, { tree: winter }));
  assert.equal(eternal.talents!.slowBoss, true);
  near(eternal.damageMult, 0.85, "o preço");
  assert.deepEqual(idsOf(eternal), [
    "seta-arcana",
    "lanca-de-gelo",
    "escudo-de-mana",
    "convergencia-arcana",
    "nevasca",
    "raio-em-cadeia",
  ]);
  const comet = patch(
    build(ALL, { rank: 4, tree: winter, forks: { meteoro: ["b", null] } }),
  );
  assert.ok(idsOf(comet).includes("meteoro"));
  assert.ok(!idsOf(comet).includes("explosao-de-fogo"));
  // A Era do Gelo (compila: conjuraEscola): a Nevasca que cai é a do herói, com o rank, as
  // bifurcações e os nós dele.
  const age = patch(
    build(ALL, {
      rank: 8,
      forks: { nevasca: ["b", "a"] },
      tree: { criomante: { ...FUNDAMENTALS, final: true } },
    }),
  );
  const cast = age.talents!.schoolCast!;
  assert.equal(cast.school, "gelo");
  assert.equal(cast.every, 8);
  assert.equal(cast.posture, 0.5);
  assert.deepEqual(cast.cast, skillOf(age, "nevasca"));
  near(effect(cast.cast, "dot").coefPerSec, 0.52 * main(8) * 1.3, "o Granizo");
  assert.equal(effect(cast.cast, "dot").durationMs, 9000);
});

test("Piromante: fogo, Queimando, área e custo por rank, os notáveis, a Mente em Chamas e a Fênix", () => {
  const plain = patch(build(ALL));
  const f = patch(build(ALL, { tree: { piromante: FUNDAMENTALS } }));
  near(f.talents!.school!.fogo!, 0.05, "Chama");
  near(f.talents!.areaBonus!, 0.05, "Labareda");
  // compila: a escala com `only` mexe só no dano contínuo das skills de fogo.
  near(
    effect(skillOf(f, "explosao-de-fogo"), "dot").durationMs,
    4000 * 1.15,
    "Lenha",
  );
  near(
    skillOf(f, "explosao-de-fogo").manaPct,
    skillOf(plain, "explosao-de-fogo").manaPct * 0.85,
    "Fornalha",
  );
  near(
    skillOf(f, "meteoro").manaPct,
    skillOf(plain, "meteoro").manaPct * 0.85,
    "Fornalha no Meteoro",
  );
  for (const id of ["seta-arcana", "lanca-de-gelo", "nevasca"])
    assert.deepEqual(skillOf(f, id), skillOf(plain, id), id);
  assert.deepEqual(
    patch(build(ALL, { tree: { piromante: NOTABLES } })).talents,
    {
      dotMana: { kind: "queimadura", pct: 0.003 },
      dotJump: true,
      feedDots: { school: "arcano", kind: "queimadura" },
      openWound: 0.1,
    },
  );
  // A Mente em Chamas (compila: soma e semEscola): o gelo não sai, nem o Meteoro como Cometa.
  const flames = { piromante: { s: true } };
  const mind = patch(build(ALL, { tree: flames }));
  near(mind.talents!.school!.fogo!, 0.15, "a Mente em Chamas");
  near(mind.talents!.veil!, -0.05, "o Véu cai 5 pontos");
  assert.deepEqual(idsOf(mind), [
    "seta-arcana",
    "explosao-de-fogo",
    "escudo-de-mana",
    "convergencia-arcana",
    "raio-em-cadeia",
    "meteoro",
  ]);
  const comet = patch(
    build(ALL, { rank: 4, tree: flames, forks: { meteoro: ["b", null] } }),
  );
  assert.ok(!idsOf(comet).includes("meteoro"));
  // O fundamental e a especialização somam no mesmo número.
  near(
    patch(build(ALL, { tree: { piromante: { ...FUNDAMENTALS, s: true } } }))
      .talents!.school!.fogo!,
    0.2,
    "Chama + Mente em Chamas",
  );
  // Com o gelo proibido, a Era do Gelo não tem Nevasca para cair.
  assert.equal(
    patch(build(ALL, { tree: { ...flames, criomante: { final: true } } }))
      .talents!.schoolCast,
    undefined,
  );
  assert.deepEqual(
    patch(build(ALL, { tree: { piromante: { final: true } } })).talents,
    { rebirth: { coef: 6, hpPct: 0.3, mpPct: 0.3 } },
  );
});

// ------------------------------------------------------------------ o lutador e a luta

const foe = (extra: Partial<EnemyInput> = {}): EnemyInput => ({
  archetype: "chefe",
  level: L,
  hp: 1e12,
  autoRaw: 40,
  attacksPerSecond: 1,
  ...extra,
});
const run = (f: FighterInput, enemies: EnemyInput[] = [foe()]) =>
  fight([f], enemies, { maxSeconds: 60, mode: "esperado", record: true });

test("o lutador da build nova leva a Sintonia, o MATQ, a mana e o Véu de Mana do traço", () => {
  const hs = build(["seta-arcana", "raio-em-cadeia", "meteoro"], {
    rank: 10,
    tree: { arcanista: FUNDAMENTALS },
  });
  const plain = heroFighter(heroWith("cajado"), build([]));
  const f = heroFighter(heroWith("cajado"), hs);
  assert.deepEqual(
    f.skills.map((s) => s.id),
    hs.slots,
  );
  assert.equal(f.resource?.id, "sintonia");
  assert.equal(f.stats.mp, Math.round(plain.stats.mp * 1.1));
  near(f.stats.matk, plain.stats.matk * 1.05, "MATQ");
  near(f.talents!.school!.arcano!, 0.05, "o arcano");
  // O traço (D76) não é da build: vem com a classe, com ou sem ponto gasto.
  assert.deepEqual(plain.manaGuard, { pct: 0.1, floor: 0.3 });
  assert.deepEqual(f.manaGuard, plain.manaGuard);
  assert.equal(f.damageMult, undefined);
});

test("a build antiga segue igual: o mago de referência não ganha campo novo", () => {
  const ref = R.referenceHero(CLS, L);
  const f = heroFighter(
    structuredClone(R.referenceBalanceHero(CLS, L)),
    referenceSkills(CLS, ref.tier, ref.job, false),
  );
  for (const k of ["resource", "talents", "damageMult", "damageBonus"] as const)
    assert.equal(f[k], undefined, k);
  assert.deepEqual(f.manaGuard, { pct: 0.1, floor: 0.3 });
  for (const s of f.skills) assert.equal(s.school, undefined, s.id);
});

test("na luta: três setas seguidas fecham a Sintonia, e trocar de elemento recomeça a conta", () => {
  const surges = (slots: string[]) =>
    run(heroFighter(heroWith("cajado"), build(slots, { rank: 10 }))).heroes[0]!
      .resource!.spent;
  assert.ok(surges(["seta-arcana"]) > 0, "só arcano: sai Sobrecarregada");
  // A Seta (3 s) e a Lança (4 s) se alternam: nunca três do mesmo elemento seguidas.
  assert.equal(surges(["seta-arcana", "lanca-de-gelo"]), 0);
});

test("na luta: com a Mente em Chamas o gelo dos slots não sai, e com o Poder Bruto o Escudo de Mana não sai", () => {
  const casts = (
    slots: string[],
    tree: Record<string, Partial<TrackBuild>>,
    enemies = [foe()],
  ) =>
    run(
      heroFighter(heroWith("cajado"), build(slots, { rank: 10, tree })),
      enemies,
    ).heroes[0]!.casts;
  const fire = ["seta-arcana", "lanca-de-gelo", "nevasca", "meteoro"];
  const free = casts(fire, {});
  assert.ok((free["lanca-de-gelo"] ?? 0) > 0 && (free.nevasca ?? 0) > 0);
  const mind = casts(fire, { piromante: { s: true } });
  assert.equal(mind["lanca-de-gelo"] ?? 0, 0);
  assert.equal(mind.nevasca ?? 0, 0);
  assert.ok((mind["seta-arcana"] ?? 0) > 0 && (mind.meteoro ?? 0) > 0);
  // Um chefe que bate: o Escudo de Mana sai quando o mago é o alvo.
  const hits = [foe({ autoRaw: 200 })];
  const guard = ["seta-arcana", "escudo-de-mana"];
  assert.ok((casts(guard, {}, hits)["escudo-de-mana"] ?? 0) > 0);
  const brute = casts(guard, { arcanista: { s: true } }, hits);
  assert.equal(brute["escudo-de-mana"] ?? 0, 0);
  assert.ok((brute["seta-arcana"] ?? 0) > 0);
});

// ------------------------------------------------------------------ as builds e a migração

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

const WIELDS = [
  { hands: 2, shield: false },
  { hands: 1, shield: false },
  { hands: 1, shield: true },
] as const;

test("a build recomendada sai das skills dos slots, não da empunhadura", () => {
  for (const wield of WIELDS) {
    // Sem nenhuma das skills que marcam uma build: o Arcanista.
    assert.equal(planFor(kit, wield).id, "arcanista");
    assert.equal(
      planFor(kit, wield, ["seta-arcana", "escudo-de-mana"]).id,
      "arcanista",
    );
    // O Raio em Cadeia decide primeiro: o mago de sala que o leva é Arcanista.
    assert.equal(
      planFor(kit, wield, ["raio-em-cadeia", "explosao-de-fogo", "nevasca"]).id,
      "arcanista",
    );
    assert.equal(
      planFor(kit, wield, ["seta-arcana", "explosao-de-fogo", "nevasca"]).id,
      "piromante",
    );
    assert.equal(
      planFor(kit, wield, ["seta-arcana", "nevasca"]).id,
      "criomante-solo",
    );
    assert.equal(
      planFor(kit, wield, ["lanca-de-gelo", "escudo-de-mana"]).id,
      "criomante-solo",
    );
  }
});

test("as três builds: os 149 pontos, o final da trilha principal e a especialização de cada uma", () => {
  const of = (id: string) => {
    const p = kit.plans.find((x) => x.id === id);
    assert.ok(p, id);
    assert.equal(p.skillsFirst, true, id);
    const hs = planBuild(CLS, 150, p);
    assert.equal(pointsSpentV2(hs), 149, id);
    for (const s of hs.slots) assert.equal(hs.ranks[s], 10, `${id}: ${s}`);
    return hs;
  };
  // Arcanista: a trilha inteira com o Poder Bruto; das outras, o que não é dano.
  const arc = of("arcanista");
  assert.deepEqual(arc.slots, [
    "raio-em-cadeia",
    "seta-arcana",
    "meteoro",
    "convergencia-arcana",
  ]);
  assert.deepEqual(trackBuild(arc, "arcanista"), {
    f: [5, 5, 5, 5],
    n: [true, true, true, true],
    s: true,
    final: true,
  });
  assert.deepEqual(trackBuild(arc, "criomante"), {
    f: [0, 0, 0, 5],
    n: [true, true, false, false],
    s: false,
    final: false,
  });
  assert.deepEqual(trackBuild(arc, "piromante"), {
    f: [0, 4, 0, 5],
    n: [true, false, false, false],
    s: false,
    final: false,
  });
  // O preço do Poder Bruto não cai em nenhuma skill da build.
  assert.equal(patch(arc).skills.length, 4);
  assert.equal(patch(arc).talents?.veil, -1);
  // Piromante: a trilha inteira com a Mente em Chamas; nenhuma skill de gelo nos slots.
  const pyro = of("piromante");
  assert.deepEqual(pyro.slots, [
    "explosao-de-fogo",
    "meteoro",
    "seta-arcana",
    "convergencia-arcana",
  ]);
  assert.deepEqual(trackBuild(pyro, "piromante"), {
    f: [5, 5, 5, 5],
    n: [true, true, true, true],
    s: true,
    final: true,
  });
  assert.equal(trackBuild(pyro, "arcanista").s, false);
  assert.equal(trackBuild(pyro, "arcanista").final, false);
  assert.equal(patch(pyro).skills.length, 4);
  // Criomante solo: a trilha com a Era do Gelo e sem o Inverno Eterno; o Meteoro é o Cometa.
  const cryo = of("criomante-solo");
  assert.deepEqual(cryo.slots, [
    "lanca-de-gelo",
    "nevasca",
    "meteoro",
    "escudo-de-mana",
  ]);
  assert.deepEqual(trackBuild(cryo, "criomante"), {
    f: [5, 5, 5, 5],
    n: [true, true, true, true],
    s: false,
    final: true,
  });
  assert.equal(trackBuild(cryo, "arcanista").s, false, "sem o Poder Bruto");
  assert.equal(skillOf(patch(cryo), "meteoro").school, "gelo");
  assert.ok(
    patch(cryo).skills.every((s) => !s.school || s.school === "gelo"),
    "só gelo: a Sintonia fecha",
  );
  assert.equal(patch(cryo).talents?.veil, 0.05);
});

test("as três builds gastam nas skills primeiro: no job 66 as quatro dos slots já estão no teto", () => {
  for (const p of kit.plans) {
    const hs = planBuild(CLS, 66, p);
    assert.equal(hs.slots.length, 4, p.id);
    for (const s of hs.slots) {
      assert.equal(hs.ranks[s], 10, `${p.id}: ${s}`);
      assert.equal(hs.forks[s]?.length, 2, `${p.id}: ${s}`);
    }
    assert.equal(pointsSpentV2(hs), skillPoints(66), p.id);
    assert.equal(fitSkillsToJobV2(CLS, 66, hs).changed, false, p.id);
  }
});

test("o Poder Bruto só entra com a Convergência nos slots, e nunca com o Escudo de Mana", () => {
  const plan = kit.plans[0];
  const got = (slots: string[]) => {
    const base = build(slots);
    const hs = applyPlan(CLS, 150, { ...base, tree: {} }, plan);
    return trackBuild(hs, "arcanista").s;
  };
  assert.equal(
    got(["raio-em-cadeia", "seta-arcana", "meteoro", "convergencia-arcana"]),
    true,
  );
  // Quem caça sozinho não leva a skill de grupo: fica com o Véu de Mana.
  assert.equal(
    got(["raio-em-cadeia", "seta-arcana", "meteoro", "nevasca"]),
    false,
  );
  assert.equal(
    got([
      "raio-em-cadeia",
      "seta-arcana",
      "escudo-de-mana",
      "convergencia-arcana",
    ]),
    false,
  );
});

test("migração: o mago de sala fica com os slots dele, recebe o Arcanista e continua com o Véu de Mana", () => {
  // O mago que caça sozinho na build antiga: quatro magias de dano, sem a Convergência.
  const slots = [
    "seta-arcana",
    "explosao-de-fogo",
    "nevasca",
    "raio-em-cadeia",
  ];
  const old = v1(4, slots, {
    // A Seta Pesada (B) evoluída: vence a Seta Dupla (A), a do plano.
    "seta-arcana": { "seta-pesada": 5, "seta-dupla": 2 },
  });
  for (const wield of WIELDS) {
    const hs = migrateSkillsV1(CLS, 150, old, wield);
    assert.ok(hs);
    assert.deepEqual(hs.slots, slots);
    assert.equal(hs.tier, 4);
    assert.equal(hs.resets, 0);
    assert.equal(pointsSpentV2(hs), 149);
    for (const id of slots) assert.equal(hs.ranks[id], 10, id);
    assert.deepEqual(hs.forks["seta-arcana"], ["b", "a"]);
    const track = trackBuild(hs, "arcanista");
    assert.equal(track.final, true);
    assert.equal(track.s, false, "sem o Poder Bruto");
    assert.ok((patch(hs).talents?.veil ?? 0) >= 0, "o Véu de Mana fica");
    assert.equal(fitSkillsToJobV2(CLS, 150, hs).changed, false);
  }
});

test("migração: o mago de referência (com o Escudo de Mana) e o de grupo (com a Convergência)", () => {
  const wield = { hands: 2, shield: false } as const;
  // O kit de referência antigo leva o Escudo de Mana: Arcanista, sem o Poder Bruto.
  const ref = ["meteoro", "raio-em-cadeia", "seta-arcana", "escudo-de-mana"];
  const solo = migrateSkillsV1(CLS, 150, v1(4, ref), wield)!;
  assert.deepEqual(solo.slots, ref);
  assert.equal(trackBuild(solo, "arcanista").s, false);
  assert.equal(trackBuild(solo, "arcanista").final, true);
  assert.equal(pointsSpentV2(solo), 149);
  assert.ok(patch(solo).skills.some((s) => s.id === "escudo-de-mana"));
  // O de grupo leva a Convergência: recebe o Poder Bruto, que é o que a build de grupo pede.
  const party = [
    "seta-arcana",
    "raio-em-cadeia",
    "meteoro",
    "convergencia-arcana",
  ];
  const group = migrateSkillsV1(CLS, 150, v1(4, party), wield)!;
  assert.deepEqual(group.slots, party);
  assert.equal(trackBuild(group, "arcanista").s, true);
  assert.equal(pointsSpentV2(group), 149);
  assert.equal(fitSkillsToJobV2(CLS, 150, group).changed, false);
});

test("migração: sem o Raio, o mago de fogo recebe o Piromante e o de gelo o Criomante solo", () => {
  const wield = { hands: 1, shield: false } as const;
  const fire = ["seta-arcana", "explosao-de-fogo", "meteoro", "escudo-de-mana"];
  const pyro = migrateSkillsV1(CLS, 150, v1(4, fire), wield)!;
  assert.deepEqual(pyro.slots, fire);
  assert.equal(trackBuild(pyro, "piromante").final, true);
  assert.equal(trackBuild(pyro, "piromante").s, true);
  // Com a Nevasca no slot, a Mente em Chamas (que proíbe o gelo) fica de fora.
  const mixed = ["seta-arcana", "explosao-de-fogo", "nevasca", "meteoro"];
  const kept = migrateSkillsV1(CLS, 150, v1(4, mixed), wield)!;
  assert.equal(trackBuild(kept, "piromante").s, false);
  assert.equal(patch(kept).skills.length, 4);
  const ice = ["lanca-de-gelo", "nevasca", "seta-arcana", "escudo-de-mana"];
  const cryo = migrateSkillsV1(CLS, 150, v1(4, ice), wield)!;
  assert.deepEqual(cryo.slots, ice);
  assert.equal(trackBuild(cryo, "criomante").final, true);
  assert.equal(trackBuild(cryo, "criomante").s, false);
  for (const hs of [pyro, kept, cryo])
    assert.equal(fitSkillsToJobV2(CLS, 150, hs).changed, false);
});

test("migração: o mago de tier baixo fica no tier dele, com a build legal", () => {
  const slots = ["seta-arcana", "explosao-de-fogo", "lanca-de-gelo"];
  const hs = migrateSkillsV1(CLS, 20, v1(2, slots), {
    hands: 2,
    shield: false,
  })!;
  assert.equal(hs.tier, 2);
  assert.deepEqual(hs.slots.slice(0, 3), slots);
  assert.equal(hs.slots.length, 4);
  assert.equal(fitSkillsToJobV2(CLS, 20, hs).changed, false);
});
