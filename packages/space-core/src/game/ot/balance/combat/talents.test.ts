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

// ------------------------------------------------------------------ Fase 3, peça 6: o Paladino

/** A Fé: de 0 a 5, sem ganho nenhum além do que o teste liga. */
const faith = (
  f: FighterInput,
  start: number,
  gain: ResourceInput["gain"] = [],
  max = 5,
): FighterInput => withRes(f, { id: "fe", max, start, carryPct: 1, gain });
/** A soma das curas gravadas com a fonte `source` (em `to`, quando dado). */
const healSum = (r: Run, source: string, to?: number) =>
  (r.frames ?? [])
    .flatMap((f) => f.e)
    .reduce(
      (n, e) =>
        n +
        (e.k === "magia" &&
        e.s === source &&
        "cura" in e &&
        e.cura &&
        (to === undefined || e.b === to)
          ? e.v
          : 0),
      0,
    );
const statusOn = (r: Run, side: "h" | "x", i: number, s: string) =>
  r.frames!.filter((x) => (x.u?.[side][i] ?? []).some((st) => st.s === s))
    .length;
type Fx = SkillDef["effects"][number];
const holy = (coef: number): Extract<Fx, { type: "dano" }> => ({
  type: "dano",
  parts: [{ element: "sagrado", coef }],
});
const judged = (
  ms: number,
  extra: { healPct?: number; area?: boolean } = {},
): Fx => ({
  type: "estado",
  state: "julgado",
  durationMs: ms,
  ...(extra.healPct ? { healPct: extra.healPct } : {}),
  ...(extra.area ? { targets: "area" as const } : {}),
});
/** Sem poções e sem a regeneração da VIT: a vida só muda pelo que o teste mede. */
const calm = (f: FighterInput): FighterInput =>
  dry({ ...f, stats: { ...f.stats, hpRegenPct: 0 } });

test("recurso: a skill de gasto variável gasta os pontos inteiros que tem, até o teto, e vale por ponto", () => {
  const judge = skill("julgamento", {
    cooldownMs: ONCE,
    resourceCost: 1,
    resourceSpend: { max: 3 },
    effects: [holy(0.8)],
  });
  const at = (n: number) =>
    run([faith(fighterOf("paladino", [judge]), n)], [foe()], {
      maxSeconds: 5,
    });
  const one = eventSum(at(1), "julgamento");
  assert.ok(one > 0);
  near(eventSum(at(2), "julgamento") / one, 2, 0.01, "dois pontos");
  near(eventSum(at(3), "julgamento") / one, 3, 0.01, "três pontos");
  near(eventSum(at(5), "julgamento") / one, 3, 0.01, "o teto é 3");
  assert.equal(hero(at(5)).resource!.spent, 3);
  assert.equal(hero(at(5)).resource!.end, 2);
  // Meio ponto não conta, e sem ponto a skill não sai.
  near(eventSum(at(2.9), "julgamento") / one, 2, 0.01, "só os inteiros");
  assert.equal(hero(at(0)).casts.julgamento, undefined);
  // A cura da mesma skill também vale por ponto.
  const absolve = skill("julgamento", {
    cooldownMs: ONCE,
    resourceCost: 1,
    resourceSpend: { max: 3 },
    effects: [{ type: "cura", target: "proprio", pctMaxHp: 0.02 }],
  });
  const healed = (n: number) => {
    const f = calm(faith(fighterOf("paladino", [absolve]), n));
    return (
      hero(run([f], [foe()], { maxSeconds: 5, carry: [startAt(f, 0.5)] }))
        .hpPct - 0.5
    );
  };
  near(healed(3) / healed(1), 3, 1e-6, "cura por ponto");
});

test("gancho: o efeito que pede um gasto mínimo só entra quando a skill gastou isso", () => {
  const judge = skill("julgamento", {
    cooldownMs: ONCE,
    resourceCost: 1,
    resourceSpend: { max: 3 },
    effects: [holy(0.01)],
    hooks: [
      {
        on: "gasto",
        min: 3,
        effects: [
          {
            type: "debuff",
            stat: "danoRecebido",
            value: 0.5,
            durationMs: 60000,
            targets: "alvo",
          },
        ],
      },
    ],
  });
  const auto = (n: number) =>
    hero(run([faith(fighterOf("paladino", [judge]), n)])).autoDamage;
  // Com 3 de Fé o alvo sofre +50% a luta toda (o primeiro golpe básico sai antes da skill).
  between(auto(3) / auto(2), 1.47, 1.5 + 1e-9, "Veredito");
  near(auto(2) / auto(1), 1, 1e-12, "abaixo do mínimo, nada");
});

test("estado: Julgado aparece no inimigo e quem pôs cura ao bater, uma vez por segundo", () => {
  const mark = (healPct?: number) =>
    skill("sentenca", {
      cooldownMs: ONCE,
      effects: [judged(8000, healPct ? { healPct } : {})],
    });
  const go = (s: SkillDef) => {
    const f = calm(fighterOf("paladino", [s]));
    return run([f], [foe()], { maxSeconds: 20, carry: [startAt(f, 0.5)] });
  };
  const r = go(mark(0.005));
  between(statusOn(r, "x", 0, "julgado"), 7, 9, "segundos com o estado");
  assert.ok(
    r.frames!.some((x) =>
      (x.u?.x[0] ?? []).some((st) => st.s === "julgado" && st.k === "estado"),
    ),
  );
  // Em 8 s cabem no máximo 9 curas de 0,5%; o golpe básico do paladino não chega a um por segundo.
  between(hero(r).hpPct - 0.5, 0.005 * 3, 0.005 * 9 + 1e-9, "cura de quem pôs");
  assert.ok(healSum(r, "julgado", 0) > 0, "a cura sai com o nome do estado");
  // Sem a cura no efeito, o estado só marca.
  assert.equal(hero(go(mark())).hpPct, 0.5);
});

test("estado: Marca do Juízo faz qualquer herói curar ao bater no Julgado", () => {
  const mark = skill("sentenca", {
    cooldownMs: ONCE,
    effects: [judged(60000, { healPct: 0.005 })],
  });
  const go = (talents: Talents) => {
    const p = withTalents(calm(fighterOf("paladino", [mark])), talents);
    const a = calm(fighterOf("cacador"));
    return run([p, a], [foe()], {
      maxSeconds: 20,
      carry: [startAt(p, 0.5), startAt(a, 0.5)],
    });
  };
  const plain = go({});
  assert.equal(hero(plain, 1).hpPct, 0.5, "sem o nó, só quem pôs cura");
  const all = go({ stateHealAll: 0.01 });
  assert.ok(
    hero(all, 1).hpPct > 0.5 + 0.01 * 10,
    "o aliado cura 1% por segundo",
  );
  // O crédito da cura do aliado é de quem pôs o estado; a própria vale a maior das duas.
  assert.ok(hero(all, 0).healed > 0);
  assert.ok(hero(all, 0).hpPct - 0.5 > (hero(plain, 0).hpPct - 0.5) * 1.9);
});

test("estado: o bônus da skill e o nó contra alvo com o estado, e o nó contra família", () => {
  const strike = (bonus: boolean) =>
    skill("castigo", {
      hooks: bonus
        ? [{ on: "bonus", when: "estado", state: "julgado", value: 0.5 }]
        : [],
    });
  const marked = skill("marca", {
    cooldownMs: ONCE,
    effects: [judged(60000)],
  });
  const unmarked = idle("marca", { cooldownMs: ONCE });
  const go = (first: SkillDef, bonus: boolean, talents: Talents = {}) =>
    run([withTalents(fighterOf("paladino", [first, strike(bonus)]), talents)]);
  near(
    eventSum(go(marked, true), "castigo") /
      eventSum(go(marked, false), "castigo"),
    1.5,
    1e-3,
    "Sentença Final",
  );
  near(
    eventSum(go(unmarked, true), "castigo") /
      eventSum(go(unmarked, false), "castigo"),
    1,
    1e-12,
    "sem o estado, sem bônus",
  );
  const punish = { vsState: { state: "julgado" as const, value: 0.2 } };
  between(
    hero(go(marked, false, punish)).damage / hero(go(marked, false)).damage,
    1.19,
    1.2 + 1e-9,
    "Castigar os Ímpios",
  );
  near(
    hero(go(unmarked, false, punish)).damage / hero(go(unmarked, false)).damage,
    1,
    1e-12,
    "sem o estado, o nó não entra",
  );
  // O nó contra família de monstro.
  const f = fighterOf("paladino");
  const undead = {
    vsFamilies: { families: ["morto-vivo" as const], value: 0.15 },
  };
  const vs = (family: EnemyInput["family"], talents: Talents) =>
    hero(
      run([withTalents(f, talents)], [foe({ ...(family ? { family } : {}) })]),
    ).damage;
  near(vs("morto-vivo", undead) / vs("morto-vivo", {}), 1.15, 1e-9, "família");
  near(vs(undefined, undead) / vs(undefined, {}), 1, 1e-12, "outra família");
});

test("recurso: o ganho com chance vem em pontos inteiros, e o buff que faz o golpe básico gerar", () => {
  const zeal = faith(
    fighterOf("paladino"),
    0,
    [{ on: "golpe", value: 1, chance: 0.2 }],
    1e9,
  );
  const r = run([zeal]);
  const gained = hero(r).resource!.gained;
  assert.ok(Number.isInteger(gained), `inteiro: ${gained}`);
  between(gained, hero(r).autos * 0.2 * 0.7, hero(r).autos * 0.2 + 1, "Zelo");
  // Cruzada: 10 s de buff, um ponto a cada dois golpes que acertam.
  const crusade = skill("ira", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "buff",
        target: "proprio",
        stat: "recursoGolpe",
        value: 0.5,
        durationMs: 10000,
      },
    ],
  });
  const c = run([faith(fighterOf("paladino", [crusade]), 0, [], 1e9)]);
  const perSecond = hero(c).autos / 60;
  assert.ok(Number.isInteger(hero(c).resource!.gained));
  between(
    hero(c).resource!.gained,
    perSecond * 10 * 0.5 * 0.6,
    perSecond * 10 * 0.5 + 1,
    "Cruzada",
  );
  // Sem recurso de classe, o buff não faz nada.
  assert.equal(
    hero(run([fighterOf("paladino", [crusade])])).resource,
    undefined,
  );
});

test("recurso: o escudo de skill gasto absorvendo dá o ganho a quem o pôs; a quebra pode dar mais", () => {
  const shield = (hooks: SkillDef["hooks"] = []) =>
    skill("escudo-da-fe", {
      cooldownMs: 5000,
      effects: [
        { type: "escudo", target: "proprio", pctMaxHp: 0.01, durationMs: 4000 },
      ],
      hooks,
    });
  const hitter = [foe({ autoRaw: 300, attacksPerSecond: 2 })];
  const go = (
    s: SkillDef,
    enemies: EnemyInput[],
    gain: ResourceInput["gain"],
  ) =>
    run([faith(fighterOf("paladino", [s]), 0, gain, 1e9)], enemies, {
      maxSeconds: 30,
    });
  const spent = go(shield(), hitter, [{ on: "escudo", value: 1 }]);
  const casts = hero(spent).casts["escudo-da-fe"]!;
  assert.ok(casts >= 5);
  between(
    hero(spent).resource!.gained,
    casts - 1,
    casts,
    "um por escudo gasto",
  );
  // O escudo que vence sem ser gasto não dá nada.
  assert.equal(
    hero(go(shield(), [foe()], [{ on: "escudo", value: 1 }])).resource!.gained,
    0,
  );
  // Escudo Renovado: a quebra dá 2, sem dano nenhum.
  const renewed = go(
    shield([{ on: "escudoQuebra", pct: 0, targets: "area", resource: 2 }]),
    hitter,
    [],
  );
  between(
    hero(renewed).resource!.gained,
    (casts - 1) * 2,
    casts * 2,
    "dois por quebra",
  );
  assert.equal(eventSum(renewed, "escudo-da-fe"), 0);
});

test("efeito: o Golpe de Escudo soma a DEF do escudo ao ataque do golpe", () => {
  const bash = (shieldAtk: boolean) =>
    skill("pancada", {
      effects: [
        {
          type: "dano",
          parts: [{ element: "fisico", coef: 1 }],
          ...(shieldAtk ? { shieldAtk: 1 } : {}),
        },
      ],
    });
  const f = (s: SkillDef, shieldDef?: number): FighterInput => ({
    ...fighterOf("paladino", [s]),
    ...(shieldDef ? { shieldDef } : {}),
  });
  const dmg = (x: FighterInput) => eventSum(run([x]), "pancada");
  const base = dmg(f(bash(false)));
  assert.ok(dmg(f(bash(true), 400)) > base * 1.05, "com escudo, bate mais");
  near(
    (dmg(f(bash(true), 800)) - base) / (dmg(f(bash(true), 400)) - base),
    2,
    0.02,
    "em linha com a DEF do escudo",
  );
  near(dmg(f(bash(true))) / base, 1, 1e-12, "sem escudo, nada");
  near(dmg(f(bash(false), 400)) / base, 1, 1e-12, "sem a bifurcação, nada");
});

test("efeito: a Corrente leva o golpe de alvo único a mais inimigos, e a cura a mais aliados", () => {
  const chain = (jumps: number) =>
    skill("julgamento", {
      effects: [{ ...holy(1), ...(jumps ? { jumps } : {}) }],
    });
  const pack = [minion(), minion(), minion(), minion()];
  const to = (jumps: number, i: number) =>
    eventSum(
      run([fighterOf("paladino", [chain(jumps)])], pack, { maxSeconds: 20 }),
      "julgamento",
      0,
      FOE_BASE + i,
    );
  assert.ok(to(0, 0) > 0);
  assert.equal(to(0, 1), 0);
  near(to(2, 1) / to(2, 0), 1, 1e-9, "o salto bate inteiro");
  near(to(2, 2) / to(2, 0), 1, 1e-9, "dois saltos");
  assert.equal(to(2, 3), 0, "e só dois");
  // A cura: 6% da vida de quem conjura, no aliado com menos vida e nos próximos.
  const absolve = (jumps: number) =>
    skill("absolvicao", {
      cooldownMs: ONCE,
      effects: [
        {
          type: "cura",
          target: "aliado",
          pctCasterMaxHp: 0.06,
          ...(jumps ? { jumps } : {}),
        },
      ],
    });
  const heal = (jumps: number) => {
    const p = fighterOf("paladino", [absolve(jumps)]);
    const a = calm(fighterOf("cacador"));
    const b = calm(fighterOf("mago"));
    const r = run([p, a, b], [foe()], {
      maxSeconds: 5,
      carry: [undefined, startAt(a, 0.3), startAt(b, 0.5)],
    });
    return {
      a: ((hero(r, 1).hpPct - 0.3) * a.stats.hp) / p.stats.hp,
      b: ((hero(r, 2).hpPct - 0.5) * b.stats.hp) / p.stats.hp,
    };
  };
  near(heal(0).a, 0.06, 1e-9, "a vida de quem conjura");
  assert.equal(heal(0).b, 0);
  near(heal(1).b / heal(1).a, 1, 1e-9, "o salto cura igual");
});

test("efeito: o Sacrifício tira vida de quem conjura e não mata", () => {
  const s = skill("imposicao", {
    cooldownMs: ONCE,
    effects: [{ type: "sacrificio", pctMaxHp: 0.1 }],
  });
  const f = calm(fighterOf("paladino", [s]));
  const full = run([f], [foe()], { maxSeconds: 5 });
  near(hero(full).hpPct, 0.9, 1e-9, "10% da vida máxima");
  near(hero(full).taken, f.stats.hp * 0.1, 1e-6, "conta como dano sofrido");
  const low = run([f], [foe()], { maxSeconds: 5, carry: [startAt(f, 0.05)] });
  assert.equal(hero(low).alive, true);
  near(hero(low).hpPct * f.stats.hp, 1, 1e-6, "para em 1 de vida");
});

test("skill: Mãos Rápidas gasta o recurso e sai sem entrar em recarga", () => {
  const hands = idle("imposicao", { cooldownMs: ONCE, resourceRefresh: 2 });
  const go = (start: number) =>
    hero(
      run([faith(fighterOf("paladino", [hands]), start)], [foe()], {
        maxSeconds: 20,
      }),
    );
  // Com 4: duas pelo recurso e a terceira pela recarga.
  assert.equal(go(4).casts.imposicao, 3);
  assert.equal(go(4).resource!.spent, 4);
  assert.equal(go(1).casts.imposicao, 1);
  assert.equal(go(1).resource!.spent, 0);
  // Sem recurso de classe, a skill é a de sempre.
  assert.equal(
    hero(run([fighterOf("paladino", [hands])], [foe()], { maxSeconds: 20 }))
      .casts.imposicao,
    1,
  );
});

test("skill: duas cargas saem em seguida, voltam uma de cada vez e passam de sala", () => {
  const s = (charges?: number) =>
    idle("imposicao", {
      cooldownMs: 20000,
      ...(charges ? { charges } : {}),
    });
  const casts = (x: SkillDef, opts: Partial<FightOptions> = {}) =>
    run([fighterOf("paladino", [x])], [foe()], opts);
  const one = hero(casts(s())).casts.imposicao!;
  assert.equal(
    hero(casts(s(2))).casts.imposicao,
    one + 1,
    "uma a mais na luta",
  );
  // As duas saem nos primeiros segundos.
  const early = casts(s(2), { maxSeconds: 5 });
  assert.equal(hero(early).casts.imposicao, 2);
  assert.equal(hero(casts(s(), { maxSeconds: 5 })).casts.imposicao, 1);
  // E as duas recargas passam de sala: a segunda volta 20 s depois da primeira.
  const cd = 20 * (1 - fighterOf("paladino").stats.cooldownCut);
  const left = hero(early).carry.charges!.imposicao!;
  assert.equal(left.length, 2);
  between(Math.min(...left), cd - 5.3, cd - 4.7, "a primeira");
  near(Math.max(...left) - Math.min(...left), cd, 1e-6, "a segunda");
  const next = casts(s(2), { maxSeconds: 10, carry: [hero(early).carry] });
  assert.equal(hero(next).casts.imposicao, undefined, "nenhuma pronta em 10 s");
  const later = casts(s(2), { maxSeconds: 20, carry: [hero(early).carry] });
  assert.equal(hero(later).casts.imposicao, 1, "só a primeira volta");
});

test("efeito: Ira Sagrada faz o golpe físico sair como sagrado", () => {
  const wrath = skill("ira", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "buff",
        target: "proprio",
        stat: "golpeSagrado",
        value: 1,
        durationMs: 60000,
      },
    ],
  });
  const auto = (skills: SkillDef[], holyBonus: number) =>
    hero(run([{ ...fighterOf("paladino", skills), holyBonus }])).autoDamage;
  // O bônus de dano sagrado só vale no que é sagrado: sem a Ira, o golpe básico não muda.
  near(auto([], 1) / auto([], 0), 1, 1e-12, "golpe físico");
  between(auto([wrath], 1) / auto([wrath], 0), 1.95, 2, "golpe convertido");
});

test("gancho: o contra-golpe em área acerta todos, e pode sair sagrado (Vingador)", () => {
  const hitter = () => foe({ autoRaw: 300, attacksPerSecond: 2 });
  const go = (s: SkillDef, holyBonus = 0) =>
    eventSum(
      run(
        [{ ...fighterOf("paladino", [s]), holyBonus }],
        [hitter(), hitter()],
        {
          maxSeconds: 30,
        },
      ),
      "contra-golpe",
    );
  // Cada bloqueio acerta os dois, e não só quem bateu.
  near(go(counter({ area: true })) / go(counter()), 2, 1e-3, "em área");
  const avenger = counter({ area: true, element: "sagrado" });
  assert.ok(go(avenger) > 0);
  near(go(avenger, 1) / go(avenger), 2, 1e-3, "e sai como dano sagrado");
  near(go(counter(), 1) / go(counter()), 1, 1e-12, "o físico não é");
});

test("gancho: o Julgado que morre explode nos outros enquanto a janela está aberta", () => {
  const wrath = (hook: boolean) =>
    skill("ira", {
      cooldownMs: ONCE,
      effects: [
        {
          type: "buff",
          target: "proprio",
          stat: "poder",
          value: 0,
          durationMs: 60000,
        },
      ],
      hooks: hook
        ? [{ on: "explode", state: "julgado", coef: 1, element: "sagrado" }]
        : [],
    });
  const marked = skill("marca", {
    cooldownMs: ONCE,
    effects: [judged(60000, { area: true })],
  });
  const unmarked = idle("marca", { cooldownMs: ONCE });
  const dps =
    hero(run([fighterOf("paladino")], [minion()], { maxSeconds: 10 })).damage /
    10;
  const pack = [minion({ hp: dps * 5 }), minion(), minion()];
  const go = (first: SkillDef, hook: boolean) =>
    run([fighterOf("paladino", [first, wrath(hook)])], pack, {
      maxSeconds: 20,
    });
  const r = go(marked, true);
  assert.equal(r.kills.length, 1);
  const boom = eventSum(r, "ira", 0, FOE_BASE + 1);
  assert.ok(boom > 0, "a explosão sai com o nome da skill");
  near(
    eventSum(r, "ira", 0, FOE_BASE + 2) / boom,
    1,
    1e-9,
    "em todos os outros",
  );
  assert.equal(eventSum(go(unmarked, true), "ira"), 0, "sem o estado, nada");
  assert.equal(eventSum(go(marked, false), "ira"), 0, "sem o gancho, nada");
});

/** O chefe que corta o grupo inteiro a cada 2 s (físico: esquiva e bloqueio valem). */
const slasher = (raw = 300) =>
  foe({ pulse: { everySeconds: 2, raw, magic: false } });
const devotion = (
  extra: Partial<
    Extract<SkillDef["effects"][number], { type: "devocao" }>
  > = {},
) =>
  skill("devocao", {
    cooldownMs: ONCE,
    effects: [
      { type: "devocao", pct: 0.3, durationMs: 60000, minHpPct: 0, ...extra },
    ],
  });

test("Devoção: a Total protege só o aliado com menos vida", () => {
  const go = (single: boolean) => {
    const p = fighterOf("paladino", [devotion(single ? { single: true } : {})]);
    const a = calm(fighterOf("cacador"));
    const b = calm(fighterOf("mago"));
    return run([p, a, b], [foe()], {
      maxSeconds: 5,
      carry: [undefined, startAt(a, 0.9), startAt(b, 0.5)],
    });
  };
  const all = go(false);
  assert.ok(statusOn(all, "h", 1, "devocao") > 0);
  assert.ok(statusOn(all, "h", 2, "devocao") > 0);
  const one = go(true);
  assert.equal(statusOn(one, "h", 1, "devocao"), 0);
  assert.ok(statusOn(one, "h", 2, "devocao") > 0);
});

test("Devoção: Mártir dá recurso pelos golpes desviados e Laço de Luz cura pelo bloqueio", () => {
  const go = (s: SkillDef, hpPct = 1) => {
    const p = faith(fighterOf("paladino", [s]), 0, [], 1e9);
    const a = calm(fighterOf("cacador"));
    return run([p, a], [slasher(100)], {
      maxSeconds: 41,
      carry: [undefined, startAt(a, hpPct)],
    });
  };
  // 20 cortes em 41 s, um quarto deles dá 1 de Fé.
  const martyr = go(devotion({ resourceChance: 0.25 }));
  assert.equal(hero(martyr).resource!.gained, 5);
  assert.equal(hero(go(devotion())).resource!.gained, 0);
  // Laço de Luz: o protegido cura pelo que o bloqueio do paladino tirou.
  const bond = go(devotion({ blockHeal: 0.2 }), 0.5);
  assert.ok(hero(bond).blocks > 0);
  assert.ok(hero(bond).healed > 0, "a cura é do paladino");
  assert.ok(healSum(bond, "devocao", 1) > 0, "e sai com o nome da skill");
  assert.equal(hero(go(devotion(), 0.5)).healed, 0);
  near(
    hero(go(devotion({ blockHeal: 0.4 }), 0.5)).healed / hero(bond).healed,
    2,
    1e-6,
    "em linha com a fração",
  );
});

test("talento: Corpo Fechado deixa a Devoção sempre ligada, e desliga com a vida do paladino baixa", () => {
  const go = (talents: Talents, hpPct = 1) => {
    const p = withTalents(calm(fighterOf("paladino")), talents);
    const a = calm(fighterOf("cacador"));
    return run([p, a], [slasher()], {
      maxSeconds: 21,
      carry: [startAt(p, hpPct), undefined],
    });
  };
  const closed = { devotion: { pct: 0.2, minHpPct: 0.25 } };
  const base = go({});
  const on = go(closed);
  near(
    hero(on, 1).taken / hero(base, 1).taken,
    0.8,
    1e-6,
    "o aliado sofre 80%",
  );
  assert.ok(hero(on, 0).taken > hero(base, 0).taken, "e o paladino, mais");
  assert.ok(eventSum(on, "corpo-fechado", FOE_BASE, 0) > 0);
  assert.ok(
    statusOn(on, "h", 1, "corpo-fechado") > 0,
    "o fio aparece no aliado",
  );
  // Abaixo de 25% da vida o paladino para de receber.
  near(
    hero(go(closed, 0.2), 1).taken / hero(go({}, 0.2), 1).taken,
    1,
    1e-12,
    "vida baixa",
  );
});

test("talento: Guarda Atenta, Escudo de Todos e Baluarte", () => {
  const p = calm(fighterOf("paladino", [devotion()]));
  const go = (talents: Talents) =>
    run([withTalents(p, talents), calm(fighterOf("cacador"))], [slasher()], {
      maxSeconds: 41,
    });
  const base = go({});
  // Guarda Atenta: o que chega pela Devoção é bloqueado mais vezes.
  const alert = go({ devotionBlock: 0.1 });
  assert.ok(hero(alert).blocks > hero(base).blocks);
  assert.ok(hero(alert).taken < hero(base).taken);
  // Escudo de Todos: cada bloqueio põe um escudo pequeno no aliado.
  assert.equal(hero(base).absorbed, 0);
  const everyone = go({ blockShield: { pct: 0.03, seconds: 6 } });
  assert.ok(hero(everyone).absorbed > 0);
  assert.ok(statusOn(everyone, "h", 1, "escudo-de-todos") > 0);
  assert.ok(hero(everyone, 1).taken < hero(base, 1).taken);
  // Baluarte: os escudos de skill duram 50% a mais.
  const shield = skill("escudo-da-fe", {
    cooldownMs: ONCE,
    effects: [
      { type: "escudo", target: "proprio", pctMaxHp: 0.1, durationMs: 8000 },
    ],
  });
  const seconds = (talents: Talents) =>
    statusOn(
      run([withTalents(fighterOf("paladino", [shield]), talents)], [foe()], {
        maxSeconds: 20,
      }),
      "h",
      0,
      "escudo-da-fe",
    );
  between(seconds({}), 7, 8, "8 s");
  between(seconds({ shieldTime: 0.5 }), 11, 12, "12 s");
  // E a potência de escudo dos nós entra no tamanho dele.
  const size = (shieldBonus: number) =>
    run([{ ...fighterOf("paladino", [shield]), shieldBonus }], [foe()], {
      maxSeconds: 3,
    })
      .frames!.flatMap((x) => x.u?.h[0] ?? [])
      .find((st) => st.k === "escudo")!.v!;
  near(size(0.2) / size(0), 1.2, 0.01, "potência de escudo");
});

test("talento: Voto de Proteção aumenta a cura em quem está sob o escudo do paladino", () => {
  const shield = skill("escudo-da-fe", {
    cooldownMs: ONCE,
    effects: [
      { type: "escudo", target: "proprio", pctMaxHp: 0.1, durationMs: 60000 },
    ],
  });
  const mend = skill("cura", {
    cooldownMs: 3000,
    effects: [{ type: "cura", target: "proprio", pctMaxHp: 0.01 }],
  });
  const gain = (skills: SkillDef[], talents: Talents) => {
    const f = withTalents(calm(fighterOf("paladino", skills)), talents);
    return (
      hero(run([f], [foe()], { maxSeconds: 20, carry: [startAt(f, 0.5)] }))
        .hpPct - 0.5
    );
  };
  const vow = { shieldHeal: 0.1 };
  assert.ok(gain([shield, mend], {}) > 0);
  near(gain([shield, mend], vow) / gain([shield, mend], {}), 1.1, 1e-6, "+10%");
  near(gain([mend], vow) / gain([mend], {}), 1, 1e-12, "sem escudo, nada");
});

test("talento: Intervenção Divina leva o golpe fatal do aliado, uma vez por corrida", () => {
  const a = calm(fighterOf("cacador"));
  // A Investida mataria o aliado (10% da vida) e não mata o paladino.
  const boss = [
    foe({ autoRaw: 1, charge: { everySeconds: 5, mult: a.stats.hp * 0.6 } }),
  ];
  const go = (talents: Talents, carry?: HeroCarry) => {
    const p = withTalents(calm(fighterOf("paladino")), talents);
    return run([p, a], boss, {
      maxSeconds: 30,
      carry: [carry, startAt(a, 0.1)],
    });
  };
  const alone = go({});
  assert.equal(alone.firstDeath!.seconds, 5);
  const saved = go({ intervention: { seconds: 3 } });
  assert.equal(saved.firstDeath!.seconds, 10, "o primeiro golpe não mata");
  assert.equal(hero(saved, 0).alive, true);
  assert.ok(
    eventSum(saved, "intervencao", FOE_BASE, 0) > 0,
    "o paladino o leva",
  );
  assert.equal(hero(saved, 0).carry.intervened, true);
  // Na sala seguinte da mesma corrida ela já saiu.
  const spent = go({ intervention: { seconds: 3 } }, hero(saved, 0).carry);
  assert.equal(spent.firstDeath!.seconds, 5);
});

test("talento: o Cruzado bloqueia com arma de duas mãos e sem escudo", () => {
  const two = (talents: Talents): FighterInput => ({
    ...withTalents(fighterOf("paladino", [], "lanca"), talents),
    hands: 2,
  });
  const hitter = [foe({ autoRaw: 300, attacksPerSecond: 2 })];
  assert.equal(hero(run([two({})], hitter)).blocks, 0);
  const oath = hero(run([two({ oathNoShield: 0.15 })], hitter));
  between(oath.blocks, 120 * 0.15 - 2, 120 * 0.15 + 1, "15% dos golpes");
  // De uma mão sem escudo o nó não vale.
  const bare: FighterInput = {
    ...two({ oathNoShield: 0.15 }),
    hands: 1,
  };
  assert.equal(hero(run([bare], hitter)).blocks, 0);
});

test("talento: Dia do Juízo — com o recurso cheio, o gasto variável acerta todos e os deixa com o estado", () => {
  const judge = skill("julgamento", {
    cooldownMs: ONCE,
    resourceCost: 1,
    resourceSpend: { max: 3 },
    effects: [holy(0.8)],
  });
  const pack = [minion(), minion(), minion()];
  const go = (start: number, talents: Talents) =>
    run(
      [withTalents(faith(fighterOf("paladino", [judge]), start), talents)],
      pack,
      { maxSeconds: 8 },
    );
  const day = { fullSpend: { state: "julgado" as const, seconds: 10 } };
  const full = go(5, day);
  const first = eventSum(full, "julgamento", 0, FOE_BASE);
  assert.ok(first > 0);
  near(eventSum(full, "julgamento", 0, FOE_BASE + 2) / first, 1, 1e-9, "todos");
  for (const i of [0, 1, 2]) assert.ok(statusOn(full, "x", i, "julgado") > 0);
  assert.equal(hero(full).resource!.spent, 3, "o gasto é o de sempre");
  // `others`: quem não é o alvo leva essa fração do golpe; o alvo, inteiro.
  const half = go(5, { fullSpend: { ...day.fullSpend, others: 0.5 } });
  near(eventSum(half, "julgamento", 0, FOE_BASE), first, 1e-9, "o alvo");
  // O evento leva o valor arredondado: a metade bate a menos de um milésimo.
  for (const i of [1, 2])
    near(
      eventSum(half, "julgamento", 0, FOE_BASE + i) / first,
      0.5,
      1e-3,
      "os outros",
    );
  // Sem o recurso cheio, ou sem o nó, é o Julgamento comum.
  for (const r of [go(4, day), go(5, {})]) {
    assert.equal(eventSum(r, "julgamento", 0, FOE_BASE + 1), 0);
    assert.equal(statusOn(r, "x", 0, "julgado"), 0);
  }
});

test("talento: Fé Recompensada, Elo Sagrado e Ressurgir", () => {
  // Fé Recompensada: curar alguém abaixo de 35% dá 1 de Fé.
  const mend = skill("imposicao", {
    cooldownMs: 3000,
    effects: [{ type: "cura", target: "aliado", pctMaxHp: 0.05 }],
  });
  const rewarded = (hpPct: number) => {
    const p = withTalents(faith(fighterOf("paladino", [mend]), 0, [], 1e9), {
      healResource: { below: 0.35, value: 1 },
    });
    const a = calm(fighterOf("cacador"));
    return hero(
      run([p, a], [foe()], {
        maxSeconds: 30,
        carry: [undefined, startAt(a, hpPct)],
      }),
    ).resource!.gained;
  };
  between(rewarded(0.2), 3, 4, "20% → 35% em três ou quatro curas");
  assert.equal(rewarded(0.6), 0);

  // Elo Sagrado: metade da cura que o paladino recebe de um aliado vai para o aliado com menos vida.
  const echo = (talents: Talents) => {
    const p = withTalents(calm(fighterOf("paladino")), talents);
    const healer = calm(
      fighterOf("padre", [
        skill("cura", {
          cooldownMs: 3000,
          effects: [{ type: "cura", target: "aliado", pctMaxHp: 0.01 }],
        }),
      ]),
    );
    const third = calm(fighterOf("cacador"));
    const r = run([p, healer, third], [foe()], {
      maxSeconds: 20,
      carry: [startAt(p, 0.3), undefined, startAt(third, 0.5)],
    });
    return {
      r,
      third: (hero(r, 2).hpPct - 0.5) * third.stats.hp,
      paladin: (hero(r, 0).hpPct - 0.3) * p.stats.hp,
    };
  };
  assert.equal(echo({}).third, 0);
  const linked = echo({ healEcho: 0.5 });
  near(linked.third / linked.paladin, 0.5, 1e-6, "metade");
  assert.ok(healSum(linked.r, "elo-sagrado", 2) > 0);

  // Ressurgir: com 5 de Fé e um aliado caído, o paladino o levanta, uma vez por luta.
  const fallen = (start: number, talents: Talents, maxSeconds: number) => {
    const p = withTalents(faith(calm(fighterOf("paladino")), start), talents);
    return run(
      [p, calm(fighterOf("cacador"))],
      [foe({ autoRaw: 1, charge: { everySeconds: 5, mult: 1e9 } })],
      { maxSeconds },
    );
  };
  const rise = { revive: { cost: 5, hpPct: 0.2 } };
  const up = fallen(5, rise, 8);
  assert.equal(up.deaths, 1);
  assert.equal(hero(up, 1).alive, true);
  near(hero(up, 1).hpPct, 0.2, 0.01, "volta com 20%");
  assert.equal(hero(up, 0).casts.ressurgir, 1);
  assert.equal(hero(up, 0).resource!.spent, 5);
  assert.equal(hero(fallen(4, rise, 8), 1).alive, false, "sem a Fé toda, não");
  assert.equal(hero(fallen(5, {}, 8), 1).alive, false, "sem o nó, não");
  // A segunda queda na mesma luta fica.
  const twice = fallen(5, { ...rise, revive: { cost: 0, hpPct: 0.2 } }, 13);
  assert.equal(hero(twice, 1).alive, false);
  assert.equal(hero(twice, 0).casts.ressurgir, 1);
});

test("recurso: a cura de gasto variável num aliado gasta só os pontos que rendem nele", () => {
  const absolve = skill("julgamento", {
    cooldownMs: ONCE,
    resourceCost: 1,
    resourceSpend: { max: 3 },
    condition: { kind: "precisaCura" },
    effects: [{ type: "cura", target: "aliado", pctCasterMaxHp: 0.06 }],
  });
  const p = faith(fighterOf("paladino", [absolve]), 5);
  const a = calm(fighterOf("cacador"));
  const unit = (0.06 * p.stats.hp) / a.stats.hp;
  const go = (missing: number) => {
    const r = run([p, a], [foe()], {
      maxSeconds: 5,
      carry: [undefined, startAt(a, 1 - missing)],
    });
    return { spent: hero(r).resource!.spent, left: 1 - hero(r, 1).hpPct };
  };
  // Falta pouco mais de um ponto de cura: gasta 1, e não os 3 que tem.
  const small = go(unit * 1.2);
  assert.equal(small.spent, 1);
  near(small.left, unit * 0.2, 1e-9, "um ponto de cura");
  // Falta muito: gasta o teto.
  assert.equal(go(unit * 5).spent, 3);
  // Falta menos do que a cura de um ponto rende: a skill espera.
  assert.equal(go(unit * 0.2).spent, 0);
});

test("Corpo Fechado: o preço só pesa enquanto há um aliado não tanque para proteger", () => {
  const strike = skill("castigo", { cooldownMs: 4000, effects: [holy(1)] });
  const closed = (cut?: number): FighterInput => ({
    ...fighterOf("paladino", [strike]),
    talents: {
      devotion: {
        pct: 0.2,
        minHpPct: 0.25,
        ...(cut ? { damageCut: cut } : {}),
      },
    },
  });
  const dealt = (party: FighterInput[]) => hero(run(party)).damage;
  // Sozinho: o mesmo dano de quem não tem o preço.
  near(dealt([closed(0.15)]), dealt([closed()]), 1e-9, "sozinho");
  // Com outro tanque só, também: a Devoção não protege tanque.
  const tank = fighterOf("guerreiro");
  near(
    dealt([closed(0.15), tank]),
    dealt([closed(), tank]),
    1e-9,
    "com outro tanque",
  );
  // Com um aliado protegido, 15% a menos.
  const ally = fighterOf("cacador");
  near(
    dealt([closed(0.15), ally]) / dealt([closed(), ally]),
    0.85,
    1e-6,
    "com aliado protegido",
  );
});

// ------------------------------------------------------------------ Fase 3, peça 7: o Padre

/** A Graça: de 0 a 3, sem ganho nenhum além do que o teste liga. */
const grace = (
  f: FighterInput,
  start: number,
  gain: ResourceInput["gain"] = [],
  max = 3,
): FighterInput => withRes(f, { id: "graca", max, start, carryPct: 1, gain });
/** A cura direta num aliado, em fração da vida dele. */
const mend = (pct: number, extra: Partial<SkillDef> = {}): SkillDef =>
  skill("curar", {
    cooldownMs: 3000,
    effects: [{ type: "cura", target: "aliado", pctMaxHp: pct }],
    ...extra,
  });
/** O tamanho do primeiro escudo com a fonte `s` que apareceu no herói (0 se não apareceu). */
const shieldOn = (r: Run, i: number, s: string) =>
  r
    .frames!.flatMap((x) => x.u?.h[i] ?? [])
    .find((st) => st.k === "escudo" && st.s === s)?.v ?? 0;
/** Um chefe que só amaldiçoa: 1% da vida por segundo, por 4 s, num não tanque a cada 5 s. */
const curser = (): EnemyInput[] => [
  foe({ curse: { everySeconds: 5, maxSeconds: 4, pctPerSecond: 0.01 } }),
];
const purify = (
  extra: Partial<Extract<Fx, { type: "purificar" }>> = {},
): SkillDef =>
  skill("purificar", {
    cooldownMs: 1000,
    condition: { kind: "aliadoAmaldicoado" },
    effects: [{ type: "purificar", target: "aliado", count: 1, ...extra }],
  });

test("recurso: a cura que quase não sobra e o escudo posto dão o ganho, uma vez por skill lançada", () => {
  const a = calm(fighterOf("cacador"));
  const go = (
    gain: ResourceInput["gain"],
    hpPct: number,
    s: SkillDef,
    maxSeconds = 20,
  ) =>
    hero(
      run([grace(fighterOf("padre", [s]), 0, gain, 1e9), a], [foe()], {
        maxSeconds,
        carry: [undefined, startAt(a, hpPct)],
      }),
    );
  // Cada cura que entra inteira dá 1.
  const whole = go([{ on: "cura", value: 1, over: 0.2 }], 0.5, mend(0.02));
  assert.ok(whole.casts.curar! >= 6);
  assert.equal(whole.resource!.gained, whole.casts.curar);
  // A cura que sobra mais do que o limite não dá; sem o limite, qualquer cura conta.
  assert.equal(
    go([{ on: "cura", value: 1, over: 0.2 }], 0.99, mend(0.05)).resource!
      .gained,
    0,
  );
  const any = go([{ on: "cura", value: 1 }], 0.99, mend(0.05));
  assert.equal(any.resource!.gained, any.casts.curar);
  // O escudo posto dá o ganho ao sair, gasto ou não (o `escudo` só dá quando ele é gasto).
  const ward = skill("escudo-sagrado", {
    cooldownMs: 5000,
    effects: [
      { type: "escudo", target: "proprio", pctMaxHp: 0.01, durationMs: 4000 },
    ],
  });
  const put = go([{ on: "escudoPosto", value: 1 }], 1, ward, 30);
  assert.ok(put.casts["escudo-sagrado"]! >= 5);
  assert.equal(put.resource!.gained, put.casts["escudo-sagrado"]);
  assert.equal(
    go([{ on: "escudo", value: 1 }], 1, ward, 30).resource!.gained,
    0,
  );
});

test("recurso: com a Graça para pagar, a skill a gasta, vale mais e sai fora da recarga global", () => {
  const empower = { cost: 3, bonus: 0.5 };
  const heal = skill("curar", {
    cooldownMs: ONCE,
    resourceEmpower: empower,
    effects: [{ type: "cura", target: "proprio", pctMaxHp: 0.02 }],
  });
  const strike = skill("luz-sagrada", { cooldownMs: ONCE, effects: [holy(1)] });
  const go = (start: number, maxSeconds = 5) => {
    const f = calm(grace(fighterOf("padre", [heal, strike]), start));
    return hero(run([f], [foe()], { maxSeconds, carry: [startAt(f, 0.5)] }));
  };
  near((go(3).hpPct - 0.5) / (go(2).hpPct - 0.5), 1.5, 1e-6, "+50%");
  assert.equal(go(3).resource!.spent, 3);
  assert.equal(go(2).resource!.spent, 0);
  // Fora da recarga global: a skill seguinte sai logo, e não um segundo depois.
  assert.equal(go(3, 0.5).casts["luz-sagrada"], 1);
  assert.equal(go(2, 0.5).casts["luz-sagrada"], undefined);
  // O escudo da skill também vale mais.
  const ward = skill("escudo-sagrado", {
    cooldownMs: ONCE,
    resourceEmpower: empower,
    effects: [
      { type: "escudo", target: "proprio", pctMaxHp: 0.1, durationMs: 8000 },
    ],
  });
  const size = (start: number) =>
    shieldOn(
      run([grace(fighterOf("padre", [ward]), start)], [foe()], {
        maxSeconds: 3,
      }),
      0,
      "escudo-sagrado",
    );
  near(size(3) / size(2), 1.5, 0.01, "o escudo");
});

test("efeito: o Escudo Antecipado segura em dobro o Golpe Pesado, e só ele", () => {
  const ward = (heavyMult?: number) =>
    skill("escudo-sagrado", {
      cooldownMs: ONCE,
      effects: [
        {
          type: "escudo",
          target: "proprio",
          pctMaxHp: 0.02,
          durationMs: 60000,
          ...(heavyMult ? { heavyMult } : {}),
        },
      ],
    });
  const hp = fighterOf("padre").stats.hp;
  const go = (s: SkillDef, enemies: EnemyInput[]) =>
    hero(run([calm(fighterOf("padre", [s]))], enemies, { maxSeconds: 6 }));
  // Um golpe básico fraco no começo (antes do escudo) e o Golpe Pesado aos 5 s.
  const heavy = [
    foe({
      autoRaw: hp * 0.002,
      attacksPerSecond: 0.01,
      buster: { everySeconds: 5, mult: 200 },
    }),
  ];
  const plain = go(ward(), heavy);
  const early = go(ward(2), heavy);
  assert.ok(plain.absorbed > 0);
  near(early.absorbed / plain.absorbed, 2, 0.01, "em dobro");
  near(
    plain.taken - early.taken,
    plain.absorbed,
    plain.absorbed * 0.01,
    "o que deixou de chegar à vida",
  );
  // Contra o golpe comum, o escudo segura o de sempre.
  const hitter = [foe({ autoRaw: hp * 0.05, attacksPerSecond: 1 })];
  near(
    go(ward(2), hitter).absorbed,
    go(ward(), hitter).absorbed,
    1e-9,
    "golpe comum",
  );
});

test("efeito: a purificação que procura o aflito, dá recurso, imuniza e devolve o efeito", () => {
  const a = calm(fighterOf("cacador"));
  const b = calm(fighterOf("cacador"));
  // O paladino purifica (tanque: a maldição não cai nele); a primeira vai em `a`, a segunda em `b`.
  const go = (
    s: SkillDef,
    maxSeconds: number,
    talents: Talents = {},
    bHp = 1,
  ) =>
    run(
      [
        withTalents(grace(fighterOf("paladino", [s]), 0, [], 1e9), talents),
        a,
        b,
      ],
      curser(),
      { maxSeconds, carry: [undefined, undefined, startAt(b, bHp)] },
    );
  // Sem procurar, a skill vai no aliado com menos vida e a maldição fica em quem a tem.
  const blind = hero(go(purify(), 9, {}, 0.3), 1).taken;
  const seeking = hero(go(purify({ seek: true }), 9, {}, 0.3), 1).taken;
  near(blind / a.stats.hp, 0.04, 0.005, "a maldição inteira");
  assert.ok(seeking < blind * 0.25, `${seeking} contra ${blind}`);
  // Luz que Limpa: 1 do recurso por efeito tirado (as maldições dos 5, 10 e 15 s).
  assert.equal(
    hero(go(purify({ seek: true, resource: 1 }), 19)).resource!.gained,
    3,
  );
  assert.equal(hero(go(purify({ seek: true }), 19)).resource!.gained, 0);
  // Imunizar: quem foi purificado não pega o mesmo efeito de novo enquanto dura.
  assert.equal(hero(go(purify({ seek: true }), 24)).casts.purificar, 4);
  assert.equal(
    hero(go(purify({ seek: true, immuneMs: 20000 }), 24)).casts.purificar,
    2,
  );
  // Devolver o Mal: o efeito tirado volta como dano sagrado em quem o pôs.
  const back = go(
    purify({ seek: true, returns: { coefPerSec: 0.4, durationMs: 4000 } }),
    12,
  );
  assert.ok(eventSum(back, "purificar", 0, FOE_BASE) > 0);
  assert.equal(eventSum(go(purify({ seek: true }), 12), "purificar"), 0);
  // Véu de Luz: o purificado ganha um escudo.
  const veil = go(purify({ seek: true }), 9, {
    purifyShield: { coef: 0.1, seconds: 8 },
  });
  assert.ok(statusOn(veil, "h", 1, "veu-de-luz") > 0);
  assert.equal(
    statusOn(go(purify({ seek: true }), 9), "h", 1, "veu-de-luz"),
    0,
  );
});

test("efeito: a redução para quem está ferido só vale abaixo de 30% da vida", () => {
  const bless = (value: number) =>
    skill("bencao", {
      cooldownMs: ONCE,
      effects: [
        {
          type: "buff",
          target: "grupo",
          stat: "reducaoFerido",
          value,
          durationMs: 60000,
        },
      ],
    });
  const taken = (value: number, hpPct: number) => {
    const f = calm(fighterOf("padre", [bless(value)]));
    return hero(
      run([f], [foe({ autoRaw: f.stats.hp * 0.01, attacksPerSecond: 1 })], {
        maxSeconds: 20,
        carry: [startAt(f, hpPct)],
      }),
    ).taken;
  };
  // O primeiro golpe sai antes da bênção.
  between(taken(0.16, 0.28) / taken(0, 0.28), 0.84, 0.85, "ferido");
  near(taken(0.16, 0.9) / taken(0, 0.9), 1, 1e-12, "com a vida alta, nada");
});

test("efeito: quem volta pode vir com escudo e com as recargas zeradas; o Anjo da Guarda segura o golpe fatal", () => {
  const a = calm(fighterOf("cacador", [skill("tiro", { cooldownMs: ONCE })]));
  // A Investida mata o aliado aos 5 s e de novo aos 10 s.
  const boss = [foe({ autoRaw: 1, charge: { everySeconds: 5, mult: 1e9 } })];
  const raise = (extra: Partial<Extract<Fx, { type: "reviver" }>> = {}) =>
    skill("ressurreicao", {
      cooldownMs: ONCE,
      condition: { kind: "aliadoCaido" },
      effects: [{ type: "reviver", hpPct: 0.3, ...extra }],
    });
  const go = (s: SkillDef, maxSeconds = 8, aHp = 1) =>
    run([calm(fighterOf("paladino", [s])), a], boss, {
      maxSeconds,
      carry: [undefined, startAt(a, aHp)],
    });
  const plain = go(raise());
  assert.equal(plain.deaths, 1);
  assert.equal(hero(plain, 1).alive, true);
  assert.equal(shieldOn(plain, 1, "ressurreicao"), 0);
  assert.equal(hero(plain, 1).casts.tiro, 1);
  // Volta Limpa: 20% da vida de quem volta em escudo.
  near(
    shieldOn(go(raise({ shieldPct: 0.2, shieldMs: 8000 })), 1, "ressurreicao") /
      a.stats.hp,
    0.2,
    0.01,
    "o escudo de quem volta",
  );
  // Segunda Chance: as recargas zeradas (a skill de uma vez só sai de novo).
  assert.equal(hero(go(raise({ resetCooldowns: true })), 1).casts.tiro, 2);

  // Anjo da Guarda: o golpe fatal dentro do prazo deixa o aliado com 20% e gasta a marca.
  const angel = (durationMs: number) =>
    skill("anjo-da-guarda", {
      cooldownMs: ONCE,
      effects: [{ type: "anjo", hpPct: 0.2, durationMs }],
    });
  const saved = go(angel(20000), 8, 0.9);
  assert.equal(saved.deaths, 0);
  near(hero(saved, 1).hpPct, 0.2, 0.01, "fica com 20%");
  assert.ok(
    saved.frames!.some((x) =>
      (x.u?.h[1] ?? []).some(
        (st) => st.s === "anjo-da-guarda" && st.st === "anjo",
      ),
    ),
    "a marca aparece no aliado",
  );
  assert.equal(go(angel(20000), 12, 0.9).firstDeath!.seconds, 10, "uma vez");
  assert.equal(go(angel(3000), 8, 0.9).firstDeath!.seconds, 5, "vencida");
});

test("gancho: a cura tirada do dano pode ir para o grupo vivo, em partes iguais", () => {
  const strike = skill("castigo-divino", {
    cooldownMs: 4000,
    effects: [holy(0.5)],
    hooks: [{ on: "danoCura", pct: 0.3, target: "grupo" }],
  });
  const party = [
    calm(fighterOf("padre", [strike])),
    calm(fighterOf("cacador")),
    calm(fighterOf("guerreiro")),
  ];
  const r = run(party, [foe()], {
    maxSeconds: 20,
    carry: party.map((f) => startAt(f, 0.3)),
  });
  const dealt = eventSum(r, "castigo-divino", 0);
  const each = [0, 1, 2].map((i) => healSum(r, "castigo-divino", i));
  assert.ok(each[0]! > 0);
  near(each[1]! / each[0]!, 1, 0.01, "o segundo");
  near(each[2]! / each[0]!, 1, 0.01, "o terceiro");
  near((each[0]! + each[1]! + each[2]!) / dealt, 0.3, 0.01, "30% do dano");
});

test("talento: Amparo — a cura em quem está com a vida baixa deixa um escudo", () => {
  const a = calm(fighterOf("cacador"));
  const go = (hpPct: number, talents: Talents) =>
    run(
      [
        withTalents(
          fighterOf("padre", [mend(0.1, { cooldownMs: ONCE })]),
          talents,
        ),
        a,
      ],
      [foe()],
      { maxSeconds: 4, carry: [undefined, startAt(a, hpPct)] },
    );
  const amparo = { rescueShield: { below: 0.35, pct: 0.25, seconds: 10 } };
  const low = go(0.2, amparo);
  const healed = (hero(low, 1).hpPct - 0.2) * a.stats.hp;
  assert.ok(healed > 0);
  near(shieldOn(low, 1, "amparo") / healed, 0.25, 0.01, "25% da cura");
  assert.equal(shieldOn(go(0.6, amparo), 1, "amparo"), 0, "com a vida alta");
  assert.equal(shieldOn(go(0.2, {}), 1, "amparo"), 0, "sem o nó");
});

test("talento: Fluxo de Graça repete parte da cura com a Graça no outro aliado ferido", () => {
  const heal = mend(0.05, {
    cooldownMs: ONCE,
    resourceEmpower: { cost: 3, bonus: 0.5 },
  });
  const a = calm(fighterOf("cacador"));
  const b = calm(fighterOf("guerreiro"));
  const go = (start: number, talents: Talents) => {
    const r = run(
      [withTalents(grace(fighterOf("padre", [heal]), start), talents), a, b],
      [foe()],
      { maxSeconds: 3, carry: [undefined, startAt(a, 0.3), startAt(b, 0.5)] },
    );
    return { first: healSum(r, "curar", 1), other: healSum(r, "curar", 2) };
  };
  const flow = go(3, { empowerSplash: 0.5 });
  assert.ok(flow.first > 0);
  near(flow.other / flow.first, 0.5, 0.01, "metade");
  assert.equal(go(2, { empowerSplash: 0.5 }).other, 0, "sem a Graça");
  assert.equal(go(3, {}).other, 0, "sem o nó");
});

test("talento: Triagem cura primeiro quem fica com menos vida depois do golpe anunciado", () => {
  const heal = mend(0.05, {
    cooldownMs: ONCE,
    condition: { kind: "precisaCura" },
  });
  const tank = calm(fighterOf("guerreiro"));
  const other = calm(fighterOf("druida"));
  // O Golpe Pesado cai no tanque aos 5 s; a cura fica pronta aos `readyAt` segundos.
  const boss = [
    foe({
      autoRaw: 1,
      buster: { everySeconds: 5, mult: tank.stats.hp * 0.5 },
    }),
  ];
  const go = (talents: Talents, readyAt: number) => {
    const p = withTalents(fighterOf("padre", [heal]), talents);
    const r = run([p, tank, other], boss, {
      maxSeconds: readyAt + 0.5,
      carry: [
        { ...startAt(p, 1), cooldowns: { curar: readyAt } },
        startAt(tank, 0.7),
        startAt(other, 0.5),
      ],
    });
    return { tank: healSum(r, "curar", 1), other: healSum(r, "curar", 2) };
  };
  // Sem o nó, a emergência é o aliado com menos vida.
  const plain = go({}, 4);
  assert.ok(plain.other > 0 && plain.tank === 0);
  // Com o nó e o golpe anunciado, a cura vai no tanque que vai levá-lo.
  const triage = go({ triage: { bonus: 0 } }, 4);
  assert.ok(triage.tank > 0 && triage.other === 0);
  // E a cura em quem vai levar o golpe vale mais.
  const boosted = go({ triage: { bonus: 0.25 } }, 4);
  near(boosted.tank / triage.tank, 1.25, 0.01, "a cura no alvo do golpe");
  // Sem golpe anunciado, o nó não muda nada.
  const quiet = go({ triage: { bonus: 0.25 } }, 1);
  assert.ok(quiet.other > 0 && quiet.tank === 0);
  assert.equal(quiet.other, plain.other);
});

test("talento: Luz Compartilhada estende a cura contínua que outro herói pôs", () => {
  const regrowth = skill("regenerar", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "hot",
        target: "aliado",
        pctMaxHpPerSec: 0.002,
        durationMs: 6000,
      },
    ],
  });
  const seconds = (talents: Talents) => {
    const a = calm(fighterOf("cacador"));
    return statusOn(
      run(
        [
          fighterOf("druida", [regrowth]),
          withTalents(fighterOf("padre", [mend(0.01)]), talents),
          a,
        ],
        [foe()],
        { maxSeconds: 30, carry: [undefined, undefined, startAt(a, 0.3)] },
      ),
      "h",
      2,
      "regenerar",
    );
  };
  between(seconds({}), 5, 7, "6 s");
  // Cada cura (a cada 3 s, menos o corte de recarga do padre) dá 2 s: os 6 s passam dos 15 s.
  between(seconds({ hotExtend: 2 }), 15, 26, "estendida a cada cura");
});

test("talento: Milagre cura o grupo quando todos estão com a vida baixa, uma vez por luta", () => {
  const go = (
    pHp: number,
    aHp: number,
    talents: Talents,
    enemies: EnemyInput[] = [foe()],
    maxSeconds = 3,
  ) => {
    const p = withTalents(calm(fighterOf("padre")), talents);
    const a = calm(fighterOf("cacador"));
    return run([p, a], enemies, {
      maxSeconds,
      carry: [startAt(p, pHp), startAt(a, aHp)],
    });
  };
  const miracle = { miracle: { below: 0.4, pct: 0.35 } };
  const r = go(0.3, 0.2, miracle);
  assert.equal(hero(r).casts.milagre, 1);
  // 35% da vida de cada um, com a cura causada do padre.
  between(hero(r, 1).hpPct - 0.2, 0.35, 0.35 * 1.5, "o aliado");
  between(hero(r, 0).hpPct - 0.3, 0.35, 0.35 * 1.5, "o padre");
  assert.ok(healSum(r, "milagre", 1) > 0);
  assert.equal(hero(go(0.3, 0.5, miracle)).casts.milagre, undefined);
  assert.equal(hero(go(0.3, 0.2, {})).casts.milagre, undefined);
  // O Pulso derruba os dois de novo, e o Milagre não volta.
  const hp = fighterOf("cacador").stats.hp;
  const again = go(
    0.3,
    0.2,
    miracle,
    [foe({ pulse: { everySeconds: 2, raw: hp * 0.1 } })],
    30,
  );
  assert.equal(hero(again).casts.milagre, 1);
  assert.ok(again.deaths > 0 || hero(again, 1).hpPct < 0.4);
});

test("talento: Escudo Residual devolve parte da mana do escudo que acabou sem ser gasto", () => {
  const ward = skill("escudo-sagrado", {
    cooldownMs: ONCE,
    manaPct: 0.1,
    effects: [
      { type: "escudo", target: "proprio", pctMaxHp: 0.05, durationMs: 4000 },
    ],
  });
  const hp = fighterOf("padre").stats.hp;
  const mp = (
    skills: SkillDef[],
    talents: Talents,
    enemies: EnemyInput[] = [foe()],
  ) => {
    const f = withTalents(calm(fighterOf("padre", skills)), talents);
    return hero(
      run([f], enemies, {
        maxSeconds: 6,
        carry: [{ ...startAt(f, 1), mp: f.stats.mp * 0.3 }],
      }),
    ).carry.mp;
  };
  const residual = { shieldRefund: 0.5 };
  const cost = mp([], {}) - mp([ward], {});
  assert.ok(cost > 0);
  near((mp([ward], residual) - mp([ward], {})) / cost, 0.5, 1e-6, "metade");
  // O escudo gasto inteiro não devolve nada.
  const hitter = [foe({ autoRaw: hp * 0.1, attacksPerSecond: 1 })];
  near(
    mp([ward], residual, hitter),
    mp([ward], {}, hitter),
    1e-9,
    "escudo gasto",
  );
});

test("talento: Previdência põe um escudo no alvo do chefe no primeiro Golpe Pesado anunciado", () => {
  const boss = [foe({ autoRaw: 1, buster: { everySeconds: 5, mult: 100 } })];
  const go = (talents: Talents) =>
    run(
      [
        withTalents(calm(fighterOf("padre")), talents),
        calm(fighterOf("guerreiro")),
      ],
      boss,
      { maxSeconds: 20 },
    );
  const on = (r: Run) =>
    statusOn(r, "h", 0, "previdencia") + statusOn(r, "h", 1, "previdencia");
  assert.equal(on(go({})), 0);
  const seen = go({ foresight: { coef: 0.4, seconds: 8 } });
  // Um escudo só, de 8 s, antes do golpe dos 5 s; os golpes dos 10 e dos 15 s não ganham outro.
  between(on(seen), 6, 9, "uma vez por luta");
  assert.ok(hero(seen).absorbed > 0);
});

test("talento: Luz sobre Escudo — a cura de outro herói renova o escudo de quem tem o nó", () => {
  const ward = skill("escudo-sagrado", {
    cooldownMs: ONCE,
    effects: [
      { type: "escudo", target: "aliado", pctMaxHp: 0.05, durationMs: 4000 },
    ],
  });
  const seconds = (talents: Talents, healer: "druida" | null) => {
    const a = calm(fighterOf("cacador"));
    const p = withTalents(
      fighterOf("padre", healer ? [ward] : [ward, mend(0.01)]),
      talents,
    );
    return statusOn(
      run(healer ? [p, fighterOf(healer, [mend(0.01)]), a] : [p, a], [foe()], {
        maxSeconds: 20,
        carry: healer
          ? [undefined, undefined, startAt(a, 0.3)]
          : [undefined, startAt(a, 0.3)],
      }),
      "h",
      healer ? 2 : 1,
      "escudo-sagrado",
    );
  };
  between(seconds({}, "druida"), 3, 5, "4 s");
  between(seconds({ shieldRenew: true }, "druida"), 18, 20, "renovado");
  // A cura de quem pôs o escudo não renova.
  between(seconds({ shieldRenew: true }, null), 3, 5, "a própria cura");
});

test("talento: Barreira Divina põe um escudo no grupo no Pulso anunciado, com recarga própria", () => {
  const go = (talents: Talents, magic = true) =>
    run(
      [
        withTalents(calm(fighterOf("padre")), talents),
        calm(fighterOf("cacador")),
      ],
      [foe({ pulse: { everySeconds: 6, raw: 1, magic } })],
      { maxSeconds: 20 },
    );
  const barrier = { barrier: { coef: 0.15, seconds: 6, cooldown: 20 } };
  const r = go(barrier);
  // Um escudo de 6 s em cada um antes do Pulso dos 6 s; os dos 12 e dos 18 s caem na recarga.
  for (const i of [0, 1])
    between(statusOn(r, "h", i, "barreira-divina"), 5, 7, `herói ${i}`);
  assert.ok(hero(r).absorbed > 0);
  assert.ok(hero(r, 1).taken < hero(go({}), 1).taken);
  assert.equal(hero(go({})).absorbed, 0);
  assert.ok(
    statusOn(go(barrier, false), "h", 1, "barreira-divina") > 0,
    "Talho",
  );
});

test("talento: Ardor dá ATQ e MATQ por inimigo com o estado, até o teto", () => {
  const mark = skill("castigo-divino", {
    cooldownMs: ONCE,
    effects: [judged(600000, { area: true })],
  });
  const pack = [minion(), minion(), minion()];
  const auto = (talents: Talents) =>
    hero(run([withTalents(fighterOf("padre", [mark]), talents)], pack))
      .autoDamage;
  const base = auto({});
  const ardor = (max: number) => ({
    statePower: { state: "julgado" as const, per: 0.04, max },
  });
  // O primeiro golpe básico sai antes da marca.
  between(auto(ardor(5)) / base, 1.11, 1.12 + 1e-9, "três Julgados");
  between(auto(ardor(2)) / base, 1.07, 1.08 + 1e-9, "o teto");
});

test("talento: Juízo Coletivo — o Julgado de quem tem o nó sofre mais dano sagrado de qualquer herói", () => {
  const mark = skill("sentenca", {
    cooldownMs: ONCE,
    effects: [judged(600000)],
  });
  const strike = skill("castigo", { cooldownMs: 4000, effects: [holy(1)] });
  const ally = fighterOf("paladino", [strike]);
  const dealt = (talents: Talents) =>
    eventSum(
      run([withTalents(fighterOf("padre", [mark]), talents), ally]),
      "castigo",
      1,
    );
  const own = 1 + (ally.weapon?.holyBonus ?? 0) + (ally.holyBonus ?? 0);
  near(
    dealt({ stateHoly: 0.06 }) / dealt({}),
    (own + 0.06) / own,
    1e-3,
    "+6% de dano sagrado no alvo",
  );
});

test("talento: Flagelo — parte do dano das skills vira cura no grupo, e a cura direta vale menos", () => {
  const strike = skill("luz-sagrada", {
    cooldownMs: 3000,
    effects: [holy(0.4)],
  });
  const scourge = { scourge: { pct: 0.4, healCut: 0.5 } };
  const go = (skills: SkillDef[], talents: Talents) => {
    const p = withTalents(calm(fighterOf("padre", skills)), talents);
    const a = calm(fighterOf("cacador"));
    return run([p, a], [foe()], {
      maxSeconds: 20,
      carry: [startAt(p, 0.2), startAt(a, 0.2)],
    });
  };
  const r = go([strike], scourge);
  const dealt = eventSum(r, "luz-sagrada", 0);
  assert.ok(dealt > 0);
  near(healSum(r, "flagelo") / dealt, 0.4, 0.01, "40% do dano das skills");
  near(
    healSum(r, "flagelo", 0) / healSum(r, "flagelo", 1),
    1,
    0.01,
    "em partes iguais",
  );
  // O golpe básico não conta, e sem o nó não há cura.
  assert.equal(healSum(go([], scourge), "flagelo"), 0);
  assert.equal(healSum(go([strike], {}), "flagelo"), 0);
  // O preço: a cura direta vale metade.
  const healed = (talents: Talents) =>
    healSum(go([mend(0.02)], talents), "curar");
  near(healed(scourge) / healed({}), 0.5, 0.01, "a cura direta");
});

test("talento: Ira Divina — depois de três usos, o seguinte sai como a outra skill, sem custo de mana", () => {
  const light = skill("luz-sagrada", {
    cooldownMs: 2000,
    manaPct: 0.02,
    effects: [holy(1)],
  });
  const wrath = skill("castigo-divino", {
    cooldownMs: 12000,
    manaPct: 0.1,
    effects: [holy(3)],
  });
  const go = (skills: SkillDef[], talents: Talents) => {
    const f = withTalents(calm(fighterOf("padre", skills)), talents);
    return run([f], [foe()], {
      maxSeconds: 20,
      carry: [{ ...startAt(f, 1), mp: f.stats.mp * 0.3 }],
    });
  };
  const ire = { nthCast: { skill: "luz-sagrada", every: 3, cast: wrath } };
  const r = go([light], ire);
  const lights = hero(r).casts["luz-sagrada"]!;
  const wraths = hero(r).casts["castigo-divino"]!;
  const base = go([light], {});
  assert.equal(lights + wraths, hero(base).casts["luz-sagrada"]);
  assert.equal(wraths, Math.floor((lights + wraths) / 4));
  near(
    eventSum(r, "castigo-divino") /
      wraths /
      (eventSum(r, "luz-sagrada") / lights),
    3,
    0.01,
    "o dano é o da outra skill",
  );
  // A mana: só os usos que saíram como a própria skill custam.
  const idleMp = hero(go([], {})).carry.mp;
  near(
    (idleMp - hero(r).carry.mp) / (idleMp - hero(base).carry.mp),
    lights / (lights + wraths),
    1e-6,
    "o uso trocado não custa",
  );
});

test("efeito: a Palavra de Proteção leva o escudo ao aliado da IA fora de chefe; com chefe na sala, fica em quem ele mira (D121)", () => {
  const tank = calm(fighterOf("guerreiro"));
  const hurt = calm(fighterOf("druida"));
  const ward = (follow: boolean) =>
    skill("escudo-sagrado", {
      cooldownMs: 1000,
      condition: [{ kind: "soEmChefe" }, { kind: "aliadoAbaixo", pct: 0.5 }],
      effects: [
        {
          type: "escudo",
          target: "alvo-do-chefe",
          pctMaxHp: 0.01,
          durationMs: 1000,
          ...(follow ? { follow } : {}),
        },
      ],
    });
  const go = (follow: boolean, enemy: EnemyInput) => {
    const r = run([fighterOf("padre", [ward(follow)]), tank, hurt], [enemy], {
      maxSeconds: 12,
      carry: [undefined, undefined, startAt(hurt, 0.3)],
    });
    return {
      tank: statusOn(r, "h", 1, "escudo-sagrado"),
      hurt: statusOn(r, "h", 2, "escudo-sagrado"),
    };
  };
  const boss = foe({ autoRaw: 1, buster: { everySeconds: 5, mult: 50 } });
  // Sem o campo, o escudo é sempre de quem o inimigo mira.
  for (const enemy of [boss, minion({ autoRaw: 1 })]) {
    const plain = go(false, enemy);
    assert.ok(plain.tank > 0);
    assert.equal(plain.hurt, 0);
  }
  // Com ele, fora de chefe: no aliado ferido.
  const word = go(true, minion({ autoRaw: 1 }));
  assert.ok(word.hurt > 0, "o aliado ferido");
  assert.equal(word.tank, 0, "fora de chefe o escudo é do ferido");
  // Com chefe na sala: em quem ele mira, com aliado ferido e fora do aviso do Golpe Pesado também.
  const held = go(true, boss);
  assert.ok(held.tank > 8, "o escudo não sai de cima do alvo do chefe");
  assert.equal(held.hurt, 0, "o ferido fica para a cura");
});

// ------------------------------------------------------------------ Fase 3, peça 8: o Druida

/** A Seiva: o recurso contado, de 0 a 10, sem bônus além do que o teste liga. */
const sap = (
  f: FighterInput,
  extra: Partial<ResourceInput> = {},
): FighterInput =>
  withRes(f, {
    id: "seiva",
    max: 10,
    start: 0,
    carryPct: 0,
    counts: "efeitos",
    ...extra,
  });
/** Um DoT mágico no alvo; sem recarga dada, sai uma vez. */
const thorn = (
  ms: number,
  extra: Partial<Extract<Fx, { type: "dot" }>> = {},
  more: Partial<SkillDef> = {},
): SkillDef =>
  skill("espinhos", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "dot",
        element: "magico",
        coefPerSec: 0.25,
        durationMs: ms,
        ...extra,
      },
    ],
    ...more,
  });
/** Uma cura contínua de 1% da vida por segundo no herói ferido com menos vida; sai uma vez. */
const regrow = (
  ms: number,
  extra: Partial<Extract<Fx, { type: "hot" }>> = {},
  more: Partial<SkillDef> = {},
): SkillDef =>
  skill("rejuvenescer", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "hot",
        target: "aliado",
        pctMaxHpPerSec: 0.01,
        durationMs: ms,
        ...extra,
      },
    ],
    ...more,
  });
/** A mesma cura contínua em todos, feridos ou não. */
const grove = (
  ms: number,
  extra: Partial<Extract<Fx, { type: "hot" }>> = {},
): SkillDef => regrow(ms, { target: "grupo", ...extra });
/** A Casca de Espinhos por 60 s, uma vez. */
const bark = (
  extra: Partial<Extract<Fx, { type: "espinhos" }>> = {},
  more: Partial<SkillDef> = {},
): SkillDef =>
  skill("casca-de-espinhos", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "espinhos",
        target: "aliado",
        coefMatk: 0.2,
        durationMs: 60000,
        ...extra,
      },
    ],
    ...more,
  });
/** A Colheita, uma vez, quando houver o que colher. */
const reap = (
  extra: Partial<Extract<Fx, { type: "colheita" }>> = {},
  more: Partial<SkillDef> = {},
): SkillDef =>
  skill("colheita", {
    cooldownMs: ONCE,
    condition: { kind: "colher", min: 1 },
    effects: [{ type: "colheita", mult: 1, ...extra }],
    ...more,
  });
/** Quanto a vida do herói subiu na luta, de `from` (fração da vida) até o fim. */
const gain = (r: Run, i: number, f: FighterInput, from: number) =>
  hero(r, i).carry.hp - f.stats.hp * from;
/** O número de camadas da cura contínua `s` que a tela mostrou no herói, no máximo. */
const layers = (r: Run, i: number, s: string) =>
  Math.max(
    0,
    ...r
      .frames!.flatMap((x) => x.u?.h[i] ?? [])
      .filter((st) => st.k === "hot" && st.s === s)
      .map((st) => st.n ?? 1),
  );

test("recurso: a Seiva é a conta dos efeitos vivos do herói, e cada ponto soma no atributo", () => {
  const a = calm(fighterOf("cacador"));
  const go = (
    skills: SkillDef[],
    seconds: number,
    extra: Partial<ResourceInput> = {},
  ) =>
    hero(
      run([sap(fighterOf("druida", skills), extra), a], [foe()], {
        maxSeconds: seconds,
        carry: [undefined, startAt(a, 0.3)],
      }),
    );
  assert.equal(go([], 10).resource!.end, 0);
  assert.equal(go([thorn(20000)], 10).resource!.end, 1, "o DoT no inimigo");
  assert.equal(
    go([thorn(20000), regrow(20000)], 10).resource!.end,
    2,
    "e a cura contínua no aliado",
  );
  // O teto do recurso segura a conta.
  assert.equal(
    go([thorn(20000), regrow(20000)], 10, { max: 1 }).resource!.end,
    1,
  );
  // O efeito que acaba sai da conta.
  const gone = go([thorn(5000)], 20).resource!;
  assert.deepEqual([gone.gained, gone.spent, gone.end], [1, 1, 0]);
  // Cada ponto soma no atributo: +50% de poder com um efeito de pé (o primeiro golpe sai antes).
  const auto = (extra: Partial<ResourceInput>) =>
    go([thorn(600000)], 60, extra).autoDamage;
  between(
    auto({ perPoint: { stat: "poder", value: 0.5 } }) / auto({}),
    1.45,
    1.5 + 1e-9,
    "+50% por ponto",
  );
});

test("talento: as curas contínuas acumulam mais vezes e duram mais", () => {
  const a = calm(fighterOf("cacador"));
  const go = (talents: Talents, s: SkillDef, seconds: number) =>
    run([withTalents(fighterOf("druida", [s]), talents), a], [foe()], {
      maxSeconds: seconds,
      carry: [undefined, startAt(a, 0.05)],
    });
  // 10 s de duração a cada 2,5 s: uma camada sem o nó, três com +2.
  const often = regrow(10000, {}, { cooldownMs: 2500 });
  assert.equal(layers(go({}, often, 20), 1, "rejuvenescer"), 1);
  assert.equal(layers(go({ hotStacks: 2 }, often, 20), 1, "rejuvenescer"), 3);
  between(
    healSum(go({ hotStacks: 2 }, often, 20), "rejuvenescer") /
      healSum(go({}, often, 20), "rejuvenescer"),
    2.4,
    3,
    "três camadas curam perto do triplo",
  );
  // A duração: 10 s viram 15.
  near(
    healSum(go({ hotTime: 0.5 }, regrow(10000), 30), "rejuvenescer") /
      healSum(go({}, regrow(10000), 30), "rejuvenescer"),
    1.5,
    0.02,
    "+50% de duração",
  );
});

test("efeito: a cura contínua com atraso só começa depois dele e dura o tempo inteiro (Renovo)", () => {
  const a = calm(fighterOf("cacador"));
  const go = (delayMs: number, seconds: number) =>
    run(
      [fighterOf("druida", [regrow(5000, delayMs ? { delayMs } : {})]), a],
      [foe()],
      { maxSeconds: seconds, carry: [undefined, startAt(a, 0.3)] },
    );
  assert.equal(healSum(go(8000, 6), "rejuvenescer"), 0);
  assert.equal(statusOn(go(8000, 6), "h", 1, "rejuvenescer"), 0);
  near(
    healSum(go(8000, 20), "rejuvenescer") / healSum(go(0, 20), "rejuvenescer"),
    1,
    // A um tique de diferença: o último instante cai de um lado ou do outro da conta.
    0.03,
    "a mesma cura, depois",
  );
  between(statusOn(go(8000, 20), "h", 1, "rejuvenescer"), 4, 6, "5 s na tela");
});

test("efeito: Semear — a cura contínua que acaba pula para quem tem menos vida, uma vez só", () => {
  const a = calm(fighterOf("cacador"));
  const b = calm(fighterOf("cacador"));
  const go = (reseed: number, hpA: number, hpB: number) =>
    run(
      [
        calm(
          fighterOf("druida", [
            regrow(5000, {
              pctMaxHpPerSec: 0.03,
              ...(reseed ? { reseed } : {}),
            }),
          ]),
        ),
        a,
        b,
      ],
      [foe()],
      {
        maxSeconds: 30,
        carry: [undefined, startAt(a, hpA), startAt(b, hpB)],
      },
    );
  // Em quem segue com menos vida: metade da duração a mais; a que pulou não pula de novo.
  near(
    healSum(go(0.5, 0.1, 0.9), "rejuvenescer") /
      healSum(go(0, 0.1, 0.9), "rejuvenescer"),
    1.5,
    0.02,
    "metade da duração a mais",
  );
  // No outro, quando é ele que ficou com menos vida.
  const r = go(0.5, 0.4, 0.45);
  near(
    healSum(r, "rejuvenescer", 2) / healSum(r, "rejuvenescer", 1),
    0.5,
    0.02,
    "metade no outro",
  );
  assert.equal(healSum(go(0, 0.4, 0.45), "rejuvenescer", 2), 0);
});

test("talento: Raízes Fundas — a cura contínua que sobra fica guardada e entra depois do golpe", () => {
  const a = calm(fighterOf("cacador"));
  const go = (talents: Talents, hp: number, raw: number) =>
    run(
      [withTalents(calm(fighterOf("druida", [grove(8000)])), talents), a],
      [foe({ pulse: { everySeconds: 10, raw, magic: true } })],
      { maxSeconds: 12, carry: [undefined, startAt(a, hp)] },
    );
  const roots = { hotBank: { seconds: 3 } };
  const big = a.stats.hp * 0.3;
  // A taxa da cura contínua no caçador (ferido, sem sobra): 8 s dela, e o tique do último instante.
  const rate = gain(go({}, 0.1, 0), 1, a, 0.1) / 8;
  const r = go(roots, 1, big);
  assert.ok(hero(r, 1).taken > 3 * rate, "o golpe abriu espaço para a cura");
  // Com a vida cheia, as 8 s sobram inteiras; ficam guardados 3 s dela.
  near(healSum(r, "raizes-fundas", 1) / (3 * rate), 1, 0.04, "3 s da cura");
  assert.equal(healSum(go({}, 1, big), "raizes-fundas"), 0, "sem o nó");
  // Sem sobra, nada fica guardado.
  assert.equal(healSum(go(roots, 0.1, big), "raizes-fundas", 1), 0);
});

test("talento: Floresta — a cura contínua num aliado deixa uma cópia menor no outro com menos vida", () => {
  const a = calm(fighterOf("cacador"));
  const b = calm(fighterOf("cacador"));
  const go = (talents: Talents) =>
    run(
      [withTalents(calm(fighterOf("druida", [regrow(10000)])), talents), a, b],
      [foe()],
      {
        maxSeconds: 15,
        carry: [undefined, startAt(a, 0.1), startAt(b, 0.5)],
      },
    );
  const r = go({ hotCopy: { skill: "rejuvenescer", pct: 0.4 } });
  near(gain(r, 2, b, 0.5) / gain(r, 1, a, 0.1), 0.4, 1e-6, "40% no outro");
  assert.equal(healSum(r, "rejuvenescer", 0), 0, "não em quem está inteiro");
  assert.equal(healSum(go({}), "rejuvenescer", 2), 0);
  // Só a skill do nó.
  assert.equal(
    healSum(go({ hotCopy: { skill: "outra", pct: 0.4 } }), "rejuvenescer", 2),
    0,
  );
});

test("talento: Estações — cada cura contínua do herói de pé barateia as skills dele", () => {
  const a = calm(fighterOf("cacador"));
  const cost = idle("gasto", { cooldownMs: 2000, manaPct: 0.05 });
  const mp = (skills: SkillDef[], talents: Talents) => {
    const f = withTalents(calm(fighterOf("druida", skills)), talents);
    return hero(
      run([f, a], [foe()], {
        maxSeconds: 20,
        carry: [{ ...startAt(f, 1), mp: f.stats.mp * 0.3 }, undefined],
      }),
    ).carry.mp;
  };
  const still = mp([], {});
  const spent = (talents: Talents, hots: boolean) =>
    still - mp(hots ? [grove(600000), cost] : [cost], talents);
  // Duas curas contínuas de pé (nele e no aliado): 2 × 10% a menos.
  near(
    spent({ hotMana: 0.1 }, true) / spent({}, true),
    0.8,
    0.01,
    "−20% com duas",
  );
  near(spent({ hotMana: 0.1 }, false) / spent({}, false), 1, 1e-9, "sem cura");
});

test("talento: Solo Fértil — a cura direta de outro herói vale mais em quem tem a cura contínua", () => {
  const a = calm(fighterOf("cacador"));
  const go = (talents: Talents, own = false) => {
    const d = withTalents(
      calm(
        fighterOf(
          "druida",
          own
            ? [regrow(600000), mend(0.005)]
            : [regrow(600000, { pctMaxHpPerSec: 0.0001 })],
        ),
      ),
      talents,
    );
    return run(
      own ? [d, a] : [d, calm(fighterOf("padre", [mend(0.005)])), a],
      [foe()],
      {
        maxSeconds: 30,
        carry: own
          ? [undefined, startAt(a, 0.05)]
          : [undefined, undefined, startAt(a, 0.05)],
      },
    );
  };
  near(
    hero(go({ hotBless: 0.1 }), 1).healed / hero(go({}), 1).healed,
    1.1,
    1e-6,
    "+10% na cura do padre",
  );
  // A cura direta do próprio druida não leva.
  near(
    hero(go({ hotBless: 0.1 }, true)).healed / hero(go({}, true)).healed,
    1,
    1e-9,
    "a dele não",
  );
});

test("talento: Coração do Bosque — com a Seiva alta, o herói pulsa uma cura em todos", () => {
  const a = calm(fighterOf("cacador"));
  const go = (min: number) => {
    const d = withTalents(sap(calm(fighterOf("druida", [grove(600000)]))), {
      hotPulse: { min, every: 3, coef: 0.06 },
    });
    return run([d, a], [foe()], {
      maxSeconds: 30,
      carry: [startAt(d, 0.1), startAt(a, 0.1)],
    });
  };
  // Duas curas contínuas de pé: a Seiva chega a 2.
  const r = go(2);
  const pulses = r.frames!.filter((x) =>
    x.e.some((e) => e.k === "magia" && e.s === "coracao-do-bosque"),
  ).length;
  between(pulses, 9, 10, "um pulso a cada 3 s");
  near(
    healSum(r, "coracao-do-bosque", 0) / healSum(r, "coracao-do-bosque", 1),
    1,
    0.01,
    "o mesmo em cada um",
  );
  assert.equal(healSum(go(3), "coracao-do-bosque"), 0, "abaixo do limiar");
});

test("efeito: o DoT que cura manda parte de cada tique para quem tem menos vida", () => {
  const go = (leech: number, bonus = 0) => {
    const d = {
      ...calm(fighterOf("druida", [thorn(20000, leech ? { leech } : {})])),
      ...(bonus ? { leechBonus: bonus } : {}),
    };
    const r = run([d], [foe()], {
      maxSeconds: 8,
      carry: [startAt(d, 0.1)],
    });
    assert.ok(hero(r).hpPct < 1, "a vida não encheu");
    return hero(r).healed / skillDamage(r);
  };
  assert.equal(go(0), 0);
  near(go(0.5), 0.5, 1e-6, "metade do tique");
  near(go(0.5, 0.2), 0.6, 1e-6, "com +20% na cura que vem do dano");
});

test("efeito: Espinheiro — o DoT de um alvo pega em mais inimigos", () => {
  const pack = [minion(), minion(), minion()];
  const on = (spread: number, i: number) =>
    eventSum(
      run(
        [fighterOf("druida", [thorn(20000, spread ? { spread } : {})])],
        pack,
      ),
      "espinhos",
      0,
      FOE_BASE + i,
    );
  assert.ok(on(0, 0) > 0);
  assert.equal(on(0, 1), 0);
  near(on(1, 1) / on(1, 0), 1, 1e-6, "o mesmo DoT no segundo");
  assert.equal(on(1, 2), 0, "só mais um");
});

test("talento: Veneno Verde — os DoTs do herói são veneno, causam mais e acumulam", () => {
  const often = thorn(8000, {}, { cooldownMs: 2000 });
  const go = (talents: Talents) =>
    run([withTalents(fighterOf("druida", [often]), talents)]);
  const green = go({ dotPoison: { stacks: 2, bonus: 0.1 } });
  between(
    eventSum(green, "espinhos") / eventSum(go({}), "espinhos"),
    2.1,
    2.2 + 1e-9,
    "duas camadas de +10%",
  );
  const kinds = (r: Run) =>
    new Set(
      r
        .frames!.flatMap((x) => x.e)
        .filter((e) => e.k === "magia" && e.s === "espinhos")
        .map((e) => ("dt" in e ? e.dt : undefined)),
    );
  assert.deepEqual([...kinds(green)], ["veneno"]);
  assert.deepEqual([...kinds(go({}))], ["dot"]);
});

/** Um golpe mágico que devolve parte do dano em cura ao aliado com menos vida; sai uma vez. */
const drain = (pct = 0.4): SkillDef =>
  skill("espinhos", {
    cooldownMs: ONCE,
    effects: [{ type: "dano", parts: [{ element: "magico", coef: 1 }] }],
    hooks: [{ on: "danoCura", pct, target: "menorHp" }],
  });

test("talento: Sanguessuga — com a vida baixa, a cura que vem do dano é do herói e vale mais", () => {
  const a = calm(fighterOf("cacador"));
  const go = (talents: Talents, hp: number) => {
    const d = withTalents(calm(fighterOf("druida", [drain()])), talents);
    const r = run([d, a], [foe()], {
      maxSeconds: 3,
      carry: [startAt(d, hp), startAt(a, 0.1)],
    });
    return [healSum(r, "espinhos", 0), healSum(r, "espinhos", 1)];
  };
  const leech = { leechSelf: { below: 0.5, bonus: 0.25 } };
  const [, ally] = go({}, 0.4);
  assert.ok(ally! > 0);
  const [self, other] = go(leech, 0.4);
  assert.equal(other, 0);
  near(self! / ally!, 1.25, 0.005, "nele, e +25%");
  // Com a vida acima da linha, segue para quem tem menos vida, sem o bônus.
  const [none, there] = go(leech, 0.8);
  assert.equal(none, 0);
  near(there! / ally!, 1, 1e-6, "no aliado");
});

test("talento: Predador — mais do dano das skills vira cura, e os DoTs também curam; o preço é a cura dele", () => {
  const a = calm(fighterOf("cacador"));
  const pred = { predator: { pct: 0.6, healCut: 0.4 } };
  const go = (skills: SkillDef[], talents: Talents) => {
    const d = withTalents(calm(fighterOf("druida", skills)), talents);
    return run([d, a], [foe()], {
      maxSeconds: 6,
      carry: [undefined, startAt(a, 0.05)],
    });
  };
  const share = (r: Run) => hero(r).healed / skillDamage(r);
  near(share(go([drain()], {})), 0.4, 1e-6, "o gancho da ficha");
  near(share(go([drain()], pred)), 0.6, 1e-6, "com o nó");
  assert.equal(share(go([thorn(10000)], {})), 0);
  near(share(go([thorn(10000)], pred)), 0.6, 1e-6, "o DoT também");
  // O preço: a cura direta e a contínua valem −40%.
  for (const s of [mend(0.01), regrow(10000)])
    near(
      hero(go([s], pred)).healed / hero(go([s], {})).healed,
      0.6,
      1e-6,
      s.id,
    );
});

test("efeito: a Casca de Espinhos devolve dano mágico a quem bate no protegido, uma vez por segundo", () => {
  const tank = calm(fighterOf("guerreiro"));
  const hitter = [foe({ autoRaw: 40, attacksPerSecond: 3 })];
  const go = (s: SkillDef | null, talents: Talents = {}, enemies = hitter) =>
    run(
      [withTalents(calm(fighterOf("druida", s ? [s] : [])), talents), tank],
      enemies,
      { maxSeconds: 30 },
    );
  const back = (r: Run) => eventSum(r, "casca-de-espinhos", 0);
  const r = go(bark());
  const none = go(null);
  assert.ok(back(r) > 0);
  // Três golpes por segundo, um retorno por segundo.
  const returns = r
    .frames!.flatMap((x) => x.e)
    .filter((e) => e.k === "magia" && e.s === "casca-de-espinhos").length;
  between(returns, 28, 30, "um por segundo");
  assert.ok(statusOn(r, "h", 1, "casca-de-espinhos") >= 29, "no tanque");
  assert.equal(statusOn(r, "h", 0, "casca-de-espinhos"), 0);
  near(back(go(bark({ coefMatk: 0.4 }))) / back(r), 2, 0.01, "o coeficiente");
  // A ameaça do retorno é do protegido, não de quem pôs a casca.
  near(hero(r).threat[0]! / hero(none).threat[0]!, 1, 1e-6, "a do druida");
  assert.ok(hero(r, 1).threat[0]! > hero(none, 1).threat[0]!, "a do tanque");
  // Espinhos por Toda Parte: parte do golpe sofrido volta junto.
  const more = (x: number) => back(go(bark(), { thornsBlow: x })) - back(r);
  assert.ok(more(0.5) > 0);
  near(more(1) / more(0.5), 2, 0.02, "na proporção do golpe");
});

test("efeito: a Casca de Espinhos com as bifurcações — cura, todos os que miram, proteção e sem prazo", () => {
  const tank = calm(fighterOf("guerreiro"));
  const pack = [1, 2, 3].map(() => minion({ autoRaw: 40 }));
  const go = (s: SkillDef | null, enemies: EnemyInput[] = pack) => {
    const d = calm(fighterOf("druida", s ? [s] : []));
    return run([d, tank], enemies, {
      maxSeconds: 30,
      carry: [undefined, startAt(tank, 0.5)],
    });
  };
  const back = (r: Run, i?: number) =>
    eventSum(r, "casca-de-espinhos", 0, i === undefined ? i : FOE_BASE + i);
  const plain = go(bark());
  // Espinhos Longos: o retorno pega os três que miram o protegido.
  const long = go(bark({ all: true }));
  near(back(long) / back(plain), 3, 0.05, "os três");
  for (const i of [0, 1, 2]) assert.ok(back(long, i) > 0);
  // Casca Viva: o golpe sofrido cura o protegido, uma vez por segundo.
  assert.equal(healSum(plain, "casca-de-espinhos"), 0);
  const alive = go(bark({ healCoef: 0.005 }));
  assert.ok(healSum(alive, "casca-de-espinhos", 1) > 0);
  near(
    hero(go(bark({ healCoef: 0.01 }))).healed / hero(alive).healed,
    2,
    1e-6,
    "o coeficiente da cura",
  );
  // Raiz de Ferro: o protegido sofre menos e chama mais atenção.
  const iron = go(bark({ guard: 0.2, threat: 0.5 }));
  near(hero(iron, 1).taken / hero(plain, 1).taken, 0.8, 0.01, "−20%");
  assert.ok(hero(iron, 1).threat[0]! > hero(plain, 1).threat[0]! * 1.2);
  // Sem prazo: fica a luta inteira e não sai de novo.
  const short = { durationMs: 1000 };
  const again = { cooldownMs: 2000 };
  between(
    statusOn(go(bark(short, again)), "h", 1, "casca-de-espinhos"),
    10,
    20,
    "com prazo, cai e volta",
  );
  const aura = go(bark({ ...short, aura: true }, again));
  assert.ok(statusOn(aura, "h", 1, "casca-de-espinhos") >= 29);
  assert.equal(hero(aura).casts["casca-de-espinhos"], 1);
});

test("efeito: a Colheita entrega de uma vez o que os DoTs e as curas contínuas ainda dariam", () => {
  const a = calm(fighterOf("cacador"));
  const go = (skills: SkillDef[], hp = 0.1, seconds = 30) => {
    const d = calm(fighterOf("druida", skills));
    return run([d, a], [foe()], {
      maxSeconds: seconds,
      carry: [undefined, startAt(a, hp)],
    });
  };
  // O DoT: o que faltava sai na Colheita e ele acaba; com mult 1, a soma é a do DoT inteiro.
  const whole = eventSum(go([thorn(20000)]), "espinhos");
  const r = go([thorn(20000), reap()]);
  assert.equal(hero(r).casts.colheita, 1);
  assert.ok(eventSum(r, "colheita") > 0.8 * whole, "quase tudo na Colheita");
  near(
    (eventSum(r, "espinhos") + eventSum(r, "colheita")) / whole,
    1,
    0.01,
    "nada se perde",
  );
  near(
    eventSum(go([thorn(20000), reap({ mult: 1.5 })]), "colheita") /
      eventSum(r, "colheita"),
    1.5,
    0.002,
    "o multiplicador",
  );
  // A cura contínua: idem, em quem aproveita.
  const h = go([regrow(20000), reap()]);
  assert.ok(healSum(h, "colheita") > 0);
  near(
    hero(h).healed / hero(go([regrow(20000)])).healed,
    1,
    0.02,
    "a cura inteira",
  );
  assert.ok(statusOn(h, "h", 1, "rejuvenescer") <= 3, "a cura contínua acabou");
  // Podar: só os DoTs.
  const pruned = go([regrow(20000), thorn(20000), reap({ onlyDots: true })]);
  assert.equal(healSum(pruned, "colheita"), 0);
  assert.ok(statusOn(pruned, "h", 1, "rejuvenescer") >= 19);
  assert.ok(eventSum(pruned, "colheita") > 0);
});

test("efeito: a Colheita só colhe a cura que o alvo aproveita, e só sai com o que colher", () => {
  const a = calm(fighterOf("cacador"));
  const go = (skills: SkillDef[], hp: number) => {
    const d = calm(fighterOf("druida", skills));
    return run([d, a], [foe()], {
      maxSeconds: 30,
      carry: [undefined, startAt(a, hp)],
    });
  };
  // Vida cheia: a cura contínua fica onde está e a Colheita não sai.
  const full = go([grove(20000), reap()], 1);
  assert.equal(hero(full).casts.colheita, undefined);
  assert.ok(statusOn(full, "h", 1, "rejuvenescer") >= 19);
  // Um ferido e um inteiro: colhe só a do ferido.
  const mixed = go([grove(20000), reap()], 0.1);
  assert.equal(hero(mixed).casts.colheita, 1);
  assert.ok(statusOn(mixed, "h", 1, "rejuvenescer") <= 3);
  assert.ok(statusOn(mixed, "h", 0, "rejuvenescer") >= 19, "a do inteiro fica");
  // A condição pede o mínimo de efeitos.
  const two = { condition: { kind: "colher" as const, min: 2 } };
  assert.equal(
    hero(go([thorn(20000), reap({}, two)], 1)).casts.colheita,
    undefined,
  );
  assert.equal(
    hero(go([thorn(20000), regrow(20000), reap({}, two)], 0.1)).casts.colheita,
    1,
  );
});

test("efeito: Replantar traz o efeito colhido de volta, e a Ceifa só dá impacto com dano colhido", () => {
  const a = calm(fighterOf("cacador"));
  const go = (skills: SkillDef[], enemies = [foe()]) => {
    const d = calm(fighterOf("druida", skills));
    return run([d, a], enemies, {
      maxSeconds: 40,
      carry: [undefined, startAt(a, 0.1)],
    });
  };
  const whole = eventSum(go([thorn(20000)]), "espinhos");
  const back = go([thorn(20000), reap({ replant: { chance: 1, pct: 0.5 } })]);
  // O DoT inteiro na Colheita e mais metade da duração depois.
  near(
    (eventSum(back, "espinhos") + eventSum(back, "colheita")) / whole,
    1.5,
    0.02,
    "volta com metade da duração",
  );
  // A Ceifa: o impacto é do dano colhido.
  const boss = [foe({ posture: { max: 10 } })];
  const scythe = { impact: 10 };
  assert.ok(go([thorn(20000), reap({}, scythe)], boss).breaks! >= 1);
  assert.equal(go([regrow(20000), reap({}, scythe)], boss).breaks ?? 0, 0);
});

test("efeito: as Sementes curam quem leva um golpe forte, até acabarem", () => {
  const a = calm(fighterOf("cacador"));
  const seeds = (count: number) =>
    skill("florescer", {
      cooldownMs: ONCE,
      effects: [
        {
          type: "sementes",
          count,
          above: 0.05,
          coefMatk: 0.1,
          durationMs: 30000,
        },
      ],
    });
  const go = (count: number, raw: number, seconds = 12) =>
    healSum(
      run(
        [calm(fighterOf("druida", [seeds(count)])), a],
        [foe({ pulse: { everySeconds: 5, raw, magic: true } })],
        { maxSeconds: seconds },
      ),
      "florescer",
    );
  const strong = a.stats.hp * 0.3;
  // Dois Pulsos em dois heróis: quatro golpes fortes.
  const two = go(2, strong);
  assert.ok(two > 0);
  near(go(4, strong) / two, 2, 0.01, "quatro sementes");
  near(go(9, strong) / two, 2, 0.01, "só os golpes que houve");
  // O golpe fraco não gasta semente, e elas valem pelo tempo dado.
  assert.equal(go(2, 1), 0);
  assert.equal(go(2, strong, 4), 0, "antes do primeiro golpe");
});

test("efeito: o buff de um aliado só vai em quem mais inimigos miram (Carvalho Solitário)", () => {
  const tank = calm(fighterOf("guerreiro"));
  const b = calm(fighterOf("cacador"));
  const oak = skill("pele-de-carvalho", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "buff",
        target: "aliado",
        stat: "reducao",
        value: 0.3,
        durationMs: 60000,
      },
    ],
  });
  const go = (skills: SkillDef[]) =>
    run(
      [calm(fighterOf("druida", skills)), tank, b],
      [foe({ autoRaw: 60, pulse: { everySeconds: 3, raw: 60 } })],
      { maxSeconds: 30 },
    );
  const r = go([oak]);
  const base = go([]);
  near(hero(r, 1).taken / hero(base, 1).taken, 0.7, 0.01, "−30% no tanque");
  for (const i of [0, 2])
    near(hero(r, i).taken / hero(base, i).taken, 1, 1e-6, `herói ${i}`);
  assert.ok(statusOn(r, "h", 1, "pele-de-carvalho") >= 29);
  assert.equal(statusOn(r, "h", 0, "pele-de-carvalho"), 0);
});

test("efeito: a velocidade de ataque apressa o golpe básico e a proteção contra a Investida a segura", () => {
  const beat = skill("cancao", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "buff",
        target: "grupo",
        stat: "velocidadeAtaque",
        value: 0.5,
        durationMs: 600000,
      },
    ],
  });
  const autos = (skills: SkillDef[]) =>
    hero(run([fighterOf("druida", skills), fighterOf("cacador")]), 1).autos;
  between(autos([beat]) / autos([]), 1.45, 1.52, "+50% de golpes");
  // A Investida: −60% enquanto a proteção dura; o golpe comum não muda.
  const roots = skill("pele-de-carvalho", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "buff",
        target: "grupo",
        stat: "reducaoInvestida",
        value: 0.6,
        durationMs: 600000,
      },
    ],
  });
  const go = (skills: SkillDef[]) =>
    run(
      [calm(fighterOf("druida", skills)), calm(fighterOf("guerreiro"))],
      [foe({ autoRaw: 60, charge: { everySeconds: 5, mult: 3 } })],
      { maxSeconds: 30 },
    );
  const charged = (r: Run) => eventSum(r, "investida");
  assert.ok(charged(go([])) > 0);
  near(charged(go([roots])) / charged(go([])), 0.4, 0.01, "−60% na Investida");
  near(hero(go([roots]), 1).taken / hero(go([]), 1).taken, 1, 1e-6, "o resto");
});

test("efeito: o Cipó vira os lacaios para o tanque, e não para quem conjurou", () => {
  const vine = (extra: Partial<Extract<Fx, { type: "provocar" }>>) =>
    skill("furia-das-raizes", {
      cooldownMs: 4000,
      effects: [
        {
          type: "dano",
          parts: [{ element: "magico", coef: 3 }],
          targets: "area",
        },
        { type: "provocar", durationMs: 6000, scope: "sala", ...extra },
      ],
    });
  const go = (s: SkillDef, enemies: EnemyInput[], withTank = true) =>
    run(
      [
        calm(fighterOf("druida", [s])),
        ...(withTank ? [calm(fighterOf("guerreiro"))] : []),
        calm(fighterOf("cacador")),
      ],
      enemies,
      { maxSeconds: 20 },
    );
  const pack = [minion({ autoRaw: 30 }), minion({ autoRaw: 30 })];
  // Sem o campo, a provocação é de quem conjurou.
  const own = go(vine({}), pack);
  // (O primeiro golpe de cada lacaio sai no tanque, antes de o druida agir.)
  assert.ok(hero(own).taken > 5 * hero(own, 1).taken);
  // Com ele, os lacaios batem no tanque.
  const r = go(vine({ to: "tanque", minions: true }), pack);
  assert.equal(hero(r).taken, 0);
  assert.ok(hero(r, 1).taken > 0);
  // Sem tanque vivo, em quem conjurou.
  assert.ok(hero(go(vine({ to: "tanque" }), pack, false)).taken > 0);
  // Só os lacaios: o chefe segue em quem tem a ameaça (o tanque e o caçador batem no lacaio).
  const mixed = [minion({ autoRaw: 30 }), foe({ autoRaw: 30 })];
  const all = go(vine({ to: "tanque" }), mixed);
  const some = go(vine({ to: "tanque", minions: true }), mixed);
  assert.equal(hero(all).taken, 0);
  assert.ok(hero(some).taken > 0, "o chefe ficou no druida");
  assert.ok(hero(some, 1).taken > 0, "o lacaio foi para o tanque");
});

test("talento: Muralha de Espinhos — os lacaios que o chefe invoca nascem presos", () => {
  const boss = foe({
    summon: {
      everySeconds: 10,
      count: 1,
      minion: minion({ autoRaw: 60 }),
    },
  });
  const taken = (talents: Talents) => {
    const r = run(
      [
        withTalents(calm(fighterOf("druida")), talents),
        calm(fighterOf("cacador")),
      ],
      [boss],
      { maxSeconds: 15 },
    );
    return hero(r).taken + hero(r, 1).taken;
  };
  assert.ok(taken({}) > 0);
  // Um lacaio aos 10 s bate 5 s; preso por 2 s, bate 3.
  between(taken({ summonRoot: 2 }) / taken({}), 0.55, 0.65, "2 s sem bater");
});

test("talento: Presa Fácil — o inimigo lento ou preso sofre mais crítico de todo herói", () => {
  const slow = skill("furia-das-raizes", {
    cooldownMs: ONCE,
    effects: [
      { type: "debuff", stat: "velocidade", value: 0.25, durationMs: 600000 },
    ],
  });
  const auto = (talents: Talents, skills: SkillDef[]) =>
    hero(
      run([
        withTalents(fighterOf("druida", skills), talents),
        fighterOf("cacador"),
      ]),
      1,
    ).autoDamage;
  const prey = { slowCrit: 0.2 };
  assert.ok(auto(prey, [slow]) > auto({}, [slow]) * 1.02, "no lento");
  near(auto(prey, []) / auto({}, []), 1, 1e-9, "sem lentidão, nada");
});

test("talento: Fúria da Floresta — a janela de Vulnerável dura mais e cura o grupo", () => {
  // Uma quebra só: a barra volta grande demais para encher de novo.
  const boss = [foe({ posture: { max: 10, growth: 1e6 } })];
  const breaker = idle("quebra", { impact: 10, cooldownMs: ONCE });
  const d = calm(fighterOf("druida", [breaker]));
  const a = calm(fighterOf("cacador"));
  const go = (talents: Talents) =>
    run([withTalents(d, talents), a], boss, {
      maxSeconds: 20,
      carry: [startAt(d, 0.1), startAt(a, 0.1)],
    });
  const fury = { breakWindow: { seconds: 2, healPct: 0.02 } };
  const base = statusOn(go({}), "x", 0, "vulneravel");
  assert.equal(statusOn(go(fury), "x", 0, "vulneravel") - base, 2);
  const r = go(fury);
  assert.equal(healSum(go({}), "furia-da-floresta"), 0);
  // 8 s a 2% da própria vida por segundo (com a cura causada do druida), igual nos dois.
  const share = [
    gain(r, 0, d, 0.1) / d.stats.hp,
    gain(r, 1, a, 0.1) / a.stats.hp,
  ];
  between(share[0]!, 0.159, 0.17, "8 s de 2%");
  // A um tique de diferença: quem age depois da quebra já recebe a cura no mesmo instante.
  near(share[1]! / share[0]!, 1, 0.02, "a mesma fração em cada um");
});

test("talento: Praga Viva — os DoTs pulam do inimigo que morreu para outro vivo, com a duração inteira", () => {
  // Só o dano contínuo conta: quem mata é o DoT.
  const only = { noDirect: true };
  const tick =
    eventSum(
      run(
        [withTalents(fighterOf("druida", [thorn(30000)]), only)],
        [minion()],
        {
          maxSeconds: 10,
        },
      ),
      "espinhos",
    ) / 10;
  const pack = [minion({ hp: tick * 2.5 }), minion()];
  const go = (talents: Talents) =>
    run([withTalents(fighterOf("druida", [thorn(30000)]), talents)], pack, {
      maxSeconds: 40,
    });
  assert.equal(eventSum(go(only), "espinhos", 0, FOE_BASE + 1), 0);
  const r = go({ ...only, dotJump: true });
  // Morre perto dos 3 s; o DoT recomeça inteiro no outro: 30 s dele.
  near(
    eventSum(r, "espinhos", 0, FOE_BASE + 1) / (tick * 30),
    1,
    0.05,
    "a duração inteira",
  );
});

test("talento: Ferida Aberta — o alvo com um DoT de quem tem o nó sofre mais de todo dano contínuo", () => {
  const burn = skill("queimar", {
    cooldownMs: ONCE,
    effects: [
      { type: "dot", element: "magico", coefPerSec: 0.3, durationMs: 600000 },
      { type: "dano", parts: [{ element: "magico", coef: 1 }] },
    ],
  });
  const go = (talents: Talents, skills: SkillDef[]) =>
    run([
      withTalents(fighterOf("druida", skills), talents),
      fighterOf("mago", [burn]),
    ]);
  const wound = { openWound: 0.1 };
  const dots = (r: Run, flow: boolean) =>
    r
      .frames!.flatMap((x) => x.e)
      .reduce(
        (n, e) =>
          n +
          (e.k === "magia" && e.s === "queimar" && "dt" in e === flow
            ? e.v
            : 0),
        0,
      );
  const on = go(wound, [thorn(600000)]);
  const off = go({}, [thorn(600000)]);
  near(dots(on, true) / dots(off, true), 1.1, 0.005, "o DoT do mago");
  near(dots(on, false) / dots(off, false), 1, 1e-6, "o golpe direto não");
  near(
    eventSum(on, "espinhos") / eventSum(off, "espinhos"),
    1.1,
    0.005,
    "o DoT do próprio druida",
  );
  // Sem o DoT de quem tem o nó no alvo, nada.
  near(dots(go(wound, []), true) / dots(go({}, []), true), 1, 1e-6, "sem DoT");
});

test("talento: o preço da Árvore da Vida — o dano direto é zero, o contínuo segue", () => {
  const strike = skill("golpe", { cooldownMs: 3000 });
  const go = (talents: Talents) =>
    run([withTalents(fighterOf("druida", [strike, thorn(600000)]), talents)]);
  const r = go({ noDirect: true });
  assert.equal(hero(r).autoDamage, 0);
  assert.equal(eventSum(r, "golpe"), 0);
  near(
    eventSum(r, "espinhos") / eventSum(go({}), "espinhos"),
    1,
    1e-6,
    "o DoT igual",
  );
  near(
    hero(r).damage / eventSum(r, "espinhos"),
    1,
    0.002,
    "todo o dano é o do DoT",
  );
});

// ------------------------------------------------------------------ Fase 3, peça 8: o que a ficha pediu depois

test("efeito: o Cipó não segura a skill que não bate; a provocação comum espera um inimigo solto", () => {
  const roots = (extra: Partial<Extract<Fx, { type: "provocar" }>>) =>
    skill("furia-das-raizes", {
      cooldownMs: 4000,
      effects: [
        {
          type: "debuff",
          stat: "velocidade",
          value: 0.25,
          bossValue: 0.12,
          durationMs: 8000,
          targets: "area",
        },
        { type: "provocar", durationMs: 4000, scope: "sala", ...extra },
      ],
    });
  // O lacaio está no tanque: não há inimigo solto.
  const casts = (s: SkillDef) =>
    hero(
      run(
        [calm(fighterOf("druida", [s])), calm(fighterOf("guerreiro"))],
        [minion({ autoRaw: 30 })],
        { maxSeconds: 20 },
      ),
    ).casts["furia-das-raizes"] ?? 0;
  assert.equal(casts(roots({})), 0);
  assert.ok(casts(roots({ to: "tanque", minions: true })) >= 4);
});

test("efeito: o buff sem prazo de um aliado só fica num herói, não sai de novo e passa adiante se ele cai", () => {
  const oak = skill("pele-de-carvalho", {
    cooldownMs: 2000,
    effects: [
      {
        type: "buff",
        target: "aliado",
        stat: "reducao",
        value: 0.3,
        durationMs: 0,
        aura: true,
      },
    ],
  });
  const tank = calm(fighterOf("guerreiro"));
  const b = calm(fighterOf("cacador"));
  const go = (tankHp: number, raw = 60) =>
    run([calm(fighterOf("druida", [oak])), tank, b], [foe({ autoRaw: raw })], {
      maxSeconds: 30,
      carry: [undefined, startAt(tank, tankHp), undefined],
    });
  const r = go(1);
  assert.equal(hero(r).casts["pele-de-carvalho"], 1);
  assert.ok(statusOn(r, "h", 1, "pele-de-carvalho") >= 29);
  assert.equal(statusOn(r, "h", 0, "pele-de-carvalho"), 0);
  assert.equal(statusOn(r, "h", 2, "pele-de-carvalho"), 0);
  // O tanque cai cedo: o buff sai de novo, no herói que o chefe passou a mirar.
  const fallen = go(0.05, 400);
  assert.equal(hero(fallen, 1).alive, false);
  assert.ok(statusOn(fallen, "h", 1, "pele-de-carvalho") > 0, "começou nele");
  assert.equal(hero(fallen).casts["pele-de-carvalho"], 2);
  assert.ok(
    statusOn(fallen, "h", 0, "pele-de-carvalho") +
      statusOn(fallen, "h", 2, "pele-de-carvalho") >
      0,
    "o buff foi para outro herói",
  );
});

test("IA: com o campo, a skill guardada para o golpe anunciado sai também no aviso da Investida", () => {
  const guard = (charge: boolean) =>
    skill("pele-de-carvalho", {
      cooldownMs: ONCE,
      condition: charge
        ? { kind: "chefePreparando", charge: true }
        : { kind: "chefePreparando" },
      effects: [
        {
          type: "buff",
          target: "grupo",
          stat: "reducaoInvestida",
          value: 0.6,
          durationMs: 600000,
        },
      ],
    });
  const go = (charge: boolean) =>
    run(
      [
        calm(fighterOf("druida", [guard(charge)])),
        calm(fighterOf("guerreiro")),
      ],
      [foe({ autoRaw: 60, charge: { everySeconds: 5, mult: 3 } })],
      { maxSeconds: 30 },
    );
  // Sem o campo, a condição só olha o Golpe Pesado: a skill fica guardada a luta toda.
  const held = go(false);
  assert.equal(hero(held).casts["pele-de-carvalho"], undefined);
  const r = go(true);
  assert.equal(hero(r).casts["pele-de-carvalho"], 1);
  // Sai no aviso: já a primeira Investida entra menor.
  near(
    eventSum(r, "investida") / eventSum(held, "investida"),
    0.4,
    0.01,
    "todas as Investidas, da primeira em diante",
  );
});

test("talento: Solo Fértil — a poção também vale mais em quem tem a cura contínua", () => {
  const a = { ...fighterOf("cacador"), potionAt: { hp: 0.5, mp: 0 } };
  const go = (talents: Talents) => {
    const d = withTalents(
      calm(fighterOf("druida", [regrow(600000, { pctMaxHpPerSec: 0.0001 })])),
      talents,
    );
    // O talho derruba o caçador abaixo da metade da vida com a cura contínua já nele.
    const r = run(
      [d, a],
      [foe({ pulse: { everySeconds: 3, raw: 300, magic: false } })],
      {
        maxSeconds: 20,
        carry: [undefined, { ...startAt(a, 0.55), pots: 5 }],
      },
    );
    const first = r
      .frames!.flatMap((x) => x.e)
      .flatMap((e) =>
        e.k === "pocao" && e.a === 1 && e.v > 0 ? [e.v] : [],
      )[0];
    assert.ok(first, "o caçador tomou a poção de vida");
    return first;
  };
  near(go({ hotBless: 0.1 }) / go({}), 1.1, 0.01, "+10% na poção");
});

test("IA: a Colheita não gasta a recarga num efeito que já está acabando", () => {
  const go = (wait: number) => {
    const d = calm(fighterOf("druida", [thorn(8000), reap()]));
    return hero(
      run([d], [foe()], {
        maxSeconds: 20,
        carry: [{ ...startAt(d, 1), cooldowns: { colheita: wait } }],
      }),
    ).casts.colheita;
  };
  // Com 5 s de 8 pela frente, colhe; com 3 s, espera o próximo plantio (que aqui não vem).
  assert.equal(go(3), 1);
  assert.equal(go(5), undefined);
});

// ------------------------------------------------------------------ Fase 3, peça 11: o que a ficha do Assassino pede

type Hook = NonNullable<SkillDef["hooks"]>[number];
/** O Combo: de 0 a `max`, sem ganho além do que o teste liga. */
const combo = (
  f: FighterInput,
  start: number,
  gain: ResourceInput["gain"] = [],
  max = 5,
): FighterInput => withRes(f, { id: "combo", max, start, carryPct: 1, gain });
/** Um veneno físico no alvo; sem recarga dada, sai uma vez. */
const venom = (
  ms: number,
  extra: Partial<Extract<Fx, { type: "dot" }>> = {},
  more: Partial<SkillDef> = {},
): SkillDef =>
  skill("veneno", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "dot",
        element: "fisico",
        coefPerSec: 0.3,
        durationMs: ms,
        poison: true,
        ...extra,
      },
    ],
    ...more,
  });
/** Um sangramento no alvo, uma vez. */
const bleeding = (ms: number): SkillDef =>
  skill("sangria", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "dot",
        element: "fisico",
        coefPerSec: 0.2,
        durationMs: ms,
        kind: "sangramento",
      },
    ],
  });
/** Do que os eventos gravaram com a fonte `source`: só o dano contínuo (`flow`) ou só o direto. */
const bySource = (r: Run, source: string, flow: boolean, to?: number) =>
  (r.frames ?? [])
    .flatMap((f) => f.e)
    .reduce(
      (n, e) =>
        n +
        (e.k === "magia" &&
        e.s === source &&
        !("cura" in e && e.cura) &&
        "dt" in e === flow &&
        (to === undefined || e.b === to)
          ? e.v
          : 0),
      0,
    );
/** Os tipos de dano contínuo que a fonte `source` mostrou na tela. */
const flowKinds = (r: Run, source: string) => [
  ...new Set(
    r
      .frames!.flatMap((x) => x.e)
      .filter((e) => e.k === "magia" && e.s === source && "dt" in e)
      .map((e) => ("dt" in e ? e.dt : undefined)),
  ),
];
/** O valor médio de um golpe físico do lutador no inimigo do nível, com `flat` a mais de crítico. */
const meanHit = (
  f: FighterInput,
  flat = 0,
  archetype: EnemyInput["archetype"] = "chefe",
) => {
  const c = B.critChance(
    f.stats.critRating,
    B.monsterStats(archetype, L).critRes,
    flat,
  );
  return (
    (1 - c) * ((f.stats.minRoll + 1) / 2) +
    c * (B.cfg.crit.multiplier + f.stats.critMultBonus)
  );
};
/** O dano de skill (tudo o que não é golpe básico) de um herói do resultado. */
const skillDamage_ = (h: Run["heroes"][number]) => h.damage - h.autoDamage;
/** O herói que os inimigos miram a luta inteira: ninguém alcança a ameaça dele. */
const loud = (f: FighterInput, threat = 1e6): FighterInput => ({
  ...f,
  stats: { ...f.stats, threat },
});
/** O guerreiro que quebra a Postura de 1 do chefe a cada `cooldownMs`. */
const breakerOf = (cooldownMs: number): FighterInput =>
  fighterOf(
    "guerreiro",
    [idle("quebra", { impact: 1, cooldownMs })],
    "martelo",
  );
const brittle = (): EnemyInput => foe({ posture: { max: 1, growth: 0 } });

test("lutador: o crítico plano dos nós entra no golpe básico e nas skills", () => {
  const f = fighterOf("assassino");
  const want = meanHit(f, 0.1) / meanHit(f);
  assert.ok(want > 1.01);
  const auto = (x: FighterInput) => hero(run([x])).autoDamage;
  near(auto({ ...f, critBonus: 0.1 }) / auto(f), want, 1e-9, "golpe básico");
  const s = fighterOf("assassino", [skill("golpe")]);
  near(
    skillDamage(run([{ ...s, critBonus: 0.1 }])) / skillDamage(run([s])),
    want,
    1e-9,
    "skill",
  );
});

test("lutador: a esquiva plana dos nós soma na esquiva", () => {
  const f = calm(fighterOf("assassino"));
  const hit = B.monsterStats("chefe", L).hit;
  const av = (flat: number) =>
    B.avoidChance(f.stats.flee, f.stats.luck, hit, L, { flat });
  assert.ok(av(0.1) > av(0) + 0.05, "o teto de evasão não esconde a diferença");
  const taken = (x: FighterInput) =>
    hero(run([x], [foe({ autoRaw: 30 })], { maxSeconds: 20 })).taken;
  near(
    taken({ ...f, dodgeBonus: 0.1 }) / taken(f),
    (1 - av(0.1)) / (1 - av(0)),
    1e-9,
    "o golpe que entra",
  );
});

test("efeito: o DoT da skill de gasto variável vale por ponto gasto só quando pede", () => {
  const rip = (perSpend: boolean) =>
    skill("estripar", {
      cooldownMs: ONCE,
      resourceCost: 1,
      resourceSpend: { max: 5 },
      effects: [
        {
          type: "dot",
          element: "fisico",
          coefPerSec: 0.15,
          durationMs: 6000,
          kind: "sangramento",
          ...(perSpend ? { perSpend: true } : {}),
        },
      ],
    });
  const at = (n: number, perSpend: boolean) =>
    skillDamage(
      run([combo(fighterOf("assassino", [rip(perSpend)]), n)], [foe()], {
        maxSeconds: 10,
      }),
    );
  assert.ok(at(1, true) > 0);
  near(at(3, true) / at(1, true), 3, 1e-6, "três pontos");
  near(at(5, true) / at(1, true), 5, 1e-6, "cinco pontos");
  near(at(5, false) / at(1, false), 1, 1e-6, "sem o campo, não lê os pontos");
});

test("efeito: esticar os DoTs do herói no alvo — só os do tipo pedido, e por ponto na skill de gasto variável", () => {
  const stretch = (spend: boolean) =>
    skill("envenenar-a-ferida", {
      cooldownMs: ONCE,
      ...(spend ? { resourceCost: 1, resourceSpend: { max: 5 } } : {}),
      effects: [{ type: "estendeDots", ms: 1000, kind: "veneno" }],
    });
  const go = (skills: SkillDef[], points = 0) =>
    run([combo(fighterOf("assassino", skills), points)], [foe()], {
      maxSeconds: 40,
    });
  // O DoT sai no 0 s e a skill que estica no 1 s; só o DoT causa dano de skill.
  const flow = (skills: SkillDef[], points = 0) =>
    skillDamage(go(skills, points));
  const base = flow([venom(20000)]);
  near(
    flow([venom(20000), stretch(false)]) / base,
    21 / 20,
    0.008,
    "+1 s em 20 s",
  );
  near(
    flow([venom(20000), stretch(true)], 3) / base,
    23 / 20,
    0.008,
    "+1 s por ponto gasto",
  );
  near(
    flow([bleeding(20000), stretch(false)]) / flow([bleeding(20000)]),
    1,
    1e-9,
    "o sangramento não é veneno",
  );
});

test("efeito: copiar os venenos do alvo nos outros inimigos, com o tempo que falta e dentro do teto", () => {
  const cloud = (cooldownMs: number) =>
    skill("contagio", {
      cooldownMs,
      effects: [{ type: "copiaDots", kind: "veneno" }],
    });
  const pack = [minion(), minion(), minion()];
  const go = (skills: SkillDef[]) =>
    run([fighterOf("assassino", skills)], pack, { maxSeconds: 30 });
  const on = (r: Run, s: string, i: number) => eventSum(r, s, 0, FOE_BASE + i);
  const none = go([venom(20000), bleeding(20000)]);
  assert.ok(on(none, "veneno", 0) > 0);
  assert.equal(on(none, "veneno", 1), 0);
  // O veneno sai no 0 s e a cópia no 2 s: 18 dos 20 s nos outros dois.
  const once = go([venom(20000), bleeding(20000), cloud(ONCE)]);
  near(
    on(once, "veneno", 1) / on(once, "veneno", 0),
    18 / 20,
    0.02,
    "o tempo que falta",
  );
  near(
    on(once, "veneno", 2) / on(once, "veneno", 1),
    1,
    1e-9,
    "em todos os outros",
  );
  assert.equal(on(once, "sangria", 1), 0, "só o tipo pedido");
  // De novo e de novo: no teto de camadas, a cópia não soma nem renova.
  const often = go([venom(20000), bleeding(20000), cloud(3000)]);
  near(
    on(often, "veneno", 1) / on(once, "veneno", 1),
    1,
    1e-9,
    "não passa do teto",
  );
});

test("gancho: o acerto por golpe vale uma vez por golpe também no modo esperado", () => {
  const flurry = (perHit: boolean | null) => {
    const hook: Hook = {
      on: "acerto",
      chance: 1,
      ...(perHit ? { perHit: true } : {}),
      effects: [
        {
          type: "dot",
          element: "fisico",
          coefPerSec: 0.08,
          durationMs: 20000,
          poison: true,
          stacks: 5,
        },
      ],
    };
    return skill("sequencia", {
      cooldownMs: ONCE,
      effects: [
        { type: "dano", hits: 4, parts: [{ element: "fisico", coef: 1 }] },
      ],
      ...(perHit === null ? {} : { hooks: [hook] }),
    });
  };
  // O que o gancho soma ao dano da skill (a conta exata, sem o arredondamento dos eventos).
  const total = (perHit: boolean | null) =>
    skillDamage(
      run([fighterOf("assassino", [flurry(perHit)])], [foe()], {
        maxSeconds: 10,
      }),
    );
  const flow = (perHit: boolean) => total(perHit) - total(null);
  assert.ok(flow(false) > 0);
  near(flow(true) / flow(false), 4, 1e-6, "quatro golpes, quatro venenos");
});

test("gancho: cada crítico da skill dá o recurso (no modo esperado, pela chance)", () => {
  const onCrit: Hook = { on: "critico", resource: 1 };
  const dance = (hook: boolean) =>
    skill("danca", {
      cooldownMs: ONCE,
      effects: [
        {
          type: "dano",
          hits: 8,
          critFlat: 0.2,
          parts: [{ element: "fisico", coef: 0.5 }],
        },
      ],
      ...(hook ? { hooks: [onCrit] } : {}),
    });
  const gained = (hook: boolean) =>
    hero(
      run([combo(fighterOf("assassino", [dance(hook)]), 0, [], 100)], [foe()], {
        maxSeconds: 5,
      }),
    ).resource!.gained;
  assert.equal(gained(false), 0);
  const f = fighterOf("assassino");
  const mon = B.monsterStats("chefe", L);
  const crit = B.critChance(f.stats.critRating, mon.critRes, 0.2);
  const lands = 1 - B.heroMissChance(f.stats.hit, mon.flee, false);
  near(gained(true), 8 * crit * lands, 1e-6, "8 golpes × crítico × acerto");
});

test("gancho: a skill que mata o alvo zera a própria recarga e devolve o recurso gasto", () => {
  const onKill: Hook = { on: "abate", reset: true, refund: true };
  const base = hero(
    run([fighterOf("assassino")], [minion()], { maxSeconds: 10 }),
  );
  const blow = base.autoDamage / base.autos;
  const kill = (hook: boolean) =>
    skill("emboscada", {
      cooldownMs: 20000,
      resourceDump: { above: 0, perPoint: 0.2 },
      effects: [{ type: "dano", parts: [{ element: "fisico", coef: 3 }] }],
      ...(hook ? { hooks: [onKill] } : {}),
    });
  // Dois lacaios que o golpe básico não mata e a skill mata; o terceiro aguenta.
  const pack = [minion({ hp: blow * 4 }), minion({ hp: blow * 4 }), minion()];
  const go = (hook: boolean) =>
    hero(
      run([combo(fighterOf("assassino", [kill(hook)]), 5)], pack, {
        maxSeconds: 4,
      }),
    );
  assert.equal(go(false).casts.emboscada, 1);
  const r = go(true);
  assert.equal(r.casts.emboscada, 3, "a recarga volta a cada morte");
  near(r.resource!.spent, 5, 1e-9, "só o gasto do golpe que não matou fica");
  assert.equal(r.resource!.end, 0);
});

test("gancho: o bônus no alvo Vulnerável só vale na janela da quebra", () => {
  const onOpen: Hook = { on: "bonus", when: "vulneravel", value: 0.5 };
  const strike = (bonus: boolean) =>
    skill("ponto-vital", {
      cooldownMs: 2000,
      ...(bonus ? { hooks: [onOpen] } : {}),
    });
  const go = (bonus: boolean, posture: boolean) =>
    eventSum(
      run(
        [fighterOf("assassino", [strike(bonus)]), breakerOf(1000)],
        [posture ? brittle() : foe()],
        { maxSeconds: 30 },
      ),
      "ponto-vital",
    );
  near(go(true, false) / go(false, false), 1, 1e-9, "sem janela, nada");
  between(
    go(true, true) / go(false, true),
    1.3,
    1.5 + 1e-9,
    "+50% enquanto o chefe está Vulnerável",
  );
});

test("talento: Primeiro Sangue — o primeiro golpe do herói em cada inimigo é crítico", () => {
  const f = fighterOf("assassino");
  const crit = (archetype: EnemyInput["archetype"]) =>
    (B.cfg.crit.multiplier + f.stats.critMultBonus) / meanHit(f, 0, archetype);
  const plain = hero(run([f]));
  const first = hero(run([withTalents(f, { firstBlood: true })]));
  near(
    (first.autoDamage - plain.autoDamage) / (plain.autoDamage / plain.autos),
    crit("chefe") - 1,
    1e-6,
    "um golpe básico vira crítico, e só um",
  );
  // A skill em área, de dois golpes: o golpe básico já tocou o primeiro lacaio; em cada um dos
  // outros dois, o primeiro golpe é crítico e o segundo não.
  const sweep = skill("varrer", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "dano",
        targets: "area",
        hits: 2,
        parts: [{ element: "fisico", coef: 1 }],
      },
    ],
  });
  const area = (talents: Talents) =>
    skillDamage(
      run(
        [withTalents(fighterOf("assassino", [sweep]), talents)],
        [minion(), minion(), minion()],
        { maxSeconds: 5 },
      ),
    );
  near(
    area({ firstBlood: true }) / area({}),
    (2 + 2 * (crit("lacaio") + 1)) / 6,
    1e-6,
    "um crítico por inimigo novo",
  );
});

test("talento: Sangue Frio — a skill que gasta o recurso e sai com ele alto tem mais crítico", () => {
  const f = fighterOf("assassino");
  const cold = { spendCrit: { min: 5, value: 0.25 } };
  const want = meanHit(f, 0.25) / meanHit(f);
  const go = (s: SkillDef, n: number, talents: Talents) =>
    skillDamage(
      run(
        [withTalents(combo(fighterOf("assassino", [s]), n), talents)],
        [foe()],
        { maxSeconds: 5 },
      ),
    );
  const dump = skill("emboscada", {
    cooldownMs: ONCE,
    resourceDump: { above: 0, perPoint: 0.2 },
  });
  near(go(dump, 5, cold) / go(dump, 5, {}), want, 1e-9, "tudo, com 5");
  near(go(dump, 4, cold) / go(dump, 4, {}), 1, 1e-9, "com 4, nada");
  const spend = skill("estripar", {
    cooldownMs: ONCE,
    resourceCost: 1,
    resourceSpend: { max: 5 },
  });
  near(go(spend, 5, cold) / go(spend, 5, {}), want, 1e-9, "gasto variável");
  const plain = skill("golpe", { cooldownMs: ONCE });
  near(go(plain, 5, cold) / go(plain, 5, {}), 1, 1e-9, "a que não gasta");
});

test("talento: Pelas Costas e Sozinho no Escuro — o inimigo que não mira o herói, e o que mira", () => {
  const dmg = (
    talents: Talents,
    tank: boolean,
    more: Partial<FighterInput> = {},
  ) =>
    hero(
      run([
        withTalents(
          { ...fighterOf("assassino", [skill("golpe")]), ...more },
          talents,
        ),
        ...(tank ? [loud(fighterOf("guerreiro"))] : []),
      ]),
    ).damage;
  near(
    dmg({ vsUnaware: 0.1 }, true) / dmg({}, true),
    1.1,
    1e-9,
    "com o tanque segurando",
  );
  near(
    dmg({ vsUnaware: 0.1 }, false) / dmg({}, false),
    1,
    1e-9,
    "sozinho, o inimigo mira nele",
  );
  near(dmg({ vsAware: 0.15 }, false) / dmg({}, false), 1.15, 1e-9, "sozinho");
  near(dmg({ vsAware: 0.15 }, true) / dmg({}, true), 1, 1e-9, "com o tanque");
  // No balde dos aumentos: soma com os outros, não multiplica.
  near(
    dmg({ vsUnaware: 0.1 }, true, { damageBonus: 0.2 }) / dmg({}, true),
    1.3,
    1e-9,
    "+10% e +20% dão +30%",
  );
  // Negativo é preço.
  near(dmg({ vsUnaware: -0.05 }, true) / dmg({}, true), 0.95, 1e-9, "o preço");
});

test("talento: Oportunista — mais dano no alvo atordoado ou Vulnerável", () => {
  const opp = { vsHelpless: 0.2 };
  const open = (talents: Talents, posture: boolean) =>
    hero(
      run(
        [
          withTalents(fighterOf("assassino", [skill("golpe")]), talents),
          breakerOf(1000),
        ],
        [posture ? brittle() : foe()],
        { maxSeconds: 30 },
      ),
    ).damage;
  near(open(opp, false) / open({}, false), 1, 1e-9, "de pé, nada");
  between(
    open(opp, true) / open({}, true),
    1.1,
    1.2 + 1e-9,
    "na janela da quebra",
  );
  // O lacaio que passa a luta atordoado (o primeiro golpe básico sai antes do atordoamento).
  const daze = skill("rasteira", {
    cooldownMs: 2000,
    effects: [{ type: "atordoar", durationMs: 3000 }],
  });
  const dazed = (talents: Talents) =>
    hero(
      run([withTalents(fighterOf("assassino", [daze]), talents)], [minion()], {
        maxSeconds: 30,
      }),
    ).autoDamage;
  between(dazed(opp) / dazed({}), 1.18, 1.2 + 1e-9, "atordoado");
});

test("talento: Hora Certa — a quebra da Postura enche o recurso e devolve as skills que o gastam", () => {
  const amb = skill("emboscada", {
    cooldownMs: ONCE,
    resourceDump: { above: 0, perPoint: 0.2 },
  });
  const long = skill("longa", { cooldownMs: ONCE });
  const go = (talents: Talents) =>
    run(
      [
        withTalents(combo(fighterOf("assassino", [amb, long]), 0), talents),
        breakerOf(10000),
      ],
      [brittle()],
      { maxSeconds: 24 },
    );
  const base = go({});
  assert.equal(hero(base).casts.emboscada, 1);
  assert.equal(hero(base).resource!.gained, 0);
  const r = go({ breakFinish: true });
  assert.ok(r.breaks! >= 2);
  assert.equal(
    hero(r).casts.emboscada,
    1 + r.breaks!,
    "uma por quebra, além da primeira",
  );
  near(hero(r).resource!.gained, 5 * r.breaks!, 1e-9, "cheio a cada quebra");
  assert.equal(hero(r).casts.longa, 1, "a que não gasta o recurso, não");
});

test("talento: o nó de duração estica o dano contínuo que o herói põe", () => {
  const go = (talents: Talents) =>
    eventSum(
      run(
        [withTalents(fighterOf("assassino", [venom(10000)]), talents)],
        [foe()],
        { maxSeconds: 30 },
      ),
      "veneno",
    );
  near(go({ dotTime: 0.2 }) / go({}), 1.2, 0.015, "12 s em vez de 10");
});

test("talento: Lâminas Banhadas — o golpe básico deixa um veneno fraco que acumula até o teto", () => {
  const f = fighterOf("assassino");
  const fast = { ...f, stats: { ...f.stats, attacksPerSecond: 2 } };
  const coat = (max: number, more: Talents = {}): Talents => ({
    hitPoison: { coefPerSec: 0.08, seconds: 4, max },
    ...more,
  });
  const go = (x: FighterInput, talents: Talents) =>
    run([withTalents(x, talents)]);
  // O que o veneno soma ao dano de golpe básico (a conta exata, sem o arredondamento dos eventos).
  const flow = (r: Run, x: FighterInput = fast) =>
    hero(r).autoDamage - hero(go(x, {})).autoDamage;
  assert.equal(bySource(go(fast, {}), "laminas-banhadas", true), 0);
  const one = go(fast, coat(1));
  assert.ok(flow(one) > 0);
  near(
    bySource(one, "laminas-banhadas", true) / flow(one),
    1,
    0.02,
    "a tela mostra com a fonte dele",
  );
  assert.deepEqual(flowKinds(one, "laminas-banhadas"), ["veneno"]);
  near(skillDamage(one), 0, 1e-6, "é dano de golpe básico");
  // 2 golpes por segundo e 4 s de veneno: o teto de 5 enche em 2 s e fica.
  between(flow(go(fast, coat(5))) / flow(one), 4.8, 5, "cinco camadas");
  // O teto maior só rende até onde os golpes chegam: 8 camadas vivas de 10.
  between(
    flow(go(fast, coat(5, { hitPoisonMax: 10 }))) / flow(one),
    7.5,
    8,
    "oito camadas",
  );
  // O nó de duração e o bônus de veneno entram.
  between(
    flow(go(fast, coat(10, { dotTime: 0.25 }))) / flow(one),
    9.5,
    10,
    "5 s de veneno: dez camadas",
  );
  const more = { ...fast, poisonBonus: 0.5 };
  const none = { ...fast, poisonBonus: 0 };
  near(
    flow(go(more, coat(1)), more) / flow(go(none, coat(1)), none),
    1.5,
    1e-9,
    "+50% de veneno",
  );
});

test("talento: Dose Letal — cada veneno do herói no alvo, até o teto, faz os venenos dele causarem mais", () => {
  const go = (stacks: number, talents: Talents) =>
    run([
      withTalents(
        fighterOf("assassino", [
          bleeding(600000),
          venom(600000, { stacks }, { cooldownMs: 1000 }),
        ]),
        talents,
      ),
    ]);
  const dose = { poisonMass: { per: 0.06, max: 5 } };
  const gain = (stacks: number) =>
    eventSum(go(stacks, dose), "veneno") / eventSum(go(stacks, {}), "veneno");
  // A soma dos eventos vem arredondada por segundo: a folga é dela.
  near(gain(1), 1.06, 0.005, "um veneno: +6%");
  // O sangramento sai no 0 s e uma camada de veneno por segundo: cinco a partir do 5º.
  between(gain(5), 1.28, 1.3, "+30% com as cinco");
  between(gain(8), 1.28, 1.3, "acima do teto, o mesmo");
  near(
    eventSum(go(5, dose), "sangria") / eventSum(go(5, {}), "sangria"),
    1,
    1e-9,
    "o sangramento não é veneno",
  );
});

test("talento: Veneno no Sangue — metade dos venenos do inimigo morto pula para outro, com a duração inteira", () => {
  // Só o dano contínuo conta: quem mata é o veneno.
  const only = { noDirect: true };
  const v = (id: string): SkillDef =>
    skill(id, {
      cooldownMs: ONCE,
      effects: [
        {
          type: "dot",
          element: "fisico",
          coefPerSec: 0.3,
          durationMs: 30000,
          poison: true,
        },
      ],
    });
  const tick =
    eventSum(
      run(
        [withTalents(fighterOf("assassino", [v("veneno-a")]), only)],
        [minion()],
        { maxSeconds: 10 },
      ),
      "veneno-a",
    ) / 10;
  // Os três venenos e o sangramento saem até o 3º segundo; o lacaio morre depois disso.
  const kit = [v("veneno-a"), v("veneno-b"), v("veneno-c"), bleeding(30000)];
  const pack = [minion({ hp: tick * 12 }), minion()];
  const go = (talents: Talents) =>
    run([withTalents(fighterOf("assassino", kit), talents)], pack, {
      maxSeconds: 45,
    });
  const on = (r: Run, s: string) => eventSum(r, s, 0, FOE_BASE + 1);
  const none = go(only);
  assert.equal(none.kills.length, 1);
  for (const s of ["veneno-a", "veneno-b", "veneno-c", "sangria"])
    assert.equal(on(none, s), 0);
  const r = go({ ...only, poisonJump: 0.5 });
  near(on(r, "veneno-a") / (tick * 30), 1, 0.05, "o primeiro pula, inteiro");
  assert.equal(on(r, "veneno-b"), 0, "metade fica");
  near(on(r, "veneno-c") / (tick * 30), 1, 0.05, "de três, pulam dois");
  assert.equal(on(r, "sangria"), 0, "o sangramento não pula");
});

test("talento: Toxina Debilitante — o inimigo bate mais fraco por veneno do herói nele, até o teto", () => {
  const go = (stacks: number, talents: Talents) =>
    run(
      [
        withTalents(
          calm(
            fighterOf("assassino", [
              venom(600000, { stacks }, { cooldownMs: 1000 }),
            ]),
          ),
          talents,
        ),
      ],
      [foe({ autoRaw: 30 })],
      { maxSeconds: 30 },
    );
  const weak = { poisonWeaken: { per: 0.02, max: 3 } };
  const cut = (stacks: number) =>
    hero(go(stacks, weak)).taken / hero(go(stacks, {})).taken;
  // O primeiro golpe do chefe sai antes do veneno.
  between(cut(1), 0.98, 0.982, "um veneno: −2%");
  // As três camadas entram no 3º segundo; dali em diante, −6%, e não passa disso.
  between(cut(3), 0.94, 0.946, "três venenos: −6%");
  between(cut(6), 0.94, 0.946, "acima do teto, o mesmo");
  assert.ok(statusOn(go(3, weak), "x", 0, "toxina-debilitante") >= 28);
  assert.equal(statusOn(go(3, {}), "x", 0, "toxina-debilitante"), 0);
});

test("talento: Praga — de tempos em tempos os venenos do alvo causam de uma vez alguns segundos deles", () => {
  const stack = venom(600000, { stacks: 2 }, { cooldownMs: 1000 });
  const go = (talents: Talents) =>
    run([withTalents(fighterOf("assassino", [stack]), talents)]);
  assert.equal(eventSum(go({}), "praga"), 0);
  const r = go({ poisonBurst: { every: 8, seconds: 3 } });
  // Duas camadas do 1º segundo em diante: 119 camadas-segundo em 60 s. A Praga estoura no primeiro
  // veneno (uma camada) e a cada 8 s (duas): 3 s do que há no alvo de cada vez.
  near(
    eventSum(r, "praga") / eventSum(r, "veneno"),
    ((1 + 7 * 2) * 3) / 119,
    0.01,
    "8 estouros de 3 s",
  );
  assert.deepEqual(flowKinds(r, "praga"), ["veneno"]);
  // Sem veneno no alvo, não há o que estourar.
  assert.equal(
    eventSum(
      run([
        withTalents(fighterOf("assassino", [bleeding(600000)]), {
          poisonBurst: { every: 8, seconds: 3 },
        }),
      ]),
      "praga",
    ),
    0,
  );
});

test("talento: o preço do Mestre dos Venenos corta o dano direto e deixa o contínuo", () => {
  const price = { directCut: 0.4 };
  const go = (s: SkillDef, talents: Talents) =>
    hero(run([withTalents(fighterOf("assassino", [s]), talents)]));
  const blow = skill("lamina", { cooldownMs: 6000 });
  near(
    skillDamage_(go(blow, price)) / skillDamage_(go(blow, {})),
    0.6,
    1e-9,
    "o golpe da skill",
  );
  near(
    go(blow, price).autoDamage / go(blow, {}).autoDamage,
    0.6,
    1e-9,
    "o golpe básico",
  );
  const flow = venom(6000, {}, { cooldownMs: 6000 });
  near(
    skillDamage_(go(flow, price)) / skillDamage_(go(flow, {})),
    1,
    1e-9,
    "o veneno",
  );
});

test("talento: Sangue por Sangue — cada esquiva cura parte da vida máxima", () => {
  const f = calm(fighterOf("assassino"));
  const go = (talents: Talents) =>
    run([withTalents(f, talents)], [foe({ autoRaw: 60 })], {
      maxSeconds: 30,
      carry: [startAt(f, 0.3)],
    });
  assert.equal(healSum(go({}), "sangue-por-sangue"), 0);
  const r = go({ dodgeHeal: 0.02 });
  assert.ok(hero(r).alive);
  assert.ok(hero(r).dodges >= 5, `${hero(r).dodges} esquivas`);
  near(
    healSum(r, "sangue-por-sangue") / (hero(r).dodges * 0.02 * f.stats.hp),
    1,
    0.01,
    "2% da vida por esquiva",
  );
});

test("talento: Mil Cortes — cada esquiva adianta a recarga da skill, e só dela", () => {
  const dance = skill("danca", { cooldownMs: 30000 });
  const go = (talents: Talents) =>
    hero(
      run(
        [withTalents(calm(fighterOf("assassino", [dance])), talents)],
        [foe({ autoRaw: 30, attacksPerSecond: 2 })],
      ),
    );
  const base = go({});
  const r = go({ dodgeCooldown: { skill: "danca", seconds: 1 } });
  assert.ok(r.dodges >= 10, `${r.dodges} esquivas`);
  assert.ok(
    r.casts.danca! > base.casts.danca!,
    `${r.casts.danca} contra ${base.casts.danca}`,
  );
  const other = go({ dodgeCooldown: { skill: "outra", seconds: 1 } });
  assert.equal(other.casts.danca, base.casts.danca);
});

test("talento: Distração — quando o tanque cai, quem tem o nó segura os inimigos dele por um tempo", () => {
  const stand = { standIn: { seconds: 6, dodge: 0.3 } };
  const tank = calm(loud(fighterOf("guerreiro", [], "martelo")));
  // Sem o nó, o chefe vai em quem chama mais atenção depois do tanque.
  const next = calm(loud(fighterOf("cacador"), 1000));
  const go = (talents: Talents) =>
    run(
      [withTalents(calm(fighterOf("assassino")), talents), tank, next],
      [foe({ autoRaw: 200 })],
      {
        maxSeconds: 20,
        carry: [undefined, startAt(tank, 0.02), undefined],
      },
    );
  const base = go({});
  assert.equal(hero(base, 1).alive, false, "o tanque cai");
  assert.equal(hero(base, 0).taken, 0);
  assert.equal(statusOn(base, "h", 0, "distracao"), 0);
  const r = go(stand);
  assert.ok(hero(r, 0).taken > 0, "com o nó, o chefe vira para ele");
  between(statusOn(r, "h", 0, "distracao"), 5, 7, "6 s de esquiva a mais");
  assert.ok(hero(r, 2).taken > 0, "e depois segue quem chama mais atenção");
  // Quem cai não é tanque: nada acontece.
  const frail = calm(loud(fighterOf("cacador")));
  const other = run(
    [withTalents(calm(fighterOf("assassino")), stand), frail],
    [foe({ autoRaw: 200 })],
    { maxSeconds: 20, carry: [undefined, startAt(frail, 0.02)] },
  );
  assert.equal(hero(other, 1).alive, false);
  assert.equal(statusOn(other, "h", 0, "distracao"), 0);
});

test("IA: a skill que espera o alvo abaixo de uma fração da vida só sai ali", () => {
  const base = hero(
    run([fighterOf("assassino")], [minion()], { maxSeconds: 10 }),
  );
  const blow = base.autoDamage / base.autos;
  const finish = (pct: number) =>
    skill("executar", {
      cooldownMs: 2000,
      condition: { kind: "alvoAbaixo", pct },
      effects: [{ type: "dano", parts: [{ element: "fisico", coef: 0.01 }] }],
    });
  // O segundo em que a skill sai pela primeira vez contra um lacaio de 40 golpes básicos.
  const first = (pct: number) =>
    run([fighterOf("assassino", [finish(pct)])], [minion({ hp: blow * 40 })], {
      maxSeconds: 60,
    }).frames!.findIndex((x) =>
      x.e.some((e) => e.k === "lanca" && e.s === "executar"),
    );
  // Abaixo de 75% são 10 golpes; abaixo de 25%, 30: três vezes mais tarde.
  assert.ok(first(0.75) > 0, "a skill sai");
  between(first(0.25) / first(0.75), 2.6, 3.4, "espera a vida do alvo cair");
  // Contra o alvo de vida cheia, nunca sai.
  assert.equal(
    hero(run([fighterOf("assassino", [finish(0.25)])], [foe()])).casts.executar,
    undefined,
  );
});

// ------------------------------------------------------------------ Fase 3, peça 10: o que a ficha do Caçador pede

/** O Foco: de 0 a 100, sem ganho nenhum além do que o teste liga. */
const focusOf = (
  f: FighterInput,
  start: number,
  gain: ResourceInput["gain"] = [],
): FighterInput =>
  withRes(f, { id: "foco", max: 100, start, carryPct: 0.5, gain });
/** A skill que só põe o estado Marcado, uma vez, pela luta toda. */
const marker = (): SkillDef =>
  skill("marca", {
    cooldownMs: ONCE,
    effects: [{ type: "estado", state: "marcado", durationMs: 600000 }],
  });
/** O caçador de referência com estoque de munição: a luta conta cada tiro. */
const stocked = (family: FamilyId, skills: SkillDef[] = []): FighterInput => {
  const ref = R.referenceHero("cacador", L);
  const f = heroFighter(
    heroOf("cacador", family),
    referenceSkills("cacador", ref.tier, ref.job, false),
    { ammo: { stock: { comum: 100000 } } },
  );
  return { ...f, skills };
};

test("estado: Marcado é só o nome, e o bônus de estado vale também pelo DoT do tipo pedido", () => {
  const shot = (dots: boolean) =>
    skill("tiro", {
      hooks: [
        {
          on: "bonus",
          when: "estado",
          state: "marcado",
          ...(dots ? { dots: ["sangramento" as const] } : {}),
          value: 0.4,
        },
      ],
    });
  const dot = (kind: "sangramento" | "queimadura") =>
    skill("corte", {
      cooldownMs: ONCE,
      effects: [
        {
          type: "dot",
          element: "fisico",
          coefPerSec: 0.01,
          durationMs: 600000,
          kind,
        },
      ],
    });
  // Quem marca ou fere é outro herói (o primeiro da lista: age antes do tiro do caçador).
  const go = (first: SkillDef[], dots = true) =>
    run([
      fighterOf("guerreiro", first, "martelo"),
      fighterOf("cacador", [shot(dots)]),
    ]);
  // Os eventos gravados saem arredondados: a razão confere até a terceira casa.
  const tiro = (r: Run) => eventSum(r, "tiro", 1);
  const base = tiro(go([]));
  const marked = go([marker()]);
  near(tiro(marked) / base, 1.4, 0.002, "alvo Marcado");
  assert.ok(statusOn(marked, "x", 0, "marcado") >= 59, "o estado aparece");
  assert.equal(healSum(marked, "julgado"), 0, "Marcado não cura quem bate");
  near(tiro(go([dot("sangramento")])) / base, 1.4, 0.002, "alvo Sangrando");
  near(tiro(go([dot("queimadura")])) / base, 1, 0.002, "outro tipo de DoT");
  near(tiro(go([dot("sangramento")], false)) / base, 1, 0.002, "sem o campo");
  // Marcado e Sangrando: o bônus entra uma vez.
  near(
    tiro(go([marker(), dot("sangramento")])) / base,
    1.4,
    0.002,
    "as duas condições",
  );
});

test("debuff: Ponto Fraco — o alvo sofre mais chance de crítico de todo herói, no golpe básico e na skill", () => {
  const weak = skill("ponto-fraco", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "debuff",
        stat: "criticoRecebido",
        value: 0.2,
        durationMs: 600000,
      },
    ],
  });
  const sharp = skill("ponto-fraco", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "buff",
        target: "grupo",
        stat: "critico",
        value: 0.2,
        durationMs: 600000,
      },
    ],
  });
  // De martelo: a espada revida a cada bloqueio, e o revide não é golpe básico nem skill.
  const go = (first: SkillDef) =>
    run([
      fighterOf("cacador", [first]),
      fighterOf("guerreiro", [skill("golpe")], "martelo"),
    ]);
  const plain = go(idle("ponto-fraco", { cooldownMs: ONCE }));
  const a = go(weak);
  const b = go(sharp);
  // É o mesmo que +20% de chance de crítico em cada herói do grupo.
  for (const i of [0, 1]) {
    near(
      hero(a, i).autoDamage / hero(b, i).autoDamage,
      1,
      1e-9,
      `golpe básico do herói ${i}`,
    );
    assert.ok(hero(a, i).autoDamage > hero(plain, i).autoDamage * 1.05);
  }
  near(skillDamage(a, 1) / skillDamage(b, 1), 1, 1e-9, "a skill do aliado");
  assert.ok(skillDamage(a, 1) > skillDamage(plain, 1) * 1.05);
  assert.ok(statusOn(a, "x", 0, "ponto-fraco") >= 59, "o debuff aparece");
});

test("buff: Olho do Predador — o buff com `vsState` só conta contra o alvo com o estado", () => {
  const eye = (vs: boolean) =>
    skill("foco-mortal", {
      cooldownMs: ONCE,
      effects: [
        {
          type: "buff",
          target: "proprio",
          stat: "critico",
          value: 0.2,
          durationMs: 600000,
          ...(vs ? { vsState: "marcado" as const } : {}),
        },
        {
          type: "buff",
          target: "proprio",
          stat: "multCritico",
          value: 0.5,
          durationMs: 600000,
          ...(vs ? { vsState: "marcado" as const } : {}),
        },
      ],
    });
  const nothing = (id: string) => idle(id, { cooldownMs: ONCE });
  const go = (first: SkillDef, second: SkillDef) =>
    run([fighterOf("cacador", [first, second, skill("tiro")])]);
  const plain = go(nothing("marca"), nothing("foco-mortal"));
  const unmarked = go(nothing("marca"), eye(true));
  const marked = go(marker(), eye(true));
  const always = go(marker(), eye(false));
  // Sem o estado no alvo, o buff não vale nada.
  assert.equal(hero(unmarked).autoDamage, hero(plain).autoDamage);
  assert.equal(skillDamage(unmarked), skillDamage(plain));
  // Com o estado, vale o mesmo que o buff comum, no golpe básico e na skill.
  near(hero(marked).autoDamage / hero(always).autoDamage, 1, 1e-9, "básico");
  near(skillDamage(marked) / skillDamage(always), 1, 1e-9, "skill");
  assert.ok(hero(marked).autoDamage > hero(plain).autoDamage * 1.1);
  assert.ok(skillDamage(marked) > skillDamage(plain) * 1.1);
});

test("skill: `opener` — a que nasce armada sai sozinha no começo da sala; os efeitos e o impacto a mais, só na primeira", () => {
  const trap = (extra: Partial<SkillDef> = {}) =>
    skill("armadilha", { cooldownMs: 20000, manaPct: 0.2, ...extra });
  const out = (
    s: SkillDef,
    seconds: number,
    carry: Partial<HeroCarry> = {},
  ) => {
    const f = fighterOf("cacador", [s, skill("tiro")]);
    return hero(
      run([f], [foe()], {
        maxSeconds: seconds,
        carry: [{ ...startAt(f, 1), ...carry }],
      }),
    );
  };
  const auto = { opener: { auto: true } };
  // A recarga (e as cargas) que vinha da sala anterior não conta: a armada sai, e a recarga dela
  // começa dali.
  const late = { cooldowns: { armadilha: 15 } };
  assert.equal(out(trap(), 10, late).casts.armadilha, undefined);
  assert.equal(out(trap(auto), 10, late).casts.armadilha, 1);
  const spent = { ...late, charges: { armadilha: [15, 15] } };
  assert.equal(out(trap({ charges: 2 }), 10, spent).casts.armadilha, undefined);
  assert.equal(
    out(trap({ charges: 2, ...auto }), 10, spent).casts.armadilha,
    2,
  );
  // Sem custo de mana e fora da vez: a outra skill sai no mesmo instante.
  const plain = out(trap(), 0.5);
  const armed = out(trap(auto), 0.5);
  assert.deepEqual(plain.casts, { armadilha: 1 });
  assert.deepEqual(armed.casts, { armadilha: 1, tiro: 1 });
  assert.ok(plain.carry.mp < armed.carry.mp, "a armada não gasta mana");
  // Uma vez por sala: depois da primeira, a skill segue a recarga dela.
  assert.equal(
    out(trap(auto), 45).casts.armadilha,
    out(trap(), 45).casts.armadilha,
  );

  // Os efeitos e o impacto a mais entram só na primeira. A recarga é longa de propósito: a janela
  // de Vulnerável da quebra fecha antes do segundo uso.
  const go = (opener?: SkillDef["opener"]) =>
    run(
      [
        fighterOf("cacador", [
          skill("armadilha", {
            cooldownMs: 10000,
            ...(opener ? { opener } : {}),
          }),
        ]),
      ],
      [foe({ posture: { max: 100, growth: 0 } })],
      { maxSeconds: 25 },
    );
  const base = go();
  const first = go({
    effects: [{ type: "dano", parts: [{ element: "fisico", coef: 1 }] }],
    impact: 100,
  });
  const n = hero(base).casts.armadilha!;
  assert.ok(n >= 3, `${n} usos`);
  assert.equal(hero(first).casts.armadilha, n);
  near(
    eventSum(first, "armadilha") / eventSum(base, "armadilha"),
    (n + 1) / n,
    0.002,
    "um golpe a mais, só no primeiro uso",
  );
  assert.equal(base.breaks, 0);
  assert.equal(first.breaks, 1);
});

test("talento: o nó do golpe básico multiplica o golpe básico e mais nada", () => {
  const f = focusOf(fighterOf("cacador", [skill("tiro")]), 0, [
    { on: "golpe", value: 1 },
  ]);
  const base = run([f]);
  const more = run([withTalents(f, { basic: 0.4 })]);
  const less = run([withTalents(f, { basic: -0.5 })]);
  near(hero(more).autoDamage / hero(base).autoDamage, 1.4, 1e-9, "+40%");
  near(hero(less).autoDamage / hero(base).autoDamage, 0.5, 1e-9, "o preço");
  near(skillDamage(more) / skillDamage(base), 1, 1e-9, "a skill não muda");
  near(skillDamage(less) / skillDamage(base), 1, 1e-9, "a skill não muda");
  assert.equal(hero(less).resource!.gained, hero(base).resource!.gained);
  // O segundo alvo do Alcance também.
  const wide = { ...f, weapon: { ...f.weapon, reach: 0.5 } };
  const two = [foe(), foe()];
  near(
    hero(run([withTalents(wide, { basic: 0.4 })], two)).autoDamage /
      hero(run([wide], two)).autoDamage,
    1.4,
    1e-9,
    "com o segundo alvo",
  );
});

test("talento: Flecha na Corda — a chance de o golpe básico sair em dobro soma com a Cadência do arco", () => {
  const shots = (f: FighterInput, talents: Talents = {}) =>
    hero(run([withTalents(f, talents)]));
  // A besta não tem Cadência: só o nó.
  const xbow = stocked("besta");
  const one = shots(xbow);
  const twice = shots(xbow, { doubleShot: 0.2 });
  near(twice.autos / one.autos, 1.2, 0.02, "besta: +20% de tiros");
  // O segundo é um tiro inteiro: gasta a sua munição.
  assert.deepEqual(twice.ammoUsed, { comum: twice.autos });
  // O arco já sai em dobro 10% das vezes: os dois somam.
  const bow = stocked("arco");
  near(
    shots(bow, { doubleShot: 0.2 }).autos / shots(bow).autos,
    1.3 / 1.1,
    0.02,
    "arco: 10% + 20%",
  );
});

test("talento: Calibre — as skills listadas ganham com a penetração do herói", () => {
  const f = fighterOf(
    "cacador",
    [skill("tiro-carregado"), skill("outro", { cooldownMs: 3000 })],
    "besta",
  );
  const pen = f.stats.penetration;
  assert.ok(pen > 0.1, "a besta traz penetração");
  const base = run([f]);
  const r = run([
    withTalents(f, { penScale: { skills: ["tiro-carregado"], per: 0.01 } }),
  ]);
  near(
    eventSum(r, "tiro-carregado") / eventSum(base, "tiro-carregado"),
    1 + pen,
    1e-3,
    "+1% por 1% de penetração",
  );
  assert.equal(eventSum(r, "outro"), eventSum(base, "outro"));
});

test("talento: Sangue na Trilha — o golpe básico deixa o alvo com o estado Sangrando, até o teto de camadas", () => {
  const bleed = (max: number, state = true): Talents => ({
    hitBleed: {
      src: "sangue-na-trilha",
      ...(state ? { state: "marcado" as const } : {}),
      coefPerSec: 0.1,
      seconds: 4,
      max,
    },
  });
  const total = (r: Run) => eventSum(r, "sangue-na-trilha");
  // Sem o estado no alvo, nada; sem pedir estado, em qualquer alvo.
  const bare = fighterOf("cacador");
  assert.equal(total(run([withTalents(bare, bleed(3))])), 0);
  assert.ok(total(run([withTalents(bare, bleed(3, false))])) > 0);
  const f = fighterOf("cacador", [marker()]);
  const none = run([f]);
  const one = run([withTalents(f, bleed(1))]);
  const three = run([withTalents(f, bleed(3))]);
  assert.ok(total(one) > 0, "o alvo Marcado sangra");
  // Três camadas valem três vezes uma (menos o começo, em que elas ainda estão subindo).
  between(total(three) / total(one), 2.8, 3, "três camadas");
  // É dano de golpe básico, com o tique na cor do sangramento.
  near(
    (hero(three).autoDamage - hero(none).autoDamage) / total(three),
    1,
    0.01,
    "entra na conta do golpe básico",
  );
  assert.ok(
    three
      .frames!.flatMap((x) => x.e)
      .some(
        (e) =>
          e.k === "magia" &&
          e.s === "sangue-na-trilha" &&
          e.dt === "sangramento",
      ),
  );
});

test("talento: Passo de Caça — depois de uma skill, o próximo golpe básico sai mais cedo", () => {
  // De besta: sem a Cadência do arco, cada tiro é um golpe do relógio.
  const f = fighterOf(
    "cacador",
    [idle("passo", { cooldownMs: 3000 })],
    "besta",
  );
  const base = hero(run([f]));
  // Com 1, o golpe sai na hora.
  const quick = hero(run([withTalents(f, { swingReset: 1 })]));
  assert.equal(quick.casts.passo, base.casts.passo);
  assert.ok(quick.autos > base.autos, `${quick.autos} contra ${base.autos}`);
  // No máximo um golpe a mais por skill lançada.
  assert.ok(quick.autos <= base.autos + quick.casts.passo!);
  // Com uma fração, corta só essa parte da espera: fica entre os dois.
  const part = hero(run([withTalents(f, { swingReset: 0.5 })]));
  assert.ok(
    part.autos > base.autos && part.autos < quick.autos,
    `${base.autos} < ${part.autos} < ${quick.autos}`,
  );
});

test("talento: Tempestade de Flechas — com o recurso cheio, os golpes básicos saem em dobro e gastam o recurso", () => {
  const storm: Talents = { volley: { shots: 5 } };
  // Cheio no começo e sem ganho: uma rajada de 5 golpes em dobro, e acabou.
  const full = focusOf(stocked("besta"), 100);
  const base = hero(run([full]));
  const once = hero(run([withTalents(full, storm)]));
  assert.equal(once.autos, base.autos + 5);
  near(once.resource!.spent, 100, 1e-6, "a rajada gasta o recurso todo");
  near(once.resource!.end, 0, 1e-6, "e acaba vazia");
  // O segundo golpe de cada um não gasta munição.
  assert.deepEqual(once.ammoUsed, { comum: base.autos });
  near(
    once.autoDamage / base.autoDamage,
    once.autos / base.autos,
    1e-6,
    "dano",
  );

  // Com `pct`, o segundo golpe de cada um causa só essa parte do dano de um golpe.
  const weak = hero(
    run([withTalents(full, { volley: { shots: 5, pct: 0.4 } })]),
  );
  assert.equal(weak.autos, once.autos);
  near(
    (weak.autoDamage - base.autoDamage) / (once.autoDamage - base.autoDamage),
    0.4,
    1e-6,
    "o segundo golpe mais fraco",
  );

  // Com o ganho por golpe, ela volta: enche, gasta em dobro, enche de novo. O golpe da rajada não
  // enche o recurso (com o ganho de 25 por golpe, encheria no meio dela e nunca acabaria).
  const filling = focusOf(stocked("besta"), 0, [{ on: "golpe", value: 25 }]);
  const cycle = hero(run([withTalents(filling, storm)]));
  assert.ok(cycle.autos > base.autos + 10, "mais de duas rajadas");
  assert.ok(cycle.autos < base.autos * 1.8, "fora da rajada o golpe é um só");
  near(
    cycle.resource!.spent / 20,
    cycle.autos - base.autos,
    1e-6,
    "cada golpe em dobro gasta 1/5 do teto",
  );

  // Com o recurso preso, a rajada não gasta: dura enquanto ele estiver preso.
  const hold = skill("folego", {
    cooldownMs: ONCE,
    effects: [{ type: "recurso", value: 0, durationMs: 600000 }],
  });
  const held = hero(
    run([withTalents(focusOf(stocked("besta", [hold]), 100), storm)]),
  );
  assert.equal(held.autos, base.autos * 2);
  near(held.resource!.spent, 20, 1e-6, "só o golpe de antes de prender");
});

test("talento: Tempestade de Flechas — na rajada a Cadência do arco continua valendo, e o tiro dela não enche o recurso", () => {
  const storm: Talents = { volley: { shots: 5 } };
  // Com o recurso preso a rajada dura a luta toda: todo golpe do relógio leva a flecha a mais.
  const hold = skill("folego", {
    cooldownMs: ONCE,
    effects: [{ type: "recurso", value: 0, durationMs: 600000 }],
  });
  const bow = focusOf(stocked("arco", [hold]), 100, [
    { on: "golpe", value: 1 },
  ]);
  const base = hero(run([bow]));
  const held = hero(run([withTalents(bow, storm)]));
  // Fora da rajada o arco dá 1,1 tiro por golpe (a Cadência); nela, 2,1: a flecha a mais e,
  // uma vez em dez, o tiro em dobro por cima.
  near(
    held.autos / base.autos,
    2.1 / 1.1,
    0.02,
    "a flecha a mais e a Cadência",
  );
  // A flecha da rajada não gasta munição; o tiro da Cadência gasta a dele, como fora da rajada.
  assert.deepEqual(held.ammoUsed, { comum: base.autos });
  // Na rajada nenhum tiro enche o recurso, nem o da Cadência (o primeiro golpe gastou 20 antes
  // de o recurso prender: havia espaço para encher).
  near(held.resource!.spent, 20, 1e-6, "o golpe de antes de prender");
  assert.equal(held.resource!.gained, 0);
  // Sem a rajada, o mesmo arco enche a cada tiro.
  const half = focusOf(stocked("arco", [hold]), 50, [
    { on: "golpe", value: 1 },
  ]);
  assert.ok(hero(run([half])).resource!.gained > 0);
});

test("talento: Rede — mais dano no alvo atordoado ou lento", () => {
  const net: Talents = { vsSlowed: 0.15 };
  const slow = skill("gelo", {
    cooldownMs: ONCE,
    effects: [
      { type: "debuff", stat: "velocidade", value: 0.2, durationMs: 600000 },
    ],
  });
  const freeze = skill("gelo", {
    cooldownMs: ONCE,
    effects: [{ type: "atordoar", durationMs: 600000 }],
  });
  const dmg = (s: SkillDef, talents: Talents, enemy: EnemyInput) =>
    hero(run([withTalents(fighterOf("cacador", [s]), talents)], [enemy]))
      .damage;
  // O primeiro golpe sai antes da skill: a razão fica um fio abaixo.
  between(dmg(slow, net, foe()) / dmg(slow, {}, foe()), 1.14, 1.15, "lento");
  between(
    dmg(freeze, net, minion()) / dmg(freeze, {}, minion()),
    1.14,
    1.15,
    "atordoado",
  );
  // Sem lentidão nem atordoamento (o chefe não é atordoado), nada.
  assert.equal(dmg(freeze, net, foe()), dmg(freeze, {}, foe()));
});

// ------------------------------------------------------------------ Fase 3, peça 10: o que o Caçador divide com o Assassino (na integração vale o motor dele)

test("herói: o crítico plano dos nós (`critBonus`) vale como o buff de crítico, no golpe básico e na skill", () => {
  const aim = skill("mira", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "buff",
        target: "grupo",
        stat: "critico",
        value: 0.1,
        durationMs: 600000,
      },
    ],
  });
  // O buff vem de outro herói, que age antes: o caçador luta os 60 s inteiros com ele.
  const go = (first: SkillDef, critBonus?: number) =>
    run([
      fighterOf("guerreiro", [first], "martelo"),
      {
        ...fighterOf("cacador", [skill("tiro")]),
        ...(critBonus ? { critBonus } : {}),
      },
    ]);
  const nothing = idle("mira", { cooldownMs: ONCE });
  const plain = go(nothing);
  const flat = go(nothing, 0.1);
  const buffed = go(aim);
  near(
    hero(flat, 1).autoDamage / hero(buffed, 1).autoDamage,
    1,
    1e-9,
    "básico",
  );
  near(skillDamage(flat, 1) / skillDamage(buffed, 1), 1, 1e-9, "skill");
  assert.ok(hero(flat, 1).autoDamage > hero(plain, 1).autoDamage * 1.02);
  assert.ok(skillDamage(flat, 1) > skillDamage(plain, 1) * 1.02);
  // É só de quem tem: o aliado segue igual.
  assert.equal(hero(flat).damage, hero(plain).damage);
});

test("gancho: `abate` — a skill que mata o alvo dela volta pronta", () => {
  const shot = (reset: boolean) =>
    skill("tiro", {
      cooldownMs: 30000,
      effects: [{ type: "dano", parts: [{ element: "fisico", coef: 200 }] }],
      ...(reset ? { hooks: [{ on: "abate" as const, reset: true }] } : {}),
    });
  const one = (s: SkillDef) => fighterOf("cacador", [s]);
  // Quanto um tiro causa: os lacaios têm metade disso de vida (o golpe básico não chega perto).
  const solo = run([one(shot(false))], [foe()], { maxSeconds: 5 });
  const dmg = skillDamage(solo);
  assert.equal(hero(solo).casts["tiro"], 1);
  assert.ok(hero(solo).autoDamage * 20 < dmg, "o básico é pouco perto do tiro");
  const pack = () => [1, 2, 3, 4].map(() => minion({ hp: dmg / 2 }));
  const go = (s: SkillDef, enemies: EnemyInput[]) =>
    run([one(s)], enemies, { maxSeconds: 20 });
  // Sem o gancho: um tiro, um lacaio, e a recarga de 30 s segura o resto.
  assert.equal(hero(go(shot(false), pack())).casts["tiro"], 1);
  // Com ele: cada morte devolve a skill, e os quatro caem um por recarga global.
  const chain = go(shot(true), pack());
  assert.equal(hero(chain).casts["tiro"], 4);
  assert.ok(chain.win, "os quatro caem");
  assert.equal(chain.kills.length, 4);
  // Sem matar, não volta.
  assert.equal(hero(go(shot(true), [foe()])).casts["tiro"], 1);
});

// ------------------------------------------------------------------ Fase 3, peça 9: o que a ficha do Mago pede

type Sch = NonNullable<SkillDef["school"]>;
type Streak = NonNullable<ResourceInput["streak"]>;
/** Uma magia: dano mágico de alvo único, com escola (ou sem). */
const spell = (
  id: string,
  school?: Sch,
  extra: Partial<SkillDef> = {},
): SkillDef =>
  skill(id, {
    ...(school ? { school } : {}),
    effects: [{ type: "dano", parts: [{ element: "magico", coef: 1 }] }],
    ...extra,
  });
/** O mago com a sequência do recurso ligada (a Sintonia): a terceira seguida sai com +40%. */
const tuned = (f: FighterInput, streak: Partial<Streak> = {}): FighterInput =>
  withRes(f, {
    id: "sintonia",
    max: 3,
    carryPct: 0,
    streak: { at: 3, bonus: 0.4, ...streak },
  });
/** O mago de referência no cajado, sem poções. */
const mage = (skills: SkillDef[] = []): FighterInput =>
  calm(fighterOf("mago", skills));
/** A luta começa com esta fração da mana (sem poções), para a regeneração não bater no teto. */
const manaAt = (f: FighterInput, pct: number): HeroCarry => ({
  ...startAt(f, 1),
  mp: f.stats.mp * pct,
});
const endMp = (r: Run, i = 0) => hero(r, i).carry.mp;
const burn = (ms: number, extra: Partial<Extract<Fx, { type: "dot" }>> = {}) =>
  ({
    type: "dot",
    element: "magico",
    coefPerSec: 0.2,
    durationMs: ms,
    kind: "queimadura",
    ...extra,
  }) satisfies Fx;
const frozen = (
  ms: number,
  extra: Partial<Extract<Fx, { type: "estado" }>> = {},
): Fx => ({ type: "estado", state: "gelado", durationMs: ms, ...extra });

test("sequência: a terceira skill seguida da mesma escola sai mais forte; outra escola recomeça e a skill sem escola não mexe", () => {
  const bolt = spell("seta", "arcano");
  const plain = run([mage([bolt])]);
  const r = run([tuned(mage([bolt]))]);
  const n = hero(r).casts.seta!;
  assert.ok(n >= 9, "a magia sai muitas vezes");
  near(
    skillDamage(r) / skillDamage(plain),
    (n + 0.4 * Math.floor(n / 3)) / n,
    1e-9,
    "uma em cada três com +40%",
  );
  // A conta aparece no recurso: 1, 2 e volta a zero na Sobrecarregada.
  const seen = new Set(r.frames!.map((x) => x.r![0]!));
  assert.deepEqual([...seen].sort(), [0, 1, 2]);
  // Duas escolas alternadas nunca completam três.
  const mixed = [spell("seta", "arcano"), spell("brasa", "fogo")];
  assert.equal(
    hero(run([tuned(mage(mixed))])).damage,
    hero(run([mage(mixed)])).damage,
  );
  // A skill sem escola no meio não quebra a sequência.
  const paused = [spell("seta", "arcano"), idle("pausa")];
  const p = run([tuned(mage(paused))]);
  const k = hero(p).casts.seta!;
  assert.ok(hero(p).casts.pausa! >= 9);
  near(
    skillDamage(p) / skillDamage(run([mage(paused)])),
    (k + 0.4 * Math.floor(k / 3)) / k,
    1e-9,
    "a pausa não zera a conta",
  );
});

test("sequência: o bônus vale no dano contínuo da skill Sobrecarregada", () => {
  // Três aplicações de 5 s, uma depois da outra: a terceira queima com +40%.
  const fire = skill("brasa", {
    school: "fogo",
    cooldownMs: 5000,
    baseCooldownMs: 2500,
    effects: [burn(5000)],
  });
  const go = (f: FighterInput) =>
    eventSum(run([f], [foe()], { maxSeconds: 15 }), "brasa");
  const flat = (f: FighterInput): FighterInput => ({
    ...f,
    stats: { ...f.stats, cooldownCut: 0 },
  });
  near(
    go(tuned(flat(mage([fire])))) / go(flat(mage([fire]))),
    (5 + 5 + 5 * 1.4) / 15,
    0.01,
    "a terceira queimadura com +40%",
  );
});

test("sequência: o extra de cada escola (mana de volta, lacaio atordoado, impacto, o DoT que se espalha)", () => {
  // Arcano: devolve mana.
  const bolt = spell("seta", "arcano");
  const a = mage([bolt]);
  const mp = (f: FighterInput) =>
    endMp(run([f], [foe()], { maxSeconds: 20, carry: [manaAt(f, 0.5)] }));
  const back = run(
    [tuned(a, { extras: { arcano: { manaPct: 0.05 } } })],
    [foe()],
    {
      maxSeconds: 20,
      carry: [manaAt(a, 0.5)],
    },
  );
  near(
    endMp(back) - mp(tuned(a)),
    Math.floor(hero(back).casts.seta! / 3) * 0.05 * a.stats.mp,
    1e-6,
    "5% da mana por Sobrecarregada",
  );
  // Gelo: atordoa o lacaio atingido e bate na Postura do alvo.
  const lance = spell("lanca", "gelo");
  const ice = (extras: Streak["extras"]) =>
    tuned(mage([lance]), extras ? { extras } : {});
  const cold = run([ice({ gelo: { stunMs: 1000 } })], [minion()]);
  assert.ok(statusOn(cold, "x", 0, "atordoado") >= 5, "o lacaio congela");
  assert.equal(
    statusOn(run([ice(undefined)], [minion()]), "x", 0, "atordoado"),
    0,
  );
  const boss = [foe({ posture: { max: 30 } })];
  assert.ok(run([ice({ gelo: { impact: 10 } })], boss).breaks! >= 2);
  assert.equal(run([ice(undefined)], boss).breaks, 0);
  // Fogo: a queimadura do alvo passa para os outros inimigos.
  const ball = skill("bola", {
    school: "fogo",
    effects: [
      { type: "dano", parts: [{ element: "magico", coef: 1 }] },
      burn(4000),
    ],
  });
  const two = [minion(), minion()];
  const fire = (extras: Streak["extras"]) =>
    run([tuned(mage([ball]), extras ? { extras } : {})], two);
  assert.equal(eventSum(fire(undefined), "bola", 0, FOE_BASE + 1), 0);
  assert.ok(
    eventSum(
      fire({ fogo: { spread: "queimadura" } }),
      "bola",
      0,
      FOE_BASE + 1,
    ) > 0,
    "o segundo lacaio queima",
  );
});

test("sequência: com `free`, a skill Sobrecarregada não gasta mana", () => {
  const bolt = spell("seta", "arcano", { manaPct: 0.05 });
  const f = mage([bolt]);
  const rest = mage();
  const go = (x: FighterInput) =>
    run([x], [foe()], { maxSeconds: 20, carry: [manaAt(x, 0.5)] });
  // O que a mana andou sem lançar nada (só a regeneração) é a base das duas contas.
  const base = endMp(go(rest));
  const paid = go(tuned(f));
  const free = go(tuned(f, { free: true }));
  const n = hero(paid).casts.seta!;
  assert.equal(hero(free).casts.seta, n);
  near(
    (base - endMp(free)) / (base - endMp(paid)),
    (n - Math.floor(n / 3)) / n,
    1e-9,
    "uma em cada três sai de graça",
  );
});

test("buff: `escolaLivre` — enquanto vale, toda skill com escola continua a sequência", () => {
  const open = idle("ressonancia", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "buff",
        target: "proprio",
        stat: "escolaLivre",
        value: 1,
        durationMs: 600000,
      },
    ],
  });
  const mixed = [spell("seta", "arcano"), spell("brasa", "fogo")];
  const plain = run([
    mage([idle("ressonancia", { cooldownMs: ONCE }), ...mixed]),
  ]);
  const r = run([tuned(mage([open, ...mixed]))]);
  const n = hero(r).casts.seta! + hero(r).casts.brasa!;
  near(
    skillDamage(r) / skillDamage(plain),
    (n + 0.4 * Math.floor(n / 3)) / n,
    1e-9,
    "as duas escolas contam juntas",
  );
});

test("buff: `custoMana` — as skills de quem tem o buff custam menos mana", () => {
  const clear = (value: number) =>
    idle("convergencia", {
      cooldownMs: ONCE,
      effects: [
        {
          type: "buff",
          target: "grupo",
          stat: "custoMana",
          value,
          durationMs: 600000,
        },
      ],
    });
  const b = mage([spell("seta", "arcano", { manaPct: 0.05 })]);
  const go = (value: number, second: FighterInput) => {
    const a = mage([clear(value)]);
    return run([a, second], [foe()], {
      maxSeconds: 20,
      carry: [manaAt(a, 0.5), manaAt(second, 0.5)],
    });
  };
  const base = endMp(go(0, mage()), 1);
  near(
    (base - endMp(go(0.4, b), 1)) / (base - endMp(go(0, b), 1)),
    0.6,
    1e-9,
    "40% a menos",
  );
});

test("efeito: `estado.max` e `debuff.max` — o estado Gelado e a lentidão pegam até N inimigos, o alvo primeiro", () => {
  const lance = skill("lanca", {
    school: "gelo",
    effects: [
      { type: "dano", parts: [{ element: "magico", coef: 1 }], jumps: 2 },
      frozen(5000, { targets: "area", max: 3 }),
      {
        type: "debuff",
        stat: "velocidade",
        value: 0.2,
        durationMs: 5000,
        targets: "area",
        max: 3,
        group: "gelado",
      },
    ],
  });
  const r = run([mage([lance])], [minion(), minion(), minion(), minion()], {
    maxSeconds: 10,
  });
  for (const i of [0, 1, 2]) {
    assert.ok(statusOn(r, "x", i, "gelado") >= 9, `o ${i} fica Gelado`);
    assert.ok(statusOn(r, "x", i, "lanca") >= 9, `o ${i} fica lento`);
  }
  assert.equal(statusOn(r, "x", 3, "gelado"), 0);
  assert.equal(statusOn(r, "x", 3, "lanca"), 0);
  // O gancho que cobra o estado lê o Gelado como lê o Julgado.
  const shatter = (hooks: SkillDef["hooks"]) =>
    skillDamage(
      run([
        mage([
          skill("lanca", {
            effects: [
              { type: "dano", parts: [{ element: "magico", coef: 1 }] },
              frozen(5000),
            ],
            ...(hooks ? { hooks } : {}),
          }),
        ]),
      ]),
    );
  const hooked = shatter([
    { on: "bonus", when: "estado", state: "gelado", value: 0.6 },
  ]);
  between(
    hooked / shatter(undefined),
    1.5,
    1.6,
    "+60% do segundo golpe em diante",
  );
});

test("efeito: `dot.upfront` — ao pôr o DoT, o alvo sofre na hora a fração do total dele", () => {
  const fire = (upfront?: number) =>
    skill("brasa", {
      cooldownMs: ONCE,
      effects: [burn(4000, upfront ? { upfront } : {})],
    });
  const go = (s: SkillDef) =>
    eventSum(run([mage([s])], [foe()], { maxSeconds: 10 }), "brasa");
  near(
    go(fire(1)) / go(fire()),
    2,
    0.03,
    "a queimadura inteira, de novo, na hora",
  );
  near(go(fire(0.5)) / go(fire()), 1.5, 0.03, "metade dela na hora");
});

test("efeito: `dot.end` — o DoT que acaba num inimigo vivo causa o golpe do fim; com estado, só em quem o tem", () => {
  const storm = (end?: { coef: number; state?: "gelado" }, cooldownMs = ONCE) =>
    skill("nevasca", {
      cooldownMs,
      effects: [burn(3000, { kind: undefined, ...(end ? { end } : {}) })],
    });
  const go = (skills: SkillDef[], seconds = 10) =>
    eventSum(run([mage(skills)], [foe()], { maxSeconds: seconds }), "nevasca");
  const blast = skillDamage(
    run(
      [
        mage([
          spell("golpe", undefined, {
            cooldownMs: ONCE,
            effects: [
              { type: "dano", parts: [{ element: "magico", coef: 0.8 }] },
            ],
          }),
        ]),
      ],
      [foe()],
      { maxSeconds: 10 },
    ),
  );
  // A soma por skill vem dos eventos, arredondados por golpe.
  near(go([storm({ coef: 0.8 })]) - go([storm()]), blast, 1, "um golpe de 80%");
  // Com estado: sem ele no alvo, nada; com ele, o golpe.
  const frost = idle("geada", { cooldownMs: ONCE, effects: [frozen(600000)] });
  near(
    go([storm({ coef: 0.8, state: "gelado" })]),
    go([storm()]),
    1e-6,
    "sem Gelado, o fim não estilhaça",
  );
  near(
    go([frost, storm({ coef: 0.8, state: "gelado" })]) - go([frost, storm()]),
    blast,
    1,
    "com Gelado, estilhaça",
  );
  // O DoT renovado antes do fim não dispara o fim do que foi substituído.
  near(
    go([storm({ coef: 0.8 }, 2000)], 9),
    go([storm(undefined, 2000)], 9),
    1e-6,
    "renovado, não dispara",
  );
});

test("efeito: `escudoDeMana.ally` — parte do golpe no aliado com menos vida sai da mana de quem conjurou", () => {
  const ward = (ally?: number) =>
    idle("escudo-de-mana", {
      cooldownMs: ONCE,
      effects: [
        {
          type: "escudoDeMana",
          pct: 0.2,
          durationMs: 600000,
          ...(ally ? { ally } : {}),
        },
      ],
    });
  const friend = calm(fighterOf("cacador"));
  // A mana começa na metade: no teto, a regeneração esconderia o gasto.
  const go = (s: SkillDef) => {
    const m = mage([s]);
    return run(
      [m, friend],
      [foe({ pulse: { everySeconds: 3, raw: 300, magic: false } })],
      { maxSeconds: 20, carry: [manaAt(m, 0.5)] },
    );
  };
  const plain = go(ward());
  const prism = go(ward(0.2));
  near(
    hero(prism, 1).taken / hero(plain, 1).taken,
    0.8,
    1e-6,
    "20% do golpe do aliado",
  );
  near(
    endMp(plain) - endMp(prism),
    hero(plain, 1).taken - hero(prism, 1).taken,
    1e-6,
    "o que o aliado deixou de sofrer saiu da mana do mago",
  );
  assert.equal(hero(prism).taken, hero(plain).taken);
});

test("efeito: `escudoDeMana.burst` — ao acabar, a mana que o escudo gastou vira dano em todos os inimigos", () => {
  const ward = (burst?: number) =>
    idle("escudo-de-mana", {
      cooldownMs: ONCE,
      effects: [
        {
          type: "escudoDeMana",
          pct: 0.5,
          durationMs: 5000,
          ...(burst ? { burst } : {}),
        },
      ],
    });
  // Sem o Véu e com a mana na metade: a mana que falta no fim é a que o escudo gastou.
  const go = (s: SkillDef) => {
    const m = withTalents(mage([s]), { veil: -1 });
    return run([m], [foe({ autoRaw: 60 }), minion()], {
      maxSeconds: 8,
      carry: [manaAt(m, 0.5)],
    });
  };
  const none = go(idle("escudo-de-mana", { cooldownMs: ONCE }));
  const plain = go(ward());
  const one = go(ward(1));
  assert.equal(eventSum(plain, "escudo-de-mana"), 0);
  const spent = endMp(none) - endMp(plain);
  assert.ok(spent > 0, "o escudo gastou mana");
  const first = eventSum(one, "escudo-de-mana", 0, FOE_BASE);
  near(first, spent, spent * 0.01 + 1, "a mana gasta, de volta como dano");
  near(
    eventSum(one, "escudo-de-mana", 0, FOE_BASE + 1),
    first,
    first * 0.01 + 1,
    "e o lacaio",
  );
  near(
    eventSum(go(ward(2)), "escudo-de-mana", 0, FOE_BASE) / first,
    2,
    0.01,
    "o dobro com o dobro da fração",
  );
});

test("efeito: `dano.back` — na cadeia, o salto sem alvo volta em parte ao alvo principal", () => {
  const chain = (back?: number) =>
    skill("raio", {
      effects: [
        {
          type: "dano",
          parts: [{ element: "magico", coef: 1 }],
          targets: { kind: "cadeia", hops: 3, falloff: 0.2 },
          ...(back ? { back } : {}),
        },
      ],
    });
  const go = (s: SkillDef, foes: EnemyInput[]) =>
    skillDamage(run([mage([s])], foes));
  near(
    go(chain(0.5), [foe()]) / go(chain(), [foe()]),
    1 + 0.5 * (0.8 + 0.64 + 0.512),
    1e-9,
    "os três saltos que faltaram, pela metade",
  );
  const four = [foe(), foe(), foe(), foe()];
  assert.equal(go(chain(0.5), four), go(chain(), four));
});

test("gancho: bônus `repetido` — cada uso anterior da skill na luta soma, até o teto", () => {
  const charged = spell("raio", "arcano", {
    hooks: [{ on: "bonus", when: "repetido", value: 0.1, max: 3 }],
  });
  const r = run([mage([charged])]);
  const n = hero(r).casts.raio!;
  near(
    skillDamage(r) / skillDamage(run([mage([spell("raio", "arcano")])])),
    (1 + 1.1 + 1.2 + 1.3 * (n - 3)) / n,
    1e-9,
    "+10% por raio anterior, até +30%",
  );
});

test("skill: `vulnerable` — pronta na quebra da Postura e sem conjuração em alvo Vulnerável", () => {
  const hammer = skill("golpe", { impact: 50 });
  const boss = [foe({ posture: { max: 100 } })];
  const meteor = (vulnerable?: SkillDef["vulnerable"]) =>
    spell("meteoro", "fogo", {
      cooldownMs: ONCE,
      ...(vulnerable ? { vulnerable } : {}),
    });
  const casts = (s: SkillDef) =>
    hero(run([mage([s, hammer])], boss)).casts.meteoro!;
  assert.equal(casts(meteor()), 1);
  const ready = run([mage([meteor({ ready: true }), hammer])], boss);
  assert.equal(
    hero(ready).casts.meteoro,
    1 + ready.breaks!,
    "uma a mais por quebra",
  );
  // Sem conjuração na janela: o golpe que quebra sai antes e o meteoro cai na hora.
  const slow = (vulnerable?: SkillDef["vulnerable"]) =>
    eventSum(
      run(
        [
          mage([
            skill("golpe", { impact: 200, cooldownMs: ONCE }),
            spell("meteoro", "fogo", {
              cooldownMs: ONCE,
              castMs: 3000,
              ...(vulnerable ? { vulnerable } : {}),
            }),
          ]),
        ],
        boss,
        { maxSeconds: 3 },
      ),
      "meteoro",
    );
  assert.equal(slow(), 0, "conjurando, ainda não caiu");
  assert.ok(slow({ instant: true }) > 0, "na janela, cai na hora");
});

test("talento: `school` e `areaBonus` — + no dano das skills da escola e das skills de área", () => {
  const both = [spell("lanca", "gelo"), spell("seta", "arcano")];
  const split = (f: FighterInput) => {
    const r = run([f]);
    return [eventSum(r, "lanca"), eventSum(r, "seta")] as const;
  };
  const [ice0, arc0] = split(mage(both));
  const [ice1, arc1] = split(
    withTalents(mage(both), { school: { gelo: 0.3 } }),
  );
  // A soma por skill vem dos eventos, arredondados por golpe.
  near(ice1 / ice0, 1.3, 0.002, "+30% no gelo");
  near(arc1 / arc0, 1, 0.002, "o arcano não muda");
  const wide = spell("explosao", "fogo", {
    effects: [
      {
        type: "dano",
        parts: [{ element: "magico", coef: 1 }],
        targets: "area",
      },
    ],
  });
  const area = (f: FighterInput) => skillDamage(run([f], [foe(), foe()]));
  near(
    area(withTalents(mage([wide]), { areaBonus: 0.1 })) / area(mage([wide])),
    1.1,
    1e-9,
    "+10% em área",
  );
  const single = (f: FighterInput) => skillDamage(run([f], [foe(), foe()]));
  near(
    single(withTalents(mage([spell("seta", "arcano")]), { areaBonus: 0.1 })) /
      single(mage([spell("seta", "arcano")])),
    1,
    1e-9,
    "alvo único não ganha",
  );
});

test("talento: `veil` — ± na fração do Véu de Mana, sem descer de zero", () => {
  const taken = (talents: Talents) =>
    hero(
      run([withTalents(mage(), talents)], [foe({ autoRaw: 30 })], {
        maxSeconds: 20,
      }),
    ).taken;
  const base = taken({});
  near(taken({ veil: 0.05 }) / base, 0.85 / 0.9, 1e-9, "15% no lugar de 10%");
  near(taken({ veil: -0.05 }) / base, 0.95 / 0.9, 1e-9, "5%");
  near(taken({ veil: -1 }) / base, 1 / 0.9, 1e-9, "sem Véu");
});

test("talento: `schoolCrit` — a magia da escola crita com parte da chance do herói", () => {
  const both = [spell("seta", "arcano"), spell("brasa", "fogo")];
  const f = mage(both);
  const split = (x: FighterInput) => {
    const r = run([x]);
    return [eventSum(r, "seta"), eventSum(r, "brasa")] as const;
  };
  const [arc0, fire0] = split(f);
  const [arc1, fire1] = split(
    withTalents(f, { schoolCrit: { school: "arcano", pct: 0.5 } }),
  );
  const c =
    0.5 *
    B.critChance(f.stats.critRating, B.monsterStats("chefe", L).critRes, 0);
  const avg = (f.stats.minRoll + 1) / 2;
  assert.ok(c > 0.02, "o mago de referência tem crítico");
  near(
    arc1 / arc0,
    ((1 - c) * avg + c * B.cfg.crit.multiplier) / avg,
    0.002,
    "metade da chance de crítico",
  );
  near(fire1 / fire0, 1, 0.002, "a outra escola segue sem crítico");
});

test("talento: `manaPower` — + dano pela mana acima do limiar", () => {
  const f = mage([spell("seta", "arcano")]);
  const talents: Talents = { manaPower: { above: 0.5, per: 0.2 } };
  near(
    skillDamage(run([withTalents(f, talents)])) / skillDamage(run([f])),
    1.1,
    1e-9,
    "+10% com a mana cheia",
  );
  const low = (x: FighterInput) =>
    skillDamage(run([x], [foe()], { maxSeconds: 10, carry: [manaAt(x, 0.3)] }));
  assert.equal(low(withTalents(f, talents)), low(f), "abaixo do limiar, nada");
});

test("talento: `castMana` — a skill de recarga longa de um aliado devolve mana a quem mantém o buff de grupo", () => {
  const tide = idle("convergencia", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "buff",
        target: "grupo",
        stat: "dano",
        value: 0.06,
        durationMs: 0,
        aura: true,
        group: "impeto",
      },
    ],
  });
  const talents: Talents = {
    castMana: { group: "impeto", minCooldownMs: 20000, pct: 0.03 },
  };
  const a = mage([tide, idle("longa", { cooldownMs: 20000 })]);
  const go = (x: FighterInput, ally: SkillDef) => {
    const b = calm(fighterOf("cacador", [ally]));
    return run([x, b], [foe()], {
      maxSeconds: 30,
      carry: [manaAt(x, 0.3), undefined],
    });
  };
  const long = idle("rajada", { cooldownMs: 20000 });
  const plain = go(a, long);
  const fed = go(withTalents(a, talents), long);
  const n = hero(fed, 1).casts.rajada!;
  assert.ok(n >= 2);
  // Só as skills do aliado contam: a de recarga longa do próprio herói não devolve nada.
  near(endMp(fed) - endMp(plain), n * 0.03 * a.stats.mp, 1e-6, "3% por skill");
  const short = idle("rajada", { cooldownMs: 19000 });
  assert.equal(endMp(go(withTalents(a, talents), short)), endMp(go(a, short)));
});

test("talento: `overflow` — com a mana cheia, a skill de escola e recarga longa gasta mais e sai mais forte", () => {
  const talents: Talents = {
    overflow: { above: 0.9, minCooldownMs: 10000, spend: 0.3, bonus: 1 },
  };
  const big = spell("meteoro", "fogo", { cooldownMs: 10000 });
  const f = mage([big]);
  const go = (x: FighterInput) => run([x], [foe()], { maxSeconds: 5 });
  near(
    skillDamage(go(withTalents(f, talents))) / skillDamage(go(f)),
    2,
    1e-9,
    "o primeiro sai em dobro",
  );
  near(
    endMp(go(f)) - endMp(go(withTalents(f, talents))),
    0.3 * f.stats.mp,
    f.stats.mp * 0.03,
    "e gasta 30% da mana",
  );
  // A magia rápida e a skill sem escola não entram.
  const quick = mage([spell("seta", "arcano", { cooldownMs: 3000 })]);
  assert.equal(
    skillDamage(go(withTalents(quick, talents))),
    skillDamage(go(quick)),
  );
  const plainSkill = mage([spell("golpe", undefined, { cooldownMs: 10000 })]);
  assert.equal(
    skillDamage(go(withTalents(plainSkill, talents))),
    skillDamage(go(plainSkill)),
  );
});

test("talento: `stateWeak` — o inimigo com o estado causa menos dano", () => {
  const frost = idle("geada", { cooldownMs: ONCE, effects: [frozen(600000)] });
  const taken = (talents: Talents, skills: SkillDef[]) =>
    hero(
      run([withTalents(mage(skills), talents)], [foe({ autoRaw: 30 })], {
        maxSeconds: 20,
      }),
    ).taken;
  const weak: Talents = { stateWeak: { state: "gelado", value: 0.08 } };
  // O primeiro golpe do chefe sai no mesmo tique, antes de o estado entrar.
  between(taken(weak, [frost]) / taken({}, [frost]), 0.92, 0.93, "8% a menos");
  assert.equal(taken(weak, []), taken({}, []), "sem o estado, nada");
});

test("talento: `struckState` — o golpe básico físico que acerta o herói deixa quem bateu no estado, e lento", () => {
  const talents: Talents = {
    struckState: { state: "gelado", seconds: 4, slow: 0.2, bossSlow: 0.1 },
  };
  const go = (t: Talents, extra: Partial<EnemyInput> = {}) =>
    run([withTalents(mage(), t)], [foe({ autoRaw: 30, ...extra })], {
      maxSeconds: 20,
    });
  const cold = go(talents);
  assert.ok(statusOn(cold, "x", 0, "gelado") >= 18, "o chefe fica Gelado");
  between(
    hero(cold).taken / hero(go({})).taken,
    0.88,
    0.96,
    "e bate 10% mais devagar",
  );
  // O golpe mágico não é corpo a corpo.
  assert.equal(statusOn(go(talents, { magicAuto: true }), "x", 0, "gelado"), 0);
});

test("talento: `slowBoss` — a lentidão do herói vale inteira no chefe", () => {
  const slow = idle("gelo", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "debuff",
        stat: "velocidade",
        value: 0.3,
        bossValue: 0.1,
        durationMs: 600000,
        group: "gelado",
      },
    ],
  });
  const taken = (talents: Talents, skills: SkillDef[] = [slow]) =>
    hero(
      run([withTalents(mage(skills), talents)], [foe({ autoRaw: 30 })], {
        maxSeconds: 30,
      }),
    ).taken;
  const none = taken({}, []);
  between(taken({}) / none, 0.88, 0.94, "no chefe, a lentidão menor");
  between(taken({ slowBoss: true }) / none, 0.66, 0.76, "com o nó, a inteira");
  // Outro debuff segue com o valor de chefe.
  const weak = idle("fraqueza", {
    cooldownMs: ONCE,
    effects: [
      {
        type: "debuff",
        stat: "danoCausado",
        value: 0.3,
        bossValue: 0.1,
        durationMs: 600000,
      },
    ],
  });
  assert.equal(taken({ slowBoss: true }, [weak]), taken({}, [weak]));
});

test("talento: `schoolCast` — a cada N skills da escola, a outra skill sai de graça e tira parte da Postura", () => {
  const storm = spell("nevasca", "gelo", {
    effects: [
      {
        type: "dano",
        parts: [{ element: "magico", coef: 5 }],
        targets: "area",
      },
    ],
  });
  const f = mage([spell("lanca", "gelo", { manaPct: 0.02 })]);
  const boss = [foe({ posture: { max: 100 } })];
  const r = run(
    [
      withTalents(f, {
        schoolCast: { school: "gelo", every: 3, cast: storm, posture: 0.5 },
      }),
    ],
    boss,
  );
  const n = hero(r).casts.lanca!;
  assert.equal(hero(r).casts.nevasca, Math.floor(n / 3));
  assert.ok(eventSum(r, "nevasca") > 0);
  // Metade da barra por vez: a segunda quebra a Postura (na janela de Vulnerável, a barra não apanha).
  assert.ok((r.breaks ?? 0) >= 2, "quebra a Postura mais de uma vez");
  const soft = run(
    [withTalents(f, { schoolCast: { school: "gelo", every: 3, cast: storm } })],
    boss,
  );
  assert.equal(soft.breaks, 0);
  // De graça: a mana gasta é a das lanças.
  assert.equal(endMp(r), endMp(run([f], boss)));
  // A outra escola não conta.
  const arcane = mage([spell("seta", "arcano")]);
  assert.equal(
    hero(
      run([
        withTalents(arcane, {
          schoolCast: { school: "gelo", every: 3, cast: storm },
        }),
      ]),
    ).casts.nevasca,
    undefined,
  );
});

test("talento: `feedDots` — o acerto de uma skill da escola renova os DoTs do tipo no alvo", () => {
  const skills = [
    skill("brasa", { cooldownMs: ONCE, school: "fogo", effects: [burn(3000)] }),
    spell("seta", "arcano"),
  ];
  const go = (talents: Talents) =>
    eventSum(
      run([withTalents(mage(skills), talents)], [foe()], { maxSeconds: 30 }),
      "brasa",
    );
  const plain = go({});
  const fed = go({ feedDots: { school: "arcano", kind: "queimadura" } });
  between(fed / plain, 9, 10.5, "queima a luta inteira");
  // Outro tipo de DoT não é renovado.
  near(
    go({ feedDots: { school: "arcano", kind: "veneno" } }),
    plain,
    1e-6,
    "só o tipo pedido",
  );
});

test("talento: `dotMana` — cada inimigo vivo com o DoT do herói devolve mana por segundo", () => {
  const fire = skill("brasa", {
    cooldownMs: ONCE,
    effects: [burn(600000, { targets: "area" })],
  });
  const f = mage([fire]);
  const go = (talents: Talents, foes: EnemyInput[]) => {
    const x = withTalents(f, talents);
    return endMp(run([x], foes, { maxSeconds: 20, carry: [manaAt(x, 0.3)] }));
  };
  const heat: Talents = { dotMana: { kind: "queimadura", pct: 0.003 } };
  const two = [foe(), foe()];
  near(
    go(heat, two) - go({}, two),
    2 * 0.003 * f.stats.mp * 20,
    2 * 0.003 * f.stats.mp * 0.3,
    "0,3% por inimigo por segundo",
  );
  near(
    (go(heat, [foe()]) - go({}, [foe()])) / (go(heat, two) - go({}, two)),
    0.5,
    0.01,
    "metade com um inimigo só",
  );
});

test("talento: `rebirth` — uma vez por corrida, o golpe que mataria vira explosão e o herói fica de pé", () => {
  const talents: Talents = { rebirth: { coef: 4, hpPct: 0.3, mpPct: 0.3 } };
  const f = withTalents(mage(), talents);
  const lethal = [foe({ autoRaw: 1e6 }), minion()];
  const one = run([f], lethal, { maxSeconds: 0.5 });
  assert.equal(hero(one).alive, true);
  assert.equal(hero(one).carry.cheatedDeath, true);
  near(hero(one).hpPct, 0.3, 1e-9, "volta com 30% da vida");
  const blast = skillDamage(
    run(
      [
        mage([
          // Recarga abaixo de 15 s: sem o bônus de canalização do cajado.
          spell("golpe", undefined, {
            cooldownMs: 14000,
            effects: [
              {
                type: "dano",
                parts: [{ element: "magico", coef: 4 }],
                targets: "area",
              },
            ],
          }),
        ]),
      ],
      [foe(), minion()],
      { maxSeconds: 0.5 },
    ),
  );
  near(eventSum(one, "fenix"), blast, 2, "400% em todos");
  // Só uma vez: o golpe seguinte mata, e quem já usou na corrida não tem outra.
  assert.equal(hero(run([f], lethal, { maxSeconds: 10 })).alive, false);
  assert.equal(
    hero(
      run([f], lethal, {
        maxSeconds: 0.5,
        carry: [{ ...startAt(f, 1), cheatedDeath: true }],
      }),
    ).alive,
    false,
  );
  assert.equal(hero(run([mage()], lethal, { maxSeconds: 0.5 })).alive, false);
});
