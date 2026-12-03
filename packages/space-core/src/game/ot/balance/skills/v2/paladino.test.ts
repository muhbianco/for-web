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
import { migrateSkillsV1, planFor } from "./plan.ts";
import type { ForkPick, SkillContentV2 } from "./schema.ts";

/**
 * A ficha do Paladino (08a) na build nova: a Fé, o Julgamento de gasto variável, o que sobe na taxa
 * de apoio, as três trilhas e a migração do herói antigo. As regras de luta de cada nó têm teste
 * próprio em `combat/talents.test.ts`; a prova de que nada é inerte na luta está em `inert.test.ts`.
 */

const CLS = "paladino";
const kit = KITS_V2[CLS]!;
const L = 150;
const RANK_MULT = 1 + B.cfg.build.rankPerPoint * (B.cfg.build.rankMax - 1);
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
const FULL: Partial<TrackBuild> = {
  f: [5, 5, 5, 5],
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

function heroWith(family: FamilyId, shield: boolean): BalanceHero {
  const hero = structuredClone(R.referenceBalanceHero(CLS, L));
  assert.ok(hero.equipment.arma, "o paladino de referência tem arma");
  hero.equipment.arma.family = family;
  if (!shield) delete hero.equipment.secundaria;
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
    [["bencao-da-egide", 2, "guarda"]],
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

// ------------------------------------------------------------------ a Fé e as skills

test("Fé: 0 a 5, vem do bloqueio e do escudo gasto, fica entre as salas; Convicção com 3", () => {
  const r = patch(build(FIRST)).resource;
  assert.deepEqual(r, {
    id: "fe",
    max: 5,
    start: 0,
    carryPct: 1,
    gain: [
      { on: "bloqueio", value: 1 },
      { on: "escudo", value: 1 },
    ],
    states: [{ id: "conviccao", min: 3, stat: "reducao", value: 0.05 }],
  });
});

test("Julgamento: gasta de 1 a 3 de Fé, 80% sagrado por ponto, e deixa Julgado por 8 s", () => {
  const base = compiled("julgamento");
  assert.equal(base.resourceCost, 1);
  assert.deepEqual(base.resourceSpend, { max: 3 });
  // Sem regra do jogador, espera os 3 pontos.
  assert.deepEqual(base.condition, [{ kind: "recurso", min: 3 }]);
  assert.deepEqual(effect(base, "dano").parts, [
    { element: "sagrado", coef: 0.8 },
  ]);
  const mark = effect(base, "estado");
  assert.equal(mark.state, "julgado");
  assert.equal(mark.durationMs, 8000);
  // O número principal é o golpe: +6% por rank; o tempo do Julgado não cresce.
  const top = compiled("julgamento", 10);
  near(effect(top, "dano").parts[0]!.coef, 0.8 * RANK_MULT, "golpe no rank 10");
  assert.equal(effect(top, "estado").durationMs, 8000);
});

test("Julgamento: Veredito, Absolvição, Corrente e Sentença Final", () => {
  const veredito = compiled("julgamento", 4, ["a"]);
  const hook = veredito.hooks?.find((h) => h.on === "gasto");
  assert.ok(hook && hook.on === "gasto");
  assert.equal(hook.min, 3);
  assert.equal(hook.impact, 20);
  assert.deepEqual(hook.effects, [
    { type: "atordoar", durationMs: 2000, targets: "alvo" },
  ]);

  // A Absolvição troca o golpe por cura e não deixa Julgado; a IA passa a ser a de cura.
  const absolve = compiled("julgamento", 10, ["b"]);
  assert.equal(has(absolve, "dano"), false);
  assert.equal(has(absolve, "estado"), false);
  const heal = effect(absolve, "cura");
  assert.equal(heal.target, "aliado");
  near(heal.pctCasterMaxHp!, 0.06 * RANK_MULT, "cura por ponto no rank 10");
  assert.deepEqual(absolve.condition, [{ kind: "precisaCura" }]);
  assert.deepEqual(absolve.resourceSpend, { max: 3 });

  // A Corrente salta com o que o Julgamento for: golpe ou cura.
  assert.equal(effect(compiled("julgamento", 8, [null, "a"]), "dano").jumps, 2);
  assert.equal(effect(compiled("julgamento", 8, ["b", "a"]), "cura").jumps, 2);

  const final = compiled("julgamento", 8, [null, "b"]);
  assert.deepEqual(
    final.hooks?.find((h) => h.on === "bonus"),
    { on: "bonus", when: "estado", state: "julgado", value: 0.5 },
  );
});

test("apoio: a Devoção e a Ira Sagrada sobem 3% por rank, não 6%", () => {
  // Devoção: a fração desviada cresce devagar (a 6% o paladino morria pelos aliados); o tempo fica.
  const dev = effect(compiled("intervencao-divina", 10), "devocao");
  near(dev.pct, 0.3 * SUPPORT, "Devoção no rank 10");
  assert.equal(dev.durationMs, 12_000);
  const total = effect(compiled("intervencao-divina", 10, ["b"]), "devocao");
  near(total.pct, 0.5 * SUPPORT, "Devoção Total no rank 10");
  assert.equal(total.single, true);
  assert.equal(
    effect(compiled("intervencao-divina", 4, ["a"]), "devocao").durationMs,
    17_000,
  );
  const martir = effect(
    compiled("intervencao-divina", 8, [null, "a"]),
    "devocao",
  );
  assert.equal(martir.resourceChance, 0.25);
  const laco = effect(
    compiled("intervencao-divina", 8, [null, "b"]),
    "devocao",
  );
  assert.equal(laco.blockHeal, 0.2);

  // Ira Sagrada: o +20% sobe na taxa de apoio mesmo com o Vingador pondo dano na skill; o buff que
  // só liga a regra (o golpe que vira sagrado) não tem número para crescer.
  for (const forks of [[], ["a"]] as (ForkPick | null)[][]) {
    const ira = compiled("ira-sagrada", 10, forks);
    const buffs = ira.effects.filter((e) => e.type === "buff");
    const of = (stat: string) => buffs.find((b) => b.stat === stat)!;
    near(of("dano").value, 0.2 * SUPPORT, `Ira ${forks.join("")}`);
    assert.equal(of("golpeSagrado").value, 1);
    assert.equal(of("dano").durationMs, 10_000);
  }
  // O Vingador é dano: esse sobe 6% por rank.
  const vingador = compiled("ira-sagrada", 10, ["a"]).hooks?.find(
    (h) => h.on === "contraGolpe",
  );
  assert.ok(vingador && vingador.on === "contraGolpe");
  near(vingador.coef, 0.6 * RANK_MULT, "Vingador no rank 10");
  assert.equal(vingador.area, true);
  assert.equal(vingador.element, "sagrado");
});

test("Imposição de Mãos: Mãos Rápidas, Sacrifício e as duas cargas", () => {
  assert.equal(compiled("imposicao-de-maos").resourceRefresh, undefined);
  assert.equal(compiled("imposicao-de-maos", 4, ["b"]).resourceRefresh, 2);
  const sac = compiled("imposicao-de-maos", 8, [null, "a"]);
  // No rank 8 a cura já cresceu; a parte do paladino é fixa.
  near(
    effect(sac, "cura").pctMaxHp!,
    0.35 * (1 + B.cfg.build.rankPerPoint * 7),
    "Sacrifício no rank 8",
  );
  assert.equal(effect(sac, "sacrificio").pctMaxHp, 0.1);
  const p = patch(
    build(LAST, { tree: { hospitalario: { n: [true, false, false, false] } } }),
  );
  assert.equal(skillOf(p, "imposicao-de-maos").charges, 2);
  assert.equal(
    skillOf(patch(build(LAST)), "imposicao-de-maos").charges,
    undefined,
  );
});

test("Golpe Sagrado: Golpe de Escudo soma a DEF do escudo; Bênção da Égide é a Guarda", () => {
  const shield = compiled("golpe-sagrado", 8, [null, "b"]);
  assert.equal(effect(shield, "dano").shieldAtk, 1);
  assert.equal(shield.impact, 15);
  const bless = effect(compiled("bencao-da-egide"), "buff");
  assert.equal(bless.stat, "reducao");
  assert.equal(bless.value, 0.08);
  // Luz que Guarda: o mesmo tanto, de novo, só contra magia; some junto com a bênção.
  const light = compiled("bencao-da-egide", 10, [null, "b"]).effects.filter(
    (e) => e.type === "buff",
  );
  assert.equal(light.length, 2);
  assert.equal(light[1]!.stat, "reducaoMagica");
  near(light[1]!.value, light[0]!.value, "o dobro contra magia");
  assert.equal(light[1]!.durationMs, light[0]!.durationMs);
});

// ------------------------------------------------------------------ as trilhas

test("Égide: os fundamentais somam por rank e os notáveis ligam a regra", () => {
  const p = patch(build(FIRST, { tree: { egide: FULL } }));
  near(p.blockBonus, 0.1, "bloqueio");
  near(p.shieldBonus, 0.2, "potência de escudo");
  near(p.mult.hp, 1.15, "vida");
  near(p.mult.mdef, 1.1, "MDEF");
  // O preço do Corpo Fechado vai no talento: só pesa com quem proteger.
  assert.equal(p.damageMult, 1);
  assert.deepEqual(p.talents, {
    shieldTime: 0.5,
    devotionBlock: 0.1,
    blockShield: { pct: 0.03, seconds: 6 },
    shieldHeal: 0.1,
    devotion: { pct: 0.2, minHpPct: 0.25, damageCut: 0.15 },
    intervention: { seconds: 3 },
  });
});

test("Juiz: dano sagrado, duas mãos, velocidade, os ímpios e o Julgado", () => {
  const two = patch(build(FIRST, { tree: { juiz: FULL } }), 2);
  near(two.holyBonus, 0.1, "dano sagrado");
  near(two.damageBonus, 0.1, "Braço Firme, no balde dos aumentos");
  assert.equal(two.mult.atk, 1);
  near(two.mult.attackSpeed, 1.1, "velocidade de ataque");
  assert.deepEqual(two.talents?.vsFamilies, {
    families: ["morto-vivo", "sombrio"],
    value: 0.15,
  });
  assert.deepEqual(two.talents?.vsState, { state: "julgado", value: 0.2 });
  assert.equal(two.talents?.stateHealAll, 0.01);
  assert.deepEqual(two.talents?.fullSpend, {
    state: "julgado",
    seconds: 10,
    healPct: 0.005,
    others: 0.5,
  });
  // Fogo Sagrado põe o fogo no Julgamento; o Dia do Juízo faz a skill esperar a Fé cheia.
  const judge = skillOf(two, "julgamento");
  near(effect(judge, "dot").coefPerSec, 0.3, "Fogo Sagrado");
  assert.deepEqual(judge.condition, [{ kind: "recurso", min: 5 }]);
  // O Cruzado tira a provocação do Golpe Sagrado.
  assert.equal(has(skillOf(two, "golpe-sagrado"), "provocar"), false);
  assert.equal(
    has(skillOf(patch(build(FIRST)), "golpe-sagrado"), "provocar"),
    true,
  );
});

test("Juiz: o Braço Firme e o Castigar os Ímpios pedem arma de duas mãos", () => {
  // De escudo a trilha inteira não dá o dano dos dois nós: é o que separa o Juiz de escudo do de
  // duas mãos (D81). O resto da trilha vale igual.
  const one = patch(build(FIRST, { tree: { juiz: FULL } }), 1);
  assert.equal(one.damageBonus, 0);
  assert.equal(one.talents?.vsState, undefined);
  near(one.holyBonus, 0.1, "dano sagrado");
  assert.equal(one.talents?.stateHealAll, 0.01);
  assert.ok(one.talents?.fullSpend, "o Dia do Juízo não pede empunhadura");
});

test("Juiz: o Zelo pede arma de uma mão; o Cruzado bloqueia sem escudo e leva a Guarda", () => {
  const zelo = { juiz: { n: [true, false, false, false] } };
  const chance = (hands: 1 | 2) =>
    patch(build(FIRST, { tree: zelo }), hands).resource!.gain.find(
      (g) => g.on === "golpe",
    );
  assert.deepEqual(chance(1), { on: "golpe", value: 1, chance: 0.2 });
  assert.equal(chance(2), undefined);

  const cruzado = patch(build(FIRST, { tree: { juiz: { s: true } } }), 2);
  near(cruzado.talents!.oathNoShield!, 0.15, "o Juramento sem escudo");
  const guarded = patch(
    build(FIRST, {
      tree: { juiz: { s: true }, egide: { f: [4, 0, 0, 0] } },
    }),
    2,
  );
  near(guarded.talents!.oathNoShield!, 0.23, "com 4 ranks de Guarda");
});

test("Hospitalário: cura, mana, vida, recarga das curas e o preço do Voto do Curador", () => {
  const p = patch(build(LAST, { tree: { hospitalario: FULL } }));
  near(p.healBonus, 0.15 + 0.4, "cura causada");
  near(p.mult.mp, 1.1, "mana");
  near(p.mult.hp, 1.15, "vida");
  assert.deepEqual(p.talents, {
    healResource: { below: 0.35, value: 1 },
    healEcho: 0.5,
    revive: { cost: 5, hpPct: 0.2 },
  });
  const plain = patch(build(LAST));
  // A Prontidão corta só a Imposição de Mãos e a Consagração.
  for (const id of LAST) {
    const cut = skillOf(p, id).ownCooldownCut ?? 0;
    const was = skillOf(plain, id).ownCooldownCut ?? 0;
    if (id === "imposicao-de-maos") near(cut - was, 0.075, id);
    else assert.equal(cut, was, id);
  }
  const first = patch(build(FIRST, { tree: { hospitalario: FULL } }));
  near(
    (skillOf(first, "consagracao").ownCooldownCut ?? 0) -
      (skillOf(patch(build(FIRST)), "consagracao").ownCooldownCut ?? 0),
    0.075,
    "consagracao",
  );
  // Voto do Curador: o Golpe Sagrado deixa de provocar.
  assert.equal(has(skillOf(first, "golpe-sagrado"), "provocar"), false);
});

test("Luz Constante: as curas da Consagração e a Luz Purificadora curam +30%", () => {
  const forks = {
    consagracao: ["a", null],
    "golpe-sagrado": ["b", null],
  } as const;
  const tree = { hospitalario: { n: [false, true, false, false] } };
  const slots = ["consagracao", "golpe-sagrado"];
  const o = { rank: 10, forks: forks as never };
  const plain = patch(build(slots, o));
  const lit = patch(build(slots, { ...o, tree }));
  const fire = (p: typeof plain) => effect(skillOf(p, "consagracao"), "dot");
  const land = (p: typeof plain) => effect(skillOf(p, "consagracao"), "hot");
  const light = (p: typeof plain) => {
    const h = skillOf(p, "golpe-sagrado").hooks?.find(
      (x) => x.on === "danoCura",
    );
    assert.ok(h && h.on === "danoCura");
    return h.pct;
  };
  near(
    fire(lit).selfHealPctMaxHpPerSec! / fire(plain).selfHealPctMaxHpPerSec!,
    1.3,
    "a cura do paladino no fogo",
  );
  near(
    land(lit).pctMaxHpPerSec! / land(plain).pctMaxHpPerSec!,
    1.3,
    "Terra Santa",
  );
  near(light(lit) / light(plain), 1.3, "Luz Purificadora");
  // O dano da Consagração não muda.
  assert.equal(fire(lit).coefPerSec, fire(plain).coefPerSec);
});

// ------------------------------------------------------------------ o lutador e a luta

const foe = (extra: Partial<EnemyInput> = {}): EnemyInput => ({
  archetype: "chefe",
  level: L,
  hp: 1e12,
  autoRaw: 900,
  attacksPerSecond: 1,
  ...extra,
});
const run = (f: FighterInput, enemies: EnemyInput[] = [foe()]) =>
  fight([f], enemies, { maxSeconds: 60, mode: "esperado", record: true });

test("o lutador da build nova leva a Fé, o Juramento, a DEF do escudo e os nós", () => {
  const hs = build(["golpe-sagrado", "julgamento", "escudo-da-fe"], {
    rank: 10,
    tree: { egide: { f: [5, 5, 5, 5] }, juiz: { f: [5, 5, 0, 0] } },
  });
  const plain = heroFighter(heroWith("maca", true), build([]));
  const f = heroFighter(heroWith("maca", true), hs);
  assert.deepEqual(
    f.skills.map((s) => s.id),
    hs.slots,
  );
  assert.equal(f.resource?.id, "fe");
  assert.equal(f.hands, 1);
  assert.equal(f.stats.hp, Math.round(plain.stats.hp * 1.15));
  near(f.stats.mdef, plain.stats.mdef * 1.1, "MDEF");
  // O Braço Firme pede arma de duas mãos: de escudo não dá nada, e nenhum nó mexe no ATQ.
  assert.equal(f.stats.atk, plain.stats.atk);
  assert.equal(f.damageBonus ?? 0, 0);
  near(f.blockBonus!, 0.15 + 0.1, "o Juramento e a Guarda");
  near(f.holyBonus!, 0.1, "dano sagrado");
  near(f.shieldBonus!, 0.2, "potência de escudo");
  assert.ok(
    (f.shieldDef ?? 0) > 0,
    "a DEF do escudo vai para o Golpe de Escudo",
  );
  // Sem escudo não há DEF de escudo para somar.
  const bare = heroFighter(heroWith("lanca", false), hs);
  assert.equal(bare.shieldDef ?? 0, 0);
  assert.equal(bare.hands, 2);
  near(bare.damageBonus!, 0.1, "Braço Firme, de duas mãos");
});

test("a build antiga segue igual: o paladino de referência não ganha campo novo", () => {
  const ref = R.referenceHero(CLS, L);
  const f = heroFighter(
    heroWith("maca", true),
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

test("na luta: a Fé enche no bloqueio, o Julgamento gasta de 3 em 3 e o quadro mostra", () => {
  const hs = build(["julgamento", "golpe-sagrado"], { rank: 10 });
  const r = run(heroFighter(heroWith("maca", true), hs));
  const h = r.heroes[0]!;
  assert.ok(h.resource, "o resultado traz o recurso");
  assert.ok(h.blocks > 0, "o paladino de escudo bloqueia");
  assert.ok(h.resource.gained >= 6, `Fé ganha: ${h.resource.gained}`);
  const casts = h.casts.julgamento ?? 0;
  assert.ok(casts >= 2, `Julgamentos: ${casts}`);
  // A IA padrão espera os 3 pontos: cada Julgamento gasta os 3.
  assert.equal(h.resource.spent, casts * 3);
  assert.ok(
    r.frames!.some((fr) => (fr.r?.[0] ?? -1) > 0),
    "o quadro leva a Fé",
  );
  // O alvo fica Julgado: o quadro mostra o estado.
  assert.ok(
    r.frames!.some((fr) => (fr.u?.x[0] ?? []).some((st) => st.s === "julgado")),
    "o quadro leva o Julgado",
  );
});

test("na luta: o Juiz de duas mãos só tem Fé pelo Cruzado e pela Cruzada", () => {
  const slots = ["julgamento", "golpe-sagrado", "ira-sagrada"];
  const gained = (o: Parameters<typeof build>[1]) =>
    run(heroFighter(heroWith("lanca", false), build(slots, { rank: 10, ...o })))
      .heroes[0]!.resource!.gained;
  assert.equal(gained({}), 0, "sem escudo e sem o Cruzado não há bloqueio");
  assert.ok(gained({ tree: { juiz: { s: true } } }) > 0, "Cruzado");
  assert.ok(gained({ forks: { "ira-sagrada": ["b", null] } }) > 0, "Cruzada");
});

// ------------------------------------------------------------------ a migração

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

test("a build recomendada sai da empunhadura e dos slots: a Égide é de quem já protege o grupo", () => {
  const shield = { hands: 1, shield: true } as const;
  // De escudo, sem skill de proteção nos slots: o Juiz de escudo, que caça sozinho.
  assert.equal(planFor(kit, shield).id, "juiz-de-escudo");
  assert.equal(
    planFor(kit, shield, ["golpe-sagrado", "consagracao"]).id,
    "juiz-de-escudo",
  );
  // Com a Devoção ou a Bênção da Égide num slot: a Égide.
  for (const id of ["intervencao-divina", "bencao-da-egide"])
    assert.equal(
      planFor(kit, shield, ["golpe-sagrado", id]).id,
      "egide-de-regiao",
    );
  // De duas mãos, o Juiz solo, com ou sem skill de proteção.
  assert.equal(planFor(kit, { hands: 2, shield: false }).id, "juiz-solo");
  assert.equal(
    planFor(kit, { hands: 2, shield: false }, ["bencao-da-egide"]).id,
    "juiz-solo",
  );
  // Uma mão sem escudo: nenhuma pede isso, vale a de grupo.
  assert.equal(planFor(kit, { hands: 1, shield: false }).id, "egide-de-regiao");
});

test("migração: o paladino de escudo fica com os slots dele e recebe a Égide", () => {
  const slots = [
    "golpe-sagrado",
    "escudo-da-fe",
    "consagracao",
    "intervencao-divina",
  ];
  const old = v1(4, slots, {
    // Luz Purificadora (B) com mais ups que o Martelo da Justiça (A), o do plano.
    "golpe-sagrado": { "luz-purificadora": 5, "martelo-da-justica": 2 },
  });
  const hs = migrateSkillsV1(CLS, 150, old, { hands: 1, shield: true });
  assert.ok(hs);
  assert.deepEqual(hs.slots, slots);
  assert.equal(hs.tier, 4);
  assert.equal(hs.resets, 0);
  assert.equal(pointsSpentV2(hs), 149);
  for (const id of slots) assert.equal(hs.ranks[id], 10, id);
  assert.equal(hs.forks["golpe-sagrado"]![0], "b");
  const egide = trackBuild(hs, "egide");
  assert.equal(egide.final, true);
  // Com a Devoção num slot o Corpo Fechado não daria nada: os pontos dele seguem pelo plano.
  assert.equal(egide.s, false);
  // O Braço Firme pede arma de duas mãos: de escudo o plano não põe ponto nele.
  assert.deepEqual(trackBuild(hs, "juiz").f, [5, 0, 5, 4]);
  assert.equal(fitSkillsToJobV2(CLS, 150, hs).changed, false);
});

test("migração: com a Bênção e sem a Devoção nos slots, a Égide vem com o Corpo Fechado", () => {
  const old = v1(4, ["golpe-sagrado", "escudo-da-fe", "bencao-da-egide"]);
  const hs = migrateSkillsV1(CLS, 150, old, { hands: 1, shield: true })!;
  // O buraco é preenchido com a skill do plano que falta (a Consagração), não com a Devoção.
  assert.deepEqual(hs.slots, [
    "golpe-sagrado",
    "escudo-da-fe",
    "bencao-da-egide",
    "consagracao",
  ]);
  assert.equal(trackBuild(hs, "egide").s, true);
  assert.equal(pointsSpentV2(hs), 149);
});

test("migração: o paladino de escudo que caça sozinho recebe o Juiz de escudo", () => {
  // O kit solo da build antiga: sem a Devoção e sem a Bênção da Égide.
  const slots = [
    "golpe-sagrado",
    "consagracao",
    "escudo-da-fe",
    "imposicao-de-maos",
  ];
  const hs = migrateSkillsV1(CLS, 150, v1(4, slots), {
    hands: 1,
    shield: true,
  })!;
  assert.deepEqual(hs.slots, slots);
  // De escudo o Juiz vai até onde não pede arma de duas mãos: sem o Braço Firme e sem o Castigar
  // os Ímpios, a Marca e o Dia do Juízo não abrem.
  const juiz = trackBuild(hs, "juiz");
  assert.deepEqual(juiz.f, [5, 0, 5, 5]);
  assert.deepEqual(juiz.n, [true, true, false, false]);
  assert.equal(juiz.s, false, "o Cruzado é de duas mãos");
  assert.equal(juiz.final, false);
  // O resto vai para a Égide (com o Corpo Fechado, sem a Devoção no slot) e para o Hospitalário.
  const egide = trackBuild(hs, "egide");
  assert.deepEqual(egide.f, [5, 5, 5, 5]);
  assert.deepEqual(egide.n, [true, false, true, true]);
  assert.equal(egide.s, true);
  assert.equal(pointsSpentV2(hs), 149);
});

test("migração: de duas mãos o paladino recebe o Juiz, sem o Zelo e com a Guarda do Cruzado", () => {
  const old = v1(4, ["golpe-sagrado", "consagracao"]);
  const hs = migrateSkillsV1(CLS, 150, old, { hands: 2, shield: false })!;
  const juiz = trackBuild(hs, "juiz");
  assert.equal(juiz.final, true);
  assert.equal(juiz.s, true);
  assert.equal(juiz.n[0], false, "o Zelo pede arma de uma mão");
  assert.equal(trackBuild(hs, "egide").f[0], 4, "os últimos pontos na Guarda");
  assert.deepEqual(hs.slots.slice(0, 2), ["golpe-sagrado", "consagracao"]);
  assert.equal(hs.slots.length, 4);
  assert.equal(pointsSpentV2(hs), 149);
});

test("migração: a Bênção da Égide desceu de tier e continua no slot", () => {
  // Na build antiga a Bênção da Égide é T3; na nova, T2: o herói de tier 3 não perde o slot.
  const old = v1(3, ["golpe-sagrado", "bencao-da-egide", "imposicao-de-maos"]);
  const hs = migrateSkillsV1(CLS, 50, old, { hands: 1, shield: true })!;
  assert.equal(hs.tier, 3);
  assert.deepEqual(hs.slots.slice(0, 3), [
    "golpe-sagrado",
    "bencao-da-egide",
    "imposicao-de-maos",
  ]);
  assert.equal(fitSkillsToJobV2(CLS, 50, hs).changed, false);
});
