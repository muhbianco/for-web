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
 * A ficha do Druida (08b) na build nova: a Seiva, as oito skills, o que sobe na taxa de apoio, as
 * três trilhas e a migração do herói antigo. As regras de luta de cada nó têm teste próprio em
 * `combat/talents.test.ts`; a prova de que nada é inerte na luta está em `inert.test.ts`.
 */

const CLS = "druida";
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

/** O druida de referência com a arma dada, sem nada na outra mão. */
function heroWith(family: FamilyId): BalanceHero {
  const hero = structuredClone(R.referenceBalanceHero(CLS, L));
  assert.ok(hero.equipment.arma, "o druida de referência tem arma");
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
    [["cancao-da-floresta", 2, "impeto"]],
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

// ------------------------------------------------------------------ a Seiva e as skills

test("Seiva: 0 a 10, é a conta dos efeitos vivos, não se guarda e dá 1% de poder por ponto", () => {
  assert.deepEqual(patch(build(FIRST)).resource, {
    id: "seiva",
    max: 10,
    start: 0,
    carryPct: 0,
    gain: [],
    counts: "efeitos",
    perPoint: { stat: "poder", value: 0.01 },
  });
  // Nenhuma skill gasta a Seiva: ela não se guarda.
  for (const s of kit.skills)
    assert.equal(compiled(s.id).resourceEmpower, undefined, s.id);
});

test("Rejuvenescer: os 2 acúmulos do traço, Seiva Viva, Broto, Seiva Purificadora e Semear", () => {
  const base = compiled("rejuvenescer");
  const hot = effect(base, "hot");
  assert.equal(hot.coefMatkPerSec, 0.045);
  assert.equal(hot.durationMs, 10_000);
  assert.equal(hot.stacks, 2, "o Ciclo da Vida");
  assert.equal(base.cooldownMs, 2500);
  assert.deepEqual(base.condition, [{ kind: "precisaCura" }]);
  near(
    effect(compiled("rejuvenescer", 10), "hot").coefMatkPerSec!,
    0.045 * main(10),
    "a cura contínua sobe 6% por rank",
  );
  const viva = effect(compiled("rejuvenescer", 4, ["a"]), "hot");
  assert.equal(viva.durationMs, 12_500);
  assert.equal(viva.stacks, 3);
  // Broto: 5 s de cura na hora, e a contínua nos outros 5 s.
  const broto = compiled("rejuvenescer", 4, ["b"]);
  assert.equal(effect(broto, "hot").durationMs, 5000);
  near(effect(broto, "cura").coefMatk!, 0.225 * main(4), "o Broto na hora");
  near(
    effect(broto, "hot").coefMatkPerSec!,
    0.045 * main(4),
    "o Broto: a taxa não muda",
  );
  const clean = effect(compiled("rejuvenescer", 8, [null, "a"]), "purificar");
  assert.equal(clean.target, "aliado");
  assert.equal(clean.count, 1);
  assert.equal(
    effect(compiled("rejuvenescer", 8, [null, "b"]), "hot").reseed,
    0.5,
  );
});

test("Espinhos: o golpe, o DoT, o alvo mais fraco, a cura pelo dano e as quatro opções", () => {
  const base = compiled("espinhos");
  assert.deepEqual(effect(base, "dano").parts, [
    { element: "magico", coef: 1 },
  ]);
  const dot = effect(base, "dot");
  assert.equal(dot.coefPerSec, 0.25);
  assert.equal(dot.durationMs, 8000);
  const weak = effect(base, "debuff");
  assert.equal(weak.stat, "danoCausado");
  assert.equal(weak.value, 0.1);
  assert.equal(weak.durationMs, 10_000);
  assert.deepEqual(base.hooks, [
    { on: "danoCura", pct: 0.4, target: "menorHp" },
  ]);
  // O rank sobe o golpe e o DoT, não o enfraquecimento.
  const top = compiled("espinhos", 10);
  near(effect(top, "dot").coefPerSec, 0.25 * main(10), "o DoT no rank 10");
  assert.equal(effect(top, "debuff").value, 0.1);
  const venom = effect(compiled("espinhos", 4, ["a"]), "dot");
  near(venom.coefPerSec, 0.25 * main(4) * 1.2, "Espinhos Venenosos");
  assert.equal(venom.poison, true);
  const weaker = effect(compiled("espinhos", 4, ["b"]), "debuff");
  near(weaker.value, 0.15, "Enfraquecer");
  near(weaker.bossValue!, 0.15, "Enfraquecer no chefe");
  assert.equal(effect(compiled("espinhos", 8, [null, "a"]), "dot").spread, 1);
  assert.equal(effect(compiled("espinhos", 8, [null, "b"]), "dot").leech, 0.2);
});

test("Casca de Espinhos: o retorno, Casca Viva, Espinhos Longos, Bosque Andante e Raiz de Ferro", () => {
  const base = compiled("casca-de-espinhos");
  const thorns = effect(base, "espinhos");
  assert.equal(thorns.target, "aliado");
  assert.equal(thorns.coefMatk, 0.2);
  assert.equal(thorns.durationMs, 12_000);
  assert.equal(base.cooldownMs, 14_000);
  near(
    effect(compiled("casca-de-espinhos", 10), "espinhos").coefMatk,
    0.2 * main(10),
    "o retorno sobe 6% por rank",
  );
  near(
    effect(compiled("casca-de-espinhos", 4, ["a"]), "espinhos").healCoef!,
    0.05 * main(4),
    "Casca Viva",
  );
  assert.equal(
    effect(compiled("casca-de-espinhos", 4, ["b"]), "espinhos").all,
    true,
  );
  // Bosque Andante: no grupo, com metade do retorno e da cura da Casca Viva.
  const grove = effect(
    compiled("casca-de-espinhos", 8, ["a", "a"]),
    "espinhos",
  );
  assert.equal(grove.target, "grupo");
  near(grove.coefMatk, 0.2 * main(8) * 0.5, "Bosque Andante");
  near(
    grove.healCoef!,
    0.05 * main(8) * 0.5,
    "Bosque Andante com a Casca Viva",
  );
  const iron = effect(
    compiled("casca-de-espinhos", 8, [null, "b"]),
    "espinhos",
  );
  assert.equal(iron.guard, 0.1);
  assert.equal(iron.threat, 0.2);
  assert.equal(iron.target, "aliado");
});

test("Fúria das Raízes: o golpe em área, a lentidão, o impacto, Enredar, Sugadoras, Terra Viva e Cipó", () => {
  const base = compiled("raizes");
  const hit = effect(base, "dano");
  assert.equal(hit.targets, "area");
  assert.deepEqual(hit.parts, [{ element: "magico", coef: 0.8 }]);
  const slow = effect(base, "debuff");
  assert.equal(slow.stat, "velocidade");
  assert.equal(slow.value, 0.25);
  assert.equal(slow.bossValue, 0.12);
  assert.equal(slow.durationMs, 8000);
  assert.equal(base.impact, 15);
  assert.deepEqual(base.hooks, [
    { on: "danoCura", pct: 0.4, target: "menorHp" },
  ]);
  const snare = compiled("raizes", 4, ["a"]);
  const stun = effect(snare, "atordoar");
  assert.equal(stun.chance, 0.25);
  assert.equal(stun.durationMs, 2000);
  assert.equal(snare.impact, 30);
  // Raízes Sugadoras: o golpe vira DoT em área, e é o DoT que cura.
  const drain = compiled("raizes", 4, ["b"]);
  assert.equal(has(drain, "dano"), false);
  const dot = effect(drain, "dot");
  near(dot.coefPerSec, 0.15 * main(4), "Raízes Sugadoras");
  assert.equal(dot.durationMs, 6000);
  assert.equal(dot.targets, "area");
  assert.equal(dot.leech, 0.4);
  assert.equal(effect(drain, "debuff").durationMs, 8000);
  assert.equal(
    effect(compiled("raizes", 8, [null, "a"]), "debuff").durationMs,
    13_000,
  );
  assert.deepEqual(effect(compiled("raizes", 8, [null, "b"]), "provocar"), {
    type: "provocar",
    durationMs: 4000,
    scope: "sala",
    to: "tanque",
    minions: true,
  });
});

test("apoio: a Canção de Guerra sobe 3% por rank, não 6%, e as opções dela seguem o Ímpeto", () => {
  const base = effect(compiled("cancao-da-floresta"), "buff");
  assert.equal(base.stat, "dano");
  assert.equal(base.value, 0.08);
  assert.equal(base.durationMs, 20_000);
  assert.equal(base.group, "impeto");
  near(
    effect(compiled("cancao-da-floresta", 10), "buff").value,
    0.08 * support(10),
    "a Canção no rank 10",
  );
  const choir = effect(compiled("cancao-da-floresta", 4, ["a"]), "buff");
  assert.equal(choir.aura, true);
  near(choir.value, 0.06 * support(4), "Coro");
  assert.equal(choir.group, "impeto");
  const drum = effect(compiled("cancao-da-floresta", 4, ["b"]), "buff");
  near(drum.value, 0.12 * support(4), "Rufar");
  assert.equal(drum.durationMs, 8000);
  // Harmonia: a mana é dos aliados, à custa do druida (D45), pelo tempo da canção.
  const harmony = effect(
    compiled("cancao-da-floresta", 8, [null, "a"]),
    "buff",
    1,
  );
  assert.equal(harmony.stat, "regenManaPct");
  assert.equal(harmony.excludeCaster, true);
  assert.equal(harmony.durationMs, 20_000);
  near(harmony.value, 0.0125 * support(8), "Harmonia");
  // Canto da Fera com o Coro: sem prazo, como o Ímpeto.
  const beast = effect(
    compiled("cancao-da-floresta", 8, ["a", "b"]),
    "buff",
    1,
  );
  assert.equal(beast.stat, "velocidadeAtaque");
  assert.equal(beast.aura, true);
  near(beast.value, 0.08 * support(8), "Canto da Fera");
});

test("Pele de Carvalho: a redução na taxa de apoio, Casca Antiga, Carvalho Solitário, Raízes Profundas e Renovo", () => {
  const base = compiled("pele-de-carvalho");
  const skin = effect(base, "buff");
  assert.equal(skin.stat, "reducao");
  assert.equal(skin.target, "grupo");
  assert.equal(skin.value, 0.12);
  assert.equal(skin.durationMs, 8000);
  assert.equal(base.cooldownMs, 30_000);
  assert.deepEqual(base.condition, [
    { kind: "soEmChefe" },
    { kind: "chefePreparando" },
  ]);
  near(
    effect(compiled("pele-de-carvalho", 10), "buff").value,
    0.12 * support(10),
    "a Pele no rank 10",
  );
  const old = effect(compiled("pele-de-carvalho", 4, ["a"]), "buff", 1);
  assert.equal(old.stat, "regenVidaPct");
  assert.equal(old.durationMs, 8000);
  near(old.value, 0.015 * support(4), "Casca Antiga");
  const lone = effect(compiled("pele-de-carvalho", 4, ["b"]), "buff");
  assert.equal(lone.target, "aliado");
  near(lone.value, 0.3 * support(4), "Carvalho Solitário");
  // Raízes Profundas: a Pele espera o aviso, e a Investida entra menor em todo o grupo, mesmo
  // com a Pele num herói só.
  const deep = compiled("pele-de-carvalho", 8, ["b", "a"]);
  assert.deepEqual(deep.condition, [{ kind: "chefePreparando", charge: true }]);
  const guard = effect(deep, "buff", 1);
  assert.equal(guard.stat, "reducaoInvestida");
  assert.equal(guard.target, "grupo");
  assert.equal(guard.durationMs, 8000);
  near(guard.value, 0.6 * support(8), "Raízes Profundas");
  // Renovo: a cura contínua do Rejuvenescer no mesmo rank, quando a Pele acaba.
  const renew = effect(compiled("pele-de-carvalho", 8, [null, "b"]), "hot");
  assert.equal(renew.target, "grupo");
  assert.equal(renew.delayMs, 8000);
  assert.equal(renew.durationMs, 10_000);
  near(
    renew.coefMatkPerSec!,
    effect(compiled("rejuvenescer", 8), "hot").coefMatkPerSec!,
    "Renovo = Rejuvenescer",
  );
});

test("Colheita: colhe com 1 efeito fresco, Colheita Farta, Podar, Replantar e Ceifa", () => {
  const base = compiled("colheita");
  assert.deepEqual(base.effects, [{ type: "colheita", mult: 0.8 }]);
  assert.deepEqual(base.condition, [{ kind: "colher", min: 1 }]);
  assert.equal(base.cooldownMs, 20_000);
  assert.equal(base.impact, undefined);
  // A Colheita adianta o que já foi plantado: sobe na taxa de apoio, e no rank 10 entrega tudo.
  near(
    effect(compiled("colheita", 10), "colheita").mult,
    0.8 * support(10),
    "o colhido sobe 3% por rank",
  );
  assert.ok(effect(compiled("colheita", 10), "colheita").mult >= 1);
  near(
    effect(compiled("colheita", 4, ["a"]), "colheita").mult,
    0.8 * support(4) * 1.3,
    "Colheita Farta",
  );
  const prune = compiled("colheita", 4, ["b"]);
  assert.equal(effect(prune, "colheita").onlyDots, true);
  assert.equal(prune.cooldownMs, 12_000);
  assert.deepEqual(
    effect(compiled("colheita", 8, [null, "a"]), "colheita").replant,
    { chance: 0.5, pct: 0.5 },
  );
  assert.equal(compiled("colheita", 8, [null, "b"]).impact, 40);
});

test("Florescer: a cura do grupo, Primavera, Flor Única, Pólen e Sementes", () => {
  const base = compiled("florescer");
  assert.deepEqual(base.effects, [
    { type: "cura", target: "grupo", coefMatk: 0.225 },
  ]);
  assert.deepEqual(base.condition, [{ kind: "precisaCura" }]);
  const spring = compiled("florescer", 4, ["a"]);
  near(effect(spring, "cura").coefMatk!, 0.225 * main(4) * 1.2, "Primavera");
  const rain = effect(spring, "hot");
  assert.equal(rain.target, "grupo");
  assert.equal(rain.durationMs, 5000);
  near(rain.coefMatkPerSec!, 0.045 * main(4), "a Primavera contínua");
  const one = effect(compiled("florescer", 4, ["b"]), "cura");
  assert.equal(one.target, "aliado");
  near(one.coefMatk!, 0.675 * main(4), "Flor Única");
  // O Pólen é apoio numa skill de cura: não sobe com o rank.
  const pollen = effect(compiled("florescer", 8, [null, "a"]), "buff");
  assert.equal(pollen.stat, "dano");
  assert.equal(pollen.value, 0.06);
  assert.equal(pollen.durationMs, 6000);
  const seeds = effect(compiled("florescer", 8, [null, "b"]), "sementes");
  assert.equal(seeds.count, 3);
  assert.equal(seeds.above, 0.2);
  assert.equal(seeds.durationMs, 30_000);
  near(seeds.coefMatk, 0.1 * main(8), "Sementes");
});

// ------------------------------------------------------------------ as trilhas

test("Bosque Eterno: cura contínua, duração, mana, custo, os notáveis e o preço da Árvore da Vida", () => {
  const p = patch(build(FIRST, { tree: { "bosque-eterno": FULL } }));
  near(p.hotBonus, 0.15 + 0.3, "cura contínua");
  near(p.mult.mp, 1.1, "mana");
  assert.deepEqual(p.talents, {
    hotBank: { seconds: 3 },
    hotCopy: { skill: "rejuvenescer", pct: 0.4 },
    hotMana: 0.02,
    hotBless: 0.1,
    hotStacks: 1,
    noDirect: true,
    hotPulse: { min: 6, every: 3, coef: 0.06 },
    hotTime: 0.15,
  });
  // O Frugal corta o custo de todas as skills.
  for (const slots of [FIRST, LAST]) {
    const plain = patch(build(slots));
    const frugal = patch(
      build(slots, { tree: { "bosque-eterno": FUNDAMENTALS } }),
    );
    for (const id of slots)
      near(skillOf(frugal, id).manaPct / skillOf(plain, id).manaPct, 0.95, id);
  }
  // Só os fundamentais: a cura sobe e o druida continua batendo.
  const plain = patch(
    build(FIRST, { tree: { "bosque-eterno": FUNDAMENTALS } }),
  );
  near(plain.hotBonus, 0.15, "Seiva Farta");
  assert.deepEqual(plain.talents, { hotTime: 0.15 });
});

test("Espinheiro: DoT, MATQ, cura pelo dano, recarga, os notáveis e o Predador", () => {
  const p = patch(build(FIRST, { tree: { espinheiro: FULL } }));
  near(p.dotBonus, 0.1, "dano contínuo");
  near(p.leechBonus, 0.15, "cura pelo dano");
  near(p.mult.matk, 1.1, "MATQ");
  assert.deepEqual(p.talents, {
    dotPoison: { stacks: 2, bonus: 0 },
    leechSelf: { below: 0.5, bonus: 0.25 },
    thornsBlow: 0.1,
    openWound: 0.1,
    predator: { pct: 0.6, healCut: 0.4 },
    dotJump: true,
  });
  // O Broto Ligeiro corta a recarga de todas as skills.
  for (const slots of [FIRST, LAST]) {
    const plain = patch(build(slots));
    const quick = patch(build(slots, { tree: { espinheiro: FUNDAMENTALS } }));
    for (const id of slots)
      near(
        (skillOf(quick, id).ownCooldownCut ?? 0) -
          (skillOf(plain, id).ownCooldownCut ?? 0),
        0.075,
        id,
      );
  }
  // Só os fundamentais: sem o preço do Predador.
  assert.equal(
    patch(build(FIRST, { tree: { espinheiro: FUNDAMENTALS } })).talents,
    undefined,
  );
});

test("Guardião do Bosque: duração, Pele e Casca, impacto, vida e os notáveis", () => {
  const tree = { "guardiao-do-bosque": FUNDAMENTALS };
  const first = patch(build(FIRST, { tree }));
  near(first.mult.hp, 1.15, "vida");
  assert.deepEqual(first.talents, { impact: 0.15 });
  // As Raízes Teimosas esticam a lentidão; a Madeira Dura e elas, a Casca.
  assert.equal(effect(skillOf(first, "raizes"), "debuff").durationMs, 9200);
  const thorns = effect(skillOf(first, "casca-de-espinhos"), "espinhos");
  near(thorns.coefMatk, 0.2 * 1.15, "a Casca com a Madeira Dura");
  near(thorns.durationMs, 12_000 * 1.15, "a Casca com as Raízes Teimosas");
  // A Pele dura mais e reduz mais, e o Renovo espera a Pele mais longa, sem durar mais.
  const last = patch(
    build(LAST, { rank: 8, forks: { "pele-de-carvalho": ["a", "b"] }, tree }),
  );
  const skin = skillOf(last, "pele-de-carvalho");
  near(effect(skin, "buff").value, 0.12 * support(8) * 1.15, "a Pele");
  near(effect(skin, "buff").durationMs, 9200, "a duração da Pele");
  near(effect(skin, "buff", 1).durationMs, 9200, "a Casca Antiga segue a Pele");
  near(effect(skin, "hot").delayMs!, 9200, "o Renovo espera a Pele");
  assert.equal(effect(skin, "hot").durationMs, 10_000);

  const notables = patch(
    build(FIRST, {
      tree: { "guardiao-do-bosque": { n: [true, true, true, true] } },
    }),
  );
  assert.deepEqual(notables.talents, { summonRoot: 2, slowCrit: 0.1 });
  // Chão Movediço: segue a lentidão das Raízes, também no chefe.
  const mire = effect(skillOf(notables, "raizes"), "debuff", 1);
  assert.equal(mire.stat, "danoCausado");
  assert.equal(mire.value, 0.06);
  assert.equal(mire.bossValue, 0.06);
  assert.equal(mire.durationMs, 8000);
  assert.equal(mire.targets, "area");
  // Seiva Protetora: a Pele com duas cargas.
  const charges = patch(
    build(LAST, {
      tree: { "guardiao-do-bosque": { n: [false, false, true, false] } },
    }),
  );
  assert.equal(skillOf(charges, "pele-de-carvalho").charges, 2);
  assert.deepEqual(
    patch(build(FIRST, { tree: { "guardiao-do-bosque": { final: true } } }))
      .talents,
    { breakWindow: { seconds: 2, healPct: 0.02 } },
  );
});

test("Ancião: a Pele e a Casca sem prazo, pela metade, desde o começo; a Colheita e o Florescer não saem", () => {
  const tree = { "guardiao-do-bosque": { s: true } };
  const first = patch(build(FIRST, { tree }));
  const thorns = effect(skillOf(first, "casca-de-espinhos"), "espinhos");
  assert.equal(thorns.aura, true);
  near(thorns.coefMatk, 0.1, "a Casca pela metade");
  // Tudo o que a Pele carrega cai pela metade e fica sem prazo, e ela não espera mais o chefe.
  const forks = { "pele-de-carvalho": ["a", "a"] as ForkPick[] };
  const last = patch(build(LAST, { rank: 8, forks, tree }));
  assert.deepEqual(
    last.skills.map((s) => s.id),
    ["cancao-da-floresta", "pele-de-carvalho"],
  );
  const skin = skillOf(last, "pele-de-carvalho");
  assert.deepEqual(skin.condition, [{ kind: "sempre" }]);
  const [cut, regen, charge] = [0, 1, 2].map((i) => effect(skin, "buff", i));
  for (const e of [cut, regen, charge]) assert.equal(e!.aura, true, e!.stat);
  near(cut!.value, 0.12 * support(8) * 0.5, "a Pele pela metade");
  near(regen!.value, 0.015 * support(8) * 0.5, "a Casca Antiga pela metade");
  assert.equal(charge!.stat, "reducaoInvestida");
  near(
    charge!.value,
    0.6 * support(8) * 0.5,
    "as Raízes Profundas pela metade",
  );
  // Sem o Ancião, as quatro saem.
  assert.equal(patch(build(LAST)).skills.length, 4);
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

test("o lutador da build nova leva a Seiva, o MATQ, a mana e o que as trilhas dão à cura e ao DoT", () => {
  const hs = build(["rejuvenescer", "espinhos", "raizes"], {
    rank: 10,
    tree: { "bosque-eterno": FUNDAMENTALS, espinheiro: FUNDAMENTALS },
  });
  const plain = heroFighter(heroWith("cajado"), build([]));
  const f = heroFighter(heroWith("cajado"), hs);
  assert.deepEqual(
    f.skills.map((s) => s.id),
    hs.slots,
  );
  assert.equal(f.resource?.id, "seiva");
  assert.equal(f.stats.mp, Math.round(plain.stats.mp * 1.1));
  near(f.stats.matk, plain.stats.matk * 1.1, "MATQ");
  // A cura contínua soma com a do traço.
  near(plain.hotBonus!, 0.1, "o Ciclo da Vida");
  near(f.hotBonus!, 0.1 + 0.15, "cura contínua");
  near(f.dotBonus!, 0.1, "dano contínuo");
  near(f.leechBonus!, 0.15, "cura pelo dano");
  assert.equal(plain.dotBonus, undefined);
  assert.equal(plain.leechBonus, undefined);
  assert.deepEqual(f.talents, { hotTime: 0.15 });
  assert.equal(f.damageMult, undefined);
});

test("a build antiga segue igual: o druida de referência não ganha campo novo", () => {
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
    "leechBonus",
  ] as const)
    assert.equal(f[k], undefined, k);
  near(f.hotBonus!, 0.1, "o traço segue");
});

test("na luta: a Seiva é a conta dos efeitos vivos e o quadro mostra", () => {
  const hs = build(["rejuvenescer", "espinhos", "raizes"], {
    rank: 10,
    forks: { raizes: ["b", null] },
  });
  const r = run(heroFighter(heroWith("cajado"), hs));
  const seen = r.frames!.map((fr) => fr.r?.[0] ?? 0);
  // O DoT dos Espinhos e o das Raízes Sugadoras no chefe (a cura contínua só sai com o druida
  // ferido, e aqui a cura pelo dano o mantém inteiro).
  assert.ok(Math.max(...seen) >= 2, `Seiva no pico: ${Math.max(...seen)}`);
  assert.ok(Math.max(...seen) <= 10);
  // Não se guarda: nada passa para a sala seguinte.
  assert.equal(r.heroes[0]!.carry.resource ?? 0, 0);
});

test("na luta: com o Ancião, a Colheita e o Florescer dos slots não saem", () => {
  const slots = ["espinhos", "raizes", "colheita", "florescer"];
  // Um chefe que fere o bastante para o Florescer ter o que curar.
  const casts = (tree: Record<string, Partial<TrackBuild>>) =>
    run(heroFighter(heroWith("cajado"), build(slots, { rank: 10, tree })), [
      foe({ autoRaw: 300 }),
    ]).heroes[0]!.casts;
  const free = casts({});
  assert.ok((free.colheita ?? 0) > 0, "sem o nó, a Colheita sai");
  assert.ok((free.florescer ?? 0) > 0, "sem o nó, o Florescer sai");
  const elder = casts({ "guardiao-do-bosque": { s: true } });
  assert.equal(elder.colheita ?? 0, 0);
  assert.equal(elder.florescer ?? 0, 0);
  assert.ok((elder.espinhos ?? 0) > 0);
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
    // Sem a Colheita nem a Casca nos slots (as skills novas): a de grupo.
    assert.equal(planFor(kit, wield).id, "bosque");
    assert.equal(
      planFor(kit, wield, ["rejuvenescer", "espinhos", "raizes"]).id,
      "bosque",
    );
    assert.equal(
      planFor(kit, wield, ["espinhos", "colheita"]).id,
      "espinheiro-solo",
    );
    assert.equal(
      planFor(kit, wield, ["raizes", "casca-de-espinhos"]).id,
      "guardiao-de-regiao",
    );
    // Com as duas, vale a primeira da ficha.
    assert.equal(
      planFor(kit, wield, ["casca-de-espinhos", "colheita"]).id,
      "espinheiro-solo",
    );
  }
});

test("as três builds: os 149 pontos, o final da trilha principal e a especialização de cada uma", () => {
  const of = (id: string) => {
    const p = kit.plans.find((x) => x.id === id);
    assert.ok(p, id);
    const hs = planBuild(CLS, 150, p);
    assert.equal(pointsSpentV2(hs), 149, id);
    return hs;
  };
  // Bosque: os quatro notáveis abrem o final, sem a Árvore da Vida (o preço dela é o dano direto);
  // do Espinheiro, o que serve aos Espinhos do slot.
  const bosque = of("bosque");
  assert.deepEqual(bosque.slots, [
    "rejuvenescer",
    "espinhos",
    "cancao-da-floresta",
    "florescer",
  ]);
  assert.deepEqual(trackBuild(bosque, "bosque-eterno"), {
    f: [5, 5, 5, 5],
    n: [true, true, true, true],
    s: false,
    final: true,
  });
  assert.deepEqual(trackBuild(bosque, "espinheiro"), {
    f: [5, 5, 5, 5],
    n: [true, true, false, true],
    s: false,
    final: false,
  });
  assert.deepEqual(trackBuild(bosque, "guardiao-do-bosque").f, [0, 0, 0, 4]);
  assert.equal(patch(bosque).talents?.noDirect, undefined);
  assert.equal(patch(bosque).talents?.predator, undefined);
  // Espinheiro solo: a trilha inteira com o Predador; do Bosque Eterno, só a mana.
  const solo = of("espinheiro-solo");
  assert.deepEqual(trackBuild(solo, "espinheiro"), {
    f: [5, 5, 5, 5],
    n: [true, true, true, true],
    s: true,
    final: true,
  });
  assert.deepEqual(trackBuild(solo, "bosque-eterno"), {
    f: [0, 0, 5, 5],
    n: [false, false, false, false],
    s: false,
    final: false,
  });
  assert.deepEqual(trackBuild(solo, "guardiao-do-bosque"), {
    f: [4, 5, 0, 5],
    n: [true, false, false, false],
    s: false,
    final: false,
  });
  assert.equal(patch(solo).talents?.noDirect, undefined);
  // Guardião de Região: com o Ancião a Pele não tem recarga, e a Seiva Protetora fica de fora.
  const guard = of("guardiao-de-regiao");
  assert.deepEqual(trackBuild(guard, "guardiao-do-bosque"), {
    f: [5, 5, 5, 5],
    n: [true, true, false, true],
    s: true,
    final: true,
  });
  assert.deepEqual(trackBuild(guard, "espinheiro"), {
    f: [0, 5, 5, 5],
    n: [false, true, true, false],
    s: false,
    final: false,
  });
  assert.deepEqual(trackBuild(guard, "bosque-eterno").f, [0, 0, 5, 4]);
  // O preço do Ancião não cai em nenhuma skill da build.
  assert.equal(patch(guard).skills.length, 4);
});

test("migração: o druida de grupo fica com os slots dele e recebe o Bosque, com o final e sem a Árvore da Vida", () => {
  // O druida de grupo da build antiga: a cura contínua, os Espinhos, as Raízes e a Canção.
  const slots = ["rejuvenescer", "espinhos", "raizes", "cancao-da-floresta"];
  const old = v1(4, slots, {
    // A Seiva Purificadora (A) evoluída: vence o Semear (B), o do plano.
    rejuvenescer: { "seiva-purificadora": 5, "seiva-viva": 2 },
  });
  for (const wield of WIELDS) {
    const hs = migrateSkillsV1(CLS, 150, old, wield);
    assert.ok(hs);
    assert.deepEqual(hs.slots, slots);
    assert.equal(hs.tier, 4);
    assert.equal(hs.resets, 0);
    assert.equal(pointsSpentV2(hs), 149);
    for (const id of slots) assert.equal(hs.ranks[id], 10, id);
    assert.deepEqual(hs.forks.rejuvenescer, ["a", "a"]);
    const track = trackBuild(hs, "bosque-eterno");
    assert.equal(track.final, true);
    assert.equal(track.s, false, "sem a Árvore da Vida");
    // Continua batendo: nem o preço da Árvore nem o do Predador.
    assert.equal(patch(hs).talents?.noDirect, undefined);
    assert.equal(patch(hs).talents?.predator, undefined);
    assert.deepEqual(trackBuild(hs, "espinheiro").f, [5, 5, 5, 5]);
    assert.equal(fitSkillsToJobV2(CLS, 150, hs).changed, false);
  }
});

test("migração: o druida que só curava também recebe o Bosque, com os slots dele", () => {
  // A Pele e o Florescer no lugar dos Espinhos e das Raízes: os pontos do Espinheiro que pedem os
  // Espinhos ficam à espera de ele trocar um slot ou refazer a build.
  const slots = [
    "rejuvenescer",
    "cancao-da-floresta",
    "pele-de-carvalho",
    "florescer",
  ];
  const hs = migrateSkillsV1(CLS, 150, v1(4, slots), {
    hands: 2,
    shield: false,
  })!;
  assert.deepEqual(hs.slots, slots);
  assert.equal(pointsSpentV2(hs), 149);
  const track = trackBuild(hs, "bosque-eterno");
  assert.equal(track.final, true);
  assert.equal(track.s, false);
  assert.equal(fitSkillsToJobV2(CLS, 150, hs).changed, false);
});

test("migração: o druida de tier baixo fica no tier dele, com a build legal", () => {
  const slots = ["rejuvenescer", "espinhos", "cancao-da-floresta", "raizes"];
  const hs = migrateSkillsV1(CLS, 20, v1(2, slots), {
    hands: 2,
    shield: false,
  })!;
  assert.equal(hs.tier, 2);
  assert.deepEqual(hs.slots, slots);
  assert.equal(fitSkillsToJobV2(CLS, 20, hs).changed, false);
});
