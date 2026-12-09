import assert from "node:assert/strict";
import test from "node:test";

import { fight } from "../../combat/fight.ts";
import type {
  Condition,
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
import { referenceGear } from "../../sim/referenceBuild.ts";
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
import { ia, iaMais } from "./dsl.ts";
import { KITS_V2 } from "./index.ts";
import { migrateSkillsV1, planBuild, planFor } from "./plan.ts";
import type { ForkPick, SkillContentV2, SkillMod } from "./schema.ts";

/**
 * A ficha do Assassino (08c) na build nova: o Combo, as oito skills, o que sobe na taxa de apoio,
 * as três trilhas e a migração do herói antigo. As regras de luta de cada nó têm teste próprio em
 * `combat/talents.test.ts`; a prova de que nada é inerte na luta está em `inert.test.ts`.
 */

const CLS = "assassino";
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
/** O coeficiente do golpe físico da skill. */
const blow = (s: SkillDef, nth = 0) => effect(s, "dano", nth).parts[0]!.coef;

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
/** O Pelas Costas, que todo assassino da build nova leva. */
const INNATE = { vsUnaware: 0.1 };

/** O assassino de referência com a arma dada; com escudo, ou sem nada na outra mão. */
function heroWith(family: FamilyId, shield = false): BalanceHero {
  const hero = structuredClone(R.referenceBalanceHero(CLS, L));
  const arma = hero.equipment.arma;
  assert.ok(arma, "o assassino de referência tem arma");
  arma.family = family;
  if (shield)
    hero.equipment.secundaria = {
      ilvl: arma.ilvl,
      rarity: arma.rarity,
      refine: arma.refine,
      slot: "secundaria",
      offhand: "escudo",
      affixes: [],
    };
  else delete hero.equipment.secundaria;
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
    [["cortina-de-fumaca", 2, "guarda"]],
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
  // As seis skills antigas seguem com o id e o tier que tinham: quem migra não perde slot.
  assert.deepEqual(
    [
      "lamina-envenenada",
      "esquiva-sombria",
      "sequencia-letal",
      "fumaca",
      "emboscada",
      "danca-das-laminas",
    ].map((id) => content(id).tier),
    [1, 1, 2, 3, 3, 4],
  );
  // A build de quem caça sozinho existe e não é a primeira.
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

// ------------------------------------------------------------------ o Combo e as skills

test("Combo: 0 a 5, vem do crítico do golpe básico e das geradoras, fica entre as salas", () => {
  assert.deepEqual(patch(build(FIRST)).resource, {
    id: "combo",
    max: 5,
    start: 0,
    carryPct: 1,
    gain: [{ on: "critico", value: 1 }],
  });
  // As geradoras: +1 da Lâmina, +2 da Sequência.
  assert.equal(compiled("lamina-envenenada").resourceGain, 1);
  assert.equal(compiled("sequencia-letal").resourceGain, 2);
  // Os finalizadores esperam os 5 pontos: o Estripar gasta por ponto e a Emboscada gasta tudo.
  const wait = [{ kind: "recurso", min: 5 }];
  const gut = compiled("estripar");
  assert.deepEqual(gut.condition, wait);
  assert.equal(gut.resourceCost, 1);
  assert.deepEqual(gut.resourceSpend, { max: 5 });
  const ambush = compiled("emboscada");
  assert.deepEqual(ambush.condition, wait);
  assert.deepEqual(ambush.resourceDump, { above: 0, perPoint: 0.2 });
  // As outras quatro nem ganham nem gastam.
  for (const id of [
    "esquiva-sombria",
    "cortina-de-fumaca",
    "fumaca",
    "danca-das-laminas",
  ]) {
    const s = compiled(id);
    assert.equal(s.resourceGain, undefined, id);
    assert.equal(s.resourceCost, undefined, id);
    assert.equal(s.resourceDump, undefined, id);
  }
});

test("Lâmina Envenenada: o golpe, o veneno, Toxina, Veneno Paralisante, Necrose e Lâmina Dupla", () => {
  const base = compiled("lamina-envenenada");
  assert.equal(blow(base), 1.55);
  const venom = effect(base, "dot");
  assert.equal(venom.coefPerSec, 0.21);
  assert.equal(venom.durationMs, 6000);
  assert.equal(venom.poison, true);
  assert.equal(base.cooldownMs, 6000);
  // O rank sobe o golpe e o veneno, 6% por ponto.
  const top = compiled("lamina-envenenada", 10);
  near(blow(top), 1.55 * main(10), "o golpe no rank 10");
  near(effect(top, "dot").coefPerSec, 0.21 * main(10), "o veneno no rank 10");
  const toxin = compiled("lamina-envenenada", 4, ["a"]);
  near(effect(toxin, "dot").coefPerSec, 0.21 * main(4) * 1.3, "Toxina");
  near(blow(toxin), 1.55 * main(4), "a Toxina não mexe no golpe");
  const slow = effect(compiled("lamina-envenenada", 4, ["b"]), "debuff");
  assert.equal(slow.stat, "velocidade");
  assert.equal(slow.value, 0.15);
  assert.equal(slow.bossValue, 0.15);
  assert.equal(slow.durationMs, 6000);
  const rot = effect(compiled("lamina-envenenada", 8, [null, "a"]), "dot");
  // A Necrose só acumula: quem estica o veneno é a trilha, o Estripar ou a adaga.
  assert.equal(rot.durationMs, 6000);
  assert.equal(rot.stacks, 2);
  // Lâmina Dupla: dois golpes de 34% e mais 1 de Combo; o veneno segue.
  const twin = compiled("lamina-envenenada", 8, [null, "b"]);
  assert.equal(effect(twin, "dano").hits, 2);
  near(blow(twin), 0.88 * main(8), "Lâmina Dupla");
  assert.equal(twin.resourceGain, 2);
  near(effect(twin, "dot").coefPerSec, 0.21 * main(8), "o veneno segue");
});

test("apoio: a Esquiva Sombria sobe 3% por rank; o Contra-Ataque, que é dano, sobe 6%", () => {
  const base = compiled("esquiva-sombria");
  const [flee, dodge] = [0, 1].map((i) => effect(base, "buff", i));
  assert.equal(flee!.stat, "fuga");
  assert.equal(flee!.value, 0.5);
  assert.equal(flee!.durationMs, 6000);
  assert.equal(dodge!.stat, "esquiva");
  assert.equal(dodge!.value, 0.1);
  assert.equal(effect(base, "cortaAmeaca").pct, 0.5);
  assert.equal(base.cooldownMs, 20_000);
  assert.deepEqual(base.condition, [
    { kind: "meuHpAbaixo", pct: 0.6 },
    { kind: "sendoAlvo" },
  ]);
  const top = compiled("esquiva-sombria", 10);
  near(effect(top, "buff").value, 0.5 * support(10), "a Fuga no rank 10");
  near(effect(top, "buff", 1).value, 0.1 * support(10), "a esquiva no rank 10");
  assert.equal(effect(top, "cortaAmeaca").pct, 0.5);
  const counter = compiled("esquiva-sombria", 4, ["a"]);
  assert.equal(counter.hooks?.length, 1);
  const hook = counter.hooks![0]!;
  assert.equal(hook.on, "esquiva");
  assert.ok(hook.on === "esquiva" && hook.chance === 0.4);
  const back = hook.on === "esquiva" ? hook.effects[0] : undefined;
  assert.ok(back?.type === "dano");
  near(back.parts[0]!.coef, 1.65 * main(4), "o Contra-Ataque na taxa de dano");
  assert.equal(
    effect(compiled("esquiva-sombria", 4, ["b"]), "cortaAmeaca").pct,
    0.8,
  );
  const long = compiled("esquiva-sombria", 8, [null, "a"]);
  assert.equal(effect(long, "buff").durationMs, 9000);
  assert.equal(effect(long, "buff", 1).durationMs, 9000);
  // Sair das Sombras: +2 de Combo, o crítico no teto por 3 s, e a Esquiva sai sempre.
  const out = compiled("esquiva-sombria", 8, [null, "b"]);
  assert.deepEqual(out.condition, [{ kind: "sempre" }]);
  assert.equal(effect(out, "recurso").value, 2);
  const crit = effect(out, "buff", 2);
  assert.equal(crit.stat, "critico");
  assert.ok(crit.value >= 1, "a chance de crítico vai ao teto");
  assert.equal(crit.durationMs, 3000);
});

test("Estripar: por ponto de Combo, o golpe e o Sangrando; Evisceração, Hemorragia, Misericórdia e Envenenar a Ferida", () => {
  const base = compiled("estripar");
  assert.equal(blow(base), 0.26);
  const bleed = effect(base, "dot");
  assert.equal(bleed.coefPerSec, 0.058);
  assert.equal(bleed.durationMs, 8000);
  assert.equal(bleed.kind, "sangramento");
  assert.equal(bleed.perSpend, true, "o Sangrando também vale por ponto");
  assert.equal(bleed.poison, undefined, "sangramento não é veneno");
  assert.equal(base.cooldownMs, 8000);
  const top = compiled("estripar", 10);
  near(blow(top), 0.26 * main(10), "o golpe no rank 10");
  near(
    effect(top, "dot").coefPerSec,
    0.058 * main(10),
    "o Sangrando no rank 10",
  );
  // Evisceração: só o golpe, em dobro. Hemorragia: só o sangramento, mais longo e em dobro.
  const gut = compiled("estripar", 4, ["a"]);
  assert.equal(has(gut, "dot"), false);
  near(blow(gut), 0.26 * main(4) * 2, "Evisceração");
  const bled = compiled("estripar", 4, ["b"]);
  assert.equal(has(bled, "dano"), false);
  const long = effect(bled, "dot");
  assert.equal(long.durationMs, 16_000);
  assert.equal(long.stacks, 2);
  assert.equal(long.perSpend, true);
  near(long.coefPerSec, 0.058 * main(4), "a Hemorragia não mexe na taxa");
  assert.deepEqual(compiled("estripar", 8, [null, "a"]).hooks, [
    { on: "bonus", when: "alvoAbaixo", pct: 0.3, value: 0.5 },
  ]);
  assert.deepEqual(
    effect(compiled("estripar", 8, [null, "b"]), "estendeDots"),
    { type: "estendeDots", ms: 500, kind: "veneno" },
  );
});

test("Sequência Letal: os 4 golpes, o impacto, Fúria, Dança Curta, Golpe Final e Fio Envenenado", () => {
  const base = compiled("sequencia-letal");
  assert.equal(blow(base), 0.82);
  assert.equal(effect(base, "dano").hits, 4);
  assert.equal(base.impact, 10);
  assert.equal(base.cooldownMs, 10_000);
  near(
    blow(compiled("sequencia-letal", 4, ["a"])),
    0.82 * main(4) * 1.25,
    "Fúria das Lâminas",
  );
  const short = compiled("sequencia-letal", 4, ["b"]);
  assert.equal(effect(short, "dano").hits, 6);
  near(blow(short), 0.58 * main(4), "Dança Curta");
  assert.equal(
    effect(compiled("sequencia-letal", 8, [null, "a"]), "dano").lastHitCritFlat,
    0.3,
  );
  // Fio Envenenado: um veneno fraco por golpe, que acumula até 6 e sobe com o rank.
  const edge = compiled("sequencia-letal", 8, [null, "b"]);
  assert.equal(edge.hooks?.length, 1);
  const hook = edge.hooks![0]!;
  assert.ok(hook.on === "acerto" && hook.perHit === true && hook.chance === 1);
  const venom = hook.on === "acerto" ? hook.effects[0] : undefined;
  assert.ok(venom?.type === "dot");
  near(venom.coefPerSec, 0.016 * main(8), "Fio Envenenado");
  assert.equal(venom.durationMs, 10_000);
  assert.equal(venom.poison, true);
  assert.equal(venom.stacks, 6);
});

test("apoio: a Cortina de Fumaça é a Guarda, sobe 3% por rank; Névoa, Bomba, Sumir e Olhos Ardendo", () => {
  const base = compiled("cortina-de-fumaca");
  const guard = effect(base, "buff");
  assert.equal(guard.stat, "reducao");
  assert.equal(guard.target, "grupo");
  assert.equal(guard.value, 0.08);
  assert.equal(guard.durationMs, 20_000);
  assert.equal(guard.group, "guarda");
  assert.equal(base.cooldownMs, 24_000);
  near(
    effect(compiled("cortina-de-fumaca", 10), "buff").value,
    0.08 * support(10),
    "a Cortina no rank 10",
  );
  const mist = effect(compiled("cortina-de-fumaca", 4, ["a"]), "buff");
  assert.equal(mist.aura, true);
  near(mist.value, 0.06 * support(4), "Névoa");
  assert.equal(mist.group, "guarda");
  const bomb = effect(compiled("cortina-de-fumaca", 4, ["b"]), "buff");
  near(bomb.value, 0.14 * support(4), "Bomba de Fumaça");
  assert.equal(bomb.durationMs, 8000);
  assert.equal(bomb.group, "guarda");
  assert.equal(
    effect(compiled("cortina-de-fumaca", 8, [null, "a"]), "cortaAmeaca").pct,
    1,
  );
  const eyes = effect(compiled("cortina-de-fumaca", 8, [null, "b"]), "debuff");
  assert.equal(eyes.stat, "precisao");
  assert.equal(eyes.targets, "area");
  assert.equal(eyes.durationMs, 20_000);
  near(eyes.value, 0.15 * support(8), "Olhos Ardendo");
});

test("Nuvem Tóxica: o veneno em área, Nuvem Densa, Gás Paralisante, Névoa Persistente e Contágio", () => {
  const base = compiled("fumaca");
  const cloud = effect(base, "dot");
  assert.equal(cloud.coefPerSec, 0.18);
  assert.equal(cloud.durationMs, 12_000);
  assert.equal(cloud.targets, "area");
  assert.equal(cloud.poison, true);
  assert.equal(base.cooldownMs, 20_000);
  assert.equal(base.impact, undefined);
  assert.deepEqual(base.condition, [
    { kind: "inimigos", min: 2 },
    { kind: "soEmChefe" },
  ]);
  near(
    effect(compiled("fumaca", 4, ["a"]), "dot").coefPerSec,
    0.18 * main(4) * 1.3,
    "Nuvem Densa",
  );
  const gas = compiled("fumaca", 4, ["b"]);
  const slow = effect(gas, "debuff");
  assert.equal(slow.stat, "velocidade");
  assert.equal(slow.value, 0.2);
  assert.equal(slow.bossValue, 0.1);
  assert.equal(slow.durationMs, 8000);
  assert.equal(slow.targets, "area");
  assert.equal(gas.impact, 20);
  assert.equal(
    effect(compiled("fumaca", 8, [null, "a"]), "dot").durationMs,
    18_000,
  );
  assert.deepEqual(effect(compiled("fumaca", 8, [null, "b"]), "copiaDots"), {
    type: "copiaDots",
    kind: "veneno",
  });
});

test("Emboscada: o golpe, o Combo gasto, o impacto, Golpe nas Costas, Garrote, Assassinato e Ponto Vital", () => {
  const base = compiled("emboscada");
  const hit = effect(base, "dano");
  assert.equal(blow(base), 2.3);
  assert.equal(hit.ambush, true);
  assert.equal(base.impact, 15);
  assert.equal(base.cooldownMs, 20_000);
  near(blow(compiled("emboscada", 10)), 2.3 * main(10), "o golpe no rank 10");
  assert.equal(effect(compiled("emboscada", 4, ["a"]), "dano").critMult, 0.4);
  // Garrote: troca o golpe pelo atordoamento, não gasta o Combo e não espera por ele.
  const choke = compiled("emboscada", 4, ["b"]);
  assert.deepEqual(choke.effects, [{ type: "atordoar", durationMs: 3000 }]);
  assert.equal(choke.impact, 60);
  assert.equal(choke.resourceDump, undefined);
  assert.deepEqual(choke.condition, [{ kind: "sempre" }]);
  // Assassinato: o abate devolve o Combo e zera a recarga, e abaixo de 15% ela não espera.
  const kill = compiled("emboscada", 8, [null, "a"]);
  assert.deepEqual(kill.hooks, [{ on: "abate", reset: true, refund: true }]);
  assert.deepEqual(kill.condition, [
    { kind: "recurso", min: 5 },
    { kind: "alvoAbaixo", pct: 0.15 },
  ]);
  // Com o Garrote, o Assassinato não o faz voltar a esperar o Combo: ele segue saindo sempre.
  assert.deepEqual(compiled("emboscada", 8, ["b", "a"]).condition, [
    { kind: "sempre" },
  ]);
  const vital = compiled("emboscada", 8, [null, "b"]);
  assert.deepEqual(vital.hooks, [
    { on: "bonus", when: "vulneravel", value: 0.5 },
  ]);
  assert.equal(vital.impact, 30);
});

test("Dança das Lâminas: os 8 golpes, Frenesi, Dança Focada, Lâminas Sangrentas e Tempestade de Aço", () => {
  const base = compiled("danca-das-laminas");
  const hit = effect(base, "dano");
  assert.equal(blow(base), 0.92);
  assert.equal(hit.hits, 8);
  assert.equal(hit.critFlat, 0.2);
  assert.equal(hit.targets, "aleatorios");
  assert.equal(base.cooldownMs, 30_000);
  assert.deepEqual(base.condition, [
    { kind: "soEmChefe" },
    { kind: "inimigos", min: 3 },
  ]);
  near(
    blow(compiled("danca-das-laminas", 4, ["a"])),
    0.92 * main(4) * 1.25,
    "Frenesi",
  );
  assert.equal(
    effect(compiled("danca-das-laminas", 4, ["b"]), "dano").targets,
    "alvo",
  );
  assert.deepEqual(compiled("danca-das-laminas", 8, [null, "a"]).hooks, [
    { on: "porInimigo", healPctMaxHp: 0.08 },
  ]);
  assert.deepEqual(compiled("danca-das-laminas", 8, [null, "b"]).hooks, [
    { on: "critico", resource: 1 },
  ]);
});

// ------------------------------------------------------------------ as trilhas

test("Pelas Costas: a passiva nova vai em todo assassino da build nova, com ou sem trilha", () => {
  assert.deepEqual(patch(build(FIRST)).talents, INNATE);
  assert.deepEqual(patch(build([])).talents, INNATE);
});

test("Carrasco: crítico, multiplicador, os finalizadores, ATQ e os notáveis", () => {
  const slots = [
    "lamina-envenenada",
    "sequencia-letal",
    "estripar",
    "emboscada",
  ];
  const plain = patch(build(slots));
  const p = patch(build(slots, { tree: { carrasco: FUNDAMENTALS } }));
  near(p.critBonus, 0.05, "chance de crítico");
  near(p.critMultBonus, 0.1, "multiplicador de crítico");
  near(p.mult.atk, 1.05, "ATQ");
  assert.equal(p.mult.hp, 1);
  // O Golpe Limpo: +1% por ponto no Estripar (o golpe e o Sangrando) e na Emboscada, e só neles.
  for (const id of ["estripar", "emboscada"])
    near(blow(skillOf(p, id)) / blow(skillOf(plain, id)), 1.05, id);
  near(
    effect(skillOf(p, "estripar"), "dot").coefPerSec /
      effect(skillOf(plain, "estripar"), "dot").coefPerSec,
    1.05,
    "o Sangrando do Estripar",
  );
  for (const id of ["lamina-envenenada", "sequencia-letal"])
    assert.deepEqual(skillOf(p, id).effects, skillOf(plain, id).effects, id);
  // Nenhum fundamental mexe no Pelas Costas: o que ele dá em grupo é só o da passiva (D86).
  assert.deepEqual(p.talents, INNATE);
  const n = patch(build(FIRST, { tree: { carrasco: NOTABLES } }));
  assert.deepEqual(n.talents, {
    firstBlood: true,
    spendCrit: { min: 5, value: 0.15 },
    vsHelpless: 0.2,
    breakFinish: true,
    ...INNATE,
  });
  // Hora Certa: o teto vai a 7 e o Estripar gasta até 7; a Emboscada já gastava tudo.
  assert.equal(n.resource!.max, 7);
  assert.deepEqual(skillOf(n, "estripar").resourceSpend, { max: 7 });
  assert.deepEqual(skillOf(n, "estripar").condition, [
    { kind: "recurso", min: 5 },
  ]);
  assert.equal(patch(build(FIRST)).resource!.max, 5);
});

test("Tudo num Golpe: os finalizadores +50%, as geradoras −30% e −15% de vida", () => {
  const tree = { carrasco: { s: true } };
  const slots = [
    "lamina-envenenada",
    "sequencia-letal",
    "estripar",
    "emboscada",
  ];
  const plain = patch(build(slots, { rank: 10 }));
  const all = patch(build(slots, { rank: 10, tree }));
  near(all.mult.hp, 0.85, "o preço na vida");
  for (const id of ["estripar", "emboscada"])
    near(blow(skillOf(all, id)) / blow(skillOf(plain, id)), 1.5, id);
  near(
    effect(skillOf(all, "estripar"), "dot").coefPerSec /
      effect(skillOf(plain, "estripar"), "dot").coefPerSec,
    1.5,
    "o Sangrando do Estripar",
  );
  for (const id of ["lamina-envenenada", "sequencia-letal"])
    near(blow(skillOf(all, id)) / blow(skillOf(plain, id)), 0.7, id);
  near(
    effect(skillOf(all, "lamina-envenenada"), "dot").coefPerSec /
      effect(skillOf(plain, "lamina-envenenada"), "dot").coefPerSec,
    0.7,
    "o veneno da Lâmina",
  );
  // O nó não mexe em mais nada.
  assert.deepEqual(all.talents, INNATE);
  assert.equal(all.mult.atk, 1);
});

test("Sentença de Morte: a Emboscada dobra abaixo de 25% da vida e não espera o Combo", () => {
  const p = patch(build(LAST, { tree: { carrasco: { final: true } } }));
  const ambush = skillOf(p, "emboscada");
  assert.deepEqual(ambush.hooks, [
    { on: "bonus", when: "alvoAbaixo", pct: 0.25, value: 1 },
  ]);
  assert.deepEqual(ambush.condition, [
    { kind: "recurso", min: 5 },
    { kind: "alvoAbaixo", pct: 0.25 },
  ]);
  // Com o Assassinato, vale a espera mais larga: a da Sentença.
  const both = patch(
    build(LAST, {
      rank: 8,
      forks: { emboscada: [null, "a"] },
      tree: { carrasco: { final: true } },
    }),
  );
  assert.deepEqual(skillOf(both, "emboscada").condition, [
    { kind: "recurso", min: 5 },
    { kind: "alvoAbaixo", pct: 0.25 },
  ]);
  assert.equal(skillOf(both, "emboscada").hooks?.length, 2);
  // Com o Garrote, a Sentença também não o prende ao Combo (ele não gasta Combo nenhum).
  const choke = patch(
    build(LAST, {
      rank: 8,
      forks: { emboscada: ["b", null] },
      tree: { carrasco: { final: true } },
    }),
  );
  assert.deepEqual(skillOf(choke, "emboscada").condition, [{ kind: "sempre" }]);
});

test("iaMais: soma um caso à regra de IA, troca o do mesmo tipo e não mexe em quem sai sempre", () => {
  const base = content("emboscada");
  const wait: Condition = { kind: "recurso", min: 5 };
  const low = (pct: number): Condition => ({ kind: "alvoAbaixo", pct });
  const rule = (...mods: SkillMod[]) =>
    compileSkillV2(
      base,
      { rank: 1 },
      { nodeMods: mods.map((mod) => ({ mod, ups: 1 })) },
    ).condition;
  assert.deepEqual(rule(iaMais(low(0.15))), [wait, low(0.15)]);
  // O mesmo tipo de novo: vale o que veio depois, sem repetir a condição.
  assert.deepEqual(rule(iaMais(low(0.15)), iaMais(low(0.25))), [
    wait,
    low(0.25),
  ]);
  // As condições valem por "ou": sobre "sempre" não há o que somar.
  assert.deepEqual(rule(ia({ kind: "sempre" }), iaMais(low(0.25))), [
    { kind: "sempre" },
  ]);
  // O `ia` segue trocando a regra inteira, e a ficha da skill não é alterada.
  assert.deepEqual(rule(iaMais(low(0.25)), ia({ kind: "sempre" })), [
    { kind: "sempre" },
  ]);
  assert.deepEqual(base.ai, [wait]);
});

test("Envenenador: veneno, duração, velocidade, ATQ, os notáveis e a Praga", () => {
  const p = patch(build(FIRST, { tree: { envenenador: FUNDAMENTALS } }));
  near(p.poisonBonus, 0.075, "dano de veneno");
  near(p.mult.attackSpeed, 1.05, "velocidade de ataque");
  near(p.mult.atk, 1.05, "ATQ");
  assert.deepEqual(p.talents, { dotTime: 0.15, ...INNATE });
  const n = patch(build(FIRST, { tree: { envenenador: NOTABLES } }));
  assert.deepEqual(n.talents, {
    hitPoison: { coefPerSec: 0.03, seconds: 6, max: 5 },
    poisonMass: { per: 0.03, max: 5 },
    poisonJump: 0.5,
    poisonWeaken: { per: 0.01, max: 5 },
    ...INNATE,
  });
  assert.equal(n.poisonBonus, 0);
  assert.deepEqual(
    patch(build(FIRST, { tree: { envenenador: { final: true } } })).talents,
    { poisonBurst: { every: 10, seconds: 1 }, ...INNATE },
  );
});

test("Mestre dos Venenos: os venenos +50%, o teto das Lâminas Banhadas em 10 e o golpe direto −15%", () => {
  const p = patch(build(FIRST, { tree: { envenenador: { s: true } } }));
  near(p.poisonBonus, 0.5, "os venenos");
  assert.deepEqual(p.talents, {
    hitPoisonMax: 10,
    directCut: 0.15,
    ...INNATE,
  });
  // O corte é do talento, na luta: os números das skills não mudam.
  const plain = patch(build(FIRST));
  for (const id of FIRST)
    assert.deepEqual(skillOf(p, id).effects, skillOf(plain, id).effects, id);
  assert.equal(p.mult.atk, 1);
  assert.equal(p.mult.hp, 1);
});

test("Duelista: esquiva, Fuga, roubo de vida, vida e os notáveis", () => {
  const p = patch(build(FIRST, { tree: { duelista: FUNDAMENTALS } }));
  near(p.dodgeBonus, 0.1, "esquiva");
  near(p.mult.flee, 1.15, "Fuga");
  near(p.lifesteal, 0.03, "roubo de vida");
  near(p.mult.hp, 1.15, "vida");
  assert.deepEqual(p.talents, INNATE);
  const n = patch(build(FIRST, { tree: { duelista: NOTABLES } }));
  // Riposte: a esquiva também dá Combo.
  assert.deepEqual(n.resource!.gain, [
    { on: "critico", value: 1 },
    { on: "esquiva", value: 1 },
  ]);
  assert.equal(skillOf(n, "esquiva-sombria").charges, 2, "Dança das Sombras");
  assert.deepEqual(n.talents, {
    dodgeHeal: 0.02,
    standIn: { seconds: 6, dodge: 0.3 },
    ...INNATE,
  });
  assert.equal(
    skillOf(patch(build(FIRST)), "esquiva-sombria").charges,
    undefined,
  );
});

test("Sozinho no Escuro: +15% em quem o mira e +10% de esquiva; o Pelas Costas vira −15%", () => {
  const p = patch(build(FIRST, { tree: { duelista: { s: true } } }));
  near(p.dodgeBonus, 0.1, "esquiva");
  assert.equal(p.talents!.vsAware, 0.15);
  near(p.talents!.vsUnaware!, -0.15, "o Pelas Costas ao contrário");
  assert.deepEqual(Object.keys(p.talents!).sort(), ["vsAware", "vsUnaware"]);
});

test("Mil Cortes: a esquiva tira 1 s da recarga da Dança, e a Dança cura 20% da vida", () => {
  const p = patch(build(LAST, { tree: { duelista: { final: true } } }));
  assert.deepEqual(p.talents, {
    dodgeCooldown: { skill: "danca-das-laminas", seconds: 1 },
    ...INNATE,
  });
  assert.deepEqual(skillOf(p, "danca-das-laminas").hooks, [
    { on: "porInimigo", healPctMaxHp: 0.2 },
  ]);
  // Com as Lâminas Sangrentas, as duas curas somam na mesma Dança.
  const both = patch(
    build(LAST, {
      rank: 8,
      forks: { "danca-das-laminas": [null, "a"] },
      tree: { duelista: { final: true } },
    }),
  );
  assert.deepEqual(
    skillOf(both, "danca-das-laminas").hooks!.map((h) =>
      h.on === "porInimigo" ? h.healPctMaxHp : null,
    ),
    [0.08, 0.2],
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

test("o lutador da build nova leva o Combo, o Pelas Costas e o que as trilhas dão ao golpe, ao veneno e à esquiva", () => {
  const hs = build(["lamina-envenenada", "sequencia-letal", "estripar"], {
    rank: 10,
    tree: {
      carrasco: FUNDAMENTALS,
      envenenador: FUNDAMENTALS,
      duelista: FUNDAMENTALS,
    },
  });
  const plain = heroFighter(heroWith("katar"), build([]));
  const f = heroFighter(heroWith("katar"), hs);
  assert.deepEqual(
    f.skills.map((s) => s.id),
    hs.slots,
  );
  assert.equal(f.resource?.id, "combo");
  assert.equal(f.hands, 2);
  assert.deepEqual(plain.talents, INNATE);
  assert.deepEqual(f.talents, { dotTime: 0.15, ...INNATE });
  // O ATQ das duas trilhas soma (5% + 5%), no golpe básico e nas skills.
  near(f.stats.atk, plain.stats.atk * 1.1, "ATQ");
  near(f.stats.skillAtk, plain.stats.skillAtk * 1.1, "ATQ das skills");
  near(
    f.stats.attacksPerSecond,
    plain.stats.attacksPerSecond * 1.05,
    "velocidade de ataque",
  );
  assert.equal(f.stats.hp, Math.round(plain.stats.hp * 1.15));
  near(f.stats.flee, plain.stats.flee * 1.15, "Fuga");
  near(
    f.stats.critMultBonus,
    plain.stats.critMultBonus + 0.1,
    "multiplicador de crítico",
  );
  near(f.critBonus!, 0.05, "chance de crítico");
  near(f.dodgeBonus!, 0.1, "esquiva");
  near(f.lifesteal!, 0.03, "roubo de vida");
  // O veneno soma com o do traço (Lâminas Gêmeas).
  near(plain.poisonBonus!, 0.2, "o traço");
  near(f.poisonBonus!, 0.2 + 0.075, "veneno");
  assert.equal(plain.critBonus, undefined);
  assert.equal(plain.dodgeBonus, undefined);
  // De adaga e escudo, a mesma build: uma mão.
  assert.equal(heroFighter(heroWith("adaga", true), hs).hands, 1);
});

test("a build antiga segue igual: o assassino de referência não ganha campo novo", () => {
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
    "dodgeBonus",
  ] as const)
    assert.equal(f[k], undefined, k);
  near(f.poisonBonus!, 0.2, "o traço segue");
  assert.equal(f.lifesteal, 0);
});

test("na luta: o Combo enche nas geradoras e no crítico, o Estripar gasta de 5 em 5 e o quadro mostra", () => {
  const hs = build(["lamina-envenenada", "sequencia-letal", "estripar"], {
    rank: 10,
  });
  const r = run(heroFighter(heroWith("katar"), hs));
  const h = r.heroes[0]!;
  assert.ok(h.resource, "o resultado traz o recurso");
  const gens =
    (h.casts["lamina-envenenada"] ?? 0) + 2 * (h.casts["sequencia-letal"] ?? 0);
  assert.ok(gens >= 15, `Combo das geradoras: ${gens}`);
  assert.ok(
    h.resource.gained > gens,
    `o crítico do golpe básico também dá Combo: ${h.resource.gained} contra ${gens}`,
  );
  const casts = h.casts.estripar ?? 0;
  assert.ok(casts >= 4, `Estripar: ${casts}`);
  // A IA padrão espera os 5 pontos: cada Estripar gasta os 5.
  near(h.resource.spent, casts * 5, "Combo gasto");
  const seen = r.frames!.map((fr) => fr.r?.[0] ?? 0);
  assert.ok(Math.max(...seen) > 0, "o quadro leva o Combo");
  assert.ok(Math.max(...seen) <= 5);
  // Fica entre as salas: o que sobra passa inteiro.
  near(h.carry.resource ?? 0, h.resource.end, "o Combo que passa de sala");
});

test("na luta: a Emboscada gasta todo o Combo, até 7 com a Hora Certa; o Garrote não gasta nada", () => {
  const slots = ["lamina-envenenada", "sequencia-letal", "emboscada"];
  const of = (o: Parameters<typeof build>[1]) =>
    run(heroFighter(heroWith("katar"), build(slots, { rank: 10, ...o })))
      .heroes[0]!;
  const plain = of({});
  const casts = plain.casts.emboscada ?? 0;
  assert.ok(casts >= 2, `Emboscadas: ${casts}`);
  near(plain.resource!.spent, casts * 5, "com o teto em 5, cada uma gasta 5");
  const late = of({ tree: { carrasco: { n: [false, false, false, true] } } });
  const more = late.casts.emboscada ?? 0;
  assert.ok(
    late.resource!.spent > more * 5 && late.resource!.spent <= more * 7,
    `com a Hora Certa: ${late.resource!.spent} em ${more}`,
  );
  // E o golpe sai mais forte: +20% por ponto gasto.
  assert.ok(late.damage > plain.damage, "mais Combo, mais dano");
  // O Garrote sai sempre que está pronto e deixa o Combo onde está.
  const choke = of({ forks: { emboscada: ["b", null] } });
  assert.ok((choke.casts.emboscada ?? 0) >= casts, "o Garrote sai");
  assert.equal(choke.resource!.spent, 0);
  assert.equal(choke.resource!.end, 5);
});

test("na luta: sem finalizador no slot o Combo enche e para; com o Estripar ele vira dano", () => {
  const dmg = (slots: string[]) =>
    run(heroFighter(heroWith("katar"), build(slots, { rank: 10 }))).heroes[0]!;
  const idle = dmg(["lamina-envenenada", "sequencia-letal"]);
  assert.equal(idle.resource!.spent, 0);
  assert.equal(idle.resource!.end, 5);
  const spent = dmg(["lamina-envenenada", "sequencia-letal", "estripar"]);
  assert.ok(
    spent.damage > idle.damage * 1.1,
    `o Estripar pesa: ${spent.damage} contra ${idle.damage}`,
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

const TWO = { hands: 2, shield: false } as const;
const ONE = { hands: 1, shield: false } as const;
const SHIELD = { hands: 1, shield: true } as const;
/** O kit de chefe da build antiga. */
const OLD_KIT = [
  "danca-das-laminas",
  "emboscada",
  "sequencia-letal",
  "lamina-envenenada",
];

test("a build recomendada sai da empunhadura: duas mãos, o Carrasco; escudo, o Duelista; uma mão sem escudo, o Envenenador", () => {
  for (const slots of [undefined, OLD_KIT, ["fumaca", "cortina-de-fumaca"]]) {
    assert.equal(planFor(kit, TWO, slots).id, "carrasco");
    assert.equal(planFor(kit, SHIELD, slots).id, "duelista-solo");
    // Adaga, espada ou clava numa mão, com ou sem punhal: nenhuma pede isso, vale a primeira.
    assert.equal(planFor(kit, ONE, slots).id, "envenenador");
  }
  assert.equal(kit.plans[0].id, "envenenador");
  assert.equal(kit.solo, "duelista-solo");
});

test("D118: de duas mãos, quem leva a Esquiva Sombria recebe o Duelista, que é medido no katar e não pede escudo", () => {
  const esquiva = ["lamina-envenenada", "esquiva-sombria", "estripar"];
  assert.equal(planFor(kit, TWO, esquiva).id, "duelista-solo");
  // O herói novo nasce de katar com a Esquiva nos slots: a primeira build que a tela aponta é a de caçar.
  assert.equal(
    planFor(kit, TWO, freshHeroSkillsV2(CLS).slots).id,
    "duelista-solo",
  );
  // Os slots de cada build levam de volta a ela.
  for (const p of kit.plans)
    assert.equal(
      planFor(kit, TWO, p.slots).id,
      p.id === "envenenador" ? "carrasco" : p.id,
      p.id,
    );
  // De escudo segue sendo ele, com ou sem a Esquiva; de uma mão sem escudo, o Envenenador mesmo com ela.
  assert.equal(planFor(kit, SHIELD, esquiva).id, "duelista-solo");
  assert.equal(planFor(kit, ONE, esquiva).id, "envenenador");
  const duel = kit.plans.find((p) => p.id === "duelista-solo")!;
  assert.deepEqual(referenceGear(CLS, duel), {
    weapon: "katar",
    offhand: null,
  });
});

test("as três builds: os 149 pontos, o final da trilha principal e o que cada uma deixa de fora", () => {
  const of = (id: string) => {
    const p = kit.plans.find((x) => x.id === id);
    assert.ok(p, id);
    const hs = planBuild(CLS, 150, p);
    assert.equal(pointsSpentV2(hs), 149, id);
    for (const slot of hs.slots) assert.equal(hs.ranks[slot], 10, slot);
    return hs;
  };
  // Envenenador: a trilha inteira com o Mestre dos Venenos; do Carrasco, o crítico e o Primeiro
  // Sangue (o Oportunista não: esta build não atordoa nem quebra a Postura).
  const venom = of("envenenador");
  assert.deepEqual(venom.slots, [
    "lamina-envenenada",
    "estripar",
    "fumaca",
    "cortina-de-fumaca",
  ]);
  assert.deepEqual(trackBuild(venom, "envenenador"), {
    f: [5, 5, 5, 5],
    n: [true, true, true, true],
    s: true,
    final: true,
  });
  assert.deepEqual(trackBuild(venom, "duelista"), {
    f: [5, 5, 5, 5],
    n: [false, false, false, false],
    s: false,
    final: false,
  });
  assert.deepEqual(trackBuild(venom, "carrasco"), {
    f: [0, 0, 4, 0],
    n: [true, false, false, false],
    s: false,
    final: false,
  });
  assert.equal(patch(venom, 1).talents?.directCut, 0.15);
  assert.equal(patch(venom, 1).talents?.hitPoisonMax, 10);
  // A Hemorragia: o Estripar dela é só sangramento.
  assert.equal(has(skillOf(patch(venom, 1), "estripar"), "dano"), false);
  // Carrasco: os quatro notáveis e o final, sem o Tudo num Golpe (D86); do Envenenador, o veneno
  // do golpe básico e a Dose Letal.
  const exec = of("carrasco");
  assert.deepEqual(exec.slots, [
    "lamina-envenenada",
    "sequencia-letal",
    "emboscada",
    "estripar",
  ]);
  assert.deepEqual(trackBuild(exec, "carrasco"), {
    f: [5, 5, 5, 5],
    n: [true, true, true, true],
    s: false,
    final: true,
  });
  assert.deepEqual(trackBuild(exec, "envenenador"), {
    f: [5, 5, 0, 0],
    n: [true, true, false, false],
    s: false,
    final: false,
  });
  assert.deepEqual(trackBuild(exec, "duelista"), {
    f: [5, 4, 5, 5],
    n: [false, false, false, false],
    s: false,
    final: false,
  });
  const execPatch = patch(exec);
  assert.equal(execPatch.resource!.max, 7);
  assert.ok(execPatch.mult.hp > 1, "sem o preço do Tudo num Golpe");
  assert.equal(execPatch.talents?.directCut, undefined);
  // A Evisceração: o Estripar dela é só o golpe.
  assert.equal(has(skillOf(execPatch, "estripar"), "dot"), false);
  // Duelista solo: a trilha inteira com o Sozinho no Escuro; do Envenenador, os venenos que
  // pulam para o próximo inimigo.
  const duel = of("duelista-solo");
  assert.deepEqual(duel.slots, [
    "esquiva-sombria",
    "lamina-envenenada",
    "estripar",
    "danca-das-laminas",
  ]);
  assert.deepEqual(trackBuild(duel, "duelista"), {
    f: [5, 5, 5, 5],
    n: [true, true, true, true],
    s: true,
    final: true,
  });
  // D118: +ATQ no lugar da duração do veneno, que com o katar não mudava luta nenhuma.
  assert.deepEqual(trackBuild(duel, "envenenador"), {
    f: [5, 0, 0, 5],
    n: [true, true, true, false],
    s: false,
    final: false,
  });
  assert.deepEqual(trackBuild(duel, "carrasco").f, [0, 0, 4, 0]);
  const duelPatch = patch(duel, 1);
  assert.equal(duelPatch.talents?.vsAware, 0.15);
  assert.equal(duelPatch.talents?.poisonJump, 0.5);
  assert.equal(duelPatch.talents?.directCut, undefined);
  // O Contra-Ataque na Esquiva e a Dança num alvo só.
  assert.equal(skillOf(duelPatch, "esquiva-sombria").charges, 2);
  assert.equal(
    effect(skillOf(duelPatch, "danca-das-laminas"), "dano").targets,
    "alvo",
  );
});

test("migração: o assassino de katar fica com os slots dele e recebe o Carrasco, com o final e sem o Tudo num Golpe", () => {
  const old = v1(4, OLD_KIT, {
    // O Veneno Paralisante (B) e a Necrose (A) evoluídos: vencem a Toxina e a Lâmina Dupla, as do
    // plano.
    "lamina-envenenada": { "veneno-paralisante": 5, toxina: 2, necrose: 3 },
    emboscada: { "golpe-nas-costas": 5 },
  });
  const hs = migrateSkillsV1(CLS, 150, old, TWO);
  assert.ok(hs);
  assert.deepEqual(hs.slots, OLD_KIT);
  assert.equal(hs.tier, 4);
  assert.equal(hs.resets, 0);
  assert.equal(pointsSpentV2(hs), 149);
  for (const id of OLD_KIT) assert.equal(hs.ranks[id], 10, id);
  assert.deepEqual(hs.forks["lamina-envenenada"], ["b", "a"]);
  assert.deepEqual(hs.forks.emboscada, ["a", "b"]);
  assert.deepEqual(trackBuild(hs, "carrasco"), {
    f: [5, 5, 5, 5],
    n: [true, true, true, true],
    s: false,
    final: true,
  });
  const p = patch(hs);
  assert.ok(p.mult.hp > 1, "sem o preço do Tudo num Golpe");
  assert.equal(p.resource!.max, 7);
  assert.equal(fitSkillsToJobV2(CLS, 150, hs).changed, false);
});

test("migração: de uma mão e com a Emboscada no slot, o Envenenador vem sem o Mestre dos Venenos", () => {
  const slots = ["lamina-envenenada", "sequencia-letal", "fumaca", "emboscada"];
  const hs = migrateSkillsV1(CLS, 150, v1(4, slots), ONE);
  assert.ok(hs);
  assert.deepEqual(hs.slots, slots);
  assert.equal(pointsSpentV2(hs), 149);
  for (const id of slots) assert.equal(hs.ranks[id], 10, id);
  const track = trackBuild(hs, "envenenador");
  assert.equal(track.final, true);
  assert.equal(track.s, false, "quem leva a Emboscada bate direto");
  const p = patch(hs, 1);
  assert.equal(p.talents?.directCut, undefined);
  assert.equal(p.talents?.hitPoisonMax, undefined);
  near(p.poisonBonus, 0.075, "só os fundamentais do veneno");
  // Os 10 pontos do Mestre vão para o Carrasco: os finalizadores, o crítico e o multiplicador.
  assert.deepEqual(trackBuild(hs, "duelista").f, [5, 5, 5, 5]);
  assert.deepEqual(trackBuild(hs, "carrasco").f, [5, 4, 5, 0]);
  assert.equal(fitSkillsToJobV2(CLS, 150, hs).changed, false);
});

test("migração: de uma mão e sem a Emboscada, o Envenenador vem inteiro, com o Mestre dos Venenos", () => {
  const slots = [
    "lamina-envenenada",
    "esquiva-sombria",
    "sequencia-letal",
    "fumaca",
  ];
  const hs = migrateSkillsV1(CLS, 150, v1(4, slots), ONE);
  assert.ok(hs);
  assert.deepEqual(hs.slots, slots);
  assert.equal(pointsSpentV2(hs), 149);
  assert.deepEqual(trackBuild(hs, "envenenador"), {
    f: [5, 5, 5, 5],
    n: [true, true, true, true],
    s: true,
    final: true,
  });
  assert.equal(patch(hs, 1).talents?.directCut, 0.15);
  assert.equal(fitSkillsToJobV2(CLS, 150, hs).changed, false);
});

test("migração: de escudo o assassino recebe o Duelista, com os slots dele", () => {
  const slots = [
    "esquiva-sombria",
    "lamina-envenenada",
    "sequencia-letal",
    "emboscada",
  ];
  const hs = migrateSkillsV1(CLS, 150, v1(4, slots), SHIELD);
  assert.ok(hs);
  assert.deepEqual(hs.slots, slots);
  assert.equal(pointsSpentV2(hs), 149);
  assert.deepEqual(trackBuild(hs, "duelista"), {
    f: [5, 5, 5, 5],
    n: [true, true, true, true],
    s: true,
    final: true,
  });
  assert.equal(fitSkillsToJobV2(CLS, 150, hs).changed, false);
});

test("migração: o assassino de tier baixo fica no tier dele, e o slot vazio recebe o Estripar", () => {
  // No tier 2 a build antiga só tinha três skills: sobra um slot, e o finalizador do T1 entra.
  const slots = ["lamina-envenenada", "esquiva-sombria", "sequencia-letal"];
  const hs = migrateSkillsV1(CLS, 20, v1(2, slots), TWO);
  assert.ok(hs);
  assert.equal(hs.tier, 2);
  assert.deepEqual(hs.slots, [...slots, "estripar"]);
  assert.equal(fitSkillsToJobV2(CLS, 20, hs).changed, false);
});
