import assert from "node:assert/strict";
import test from "node:test";

import { fight } from "../../combat/fight.ts";
import type {
  Effect,
  EnemyInput,
  FighterInput,
  HeroCarry,
  SkillDef,
} from "../../combat/types.ts";
import { type ClassId, CLASSES, FAMILIES } from "../../content.ts";
import { DUNGEONS } from "../../dungeons/catalog.ts";
import { heroFighter } from "../../fighter.ts";
import { balance as B } from "../../formulas.ts";
import { reference as R } from "../../reference.ts";
import { simulateRun } from "../../run/simulate.ts";
import { limitFighter } from "../../sim/calibration.ts";
import { referenceSkills } from "../../sim/encounters.ts";
import {
  type HeroSkillsV2,
  type TrackBuild,
  emptyTrack,
  freshHeroSkillsV2,
} from "./build.ts";
import { compileBuildV2, compileSkillV2 } from "./compile.ts";
import { KITS_V2 } from "./index.ts";
import { planBuild, planFor } from "./plan.ts";
import type { ForkPick, SkillContentV2 } from "./schema.ts";

/**
 * A ficha do Monge (08a), a primeira classe que nasceu na build nova (Fase 5 do rework): o Chi, o
 * Dano Adiado e a dívida, a purga, o Interpor, a Serenidade e as três trilhas. A prova de que nada
 * é inerte na luta está em `inert.test.ts`; as decisões de número, no D101 (`99-lacunas.md`).
 */

const CLS = "monge";
const kit = KITS_V2[CLS]!;
const L = 150;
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
const near = (actual: number, expected: number, what: string, rel = 1e-9) =>
  assert.ok(
    Math.abs(actual - expected) <= rel * Math.max(1, Math.abs(expected)),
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
const FULL: Partial<TrackBuild> = {
  f: [5, 5, 5, 5],
  n: [true, true, true, true],
  s: true,
  final: true,
};
const patch = (hs: HeroSkillsV2) => {
  const p = compileBuildV2(kit, hs, { hands: 2 }, B);
  assert.ok(p.talents, "a build traz talentos");
  return { ...p, talents: p.talents };
};
const skillOf = (p: ReturnType<typeof patch>, id: string): SkillDef => {
  const s = p.skills.find((x) => x.id === id);
  assert.ok(s, `skill ${id} no lutador`);
  return s;
};

/** O monge de referência do nível, com a build dada. */
const monk = (hs: HeroSkillsV2): FighterInput =>
  heroFighter(structuredClone(R.referenceBalanceHero(CLS, L)), hs);
/** Um aliado de dano da build antiga (não é tanque: é nele que o golpe mirado cai). */
function hunter(): FighterInput {
  const ref = R.referenceHero("cacador", L);
  return heroFighter(
    structuredClone(R.referenceBalanceHero("cacador", L)),
    referenceSkills("cacador", ref.tier, ref.job, false),
  );
}

const HIT = R.monsterHits(L).chefe;
const boss = (o: Partial<EnemyInput> = {}): EnemyInput => ({
  archetype: "chefe",
  level: L,
  hp: 1e12,
  autoRaw: HIT * 0.5,
  attacksPerSecond: 1,
  ...o,
});
/** Um chefe que não bate: para ver só o que o monge já trazia. */
const idle = (): EnemyInput => boss({ autoRaw: 0 });
const run = (
  party: FighterInput[],
  foes: EnemyInput[],
  seconds: number,
  carry?: (HeroCarry | undefined)[],
) =>
  fight(party, foes, {
    maxSeconds: seconds,
    mode: "esperado",
    ...(carry ? { carry } : {}),
  });
/** O que o herói leva para a sala: a vida cheia, com o Chi e a dívida pedidos. */
function carryOf(
  f: FighterInput,
  o: { debt?: number; chi?: number; hpPct?: number } = {},
): HeroCarry {
  const c = run([f], [idle()], 0.1).heroes[0]!.carry;
  return {
    ...c,
    hp: f.stats.hp * (o.hpPct ?? 1),
    cooldowns: {},
    ...(o.chi !== undefined ? { resource: o.chi } : {}),
    ...(o.debt !== undefined ? { debt: o.debt } : {}),
  };
}

/** Sem a purga e sem a Serenidade: o Dano Adiado sozinho. */
const PLAIN = [
  "palma-de-ferro",
  "chute-giratorio",
  "ponto-de-pressao",
  "palma-trovejante",
];

// ------------------------------------------------------------------ a ficha

test("ficha: 8 skills (3 no T1, 2 no T2, 2 no T3, 1 no T4), a Exposição no T2 e 3 trilhas", () => {
  assert.equal(kit.skills.length, 8);
  const perTier = [1, 2, 3, 4].map(
    (t) => kit.skills.filter((s) => s.tier === t).length,
  );
  assert.deepEqual(perTier, [3, 2, 2, 1]);
  assert.deepEqual(
    kit.skills
      .filter((s) => s.signature)
      .map((s) => [s.id, s.tier, s.signature]),
    [["ponto-de-pressao", 2, "exposicao"]],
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
});

test("classe: tanque de armadura leve, só arma de duas mãos e nenhuma mão secundária", () => {
  const c = CLASSES[CLS];
  assert.equal(c.role, "tanque");
  assert.equal(c.armor, "leve");
  assert.deepEqual(c.offhands, []);
  assert.ok(c.weapons.length > 0);
  for (const w of c.weapons) assert.equal(FAMILIES[w].hands, 2, w);
  assert.equal(c.referenceOffhand, null);
  assert.ok(c.weapons.includes(c.referenceWeapon));
  // As builds recomendadas usam as três armas da classe.
  assert.deepEqual(
    [...new Set(kit.plans.map((p) => p.family))].sort(),
    [...c.weapons].sort(),
  );
});

test("Chi: 0 a 5, um a cada 3 golpes básicos e um por esquiva com limite de 1 por segundo", () => {
  const r = kit.resource!;
  assert.equal(r.id, "chi");
  assert.equal(r.max, 5);
  assert.equal(r.start, 0);
  assert.equal(r.carryPct, 1);
  const hit = r.gain.find((g) => g.on === "golpe")!;
  near(hit.value * 3, 1, "três golpes dão um Chi");
  const dodge = r.gain.find((g) => g.on === "esquiva")!;
  assert.equal(dodge.value, 1);
  assert.equal(dodge.everyMs, 1000);
});

test("Palma de Ferro conta 2 golpes para o Chi; a Sequência conta 3 e a Palma Pesada, 1", () => {
  assert.equal(compiled("palma-de-ferro").resourceHits, 2);
  // A segunda bifurcação só vale do rank 8 em diante.
  assert.equal(compiled("palma-de-ferro", 10, [null, "a"]).resourceHits, 3);
  assert.equal(compiled("palma-de-ferro", 10, [null, "b"]).resourceHits, 1);
  assert.equal(compiled("palma-de-ferro", 7, [null, "a"]).resourceHits, 2);
  // Na luta: um uso da Palma dá 2/3 de Chi a mais que os golpes básicos dariam.
  const f = monk(build(["palma-de-ferro"]));
  const without = monk(build([]));
  const a = run([f], [idle()], 1.5).heroes[0]!;
  const b = run([without], [idle()], 1.5).heroes[0]!;
  assert.equal(a.casts["palma-de-ferro"], 1);
  near(a.resource!.gained - b.resource!.gained, 2 / 3, "o Chi da Palma", 1e-6);
});

test("os inatos: 30% de Dano Adiado em 6 s, 60% do golpe grande e +15% de esquiva", () => {
  const p = patch(build(PLAIN));
  assert.deepEqual(p.talents.stagger, { pct: 0.3, seconds: 6 });
  assert.deepEqual(p.talents.staggerBig, { above: 0.25, extra: 0.3 });
  near(p.dodgeBonus, 0.15, "Corpo Leve");
});

// ------------------------------------------------------------------ o Dano Adiado

test("Dano Adiado: não diminui o total, espalha", () => {
  const f = monk(build(PLAIN));
  const plain: FighterInput = {
    ...f,
    talents: { ...f.talents, noStagger: true },
  };
  // Um chefe fraco: sem cura na sala, os dois precisam durar a luta para a conta fechar.
  const weak = boss({ autoRaw: HIT * 0.05 });
  const a = run([f], [weak], 30).heroes[0]!;
  const b = run([plain], [weak], 30).heroes[0]!;
  assert.ok(a.alive && b.alive, "os dois duram a luta");
  assert.ok(a.debt, "o resultado traz a dívida");
  assert.ok(a.debt.deferred > 0);
  assert.equal(a.debt.purged, 0);
  near(a.debt.deferred, a.debt.paid + a.debt.end, "adiado = pago + por pagar");
  // O que entrou com vida mais o que ainda falta pagar é o que entraria sem o adiamento.
  near(a.taken + a.debt.end, b.taken, "o total é o mesmo", 1e-9);
  assert.equal(b.debt?.deferred ?? 0, 0, "sem Dano Adiado não há dívida");
});

test("Dano Adiado: 30% do golpe comum e 60% do golpe maior que 25% da vida máxima", () => {
  const f = monk(build(PLAIN));
  const share = (autoRaw: number) => {
    const r = run([f], [boss({ autoRaw, attacksPerSecond: 0.5 })], 3.5)
      .heroes[0]!;
    assert.ok(r.debt && r.debt.deferred > 0, "o golpe entrou");
    return r.debt.deferred / (r.taken + r.debt.end);
  };
  near(share(HIT * 0.2), 0.3, "o golpe comum", 1e-6);
  // Grande, mas sem derrubar: morto, o que passou da vida não entra na conta.
  near(share(f.stats.hp * 0.9), 0.6, "o golpe grande", 1e-6);
});

test("a dívida segue para a próxima sala e é paga lá em 6 s", () => {
  const f = monk(build(PLAIN));
  const first = run([f], [boss()], 5).heroes[0]!;
  assert.ok(first.carry.debt && first.carry.debt > 0);
  near(first.carry.debt, first.debt!.end, "o que ficou por pagar");
  const owed = first.carry.debt;
  const second = run([f], [idle()], 8, [first.carry]).heroes[0]!;
  near(second.debt!.paid, owed, "pagou tudo na sala seguinte", 1e-6);
  near(second.debt!.end, 0, "não deve mais nada", 1e-6);
  assert.equal(second.carry.debt, undefined);
  near(second.taken, owed, "pagou com vida", 1e-6);
});

test("a dívida mata: o que não foi apagado nem curado é pago até o fim", () => {
  const f = monk(build(PLAIN));
  const c = carryOf(f, { debt: f.stats.hp * 1.5 });
  const r = run([f], [idle()], 8, [c]);
  assert.equal(r.heroes[0]!.alive, false);
  assert.equal(r.win, false);
});

// ------------------------------------------------------------------ Purgar Tormento

test("Purgar Tormento: gasta 2 de Chi e apaga metade da dívida; espera a dívida grande", () => {
  const f = monk(build(["purgar-tormento"]));
  const owed = f.stats.hp * 0.5;
  const r = run([f], [idle()], 0.5, [carryOf(f, { debt: owed, chi: 5 })])
    .heroes[0]!;
  assert.equal(r.casts["purgar-tormento"], 1);
  assert.equal(r.resource!.spent, 2);
  // Metade do que devia na hora (já tinha pago uma parte dos primeiros instantes).
  assert.ok(r.debt!.purged <= owed * 0.5 + 1e-6);
  assert.ok(r.debt!.purged >= owed * 0.5 * 0.95, `apagou ${r.debt!.purged}`);
  near(r.debt!.paid + r.debt!.purged + r.debt!.end, owed, "a conta fecha", 1e-6);
  // Dívida pequena e Chi por encher: guarda o Chi.
  const small = run([f], [idle()], 0.5, [
    carryOf(f, { debt: f.stats.hp * 0.2, chi: 4 }),
  ]).heroes[0]!;
  assert.equal(small.casts["purgar-tormento"] ?? 0, 0);
  // Com o Chi cheio, apaga a pequena também: o que entrasse a mais não caberia.
  const full = run([f], [idle()], 0.5, [
    carryOf(f, { debt: f.stats.hp * 0.2, chi: 5 }),
  ]).heroes[0]!;
  assert.equal(full.casts["purgar-tormento"], 1);
});

test("Purgar Tormento: as quatro opções (80% por 3 de Chi, cura, dano em todos)", () => {
  const owed = (f: FighterInput) => f.stats.hp * 0.5;
  // No rank 10 (as bifurcações abrem no 4 e no 8) a purga já cresceu na taxa de apoio.
  const PCT = Math.min(1, 0.8 * SUPPORT);
  const one = (forks: (ForkPick | null)[], hpPct = 1) => {
    const f = monk(
      build(["purgar-tormento"], {
        rank: 10,
        forks: { "purgar-tormento": forks },
      }),
    );
    const r = run([f], [idle()], 0.5, [
      carryOf(f, { debt: owed(f), chi: 5, hpPct }),
    ]);
    return { f, h: r.heroes[0]!, left: r.enemiesLeft[0]! };
  };
  const complete = one(["a", null]);
  assert.equal(complete.h.resource!.spent, 3);
  assert.ok(complete.h.debt!.purged >= owed(complete.f) * PCT * 0.95);
  assert.ok(complete.h.debt!.purged <= owed(complete.f) * PCT + 1e-6);
  const base = one([null, null], 0.5);
  const heal = one(["b", null], 0.5);
  near(heal.h.debt!.purged, base.h.debt!.purged, "apaga o mesmo", 1e-9);
  // A cura não tem dono (não entra no medidor de ninguém): aparece na vida com que ele sai.
  near(
    heal.h.carry.hp - base.h.carry.hp,
    heal.h.debt!.purged * 0.25,
    "Transmutar a Dor: 25% do apagado vira cura",
    1e-6,
  );
  const echo = one([null, "a"]);
  assert.ok(echo.h.damage > 0, "Eco da Dor: o apagado vira dano");
  assert.ok(echo.left < one([null, null]).left);
  assert.equal(
    effect(compiled("purgar-tormento", 10, [null, "a"]), "purga").burstPct,
    0.5,
  );
});

test("a purga, o corte do Interpor e o tempo da Serenidade sobem com o rank na taxa de apoio", () => {
  near(effect(compiled("purgar-tormento"), "purga").pct, 0.5, "purga no rank 1");
  near(
    effect(compiled("purgar-tormento", 10), "purga").pct,
    0.5 * SUPPORT,
    "purga no rank 10",
  );
  // A Purga Completa no rank 10 passaria de tudo: para em 100%.
  near(
    effect(compiled("purgar-tormento", 10, ["a", null]), "purga").pct,
    Math.min(1, 0.8 * SUPPORT),
    "Purga Completa no rank 10",
  );
  near(effect(compiled("interpor", 10), "interpor").cut, 0.4 * SUPPORT, "corte");
  assert.equal(
    effect(compiled("serenidade", 10), "serenidade").durationMs,
    Math.round((6000 * SUPPORT) / 100) * 100,
  );
});

// ------------------------------------------------------------------ o Chi da esquiva

test("o Chi da esquiva tem limite de 1 por segundo; Fluir tira o limite e dobra", () => {
  const swarm = Array.from({ length: 6 }, () =>
    boss({ archetype: "lacaio", autoRaw: 1, attacksPerSecond: 2 }),
  );
  const only = (forks: (ForkPick | null)[]) => {
    const f = monk(
      build(["postura-do-salgueiro"], {
        rank: 10,
        forks: { "postura-do-salgueiro": forks },
      }),
    );
    // Só o Chi da esquiva, e sem teto, para contar o que entrou.
    const input: FighterInput = {
      ...f,
      resource: {
        ...f.resource!,
        max: 1000,
        gain: f.resource!.gain.filter((g) => g.on === "esquiva"),
      },
    };
    return run([input], swarm, 20).heroes[0]!;
  };
  const base = only([null, null]);
  assert.ok(base.dodges > 30, `esquivas: ${base.dodges}`);
  assert.ok(base.resource!.gained <= 21, `Chi: ${base.resource!.gained}`);
  assert.ok(base.resource!.gained >= 18, `Chi: ${base.resource!.gained}`);
  const flow = only([null, "a"]);
  assert.ok(
    flow.resource!.gained > base.resource!.gained * 1.5,
    `com Fluir: ${flow.resource!.gained}`,
  );
});

// ------------------------------------------------------------------ Interpor

test("Interpor: o golpe mirado no aliado vem para o monge, com −40%", () => {
  const ally = hunter();
  const foe = boss({
    autoRaw: 1,
    charge: { everySeconds: 6, mult: ally.stats.hp * 4 },
  });
  const without = run([monk(build(PLAIN)), ally], [foe], 7.5);
  assert.equal(without.heroes[1]!.alive, false, "sem o Interpor o aliado cai");
  const withIt = run(
    [monk(build(["interpor", "palma-de-ferro", "ponto-de-pressao"])), ally],
    [foe],
    7.5,
  );
  assert.equal(withIt.heroes[0]!.casts.interpor, 1);
  assert.equal(withIt.heroes[1]!.alive, true, "com o Interpor o aliado fica");
  assert.ok(withIt.heroes[0]!.alive, "o monge aguenta o golpe desviado");
  const got = withIt.heroes[0]!;
  const before = without.heroes[0]!;
  assert.ok(
    got.taken + got.debt!.end > before.taken + before.debt!.end + ally.stats.hp,
    "o golpe entrou no monge",
  );
});

// ------------------------------------------------------------------ Serenidade

test("Serenidade: o golpe anunciado vira dívida inteiro", () => {
  // Um Golpe Pesado que, sem a Serenidade, tira mais que a vida do monge de uma vez.
  const foe = (hp: number) =>
    boss({ autoRaw: 1, buster: { everySeconds: 8, mult: hp * 6 } });
  const plain = monk(build(PLAIN));
  const calm = monk(build(["serenidade", "palma-de-ferro"]));
  const dead = run([plain], [foe(plain.stats.hp)], 8.3).heroes[0]!;
  assert.equal(dead.alive, false, "sem a Serenidade o golpe derruba");
  const alive = run([calm], [foe(calm.stats.hp)], 8.3).heroes[0]!;
  assert.equal(alive.casts.serenidade, 1);
  assert.equal(alive.alive, true, "com a Serenidade o golpe vira dívida");
  assert.ok(alive.debt!.end > calm.stats.hp, "e a dívida passa da vida dele");
});

test("Serenidade: enquanto dura, o Chi não é gasto", () => {
  const f = monk(build(["serenidade", "palma-trovejante"]));
  // Com a vida abaixo de 40% a Serenidade sai na hora.
  const calm = run([f], [idle()], 3, [carryOf(f, { chi: 5, hpPct: 0.3 })])
    .heroes[0]!;
  assert.equal(calm.casts.serenidade, 1);
  assert.equal(calm.casts["palma-trovejante"], 1);
  assert.equal(calm.resource!.spent, 0);
  // Sem ela, a mesma Palma gasta o Chi que custa.
  const alone = monk(build(["palma-trovejante"]));
  const spent = run([alone], [idle()], 3, [carryOf(alone, { chi: 5 })])
    .heroes[0]!;
  assert.equal(spent.casts["palma-trovejante"], 1);
  assert.ok(spent.resource!.spent > 0);
});

// ------------------------------------------------------------------ as trilhas

test("Montanha inteira: 60% de Dano Adiado em 8 s, 75% do golpe grande, e não esquiva", () => {
  const p = patch(build(PLAIN, { tree: { montanha: FULL } }));
  near(p.talents.stagger!.pct, 0.6, "Fôlego de Pedra e Inabalável");
  assert.equal(p.talents.stagger!.seconds, 8);
  near(p.talents.staggerBig!.extra, 0.45, "Pele de Pedra");
  assert.equal(p.talents.noDodge, true);
  assert.equal(p.talents.debtHot, 1);
  assert.deepEqual(p.talents.debtGuard, { above: 0.3, cut: 0.15, threat: 0.5 });
  assert.equal(skillOf(p, "palma-de-ferro").id, "palma-de-ferro");
  const f = monk(build(PLAIN, { tree: { montanha: FULL } }));
  assert.equal(run([f], [boss()], 10).heroes[0]!.dodges, 0);
  // Meditação em Luta: duas cargas de Purgar Tormento.
  const purge = skillOf(
    patch(build(["purgar-tormento"], { tree: { montanha: FULL } })),
    "purgar-tormento",
  );
  assert.equal(purge.charges, 2);
});

test("Vendaval inteiro: +50% de esquiva com teto de 75%, sem Dano Adiado e com +20% no que entra", () => {
  const p = patch(build(PLAIN, { tree: { vendaval: FULL } }));
  near(p.dodgeBonus, 0.15 + 0.1 + 0.25, "Corpo Leve, Pés Leves e Intocável");
  assert.equal(p.talents.dodgeCap, 0.75);
  assert.equal(p.talents.noStagger, true);
  assert.equal(p.talents.takenMore, 0.2);
  assert.equal(p.talents.dodgeCrit, true);
  assert.equal(p.talents.impetoHaste, true);
  assert.deepEqual(p.talents.dodgeCombo, {
    every: 5,
    skill: "palma-de-ferro",
    hits: 5,
  });
  const f = monk(build(PLAIN, { tree: { vendaval: FULL } }));
  const r = run([f], [boss()], 10).heroes[0]!;
  assert.equal(r.debt?.deferred ?? 0, 0, "o Intocável não adia nada");
  assert.ok(r.dodges > 0);
});

test("Punho de Ferro inteiro: não provoca, e a Palma Trovejante espera 5 de Chi e gasta tudo", () => {
  const p = patch(build(PLAIN, { tree: { "punho-de-ferro": FULL } }));
  assert.equal(p.talents.noTaunt, true);
  assert.deepEqual(p.talents.breakOwn, { seconds: 2 });
  assert.equal(skillOf(p, "palma-de-ferro").threatMult ?? 1, 1);
  assert.equal(skillOf(p, "chute-giratorio").threatMult ?? 1, 1);
  const thunder = skillOf(p, "palma-trovejante");
  assert.deepEqual(thunder.resourceDump, { above: 3, perPoint: 0.5 });
  assert.deepEqual(thunder.condition, [
    { kind: "recurso", min: 5 },
    { kind: "chefeVulneravel", strict: true },
  ]);
  assert.ok(thunder.hooks?.some((h) => h.on === "quebra"));
  assert.ok(thunder.hooks?.some((h) => h.on === "alvoVulneravel"));
  assert.deepEqual(skillOf(p, "ponto-de-pressao").vulnerable, { ready: true });
  assert.deepEqual(p.resource?.perPoint, { stat: "dano", value: 0.03 });
});

// ------------------------------------------------------------------ as builds

test("builds recomendadas: as três montam, e os slots do herói escolhem a build", () => {
  for (const plan of kit.plans) {
    const hs = planBuild(CLS, 150, plan);
    assert.deepEqual(hs.slots, plan.slots, plan.id);
    assert.equal(plan.wield, "duasMaos");
    for (const id of plan.slots)
      assert.deepEqual(hs.forks[id], plan.forks[id], `${plan.id}: ${id}`);
  }
  assert.equal(kit.plans[0]!.id, "montanha");
  assert.equal(kit.solo, "vendaval-solo");
  const pick = (slots: string[]) =>
    planFor(kit, { hands: 2, shield: false }, slots).id;
  assert.equal(pick(["palma-de-ferro", "purgar-tormento"]), "montanha");
  assert.equal(
    pick(["palma-de-ferro", "postura-do-salgueiro", "chute-giratorio"]),
    "vendaval-solo",
  );
  assert.equal(pick(["interpor", "palma-trovejante"]), "guarda-costas");
});

// ------------------------------------------------------------------ no mundo das sete

// O mundo é calibrado com as sete classes do lançamento (D101: o Monge nasceu fora das âncoras e
// dos grupos de calibragem). Estas travas dizem que ele cabe nesse mundo no lugar do tanque.
const closest = (kind: "masmorra" | "regional", level: number) =>
  DUNGEONS.filter((d) => d.kind === kind).reduce((a, b) =>
    Math.abs(b.level - level) < Math.abs(a.level - level) ? b : a,
  );
const wins = (kind: "masmorra" | "regional", level: number, rest: ClassId[]) => {
  const d = closest(kind, level);
  const party = ([CLS, ...rest] as ClassId[]).map((c) =>
    limitFighter(c, d.level),
  );
  return simulateRun(d, party, { mode: "esperado" }).outcome === "vitoria";
};

test("o Monge de tanque: o grupo de 5 no limite vence as Masmorras 70, 150, 290 e 490", () => {
  for (const L of [70, 150, 290, 490])
    for (const healer of ["padre", "druida"] as const)
      assert.ok(
        wins("masmorra", L, [healer, "mago", "cacador", "assassino"]),
        `Masmorra ${L} com ${healer}`,
      );
});

test("o Monge de tanque: o grupo de 4 no limite vence o Chefe das Regiões 100, 300 e 500", () => {
  for (const L of [100, 300, 500])
    for (const rest of [
      ["padre", "druida", "cacador"],
      ["padre", "mago", "assassino"],
    ] as ClassId[][])
      assert.ok(wins("regional", L, rest), `Região ${L} com ${rest.join("+")}`);
});
