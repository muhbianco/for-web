import assert from "node:assert/strict";
import test from "node:test";

import { type ClassId, type FamilyId, FAMILIES } from "../content.ts";
import { type BalanceHero } from "../equipment.ts";
import { heroFighter } from "../fighter.ts";
import { balance as B } from "../formulas.ts";
import { reference as R } from "../reference.ts";
import { referenceSkills } from "../sim/encounters.ts";
import { fight } from "./fight.ts";
import {
  type EnemyInput,
  type FighterInput,
  type FightOptions,
  type HeroCarry,
  type ResourceInput,
  type SkillDef,
  type Talents,
  FOE_BASE,
} from "./types.ts";

/**
 * Fase 3 do rework, peça 2: o que a build nova pede do motor. A Postura (o núcleo; o tamanho da
 * barra de cada chefe é da Fase 4), os nós de trilha que mudam uma regra (`Talents`) e os efeitos e
 * ganchos novos das bifurcações. Cada teste liga uma coisa só no mesmo lutador e confere o que muda.
 */

const L = 150;
/** Recarga de uma skill que só deve sair uma vez na luta (o corte de recarga não a traz de volta). */
const ONCE = 600000;

function heroOf(cls: ClassId, family?: FamilyId): BalanceHero {
  const h = structuredClone(R.referenceBalanceHero(cls, L));
  if (family) {
    h.equipment.arma = { ...h.equipment.arma!, family };
    if (FAMILIES[family].hands === 2) delete h.equipment.secundaria;
  }
  return h;
}

/** O lutador de referência da classe só com as skills dadas (sem elas, só o golpe básico). */
function fighterOf(
  cls: ClassId,
  skills: SkillDef[] = [],
  family?: FamilyId,
): FighterInput {
  const ref = R.referenceHero(cls, L);
  const f = heroFighter(
    heroOf(cls, family),
    referenceSkills(cls, ref.tier, ref.job, false),
  );
  return { ...f, skills };
}

const withTalents = (f: FighterInput, talents: Talents): FighterInput => ({
  ...f,
  talents,
});
const withRes = (
  f: FighterInput,
  extra: Partial<ResourceInput> = {},
): FighterInput => ({
  ...f,
  resource: {
    id: "furia",
    max: 100,
    start: 0,
    carryPct: 0.5,
    gain: [],
    ...extra,
  },
});
/** Sem poções: a vida só muda pelo que o teste mede. */
const dry = (f: FighterInput): FighterInput => ({
  ...f,
  potions: { ...f.potions, stock: 0 },
});

const skill = (id: string, extra: Partial<SkillDef> = {}): SkillDef => ({
  id,
  name: id,
  cooldownMs: 2000,
  manaPct: 0,
  condition: { kind: "sempre" },
  effects: [{ type: "dano", parts: [{ element: "fisico", coef: 1 }] }],
  ...extra,
});
/** Uma skill que não faz nada além de sair (um buff de valor zero). */
const idle = (id: string, extra: Partial<SkillDef> = {}): SkillDef =>
  skill(id, {
    effects: [
      {
        type: "buff",
        target: "proprio",
        stat: "poder",
        value: 0,
        durationMs: 1000,
      },
    ],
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
const minion = (extra: Partial<EnemyInput> = {}): EnemyInput =>
  foe({ archetype: "lacaio", ...extra });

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
type Run = ReturnType<typeof run>;
const hero = (r: Run, i = 0) => r.heroes[i]!;
const skillDamage = (r: Run, i = 0) =>
  hero(r, i).damage - hero(r, i).autoDamage;

/** A soma do que os eventos gravados dizem que `from` causou em `to` pela fonte `source`. */
const eventSum = (r: Run, source: string, from?: number, to?: number) =>
  (r.frames ?? [])
    .flatMap((f) => f.e)
    .reduce(
      (n, e) =>
        n +
        (e.k === "magia" &&
        e.s === source &&
        !("cura" in e && e.cura) &&
        (from === undefined || e.a === from) &&
        (to === undefined || e.b === to)
          ? e.v
          : 0),
      0,
    );

/** O herói começa a luta com esta fração da vida (e o resto como se viesse de outra sala). */
const startAt = (f: FighterInput, hpPct: number): HeroCarry => ({
  hp: f.stats.hp * hpPct,
  mp: f.stats.mp,
  alive: true,
  pots: 0,
  cooldowns: {},
  revived: false,
  cheatedDeath: false,
});

const near = (actual: number, expected: number, tol: number, what: string) =>
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${what}: ${actual} contra ${expected} (±${tol})`,
  );
const between = (actual: number, lo: number, hi: number, what: string) =>
  assert.ok(
    actual >= lo && actual <= hi,
    `${what}: ${actual} fora de ${lo}–${hi}`,
  );

// ------------------------------------------------------------------ Postura

test("Postura: sem o campo no inimigo, o impacto não faz nada e o resultado não ganha campos", () => {
  const f = fighterOf("guerreiro", [skill("golpe", { impact: 50 })]);
  const r = run([f]);
  assert.equal(r.breaks, undefined);
  assert.ok(r.frames!.every((x) => !("pp" in x)));
  assert.deepEqual(
    run([fighterOf("guerreiro", [skill("golpe")])]).heroes[0]!.damage,
    hero(r).damage,
  );
});

test("Postura: o impacto enche a barra, a quebra deixa Vulnerável e a barra volta maior", () => {
  const f = fighterOf("guerreiro", [skill("golpe", { impact: 30 })]);
  const boss = foe({ posture: { max: 100 } });
  const r = run([f], [boss]);
  const pp = r.frames!.map((x) => x.pp![0]!);
  // 30, 60, 90 e o quarto golpe quebra: a barra aparece subindo e volta a zero.
  assert.ok(
    pp.some((v) => v >= 60),
    "a barra sobe",
  );
  const firstBreak = pp.findIndex((v, i) => i > 0 && v < pp[i - 1]!);
  assert.ok(firstBreak > 0, "a barra zera na quebra");
  // A barra cresce 30% a cada quebra: 4 golpes na primeira, 5 na segunda (130), 6 na terceira.
  between(r.breaks!, 3, 6, "quebras em 60 s");
  // Vulnerável: o debuff aparece no inimigo.
  const statuses = r.frames!.flatMap((x) => x.u?.x[0] ?? []);
  assert.ok(statuses.some((s) => s.s === "vulneravel"));
  // O nó de impacto quebra antes.
  const strong = run([withTalents(f, { impact: 0.4 })], [boss]);
  const ppStrong = strong.frames!.map((x) => x.pp![0]!);
  const strongBreak = ppStrong.findIndex(
    (v, i) => i > 0 && v < ppStrong[i - 1]!,
  );
  assert.ok(strongBreak < firstBreak, "com +40% de impacto quebra antes");
});

test("Postura: Vulnerável sofre +25% e não age", () => {
  // Barra de 1 que não cresce e uma skill que só dá impacto: o chefe passa a luta Vulnerável.
  // A recarga é curta de propósito: Vulnerável não acumula impacto, então a janela seguinte só
  // abre no primeiro golpe depois que a anterior fecha.
  // De martelo: a espada revida a cada bloqueio, e o chefe que não age não é bloqueado.
  const breaker = idle("quebra", { impact: 1, cooldownMs: 1000 });
  const f = fighterOf("guerreiro", [breaker], "martelo");
  const quiet = fighterOf(
    "guerreiro",
    [idle("quebra", { cooldownMs: 1000 })],
    "martelo",
  );
  const boss = (posture: boolean, autoRaw: number) =>
    foe({
      autoRaw,
      ...(posture ? { posture: { max: 1, growth: 0 } } : {}),
    });
  // O dano, com um chefe que não bate.
  const still = run([f], [boss(true, 0)], { maxSeconds: 30 });
  const up =
    still.frames!.filter((x) =>
      (x.u?.x[0] ?? []).some((st) => st.s === "vulneravel"),
    ).length / still.frames!.length;
  assert.ok(up > 0.6, `Vulnerável em ${Math.round(up * 100)}% dos segundos`);
  // +25% enquanto Vulnerável: o ganho da luta acompanha o tempo de janela.
  near(
    hero(still).damage /
      hero(run([quiet], [boss(false, 0)], { maxSeconds: 30 })).damage,
    1 + B.cfg.posture.vulnerableBonus * up,
    0.03,
    "dano com o chefe Vulnerável",
  );
  // E o que ele deixa de bater.
  const open = run([f], [boss(true, 800)], { maxSeconds: 30 });
  const closed = run([quiet], [boss(false, 800)], { maxSeconds: 30 });
  assert.ok(hero(closed).taken > 0);
  assert.ok(
    hero(open).taken < hero(closed).taken * 0.25,
    `Vulnerável quase não bate: ${hero(open).taken} contra ${hero(closed).taken}`,
  );
});

test("Postura: a quebra cancela o Golpe Pesado que estava anunciado", () => {
  const boss = (posture: boolean) =>
    foe({
      autoRaw: 200,
      buster: { everySeconds: 10, mult: 3 },
      ...(posture ? { posture: { max: 1, growth: 0 } } : {}),
    });
  // A skill só sai com o chefe preparando o golpe: a quebra cai dentro da janela do aviso.
  const guard = idle("escudada", {
    impact: 1,
    cooldownMs: 3000,
    condition: { kind: "chefePreparando" },
  });
  const f = fighterOf("guerreiro", [guard]);
  const plain = run([f], [boss(false)]);
  const broken = run([f], [boss(true)]);
  assert.ok(eventSum(plain, "golpe-pesado") > 0, "sem Postura o golpe sai");
  assert.equal(eventSum(broken, "golpe-pesado"), 0, "com a quebra, nunca sai");
  assert.ok(broken.breaks! >= 3);
});

test("Postura: Ataque Coordenado dá crítico ao grupo na janela e Carga! devolve a skill do aliado", () => {
  const breaker = idle("quebra", { impact: 1, cooldownMs: 20000 });
  const boss = foe({ posture: { max: 1, growth: 0 } });
  const long = skill("meteoro", { cooldownMs: ONCE });
  // A quebra sai a cada ~20 s (a recarga do guerreiro tem o corte dele).
  const ally = fighterOf("mago", [long]);
  const lead = (talents: Talents) =>
    withTalents(fighterOf("guerreiro", [breaker]), talents);

  // Sem os nós: a skill longa do aliado sai uma vez em 45 s.
  const base = run([ally, lead({})], [boss], { maxSeconds: 45 });
  assert.equal(hero(base, 0).casts.meteoro, 1);
  assert.ok(base.breaks! >= 2);
  // Carga!: cada quebra devolve a skill do primeiro slot do aliado (a primeira é a do começo).
  const charge = run([ally, lead({ breakReset: true })], [boss], {
    maxSeconds: 45,
  });
  assert.equal(hero(charge, 0).casts.meteoro, 1 + charge.breaks!);
  assert.equal(
    hero(charge, 1).casts.quebra,
    hero(base, 1).casts.quebra,
    "a do guerreiro, não",
  );
  // Ataque Coordenado: o buff de crítico aparece nos heróis enquanto o chefe está Vulnerável.
  const coord = run([ally, lead({ breakCrit: 0.06 })], [boss], {
    maxSeconds: 45,
  });
  const seen = coord.frames!.filter((x) =>
    (x.u?.h[0] ?? []).some((s) => s.s === "ataque-coordenado"),
  ).length;
  between(
    seen,
    coord.breaks! * 5,
    coord.breaks! * 6 + 1,
    "segundos com o buff (6 s por quebra)",
  );
});

// ------------------------------------------------------------------ nós de trilha

test("talento: Guarda Alta faz o bloqueio cortar 75% do golpe", () => {
  const f = fighterOf("guerreiro");
  const blk =
    f.stats.block +
    (f.stats.block > 0 ? (f.blockBonus ?? 0) : 0) +
    (f.weapon?.parry?.block ?? 0);
  assert.ok(blk > 0.05, `o guerreiro de referência bloqueia (${blk})`);
  const boss = [foe({ autoRaw: 500 })];
  const plain = hero(run([f], boss, { maxSeconds: 20 })).taken;
  const high = hero(
    run([withTalents(f, { blockReduce: 0.75 })], boss, { maxSeconds: 20 }),
  ).taken;
  near(
    high / plain,
    (1 - 0.75 * blk) / (1 - B.cfg.block.reduce * blk),
    1e-9,
    "dano recebido com a Guarda Alta",
  );
});

test("talento: Fortaleza bloqueia magia (e magia segue sem esquiva)", () => {
  const f = fighterOf("guerreiro");
  const caster = [foe({ autoRaw: 500, magicAuto: true })];
  const plain = hero(run([f], caster, { maxSeconds: 20 }));
  assert.equal(plain.blocks, 0, "sem o nó, magia não é bloqueada");
  const fort = hero(
    run([withTalents(f, { blockMagic: true })], caster, { maxSeconds: 20 }),
  );
  assert.ok(fort.blocks > 0);
  assert.equal(fort.dodges, 0);
  assert.ok(fort.taken < plain.taken);
});

test("talento: Pilar corta o Golpe Pesado enquanto a skill está em recarga", () => {
  const wall = idle("muralha-de-ferro", { cooldownMs: ONCE });
  const f = fighterOf("guerreiro", [wall]);
  const boss = [
    foe({
      autoRaw: 1500,
      attacksPerSecond: 0.02,
      buster: { everySeconds: 8, mult: 3 },
    }),
  ];
  const plain = eventSum(run([f], boss, { maxSeconds: 40 }), "golpe-pesado");
  const pillar = eventSum(
    run(
      [withTalents(f, { heavyCut: { skill: "muralha-de-ferro", pct: 0.15 } })],
      boss,
      { maxSeconds: 40 },
    ),
    "golpe-pesado",
  );
  assert.ok(plain > 0);
  near(pillar / plain, 0.85, 1e-3, "Golpe Pesado com o Pilar");
  // Com a skill pronta (nunca usada), o corte não vale.
  const ready = fighterOf("guerreiro", [
    idle("muralha-de-ferro", { condition: { kind: "aliadoCaido" } }),
  ]);
  near(
    eventSum(
      run(
        [
          withTalents(ready, {
            heavyCut: { skill: "muralha-de-ferro", pct: 0.15 },
          }),
        ],
        boss,
        { maxSeconds: 40 },
      ),
      "golpe-pesado",
    ) / eventSum(run([ready], boss, { maxSeconds: 40 }), "golpe-pesado"),
    1,
    1e-9,
    "com a skill pronta",
  );
});

test("talento: Vanguarda tira ameaça de quem bate no alvo provocado", () => {
  const taunt = skill("golpe-provocador", {
    cooldownMs: ONCE,
    effects: [
      { type: "dano", parts: [{ element: "fisico", coef: 0.01 }] },
      { type: "provocar", durationMs: 60000, scope: "alvo" },
    ],
  });
  const tank = fighterOf("guerreiro", [taunt]);
  const dps = fighterOf("mago");
  const plain = run([tank, dps], [foe()], { maxSeconds: 20 });
  const guard = run([withTalents(tank, { tauntShield: 0.15 }), dps], [foe()], {
    maxSeconds: 20,
  });
  near(
    hero(guard, 1).threat[0]! / hero(plain, 1).threat[0]!,
    0.85,
    1e-9,
    "ameaça do mago no alvo provocado",
  );
  near(
    hero(guard, 1).damage / hero(plain, 1).damage,
    1,
    1e-12,
    "o dano dele não muda",
  );
});

test("talento: Muralha de Guerra segura um Golpe Pesado fatal, uma vez, e protege o grupo", () => {
  const f = dry(fighterOf("guerreiro"));
  const boss = [foe({ autoRaw: 1, buster: { everySeconds: 5, mult: 1e7 } })];
  const plain = run([f], boss, { maxSeconds: 30 });
  assert.equal(plain.firstDeath?.seconds, 5);
  const wall = run(
    [withTalents(f, { lastWall: { value: 0.3, seconds: 4 } })],
    boss,
    { maxSeconds: 30 },
  );
  assert.equal(wall.firstDeath?.seconds, 10, "o segundo golpe mata");
  const seen = wall.frames!.filter((x) =>
    (x.u?.h[0] ?? []).some((s) => s.s === "muralha-de-guerra"),
  ).length;
  between(seen, 3, 5, "segundos com a proteção do grupo");
});

test("talento: Cheiro de Sangue vale em alvo Sangrando ou Vulnerável, e só neles", () => {
  const bleed = skill("sangria", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "dot",
        element: "fisico",
        coefPerSec: 0.3,
        durationMs: 60000,
        kind: "sangramento",
      },
    ],
  });
  const f = fighterOf("guerreiro", [bleed]);
  const scent = withTalents(f, { vsBleedOrVulnerable: 0.15 });
  // O primeiro golpe básico sai antes da skill: a razão fica um fio abaixo de 1,15.
  between(
    hero(run([scent])).damage / hero(run([f])).damage,
    1.14,
    1.15,
    "dano no alvo sangrando",
  );
  const noBleed = fighterOf("guerreiro");
  near(
    hero(run([withTalents(noBleed, { vsBleedOrVulnerable: 0.15 })])).damage /
      hero(run([noBleed])).damage,
    1,
    1e-12,
    "sem sangramento nem Postura quebrada",
  );
  const open = fighterOf("guerreiro", [
    idle("quebra", { impact: 1, cooldownMs: 1000 }),
  ]);
  const boss = [foe({ posture: { max: 1, growth: 0 } })];
  between(
    hero(run([withTalents(open, { vsBleedOrVulnerable: 0.15 })], boss)).damage /
      hero(run([open], boss)).damage,
    1.11,
    1.15 + 1e-9,
    "dano no alvo Vulnerável",
  );
});

test("talento: Sem Escudo, Sem Medo dá dano pela vida que falta, até o teto", () => {
  const f = dry(fighterOf("guerreiro"));
  const fearless = withTalents(f, { missingHp: { perPct: 0.005, cap: 0.4 } });
  const at = (x: FighterInput, hpPct: number) =>
    hero(run([x], [foe()], { maxSeconds: 3, carry: [startAt(x, hpPct)] }))
      .damage;
  // Com 1% da vida faltam 99%: seria +49,5%, mas o teto é +40%.
  near(at(fearless, 0.01) / at(f, 0.01), 1.4, 1e-9, "no teto");
  near(at(fearless, 1) / at(f, 1), 1, 1e-12, "com a vida cheia");
  between(at(fearless, 0.6) / at(f, 0.6), 1.15, 1.2 + 1e-9, "com 60% da vida");
});

test("talento: o preço do Sem Escudo, Sem Medo corta a cura que vem de aliado", () => {
  const cure = skill("cura", {
    cooldownMs: ONCE,
    condition: { kind: "sempre" },
    effects: [{ type: "cura", target: "aliado", coefMatk: 0.2 }],
  });
  const priest = fighterOf("padre", [cure]);
  const tank = dry(fighterOf("guerreiro"));
  const go = (x: FighterInput) =>
    run([x, priest], [foe()], {
      maxSeconds: 3,
      carry: [startAt(x, 0.05), undefined],
    });
  const plain = hero(go(tank), 1).healed;
  assert.ok(plain > 0);
  near(
    hero(go(withTalents(tank, { allyHealCut: 0.3 })), 1).healed / plain,
    0.7,
    1e-9,
    "cura de aliado com o corte",
  );
});

test("talento: Fúria Imortal abre o Frenesi com o recurso cheio, e ele cobra depois", () => {
  const smash = skill("esmagador", { resourceCost: 40, cooldownMs: 1000 });
  const base = withRes(dry(fighterOf("guerreiro", [smash])), {
    start: 60,
    gain: [{ on: "golpe", value: 50 }],
  });
  const frenzied = withTalents(base, { frenzy: { seconds: 8, lockHits: 10 } });
  const r = run([frenzied], [foe()], { maxSeconds: 40 });
  const fury = r.frames!.map((x) => x.r![0]!);
  // O recurso fica cheio pelos 8 s (nada o gasta), zera, e fica zerado enquanto os golpes travam.
  const full = fury.filter((v) => v === 100).length;
  assert.ok(full >= 7, `${full} segundos com o recurso cheio`);
  const firstZero = fury.indexOf(0);
  assert.ok(firstZero >= 7 && firstZero <= 10, `zera no segundo ${firstZero}`);
  const lock = Math.ceil(10 / base.stats.attacksPerSecond) - 2;
  assert.ok(
    fury.slice(firstZero, firstZero + lock).every((v) => v === 0),
    "os 10 golpes seguintes não enchem",
  );
  assert.ok(
    fury.slice(firstZero + lock + 3).some((v) => v > 0),
    "depois volta",
  );
  // Sem o nó, a skill gasta o tempo todo.
  assert.ok(
    run([base], [foe()], { maxSeconds: 40 }).heroes[0]!.resource!.spent >
      r.heroes[0]!.resource!.spent,
  );

  // A vida não desce de 1 por golpe enquanto o Frenesi dura.
  const killer = [foe({ autoRaw: 1, buster: { everySeconds: 3, mult: 1e9 } })];
  const start = { start: 100, gain: [{ on: "golpe" as const, value: 50 }] };
  const dies = run([withRes(dry(fighterOf("guerreiro")), start)], killer);
  const holds = run(
    [
      withTalents(withRes(dry(fighterOf("guerreiro")), start), {
        frenzy: { seconds: 8, lockHits: 10 },
      }),
    ],
    killer,
  );
  assert.equal(
    dies.firstDeath!.seconds,
    2.9,
    "sem o nó, o primeiro golpe mata",
  );
  assert.equal(
    holds.firstDeath!.seconds,
    8.9,
    "com ele, só o golpe depois dos 8 s",
  );
});

test("talento: o multiplicador de dano do lutador vale em tudo o que ele causa", () => {
  const f = fighterOf("guerreiro", [skill("golpe")]);
  near(
    hero(run([{ ...f, damageMult: 0.8 }])).damage / hero(run([f])).damage,
    0.8,
    1e-12,
    "dano com ×0,8",
  );
});

// ------------------------------------------------------------------ efeitos e ganchos novos

test("efeito: o alvo `outros` acerta todos menos o alvo da vez", () => {
  const tremor = skill("tremor", {
    effects: [
      {
        type: "dano",
        parts: [{ element: "fisico", coef: 1 }],
        targets: "outros",
      },
    ],
  });
  const r = run([fighterOf("guerreiro", [tremor])], [foe(), foe(), foe()], {
    maxSeconds: 10,
  });
  assert.equal(eventSum(r, "tremor", 0, FOE_BASE), 0, "o alvo não leva");
  const second = eventSum(r, "tremor", 0, FOE_BASE + 1);
  assert.ok(second > 0);
  near(
    eventSum(r, "tremor", 0, FOE_BASE + 2) / second,
    1,
    1e-6,
    "os outros, igual",
  );
});

test("gancho: o bônus em alvo abaixo de uma fração da vida lê a fração do gancho", () => {
  const cure = (pct: number | null): SkillDef =>
    skill("cura", {
      cooldownMs: ONCE,
      effects: [{ type: "cura", target: "aliado", coefMatk: 0.2 }],
      ...(pct === null
        ? {}
        : { hooks: [{ on: "bonus", when: "alvoAbaixo", pct, value: 1 }] }),
    });
  const tank = dry(fighterOf("guerreiro"));
  const healed = (pct: number | null) =>
    hero(
      run([tank, fighterOf("padre", [cure(pct)])], [foe()], {
        maxSeconds: 3,
        carry: [startAt(tank, 0.1), undefined],
      }),
      1,
    ).healed;
  near(healed(0.3) / healed(null), 2, 1e-9, "alvo com 10%, limite de 30%");
  near(healed(0.05) / healed(null), 1, 1e-12, "alvo com 10%, limite de 5%");
});

test("gancho: cada inimigo atingido dá recurso", () => {
  const whirl = skill("redemoinho", {
    effects: [
      {
        type: "dano",
        parts: [{ element: "fisico", coef: 1 }],
        targets: "area",
      },
    ],
    hooks: [{ on: "porInimigo", healPctMaxHp: 0, resource: 8 }],
  });
  const f = withRes(fighterOf("guerreiro", [whirl]), { max: 1e9 });
  const r = run([f], [foe(), foe(), foe()], { maxSeconds: 20 });
  const casts = hero(r).casts.redemoinho!;
  assert.ok(casts > 3);
  near(hero(r).resource!.gained, casts * 3 * 8, 1e-9, "Vendaval de Aço");
});

const counter = (
  hook: Partial<
    Extract<NonNullable<SkillDef["hooks"]>[number], { on: "contraGolpe" }>
  > = {},
  buffs = 1,
): SkillDef =>
  skill("contra-golpe", {
    cooldownMs: ONCE,
    effects: Array.from({ length: buffs }, (_, k) => ({
      type: "buff" as const,
      target: "proprio" as const,
      stat: k === 0 ? ("bloqueio" as const) : ("poder" as const),
      value: 0,
      durationMs: 60000,
    })),
    hooks: [{ on: "contraGolpe", coef: 1.2, ...hook }],
  });

test("gancho: o Contra-Golpe devolve um golpe de skill a cada bloqueio enquanto dura", () => {
  const hitter = [foe({ autoRaw: 300, attacksPerSecond: 2 })];
  const go = (s: SkillDef, enemies = hitter, f = fighterOf("guerreiro", [s])) =>
    run([f], enemies, { maxSeconds: 30 });
  const base = go(counter());
  assert.ok(hero(base).blocks > 3);
  const dealt = eventSum(base, "contra-golpe");
  assert.ok(dealt > 0, "o contra-golpe aparece com o nome da skill");
  near(skillDamage(base) / dealt, 1, 2e-3, "e é o dano de skill do herói");
  // O dobro do coeficiente, o dobro do golpe.
  near(
    skillDamage(go(counter({ coef: 2.4 }))) / skillDamage(base),
    2,
    1e-9,
    "coeficiente",
  );
  // A skill com dois buffs não abre duas janelas.
  near(
    skillDamage(go(counter({}, 2))) / skillDamage(base),
    1,
    1e-12,
    "uma janela",
  );
  // Represália: recurso por contra-golpe.
  const fury = go(
    counter({ resource: 10 }),
    hitter,
    withRes(fighterOf("guerreiro", [counter({ resource: 10 })]), { max: 1e9 }),
  );
  near(hero(fury).resource!.gained, hero(fury).blocks * 10, 1e-9, "Represália");
});

test("gancho: Muralha de Lanças acerta todos os que estão no herói; Escudada atordoa e tem impacto", () => {
  const pack = [0, 1, 2].map(() =>
    minion({ autoRaw: 300, attacksPerSecond: 2 }),
  );
  const go = (s: SkillDef, enemies: EnemyInput[]) =>
    run([fighterOf("guerreiro", [s])], enemies, { maxSeconds: 30 });
  const one = go(counter(), pack);
  const all = go(counter({ all: true }), pack);
  assert.equal(hero(all).blocks, hero(one).blocks);
  near(
    skillDamage(all) / skillDamage(one),
    3,
    1e-6,
    "três inimigos por bloqueio",
  );
  // Atordoar quem apanha do contra-golpe: o herói sofre menos.
  const stunned = go(counter({ stunMs: 1500 }), pack);
  assert.ok(hero(stunned).taken < hero(one).taken * 0.95);
  // Impacto: o contra-golpe quebra a Postura do chefe.
  const boss = [
    foe({ autoRaw: 300, attacksPerSecond: 2, posture: { max: 3, growth: 0 } }),
  ];
  assert.equal(go(counter(), boss).breaks, 0);
  assert.ok(go(counter({ impact: 1 }), boss).breaks! >= 1);
});

test("efeito: o buff que pede arma de duas mãos só entra em quem a empunha; `bloqueio` bloqueia sem escudo", () => {
  const parry = skill("aparar", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "buff",
        target: "proprio",
        stat: "bloqueio",
        value: 0.25,
        durationMs: 60000,
        requires: "duasMaos",
      },
    ],
  });
  const axe = fighterOf("guerreiro", [parry], "machado");
  assert.equal(axe.stats.block, 0, "machado de duas mãos, sem escudo");
  const hitter = [foe({ autoRaw: 300, attacksPerSecond: 2 })];
  assert.equal(
    hero(run([axe], hitter)).blocks,
    0,
    "sem dizer as mãos, não entra",
  );
  const blocks = hero(run([{ ...axe, hands: 2 }], hitter)).blocks;
  between(blocks, 25, 31, "25% de 120 golpes");
  assert.equal(hero(run([{ ...axe, hands: 1 }], hitter)).blocks, 0);
});

test("efeito: roubo de vida por buff e por estado do recurso", () => {
  const banner = skill("bandeira", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "buff",
        target: "grupo",
        stat: "rouboVida",
        value: 0.05,
        durationMs: 60000,
      },
    ],
  });
  const plain = dry({ ...fighterOf("guerreiro"), lifesteal: 0 });
  const end = (f: FighterInput) =>
    hero(run([f], [foe()], { maxSeconds: 20, carry: [startAt(f, 0.05)] }))
      .hpPct;
  const base = end(plain);
  assert.ok(
    end({ ...plain, skills: [banner] }) > base + 0.02,
    "por buff de grupo",
  );
  assert.ok(
    end(
      withRes(plain, {
        start: 50,
        states: [{ id: "sede", min: 50, stat: "rouboVida", value: 0.05 }],
      }),
    ) >
      base + 0.02,
    "por estado do recurso",
  );
  // O traço e o buff somam.
  const trait = { ...plain, lifesteal: 0.05 };
  assert.ok(end({ ...trait, skills: [banner] }) > end(trait) + 0.02);
});

test("efeito: a aura vale enquanto quem soltou vive, e a IA não a relança", () => {
  const banner = skill("estandarte", {
    cooldownMs: 3000,
    effects: [
      {
        type: "buff",
        target: "grupo",
        stat: "dano",
        value: 0.06,
        durationMs: 20000,
        group: "impeto",
        aura: true,
      },
    ],
  });
  const lead = fighterOf("guerreiro", [banner]);
  const mage = fighterOf("mago");
  const r = run([lead, mage], [foe()], { maxSeconds: 40 });
  assert.equal(hero(r).casts.estandarte, 1, "sai uma vez");
  near(
    hero(r, 1).damage /
      hero(run([fighterOf("guerreiro"), mage], [foe()], { maxSeconds: 40 }), 1)
        .damage,
    1.06,
    1e-3,
    "o aliado bate 6% mais a luta toda",
  );
  const last = r.frames!.at(-1)!.u!.h[1]!.find((s) => s.s === "estandarte");
  assert.equal(last?.t, 999, "na tela, sem prazo");

  // Quem soltou cai: a aura sai com ele.
  const frail = dry({ ...lead, stats: { ...lead.stats, hp: 1000 } });
  const boss = [foe({ autoRaw: 5000, attacksPerSecond: 0.2 })];
  const fall = run([frail, dry(mage)], boss, { maxSeconds: 30 });
  assert.equal(hero(fall).alive, false);
  const died = Math.ceil(fall.firstDeath!.seconds);
  const after = fall.frames!.filter(
    (x) =>
      x.s > died + 1 && (x.u?.h[1] ?? []).some((s) => s.s === "estandarte"),
  );
  assert.equal(after.length, 0, "depois da queda o buff sai do grupo");
});

test("efeito: no mesmo grupo de buff vale o mais forte, não o último", () => {
  const sign = (id: string, value: number, cooldownMs: number): SkillDef =>
    skill(id, {
      cooldownMs,
      effects: [
        {
          type: "buff",
          target: "grupo",
          stat: "dano",
          value,
          durationMs: 20000,
          group: "impeto",
        },
      ],
    });
  const strong = fighterOf("guerreiro", [sign("forte", 0.12, 50000)]);
  const weak = fighterOf("druida", [sign("fraco", 0.08, 3000)]);
  const r = run([strong, weak], [foe()], { maxSeconds: 30 });
  const owner = (second: number) =>
    r.frames![second - 1]!.u!.h[0]!.find((s) => s.st === "dano")?.s;
  assert.equal(owner(5), "forte", "enquanto o forte dura, o fraco não o tira");
  assert.equal(owner(15), "forte");
  assert.equal(owner(26), "fraco", "depois que ele acaba, entra o outro");
});

test("efeito: o buff de grupo que não vale para quem soltou fica fora das contas dele", () => {
  const shout = skill("grito", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "buff",
        target: "grupo",
        stat: "dano",
        value: 0.5,
        durationMs: 60000,
        excludeCaster: true,
      },
    ],
  });
  const mage = fighterOf("mago");
  const plain = run([fighterOf("guerreiro"), mage], [foe()], {
    maxSeconds: 20,
  });
  const general = run([fighterOf("guerreiro", [shout]), mage], [foe()], {
    maxSeconds: 20,
  });
  near(
    hero(general, 0).damage / hero(plain, 0).damage,
    1,
    1e-12,
    "quem soltou",
  );
  near(hero(general, 1).damage / hero(plain, 1).damage, 1.5, 1e-9, "o aliado");
});

test("efeito: o recurso dado pela skill, e o recurso preso enquanto dura", () => {
  const brado = skill("brado", {
    cooldownMs: ONCE,
    effects: [{ type: "recurso", value: 30 }],
  });
  const r = run([withRes(fighterOf("guerreiro", [brado]))]);
  assert.equal(hero(r).resource!.gained, 30);

  const smash = skill("esmagador", { resourceCost: 40, cooldownMs: 1000 });
  const final = skill("furia-final", {
    cooldownMs: ONCE,
    effects: [{ type: "recurso", value: 1e9, durationMs: 5000 }],
  });
  const held = run([withRes(fighterOf("guerreiro", [final, smash]))], [foe()], {
    maxSeconds: 20,
  });
  const fury = held.frames!.map((x) => x.r![0]!);
  assert.deepEqual(fury.slice(0, 4), [100, 100, 100, 100], "cheia e presa");
  // Presa por 5 s: uns 4 golpes saem sem gastar; depois, os 100 pontos pagam dois.
  assert.equal(hero(held).resource!.spent, 80);
  assert.ok(hero(held).casts.esmagador! >= 6);
});

test("skill: o golpe que gasta tudo ganha por ponto acima do mínimo", () => {
  const once = { cooldownMs: ONCE, resourceCost: 40 };
  const plain = run([
    withRes(fighterOf("guerreiro", [skill("esmagador", once)]), { start: 100 }),
  ]);
  const dump = run([
    withRes(
      fighterOf("guerreiro", [
        skill("esmagador", {
          ...once,
          resourceDump: { above: 40, perPoint: 0.01 },
        }),
      ]),
      { start: 100 },
    ),
  ]);
  assert.equal(hero(plain).resource!.spent, 40);
  assert.equal(hero(dump).resource!.spent, 100);
  near(
    skillDamage(dump) / skillDamage(plain),
    1.6,
    1e-9,
    "+1% por ponto acima de 40",
  );
});

test("skill: a que dispara sozinha com a vida baixa não espera a vez nem gasta", () => {
  const last = skill("muralha-de-ferro", {
    cooldownMs: 30000,
    manaPct: 0.5,
    condition: { kind: "aliadoCaido" },
    autoCast: { hpBelow: 0.3, cooldownMs: 60000 },
    effects: [
      {
        type: "buff",
        target: "proprio",
        stat: "reducao",
        value: 0.3,
        durationMs: 8000,
      },
    ],
  });
  const f = dry(fighterOf("guerreiro", [last]));
  const calm = run([f], [foe({ autoRaw: 50 })], { maxSeconds: 30 });
  assert.equal(
    calm.heroes[0]!.casts["muralha-de-ferro"] ?? 0,
    0,
    "com a vida alta",
  );
  const hurt = run([f], [foe({ autoRaw: 50 })], {
    maxSeconds: 30,
    carry: [{ ...startAt(f, 0.29), mp: 0 }],
  });
  assert.equal(hurt.heroes[0]!.casts["muralha-de-ferro"], 1, "uma vez em 60 s");
  const seen = hurt.frames!.filter((x) =>
    (x.u?.h[0] ?? []).some((s) => s.s === "muralha-de-ferro"),
  ).length;
  between(seen, 7, 9, "segundos com a Muralha (sem mana e sem a IA pedir)");
});

test("efeito: o buff de penetração faz os golpes do herói ignorarem parte da defesa", () => {
  const pen = (value: number) =>
    idle("quebra-guarda", {
      cooldownMs: ONCE,
      effects: [
        {
          type: "buff",
          target: "proprio",
          stat: "penetracao",
          value,
          durationMs: ONCE,
        },
      ],
    });
  const base = fighterOf("guerreiro", [pen(0)]);
  const buffed = fighterOf("guerreiro", [pen(0.15)]);
  // A mesma penetração direto na arma, desde o primeiro golpe.
  const native: FighterInput = {
    ...base,
    stats: { ...base.stats, penetration: base.stats.penetration + 0.15 },
  };
  const damage = (f: FighterInput) => hero(run([f])).damage;
  assert.ok(
    damage(buffed) > damage(base) * 1.01,
    `com o buff ${damage(buffed)}, sem ${damage(base)}`,
  );
  // O buff sai depois do primeiro golpe básico: fica no máximo um golpe atrás.
  const perHit = damage(native) / hero(run([native])).autos;
  between(damage(native) - damage(buffed), 0, perHit, "um golpe de diferença");
});

test("dano: o buff próprio vale, e os aumentos do herói somam num balde só", () => {
  // O buff sai no primeiro segundo e dura a luta toda; `poder` com valor zero é o controle.
  const own = (value: number) =>
    idle("tudo-ou-nada", {
      cooldownMs: ONCE,
      effects: [
        {
          type: "buff",
          target: "proprio",
          stat: value > 0 ? "dano" : "poder",
          value,
          durationMs: ONCE,
        },
      ],
    });
  const base = fighterOf("guerreiro", [own(0)]);
  const buffed = fighterOf("guerreiro", [own(0.3)]);
  const damage = (f: FighterInput) => hero(run([f])).damage;
  // +30% em tudo o que vem depois do primeiro golpe básico (que sai antes do buff).
  between(damage(buffed) / damage(base), 1.29, 1.3, "buff próprio de +30%");

  // Estado do recurso (+10%), nó de duas mãos (+10%) e Sem Escudo, Sem Medo no teto (+40%): somam
  // 60%, não 1,1 × 1,1 × 1,4. O preço (×0,8) fica fora do balde.
  // Sem roubo de vida nem regeneração: a vida fica onde o teste a pôs.
  const still: FighterInput = {
    ...dry(base),
    lifesteal: 0,
    stats: { ...base.stats, hpRegenPct: 0 },
  };
  const stacked: FighterInput = {
    ...withRes(still, {
      start: 100,
      states: [{ id: "enfurecido", min: 50, stat: "dano", value: 0.1 }],
    }),
    damageBonus: 0.1,
    damageMult: 0.8,
    talents: { missingHp: { perPct: 1, cap: 0.4 } },
  };
  const hurt = { carry: [startAt(base, 0.5)] };
  const plain = hero(run([still], [foe()], hurt)).damage;
  near(
    hero(run([stacked], [foe()], hurt)).damage / plain,
    (1 + 0.1 + 0.1 + 0.4) * 0.8,
    1e-9,
    "aumentos somados e o preço por fora",
  );
});

test("Postura: o que passa da barra fica para a próxima, até metade dela", () => {
  // 70 + 70 = 140 numa barra de 100: sobram 40 na barra seguinte (de 130).
  const f = fighterOf("guerreiro", [skill("golpe", { impact: 70 })]);
  const r = run([f], [foe({ posture: { max: 100 } })], { maxSeconds: 6 });
  const pp = r.frames!.map((x) => x.pp![0]!);
  assert.equal(r.breaks, 1);
  near(
    pp[pp.length - 1]!,
    (40 / 130) * 100,
    1,
    "o que sobrou da primeira barra",
  );
  // Um golpe só que passa muito da barra não leva mais que metade da seguinte.
  const huge = fighterOf("guerreiro", [skill("golpe", { impact: 1000 })]);
  const one = run([huge], [foe({ posture: { max: 100 } })], { maxSeconds: 3 });
  const last = one.frames!.map((x) => x.pp![0]!).pop()!;
  assert.equal(one.breaks, 1);
  near(last, 50, 1, "metade da barra nova");
});

test("skill com dois efeitos de dano: o segundo sem alvo não apaga o acerto do primeiro", () => {
  // O golpe no alvo e 70% nos outros (o Tremor). Contra um inimigo só, o segundo efeito não acha
  // ninguém; a skill acertou do mesmo jeito e o impacto dela tem de entrar na Postura.
  const tremor = skill("tremor", {
    impact: 60,
    effects: [
      { type: "dano", parts: [{ element: "fisico", coef: 1 }] },
      {
        type: "dano",
        parts: [{ element: "fisico", coef: 0.7 }],
        targets: "outros",
      },
      {
        type: "debuff",
        stat: "danoRecebido",
        value: 0.5,
        durationMs: 60000,
        targets: "alvo",
      },
    ],
  });
  const plain = skill("tremor", { impact: 60 });
  const f = (s: SkillDef) => fighterOf("guerreiro", [s]);
  const boss = [foe({ posture: { max: 100 } })];
  const one = run([f(tremor)], boss, { maxSeconds: 6 });
  assert.equal(one.breaks, run([f(plain)], boss, { maxSeconds: 6 }).breaks);
  assert.equal(one.breaks, 1, "duas conjurações de 60 quebram a barra de 100");
  // O que vem depois do golpe (o debuff) também entra: o dano da skill sobe com ele.
  const noDebuff = skill("tremor", { effects: tremor.effects.slice(0, 2) });
  assert.ok(
    eventSum(one, "tremor") >
      eventSum(run([f(noDebuff)], boss, { maxSeconds: 6 }), "tremor") * 1.2,
  );
});

test("talento: o golpe que mata não abre o Frenesi a tempo de se salvar", () => {
  // Apanhar enche o recurso; um golpe do tamanho da vida enchia a barra inteira, abria o Frenesi e
  // se anulava. O Frenesi que segura o golpe é o que já estava aberto quando ele chegou.
  const fury = { start: 0, gain: [{ on: "sofrido" as const, value: 2 }] };
  const frenzy = { frenzy: { seconds: 8, lockHits: 10 } };
  const f = withTalents(withRes(dry(fighterOf("guerreiro")), fury), frenzy);
  const killer = [foe({ autoRaw: 1, buster: { everySeconds: 3, mult: 1e9 } })];
  const r = run([f], killer);
  assert.equal(r.firstDeath!.seconds, 2.9, "o primeiro golpe mata");
  assert.equal(hero(r).alive, false);
  // Com a barra já cheia antes do golpe, o Frenesi está aberto e segura.
  const ready = withTalents(
    withRes(dry(fighterOf("guerreiro")), {
      start: 99,
      gain: [
        { on: "sofrido", value: 2 },
        { on: "golpe", value: 50 },
      ],
    }),
    frenzy,
  );
  assert.ok(run([ready], killer).firstDeath!.seconds > 2.9);
});
