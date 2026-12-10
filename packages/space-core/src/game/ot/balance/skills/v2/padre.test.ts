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
import { DUNGEONS } from "../../dungeons/catalog.ts";
import type { BalanceHero } from "../../equipment.ts";
import { heroFighter } from "../../fighter.ts";
import { balance as B } from "../../formulas.ts";
import { createMonsters } from "../../monsters/generate.ts";
import { reference as R } from "../../reference.ts";
import { simulateRun } from "../../run/simulate.ts";
import { createEncounters, referenceSkills } from "../../sim/encounters.ts";
import { referenceBuild, referencePotions } from "../../sim/referenceBuild.ts";
import { type HeroSkills, MAX_SLOTS } from "../tree.ts";
import {
  type HeroSkillsV2,
  type TrackBuild,
  emptyTrack,
  evolveV2,
  fitSkillsToJobV2,
  freshHeroSkillsV2,
  pointsSpentV2,
  trackBuild,
} from "./build.ts";
import { compileBuildV2, compileSkillV2 } from "./compile.ts";
import { KITS_V2 } from "./index.ts";
import { migrateSkillsV1, planBuild, planFor } from "./plan.ts";
import type { ForkPick, SkillContentV2 } from "./schema.ts";

/**
 * A ficha do Padre (08b) na build nova: a Graça, as oito skills, o que sobe na taxa de apoio, as
 * três trilhas e a migração do herói antigo. As regras de luta de cada nó têm teste próprio em
 * `combat/talents.test.ts`; a prova de que nada é inerte na luta está em `inert.test.ts`.
 */

const CLS = "padre";
const kit = KITS_V2[CLS]!;
const L = 150;
const PER_RANK = B.cfg.build.rankPerPoint;
const RANK_MULT = 1 + PER_RANK * (B.cfg.build.rankMax - 1);
const SUPPORT = 1 + B.cfg.build.supportPerPoint * (B.cfg.build.rankMax - 1);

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
const FULL: Partial<TrackBuild> = {
  ...FUNDAMENTALS,
  n: [true, true, true, true],
  s: true,
  final: true,
};
const patch = (hs: HeroSkillsV2, hands: 1 | 2 = 1) =>
  compileBuildV2(kit, hs, { hands }, B);
const skillOf = (p: ReturnType<typeof patch>, id: string): SkillDef => {
  const s = p.skills.find((x) => x.id === id);
  assert.ok(s, `skill ${id} no lutador`);
  return s;
};

/** O padre de referência com a arma dada, sem nada na outra mão. */
function heroWith(family: FamilyId): BalanceHero {
  const hero = structuredClone(R.referenceBalanceHero(CLS, L));
  assert.ok(hero.equipment.arma, "o padre de referência tem arma");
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
    [["bencao", 2, "guarda"]],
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
  const print = (hs: HeroSkillsV2, hands: 1 | 2) =>
    JSON.stringify(patch(hs, hands));
  const cases = [FIRST, LAST].flatMap((slots) =>
    ([1, 2] as const).map((hands) => ({ slots, hands })),
  );
  const changes = (tree: Record<string, Partial<TrackBuild>>): boolean =>
    cases.some(
      ({ slots, hands }) =>
        print(build(slots, { tree }), hands) !== print(build(slots), hands),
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

// ------------------------------------------------------------------ a Graça e as skills

test("Graça: 0 a 3, vem da cura que entra e do escudo gasto, fica entre as salas", () => {
  assert.deepEqual(patch(build(FIRST)).resource, {
    id: "graca",
    max: 3,
    start: 0,
    carryPct: 1,
    // A cura conta quando pelo menos um quarto dela entra (D82).
    gain: [
      { on: "cura", value: 1, over: 0.75 },
      { on: "escudo", value: 1 },
    ],
  });
  // Só o Curar e o Escudo Sagrado gastam a Graça cheia.
  for (const s of kit.skills)
    assert.deepEqual(
      compiled(s.id).resourceEmpower,
      s.id === "curar" || s.id === "escudo-sagrado"
        ? { cost: 3, bonus: 0.5 }
        : undefined,
      s.id,
    );
});

test("Curar: Cura Rápida, Cura Maior, Luz Remanescente e Prece", () => {
  const base = compiled("curar");
  assert.equal(effect(base, "cura").coefMatk, 0.3);
  assert.equal(base.cooldownMs, 2500);
  assert.deepEqual(base.condition, [{ kind: "precisaCura" }]);
  assert.equal(compiled("curar", 4, ["a"]).cooldownMs, 2000);
  const maior = compiled("curar", 4, ["b"]);
  assert.equal(maior.castMs, 1000);
  near(
    effect(maior, "cura").coefMatk!,
    0.3 * (1 + PER_RANK * 3) * 1.6,
    "Cura Maior no rank 4",
  );
  assert.deepEqual(compiled("curar", 8, [null, "a"]).hooks, [
    { on: "sobracura", shieldPct: 0.3 },
  ]);
  assert.deepEqual(compiled("curar", 8, [null, "b"]).hooks, [
    { on: "bonus", when: "alvoAbaixo35", value: 0.3 },
  ]);
});

test("Luz Sagrada: dano sagrado, os ímpios, Penitência, Clarão, Julgamento Celeste e Feixe", () => {
  const base = effect(compiled("luz-sagrada"), "dano");
  assert.deepEqual(base.parts, [{ element: "sagrado", coef: 1.4 }]);
  assert.deepEqual(base.vsFamilies, {
    families: ["morto-vivo", "sombrio"],
    mult: 1.5,
  });
  assert.deepEqual(compiled("luz-sagrada", 4, ["a"]).hooks, [
    { on: "danoCura", pct: 0.3, target: "menorHp" },
  ]);
  const flash = compiled("luz-sagrada", 4, ["b"]).hooks?.[0];
  assert.ok(flash && flash.on === "acerto");
  assert.equal(flash.chance, 0.2);
  // Julgamento Celeste: +15% no golpe e a marca do Paladino, com a mesma cura de quem a pôs.
  const judge = compiled("luz-sagrada", 10, [null, "a"]);
  near(
    effect(judge, "dano").parts[0]!.coef,
    1.4 * RANK_MULT * 1.15,
    "Julgamento Celeste no rank 10",
  );
  const mark = effect(judge, "estado");
  assert.equal(mark.state, "julgado");
  assert.equal(mark.durationMs, 8000);
  assert.equal(mark.healPct, 0.005);
  assert.deepEqual(
    effect(compiled("luz-sagrada", 8, [null, "b"]), "dano").targets,
    { kind: "linha", max: 3 },
  );
});

test("Escudo Sagrado: só em chefe, Égide de Luz, Palavra de Proteção, Espinhos e Escudo Antecipado", () => {
  const base = compiled("escudo-sagrado");
  assert.deepEqual(base.condition, [{ kind: "soEmChefe" }]);
  const shield = effect(base, "escudo");
  assert.equal(shield.target, "alvo-do-chefe");
  assert.equal(shield.coefMatk, 0.4);
  assert.equal(shield.durationMs, 8000);
  near(
    effect(compiled("escudo-sagrado", 4, ["a"]), "escudo").coefMatk!,
    0.4 * (1 + PER_RANK * 3) * 1.2,
    "Égide de Luz no rank 4",
  );
  // Palavra de Proteção: também fora de chefe; com chefe na sala, a luta a deixa em quem ele mira.
  const word = compiled("escudo-sagrado", 4, ["b"]);
  assert.equal(effect(word, "escudo").follow, true);
  assert.deepEqual(word.condition, [
    { kind: "soEmChefe" },
    { kind: "aliadoAbaixo", pct: 0.5 },
  ]);
  assert.deepEqual(compiled("escudo-sagrado", 8, [null, "a"]).hooks, [
    { on: "escudoQuebra", pct: 0.5, targets: "atacante" },
  ]);
  // Escudo Antecipado: em chefe, espera o aviso; o resto da regra da skill fica.
  const early = compiled("escudo-sagrado", 8, [null, "b"]);
  assert.deepEqual(early.condition, [{ kind: "chefePreparando" }]);
  assert.equal(effect(early, "escudo").heavyMult, 2);
  assert.deepEqual(compiled("escudo-sagrado", 8, ["b", "b"]).condition, [
    { kind: "chefePreparando" },
    { kind: "aliadoAbaixo", pct: 0.5 },
  ]);
});

test("Purificar: procura quem tem o efeito, Em Massa, Imunizar, Luz que Limpa e Devolver o Mal", () => {
  const base = compiled("purificar");
  assert.deepEqual(base.condition, [{ kind: "aliadoAmaldicoado" }]);
  assert.deepEqual(base.effects, [
    { type: "purificar", target: "aliado", count: 1, seek: true },
    { type: "cura", target: "aliado", coefMatk: 0.15 },
  ]);
  const mass = compiled("purificar", 4, ["a"]);
  assert.equal(mass.cooldownMs, 14_000);
  assert.equal(effect(mass, "purificar").target, "grupo");
  assert.equal(effect(mass, "cura").target, "grupo");
  assert.equal(
    effect(compiled("purificar", 4, ["b"]), "purificar").immuneMs,
    20_000,
  );
  assert.equal(
    effect(compiled("purificar", 8, [null, "a"]), "purificar").resource,
    1,
  );
  assert.deepEqual(
    effect(compiled("purificar", 8, [null, "b"]), "purificar").returns,
    { coefPerSec: 0.4, durationMs: 4000 },
  );
});

test("apoio: a Bênção sobe 3% por rank, não 6%, e as opções dela seguem a Guarda", () => {
  const base = effect(compiled("bencao"), "buff");
  assert.equal(base.stat, "reducao");
  assert.equal(base.value, 0.08);
  assert.equal(base.durationMs, 20_000);
  assert.equal(base.group, "guarda");
  near(
    effect(compiled("bencao", 10), "buff").value,
    0.08 * SUPPORT,
    "Guarda no rank 10",
  );
  // Bênção Perene: menor, enquanto o padre viver.
  const lasting = effect(compiled("bencao", 10, ["a"]), "buff");
  near(lasting.value, 0.06 * SUPPORT, "Perene");
  assert.equal(lasting.aura, true);
  assert.equal(lasting.durationMs, 0);
  const power = effect(compiled("bencao", 10, ["b"]), "buff");
  near(power.value, 0.14 * SUPPORT, "Palavra de Poder");
  assert.equal(power.durationMs, 8000);
  // D121: a palavra dita antes do golpe, na cadência do Golpe Pesado; a base sai sempre, a cada 24 s.
  const word = compiled("bencao", 10, ["b"]);
  assert.equal(word.cooldownMs, 15_000);
  assert.deepEqual(word.condition, [
    { kind: "chefePreparando" },
    { kind: "aliadosAbaixo", pct: 0.7, min: 2 },
  ]);
  const plain = compiled("bencao");
  assert.equal(plain.cooldownMs, 24_000);
  assert.deepEqual(plain.condition, [{ kind: "sempre" }]);
  assert.equal(compiled("bencao", 10, ["a"]).cooldownMs, 24_000);
  // Graça Divina e Bênção do Mártir duram o que a bênção durar.
  for (const first of ["a", "b"] as ForkPick[]) {
    const main = effect(compiled("bencao", 10, [first]), "buff");
    const grace = effect(compiled("bencao", 10, [first, "a"]), "buff", 1);
    assert.equal(grace.stat, "curaRecebida");
    near(grace.value, 0.1 * SUPPORT, "Graça Divina");
    assert.equal(grace.durationMs, main.durationMs);
    assert.equal(grace.aura, main.aura);
    const martyr = effect(compiled("bencao", 10, [first, "b"]), "buff", 1);
    assert.equal(martyr.stat, "reducaoFerido");
    near(martyr.value, main.value, "o dobro para quem está ferido");
    assert.equal(martyr.durationMs, main.durationMs);
  }
});

test("Santuário: a cura sobe 6% por rank; o Refúgio e o Hino, 3%", () => {
  const base = compiled("santuario", 10);
  near(
    effect(base, "hot").coefMatkPerSec!,
    0.022 * RANK_MULT,
    "cura no rank 10",
  );
  const cleanse = effect(base, "purificar");
  assert.equal(cleanse.target, "grupo");
  assert.equal(cleanse.everyMs, 2000);
  assert.equal(cleanse.durationMs, 8000);
  // Solo Consagrado: +25% de cura e +1 s, na cura e na purificação.
  const ground = compiled("santuario", 10, ["a", "a"]);
  near(
    effect(ground, "hot").coefMatkPerSec!,
    0.022 * RANK_MULT * 1.25,
    "Solo Consagrado",
  );
  assert.equal(effect(ground, "hot").durationMs, 9000);
  assert.equal(effect(ground, "purificar").durationMs, 9000);
  // Círculo de Luz: o dano dura o que o Santuário durar.
  const circle = effect(ground, "dot");
  near(circle.coefPerSec, 0.3 * RANK_MULT, "Círculo de Luz");
  assert.equal(circle.durationMs, 9000);
  assert.equal(circle.targets, "area");
  // Refúgio: sem cura, redução de dano na taxa de apoio, e sai no aviso do chefe.
  const refuge = compiled("santuario", 10, ["b", "b"]);
  assert.equal(has(refuge, "hot"), false);
  const cut = effect(refuge, "buff");
  assert.equal(cut.stat, "reducao");
  near(cut.value, 0.15 * SUPPORT, "Refúgio");
  assert.deepEqual(refuge.condition, [
    { kind: "chefePreparando" },
    { kind: "aliadosAbaixo", pct: 0.7, min: 2 },
    { kind: "aliadoAmaldicoado" },
  ]);
  const hymn = effect(refuge, "buff", 1);
  assert.equal(hymn.stat, "regenManaPct");
  near(hymn.value, 0.015 * SUPPORT, "Hino");
  assert.equal(hymn.durationMs, 8000);
});

test("Castigo Divino: a marca antes do golpe, Fogo do Céu, Concentrado, Luz que Cura e Martelo", () => {
  const base = compiled("castigo-divino");
  // A marca vem primeiro: o próprio Castigo já conta o alvo como Julgado.
  assert.deepEqual(
    base.effects.map((e) => e.type),
    ["estado", "dano"],
  );
  assert.equal(effect(base, "estado").durationMs, 6000);
  const hit = effect(base, "dano");
  assert.deepEqual(hit.parts, [{ element: "sagrado", coef: 1.3 }]);
  assert.equal(hit.targets, "area");
  const sky = effect(compiled("castigo-divino", 4, ["a"]), "estado");
  assert.equal(sky.targets, "area");
  assert.equal(sky.durationMs, 8000);
  const one = effect(compiled("castigo-divino", 10, ["b"]), "dano");
  near(one.parts[0]!.coef, 2.3 * RANK_MULT, "Castigo Concentrado no rank 10");
  assert.equal(one.targets, undefined);
  assert.deepEqual(compiled("castigo-divino", 8, [null, "a"]).hooks, [
    { on: "danoCura", pct: 0.15, target: "grupo" },
  ]);
  const hammer = compiled("castigo-divino", 8, [null, "b"]);
  assert.equal(hammer.impact, 20);
  assert.equal(effect(hammer, "atordoar").durationMs, 1500);
});

test("Ressurreição: Renascer, Anjo da Guarda, Volta Limpa e Segunda Chance", () => {
  const base = compiled("ressurreicao");
  assert.deepEqual(base.condition, [{ kind: "aliadoCaido" }]);
  assert.equal(effect(base, "reviver").hpPct, 0.3);
  const reborn = compiled("ressurreicao", 4, ["a"]);
  near(
    effect(reborn, "reviver").hpPct,
    0.6 * (1 + PER_RANK * 3),
    "Renascer no rank 4",
  );
  assert.equal(reborn.cooldownMs, 45_000);
  // Anjo da Guarda: em vez de levantar, marca quem está ferido.
  const angel = compiled("ressurreicao", 4, ["b"]);
  assert.equal(has(angel, "reviver"), false);
  assert.equal(effect(angel, "anjo").durationMs, 20_000);
  near(effect(angel, "anjo").hpPct, 0.2 * (1 + PER_RANK * 3), "Anjo no rank 4");
  assert.deepEqual(angel.condition, [{ kind: "aliadoAbaixo", pct: 0.5 }]);
  // As duas opções da bifurcação II valem para quem volta e para quem o Anjo salva.
  const clean = effect(compiled("ressurreicao", 8, ["a", "a"]), "reviver");
  assert.equal(clean.shieldPct, 0.2);
  assert.equal(clean.shieldMs, 8000);
  const saved = effect(compiled("ressurreicao", 8, ["b", "a"]), "anjo");
  assert.equal(saved.shieldPct, 0.2);
  assert.equal(
    effect(compiled("ressurreicao", 8, ["a", "b"]), "reviver").resetCooldowns,
    true,
  );
  assert.equal(
    effect(compiled("ressurreicao", 8, ["b", "b"]), "anjo").resetCooldowns,
    true,
  );
});

// ------------------------------------------------------------------ as trilhas

test("Luz: cura, mana, custo das curas, MATQ, os notáveis e o preço do Voto de Cura", () => {
  const p = patch(build(FIRST, { tree: { luz: FULL } }));
  near(p.healBonus, 0.15 + 0.25, "cura causada");
  near(p.mult.mp, 1.1, "mana");
  near(p.mult.matk, 1.1, "MATQ");
  near(p.damageMult, 0.4, "o preço do Voto de Cura");
  assert.deepEqual(p.talents, {
    rescueShield: { below: 0.35, pct: 0.25, seconds: 10 },
    empowerSplash: 0.5,
    triage: { bonus: 0.25 },
    hotExtend: 2,
    miracle: { below: 0.4, pct: 0.35 },
  });
  // A Economia corta só o custo do Curar, do Purificar e do Santuário.
  const plain = patch(build(FIRST));
  for (const id of FIRST) {
    const ratio = skillOf(p, id).manaPct / skillOf(plain, id).manaPct;
    near(ratio, id === "curar" || id === "purificar" ? 0.95 : 1, id);
  }
  const last = patch(build(LAST, { tree: { luz: FUNDAMENTALS } }));
  for (const id of LAST) {
    const ratio =
      skillOf(last, id).manaPct / skillOf(patch(build(LAST)), id).manaPct;
    near(ratio, id === "santuario" ? 0.95 : 1, id);
  }
  // Sem o Voto, o padre bate inteiro.
  assert.equal(
    patch(build(FIRST, { tree: { luz: FUNDAMENTALS } })).damageMult,
    1,
  );
});

test("Resguardo: escudo, duração, firmeza, vida, os notáveis e o preço do Pacifista", () => {
  const p = patch(build(LAST, { tree: { resguardo: FULL } }));
  near(p.shieldBonus, 0.4 + 0.4, "potência de escudo");
  near(p.effectRes, 0.1, "resistência a efeitos");
  near(p.mult.hp, 1.1, "vida");
  assert.equal(p.damageMult, 0, "o Pacifista não bate");
  assert.deepEqual(p.talents, {
    shieldRefund: 0.5,
    purifyShield: { coef: 0.1, seconds: 8 },
    foresight: { coef: 0.4, seconds: 8 },
    shieldRenew: true,
    barrier: { coef: 0.15, seconds: 6, cooldown: 20 },
    shieldTime: 0.15,
  });
  // O Pacifista dá Graça a cada Escudo Sagrado lançado.
  assert.deepEqual(p.resource!.gain.at(-1), { on: "escudoPosto", value: 1 });
  // A Guarda Longa estica também a Bênção.
  near(
    effect(skillOf(p, "bencao"), "buff").durationMs,
    20_000 * 1.15,
    "a Bênção com a Guarda Longa",
  );
  // Só os fundamentais: o escudo sobe e o padre continua batendo.
  const plain = patch(build(LAST, { tree: { resguardo: FUNDAMENTALS } }));
  near(plain.shieldBonus, 0.4, "Mãos que Guardam");
  assert.equal(plain.damageMult, 1);
  assert.equal(plain.resource!.gain.length, 2);
});

test("Inquisidor: dano sagrado, MATQ, recarga, vida, o Julgado, o Flagelo e a Ira Divina", () => {
  const p = patch(build(FIRST, { tree: { inquisidor: FULL } }));
  near(p.holyBonus, 0.1, "dano sagrado");
  near(p.mult.matk, 1.1, "MATQ");
  near(p.mult.hp, 1.15, "vida");
  assert.equal(p.damageMult, 1);
  assert.deepEqual(p.talents?.statePower, {
    state: "julgado",
    per: 0.02,
    max: 5,
  });
  assert.equal(p.talents?.stateHoly, 0.06);
  assert.deepEqual(p.talents?.scourge, { pct: 0.2, healCut: 0.5 });
  // Ira Divina: a quarta Luz Sagrada sai como o Castigo Divino da ficha, com a recarga da trilha.
  const ira = p.talents?.nthCast;
  assert.ok(ira);
  assert.equal(ira.skill, "luz-sagrada");
  assert.equal(ira.every, 3);
  assert.equal(ira.cast.id, "castigo-divino");
  // A Presteza corta a recarga de todas as skills.
  const plain = patch(build(FIRST));
  for (const id of FIRST)
    near(
      (skillOf(p, id).ownCooldownCut ?? 0) -
        (skillOf(plain, id).ownCooldownCut ?? 0),
      0.075,
      id,
    );
  // O Penitente e a Chama Sagrada entram na Luz Sagrada.
  const light = skillOf(p, "luz-sagrada");
  assert.deepEqual(light.hooks, [
    { on: "danoCura", pct: 0.3, target: "proprio" },
  ]);
  const flame = effect(light, "dot");
  near(flame.coefPerSec, 0.1, "Chama Sagrada");
  assert.equal(flame.durationMs, 4000);
});

// ------------------------------------------------------------------ o lutador e a luta

const foe = (extra: Partial<EnemyInput> = {}): EnemyInput => ({
  archetype: "chefe",
  level: L,
  hp: 1e12,
  autoRaw: 400,
  attacksPerSecond: 1,
  ...extra,
});
const run = (f: FighterInput, enemies: EnemyInput[] = [foe()]) =>
  fight([f], enemies, { maxSeconds: 60, mode: "esperado", record: true });

test("o lutador da build nova leva a Graça, o MATQ, a mana, o escudo e os nós", () => {
  const hs = build(["curar", "escudo-sagrado", "bencao"], {
    rank: 10,
    tree: { luz: FUNDAMENTALS, resguardo: FUNDAMENTALS },
  });
  const plain = heroFighter(heroWith("cetro"), build([]));
  const f = heroFighter(heroWith("cetro"), hs);
  assert.deepEqual(
    f.skills.map((s) => s.id),
    hs.slots,
  );
  assert.equal(f.resource?.id, "graca");
  assert.equal(f.stats.hp, Math.round(plain.stats.hp * 1.1));
  assert.equal(f.stats.mp, Math.round(plain.stats.mp * 1.1));
  near(f.stats.matk, plain.stats.matk * 1.1, "MATQ");
  near(f.healBonus! - plain.healBonus!, 0.15, "cura causada");
  near(f.shieldBonus!, 0.4, "potência de escudo");
  near(f.effectRes! - (plain.effectRes ?? 0), 0.1, "resistência a efeitos");
  assert.deepEqual(f.talents, { shieldTime: 0.15 });
  // Nenhuma das duas trilhas mexe no dano.
  assert.equal(f.damageMult, undefined);
});

test("a build antiga segue igual: o padre de referência não ganha campo novo", () => {
  const ref = R.referenceHero(CLS, L);
  const f = heroFighter(
    structuredClone(R.referenceBalanceHero(CLS, L)),
    referenceSkills(CLS, ref.tier, ref.job, false),
  );
  for (const k of [
    "resource",
    "talents",
    "hands",
    "damageMult",
    "damageBonus",
    "holyBonus",
    "shieldBonus",
    "shieldDef",
  ] as const)
    assert.equal(f[k], undefined, k);
});

test("na luta: a Graça enche na cura que entra, o Curar gasta as 3 e o quadro mostra", () => {
  const hs = build(["curar", "luz-sagrada"], { rank: 10 });
  const r = run(heroFighter(heroWith("cetro"), hs));
  const h = r.heroes[0]!;
  assert.ok(h.resource, "o resultado traz o recurso");
  assert.ok(h.resource.gained >= 6, `Graça ganha: ${h.resource.gained}`);
  // A Graça só sai inteira, de 3 em 3.
  assert.ok(h.resource.spent >= 3, `Graça gasta: ${h.resource.spent}`);
  assert.equal(h.resource.spent % 3, 0);
  assert.ok(
    r.frames!.some((fr) => (fr.r?.[0] ?? -1) > 0),
    "o quadro leva a Graça",
  );
});

test("na luta: a Ira Divina solta o Castigo Divino a cada quatro usos da Luz Sagrada", () => {
  const slots = ["luz-sagrada", "curar"];
  const casts = (tree: Record<string, Partial<TrackBuild>>) =>
    run(heroFighter(heroWith("cajado"), build(slots, { rank: 10, tree })))
      .heroes[0]!.casts;
  // Sem o nó, o Castigo fora dos slots nunca sai.
  assert.equal(casts({})["castigo-divino"] ?? 0, 0);
  const got = casts({ inquisidor: { final: true } });
  const punish = got["castigo-divino"] ?? 0;
  const light = got["luz-sagrada"] ?? 0;
  assert.ok(punish >= 3, `Castigos: ${punish}`);
  // Três Luzes para cada Castigo, com a sobra da última volta.
  assert.ok(
    light >= punish * 3 && light <= punish * 3 + 3,
    `${light} Luzes para ${punish} Castigos`,
  );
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
    // Sem a skill de nenhuma outra build nos slots: a de grupo.
    assert.equal(planFor(kit, wield).id, "luz-de-masmorra");
    assert.equal(
      planFor(kit, wield, ["curar", "luz-sagrada", "bencao"]).id,
      "luz-de-masmorra",
    );
    assert.equal(planFor(kit, wield, ["curar", "purificar"]).id, "resguardo");
    assert.equal(
      planFor(kit, wield, ["luz-sagrada", "castigo-divino"]).id,
      "inquisidor-solo",
    );
    // Com as duas, vale a primeira da ficha.
    assert.equal(
      planFor(kit, wield, ["purificar", "castigo-divino"]).id,
      "resguardo",
    );
  }
});

// D120: no job 20 o jogo põe o Purificar no slot livre de todo padre. Por ele a build recomendada
// virava o Resguardo, que a ficha reserva a quem escolheu prevenir (os outros recebem a de grupo).
test("D120: o padre que só evoluiu recebe a Luz de Masmorra; o Resguardo é de quem escolheu o Purificar", () => {
  const wield = WIELDS[1];
  let hs = freshHeroSkillsV2(CLS);
  assert.equal(planFor(kit, wield, hs.slots).id, "luz-de-masmorra");
  for (const job of [20, 40, 70]) {
    const e = evolveV2(CLS, job, hs);
    assert.ok(e.ok, `evolui no job ${job}`);
    if (!e.ok) continue;
    hs = e.skills;
    assert.ok(
      hs.slots.includes("purificar"),
      `T${hs.tier}: o Purificar entrou no slot livre`,
    );
    assert.equal(
      planFor(kit, wield, hs.slots).id,
      "luz-de-masmorra",
      `T${hs.tier}`,
    );
  }
  // As mesmas skills em outra ordem: ainda são as que o jogo deu.
  assert.equal(
    planFor(kit, wield, [...hs.slots].reverse()).id,
    "luz-de-masmorra",
  );
  // Quem trocou uma skill e ficou com o Purificar escolheu: Resguardo.
  assert.equal(
    planFor(kit, wield, ["curar", "bencao", "escudo-sagrado", "purificar"]).id,
    "resguardo",
  );
  assert.equal(
    planFor(kit, wield, ["escudo-sagrado", "curar", "purificar", "bencao"]).id,
    "resguardo",
  );
  // E quem tirou uma skill e ficou só com três, entre elas o Purificar, também.
  assert.equal(
    planFor(kit, wield, ["curar", "escudo-sagrado", "purificar"]).id,
    "resguardo",
  );
});

test("D121: o Resguardo, único curandeiro do grupo, vence as Masmorras 80 a 120", () => {
  // Nesses níveis a build tem só a primeira bifurcação de cada skill. Com a Palavra de Proteção o
  // escudo saía de cima do tanque no chefe, e a Palavra de Poder protegia um terço do tempo: a
  // Masmorra 110 era derrota até sem sorteio, e com sorteio a build perdia de 16 a 38 em 100.
  const plan = kit.plans.find((p) => p.id === "resguardo")!;
  assert.deepEqual(plan.forks["escudo-sagrado"], ["a", "b"]);
  assert.deepEqual(plan.forks["bencao"], ["b", "a"]);
  const E = createEncounters(B);
  const M = createMonsters(B);
  for (const level of [80, 90, 110, 120]) {
    const d = DUNGEONS.find((x) => x.id === `masmorra-${level}`);
    assert.ok(d, `Masmorra ${level}`);
    const b = referenceBuild(CLS, level, { plan: "resguardo" }, B, R);
    assert.deepEqual(b.skills.forks["escudo-sagrado"], ["a", null]);
    assert.deepEqual(b.skills.forks["bencao"], ["b", null]);
    const me = heroFighter(
      b.hero,
      b.skills,
      { potions: referencePotions(CLS, level, B, R) },
      B,
      R,
    );
    const party = [
      me,
      ...(["guerreiro", "mago", "cacador"] as const).map((c) =>
        E.fighter(c, level, { source: "build" }),
      ),
    ];
    const run = simulateRun(d, party, { mode: "esperado" }, B, M);
    assert.equal(run.outcome, "vitoria", `Masmorra ${level}`);
  }
});

test("D122: a Guarda Longa estica a Bênção e a Palavra de Poder; a Bênção Perene não tem o que esticar, e o jogo diz", () => {
  const blessing = (forks: (ForkPick | null)[]) =>
    effect(
      skillOf(
        patch(
          // No rank 4, o da primeira bifurcação.
          build(LAST, {
            rank: 4,
            forks: { bencao: forks },
            tree: { resguardo: FUNDAMENTALS },
          }),
        ),
        "bencao",
      ),
      "buff",
    );
  near(blessing([]).durationMs, 20_000 * 1.15, "a Bênção");
  near(blessing(["b"]).durationMs, 8_000 * 1.15, "a Palavra de Poder");
  // A Perene é a mesma com a Guarda Longa e sem ela: os 6% da ficha (mais o rank), sem prazo.
  const perene = blessing(["a"]);
  assert.equal(perene.aura, true);
  assert.equal(perene.durationMs, 0);
  near(
    perene.value,
    0.06 * (1 + B.cfg.build.supportPerPoint * 3),
    "a Bênção Perene",
  );
  assert.deepEqual(perene, effect(compiled("bencao", 4, ["a"]), "buff"));
  // O que a luta faz é o que o nó e a bifurcação dizem a quem escolhe.
  const node = kit.tracks
    .find((t) => t.id === "resguardo")!
    .fundamentals.find((n) => n.id === "resguardo-duracao")!;
  assert.match(node.text, /Bênção Perene, que não acaba, não ganha/);
  assert.match(
    content("bencao").forks[0]!.a.text,
    /Não tem duração para estender/,
  );
});

test("as três builds: o final da trilha principal, sem o Voto de Cura e sem o Pacifista", () => {
  const of = (id: string) => {
    const p = kit.plans.find((x) => x.id === id);
    assert.ok(p, id);
    return planBuild(CLS, 150, p);
  };
  const luz = of("luz-de-masmorra");
  assert.deepEqual(trackBuild(luz, "luz"), {
    f: [5, 5, 5, 5],
    n: [true, true, true, true],
    s: false,
    final: true,
  });
  const resguardo = of("resguardo");
  assert.deepEqual(trackBuild(resguardo, "resguardo"), {
    f: [5, 5, 5, 5],
    n: [true, true, true, true],
    s: false,
    final: true,
  });
  // O Inquisidor leva o Flagelo: é a build que cura batendo.
  const inquisidor = of("inquisidor-solo");
  assert.deepEqual(trackBuild(inquisidor, "inquisidor"), {
    f: [5, 5, 5, 5],
    n: [false, true, true, true],
    s: true,
    final: true,
  });
  // Nenhuma das três tira o dano do padre.
  for (const hs of [luz, resguardo, inquisidor])
    assert.equal(patch(hs).damageMult, 1);
});

test("migração: o padre de grupo fica com os slots dele e recebe a Luz de Masmorra", () => {
  const slots = ["curar", "escudo-sagrado", "santuario", "bencao"];
  const old = v1(4, slots, {
    // Cura Maior (B) com mais ups que a Cura Rápida (A), a do plano.
    curar: { "cura-maior": 5, "cura-rapida": 2 },
  });
  for (const wield of WIELDS) {
    const hs = migrateSkillsV1(CLS, 150, old, wield);
    assert.ok(hs);
    assert.deepEqual(hs.slots, slots);
    assert.equal(hs.tier, 4);
    assert.equal(hs.resets, 0);
    assert.equal(pointsSpentV2(hs), 149);
    for (const id of slots) assert.equal(hs.ranks[id], 10, id);
    assert.equal(hs.forks.curar![0], "b");
    const luz = trackBuild(hs, "luz");
    assert.equal(luz.final, true);
    assert.equal(luz.s, false, "sem o Voto de Cura");
    assert.equal(fitSkillsToJobV2(CLS, 150, hs).changed, false);
  }
});

test("migração: o padre que caçava sozinho também recebe a Luz de Masmorra, e continua batendo", () => {
  // O kit solo da build antiga: a Luz Sagrada no lugar do Santuário.
  const slots = ["curar", "luz-sagrada", "escudo-sagrado", "bencao"];
  const hs = migrateSkillsV1(CLS, 150, v1(4, slots), {
    hands: 2,
    shield: false,
  })!;
  assert.deepEqual(hs.slots, slots);
  assert.equal(trackBuild(hs, "luz").final, true);
  assert.equal(trackBuild(hs, "inquisidor").s, false, "sem o Flagelo");
  assert.equal(patch(hs).damageMult, 1);
  assert.equal(patch(hs).talents?.scourge, undefined);
  assert.equal(pointsSpentV2(hs), 149);
});

test("migração: o padre de tier baixo fica no tier dele, com a build legal", () => {
  const old = v1(2, ["curar", "luz-sagrada", "escudo-sagrado", "bencao"]);
  const hs = migrateSkillsV1(CLS, 20, old, { hands: 2, shield: false })!;
  assert.equal(hs.tier, 2);
  assert.deepEqual(hs.slots, [
    "curar",
    "luz-sagrada",
    "escudo-sagrado",
    "bencao",
  ]);
  assert.equal(fitSkillsToJobV2(CLS, 20, hs).changed, false);
});
