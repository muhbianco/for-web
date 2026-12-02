import assert from "node:assert/strict";
import test from "node:test";

import {
  type ClassId,
  type FamilyId,
  CLASSES,
  CLASS_IDS,
  FAMILIES,
} from "../content.ts";
import { type BalanceHero, heroDerived } from "../equipment.ts";
import { heroFighter } from "../fighter.ts";
import { balance as B } from "../formulas.ts";
import { familySpecialText, itemTooltip } from "../items/view.ts";
import { reference as R } from "../reference.ts";
import { referenceSkills } from "../sim/encounters.ts";
import { fight } from "./fight.ts";
import {
  type EnemyInput,
  type FighterInput,
  type SkillDef,
  type WeaponIdentity,
  FOE_BASE,
} from "./types.ts";

/**
 * D79 (Fase 2 do rework): a arma passa a importar. A skill física lê o fator da empunhadura e não o
 * Golpe da família, e cada família tem uma coisa que só ela faz. Cada teste liga e desliga uma
 * identidade no mesmo lutador e confere o que muda na luta, no modo esperado.
 */

const L = 150;

function heroOf(cls: ClassId, patch?: (h: BalanceHero) => void): BalanceHero {
  const h = structuredClone(R.referenceBalanceHero(cls, L));
  patch?.(h);
  return h;
}

/** A arma do herói trocada de família (a de 2 mãos e a de distância saem sem a mão secundária). */
const wield = (family: FamilyId) => (h: BalanceHero) => {
  h.equipment.arma = { ...h.equipment.arma!, family };
  if (FAMILIES[family].hands === 2 || FAMILIES[family].kind !== "melee")
    delete h.equipment.secundaria;
};

/** A mão secundária do herói (com o item da arma como molde: mesmo nível e raridade). */
const offhand =
  (kind: "punhal" | "aljava" | "escudo" | "focus") => (h: BalanceHero) => {
    const a = h.equipment.arma!;
    h.equipment.secundaria = {
      slot: "secundaria",
      offhand: kind,
      ilvl: a.ilvl,
      rarity: a.rarity,
      refine: 0,
      affixes: [],
    };
  };

function fighterOf(hero: BalanceHero, skills: SkillDef[] = []): FighterInput {
  const ref = R.referenceHero(hero.cls, hero.level);
  const hs = referenceSkills(hero.cls, ref.tier, ref.job, false);
  return { ...heroFighter(hero, hs), skills };
}

/** O mesmo lutador sem uma das identidades da arma. */
const without = (f: FighterInput, key: keyof WeaponIdentity): FighterInput => {
  const weapon = { ...f.weapon };
  delete weapon[key];
  return { ...f, weapon };
};

const skill = (
  id: string,
  effects: SkillDef["effects"],
  extra: Partial<SkillDef> = {},
): SkillDef => ({
  id,
  name: id,
  cooldownMs: 2000,
  manaPct: 0,
  condition: { kind: "sempre" },
  effects,
  ...extra,
});
const hit = (element: "fisico" | "magico" | "sagrado", hits = 1) =>
  skill("golpe", [
    {
      type: "dano",
      parts: [{ element, coef: 1 }],
      ...(hits > 1 ? { hits } : {}),
    },
  ]);

const foe = (extra: Partial<EnemyInput> = {}): EnemyInput => ({
  archetype: "chefe",
  level: L,
  hp: 1e12,
  autoRaw: 0,
  attacksPerSecond: 1,
  ...extra,
});

const run = (
  f: FighterInput,
  enemies: EnemyInput[] = [foe()],
  maxSeconds = 60,
) => fight([f], enemies, { maxSeconds, mode: "esperado", record: true });

const hero = (r: ReturnType<typeof run>) => r.heroes[0]!;
/** Dano das skills (o total menos o do ataque básico). */
const skillDamage = (r: ReturnType<typeof run>) =>
  hero(r).damage - hero(r).autoDamage;
/** O que o herói tirou do inimigo `i`, pelos quadros gravados. */
const damageOn = (r: ReturnType<typeof run>, i: number) =>
  (r.frames ?? [])
    .flatMap((f) => f.e)
    .reduce(
      (n, e) =>
        n +
        ((e.k === "golpe" || e.k === "magia") &&
        e.a === 0 &&
        e.b === FOE_BASE + i &&
        !("cura" in e && e.cura)
          ? e.v
          : 0),
      0,
    );

const near = (actual: number, expected: number, tol: number, what: string) =>
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${what}: ${actual.toFixed(4)} contra ${expected} (±${tol})`,
  );

// ------------------------------------------------------------------ fator de skill

test("D79: a skill física lê a empunhadura, não o Golpe da família", () => {
  const stats = (cls: ClassId, family: FamilyId) =>
    heroDerived(heroOf(cls, wield(family)));
  // Duas mãos: o martelo bate mais forte e mais devagar no golpe básico; na skill, igual ao machado.
  const axe = stats("guerreiro", "machado");
  const hammer = stats("guerreiro", "martelo");
  assert.ok(hammer.atk > axe.atk, "o Golpe do martelo é maior");
  near(hammer.skillAtk / axe.skillAtk, 1, 1e-9, "ATQ de skill de duas mãos");
  // Uma mão: espada e maça empatam na skill; duas mãos valem mais que uma.
  const sword = stats("guerreiro", "espada");
  const mace = stats("paladino", "maca");
  const swordPal = stats("paladino", "espada");
  near(mace.skillAtk / swordPal.skillAtk, 1, 1e-9, "ATQ de skill de uma mão");
  assert.ok(axe.skillAtk > sword.skillAtk, "duas mãos valem mais na skill");
  // Na luta: a mesma skill física tira o mesmo com machado e com martelo (alvo único, sem área).
  const dmg = (family: FamilyId) =>
    skillDamage(
      run(fighterOf(heroOf("guerreiro", wield(family)), [hit("fisico")])),
    );
  near(
    dmg("martelo") / dmg("machado"),
    1,
    1e-6,
    "skill física, martelo × machado",
  );
  // Arma mágica segue com o ATQ dela na skill física: o que ela dá é MATQ.
  const staff = stats("mago", "cajado");
  near(staff.skillAtk / staff.atk, 1, 1e-9, "cajado: um ATQ só");
});

test("D79: arco e besta só têm o fator de distância (e a aljava na skill) com quem atira", () => {
  const stats = (cls: ClassId, quiver: boolean) =>
    heroDerived(
      heroOf(cls, (h) => {
        wield("arco")(h);
        if (quiver) offhand("aljava")(h);
      }),
    );
  const items = B.cfg.items;
  // Caçador: a aljava vale no golpe básico e na skill.
  assert.ok(stats("cacador", true).atk > stats("cacador", false).atk);
  assert.ok(stats("cacador", true).skillAtk > stats("cacador", false).skillAtk);
  // Assassino: a aljava vale no tiro básico; a skill dele não é tiro.
  assert.ok(stats("assassino", true).atk > stats("assassino", false).atk);
  assert.equal(
    stats("assassino", true).skillAtk,
    stats("assassino", false).skillAtk,
  );
  assert.equal(
    B.wieldFactor(FAMILIES.arco, "aljava", false),
    items.wield.oneHanded,
  );
  near(
    B.wieldFactor(FAMILIES.arco, "aljava", true),
    items.wield.ranged * (1 + items.quiverAtk),
    1e-12,
    "fator do Caçador com aljava",
  );
  assert.equal(CLASSES.cacador.shots, true);
  for (const c of CLASS_IDS)
    if (c !== "cacador")
      assert.ok(!CLASSES[c].shots, `${c} não atira nas skills`);
});

// ------------------------------------------------------------------ identidades

test("D79 espada, Aparar: bloqueia mais, com ou sem escudo, e revida quando bloqueia", () => {
  const hitter = [foe({ autoRaw: 50 })];
  // Sem escudo, só a espada bloqueia.
  const bare = fighterOf(
    heroOf("guerreiro", (h) => delete h.equipment.secundaria),
  );
  assert.equal(bare.stats.block, 0);
  const on = run(bare, hitter);
  const off = run(without(bare, "parry"), hitter);
  assert.equal(hero(off).blocks, 0);
  near(
    hero(on).blocks / 60,
    FAMILIES.espada.parry!.block,
    0.01,
    "bloqueios por golpe",
  );
  assert.ok(hero(on).autoDamage > hero(off).autoDamage, "o revide não bateu");
  assert.ok(hero(on).taken < hero(off).taken, "bloquear não tirou dano");
  // Com escudo, a espada soma ao bloqueio do escudo e do traço.
  const shield = fighterOf(heroOf("guerreiro"));
  const a = hero(run(shield, hitter)).blocks;
  const b = hero(run(without(shield, "parry"), hitter)).blocks;
  near(
    (a - b) / 60,
    FAMILIES.espada.parry!.block,
    0.02,
    "bloqueio a mais com escudo",
  );
  // Sem ninguém batendo, a espada não muda o dano.
  const quiet = [foe({ attacksPerSecond: 0 })];
  near(
    hero(run(shield, quiet)).damage /
      hero(run(without(shield, "parry"), quiet)).damage,
    1,
    1e-9,
    "sem golpe sofrido",
  );
});

test("D79 machado, Talho: o crítico do golpe básico deixa o alvo sangrando", () => {
  const f = fighterOf(heroOf("guerreiro", wield("machado")));
  const on = run(f);
  const off = run(without(f, "critBleed"));
  const bleed = (r: ReturnType<typeof run>) =>
    (r.frames ?? [])
      .flatMap((x) => x.e)
      .reduce(
        (n, e) => n + (e.k === "magia" && e.dt === "sangramento" ? e.v : 0),
        0,
      );
  assert.equal(bleed(off), 0);
  assert.ok(bleed(on) > 0, "nenhum sangramento");
  // O sangramento é dano de golpe básico e é tudo o que muda.
  near(
    hero(on).damage - hero(off).damage,
    bleed(on),
    0.02 * bleed(on) + 60,
    "o a mais é o Talho",
  );
  near(
    hero(on).autoDamage - hero(off).autoDamage,
    bleed(on),
    0.02 * bleed(on) + 60,
    "conta no básico",
  );
});

test("D79 lança, Alcance: o golpe básico pega um segundo inimigo com 30% do dano", () => {
  const f = fighterOf(heroOf("guerreiro", wield("lanca")));
  const two = [foe(), foe()];
  const on = run(f, two);
  near(
    damageOn(on, 1) / damageOn(on, 0),
    FAMILIES.lanca.reach!,
    0.02,
    "fração no segundo",
  );
  assert.equal(damageOn(run(without(f, "reach"), two), 1), 0);
  // Com um inimigo só, nada muda.
  near(
    hero(run(f)).damage / hero(run(without(f, "reach"))).damage,
    1,
    1e-9,
    "um alvo",
  );
});

test("D79 arco, Cadência: um em cada dez tiros básicos sai em dobro e gasta a sua flecha", () => {
  const f = fighterOf(heroOf("cacador"));
  const on = hero(run(f));
  const off = hero(run(without(f, "doubleShot")));
  near(
    on.autos / off.autos,
    1 + FAMILIES.arco.doubleShot!,
    0.02,
    "tiros básicos",
  );
  near(
    on.autoDamage / off.autoDamage,
    1 + FAMILIES.arco.doubleShot!,
    0.02,
    "dano dos tiros",
  );
  // Com estoque contado, cada tiro (o dobrado também) gasta uma flecha.
  const counted = fight(
    [
      {
        ...f,
        ammo: {
          loads: [{ grade: "comum", stock: 1000, stats: f.stats }],
          empty: f.stats,
        },
      },
    ],
    [foe()],
    { maxSeconds: 60, mode: "esperado" },
  ).heroes[0]!;
  assert.deepEqual(counted.ammoUsed, { comum: counted.autos });
});

test("D79 besta, Virote: + no golpe físico da skill de um golpe só num alvo", () => {
  const f = (skills: SkillDef[]) =>
    fighterOf(heroOf("cacador", wield("besta")), skills);
  const ratio = (skills: SkillDef[]) =>
    skillDamage(run(f(skills))) /
    skillDamage(run(without(f(skills), "singleShot")));
  near(
    ratio([hit("fisico")]),
    1 + FAMILIES.besta.singleShot!,
    1e-6,
    "um golpe",
  );
  near(ratio([hit("fisico", 2)]), 1, 1e-9, "dois golpes");
  near(ratio([hit("magico")]), 1, 1e-9, "golpe mágico");
  const area = skill("area", [
    { type: "dano", parts: [{ element: "fisico", coef: 1 }], targets: "area" },
  ]);
  near(ratio([area]), 1, 1e-9, "skill de área");
});

test("D79 cajado, Canalização: + no dano e na cura da magia com conjuração ou recarga longa", () => {
  const f = (skills: SkillDef[]) => fighterOf(heroOf("mago"), skills);
  const bonus = FAMILIES.cajado.channel!;
  const ratio = (s: SkillDef) =>
    skillDamage(run(f([s]))) / skillDamage(run(without(f([s]), "channel")));
  near(ratio(hit("magico")), 1, 1e-9, "magia rápida");
  near(
    ratio({ ...hit("magico"), cooldownMs: bonus.cooldownMs }),
    1 + bonus.bonus,
    1e-6,
    "recarga longa",
  );
  near(
    ratio({ ...hit("magico"), castMs: 1500 }),
    1 + bonus.bonus,
    1e-6,
    "com conjuração",
  );
  // A recarga que conta é a base: a magia longa que o herói encurtou segue canalizada.
  near(
    ratio({
      ...hit("magico"),
      cooldownMs: 9000,
      baseCooldownMs: bonus.cooldownMs,
    }),
    1 + bonus.bonus,
    1e-6,
    "recarga base",
  );
  // A cura também.
  const heal = skill(
    "cura",
    [{ type: "cura", target: "proprio", coefMatk: 0.05 }],
    { cooldownMs: bonus.cooldownMs },
  );
  const hurt = [foe({ autoRaw: 400 })];
  const p = (x: FighterInput): FighterInput => ({ ...x, skills: [heal] });
  const priest = fighterOf(heroOf("padre"));
  const a = fight([p(priest)], hurt, {
    maxSeconds: 60,
    mode: "esperado",
    record: true,
  });
  const b = fight([p(without(priest, "channel"))], hurt, {
    maxSeconds: 60,
    mode: "esperado",
    record: true,
  });
  const healed = (r: typeof a) =>
    (r.frames ?? [])
      .flatMap((x) => x.e)
      .reduce((n, e) => n + (e.k === "magia" && e.s === "cura" ? e.v : 0), 0);
  assert.ok(healed(b) > 0, "a cura não saiu");
  near(healed(a) / healed(b), 1 + bonus.bonus, 0.02, "cura canalizada");
});

test("D79 maça: + no dano sagrado", () => {
  const f = (s: SkillDef) => fighterOf(heroOf("paladino", wield("maca")), [s]);
  const ratio = (s: SkillDef) =>
    skillDamage(run(f(s))) / skillDamage(run(without(f(s), "holyBonus")));
  near(ratio(hit("sagrado")), 1 + FAMILIES.maca.holyBonus!, 1e-6, "sagrado");
  near(ratio(hit("fisico")), 1, 1e-9, "físico");
});

test("D79 adaga, Ferir: o golpe básico renova o Veneno e o Sangramento, e só eles", () => {
  const dot = (extra: Record<string, unknown>) =>
    skill(
      "ferida",
      [
        { type: "dano", parts: [{ element: "fisico", coef: 0.01 }] },
        {
          type: "dot",
          element: "fisico",
          coefPerSec: 0.3,
          durationMs: 2000,
          ...extra,
        },
      ] as SkillDef["effects"],
      { cooldownMs: 20000 },
    );
  const f = (s: SkillDef) =>
    fighterOf(heroOf("assassino", wield("adaga")), [s]);
  const ratio = (s: SkillDef) =>
    skillDamage(run(f(s))) / skillDamage(run(without(f(s), "dotRefresh")));
  // 2 s de veneno a cada 20 s: sem a adaga, 10% do tempo; com ela, o tempo todo.
  assert.ok(
    ratio(dot({ poison: true })) > 5,
    `veneno: ×${ratio(dot({ poison: true }))}`,
  );
  assert.ok(ratio(dot({ kind: "sangramento" })) > 5, "sangramento");
  near(ratio(dot({})), 1, 1e-9, "dano contínuo comum");
  near(ratio(dot({ kind: "queimadura" })), 1, 1e-9, "queimadura");
});

test("D79 punhal: + no ATQ de skill e, a cada 2 golpes básicos que acertam, o golpe da segunda lâmina", () => {
  const items = B.cfg.items;
  const dual = heroOf("assassino", (h) => {
    wield("adaga")(h);
    offhand("punhal")(h);
  });
  const single = heroOf("assassino", wield("adaga"));
  const fd = fighterOf(dual);
  assert.deepEqual(fd.weapon?.offDagger, {
    every: items.offDaggerEvery,
    mult: items.offDaggerHit,
  });
  assert.equal(fighterOf(single).weapon?.offDagger, undefined);
  // O golpe básico: o mesmo número de ataques, e o punhal bate por cima.
  const on = hero(run(fd));
  const off = hero(run(without(fd, "offDagger")));
  assert.equal(on.autos, off.autos);
  near(
    on.autoDamage / off.autoDamage,
    1 + items.offDaggerHit / items.offDaggerEvery,
    0.02,
    "golpe básico com punhal",
  );
  // Katar (duas mãos) não leva punhal: o lutador não tem a segunda lâmina.
  assert.equal(fighterOf(heroOf("assassino")).weapon?.offDagger, undefined);
});

test("D79 bastão, Harmonia: a cura usa o maior entre o MATQ e o ATQ de skill", () => {
  const heal = skill("cura", [
    { type: "cura", target: "proprio", coefMatk: 0.05 },
  ]);
  const hurt = [foe({ autoRaw: 400 })];
  const healed = (f: FighterInput) =>
    (run({ ...f, skills: [heal] }, hurt).frames ?? [])
      .flatMap((x) => x.e)
      .reduce((n, e) => n + (e.k === "magia" && e.s === "cura" ? e.v : 0), 0);
  // O druida de referência (INT): o MATQ é o maior, e a Harmonia não muda nada.
  const int = fighterOf(heroOf("druida"));
  assert.ok(int.stats.matk > int.stats.skillAtk);
  near(
    healed(int) / healed(without(int, "hybridHeal")),
    1,
    1e-9,
    "druida de INT",
  );
  // O druida de força: os pontos de INT em FOR. A cura passa a ler o ATQ de skill.
  const strong = fighterOf(
    heroOf("druida", (h) => {
      h.attrs = { ...h.attrs, FOR: h.attrs.INT, INT: h.attrs.FOR };
    }),
  );
  assert.ok(
    strong.stats.skillAtk > strong.stats.matk,
    "o druida de força tem mais ATQ",
  );
  near(
    healed(strong) / healed(without(strong, "hybridHeal")),
    strong.stats.skillAtk / strong.stats.matk,
    0.02,
    "druida de força",
  );
  // O número que a ficha e a prévia da skill mostram (`healAtk`) é o que a luta usa: com o bastão, o
  // maior dos dois; com qualquer outra arma, o MATQ.
  assert.equal(int.stats.healAtk, int.stats.matk);
  assert.equal(strong.stats.healAtk, strong.stats.skillAtk);
  for (const family of Object.keys(FAMILIES) as FamilyId[]) {
    const f = fighterOf(heroOf("druida", wield(family)));
    assert.equal(
      f.stats.healAtk,
      f.weapon?.hybridHeal
        ? Math.max(f.stats.matk, f.stats.skillAtk)
        : f.stats.matk,
      `healAtk com ${family}`,
    );
  }
});

// ------------------------------------------------------------------ guarda e dica

test("D79 guarda: toda identidade de família declarada chega ao lutador e à dica do item", () => {
  const IDENTITIES = [
    "parry",
    "critBleed",
    "reach",
    "dotRefresh",
    "doubleShot",
    "singleShot",
    "channel",
    "holyBonus",
    "hybridHeal",
  ] as const;
  let seen = 0;
  for (const [id, fam] of Object.entries(FAMILIES) as [
    FamilyId,
    (typeof FAMILIES)[FamilyId],
  ][]) {
    const loose = fam as unknown as Record<string, unknown>;
    for (const field of IDENTITIES) {
      const value = loose[field];
      if (value === undefined) continue;
      seen++;
      const cls = CLASS_IDS.find((c) => CLASSES[c].weapons.includes(id))!;
      const h = heroOf(cls, wield(id));
      const on = JSON.stringify(fighterOf(h).weapon);
      const text = familySpecialText(fam);
      try {
        loose[field] = undefined;
        assert.notEqual(
          JSON.stringify(fighterOf(h).weapon),
          on,
          `${id}.${field} não muda o lutador`,
        );
        assert.notEqual(
          familySpecialText(fam),
          text,
          `${id}.${field} não aparece na dica`,
        );
      } finally {
        loose[field] = value;
      }
    }
  }
  assert.equal(seen, IDENTITIES.length, "uma identidade por família que tem");
});

test("D79: a dica da arma mostra o ATQ do golpe e o da skill; a do punhal e a da aljava dizem onde valem", () => {
  const arma = heroOf("guerreiro").equipment.arma!;
  const lines = (family: FamilyId) =>
    Object.fromEntries(
      itemTooltip({ ...arma, family }).base.map((b) => [b.label, b.value]),
    );
  const hammer = lines("martelo");
  const axe = lines("machado");
  assert.ok(hammer["ATQ (golpe)"]! > axe["ATQ (golpe)"]!);
  assert.equal(hammer["ATQ (skill)"], axe["ATQ (skill)"]);
  // Arma mágica: um ATQ só, como antes.
  assert.deepEqual(Object.keys(lines("cajado")), ["ATQ", "MATQ"]);
  assert.deepEqual(Object.keys(lines("bastao")), [
    "ATQ (golpe)",
    "ATQ (skill)",
    "MATQ",
  ]);
  const off = (kind: "punhal" | "aljava") =>
    itemTooltip({
      slot: "secundaria",
      offhand: kind,
      ilvl: arma.ilvl,
      rarity: arma.rarity,
      refine: 0,
      affixes: [],
    }).base;
  assert.equal(off("punhal").length, 2);
  assert.match(off("punhal")[0]!.label, /ATQ \(skill\)/);
  assert.match(off("punhal")[1]!.label, /Golpe extra a cada 2 acertos/);
  assert.match(off("aljava")[0]!.label, /tiros/);
});
