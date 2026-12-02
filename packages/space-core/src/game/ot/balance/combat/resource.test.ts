import assert from "node:assert/strict";
import test from "node:test";

import { type ClassId } from "../content.ts";
import { type BalanceHero } from "../equipment.ts";
import { heroFighter } from "../fighter.ts";
import { balance as B } from "../formulas.ts";
import { conditionSchema } from "../protocol.ts";
import { reference as R } from "../reference.ts";
import { referenceSkills } from "../sim/encounters.ts";
import { fight } from "./fight.ts";
import {
  type EnemyInput,
  type FighterInput,
  type FightOptions,
  type ResourceInput,
  type SkillDef,
} from "./types.ts";

/**
 * Fase 3 do rework, peça 1: o recurso de classe na luta (Fúria, Fé, Foco…). Um número de 0 ao
 * máximo que enche por evento, as skills gastam e a IA lê. O critério da peça: quem não tem o campo
 * luta exatamente como antes.
 */

const L = 150;

const heroOf = (cls: ClassId): BalanceHero =>
  structuredClone(R.referenceBalanceHero(cls, L));

/** O lutador de referência da classe, com o kit dele (`kit`) ou só com as skills dadas. */
function fighterOf(cls: ClassId, skills?: SkillDef[]): FighterInput {
  const hero = heroOf(cls);
  const ref = R.referenceHero(cls, L);
  const f = heroFighter(hero, referenceSkills(cls, ref.tier, ref.job, false));
  return skills ? { ...f, skills } : f;
}

const resource = (extra: Partial<ResourceInput> = {}): ResourceInput => ({
  id: "furia",
  max: 100,
  start: 0,
  carryPct: 0.5,
  gain: [],
  ...extra,
});
const withRes = (
  f: FighterInput,
  extra: Partial<ResourceInput> = {},
): FighterInput => ({ ...f, resource: resource(extra) });

const skill = (id: string, extra: Partial<SkillDef> = {}): SkillDef => ({
  id,
  name: id,
  cooldownMs: 2000,
  manaPct: 0,
  condition: { kind: "sempre" },
  effects: [{ type: "dano", parts: [{ element: "fisico", coef: 1 }] }],
  ...extra,
});

const foe = (extra: Partial<EnemyInput> = {}): EnemyInput => ({
  archetype: "chefe",
  level: L,
  hp: 1e12,
  autoRaw: 0,
  attacksPerSecond: 1,
  ...extra,
});

const run = (
  party: FighterInput[],
  enemies: EnemyInput[] = [foe()],
  opts: Partial<FightOptions> = {},
) =>
  fight(party, enemies, {
    maxSeconds: 60,
    mode: "esperado",
    record: true,
    ...opts,
  });
const hero = (r: ReturnType<typeof run>) => r.heroes[0]!;
const res = (r: ReturnType<typeof run>) => hero(r).resource!;

const near = (actual: number, expected: number, tol: number, what: string) =>
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${what}: ${actual} contra ${expected} (±${tol})`,
  );

/** Sorteio com semente (mulberry32), para o modo aleatório. */
const seeded = (seed: number) => {
  let a = seed >>> 0;
  return {
    next() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
};

/** O resultado sem os campos que só existem com recurso, para comparar com quem não tem. */
const stripped = (r: ReturnType<typeof run>) => {
  const copy = structuredClone(r);
  for (const h of copy.heroes) {
    delete h.resource;
    delete h.carry.resource;
  }
  for (const f of copy.frames ?? []) delete f.r;
  return copy;
};

// ------------------------------------------------------------------ nada muda sem o campo

test("recurso: sem ganho nem custo, a luta é a mesma de quem não tem recurso", () => {
  const hitter = foe({ hp: 4e6, autoRaw: 900, attacksPerSecond: 1.2 });
  for (const cls of ["guerreiro", "paladino", "cacador"] as const) {
    const f = fighterOf(cls);
    // Modo esperado: a calibragem, com o kit de referência inteiro.
    assert.deepEqual(
      stripped(run([withRes(f)], [hitter])),
      stripped(run([f], [hitter])),
      `${cls}, esperado`,
    );
    // Modo aleatório: a mesma semente dá a mesma luta (o recurso não consome sorteio).
    const random = (seed: number) => ({
      mode: "aleatorio" as const,
      random: seeded(seed),
    });
    assert.deepEqual(
      stripped(run([withRes(f)], [hitter], random(7))),
      stripped(run([f], [hitter], random(7))),
      `${cls}, aleatório`,
    );
  }
});

test("recurso: quem não tem não ganha os campos novos no resultado nem no quadro", () => {
  const r = run([fighterOf("guerreiro")]);
  assert.equal(hero(r).resource, undefined);
  assert.equal("resource" in hero(r).carry, false);
  assert.ok(r.frames!.every((f) => !("r" in f)));
});

// ------------------------------------------------------------------ de onde vem

test("recurso: o golpe básico enche na proporção da chance de acertar, e o crítico soma", () => {
  const base = fighterOf("guerreiro", []);
  const mon = B.monsterStats("chefe", L);
  const pHit = 1 - B.heroMissChance(base.stats.hit, mon.flee, false);
  const pCrit = B.critChance(base.stats.critRating, mon.critRes, 0);
  assert.ok(pHit > 0.5 && pHit <= 1, `chance de acerto ${pHit}`);
  assert.ok(pCrit > 0 && pCrit < 1, `chance de crítico ${pCrit}`);

  const golpe = run([
    withRes(base, { max: 1e9, gain: [{ on: "golpe", value: 6 }] }),
  ]);
  const autos = hero(golpe).autos;
  assert.ok(autos > 10, `${autos} golpes básicos`);
  near(res(golpe).gained, autos * pHit * 6, 1e-6, "ganho por golpe");
  assert.equal(res(golpe).spent, 0);
  near(res(golpe).end, res(golpe).gained, 1e-9, "sem gasto, o fim é o ganho");

  const crit = run([
    withRes(base, { max: 1e9, gain: [{ on: "critico", value: 10 }] }),
  ]);
  near(res(crit).gained, autos * pHit * pCrit * 10, 1e-6, "ganho por crítico");
});

test("recurso: apanhar enche por 1% da vida máxima perdida", () => {
  const base = fighterOf("guerreiro", []);
  const r = run(
    [withRes(base, { max: 1e9, gain: [{ on: "sofrido", value: 1 }] })],
    [foe({ autoRaw: 600 })],
    { maxSeconds: 30 },
  );
  assert.ok(hero(r).alive);
  assert.ok(hero(r).taken > 0);
  near(
    res(r).gained,
    (hero(r).taken / base.stats.hp) * 100,
    1e-6,
    "ganho por dano sofrido",
  );
});

test("recurso: bloqueio e esquiva enchem a cada vez que acontecem", () => {
  const base = fighterOf("guerreiro", []);
  const r = run(
    [
      withRes(base, {
        max: 1e9,
        gain: [
          { on: "bloqueio", value: 4 },
          { on: "esquiva", value: 3 },
        ],
      }),
    ],
    [foe({ autoRaw: 300, attacksPerSecond: 2 })],
  );
  const h = hero(r);
  assert.ok(h.blocks > 0, `${h.blocks} bloqueios`);
  near(res(r).gained, h.blocks * 4 + h.dodges * 3, 1e-9, "ganho por defesa");
});

test("recurso: a skill dá o que promete ao sair, e lançar também conta", () => {
  const cry = skill("grito", { resourceGain: 15 });
  const base = fighterOf("guerreiro", [cry]);
  const r = run([withRes(base, { max: 1e9 })]);
  const casts = hero(r).casts.grito!;
  assert.ok(casts > 5, `${casts} lançamentos`);
  near(res(r).gained, casts * 15, 1e-9, "ganho da skill");

  const each = run([
    withRes(base, { max: 1e9, gain: [{ on: "lancar", value: 5 }] }),
  ]);
  near(res(each).gained, casts * (15 + 5), 1e-9, "ganho por lançar");
});

test("recurso: nunca passa do máximo", () => {
  const base = fighterOf("guerreiro", []);
  const r = run([withRes(base, { gain: [{ on: "golpe", value: 6 }] })]);
  assert.equal(res(r).end, 100);
  near(res(r).gained, 100, 1e-9, "só conta o que coube");
  assert.ok(r.frames!.every((f) => f.r![0]! <= 100));
});

// ------------------------------------------------------------------ para onde vai

test("recurso: a skill com custo espera o recurso, gasta ao sair e não sai sem ele", () => {
  const smash = skill("esmagador", { resourceCost: 40 });
  const base = fighterOf("guerreiro", [smash]);

  // Sem como encher: com 39 não sai nunca; com 40, uma vez, e zera.
  const dry = run([withRes(base, { start: 39 })]);
  assert.equal(hero(dry).casts.esmagador ?? 0, 0);
  assert.equal(res(dry).end, 39);
  const once = run([withRes(base, { start: 40 })]);
  assert.equal(hero(once).casts.esmagador, 1);
  assert.equal(res(once).spent, 40);
  assert.equal(res(once).end, 0);

  // Enchendo pelo golpe básico: sai menos vezes que a mesma skill sem custo, e a conta fecha.
  const free = run([fighterOf("guerreiro", [skill("esmagador")])]);
  const paid = run([withRes(base, { gain: [{ on: "golpe", value: 6 }] })]);
  const casts = hero(paid).casts.esmagador!;
  assert.ok(casts > 0 && casts < hero(free).casts.esmagador!);
  assert.equal(res(paid).spent, casts * 40);
  near(
    res(paid).end,
    res(paid).gained - res(paid).spent,
    1e-9,
    "o que entrou menos o que saiu",
  );
  assert.ok(r0(paid) >= 0, "o recurso não fica negativo");
});

/** O menor valor do recurso do herói 0 nos quadros. */
const r0 = (r: ReturnType<typeof run>) =>
  Math.min(...r.frames!.map((f) => f.r![0]!));

test("recurso: o custo só vale em quem tem recurso", () => {
  const smash = skill("esmagador", { resourceCost: 40 });
  const r = run([fighterOf("guerreiro", [smash])]);
  assert.ok(hero(r).casts.esmagador! > 5);
});

// ------------------------------------------------------------------ estados e IA

test("recurso: o estado por limiar liga no valor e desliga abaixo dele", () => {
  const base = fighterOf("guerreiro", []);
  const enraged = {
    states: [{ id: "enfurecido", min: 50, stat: "dano" as const, value: 0.1 }],
  };
  const plain = hero(run([base])).damage;
  near(
    hero(run([withRes(base, { ...enraged, start: 50 })])).damage / plain,
    1.1,
    1e-9,
    "Enfurecido, +10% de dano",
  );
  near(
    hero(run([withRes(base, { ...enraged, start: 49 })])).damage / plain,
    1,
    1e-12,
    "abaixo do limiar",
  );

  // O estado some quando a skill gasta o recurso para baixo do limiar.
  const smash = skill("esmagador", { resourceCost: 40, cooldownMs: 1000 });
  const spent = fight(
    [withRes({ ...base, skills: [smash] }, { ...enraged, start: 50 })],
    [foe()],
    { maxSeconds: 20, mode: "esperado", record: true },
  );
  const noState = fight(
    [withRes({ ...base, skills: [smash] }, { start: 50 })],
    [foe()],
    { maxSeconds: 20, mode: "esperado", record: true },
  );
  assert.equal(spent.heroes[0]!.casts.esmagador, 1);
  // A skill sai com 50 (ainda Enfurecido, +10% nela) e o resto da luta segue sem o estado.
  const extra = spent.heroes[0]!.damage - noState.heroes[0]!.damage;
  const skillDamage = noState.heroes[0]!.damage - noState.heroes[0]!.autoDamage;
  assert.ok(extra > 0, "a skill saiu com o estado ligado");
  assert.ok(
    extra <= skillDamage * 0.1 + noState.heroes[0]!.autoDamage * 0.1 * 0.2,
    "e o golpe básico depois dela não leva o bônus",
  );
});

test("recurso: o estado de redução vale no dano que chega", () => {
  const base = fighterOf("guerreiro", []);
  const hitter = [foe({ autoRaw: 600 })];
  const plain = hero(run([base], hitter, { maxSeconds: 20 })).taken;
  const guarded = hero(
    run(
      [
        withRes(base, {
          start: 30,
          states: [{ id: "firme", min: 30, stat: "reducao", value: 0.1 }],
        }),
      ],
      hitter,
      { maxSeconds: 20 },
    ),
  ).taken;
  near(guarded / plain, 0.9, 1e-9, "10% a menos de dano recebido");
});

test("recurso: a IA lê o recurso na condição da skill", () => {
  const gated = skill("redemoinho", {
    condition: { kind: "recurso", min: 50 },
  });
  const base = fighterOf("guerreiro", [gated]);
  assert.equal(hero(run([base])).casts.redemoinho ?? 0, 0, "sem recurso");
  assert.equal(
    hero(run([withRes(base, { start: 49 })])).casts.redemoinho ?? 0,
    0,
    "abaixo do pedido",
  );
  assert.ok(hero(run([withRes(base, { start: 50 })])).casts.redemoinho! > 5);
  // O painel manda a condição ao servidor: o protocolo a aceita.
  assert.ok(conditionSchema.safeParse({ kind: "recurso", min: 50 }).success);
  assert.ok(!conditionSchema.safeParse({ kind: "recurso" }).success);
});

// ------------------------------------------------------------------ entre as salas e na tela

test("recurso: uma parte passa de sala, e o que chega respeita o máximo", () => {
  const base = fighterOf("guerreiro", []);
  const first = run(
    [withRes(base, { gain: [{ on: "golpe", value: 2 }] })],
    [foe()],
    { maxSeconds: 20 },
  );
  const end = res(first).end;
  assert.ok(end > 10 && end < 100, `acabou com ${end}`);
  near(hero(first).carry.resource!, end * 0.5, 1e-9, "metade passa de sala");

  // Na sala seguinte ele começa com o que passou (e não com o `start`).
  const second = run([withRes(base, { start: 77 })], [foe()], {
    maxSeconds: 5,
    carry: [hero(first).carry],
  });
  near(res(second).end, end * 0.5, 1e-9, "começa com o que passou");
  const over = run([withRes(base)], [foe()], {
    maxSeconds: 5,
    carry: [{ ...hero(first).carry, resource: 500 }],
  });
  assert.equal(res(over).end, 100);
});

test("recurso: o quadro leva o recurso de cada herói, e −1 em quem não tem", () => {
  const fury = withRes(fighterOf("guerreiro", []), {
    gain: [{ on: "golpe", value: 6 }],
  });
  const r = run([fury, fighterOf("padre", [])], [foe()], { maxSeconds: 10 });
  const frames = r.frames!;
  assert.ok(frames.length > 5);
  for (const f of frames) {
    assert.equal(f.r!.length, 2);
    assert.equal(f.r![1], -1);
  }
  assert.equal(frames[0]!.r![0]! <= frames.at(-1)!.r![0]!, true);
  near(frames.at(-1)!.r![0]!, res(r).end, 0.05, "o último quadro é o fim");
});

test("recurso: o multiplicador de ganho vale em tudo o que enche", () => {
  const gain: ResourceInput["gain"] = [
    { on: "golpe", value: 6 },
    { on: "sofrido", value: 1 },
    { on: "lancar", value: 2 },
  ];
  const f = fighterOf("guerreiro", [skill("golpe", { resourceGain: 5 })]);
  const hitter = [foe({ autoRaw: 900 })];
  const plain = run([withRes(f, { max: 1e9, gain })], hitter);
  const more = run([withRes(f, { max: 1e9, gain, gainMult: 1.25 })], hitter);
  assert.ok(res(plain).gained > 100, `ganho de base ${res(plain).gained}`);
  near(res(more).gained, res(plain).gained * 1.25, 1e-6, "ganho com ×1,25");
});
