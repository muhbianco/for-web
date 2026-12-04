import assert from "node:assert/strict";
import test from "node:test";

import {
  type ClassId,
  type FamilyId,
  AFFIXES,
  CLASSES,
  CLASS_IDS,
  FAMILIES,
} from "../content.ts";
import type { BalanceHero } from "../equipment.ts";
import { heroFighter } from "../fighter.ts";
import { balance as B } from "../formulas.ts";
import { itemTooltip } from "../items/view.ts";
import { reference as R } from "../reference.ts";
import { referenceSkills } from "../sim/encounters.ts";
import { referenceBuild } from "../sim/referenceBuild.ts";
import { fight } from "./fight.ts";
import type { EnemyInput, FighterInput, SkillDef } from "./types.ts";

/**
 * Conteúdo declarado que o motor tem de aplicar (02/12/2026). Até o motor 28 o machado (+10% em
 * skills de área), o martelo (5% de atordoar) e o afixo "Resistência a efeitos" estavam só no
 * conteúdo: o item dizia o número e a luta não mudava. Os dois últimos testes são a guarda: um
 * especial de arma, um traço de classe ou um afixo novo que ninguém lê quebra aqui.
 */

const L = 150;

function heroOf(cls: ClassId, patch?: (h: BalanceHero) => void): BalanceHero {
  const h = structuredClone(R.referenceBalanceHero(cls, L));
  patch?.(h);
  return h;
}

/** A arma do herói trocada de família (a de 2 mãos sai sem a mão secundária). */
const wield = (family: FamilyId) => (h: BalanceHero) => {
  h.equipment.arma = { ...h.equipment.arma!, family };
  if (FAMILIES[family].hands === 2 || FAMILIES[family].kind !== "melee")
    delete h.equipment.secundaria;
};

function fighterOf(hero: BalanceHero, skills: SkillDef[] = []): FighterInput {
  const ref = R.referenceHero(hero.cls, hero.level);
  const hs = referenceSkills(hero.cls, ref.tier, ref.job, false);
  return { ...heroFighter(hero, hs), skills };
}

const skill = (id: string, effects: SkillDef["effects"]): SkillDef => ({
  id,
  name: id,
  cooldownMs: 2000,
  manaPct: 0,
  condition: { kind: "sempre" },
  effects,
});
const AREA_HIT = skill("area", [
  { type: "dano", parts: [{ element: "fisico", coef: 1 }], targets: "area" },
]);
const AREA_DOT = skill("nuvem", [
  {
    type: "dot",
    element: "fisico",
    coefPerSec: 0.3,
    durationMs: 2000,
    targets: "area",
  },
]);
const SINGLE_HIT = skill("alvo", [
  { type: "dano", parts: [{ element: "fisico", coef: 1 }] },
]);

const foe = (
  archetype: EnemyInput["archetype"],
  extra: Partial<EnemyInput> = {},
): EnemyInput => ({
  archetype,
  level: L,
  hp: 1e15,
  autoRaw: 0,
  attacksPerSecond: 1,
  ...extra,
});

const run = (
  f: FighterInput,
  enemies: EnemyInput[],
  maxSeconds = 60,
  random?: { next(): number },
) =>
  fight([f], enemies, {
    maxSeconds,
    mode: random ? "aleatorio" : "esperado",
    record: true,
    ...(random ? { random } : {}),
  });

/** Dano das skills (o total menos o do ataque básico). */
const skillDamage = (f: FighterInput, enemies: EnemyInput[]) => {
  const r = run(f, enemies).heroes[0]!;
  return { skill: r.damage - r.autoDamage, auto: r.autoDamage };
};

function seeded(seed: number) {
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
}

const near = (a: number, b: number, tol: number, msg: string) =>
  assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} (esperado ${b} ± ${tol})`);

test("machado (§9.2): +10% no dano das skills de área, golpe e DoT; nada no alvo único nem no ataque básico", () => {
  const axe = heroOf("guerreiro", wield("machado"));
  const trio = [foe("lacaio"), foe("lacaio"), foe("elite")];
  for (const [s, bonus] of [
    [AREA_HIT, 0.1],
    [AREA_DOT, 0.1],
    [SINGLE_HIT, 0],
  ] as const) {
    const on = fighterOf(axe, [s]);
    assert.equal(on.areaBonus, FAMILIES.machado.aoeBonus);
    const off: FighterInput = { ...on, areaBonus: 0 };
    const a = skillDamage(on, trio);
    const b = skillDamage(off, trio);
    assert.ok(b.skill > 0, `${s.id}: a skill não saiu`);
    near(a.skill / b.skill, 1 + bonus, 1e-9, `${s.id}: dano da skill`);
    near(a.auto / b.auto, 1, 1e-9, `${s.id}: ataque básico`);
  }
  // Outra arma de 2 mãos não leva o bônus.
  assert.equal(fighterOf(heroOf("guerreiro", wield("lanca"))).areaBonus, undefined);
});

/** Segundos em que o inimigo `i` aparece atordoado, e os golpes que ele deu. */
function stunOf(r: ReturnType<typeof run>, i = 0) {
  let stunned = 0;
  let blows = 0;
  for (const f of r.frames ?? []) {
    if (f.u?.x[i]?.some((s) => s.k === "atordoado")) stunned++;
    blows += f.e.filter((e) => e.k === "golpe" && e.a === 100 + i).length;
  }
  return { stunned, blows };
}

test("martelo (§9.2): cada golpe físico que acerta tem 5% de atordoar lacaio e elite por 1 s; chefe nunca", () => {
  const hammer = fighterOf(heroOf("guerreiro", wield("martelo")));
  assert.deepEqual(hammer.weaponStun, { chance: 0.05, durationMs: 1000 });
  const sword = fighterOf(heroOf("guerreiro"));
  assert.equal(sword.weaponStun, undefined);

  const hits = { autoRaw: 50 };
  for (const arch of ["lacaio", "elite"] as const) {
    const on = stunOf(run(hammer, [foe(arch, hits)], 120));
    const off = stunOf(run({ ...hammer, weaponStun: undefined }, [foe(arch, hits)], 120));
    assert.ok(on.stunned >= 3, `${arch}: ${on.stunned} s atordoado em 120 s`);
    assert.equal(off.stunned, 0, `${arch}: atordoou sem o especial`);
    assert.ok(on.blows < off.blows, `${arch}: bateu ${on.blows} vezes, ${off.blows} sem o atordoar`);
  }
  for (const arch of ["chefeMenor", "chefe", "regional"] as const)
    assert.equal(stunOf(run(hammer, [foe(arch, hits)], 120)).stunned, 0, `${arch} atordoado`);
  assert.equal(stunOf(run(sword, [foe("lacaio", hits)], 120)).stunned, 0, "a espada atordoou");

  // No sorteio, a taxa fica em volta dos 5% dos ataques básicos que acertam.
  const r = run(hammer, [foe("lacaio")], 1200, seeded(11));
  const autos = r.heroes[0]!.autos;
  const rate = stunOf(r).stunned / autos;
  assert.ok(rate > 0.02 && rate < 0.08, `taxa ${rate.toFixed(3)} em ${autos} ataques`);
});

test("martelo: golpe de skill física também rola o atordoar (4 golpes numa volta do esperado); skill sem parte física não", () => {
  const hero = heroOf("guerreiro", wield("martelo"));
  const many = skill("rajada", [
    { type: "dano", parts: [{ element: "fisico", coef: 0.2 }], hits: 4 },
  ]);
  const holy = skill("luz", [
    { type: "dano", parts: [{ element: "sagrado", coef: 0.8 }], hits: 4 },
  ]);
  const base = stunOf(run(fighterOf(hero), [foe("lacaio")], 120)).stunned;
  const withMany = stunOf(run(fighterOf(hero, [many]), [foe("lacaio")], 120)).stunned;
  const withHoly = stunOf(run(fighterOf(hero, [holy]), [foe("lacaio")], 120)).stunned;
  assert.ok(withMany >= base + 5, `skill física: ${withMany} s contra ${base} s só de ataque básico`);
  assert.ok(Math.abs(withHoly - base) <= 1, `skill sagrada: ${withHoly} s contra ${base} s`);
});

/** Segundos em que o herói aparece com o efeito `s`. */
const secondsWith = (r: ReturnType<typeof run>, s: string) =>
  (r.frames ?? []).filter((f) => f.u?.h[0]?.some((x) => x.s === s)).length;

test("afixo Resistência a efeitos (§9.5): a Maldição e o Drenar Mana do chefe duram menos; a soma para no teto", () => {
  const jewel = (value: number) => (h: BalanceHero) => {
    for (const slot of ["colar", "anel"] as const) {
      const item = h.equipment[slot]!;
      item.affixes = [...item.affixes, { id: "effectResPct", value }];
    }
  };
  const plain = fighterOf(heroOf("mago"));
  const resist = fighterOf(heroOf("mago", jewel(0.1)));
  assert.equal(plain.effectRes, undefined);
  near(resist.effectRes ?? 0, 0.2, 1e-12, "colar + anel");
  assert.equal(fighterOf(heroOf("mago", jewel(0.4))).effectRes, B.cfg.items.effectResCap);

  const boss = foe("chefe", {
    curse: { everySeconds: 20, maxSeconds: 10, pctPerSecond: 0.001 },
    manaDrain: { everySeconds: 25, pctPerSecond: 0.001, durationSeconds: 5 },
  });
  const a = run(plain, [boss], 59);
  const b = run(resist, [boss], 59);
  for (const [s, full] of [
    ["maldicao", 20],
    ["drenar", 10],
  ] as const) {
    near(secondsWith(a, s), full, 1, `${s} sem o afixo`);
    near(secondsWith(b, s), full * 0.8, 1, `${s} com 20%`);
    assert.ok(secondsWith(b, s) < secondsWith(a, s), `${s} não encurtou`);
  }
  // Menos tempo, menos dano: a Maldição tira na mesma proporção.
  const cursed = (r: ReturnType<typeof run>) =>
    (r.frames ?? [])
      .flatMap((f) => f.e)
      .reduce((n, e) => n + (e.k === "magia" && e.s === "maldicao" ? e.v : 0), 0);
  assert.ok(cursed(a) > 0, "a Maldição não tirou vida");
  near(cursed(b) / cursed(a), 0.8, 0.06, "dano da Maldição com 20%");
});

test("a dica do item diz o especial da arma e o que a Resistência a efeitos faz", () => {
  const weapon = (family: FamilyId) =>
    itemTooltip({ ...heroOf("guerreiro").equipment.arma!, family }).kind;
  assert.match(weapon("machado"), /\+10% de dano nas skills de área/);
  assert.match(weapon("martelo"), /5% de chance de atordoar lacaio ou elite por 1 s/);
  assert.match(weapon("lanca"), /ignora 10% da defesa/);
  assert.match(weapon("besta"), /ignora 15% da defesa/);
  assert.match(weapon("katar"), /nota de crítico ×2/);
  assert.match(weapon("cetro"), /−5% de recarga/);
  assert.match(weapon("maca"), /\+5% de cura causada/);
  assert.match(weapon("adaga"), /\+5% de multiplicador crítico/);
  // D79: toda família tem a sua identidade; a espada, que não tinha especial nenhum, ganhou o Aparar.
  assert.match(
    weapon("espada"),
    /^Espada \(1 mão, 0,95 ataques\/s, escala FOR\) · Aparar: \+5% de bloqueio/,
  );
  const ring = itemTooltip({
    ...heroOf("mago").equipment.anel!,
    affixes: [{ id: "effectResPct", value: 0.08 }],
  });
  assert.match(ring.affixes[0]!.text, /^\+8,0% Resistência a efeitos: .*duram menos$/);
});

// ------------------------------------------------------------------ guarda

/** O lutador com as skills de referência compiladas (o que a corrida de verdade usa). */
function wholeFighter(hero: BalanceHero): FighterInput {
  const ref = R.referenceHero(hero.cls, hero.level);
  return heroFighter(hero, referenceSkills(hero.cls, ref.tier, ref.job, false));
}

/** O lutador como texto: derivados e tudo o que o motor lê dele (menos as skills). */
const fingerprint = (f: FighterInput) => JSON.stringify({ ...f, skills: [] });

test("guarda: todo especial de família de arma declarado chega ao lutador", () => {
  const SPECIALS = [
    "penetration",
    "aoeBonus",
    "stunChance",
    "healBonus",
    "critMultBonus",
    "critRatingMult",
    "cooldownCut",
  ] as const;
  for (const [id, fam] of Object.entries(FAMILIES) as [FamilyId, (typeof FAMILIES)[FamilyId]][])
    for (const field of SPECIALS) {
      const value = fam[field];
      if (value === undefined) continue;
      const cls = CLASS_IDS.find((c) => CLASSES[c].weapons.includes(id))!;
      const hero = heroOf(cls, wield(id));
      const on = fingerprint(fighterOf(hero));
      try {
        fam[field] = undefined;
        assert.notEqual(fingerprint(fighterOf(hero)), on, `${id}.${field} não muda o lutador`);
      } finally {
        fam[field] = value;
      }
    }
});

test("guarda: todo traço de classe e todo afixo chega ao lutador", () => {
  for (const cls of CLASS_IDS) {
    const trait = CLASSES[cls].trait as Record<string, unknown>;
    for (const [field, value] of Object.entries(trait)) {
      if (typeof value !== "number") continue;
      // Desde a D75 não há exceção: o acúmulo do Ciclo da Vida entra nas skills compiladas (por isso
      // a digital aqui é a do lutador inteiro). O traço do mago é o Véu de Mana (D76): a fração e o
      // piso de mana vão no lutador.
      const whole = () => JSON.stringify(wholeFighter(heroOf(cls)));
      const on = whole();
      try {
        trait[field] = 0;
        assert.notEqual(whole(), on, `${cls}.${field} não muda o lutador`);
      } finally {
        trait[field] = value;
      }
    }
  }
  // Com a build nova (a que o jogo usa desde a Fase 3): o afixo de Ganho de recurso (Fase 6) só
  // tem o que mudar no herói que tem recurso de classe, e a build antiga não tem.
  const built = (h: BalanceHero) =>
    heroFighter(h, referenceBuild(h.cls, h.level, "grupo").skills);
  const base = fingerprint(built(heroOf("guerreiro")));
  for (const def of Object.values(AFFIXES)) {
    const hero = heroOf("guerreiro", (h) => {
      // A referência já veste afixos: soma por cima (o herói é uma cópia).
      const item = h.equipment[def.slots.find((s) => h.equipment[s])!]!;
      item.affixes = [...item.affixes, { id: def.id, value: def.max ?? 10 }];
    });
    assert.notEqual(fingerprint(built(hero)), base, `afixo ${def.id} não muda o lutador`);
  }
});
