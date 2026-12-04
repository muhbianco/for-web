import assert from "node:assert/strict";
import test from "node:test";

import { fight } from "../../combat/fight.ts";
import type {
  Effect,
  EnemyInput,
  FighterInput,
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
import { referenceBuild } from "../../sim/referenceBuild.ts";
import { SEMPRE } from "../dsl.ts";
import {
  type HeroSkillsV2,
  type TrackBuild,
  emptyTrack,
  freshHeroSkillsV2,
} from "./build.ts";
import { compileBuildV2, compileSkillV2 } from "./compile.ts";
import { KITS_V2 } from "./index.ts";
import { planBuild, planFor } from "./plan.ts";
import {
  type ForkPick,
  type SkillContentV2,
  SIGNATURE_GROUP,
} from "./schema.ts";

/**
 * A ficha do Alquimista (08b), a segunda classe que nasceu na build nova (Fase 5 do rework): os
 * Reagentes, a poção arremessada, o Corroído, o Catalisar e as três trilhas. A prova de que nada é
 * inerte na luta está em `inert.test.ts`; as decisões de número, no D102 (`99-lacunas.md`).
 */

const CLS = "alquimista";
const kit = KITS_V2[CLS]!;
const L = 150;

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
const patch = (hs: HeroSkillsV2) => {
  const p = compileBuildV2(kit, hs, { hands: 1 }, B);
  assert.ok(p.talents, "a build traz talentos");
  return { ...p, talents: p.talents };
};

/** O alquimista de referência do nível (adaga e escudo), com a build dada. */
const alchemist = (hs: HeroSkillsV2): FighterInput =>
  heroFighter(structuredClone(R.referenceBalanceHero(CLS, L)), hs);
/** Um aliado de dano da build antiga. */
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
/** Um chefe que não bate: para ver só o que o alquimista faz. */
const idle = (o: Partial<EnemyInput> = {}): EnemyInput =>
  boss({ autoRaw: 0, ...o });
const run = (party: FighterInput[], foes: EnemyInput[], seconds: number) =>
  fight(party, foes, { maxSeconds: seconds, mode: "esperado" });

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
    [["frasco-de-acido", 2, "exposicao"]],
  );
  assert.deepEqual(
    kit.tracks.map((t) => t.id),
    ["boticario", "corrosivo", "bombardeiro"],
  );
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
  // A trilha Boticário e a build Boticário têm o mesmo id de propósito; o resto não repete.
  assert.equal(new Set(ids).size, ids.length, "ids repetidos na ficha");
  for (const s of kit.skills) {
    assert.equal(s.cls, CLS);
    assert.equal(s.forks.length, 2);
    assert.ok(s.text.length > 0 && s.ai.length > 0, s.id);
  }
});

test("classe: suporte de armadura média; besta, adaga ou cetro; aljava, escudo ou focus", () => {
  const c = CLASSES[CLS];
  assert.equal(c.role, "suporte");
  assert.equal(c.armor, "media");
  assert.deepEqual([...c.weapons], ["besta", "adaga", "cetro"]);
  assert.deepEqual([...c.offhands], ["aljava", "escudo", "focus"]);
  assert.equal(c.referenceWeapon, "adaga");
  assert.equal(c.referenceOffhand, "escudo");
  // As skills dele não são tiros: a aljava vale só no golpe básico.
  assert.ok(!c.shots);
});

test("Mão de Arremesso: com a adaga, o ATQ dele vem da DES e não da FOR", () => {
  assert.equal(CLASSES[CLS].thrown, true);
  assert.ok(kit.passives.some((p) => p.id === "mao-de-arremesso"));
  const base = structuredClone(R.referenceBalanceHero(CLS, L));
  assert.equal(base.equipment.arma?.family, "adaga");
  // Os mesmos pontos trocados de lugar: a DES na FOR e a FOR na DES.
  const swapped = structuredClone(base);
  swapped.attrs = { ...base.attrs, FOR: base.attrs.DES, DES: base.attrs.FOR };
  assert.ok(base.attrs.DES > base.attrs.FOR);
  const hs = build(["fogo-alquimico"]);
  const a = heroFighter(base, hs).stats;
  const b = heroFighter(swapped, hs).stats;
  assert.ok(a.atk > b.atk, `ATQ ${a.atk} contra ${b.atk}`);
  assert.ok(a.skillAtk > b.skillAtk);
});

test("Reagentes: 0 a 6, um a cada 2 golpes básicos, e não se perdem entre as salas", () => {
  const r = kit.resource!;
  assert.equal(r.id, "reagentes");
  assert.equal(r.max, 6);
  assert.equal(r.start, 0);
  assert.equal(r.carryPct, 1);
  near(r.gain.find((g) => g.on === "golpe")!.value * 2, 1, "dois golpes");
  const cost = (id: string) => compiled(id).resourceCost ?? 0;
  assert.deepEqual(
    [
      "fogo-alquimico",
      "tonico",
      "antidoto",
      "frasco-de-acido",
      "catalisar",
      "elixir-de-batalha",
      "transmutacao",
      "grande-obra",
    ].map(cost),
    [1, 0, 1, 2, 2, 3, 0, 0],
  );
});

test("Reagentes pelo tempo da arma: a besta e o cetro enchem a barra no ritmo da adaga (D110)", () => {
  assert.equal(kit.resource!.hitPace, FAMILIES.adaga.aps);
  // Com as Mãos Cheias: o Reagente a mais do crítico vale pelo mesmo tempo.
  const hs = build(["fogo-alquimico"], {
    tree: { bombardeiro: { n: [true, false, false, false] } },
  });
  const perSecond = (family: "adaga" | "besta" | "cetro") => {
    const f = FAMILIES[family];
    const r = compileBuildV2(
      kit,
      hs,
      { hands: f.hands, aps: f.aps },
      B,
    ).resource!;
    const of = (on: string) => r.gain.find((g) => g.on === on)!.value * f.aps;
    return [of("golpe"), of("critico")] as const;
  };
  const [hit, crit] = perSecond("adaga");
  near(hit, 0.5 * FAMILIES.adaga.aps, "adaga: 1 a cada 2 golpes");
  near(crit, FAMILIES.adaga.aps, "adaga: 1 por crítico");
  for (const family of ["besta", "cetro"] as const) {
    const [h, c] = perSecond(family);
    near(h, hit, `${family}: por golpe`);
    near(c, crit, `${family}: por crítico`);
  }
  // Quem compila sem dizer a arma fica com o número da ficha.
  near(
    patch(hs).resource!.gain.find((g) => g.on === "golpe")!.value,
    0.5,
    "sem a arma",
  );
  // Na luta: o mesmo herói e o mesmo tempo. A Grande Explosão esvazia a barra, que nunca para cheia.
  const spender = build(["fogo-alquimico"], {
    tree: { bombardeiro: { final: true } },
  });
  const gained = (weapon: "adaga" | "besta", offhand: "escudo" | "aljava") => {
    const hero = structuredClone(
      R.referenceBalanceHero(CLS, L, { weapon, offhand }),
    );
    const r = run([heroFighter(hero, spender)], [idle()], 180);
    return r.heroes[0]!.resource!.gained;
  };
  const [dagger, crossbow] = [
    gained("adaga", "escudo"),
    gained("besta", "aljava"),
  ];
  assert.ok(dagger > 60, `a adaga enche a barra: ${dagger}`);
  near(crossbow, dagger, "a besta contra a adaga, em 3 minutos", 0.05);
});

test("os inatos: as poções que ele bebe valem +30% e recarregam 50% mais rápido", () => {
  const p = patch(build(["tonico"]));
  assert.equal(p.talents.potionSelf, 0.3);
  assert.equal(p.talents.potionHaste, 0.5);
});

// ------------------------------------------------------------------ o Tônico

test("Tônico: 350% da poção e 4%/s por 6 s, em duas cargas de 6 s; as quatro opções", () => {
  const t = compiled("tonico");
  assert.equal(t.cooldownMs, 6000);
  assert.equal(t.charges, 2);
  const p = effect(t, "pocao");
  assert.equal(p.target, "aliado");
  assert.equal(p.mult, 3.5);
  assert.deepEqual(p.hot, { pctMaxHpPerSec: 0.04, durationMs: 6000 });
  // Nenhuma skill dele cura por MATQ.
  for (const s of kit.skills)
    for (const x of compiled(s.id).effects)
      assert.ok(x.type !== "cura" && x.type !== "hot", `${s.id}: ${x.type}`);
  const at10 = effect(compiled("tonico", 10), "pocao");
  const long = effect(compiled("tonico", 10, ["a", null]), "pocao");
  near(long.hot!.pctMaxHpPerSec / at10.hot!.pctMaxHpPerSec, 7 / 4, "Duradouro");
  const double = effect(compiled("tonico", 10, [null, "a"]), "pocao");
  near(double.mult / at10.mult, 4.5 / 3.5, "Dose Dupla");
  const spray = effect(compiled("tonico", 10, [null, "b"]), "pocao");
  assert.equal(spray.target, "grupo");
  near(spray.mult / at10.mult, 1.5 / 3.5, "Borrifar");
  // A segunda bifurcação só vale do rank 8 em diante.
  assert.equal(effect(compiled("tonico", 7, [null, "b"]), "pocao").target, "aliado");
});

test("Tônico na luta: a poção sai do estoque dele e a vida vai para o aliado", () => {
  const f = alchemist(build(["tonico"]));
  // O chefe bate no caçador (a ameaça do alquimista sem skill de dano é a menor).
  const r = run([f, hunter()], [boss({ autoRaw: HIT * 0.25 })], 40);
  const [alq, cac] = r.heroes;
  assert.ok((alq!.casts.tonico ?? 0) > 0, "o Tônico saiu");
  assert.ok(alq!.healed > 0, "a cura é dele");
  assert.ok(alq!.hpPotions >= alq!.casts.tonico!, "cada Tônico gasta uma poção");
  // O estoque que desce é o do alquimista; o do aliado só desce com o que ele mesmo bebe.
  assert.equal(f.potions.stock - alq!.carry.pots, alq!.potionsUsed);
  assert.equal(cac!.casts.tonico, undefined);
});

test("o Tônico e a Grande Obra são para os outros: sozinho não saem, e a poção arremessada nunca é nele (D110)", () => {
  assert.equal(compiled("tonico").needsAlly, true);
  assert.equal(compiled("grande-obra").needsAlly, true);
  for (const s of kit.skills)
    if (s.id !== "tonico" && s.id !== "grande-obra")
      assert.equal(compiled(s.id).needsAlly, undefined, s.id);
  // Sozinho, apanhando: nenhum dos dois sai, com a IA da ficha ou com "sempre"; ele bebe do cinto.
  const always = { tonico: [SEMPRE], "grande-obra": [SEMPRE] };
  for (const ai of [{}, always]) {
    const hs = { ...build(["tonico", "grande-obra"]), ai };
    const solo = run([alchemist(hs)], [boss()], 60).heroes[0]!;
    assert.equal(solo.casts.tonico, undefined, "sozinho o Tônico não sai");
    assert.equal(solo.casts["grande-obra"], undefined, "nem a Grande Obra");
    assert.ok(solo.potionsUsed > 0, "ele bebe do próprio cinto");
  }
  // Com um aliado, a Grande Obra sai.
  const duo = run(
    [alchemist(build(["grande-obra"])), hunter()],
    [boss({ autoRaw: HIT })],
    60,
  ).heroes[0]!;
  assert.ok((duo.casts["grande-obra"] ?? 0) > 0, "com um aliado ela sai");
  // No grupo, quem apanha é ele (o fogo chama o chefe) e a IA do Tônico é "sempre": o frasco vai
  // no aliado, nunca nele.
  const hs = {
    ...build(["fogo-alquimico", "tonico"], { rank: 10 }),
    ai: { tonico: [SEMPRE] },
  };
  const idleHunter = { ...hunter(), skills: [] };
  const r = fight([alchemist(hs), idleHunter], [boss()], {
    maxSeconds: 40,
    mode: "esperado",
    record: true,
  });
  assert.ok((r.heroes[0]!.casts.tonico ?? 0) > 0, "o Tônico saiu");
  assert.ok(r.heroes[0]!.taken > r.heroes[1]!.taken, "quem apanha é ele");
  const onHim = r
    .frames!.flatMap((f) => f.e)
    .filter((e) => e.k === "magia" && e.s === "tonico" && e.cura && e.b === 0);
  assert.equal(onHim.length, 0, "nenhum Tônico nele mesmo");
});

test("Juramento do Boticário: terceira carga do Tônico, ao preço de metade do dano das skills", () => {
  const p = patch(
    build(["tonico", "frasco-de-acido"], { tree: { boticario: { s: true } } }),
  );
  assert.equal(p.skills.find((s) => s.id === "tonico")!.charges, 3);
  assert.equal(p.talents.throwMana, true);
  assert.equal(p.talents.skillCut, 0.5);
});

// ------------------------------------------------------------------ o Frasco de Ácido

test("Frasco de Ácido: a Exposição de 8% por 20 s e o Corroído; Persistente 6% e Água-Régia 12%", () => {
  const f = compiled("frasco-de-acido");
  const d = effect(f, "debuff");
  assert.equal(d.stat, "danoRecebido");
  assert.equal(d.group, SIGNATURE_GROUP.exposicao);
  assert.equal(d.value, 0.08);
  assert.equal(d.durationMs, 20000);
  const st = effect(f, "estado");
  assert.equal(st.state, "corroido");
  assert.equal(st.durationMs, 20000);
  // A Exposição cresce com o rank na taxa de apoio: as opções se medem contra a base do mesmo rank.
  const at4 = effect(compiled("frasco-de-acido", 4), "debuff").value;
  const keep = compiled("frasco-de-acido", 4, ["a", null]);
  near(effect(keep, "debuff").value / at4, 6 / 8, "Persistente");
  // Dura mais que a recarga do frasco: com ele vivo, a Exposição não cai.
  assert.ok(effect(keep, "debuff").durationMs > keep.cooldownMs);
  const regia = compiled("frasco-de-acido", 4, ["b", null]);
  near(effect(regia, "debuff").value / at4, 12 / 8, "Água-Régia");
  assert.equal(effect(regia, "debuff").durationMs, 8000);
});

test("a Exposição na luta: o aliado causa mais dano no alvo do frasco", () => {
  const dmg = (slots: string[]) =>
    run([alchemist(build(slots)), hunter()], [idle()], 40).heroes[1]!.damage;
  const without = dmg([]);
  const with_ = dmg(["frasco-de-acido"]);
  assert.ok(with_ > without * 1.03, `${with_} contra ${without}`);
  assert.ok(with_ < without * 1.08 + 1, "não passa dos 8%");
});

test("Derreter: no chefe com Carapaça, o frasco a derruba sem quebrar a Postura", () => {
  const armored = () =>
    idle({ posture: { max: 1e9 }, armor: { reduction: 0.3 } });
  const total = (forks: (ForkPick | null)[]) =>
    run(
      [
        alchemist(
          build(["frasco-de-acido"], {
            rank: 10,
            forks: { "frasco-de-acido": forks },
          }),
        ),
        hunter(),
      ],
      [armored()],
      40,
    ).heroes[1]!.damage;
  const kept = total([null, null]);
  const melted = total([null, "b"]);
  // Sem a Carapaça o caçador bate 1/0,7 a mais depois do primeiro frasco.
  assert.ok(melted > kept * 1.25, `${melted} contra ${kept}`);
});

// ------------------------------------------------------------------ o Catalisar

test("Catalisar: cobra na hora 30% do que falta dos DoTs e só sai com DoT no alvo", () => {
  const c = compiled("catalisar");
  assert.equal(effect(c, "catalisar").pct, 0.3);
  assert.deepEqual(content("catalisar").ai, [{ kind: "alvoComDots", min: 1 }]);
  const det = effect(compiled("catalisar", 4, ["a", null]), "catalisar");
  near(det.pct / effect(compiled("catalisar", 4), "catalisar").pct, 2, "Detonar");
  assert.equal(det.consume, true);
  // Sem DoT no alvo ele guarda os Reagentes.
  const dry = run([alchemist(build(["catalisar"]))], [idle()], 40).heroes[0]!;
  assert.equal(dry.casts.catalisar, undefined);
  const fire = run(
    [alchemist(build(["fogo-alquimico"]))],
    [idle()],
    40,
  ).heroes[0]!;
  const both = run(
    [alchemist(build(["fogo-alquimico", "catalisar"]))],
    [idle()],
    40,
  ).heroes[0]!;
  assert.ok((both.casts.catalisar ?? 0) > 0, "com a queimadura no alvo ele sai");
  assert.ok(both.damage > fire.damage, "e o dano sobe");
});

test("Catalisar cobra o DoT dos aliados também", () => {
  // O caçador da build antiga não põe DoT; o Fogo Alquímico fica fora do slot: sem aliado com DoT
  // o Catalisar não sai, com um assassino de veneno ele sai.
  const slots = ["catalisar"];
  const poisoner = limitFighter("assassino", L, { plan: "envenenador" }, B);
  const r = run([alchemist(build(slots)), poisoner], [idle()], 40);
  assert.ok((r.heroes[0]!.casts.catalisar ?? 0) > 0);
  assert.ok(r.heroes[0]!.damage > 0, "o dano cobrado é dele");
});

test("Solvente Universal: na quebra da Postura o Catalisar fica pronto e sai de graça", () => {
  const slots = ["fogo-alquimico", "catalisar"];
  const go = (final: boolean) =>
    run(
      [alchemist(build(slots, { tree: { corrosivo: { final } } })), hunter()],
      [idle({ posture: { max: 30 } })],
      60,
    );
  const base = go(false);
  const free = go(true);
  assert.ok((base.breaks ?? 0) > 0, "a Postura quebra");
  const casts = (r: typeof base) => r.heroes[0]!.casts.catalisar ?? 0;
  assert.ok(casts(free) > casts(base), `${casts(free)} contra ${casts(base)}`);
  const s = patch(build(slots, { tree: { corrosivo: { final: true } } })).skills;
  assert.deepEqual(s.find((x) => x.id === "catalisar")!.vulnerable, {
    ready: true,
    free: true,
  });
});

// ------------------------------------------------------------------ as trilhas

test("Mistura: o Fogo Alquímico passa o Corroído e a Exposição para os outros inimigos", () => {
  const HP = 1e8;
  const pack = () =>
    Array.from({ length: 3 }, () => ({
      archetype: "lacaio" as const,
      level: L,
      hp: HP,
      autoRaw: 0,
      attacksPerSecond: 1,
    }));
  const slots = ["frasco-de-acido", "fogo-alquimico"];
  /** O dano que o segundo inimigo (que o frasco não acertou) sofreu. */
  const second = (mix: boolean) =>
    (1 -
      run(
        [
          alchemist(
            build(slots, {
              tree: { corrosivo: { n: [false, false, mix, false] } },
            }),
          ),
        ],
        pack(),
        40,
      ).enemiesLeft[1]!) *
    HP;
  assert.equal(kit.tracks[1]!.notables[2]!.id, "mistura");
  const [plain, mixed] = [second(false), second(true)];
  assert.ok(plain > 0, "o Fogo Alquímico acerta o segundo");
  assert.ok(mixed > plain * 1.03, `${mixed} contra ${plain}`);
  assert.ok(mixed < plain * 1.08 + 1, "não passa dos 8% da Exposição");
});

test("Pirotécnico e Grande Explosão: a área a mais, o preço nos frascos de apoio e o gasto total", () => {
  const p = patch(
    build(["fogo-alquimico", "tonico", "antidoto", "elixir-de-batalha"], {
      tree: { bombardeiro: { s: true, final: true } },
    }),
  );
  near(p.talents.areaBonus ?? 0, 0.3, "área");
  assert.deepEqual(p.talents.fireLeech, { ofDamage: 0.05, perSecond: 0.01 });
  // O preço novo (D110): as poções que ele bebe perdem os +30%; a recarga mais rápida fica.
  near(p.talents.potionSelf ?? 0, 0, "poção bebida");
  assert.equal(p.talents.potionHaste, 0.5);
  const cost = (id: string) =>
    p.skills.find((s) => s.id === id)!.resourceCost ?? 0;
  assert.deepEqual(
    ["tonico", "antidoto", "elixir-de-batalha"].map(cost),
    [2, 2, 6],
  );
  assert.deepEqual(p.talents.fullDump, {
    skill: "fogo-alquimico",
    perPoint: 0.4,
  });
});

test("Pirotécnico: o fogo devolve vida até 1% da vida máxima por segundo, com o balde de 3 s (D110)", () => {
  const hs = build(["fogo-alquimico"], {
    rank: 10,
    tree: { bombardeiro: { s: true } },
  });
  const f = alchemist(hs);
  // Sala cheia de sacos de pancada que batem pouco: o fogo em área devolveria muito mais que o teto.
  const foes = Array.from({ length: 6 }, () => boss({ autoRaw: HIT * 0.05 }));
  const seconds = 60;
  const r = fight([f], foes, {
    maxSeconds: seconds,
    mode: "esperado",
    record: true,
  });
  const events = r.frames!.flatMap((x) => x.e);
  const fire = events
    .filter(
      (e) =>
        e.k === "magia" &&
        e.cura &&
        e.b === 0 &&
        e.s.startsWith("fogo-alquimico"),
    )
    .reduce((a, e) => a + ("v" in e ? e.v : 0), 0);
  const dealt = events
    .filter(
      (e) =>
        e.k === "magia" &&
        !e.cura &&
        e.a === 0 &&
        e.s.startsWith("fogo-alquimico"),
    )
    .reduce((a, e) => a + ("v" in e ? e.v : 0), 0);
  const cap = 0.01 * f.stats.hp * (seconds + B.cfg.gearLeech.bucketSeconds);
  assert.ok(fire > 0, "o fogo devolve vida");
  assert.ok(dealt * 0.05 > cap * 1.5, "sem o teto, os 5% dariam bem mais");
  assert.ok(fire <= cap + 1, `${fire} contra o teto ${cap}`);
  assert.ok(fire > cap * 0.5, `o teto é aproveitado: ${fire} de ${cap}`);
});

/** O dano contínuo que cada herói causou, pelos quadros da luta. */
const dotsBy = (party: FighterInput[], seconds = 90): number[] => {
  const r = fight(party, [idle()], {
    maxSeconds: seconds,
    mode: "esperado",
    record: true,
  });
  const out = party.map(() => 0);
  for (const f of r.frames!)
    for (const e of f.e)
      if (e.k === "magia" && e.dt && !e.cura && e.a < party.length)
        out[e.a]! += e.v;
  return out;
};
/** Um aliado que vive de dano contínuo: o assassino da build de grupo. */
const poisoner = (): FighterInput => {
  const b = referenceBuild("assassino", L, "grupo");
  return heroFighter(b.hero, b.skills);
};

test("Acelerar: os DoTs dele valem o dobro e os dos aliados, +25% (D110)", () => {
  const a = effect(compiled("catalisar", 4, ["b", null]), "catalisar").accel!;
  assert.equal(a.ms, 6000);
  assert.equal(a.allies, 0.25);
  // O dobro, mais o que o rank dá (a taxa de apoio).
  assert.ok(a.mult > 2 && a.mult < 2.2, `× ${a.mult}`);
  const slots = ["fogo-alquimico", "catalisar"];
  const plain = build(["fogo-alquimico"], { rank: 4 });
  const fast = build(slots, { rank: 4, forks: { catalisar: ["b", null] } });
  const [ownBefore, allyBefore] = dotsBy([alchemist(plain), poisoner()]);
  const [ownAfter, allyAfter] = dotsBy([alchemist(fast), poisoner()]);
  assert.ok(allyBefore! > 0, "o aliado tem dano contínuo");
  // 6 s a cada 15 s: o dobro nos dele é perto de +40% no total; +25% nos do aliado, de +10%.
  // Com o bônus inteiro no aliado (antes do D110) os dois subiam igual.
  const own = ownAfter! / ownBefore!;
  const ally = allyAfter! / allyBefore!;
  assert.ok(own > 1.3, `os DoTs dele: ×${own}`);
  assert.ok(ally > 1.02 && ally < 1.2, `os do aliado: ×${ally}`);
  assert.ok(own > ally + 0.15, `dele ×${own}, do aliado ×${ally}`);
});

test("Grande Explosão: detona os DoTs dele e deixa os dos aliados (D110)", () => {
  const slots = ["fogo-alquimico"];
  const plain = build(slots, { rank: 10 });
  const blast = build(slots, {
    rank: 10,
    tree: { bombardeiro: { final: true } },
  });
  const [, allyBefore] = dotsBy([alchemist(plain), poisoner()]);
  const [, allyAfter] = dotsBy([alchemist(blast), poisoner()]);
  // O veneno do aliado rende o mesmo com a Grande Explosão ao lado: ela não o encerra.
  near(allyAfter!, allyBefore!, "o dano contínuo do aliado", 0.02);
});

test("Toxicologia: o Tônico e o Antídoto não saem, mesmo num slot", () => {
  const hs = build(["tonico", "antidoto", "frasco-de-acido"], {
    tree: { corrosivo: { s: true } },
  });
  const r = run([alchemist(hs), hunter()], [boss({ autoRaw: HIT * 0.25 })], 40);
  assert.equal(r.heroes[0]!.casts.tonico, undefined);
  assert.equal(r.heroes[0]!.casts.antidoto, undefined);
  assert.ok((r.heroes[0]!.casts["frasco-de-acido"] ?? 0) > 0);
});

test("Destilar: a cada 10 Reagentes gastos, uma poção de vida não sai do estoque", () => {
  assert.deepEqual(
    patch(build(["tonico"], { tree: { boticario: { n: [false, false, true, false] } } }))
      .talents.distill,
    { every: 10 },
  );
});

// ------------------------------------------------------------------ as builds

test("builds recomendadas: as três montam, e a empunhadura e os slots escolhem a build", () => {
  for (const plan of kit.plans) {
    const hs = planBuild(CLS, 150, plan);
    assert.deepEqual(hs.slots, plan.slots, plan.id);
    for (const id of plan.slots)
      assert.deepEqual(hs.forks[id], plan.forks[id], `${plan.id}: ${id}`);
  }
  assert.deepEqual(
    kit.plans.map((p) => [p.id, p.wield, p.family]),
    [
      ["boticario", "escudo", "adaga"],
      ["corrosivo", "duasMaos", "besta"],
      ["bombardeiro-solo", "escudo", "adaga"],
    ],
  );
  assert.equal(kit.solo, "bombardeiro-solo");
  const shield = (slots: string[]) =>
    planFor(kit, { hands: 1, shield: true }, slots).id;
  assert.equal(shield(["tonico", "frasco-de-acido", "antidoto"]), "boticario");
  assert.equal(
    shield(["fogo-alquimico", "catalisar", "frasco-de-acido", "tonico"]),
    "bombardeiro-solo",
  );
  assert.equal(
    planFor(kit, { hands: 2, shield: false }, ["frasco-de-acido", "catalisar"])
      .id,
    "corrosivo",
  );
});

// ------------------------------------------------------------------ no mundo das sete

// O mundo é calibrado com as sete classes do lançamento (D102: o Alquimista nasceu fora das âncoras
// e dos grupos de calibragem). Estas travas dizem onde ele cabe nesse mundo: o Boticário no lugar
// do curandeiro e o Corrosivo como segundo suporte. O que ele não segura está no D102 (o trio de
// farm com mago abaixo do nível 290 e a Região 100 com mago e assassino).
const closest = (kind: "masmorra" | "regional", level: number) =>
  DUNGEONS.filter((d) => d.kind === kind).reduce((a, b) =>
    Math.abs(b.level - level) < Math.abs(a.level - level) ? b : a,
  );
const wins = (
  kind: "masmorra" | "regional",
  level: number,
  party: [ClassId, string?][],
) => {
  const d = closest(kind, level);
  const fs = party.map(([c, plan]) =>
    limitFighter(c, d.level, plan ? { plan } : {}, B),
  );
  const r = simulateRun(d, fs, { mode: "esperado" });
  return { won: r.outcome === "vitoria", deaths: r.heroes.filter((h) => !h.alive).length };
};

test("o Boticário de suporte único: o grupo de 5 no limite vence as Masmorras 70, 150, 290 e 490 sem mortes", () => {
  for (const lv of [70, 150, 290, 490]) {
    const r = wins("masmorra", lv, [
      ["guerreiro"],
      ["alquimista"],
      ["mago"],
      ["cacador"],
      ["assassino"],
    ]);
    assert.ok(r.won, `Masmorra ${lv}`);
    assert.equal(r.deaths, 0, `Masmorra ${lv}: mortes`);
  }
});

test("o Corrosivo de segundo suporte: o grupo de 5 no limite vence as Masmorras 150, 290 e 490", () => {
  for (const lv of [150, 290, 490])
    assert.ok(
      wins("masmorra", lv, [
        ["guerreiro"],
        ["padre"],
        ["alquimista", "corrosivo"],
        ["cacador"],
        ["assassino"],
      ]).won,
      `Masmorra ${lv}`,
    );
});

test("o Alquimista na Região: o Boticário de suporte único vence a 300 e a 500; o Corrosivo, com o padre, a 100, a 300 e a 500", () => {
  for (const lv of [300, 500])
    assert.ok(
      wins("regional", lv, [
        ["guerreiro"],
        ["alquimista"],
        ["mago"],
        ["assassino"],
      ]).won,
      `Região ${lv} com o Boticário`,
    );
  for (const lv of [100, 300, 500])
    assert.ok(
      wins("regional", lv, [
        ["guerreiro"],
        ["padre"],
        ["alquimista", "corrosivo"],
        ["assassino"],
      ]).won,
      `Região ${lv} com o Corrosivo`,
    );
});
