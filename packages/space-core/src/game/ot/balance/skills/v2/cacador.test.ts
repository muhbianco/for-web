import assert from "node:assert/strict";
import test from "node:test";

import { fight } from "../../combat/fight.ts";
import type {
  Effect,
  EnemyInput,
  FighterInput,
  SkillDef,
} from "../../combat/types.ts";
import { type FamilyId, FAMILIES } from "../../content.ts";
import type { BalanceHero } from "../../equipment.ts";
import { heroFighter } from "../../fighter.ts";
import { balance as B } from "../../formulas.ts";
import { reference as R } from "../../reference.ts";
import { referenceSkills } from "../../sim/encounters.ts";
import { type HeroSkills, MAX_SLOTS } from "../tree.ts";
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
import { migrateSkillsV1, planBuild, planFor } from "./plan.ts";
import type { ForkPick, SkillContentV2 } from "./schema.ts";

/**
 * A ficha do Caçador (08c) na build nova: o Foco, as oito skills, o que sobe na taxa de apoio, as
 * três trilhas e a migração do herói antigo. As regras de luta de cada nó têm teste próprio em
 * `combat/talents.test.ts`; a prova de que nada é inerte na luta está em `inert.test.ts`.
 */

const CLS = "cacador";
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
/** O coeficiente do golpe da skill (o primeiro, ou o `nth`). */
const coef = (s: SkillDef, nth = 0): number => {
  const part = effect(s, "dano", nth).parts[0];
  assert.ok(part, `${s.id}: golpe #${nth} sem parte`);
  return part.coef;
};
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
/** Duas armadilhas e dois tiros: o que a trilha do Armadilheiro dá a umas e cobra dos outros. */
const MIXED = [
  "armadilha-explosiva",
  "armadilha-de-gelo",
  "rajada-dupla",
  "tiro-carregado",
];
/** Os dois tiros que gastam Foco, a Rajada e a marca. */
const SHOTS = [
  "rajada-dupla",
  "tiro-carregado",
  "tiro-perfurante",
  "marca-do-cacador",
];
const FUNDAMENTALS: Partial<TrackBuild> = { f: [5, 5, 5, 5] };
const NOTABLES: Partial<TrackBuild> = { n: [true, true, true, true] };
const FULL: TrackBuild = {
  f: [5, 5, 5, 5],
  n: [true, true, true, true],
  s: true,
  final: true,
};

/** A empunhadura como a compilação a vê: as mãos e os ataques por segundo de base da arma. */
type Wield = { hands: 1 | 2; aps: number };
const wieldOf = (family: FamilyId): Wield => ({
  hands: FAMILIES[family].hands,
  aps: FAMILIES[family].aps,
});
const ARCO = wieldOf("arco");
const BESTA = wieldOf("besta");
const ADAGA = wieldOf("adaga");
const patch = (hs: HeroSkillsV2, wield: Wield = ARCO) =>
  compileBuildV2(kit, hs, wield, B);
const skillOf = (p: ReturnType<typeof patch>, id: string): SkillDef => {
  const s = p.skills.find((x) => x.id === id);
  assert.ok(s, `skill ${id} no lutador`);
  return s;
};

/** O caçador de referência com a arma dada. */
function heroWith(family: FamilyId): BalanceHero {
  const hero = structuredClone(R.referenceBalanceHero(CLS, L));
  assert.ok(hero.equipment.arma, "o caçador de referência tem arma");
  hero.equipment.arma.family = family;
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
    [["marca-do-cacador", 2, "exposicao"]],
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
  // A primeira build é a que o caçador antigo recebe; a de quem caça sozinho é outra.
  assert.equal(kit.plans[0].id, "batedor");
  assert.equal(kit.solo, "armadilheiro-solo");
  assert.ok(kit.plans.some((p) => p.id === kit.solo));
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
  const print = (hs: HeroSkillsV2, wield: Wield) =>
    JSON.stringify(patch(hs, wield));
  // A besta entra por causa do Peso do Tiro, que só vale com arma lenta.
  const cases = [FIRST, LAST].flatMap((slots) =>
    [ARCO, BESTA, ADAGA].map((wield) => ({ slots, wield })),
  );
  const changes = (tree: Record<string, Partial<TrackBuild>>): boolean =>
    cases.some(
      ({ slots, wield }) =>
        print(build(slots, { tree }), wield) !== print(build(slots), wield),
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

// ------------------------------------------------------------------ o Foco e as skills

test("Foco: 0 a 100, 5 por tiro básico e mais 2 no crítico, metade passa de sala e dois tiros gastam", () => {
  assert.deepEqual(patch(build(FIRST)).resource, {
    id: "foco",
    max: 100,
    start: 0,
    carryPct: 0.5,
    gain: [
      { on: "golpe", value: 5 },
      { on: "critico", value: 2 },
    ],
  });
  const spenders = kit.skills
    .filter((s) => compiled(s.id).resourceCost !== undefined)
    .map((s) => s.id);
  assert.deepEqual(spenders, ["tiro-carregado", "tiro-perfurante"]);
  for (const id of spenders) assert.equal(compiled(id).resourceCost, 50, id);
});

test("Rajada Dupla: os dois tiros, Rajada Tripla, Flecha Certeira, Flecha Perfurante e Ritmo", () => {
  const base = compiled("rajada-dupla");
  assert.deepEqual(base.effects, [
    { type: "dano", parts: [{ element: "fisico", coef: 0.9 }], hits: 2 },
  ]);
  assert.equal(base.cooldownMs, 6000);
  assert.equal(base.resourceCost, undefined);
  near(coef(compiled("rajada-dupla", 10)), 0.9 * main(10), "6% por rank");
  // Rajada Tripla: um terceiro tiro, menor.
  const triple = compiled("rajada-dupla", 4, ["a"]);
  assert.equal(effect(triple, "dano").hits, 2);
  near(coef(triple, 1), 0.9 * 0.75 * main(4), "o terceiro tiro");
  assert.equal(effect(triple, "dano", 1).hits, undefined);
  // Flecha Certeira: um tiro só, maior que os dois juntos, com crítico.
  const sure = compiled("rajada-dupla", 4, ["b"]);
  assert.equal(sure.effects.length, 1);
  assert.equal(effect(sure, "dano").hits, undefined);
  near(coef(sure), 0.9 * 2 * main(4), "a Flecha Certeira");
  assert.equal(effect(sure, "dano").critFlat, 0.15);
  const pierce = compiled("rajada-dupla", 8, [null, "a"]);
  assert.equal(pierce.hooks?.length, 1);
  const hook = pierce.hooks![0]!;
  assert.equal(hook.on, "acerto");
  assert.equal(hook.chance, 0.6);
  assert.equal(hook.spread, true);
  assert.equal(compiled("rajada-dupla", 8, [null, "b"]).resourceGain, 4);
});

test("Chuva de Flechas: a área, Saraivada, Flechas Farpadas, Céu Fechado e Barragem", () => {
  const base = compiled("chuva-de-flechas");
  assert.deepEqual(base.effects, [
    {
      type: "dano",
      parts: [{ element: "fisico", coef: 0.63 }],
      targets: "area",
    },
  ]);
  assert.equal(base.cooldownMs, 12_000);
  assert.deepEqual(base.condition, [{ kind: "inimigos", min: 3 }]);
  near(
    coef(compiled("chuva-de-flechas", 4, ["a"])),
    0.63 * main(4) * 1.3,
    "Saraivada",
  );
  // Flechas Farpadas: o Sangrando em todos, e a Chuva passa a sair contra um alvo só.
  const barbed = compiled("chuva-de-flechas", 4, ["b"]);
  const bleed = effect(barbed, "dot");
  near(bleed.coefPerSec, 0.22 * main(4), "o Sangrando das Farpadas");
  assert.equal(bleed.durationMs, 4000);
  assert.equal(bleed.targets, "area");
  assert.equal(bleed.kind, "sangramento");
  assert.deepEqual(barbed.condition, [{ kind: "sempre" }]);
  assert.equal(compiled("chuva-de-flechas", 8, [null, "a"]).cooldownMs, 9000);
  // Barragem: três ondas de 57%, e a lentidão.
  const barrage = compiled("chuva-de-flechas", 8, [null, "b"]);
  assert.equal(effect(barrage, "dano").hits, 3);
  near(coef(barrage), 0.63 * main(8) * 0.57, "a onda da Barragem");
  const slow = effect(barrage, "debuff");
  assert.equal(slow.stat, "velocidade");
  assert.equal(slow.value, 0.2);
  assert.equal(slow.bossValue, 0.1);
  assert.equal(slow.durationMs, 4000);
  assert.equal(slow.targets, "area");
});

test("Tiro Carregado: gasta 50 de Foco; Tiro de Precisão, Tiro Rápido, Atravessar e Tiro na Ferida", () => {
  const base = compiled("tiro-carregado");
  assert.deepEqual(base.effects, [
    { type: "dano", parts: [{ element: "fisico", coef: 1.8 }] },
  ]);
  assert.equal(base.resourceCost, 50);
  assert.equal(base.cooldownMs, 4000);
  near(coef(compiled("tiro-carregado", 10)), 1.8 * main(10), "6% por rank");
  // Tiro de Precisão: espera 80 e gasta tudo, com 2% por ponto acima de 50.
  const aimed = compiled("tiro-carregado", 4, ["a"]);
  assert.equal(aimed.resourceCost, 80);
  assert.deepEqual(aimed.resourceDump, { above: 50, perPoint: 0.02 });
  near(coef(aimed), 1.8 * main(4), "a Precisão não mexe no tiro de base");
  // Tiro Rápido: mais barato e menor.
  const quick = compiled("tiro-carregado", 4, ["b"]);
  assert.equal(quick.resourceCost, 30);
  near(coef(quick), 1.8 * main(4) * 0.55, "Tiro Rápido");
  const through = effect(compiled("tiro-carregado", 8, [null, "a"]), "dano");
  assert.equal(through.penetration, 0.3);
  assert.deepEqual(through.targets, { kind: "linha", max: 3 });
  assert.deepEqual(compiled("tiro-carregado", 8, [null, "b"]).hooks, [
    {
      on: "bonus",
      when: "estado",
      state: "marcado",
      dots: ["sangramento"],
      value: 0.05,
    },
  ]);
});

test("Marca do Caçador: a Exposição sobe 3% por rank e marca o alvo; as quatro opções", () => {
  const base = compiled("marca-do-cacador");
  const exposed = effect(base, "debuff");
  assert.equal(exposed.stat, "danoRecebido");
  assert.equal(exposed.value, 0.08);
  assert.equal(exposed.durationMs, 20_000);
  assert.equal(exposed.targets, "alvo");
  assert.equal(exposed.group, "exposicao");
  assert.deepEqual(effect(base, "estado"), {
    type: "estado",
    state: "marcado",
    durationMs: 20_000,
    targets: "alvo",
  });
  assert.equal(base.cooldownMs, 24_000);
  near(
    effect(compiled("marca-do-cacador", 10), "debuff").value,
    0.08 * support(10),
    "a marca no rank 10",
  );
  // Caçada Prolongada: menor, e dura mais que a recarga (até a próxima marca).
  const long = compiled("marca-do-cacador", 4, ["a"]);
  near(effect(long, "debuff").value, 0.06 * support(4), "Caçada Prolongada");
  assert.equal(effect(long, "debuff").durationMs, 26_000);
  assert.equal(effect(long, "estado").durationMs, 26_000);
  assert.ok(effect(long, "debuff").durationMs > long.cooldownMs);
  const prey = compiled("marca-do-cacador", 4, ["b"]);
  near(effect(prey, "debuff").value, 0.12 * support(4), "Presa Exposta");
  assert.equal(effect(prey, "debuff").durationMs, 8000);
  assert.equal(effect(prey, "estado").durationMs, 8000);
  // Ponto Fraco: o crítico que o alvo sofre, pelo tempo da marca.
  const weak = effect(
    compiled("marca-do-cacador", 8, [null, "a"]),
    "debuff",
    1,
  );
  assert.equal(weak.stat, "criticoRecebido");
  near(weak.value, 0.03 * support(8), "Ponto Fraco");
  assert.equal(weak.durationMs, 20_000);
  assert.equal(weak.targets, "alvo");
  assert.equal(
    effect(compiled("marca-do-cacador", 8, ["a", "a"]), "debuff", 1).durationMs,
    26_000,
  );
  // Rastro de Sangue: a marca e a Exposição na sala inteira.
  const trail = compiled("marca-do-cacador", 8, [null, "b"]);
  assert.equal(effect(trail, "debuff").targets, "area");
  assert.equal(effect(trail, "estado").targets, "area");
});

test("Armadilha Explosiva: a explosão na sala e o Sangrando em quem pisou; Campo Minado, Urso, Isca e Estilhaços de Ferro", () => {
  const base = compiled("armadilha-explosiva");
  assert.deepEqual(effect(base, "dano"), {
    type: "dano",
    parts: [{ element: "fisico", coef: 0.9 }],
    targets: "area",
  });
  const bleed = effect(base, "dot");
  assert.equal(bleed.coefPerSec, 0.22);
  assert.equal(bleed.durationMs, 6000);
  assert.equal(bleed.targets, "alvo");
  assert.equal(bleed.kind, "sangramento");
  assert.equal(base.cooldownMs, 14_000);
  const top = compiled("armadilha-explosiva", 10);
  near(coef(top), 0.9 * main(10), "a explosão no rank 10");
  near(
    effect(top, "dot").coefPerSec,
    0.22 * main(10),
    "o Sangrando no rank 10",
  );
  assert.equal(compiled("armadilha-explosiva", 4, ["a"]).charges, 2);
  // Armadilha de Urso: num alvo só, prende o lacaio e bate na Postura; o Sangrando fica.
  const bear = compiled("armadilha-explosiva", 4, ["b"]);
  assert.equal(effect(bear, "dano").targets, undefined);
  near(coef(bear), 1.9 * main(4), "Armadilha de Urso");
  const held = effect(bear, "atordoar");
  assert.equal(held.durationMs, 3000);
  assert.equal(held.max, 1);
  assert.equal(bear.impact, 20);
  assert.ok(has(bear, "dot"));
  assert.deepEqual(
    effect(compiled("armadilha-explosiva", 8, [null, "a"]), "provocar"),
    {
      type: "provocar",
      durationMs: 4000,
      scope: "sala",
      to: "tanque",
      minions: true,
    },
  );
  assert.equal(
    effect(compiled("armadilha-explosiva", 8, [null, "b"]), "dot").stacks,
    2,
  );
});

test("Armadilha de Gelo: o primeiro inimigo atordoado e o chefe lento; Estilhaços, Gelo Eterno, Terreno Gelado e Preparado", () => {
  const base = compiled("armadilha-de-gelo");
  assert.equal(effect(base, "dano").targets, "primeiro");
  assert.equal(coef(base), 1.8);
  const stun = effect(base, "atordoar");
  assert.equal(stun.durationMs, 2000);
  assert.equal(stun.max, 1);
  const slow = effect(base, "debuff");
  assert.equal(slow.stat, "velocidade");
  assert.equal(slow.value, 0);
  assert.equal(slow.bossValue, 0.2);
  assert.equal(slow.durationMs, 4000);
  assert.equal(base.cooldownMs, 20_000);
  const top = compiled("armadilha-de-gelo", 10);
  near(coef(top), 1.8 * main(10), "o golpe no rank 10");
  assert.equal(effect(top, "atordoar").durationMs, 2000);
  assert.equal(
    effect(compiled("armadilha-de-gelo", 4, ["a"]), "atordoar").max,
    6,
  );
  const eternal = compiled("armadilha-de-gelo", 4, ["b"]);
  assert.equal(effect(eternal, "atordoar").durationMs, 4000);
  assert.equal(effect(eternal, "debuff").durationMs, 6000);
  assert.equal(eternal.impact, 30);
  const ground = effect(
    compiled("armadilha-de-gelo", 8, [null, "a"]),
    "debuff",
    1,
  );
  assert.equal(ground.value, 0.2);
  assert.equal(ground.bossValue, 0.1);
  assert.equal(ground.durationMs, 6000);
  assert.equal(ground.targets, "area");
  // Preparado: nasce armada, no começo de cada sala.
  assert.deepEqual(compiled("armadilha-de-gelo", 8, [null, "b"]).opener, {
    auto: true,
  });
  assert.equal(base.opener, undefined);
});

test("apoio: o Foco Mortal sobe 3% por rank; Concentração, Olho do Predador, Fôlego Preso e Tiro Limpo", () => {
  const base = compiled("foco-mortal");
  const crit = effect(base, "buff");
  assert.equal(crit.stat, "critico");
  assert.equal(crit.target, "proprio");
  assert.equal(crit.value, 0.12);
  assert.equal(crit.durationMs, 6000);
  const mult = effect(base, "buff", 1);
  assert.equal(mult.stat, "multCritico");
  assert.equal(mult.value, 0.24);
  assert.equal(base.cooldownMs, 30_000);
  assert.deepEqual(base.condition, [{ kind: "soEmChefe" }]);
  const top = compiled("foco-mortal", 10);
  near(effect(top, "buff").value, 0.12 * support(10), "o crítico no rank 10");
  near(effect(top, "buff", 1).value, 0.24 * support(10), "o multiplicador");
  const longer = compiled("foco-mortal", 4, ["a"]);
  assert.equal(effect(longer, "buff").durationMs, 9000);
  assert.equal(effect(longer, "buff", 1).durationMs, 9000);
  // Olho do Predador: metade a mais, só contra o alvo Marcado.
  const eye = compiled("foco-mortal", 4, ["b"]);
  near(effect(eye, "buff").value, 0.18 * support(4), "Olho do Predador");
  near(effect(eye, "buff", 1).value, 0.36 * support(4), "Olho do Predador");
  assert.equal(effect(eye, "buff").vsState, "marcado");
  assert.equal(effect(eye, "buff", 1).vsState, "marcado");
  assert.equal(crit.vsState, undefined);
  assert.equal(
    effect(compiled("foco-mortal", 8, [null, "a"]), "recurso").value,
    8,
  );
  // Tiro Limpo: a penetração dura o que o Foco Mortal dura.
  const clean = effect(compiled("foco-mortal", 8, [null, "b"]), "buff", 2);
  assert.equal(clean.stat, "penetracao");
  near(clean.value, 0.15 * support(8), "Tiro Limpo");
  assert.equal(clean.durationMs, 6000);
  assert.equal(
    effect(compiled("foco-mortal", 8, ["a", "b"]), "buff", 2).durationMs,
    9000,
  );
});

test("Tiro Perfurante: gasta 50 de Foco e atravessa a linha; Disparo Fatal, Flecha Negra, Abrir Caminho e Um Tiro", () => {
  const base = compiled("tiro-perfurante");
  assert.deepEqual(base.effects, [
    {
      type: "dano",
      parts: [{ element: "fisico", coef: 3.2 }],
      penetration: 0.5,
      targets: { kind: "linha", max: 3 },
    },
  ]);
  assert.equal(base.resourceCost, 50);
  assert.equal(base.cooldownMs, 30_000);
  assert.deepEqual(base.condition, [
    { kind: "soEmChefe" },
    { kind: "inimigos", min: 3 },
  ]);
  const fatal = compiled("tiro-perfurante", 4, ["a"]);
  near(coef(fatal), 3.2 * main(4) * 1.25, "Disparo Fatal");
  assert.deepEqual(fatal.hooks, [{ on: "criticoAbaixo", pct: 0.3 }]);
  // Flecha Negra: metade na hora, e o Sangrando no alvo e em mais dois.
  const black = compiled("tiro-perfurante", 4, ["b"]);
  near(coef(black), 3.2 * main(4) * 0.5, "a Flecha Negra na hora");
  const bleed = effect(black, "dot");
  near(bleed.coefPerSec, 3.2 * 0.14 * main(4), "o Sangrando da Flecha Negra");
  assert.equal(bleed.durationMs, 8000);
  assert.equal(bleed.kind, "sangramento");
  assert.equal(bleed.spread, 2);
  const open = effect(compiled("tiro-perfurante", 8, [null, "a"]), "debuff");
  assert.equal(open.stat, "defesa");
  assert.equal(open.value, 0.2);
  assert.equal(open.durationMs, 6000);
  assert.deepEqual(compiled("tiro-perfurante", 8, [null, "b"]).hooks, [
    { on: "abate", reset: true },
  ]);
});

// ------------------------------------------------------------------ as trilhas

test("Atirador de Elite: os fundamentais, o Peso do Tiro só de besta, a Cabeça Fria, o Calibre, o Tiro Combinado, o preço e o Olho Mortal", () => {
  const track = "atirador-de-elite";
  const f = patch(build(SHOTS, { tree: { [track]: FUNDAMENTALS } }), BESTA);
  near(f.penetration, 0.03, "penetração");
  near(f.critBonus, 0.03, "crítico");
  near(f.critMultBonus, 0.03, "multiplicador de crítico");
  // A Mão Firme: só nos tiros que gastam Foco.
  near(coef(skillOf(f, "tiro-carregado")), 1.8 * 1.1, "Tiro Carregado");
  near(coef(skillOf(f, "tiro-perfurante")), 3.2 * 1.1, "Tiro Perfurante");
  assert.equal(coef(skillOf(f, "rajada-dupla")), 0.9);
  const notables = build(SHOTS, { tree: { [track]: NOTABLES } });
  const n = patch(notables, BESTA);
  // Peso do Tiro: +20% de Foco, só com arma de 0,7 ataque por segundo ou menos.
  const [hit, crit] = n.resource!.gain;
  near(hit!.value, 6, "o Foco por tiro, de besta");
  near(crit!.value, 2.4, "o Foco do crítico, de besta");
  assert.deepEqual(patch(notables, ARCO).resource!.gain, [
    { on: "golpe", value: 5 },
    { on: "critico", value: 2 },
  ]);
  assert.deepEqual(n.resource!.states, [
    { id: "cabeca-fria", min: 80, stat: "critico", value: 0.05 },
  ]);
  assert.deepEqual(n.talents?.penScale, {
    skills: ["tiro-carregado"],
    per: 0.005,
  });
  // A Cabeça Fria nos dois tiros de Foco; o Tiro Combinado só no Tiro Carregado.
  const shot = skillOf(n, "tiro-carregado");
  assert.equal(effect(shot, "dano").critFlat, 0.05);
  assert.deepEqual(effect(shot, "buff"), {
    type: "buff",
    target: "grupo",
    stat: "critico",
    value: 0.05,
    durationMs: 4000,
  });
  const line = skillOf(n, "tiro-perfurante");
  assert.equal(effect(line, "dano").critFlat, 0.05);
  assert.equal(has(line, "buff"), false);
  assert.equal(effect(skillOf(n, "rajada-dupla"), "dano").critFlat, undefined);
  // Um Tiro, Uma Morte: +35% nos tiros de Foco, −5% no tiro básico.
  const special = patch(build(SHOTS, { tree: { [track]: { s: true } } }));
  assert.equal(special.talents?.basic, -0.05);
  near(coef(skillOf(special, "tiro-carregado")), 1.8 * 1.35, "o especial");
  near(coef(skillOf(special, "tiro-perfurante")), 3.2 * 1.35, "o especial");
  assert.equal(coef(skillOf(special, "rajada-dupla")), 0.9);
  // Olho Mortal: depois de três, o quarto Tiro Carregado é o mesmo tiro com crítico garantido.
  const final = patch(
    build(SHOTS, { rank: 10, tree: { [track]: { final: true } } }),
  );
  const nth = final.talents?.nthCast;
  assert.ok(nth, "o Olho Mortal");
  assert.equal(nth.skill, "tiro-carregado");
  assert.equal(nth.every, 3);
  assert.equal(nth.cast.id, "tiro-carregado");
  assert.deepEqual(nth.cast.hooks, [{ on: "criticoAbaixo", pct: 2 }]);
  near(coef(nth.cast), coef(skillOf(final, "tiro-carregado")), "o mesmo tiro");
});

test("Batedor: os fundamentais, os notáveis, a Chuva Constante sem os tiros de Foco e a Tempestade de Flechas", () => {
  const f = patch(build(FIRST, { tree: { batedor: FUNDAMENTALS } }));
  near(f.mult.attackSpeed, 1.075, "velocidade de ataque");
  near(f.talents!.basic!, 0.1, "o tiro básico");
  near(f.dotBonus, 0.15, "o dano contínuo");
  // O Tiro em Sequência: só a Rajada e a Chuva.
  near(coef(skillOf(f, "rajada-dupla")), 0.9 * 1.05, "a Rajada");
  near(coef(skillOf(f, "chuva-de-flechas")), 0.63 * 1.05, "a Chuva");
  assert.equal(coef(skillOf(f, "tiro-carregado")), 1.8);
  const n = patch(build(FIRST, { tree: { batedor: NOTABLES } }));
  assert.equal(n.talents?.doubleShot, 0.12);
  assert.deepEqual(n.talents?.hitBleed, {
    src: "sangue-na-trilha",
    state: "marcado",
    coefPerSec: 0.05,
    seconds: 4,
    max: 3,
  });
  assert.equal(n.talents?.swingReset, 0.15);
  // Batedor do Grupo: a Precisão do grupo dura o que a marca dura.
  assert.deepEqual(effect(skillOf(n, "marca-do-cacador"), "buff"), {
    type: "buff",
    target: "grupo",
    stat: "precisao",
    value: 0.06,
    durationMs: 20_000,
  });
  // Chuva Constante: o segundo alvo do tiro básico, e os tiros de Foco saem da luta.
  const special = patch(build(SHOTS, { tree: { batedor: { s: true } } }));
  assert.equal(special.reach, 0.4);
  assert.deepEqual(
    special.skills.map((s) => s.id),
    ["rajada-dupla", "marca-do-cacador"],
  );
  assert.equal(patch(build(SHOTS)).skills.length, 4);
  assert.equal(patch(build(SHOTS)).reach, 0);
  const final = patch(build(FIRST, { tree: { batedor: { final: true } } }));
  assert.deepEqual(final.talents?.volley, { shots: 4, pct: 0.45 });
});

test("Armadilheiro: os fundamentais, as armadilhas que saem sozinhas, a Rede, a Zona de Abate, o preço e a Emboscada Perfeita", () => {
  const f = patch(build(LAST, { tree: { armadilheiro: FUNDAMENTALS } }));
  near(f.mult.hp, 1.15, "vida");
  for (const s of f.skills) near(s.ownCooldownCut ?? 0, 0.05, s.id);
  const bomb = skillOf(f, "armadilha-explosiva");
  const ice = skillOf(f, "armadilha-de-gelo");
  near(coef(bomb), 0.9 * 1.15, "a Pólvora na explosão");
  near(effect(bomb, "dot").coefPerSec, 0.22 * 1.15, "a Pólvora no Sangrando");
  near(coef(ice), 1.8 * 1.15, "a Pólvora no gelo");
  assert.equal(coef(skillOf(f, "tiro-perfurante")), 3.2);
  // Nó Firme: o atordoamento e a lentidão duram mais; o Sangrando, não.
  near(effect(ice, "atordoar").durationMs, 2300, "o atordoamento");
  near(effect(ice, "debuff").durationMs, 4600, "a lentidão");
  assert.equal(effect(bomb, "dot").durationMs, 6000);
  const n = patch(build(LAST, { tree: { armadilheiro: NOTABLES } }));
  const armed = skillOf(n, "armadilha-explosiva");
  const trigger = skillOf(n, "armadilha-de-gelo");
  // Terreno Preparado é da Explosiva; o Gatilho Sensível, da de Gelo.
  assert.deepEqual(armed.opener, { auto: true });
  assert.equal(trigger.opener, undefined);
  assert.deepEqual(trigger.autoCast, { hpBelow: 0.7, cooldownMs: 20_000 });
  assert.equal(armed.autoCast, undefined);
  assert.equal(n.talents?.vsSlowed, 0.15);
  // Zona de Abate: a Exposição em quem a armadilha pega.
  const zone = {
    type: "debuff",
    stat: "danoRecebido",
    value: 0.06,
    durationMs: 6000,
    group: "exposicao",
  };
  assert.deepEqual(effect(armed, "debuff"), { ...zone, targets: "area" });
  assert.deepEqual(effect(trigger, "debuff", 1), { ...zone, targets: "alvo" });
  // Mestre do Terreno: as armadilhas maiores e mais rápidas, os tiros menores.
  const special = patch(build(MIXED, { tree: { armadilheiro: { s: true } } }));
  assert.equal(special.talents?.basic, -0.2);
  const big = skillOf(special, "armadilha-explosiva");
  near(coef(big), 0.9 * 1.4, "a explosão");
  near(effect(big, "dot").coefPerSec, 0.22 * 1.4, "o Sangrando");
  near(coef(skillOf(special, "armadilha-de-gelo")), 1.8 * 1.4, "o gelo");
  near(big.ownCooldownCut ?? 0, 0.25, "a recarga das armadilhas");
  const volley = skillOf(special, "rajada-dupla");
  near(coef(volley), 0.9 * 0.8, "a Rajada");
  assert.equal(volley.ownCooldownCut ?? 0, 0);
  near(coef(skillOf(special, "tiro-carregado")), 1.8 * 0.8, "o Tiro Carregado");
  // Emboscada Perfeita: a primeira vez de cada armadilha na sala.
  const ambush = {
    effects: [
      { type: "atordoar", durationMs: 3000, targets: "area" },
      {
        type: "debuff",
        stat: "velocidade",
        value: 0,
        bossValue: 0.25,
        durationMs: 6000,
        targets: "alvo",
        group: "emboscada",
      },
    ],
    impact: 25,
  };
  const final = patch(
    build(MIXED, { tree: { armadilheiro: { final: true } } }),
  );
  assert.deepEqual(skillOf(final, "armadilha-explosiva").opener, ambush);
  assert.deepEqual(skillOf(final, "armadilha-de-gelo").opener, ambush);
  assert.equal(skillOf(final, "rajada-dupla").opener, undefined);
  // Com o Terreno Preparado, a Explosiva nasce armada e leva a emboscada.
  const both = patch(
    build(MIXED, {
      tree: {
        armadilheiro: { n: [true, false, false, false], final: true },
      },
    }),
  );
  assert.deepEqual(skillOf(both, "armadilha-explosiva").opener, {
    auto: true,
    ...ambush,
  });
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
/** Munição que não acaba na luta, contada (D75). */
const QUIVER = { ammo: { stock: { comum: 100_000 } } };

test("o lutador da build nova leva o Foco, as duas mãos e o que as trilhas dão ao crítico, à penetração, à vida e ao sangramento", () => {
  const hs = build(["rajada-dupla", "tiro-carregado", "marca-do-cacador"], {
    rank: 10,
    tree: {
      "atirador-de-elite": FUNDAMENTALS,
      batedor: FUNDAMENTALS,
      armadilheiro: FUNDAMENTALS,
    },
  });
  const plain = heroFighter(heroWith("besta"), build([]));
  const f = heroFighter(heroWith("besta"), hs);
  assert.deepEqual(
    f.skills.map((s) => s.id),
    hs.slots,
  );
  assert.equal(f.resource?.id, "foco");
  assert.equal(plain.resource?.id, "foco");
  assert.equal(f.hands, 2);
  near(f.critBonus!, 0.03, "crítico");
  near(f.stats.penetration, plain.stats.penetration + 0.03, "penetração");
  near(
    f.stats.critMultBonus,
    plain.stats.critMultBonus + 0.03,
    "multiplicador de crítico",
  );
  near(f.dotBonus!, 0.15, "dano contínuo");
  assert.ok(
    Math.abs(f.stats.hp / plain.stats.hp - 1.15) < 0.001,
    `vida: ${f.stats.hp} contra ${plain.stats.hp}`,
  );
  near(
    f.stats.attacksPerSecond,
    plain.stats.attacksPerSecond * 1.075,
    "velocidade de ataque",
  );
  near(f.talents!.basic!, 0.1, "o tiro básico");
  assert.equal(plain.talents, undefined);
  assert.equal(plain.critBonus, undefined);
  assert.equal(plain.dotBonus, undefined);
});

test("a build antiga segue igual: o caçador de referência não ganha campo novo", () => {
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
    "dotBonus",
    "critBonus",
  ] as const)
    assert.equal(f[k], undefined, k);
});

test("na luta: o tiro básico enche o Foco, o Tiro Carregado gasta 50 e metade do que sobra passa de sala", () => {
  const hs = build(["tiro-carregado"], { rank: 10 });
  const r = run(heroFighter(heroWith("arco"), hs));
  const h = r.heroes[0]!;
  const casts = h.casts["tiro-carregado"] ?? 0;
  assert.ok(casts > 0, "o Tiro Carregado sai");
  assert.ok(h.resource, "o Foco no resultado");
  near(h.resource.spent, 50 * casts, "50 de Foco por tiro");
  assert.ok(h.resource.gained >= h.resource.spent);
  near(h.carry.resource ?? 0, h.resource.end * 0.5, "metade passa de sala");
  const seen = r.frames!.map((fr) => fr.r?.[0] ?? 0);
  // O quadro mostra o Foco depois do gasto: sobe e não passa do teto.
  assert.ok(Math.max(...seen) > 0 && Math.max(...seen) <= 100);
});

test("na luta: com a Chuva Constante, o Tiro Carregado e o Tiro Perfurante dos slots não saem", () => {
  // Três lacaios: a condição do Tiro Perfurante fora de chefe.
  const pack = [0, 1, 2].map(() => foe({ archetype: "lacaio", autoRaw: 10 }));
  const casts = (tree: Record<string, Partial<TrackBuild>>) =>
    run(heroFighter(heroWith("arco"), build(SHOTS, { rank: 10, tree })), pack)
      .heroes[0]!;
  const free = casts({});
  assert.ok((free.casts["tiro-carregado"] ?? 0) > 0, "sem o nó, o tiro sai");
  assert.ok((free.resource?.spent ?? 0) > 0);
  const rain = casts({ batedor: { s: true } });
  assert.equal(rain.casts["tiro-carregado"] ?? 0, 0);
  assert.equal(rain.casts["tiro-perfurante"] ?? 0, 0);
  assert.equal(rain.resource?.spent ?? 0, 0);
  assert.ok((rain.casts["rajada-dupla"] ?? 0) > 0);
});

test("na luta: a build nova gasta munição (D75), e a flecha a mais da Tempestade não gasta", () => {
  const of = (id: string) => {
    const p = kit.plans.find((x) => x.id === id);
    assert.ok(p?.family, id);
    return { p, hs: planBuild(CLS, 150, p) };
  };
  // O Atirador: uma munição por tiro básico; as skills não gastam.
  const elite = of("atirador-de-elite");
  const shooter = run(heroFighter(heroWith(elite.p.family!), elite.hs, QUIVER))
    .heroes[0]!;
  assert.ok(shooter.autos > 0);
  assert.deepEqual(shooter.ammoUsed, { comum: shooter.autos });
  assert.ok((shooter.casts["tiro-carregado"] ?? 0) > 0);
  // O Batedor: cada 25 de Foco da Tempestade é uma flecha a mais, que não sai da aljava.
  const scout = of("batedor");
  const storm = run(heroFighter(heroWith(scout.p.family!), scout.hs, QUIVER))
    .heroes[0]!;
  const extra = (storm.resource?.spent ?? 0) / 25;
  assert.ok(extra > 0, "a Tempestade começa");
  assert.deepEqual(storm.ammoUsed, { comum: storm.autos - extra });
  // Sem a Tempestade, todo tiro básico gasta (o tiro em dobro também).
  const calm: HeroSkillsV2 = {
    ...scout.hs,
    tree: {
      ...scout.hs.tree,
      batedor: { ...trackBuild(scout.hs, "batedor"), final: false },
    },
  };
  const plainShots = run(heroFighter(heroWith(scout.p.family!), calm, QUIVER))
    .heroes[0]!;
  assert.deepEqual(plainShots.ammoUsed, { comum: plainShots.autos });
});

test("na luta: com o Terreno Preparado, a Armadilha Explosiva abre a sala sozinha", () => {
  const hits = R.monsterHits(L);
  const pack = [0, 1, 2, 3].map(() =>
    foe({ archetype: "lacaio", autoRaw: hits.lacaio }),
  );
  // No primeiro meio segundo da sala só cabe uma skill na vez. Com o nó, a Explosiva sai fora
  // da vez e a vez fica para a skill seguinte.
  const opening = (tree: Record<string, Partial<TrackBuild>>) =>
    fight(
      [heroFighter(heroWith("arco"), build(MIXED, { rank: 10, tree }))],
      pack,
      { maxSeconds: 0.5, mode: "esperado" },
    ).heroes[0]!.casts;
  assert.deepEqual(opening({}), { "armadilha-explosiva": 1 });
  assert.deepEqual(
    opening({ armadilheiro: { n: [true, false, false, false] } }),
    { "armadilha-explosiva": 1, "armadilha-de-gelo": 1 },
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
    // Sem nenhuma das duas skills novas nos slots: o Batedor.
    assert.equal(planFor(kit, wield).id, "batedor");
    assert.equal(
      planFor(kit, wield, [
        "rajada-dupla",
        "marca-do-cacador",
        "foco-mortal",
        "tiro-perfurante",
      ]).id,
      "batedor",
    );
    assert.equal(
      planFor(kit, wield, ["rajada-dupla", "tiro-carregado"]).id,
      "atirador-de-elite",
    );
    assert.equal(
      planFor(kit, wield, ["chuva-de-flechas", "armadilha-explosiva"]).id,
      "armadilheiro-solo",
    );
    // Com as duas, é armadilheiro: a build dele também leva o Tiro Carregado.
    assert.equal(
      planFor(kit, wield, ["tiro-carregado", "armadilha-explosiva"]).id,
      "armadilheiro-solo",
    );
  }
});

test("as três builds: os 149 pontos, a trilha principal inteira e o que cada uma busca nas outras", () => {
  const none = [false, false, false, false];
  const of = (id: string) => {
    const p = kit.plans.find((x) => x.id === id);
    assert.ok(p, id);
    const hs = planBuild(CLS, 150, p);
    assert.equal(pointsSpentV2(hs), 149, id);
    for (const slot of hs.slots) assert.equal(hs.ranks[slot], 10, slot);
    return hs;
  };
  // Batedor: a trilha inteira; do Armadilheiro, vida e recarga; do Atirador, o que vale no tiro
  // básico (a Mão Firme fica de fora: não há tiro que gaste Foco).
  const scout = of("batedor");
  assert.deepEqual(scout.slots, [
    "marca-do-cacador",
    "foco-mortal",
    "chuva-de-flechas",
    "rajada-dupla",
  ]);
  assert.deepEqual(trackBuild(scout, "batedor"), FULL);
  assert.deepEqual(trackBuild(scout, "armadilheiro"), {
    f: [0, 5, 0, 5],
    n: none,
    s: false,
    final: false,
  });
  assert.deepEqual(trackBuild(scout, "atirador-de-elite"), {
    f: [4, 0, 5, 5],
    n: [false, true, false, false],
    s: false,
    final: false,
  });
  // A Chuva Constante não tira nada dos slots dela.
  assert.equal(patch(scout).skills.length, 4);
  assert.equal(patch(scout).reach, 0.4);
  // Armadilheiro solo: a trilha inteira; do Batedor, o sangramento e o tiro básico.
  const trapper = of("armadilheiro-solo");
  assert.deepEqual(trapper.slots, [
    "armadilha-de-gelo",
    "armadilha-explosiva",
    "chuva-de-flechas",
    "tiro-carregado",
  ]);
  assert.deepEqual(trackBuild(trapper, "armadilheiro"), FULL);
  assert.deepEqual(trackBuild(trapper, "batedor"), {
    f: [5, 5, 5, 0],
    n: [true, false, true, false],
    s: false,
    final: false,
  });
  assert.deepEqual(trackBuild(trapper, "atirador-de-elite"), {
    f: [0, 0, 4, 0],
    n: none,
    s: false,
    final: false,
  });
  assert.equal(patch(trapper).skills.length, 4);
  // Atirador de Elite: a trilha inteira; do Batedor, a velocidade, o tiro básico e o sangramento
  // no alvo Marcado.
  const elite = of("atirador-de-elite");
  assert.deepEqual(elite.slots, [
    "marca-do-cacador",
    "foco-mortal",
    "rajada-dupla",
    "tiro-carregado",
  ]);
  assert.deepEqual(trackBuild(elite, "atirador-de-elite"), FULL);
  assert.deepEqual(trackBuild(elite, "batedor"), {
    f: [5, 5, 5, 0],
    n: [false, true, false, false],
    s: false,
    final: false,
  });
  assert.deepEqual(trackBuild(elite, "armadilheiro"), {
    f: [0, 5, 0, 4],
    n: none,
    s: false,
    final: false,
  });
  // O Peso do Tiro pede a besta, a arma da build.
  near(patch(elite, BESTA).resource!.gain[0]!.value, 6, "o Foco de besta");
});

test("as três builds no herói de referência do nível 150: a especialização entra, a final ainda não", () => {
  const job = R.referenceHero(CLS, L).job;
  for (const p of kit.plans) {
    const hs = planBuild(CLS, job, p);
    const track = trackBuild(hs, p.tracks[0]!.track);
    assert.deepEqual(track.n, [true, true, true, true], p.id);
    assert.equal(track.s, true, p.id);
    assert.equal(track.final, false, p.id);
    assert.equal(fitSkillsToJobV2(CLS, job, hs).changed, false, p.id);
  }
});

test("migração: o caçador antigo fica com os slots dele e recebe o Batedor inteiro, em qualquer empunhadura", () => {
  // O caçador da build antiga sem o Tiro Perfurante: os dois tiros, a marca e o Foco Mortal.
  const slots = [
    "marca-do-cacador",
    "foco-mortal",
    "rajada-dupla",
    "chuva-de-flechas",
  ];
  const old = v1(4, slots, {
    // A Flecha Certeira (B) evoluída: vence a Rajada Tripla (A), a do plano.
    "rajada-dupla": { "flecha-certeira": 5, "rajada-tripla": 2 },
  });
  for (const wield of WIELDS) {
    const hs = migrateSkillsV1(CLS, 150, old, wield);
    assert.ok(hs);
    assert.deepEqual(hs.slots, slots);
    assert.equal(hs.tier, 4);
    assert.equal(hs.resets, 0);
    assert.equal(pointsSpentV2(hs), 149);
    for (const id of slots) assert.equal(hs.ranks[id], 10, id);
    assert.deepEqual(hs.forks["rajada-dupla"], ["b", "b"]);
    assert.deepEqual(trackBuild(hs, "batedor"), FULL);
    // A Chuva Constante não deixa slot parado.
    assert.equal(patch(hs).skills.length, 4);
    assert.equal(fitSkillsToJobV2(CLS, 150, hs).changed, false);
  }
});

test("migração: com o Tiro Perfurante num slot, o Batedor vem sem a Chuva Constante e o tiro continua saindo", () => {
  const slots = [
    "rajada-dupla",
    "marca-do-cacador",
    "foco-mortal",
    "tiro-perfurante",
  ];
  const hs = migrateSkillsV1(CLS, 150, v1(4, slots), {
    hands: 2,
    shield: false,
  })!;
  assert.deepEqual(hs.slots, slots);
  const track = trackBuild(hs, "batedor");
  assert.equal(track.s, false, "sem a Chuva Constante");
  assert.equal(track.final, true);
  assert.deepEqual(track.f, [5, 5, 5, 5]);
  assert.deepEqual(track.n, [true, true, true, true]);
  assert.deepEqual(
    patch(hs).skills.map((s) => s.id),
    slots,
  );
  // Os pontos da Chuva Constante seguem para o resto do plano, com a Mão Firme (o Tiro Perfurante
  // gasta Foco). Sobram 4 livres: não há mais nó que sirva a esses slots.
  assert.deepEqual(trackBuild(hs, "atirador-de-elite").f, [5, 5, 5, 5]);
  assert.deepEqual(trackBuild(hs, "armadilheiro").f, [0, 5, 0, 5]);
  assert.equal(pointsSpentV2(hs), 145);
  assert.equal(fitSkillsToJobV2(CLS, 150, hs).changed, false);
});

test("migração: o caçador de tier baixo fica no tier dele, com a build legal", () => {
  const slots = ["rajada-dupla", "chuva-de-flechas", "marca-do-cacador"];
  const hs = migrateSkillsV1(CLS, 20, v1(2, slots), {
    hands: 2,
    shield: false,
  })!;
  assert.equal(hs.tier, 2);
  // O quarto slot, que a build antiga não enchia no tier 2, recebe o Tiro Carregado.
  assert.deepEqual(hs.slots, [...slots, "tiro-carregado"]);
  assert.equal(trackBuild(hs, "batedor").n[0], true);
  assert.equal(fitSkillsToJobV2(CLS, 20, hs).changed, false);
});
