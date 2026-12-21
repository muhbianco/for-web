import assert from "node:assert/strict";
import test from "node:test";

import { Rng } from "../../../rng.ts";
import { randomSource } from "../combat/fight.ts";
import type { Effect, SkillDef } from "../combat/types.ts";
import { CLASS_IDS, type ClassId } from "../content.ts";
import { dungeonById } from "../dungeons/catalog.ts";
import type { BalanceHero, Equipment, ItemInstance } from "../equipment.ts";
import { heroFighter, heroSkillDef } from "../fighter.ts";
import { balance as B } from "../formulas.ts";
import {
  type HeroV5,
  type OwnedItem,
  createHero,
  reforgeItem,
  rerollPerk,
} from "../hero.ts";
import { checkHero } from "../heroSchema.ts";
import { reference as R } from "../reference.ts";
import { simulateRun } from "../run/simulate.ts";
import { referenceSkills } from "../sim/encounters.ts";
import { compileLoadout } from "../skills/compile.ts";
import { type HeroSkillsV2, freshHeroSkillsV2 } from "../skills/v2/build.ts";
import { compileBuildV2, compileSkillV2 } from "../skills/v2/compile.ts";
import { KITS_V2 } from "../skills/v2/index.ts";
import { planBuild } from "../skills/v2/plan.ts";
import type { ForkPick, SkillContentV2 } from "../skills/v2/schema.ts";
import { generateItem, materialOf } from "./generate.ts";
import {
  LEGENDARIES,
  itemPerks,
  jobXpBonus,
  jobXpOf,
  legendaryMods,
  legendaryTalents,
  wornPerks,
} from "./legendary.ts";
import {
  type ItemPerk,
  JOB_XP_PERK,
  PERKS,
  perkClass,
  perkFork,
  perkKind,
  perkMods,
  perkPool,
  perkRangeText,
  perkTalents,
  perkText,
  perkTriggers,
  perkValue,
  rollPerk,
  rulePerks,
} from "./perks.ts";
import { dismantle, reforge } from "./smith.ts";
import { itemTooltip } from "./view.ts";

// O perk dos lendários (27/11/2026, pedido do dono): um por skill, rolável no Ferreiro por Essência.
// Reescritos contra a build nova na D90: um para cada skill dos kits, valendo em toda bifurcação, e
// o mesmo perk em mais de um item não soma.

let n = 0;
const id = () => `p${++n}`;
const rng = (seed = 1) => randomSource(new Rng(seed));
const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
  assert.ok(r.ok, JSON.stringify(r));
  return r as Extract<T, { ok: true }>;
};
const legendaryItem = (legendary: string, ilvl = 100): OwnedItem => {
  const def = LEGENDARIES.find((l) => l.id === legendary)!;
  return {
    ...generateItem(def.base, ilvl, "lendario", rng(ilvl), B),
    legendary,
    uid: id(),
  };
};
const kitSkill = (cls: ClassId, skill: string): SkillContentV2 => {
  const s = KITS_V2[cls]!.skills.find((x) => x.id === skill);
  assert.ok(s, skill);
  return s;
};
/** A skill compilada com o perk no tamanho `value` (`null`: sem perk). */
const compiled = (
  cls: ClassId,
  skill: string,
  value: number | null,
  rank = 10,
  forks: (ForkPick | null)[] = [],
): SkillDef =>
  compileSkillV2(
    kitSkill(cls, skill),
    { rank, forks },
    value === null ? {} : { extra: perkMods({ skill, value, v: 2 }) },
  );
const effect = <T extends Effect["type"]>(s: SkillDef, type: T, nth = 0) => {
  const e = s.effects.filter((x) => x.type === type)[nth];
  assert.ok(e, `${s.id}: efeito ${type} #${nth}`);
  return e as Extract<Effect, { type: T }>;
};
const near = (actual: number, expected: number, what: string) =>
  assert.ok(
    Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
    `${what}: ${actual} contra ${expected}`,
  );
const FORKS: (ForkPick | null)[][] = [
  [null, null],
  ["a", "a"],
  ["a", "b"],
  ["b", "a"],
  ["b", "b"],
];
/** A build com as 8 skills do kit aprendidas no rank 5 e nada gasto nas trilhas (nenhum nó tira skill). */
const allSkills = (cls: ClassId, slots: string[]): HeroSkillsV2 => ({
  ...freshHeroSkillsV2(cls),
  tier: 4,
  ranks: Object.fromEntries(KITS_V2[cls]!.skills.map((s) => [s.id, 5])),
  slots,
});
const perkOf = (skill: string, value: number): ItemPerk => ({
  skill,
  value,
  v: 2,
});

test("toda skill de todo kit tem perk, com faixa válida e texto, e ele muda a skill em toda bifurcação", () => {
  let total = 0;
  for (const cls of CLASS_IDS) {
    const kit = KITS_V2[cls]!;
    assert.equal(kit.skills.length, 8, cls);
    for (const s of kit.skills) {
      total++;
      const t = PERKS[s.id];
      assert.ok(t, `${s.id} sem perk`);
      assert.ok(t.min > 0 && t.max > t.min && t.step > 0, s.id);
      const steps = (t.max - t.min) / t.step;
      assert.ok(Math.abs(steps - Math.round(steps)) < 1e-9, `${s.id}: passo`);
      for (const forks of FORKS) {
        const where = `${s.id} ${forks.join("·")}`;
        const plain = compileSkillV2(s, { rank: 10, forks });
        const low = compiled(cls, s.id, t.min, 10, forks);
        const high = compiled(cls, s.id, t.max, 10, forks);
        assert.notDeepEqual(low, plain, `${where}: o perk não muda nada`);
        // O tamanho que rolou conta: o teto não é igual ao piso.
        assert.notDeepEqual(high, low, `${where}: o tamanho não muda nada`);
      }
      for (const v of [t.min, t.max]) {
        const text = perkText(perkOf(s.id, v));
        assert.ok(text && text.length > 10 && text.includes("%"), s.id);
      }
      assert.equal(perkClass(perkOf(s.id, t.min)), cls);
    }
  }
  // Só as 8 skills de cada classe (72 com o Monge e o Alquimista), a Regra de cada uma (D146) e o
  // da Coroa.
  assert.equal(total, 8 * CLASS_IDS.length);
  // Mais a Regra (D146) e o Elo (D147) de cada classe, e o da Coroa.
  assert.equal(Object.keys(PERKS).length, total + 3 * CLASS_IDS.length + 1);
  assert.equal(perkClass({ skill: JOB_XP_PERK, value: 0.05 }), null);
});

test('o perk de "+X" cresce exatamente X o número principal da skill, em qualquer rank e bifurcação', () => {
  // Dano: a Seta Arcana, com e sem a Seta Pesada.
  for (const [rank, forks] of [
    [1, []],
    [10, []],
    [10, ["b", null]],
  ] as const) {
    const a = compiled("mago", "seta-arcana", null, rank, [...forks]);
    const b = compiled("mago", "seta-arcana", 0.12, rank, [...forks]);
    near(
      effect(b, "dano").parts[0]!.coef,
      effect(a, "dano").parts[0]!.coef * 1.12,
      `Seta Arcana rank ${rank}`,
    );
    assert.equal(b.cooldownMs, a.cooldownMs);
  }
  // Apoio puro: o valor do buff da assinatura, na aura também (e o que segue o buff cresce junto).
  for (const forks of FORKS) {
    const a = compiled("guerreiro", "estandarte-de-guerra", null, 10, forks);
    const b = compiled("guerreiro", "estandarte-de-guerra", 0.1, 10, forks);
    a.effects.forEach((e, i) => {
      const x = b.effects[i]!;
      assert.ok(e.type === "buff" && x.type === "buff");
      near(x.value, e.value * 1.1, `Estandarte ${forks.join("·")} #${i}`);
    });
  }
  // A marca: o debuff cresce e não ganha valor separado para chefe (o perk antigo punha um, menor).
  const marca = effect(
    compiled("cacador", "marca-do-cacador", 0.12),
    "debuff",
  );
  near(
    marca.value,
    effect(compiled("cacador", "marca-do-cacador", null), "debuff").value *
      1.12,
    "Marca",
  );
  assert.equal(marca.bossValue, undefined);
  // O golpe devolvido, a fração da Devoção e o Refúgio do Santuário (buff numa skill de cura).
  const counter = (v: number | null) => {
    const h = compiled("guerreiro", "contra-golpe", v).hooks![0]!;
    assert.ok(h.on === "contraGolpe");
    return h.coef;
  };
  near(counter(0.16), counter(null) * 1.16, "Contra-Golpe");
  near(
    effect(compiled("paladino", "intervencao-divina", 0.2), "devocao").pct,
    effect(compiled("paladino", "intervencao-divina", null), "devocao").pct *
      1.2,
    "Devoção",
  );
  near(
    effect(compiled("padre", "santuario", 0.2, 10, ["b", null]), "buff").value,
    effect(compiled("padre", "santuario", null, 10, ["b", null]), "buff")
      .value * 1.2,
    "Refúgio",
  );
});

test("o que o texto promete em valor fixo não cresce com o rank", () => {
  for (const rank of [1, 10]) {
    // O Grito ganha o dano em área no valor do perk (e continua skill de apoio).
    const grito = compiled("guerreiro", "grito-de-guerra", 0.8, rank);
    near(effect(grito, "dano").parts[0]!.coef, 0.8, `Grito rank ${rank}`);
    assert.equal(effect(grito, "dano").targets, "area");
    // A Imposição de Mãos é skill de cura (o rank a aumenta), e o escudo do perk fica no que diz.
    const maos = compiled("paladino", "imposicao-de-maos", 0.1, rank);
    near(effect(maos, "escudo").pctMaxHp!, 0.1, `Imposição rank ${rank}`);
    // O Foco Mortal: o multiplicador de crítico da skill (que o rank aumenta) mais o do perk.
    const foco = (v: number | null) =>
      effect(compiled("cacador", "foco-mortal", v, rank), "buff", 1);
    assert.equal(foco(null).stat, "multCritico");
    near(foco(0.16).value, foco(null).value + 0.16, `Foco rank ${rank}`);
  }
  // A recarga e a penetração.
  near(compiled("mago", "meteoro", 0.2).ownCooldownCut ?? 0, 0.2, "Meteoro");
  assert.equal(
    effect(compiled("cacador", "tiro-perfurante", 0.2), "dano").penetration,
    0.7,
  );
  // A Emboscada: o dano; com o Garrote (que tira o dano), o tempo do atordoamento.
  near(
    effect(compiled("assassino", "emboscada", 0.16), "dano").parts[0]!.coef,
    effect(compiled("assassino", "emboscada", null), "dano").parts[0]!.coef *
      1.16,
    "Emboscada",
  );
  const garrote = compiled("assassino", "emboscada", 0.16, 10, ["b", null]);
  assert.ok(!garrote.effects.some((e) => e.type === "dano"));
  near(effect(garrote, "atordoar").durationMs, 3000 * 1.16, "Garrote");
});

test("o perk de origem dos lendários do spec está na faixa da skill, com o texto dele", () => {
  for (const def of LEGENDARIES) {
    const t = PERKS[def.perk.skill]!;
    assert.ok(def.perk.value >= t.min && def.perk.value <= t.max, def.id);
    assert.equal(perkValue(def.perk), def.perk.value, def.id);
    if (def.perk.skill !== JOB_XP_PERK)
      assert.ok(perkMods(def.perk).length > 0, def.id);
  }
  const text = (legendary: string) =>
    perkText(LEGENDARIES.find((l) => l.id === legendary)!.perk);
  assert.equal(
    text("machado-do-rugido"),
    "Grito de Guerra também causa 80% ATQ.",
  );
  assert.equal(text("egide-do-juramento"), "Escudo da Fé +10%.");
  assert.equal(
    text("cajado-da-aurora"),
    "Curar tem 15% de chance de não gastar mana.",
  );
  assert.equal(text("bastao-do-carvalho-velho"), "Rejuvenescer +12%.");
  assert.equal(text("cetro-das-cinzas"), "Explosão de Fogo +12%.");
  assert.equal(text("arco-do-vendaval"), "Chuva de Flechas −20% de recarga.");
  // As duas classes da Fase 5 (D145).
  assert.equal(text("lanca-do-punho-de-ferro"), "Palma de Ferro +12%.");
  assert.equal(text("besta-do-enxofre"), "Fogo Alquímico +12%.");
  assert.equal(text("coroa-do-mentor"), "+5% de XP de job.");
  assert.equal(perkRangeText("seta-arcana"), "de 6% a 12%");
  assert.equal(perkRangeText("estandarte-de-guerra"), "de 6% a 12%");
  assert.equal(perkRangeText(JOB_XP_PERK), null);
});

test("o perk rolado antes da D90 vale pela posição na faixa de antes; o novo, pelo valor", () => {
  // O teto de antes é o teto de hoje, o piso é o piso e o meio é o meio.
  assert.equal(perkValue({ skill: "lamina-envenenada", value: 0.3 }), 0.12);
  assert.equal(perkValue({ skill: "lamina-envenenada", value: 0.15 }), 0.06);
  assert.equal(perkValue({ skill: "lamina-envenenada", value: 0.225 }), 0.09);
  // A faixa de antes em outra unidade (segundos, "acumula 3×") também vira posição.
  assert.equal(perkValue({ skill: "consagracao", value: 2000 }), 0.16);
  assert.equal(perkValue({ skill: "consagracao", value: 1000 }), 0.08);
  assert.equal(perkValue({ skill: "rejuvenescer", value: 1 }), 0.12);
  assert.equal(
    perkText({ skill: "rejuvenescer", value: 1 }),
    "Rejuvenescer +12%.",
  );
  // Fora da faixa de antes fica na ponta.
  assert.equal(perkValue({ skill: "lamina-envenenada", value: 9 }), 0.12);
  // Com a marca, o valor é o que está escrito (dentro da faixa de hoje).
  assert.equal(perkValue(perkOf("lamina-envenenada", 0.07)), 0.07);
  assert.equal(perkValue(perkOf("lamina-envenenada", 0.3)), 0.12);
  // Faixa que não mudou: o valor de antes segue valendo como está.
  assert.equal(perkValue({ skill: "escudo-da-fe", value: 0.1 }), 0.1);
  assert.equal(perkValue({ skill: "grito-de-guerra", value: 0.65 }), 0.65);
  // Toda faixa de antes é outra que a de hoje, e a conversão cai sempre num passo da faixa.
  for (const [skill, t] of Object.entries(PERKS)) {
    if (!t.legacy) continue;
    const [lo, hi] = t.legacy;
    assert.ok(hi >= lo && (lo !== t.min || hi !== t.max), skill);
    for (let i = 0; i <= 20; i++) {
      const v = perkValue({ skill, value: lo + ((hi - lo) * i) / 20 });
      assert.ok(v >= t.min - 1e-9 && v <= t.max + 1e-9, `${skill} ${v}`);
      const k = (v - t.min) / t.step;
      assert.ok(Math.abs(k - Math.round(k)) < 1e-6, `${skill} ${v}`);
    }
    // A faixa de antes sem tamanho (o "acumula 3×") cai no meio.
    if (hi > lo) assert.equal(perkValue({ skill, value: hi }), t.max, skill);
  }
});

test("a rolagem cai numa das 8 skills do kit, na Regra, no Elo ou na Terceira via da classe (menos os excluídos), no passo da faixa, já na escala nova", () => {
  const r = rng(3);
  for (const cls of CLASS_IDS) {
    const skills = KITS_V2[cls]!.skills.map((s) => s.id);
    // D146, D147 e D148: a Regra, o Elo e a Terceira via da classe rolam junto, com a mesma chance
    // de cada skill.
    const ids = [
      ...skills,
      ...rulePerks(cls),
      ...rulePerks(cls, "elo"),
      ...rulePerks(cls, "via"),
    ];
    assert.equal(ids.length, 11, cls);
    assert.deepEqual(perkPool(cls), ids);
    const seen = new Set<string>();
    for (let i = 0; i < 800; i++) {
      const p = rollPerk(cls, [ids[0]!], r);
      assert.ok(ids.includes(p.skill) && p.skill !== ids[0], p.skill);
      assert.equal(p.v, 2);
      const t = PERKS[p.skill]!;
      assert.ok(p.value >= t.min - 1e-9 && p.value <= t.max + 1e-9);
      const k = (p.value - t.min) / t.step;
      assert.ok(Math.abs(k - Math.round(k)) < 1e-6, `${p.skill} ${p.value}`);
      assert.equal(perkValue(p), p.value);
      seen.add(p.skill);
    }
    assert.equal(seen.size, ids.length - 1, cls);
  }
  // As pontas da faixa saem.
  const others = KITS_V2.mago!.skills
    .map((s) => s.id)
    .filter((x) => x !== "seta-arcana");
  const vals = new Set<number>();
  for (let i = 0; i < 2000; i++) vals.add(rollPerk("mago", others, r).value);
  assert.ok(vals.has(0.06) && vals.has(0.12), [...vals].join(","));
});

test("D90: o mesmo perk em mais de um item não soma, vale o maior", () => {
  const item = (slot: string, perks: ItemPerk[]): ItemInstance =>
    ({ slot, ilvl: 300, rarity: "lendario", refine: 0, affixes: [], perks }) as never;
  const one = { colar: item("colar", [perkOf("seta-arcana", 0.12)]) };
  const many = {
    elmo: item("elmo", [perkOf("seta-arcana", 0.08)]),
    colar: item("colar", [perkOf("seta-arcana", 0.12)]),
    anel: item("anel", [perkOf("seta-arcana", 0.1)]),
    botas: item("botas", [perkOf("meteoro", 0.15)]),
  };
  assert.deepEqual(wornPerks(many as Equipment), {
    "seta-arcana": 0.12,
    meteoro: 0.15,
  });
  assert.deepEqual(
    legendaryMods(many as Equipment)["seta-arcana"],
    legendaryMods(one as Equipment)["seta-arcana"],
  );
  assert.deepEqual(
    legendaryMods(one as Equipment)["seta-arcana"],
    perkMods(perkOf("seta-arcana", 0.12)),
  );
  // O valor de antes entra na comparação já convertido: 0,3 de antes (o meio) é 9% hoje.
  const mixed = {
    elmo: item("elmo", [{ skill: "seta-arcana", value: 0.3 }]),
    anel: item("anel", [perkOf("seta-arcana", 0.07)]),
  };
  assert.deepEqual(wornPerks(mixed as Equipment), { "seta-arcana": 0.09 });
  // No herói: a Seta com três cópias do perk é a Seta com a maior delas.
  const hero = (equipment: object): BalanceHero => {
    const h = R.referenceBalanceHero("mago", 300);
    return { ...h, equipment: { ...h.equipment, ...equipment } };
  };
  const hs = planBuild("mago", B.jobForLevel(300), KITS_V2.mago!.plans[0]!, B);
  const seta = (equipment: object) =>
    heroSkillDef(hero(equipment), hs, "seta-arcana", B);
  assert.deepEqual(seta(many), seta({ ...one, botas: many.botas }));
  assert.notDeepEqual(seta(many), seta({}));
  // O perk da Coroa não entra na conta das skills.
  assert.deepEqual(
    wornPerks({ elmo: legendaryItem("coroa-do-mentor") } as Equipment),
    {},
  );
});

test("Ferreiro: rolar o perk custa 1 Essência, numa skill da classe de quem rola (o 2º perk só na Suprema, D68)", () => {
  const staff = legendaryItem("cajado-da-aurora");
  const h0: HeroV5 = {
    ...createHero("druida", id),
    level: 100,
    bag: [staff],
    essence: 25,
  };
  // O cajado do padre num druida: o perk de origem (Curar) não vale para ele.
  assert.deepEqual(itemPerks(staff), [{ skill: "curar", value: 0.15, v: 2 }]);
  const r1 = ok(rerollPerk(h0, staff.uid, 0, rng(5)));
  const after = r1.hero.bag[0]!;
  assert.equal(r1.hero.essence, 24);
  assert.equal(after.perks!.length, 1);
  assert.equal(perkClass(after.perks![0]!), "druida");
  assert.equal(after.perks![0]!.v, 2);
  assert.deepEqual(after.affixes, staff.affixes);
  assert.equal(after.refine, staff.refine);
  const h = r1.hero;
  // Os erros (o perk 1 só existe na Arma Suprema: items/supreme.test.ts).
  assert.deepEqual(rerollPerk({ ...h, essence: 0 }, staff.uid, 0, rng()), {
    ok: false,
    error: "sem-essencia",
  });
  assert.deepEqual(rerollPerk(h, staff.uid, 2, rng()), {
    ok: false,
    error: "perk-invalido",
  });
  assert.deepEqual(rerollPerk(h0, staff.uid, 1, rng()), {
    ok: false,
    error: "perk-invalido",
  });
  const epic: OwnedItem = {
    ...generateItem({ slot: "arma", family: "cajado" }, 100, "epico", rng(), B),
    uid: id(),
  };
  assert.deepEqual(rerollPerk({ ...h0, bag: [epic] }, epic.uid, 0, rng()), {
    ok: false,
    error: "nao-lendario",
  });
});

test("o perk rolado vale vestido; o herói rolado passa no esquema, que guarda a marca da escala nova", () => {
  const staff = legendaryItem("cajado-da-aurora");
  const base: HeroV5 = { ...createHero("druida", id), level: 100, essence: 30 };
  const h = ok(rerollPerk({ ...base, bag: [staff] }, staff.uid, 0, rng(7))).hero;
  const it = h.bag[0]!;
  const mods = legendaryMods({ arma: it } as Equipment);
  // O perk de skill entra na skill; o de Regra (D146) e o de Elo (D147), nas regras da classe.
  const rules = legendaryTalents({ arma: it } as Equipment, "druida");
  for (const p of it.perks!)
    assert.ok(
      perkKind(p) === "numero" ? mods[p.skill]?.length : rules.length,
      p.skill,
    );
  assert.equal(mods["curar"], undefined);
  const check = checkHero(h);
  assert.ok(check.ok, check.ok ? "" : check.reason);
  // Sem a marca o valor novo seria lido na faixa de antes: o esquema não pode tirá-la.
  assert.deepEqual(check.hero.bag[0]!.perks, it.perks);
  assert.equal(check.hero.bag[0]!.perks![0]!.v, 2);
  // O perk gravado antes da D90 (sem a marca) continua passando.
  const old = { ...it, perks: [{ skill: "rejuvenescer", value: 1 }] };
  assert.ok(checkHero({ ...h, bag: [old] }).ok);
  // Perk de skill que não existe, marca que não existe ou 3 perks: o esquema recusa.
  const bad = (perks: unknown) =>
    checkHero({ ...h, bag: [{ ...it, perks }] }).ok;
  assert.equal(bad([{ skill: "toString", value: 0.1 }]), false);
  assert.equal(bad([{ skill: "rejuvenescer", value: 0.1, v: 3 }]), false);
  assert.equal(bad([...it.perks!, it.perks![0], it.perks![0]]), false);
  // A Coroa: o perk de origem é o +5% de XP de job.
  assert.equal(
    jobXpBonus({ elmo: legendaryItem("coroa-do-mentor") } as Equipment),
    0.05,
  );
});

test("reforjar mantém os perks; desmontar lendário dá 2 Essências; o tooltip mostra os perks e a classe", () => {
  // Dois perks de antes da D90: o do Redemoinho (era cura por inimigo, 0,6% a 1,2%) no meio da faixa.
  const axe = {
    ...legendaryItem("machado-do-rugido"),
    perks: [
      { skill: "redemoinho", value: 0.009 },
      { skill: "grito-de-guerra", value: 0.65 },
    ],
  };
  assert.deepEqual(reforge(axe, rng(2)).perks, axe.perks);
  const h: HeroV5 = {
    ...createHero("guerreiro", id),
    level: 100,
    gold: 1e9,
    bag: [axe],
    ores: { [materialOf(100)]: 99 },
  };
  assert.deepEqual(
    ok(reforgeItem(h, axe.uid, rng(3))).hero.bag[0]!.perks,
    axe.perks,
  );
  assert.equal(dismantle(axe).essence, B.cfg.legendaryPerks.dismantleEssence);
  assert.equal(B.cfg.legendaryPerks.dismantleEssence, 2);
  // D68: num lendário comum só o 1º perk vale; na Arma Suprema, os 2.
  assert.deepEqual(itemTooltip(axe).perks, [
    { text: "Redemoinho +12%.", cls: "guerreiro" },
  ]);
  assert.deepEqual(itemTooltip({ ...axe, supreme: { power: 0.15 } } as never).perks, [
    { text: "Redemoinho +12%.", cls: "guerreiro" },
    { text: "Grito de Guerra também causa 65% ATQ.", cls: "guerreiro" },
  ]);
  assert.equal(
    itemTooltip({
      ...axe,
      rarity: "epico",
      legendary: undefined,
      perks: undefined,
    }).perks,
    undefined,
  );
});

test("o perk entra na skill do herói que o veste (Arco do Vendaval rolado para Tiro Perfurante); a build antiga sai sem perk", () => {
  const bow = {
    ...legendaryItem("arco-do-vendaval", 300),
    perks: [perkOf("tiro-perfurante", 0.2)],
  };
  const worn = (arma: object): BalanceHero => {
    const h = R.referenceBalanceHero("cacador", 300);
    return { ...h, equipment: { ...h.equipment, arma: arma as never } };
  };
  const hs = allSkills("cacador", ["tiro-perfurante"]);
  const shot = (h: BalanceHero, perks = true) => {
    const s = heroSkillDef(h, hs, "tiro-perfurante", B, perks);
    assert.ok(s);
    return effect(s, "dano").penetration;
  };
  assert.equal(shot(worn(bow)), 0.7);
  assert.equal(shot(worn(bow), false), 0.5);
  assert.equal(shot(worn({ ...bow, perks: [] })), 0.5);
  // O lutador recebe a mesma skill.
  const f = heroFighter(worn(bow), { ...hs, slots: ["tiro-perfurante"] });
  assert.equal(effect(f.skills[0]!, "dano").penetration, 0.7);
  // A build antiga (calibragem e heróis ainda não migrados): os perks não entram.
  const v1 = referenceSkills("cacador", 4, 49, false, B);
  v1.slots = ["chuva-de-flechas"];
  const named = worn(legendaryItem("arco-do-vendaval", 300));
  assert.deepEqual(
    heroFighter(named, v1).skills,
    compileLoadout("cacador", v1, B),
  );
});

test("luta de verdade: todas as skills com o perk no máximo rodam na Masmorra 290 (sem travar)", () => {
  const groups: ClassId[][] = [
    ["guerreiro", "padre", "mago", "cacador", "assassino"],
    ["paladino", "druida", "mago", "cacador", "assassino"],
    ["monge", "padre", "druida", "mago", "cacador"],
    // O Alquimista no lugar de um suporte: os frascos dele leem o veneno do Assassino.
    ["guerreiro", "alquimista", "padre", "mago", "assassino"],
  ];
  const d = dungeonById("masmorra-290")!;
  const SLOTS = ["elmo", "armadura", "calcas", "botas"] as const;
  const used = new Set<string>();
  /** O herói de referência com as 4 skills de uma metade do kit nos slots e o perk de cada uma vestido. */
  const fighter = (cls: ClassId, half: 0 | 1) => {
    const kit = KITS_V2[cls]!;
    const slots = kit.skills.slice(half * 4, half * 4 + 4).map((s) => s.id);
    const h = R.referenceBalanceHero(cls, 300);
    const equipment = { ...h.equipment };
    slots.forEach((skill, i) => {
      const slot = SLOTS[i]!;
      assert.ok(equipment[slot], `${cls} sem ${slot}`);
      equipment[slot] = {
        ...equipment[slot]!,
        rarity: "lendario",
        perks: [perkOf(skill, PERKS[skill]!.max)],
      };
      used.add(skill);
    });
    const f = heroFighter({ ...h, equipment }, allSkills(cls, slots));
    assert.deepEqual(
      f.skills.map((s) => s.id),
      slots,
      cls,
    );
    return f;
  };
  for (const g of groups)
    for (const half of [0, 1] as const) {
      const party = g.map((cls) => fighter(cls, half));
      for (let i = 0; i < 4; i++) {
        const r = simulateRun(
          d,
          party,
          i === 0
            ? { mode: "esperado" }
            : { mode: "aleatorio", random: randomSource(new Rng(40 + i)) },
        );
        assert.notEqual(r.outcome, "travada", `${g.join("+")} ${half} ${i}`);
      }
    }
  assert.equal(used.size, 8 * CLASS_IDS.length);
});

test("Coroa do Mentor vestida: o XP de job da corrida ganha +5%; rolada para skill, perde", () => {
  const crown = legendaryItem("coroa-do-mentor");
  const xp = 100_000;
  const base = Math.floor(xp * B.cfg.xp.jobShare);
  assert.equal(jobXpOf(xp, {} as Equipment), base);
  assert.equal(
    jobXpOf(xp, { elmo: crown } as Equipment),
    Math.floor(xp * B.cfg.xp.jobShare * 1.05),
  );
  // Na mochila não conta: só vestida.
  const rolled = { ...crown, perks: [perkOf("curar", 0.15)] };
  assert.equal(jobXpOf(xp, { elmo: rolled } as Equipment), base);
});

// ---------------------------------------------------------------- D146: o perk de Regra

/** A build compilada com as regras dos perks `ids` vestidos (de qualquer classe). */
const withRules = (
  cls: ClassId,
  slots: string[],
  ids: string[],
  hands: 1 | 2 = 1,
) =>
  compileBuildV2(
    KITS_V2[cls]!,
    allSkills(cls, slots),
    { hands, aps: 1 },
    B,
    {},
    ids.flatMap((skill) => perkTalents(perkOf(skill, 1), cls)),
  );
const skillOf = (p: { skills: SkillDef[] }, id: string) => {
  const sk = p.skills.find((x) => x.id === id);
  assert.ok(sk, id);
  return sk;
};

test("D146: cada classe tem uma Regra, sem tamanho, que só vale para ela", () => {
  const all = CLASS_IDS.flatMap((cls) => rulePerks(cls));
  assert.equal(new Set(all).size, CLASS_IDS.length);
  for (const cls of CLASS_IDS) {
    const [rule, ...rest] = rulePerks(cls);
    assert.ok(rule && rest.length === 0, cls);
    // O id não é de skill nenhuma: o perk de skill e a Regra não se confundem no item.
    for (const kit of Object.values(KITS_V2))
      assert.ok(!kit.skills.some((sk) => sk.id === rule), rule);
    const p = perkOf(rule, 1);
    assert.equal(perkKind(p), "regra");
    assert.equal(perkClass(p), cls);
    assert.equal(perkValue(p), 1);
    assert.equal(perkValue({ skill: rule, value: 0.3 }), 1);
    assert.equal(perkRangeText(rule), null);
    assert.deepEqual(perkMods(p), []);
    const text = perkText(p)!;
    assert.match(text, /^Aspecto · .+: .+\.$/, rule);
    assert.ok(!text.includes("100%"), text);
    assert.ok(perkTalents(p, cls).length > 0, rule);
    for (const other of CLASS_IDS)
      if (other !== cls) assert.deepEqual(perkTalents(p, other), [], rule);
  }
  // O perk de skill continua sendo número, e o da Coroa também não é Regra.
  assert.equal(perkKind(perkOf("seta-arcana", 0.1)), "numero");
  assert.equal(perkKind({ skill: JOB_XP_PERK, value: 0.05 }), "numero");
  assert.deepEqual(perkTalents(perkOf("seta-arcana", 0.1), "mago"), []);
});

test("D146: o que cada Regra muda na build compilada", () => {
  // Guerreiro: o Enfurecido do kit muda de limiar e de tamanho, e segue sendo um estado só.
  const g = ["golpe-provocador"];
  assert.deepEqual(withRules("guerreiro", g, [], 2).resource!.states, [
    { id: "enfurecido", min: 50, stat: "dano", value: 0.1 },
  ]);
  assert.deepEqual(withRules("guerreiro", g, ["sangue-quente"], 2).resource!.states, [
    { id: "enfurecido", min: 30, stat: "dano", value: 0.15 },
  ]);
  // Paladino: a Fé também vem da vida perdida (1 a cada 10%).
  const fe = (ids: string[]) =>
    withRules("paladino", ["golpe-sagrado"], ids).resource!.gain;
  assert.equal(fe([]).find((x) => x.on === "sofrido"), undefined);
  assert.deepEqual(
    fe(["provacao"]).find((x) => x.on === "sofrido"),
    { on: "sofrido", value: 0.1 },
  );
  assert.equal(fe(["provacao"]).length, fe([]).length + 1);
  // Monge: o teto do recurso.
  assert.equal(withRules("monge", ["palma-de-ferro"], []).resource!.max, 5);
  assert.equal(
    withRules("monge", ["palma-de-ferro"], ["setimo-portal"]).resource!.max,
    7,
  );
  // Druida: cada ponto de Seiva vale o dobro; o teto da conta não muda.
  const d0 = withRules("druida", ["espinhos"], []).resource!;
  const d1 = withRules("druida", ["espinhos"], ["seiva-farta"]).resource!;
  assert.deepEqual([d0.max, d0.perPoint], [10, { stat: "poder", value: 0.01 }]);
  assert.deepEqual([d1.max, d1.perPoint], [10, { stat: "poder", value: 0.02 }]);
  // Padre: as duas skills de dano dão Graça; o Curar segue como estava.
  const pd = ["luz-sagrada", "castigo-divino", "curar"];
  const p0 = withRules("padre", pd, []);
  const p1 = withRules("padre", pd, ["graca-pela-luz"]);
  for (const id of ["luz-sagrada", "castigo-divino"]) {
    assert.equal(skillOf(p0, id).resourceGain, undefined, id);
    assert.equal(skillOf(p1, id).resourceGain, 1, id);
  }
  assert.deepEqual(skillOf(p1, "curar"), skillOf(p0, "curar"));
  // Alquimista: guardar 4 Reagentes ou mais vira guarda; as skills ficam como estavam.
  const al = ["frasco-de-acido", "fogo-alquimico"];
  const a0 = withRules("alquimista", al, []);
  const a1 = withRules("alquimista", al, ["frascos-a-mao"]);
  assert.equal(a0.resource!.states, undefined);
  assert.deepEqual(a1.resource!.states, [
    { id: "frascos-a-mao", min: 4, stat: "reducao", value: 0.06 },
  ]);
  assert.deepEqual(a1.skills, a0.skills);
  // Mago: a sequência fecha na segunda, vale menos, e a conta guarda só a anterior.
  const m0 = withRules("mago", ["seta-arcana"], []).resource!;
  const m1 = withRules("mago", ["seta-arcana"], ["sintonia-curta"]).resource!;
  assert.deepEqual([m0.streak!.at, m0.streak!.bonus, m0.max], [3, 0.3, 2]);
  assert.deepEqual([m1.streak!.at, m1.streak!.bonus, m1.max], [2, 0.25, 1]);
  assert.deepEqual(m1.streak!.extras, m0.streak!.extras);
  // Caçador: a corrida começa com o Foco cheio, e ele passa inteiro de uma sala para a outra.
  const c0 = withRules("cacador", ["rajada-dupla"], []).resource!;
  const c1 = withRules("cacador", ["rajada-dupla"], ["folego-de-caca"]).resource!;
  assert.deepEqual([c0.start, c0.carryPct], [0, 0.5]);
  assert.deepEqual([c1.start, c1.carryPct, c1.max], [100, 1, 100]);
  // Assassino: o golpe básico vem mais cedo depois de uma skill; as skills ficam como estavam.
  const as = ["estripar", "emboscada", "lamina-envenenada"];
  const s0 = withRules("assassino", as, []);
  const s1 = withRules("assassino", as, ["sem-pausa"]);
  assert.equal(s0.talents?.swingReset, undefined);
  assert.equal(s1.talents?.swingReset, 0.5);
  assert.deepEqual(s1.skills, s0.skills);
});

test("D146: a Regra vestida chega ao lutador da classe dona, uma vez só, e não ao de outra classe", () => {
  const item = (slot: string, perks: ItemPerk[]): ItemInstance =>
    ({ slot, ilvl: 300, rarity: "lendario", refine: 0, affixes: [], perks }) as never;
  const fighter = (cls: ClassId, extra: object) => {
    const h = R.referenceBalanceHero(cls, 300);
    const hs = planBuild(cls, B.jobForLevel(300), KITS_V2[cls]!.plans[0]!, B);
    return heroFighter(
      { ...h, equipment: { ...h.equipment, ...extra } },
      hs,
      {},
      B,
      R,
    );
  };
  const one = { colar: item("colar", [perkOf("setimo-portal", 1)]) };
  const two = { ...one, anel: item("anel", [perkOf("setimo-portal", 1)]) };
  assert.equal(fighter("monge", {}).resource!.max, 5);
  assert.equal(fighter("monge", one).resource!.max, 7);
  assert.deepEqual(wornPerks(two as Equipment), { "setimo-portal": 1 });
  assert.deepEqual(
    legendaryTalents(two as Equipment, "monge"),
    legendaryTalents(one as Equipment, "monge"),
  );
  assert.equal(legendaryTalents(one as Equipment, "monge").length, 1);
  // Em outra classe o perk não liga nada: o assassino não ganha o teto do monge.
  assert.deepEqual(legendaryTalents(one as Equipment, "assassino"), []);
  const plain = { colar: item("colar", []) };
  assert.deepEqual(fighter("assassino", one), fighter("assassino", plain));
  // A Regra não é perk de skill: não entra nos mods de skill nenhuma.
  assert.deepEqual(legendaryMods(one as Equipment), {});
  // A skill que a ficha mostra já sai com a Regra: a Luz Sagrada que dá 1 de Graça.
  const hero = R.referenceBalanceHero("padre", 300);
  const hs = planBuild("padre", B.jobForLevel(300), KITS_V2.padre!.plans[0]!, B);
  const worn = {
    ...hero,
    equipment: {
      ...hero.equipment,
      colar: item("colar", [perkOf("graca-pela-luz", 1)]),
    } as Equipment,
  };
  assert.equal(heroSkillDef(worn, hs, "luz-sagrada", B)!.resourceGain, 1);
  assert.equal(heroSkillDef(worn, hs, "luz-sagrada", B, false)!.resourceGain, undefined);
  // E o tooltip do item mostra a frase com a classe dona.
  assert.deepEqual(itemTooltip(worn.equipment.colar as ItemInstance).perks, [
    {
      text: "Aspecto · Graça pela Luz: a Luz Sagrada e o Castigo Divino dão 1 de Graça cada.",
      cls: "padre",
    },
  ]);
});

// ---------------------------------------------------------------- D147: o perk de Elo

const ELOS: Record<ClassId, string> = {
  guerreiro: "resposta-de-ferro",
  paladino: "fe-que-guarda",
  monge: "palma-serena",
  padre: "abrigo-da-luz",
  druida: "raiz-brava",
  alquimista: "gatilho-acido",
  mago: "choque-termico",
  cacador: "chuva-certeira",
  assassino: "veia-aberta",
};

test("D147: cada classe tem um Elo, sem tamanho, que só vale para ela e diz a skill que dispara", () => {
  for (const cls of CLASS_IDS) {
    assert.deepEqual(rulePerks(cls, "elo"), [ELOS[cls]], cls);
    // A Regra da classe segue sendo uma só, e não é o Elo.
    assert.equal(rulePerks(cls).length, 1, cls);
    assert.notEqual(rulePerks(cls)[0], ELOS[cls]);
    const elo = ELOS[cls];
    for (const kit of Object.values(KITS_V2))
      assert.ok(!kit.skills.some((sk) => sk.id === elo), elo);
    const p = perkOf(elo, 1);
    assert.equal(perkKind(p), "elo");
    assert.equal(perkClass(p), cls);
    assert.equal(perkValue(p), 1);
    assert.equal(perkValue({ skill: elo, value: 0.3 }), 1);
    assert.equal(perkRangeText(elo), null);
    assert.deepEqual(perkMods(p), []);
    assert.match(perkText(p)!, /^Elo · .+: .+\.$/, elo);
    // As skills que disparam são do kit da classe dona.
    const triggers = perkTriggers(p);
    assert.ok(triggers.length > 0, elo);
    for (const id of triggers)
      assert.ok(KITS_V2[cls]!.skills.some((sk) => sk.id === id), `${elo} ${id}`);
    assert.ok(perkTalents(p, cls).length > 0, elo);
    for (const other of CLASS_IDS)
      if (other !== cls) assert.deepEqual(perkTalents(p, other), [], elo);
  }
  // A Regra e o perk de skill não disparam por skill nenhuma.
  assert.deepEqual(perkTriggers(perkOf("setimo-portal", 1)), []);
  assert.deepEqual(perkTriggers(perkOf("seta-arcana", 0.1)), []);
  assert.equal(perkKind(perkOf("setimo-portal", 1)), "regra");
});

test("D147: o Elo põe na skill que dispara o efeito do texto, com o número fixo, e não mexe nas outras", () => {
  /** O que o Elo acrescenta na skill `id`: os efeitos e os ganchos a mais. */
  const added = (cls: ClassId, slots: string[], id: string) => {
    const a = withRules(cls, slots, []);
    const b = withRules(cls, slots, [ELOS[cls]]);
    const sa = skillOf(a, id);
    const sb = skillOf(b, id);
    // As outras skills, o recurso e as regras da classe ficam como estavam.
    for (const sk of a.skills)
      if (sk.id !== id) assert.deepEqual(skillOf(b, sk.id), sk, sk.id);
    assert.deepEqual(b.resource, a.resource);
    assert.deepEqual(b.talents, a.talents);
    // O que a skill já fazia segue igual, na mesma ordem: o Elo só acrescenta no fim.
    assert.deepEqual(sb.effects.slice(0, sa.effects.length), sa.effects, id);
    const ha = sa.hooks ?? [];
    const hb = sb.hooks ?? [];
    assert.deepEqual(hb.slice(0, ha.length), ha, id);
    assert.deepEqual(
      { ...sb, effects: sa.effects, hooks: sa.hooks },
      { ...sa, effects: sa.effects, hooks: sa.hooks },
      id,
    );
    return {
      effects: sb.effects.slice(sa.effects.length),
      hooks: hb.slice(ha.length),
    };
  };
  assert.deepEqual(
    added("guerreiro", ["muralha-de-ferro", "golpe-provocador"], "muralha-de-ferro"),
    { effects: [], hooks: [{ on: "contraGolpe", coef: 0.6 }] },
  );
  assert.deepEqual(
    added("paladino", ["julgamento", "golpe-sagrado"], "julgamento"),
    {
      effects: [],
      hooks: [
        {
          on: "gasto",
          min: 3,
          effects: [
            {
              type: "escudo",
              target: "proprio",
              pctMaxHp: 0.04,
              durationMs: 10_000,
              keep: true,
            },
          ],
        },
      ],
    },
  );
  assert.deepEqual(
    added("monge", ["palma-de-ferro", "purgar-tormento"], "palma-de-ferro"),
    { effects: [{ type: "purga", pct: 0.15 }], hooks: [] },
  );
  assert.deepEqual(added("padre", ["luz-sagrada", "curar"], "luz-sagrada"), {
    effects: [
      {
        type: "escudo",
        target: "aliado",
        coefMatk: 0.05,
        durationMs: 8000,
        keep: true,
      },
    ],
    hooks: [],
  });
  assert.deepEqual(added("druida", ["raizes", "espinhos"], "raizes"), {
    effects: [
      {
        type: "dot",
        element: "magico",
        coefPerSec: 0.04,
        durationMs: 8000,
        targets: "area",
      },
    ],
    hooks: [],
  });
  assert.deepEqual(
    added("alquimista", ["frasco-de-acido", "catalisar"], "frasco-de-acido"),
    { effects: [{ type: "catalisar", pct: 0.3 }], hooks: [] },
  );
  assert.deepEqual(added("mago", ["meteoro", "lanca-de-gelo"], "meteoro"), {
    effects: [],
    hooks: [{ on: "bonus", when: "estado", state: "gelado", value: 0.3 }],
  });
  assert.deepEqual(
    added("cacador", ["chuva-de-flechas", "foco-mortal"], "chuva-de-flechas"),
    {
      effects: [
        {
          type: "buff",
          target: "proprio",
          stat: "critico",
          value: 0.06,
          durationMs: 4000,
        },
        {
          type: "buff",
          target: "proprio",
          stat: "multCritico",
          value: 0.12,
          durationMs: 4000,
        },
      ],
      hooks: [],
    },
  );
  assert.deepEqual(added("assassino", ["estripar", "emboscada"], "estripar"), {
    effects: [{ type: "catalisar", pct: 0.06 }],
    hooks: [],
  });
});

test("D147: sem a skill que dispara num slot, o Elo não muda nada; em toda bifurcação dela, ele entra", () => {
  for (const cls of CLASS_IDS) {
    const elo = ELOS[cls];
    const triggers = perkTriggers(perkOf(elo, 1));
    const kit = KITS_V2[cls]!;
    const others = kit.skills
      .map((sk) => sk.id)
      .filter((id) => !triggers.includes(id))
      .slice(0, 4);
    assert.deepEqual(withRules(cls, others, [elo]), withRules(cls, others, []), elo);
    for (const id of triggers) {
      const rule = perkTalents(perkOf(elo, 1), cls);
      for (const forks of FORKS) {
        const hs = { ...allSkills(cls, [id]), forks: { [id]: forks } };
        const size = (rules: typeof rule) => {
          const sk = skillOf(
            compileBuildV2(kit, hs, { hands: 1, aps: 1 }, B, {}, rules),
            id,
          );
          return sk.effects.length + (sk.hooks ?? []).length;
        };
        assert.ok(size(rule) > size([]), `${elo} ${id} ${forks.join("")}`);
      }
    }
  }
});

test("D147: o Elo vestido chega ao lutador da classe dona e aparece no tooltip com a classe", () => {
  const item = (slot: string, perks: ItemPerk[]): ItemInstance =>
    ({ slot, ilvl: 300, rarity: "lendario", refine: 0, affixes: [], perks }) as never;
  const hero = R.referenceBalanceHero("assassino", 300);
  const hs = planBuild("assassino", B.jobForLevel(300), KITS_V2.assassino!.plans[0]!, B);
  const worn = {
    ...hero,
    equipment: {
      ...hero.equipment,
      anel: item("anel", [perkOf("veia-aberta", 1)]),
      colar: item("colar", [perkOf("sem-pausa", 1)]),
    } as Equipment,
  };
  // A Regra e o Elo vestidos juntos: os dois valem.
  assert.equal(legendaryTalents(worn.equipment, "assassino").length, 2);
  assert.deepEqual(legendaryTalents(worn.equipment, "monge"), []);
  assert.deepEqual(legendaryMods(worn.equipment), {});
  const last = (on: boolean) =>
    heroSkillDef(worn, hs, "estripar", B, on)!.effects.at(-1);
  assert.deepEqual(last(true), { type: "catalisar", pct: 0.06 });
  assert.notEqual(last(false)?.type, "catalisar");
  const f = heroFighter(worn, hs, {}, B, R);
  assert.equal(f.talents?.swingReset, 0.5);
  assert.deepEqual(skillOf(f, "estripar").effects.at(-1), {
    type: "catalisar",
    pct: 0.06,
  });
  assert.deepEqual(itemTooltip(worn.equipment.anel as ItemInstance).perks, [
    {
      text: "Elo · Veia Aberta: o Estripar rompe os DoTs do alvo: o veneno da Lâmina Envenenada e todo outro dano contínuo, de qualquer aliado, causam na hora 6% do que faltava e continuam.",
      cls: "assassino",
    },
  ]);
});

// ---------------------------------------------------------------- D148: a Terceira via

const VIAS: Record<ClassId, { id: string; skill: string }> = {
  guerreiro: { id: "avalanche", skill: "golpe-esmagador" },
  paladino: { id: "arco-de-luz", skill: "golpe-sagrado" },
  padre: { id: "onda-de-luz", skill: "curar" },
  druida: { id: "estacao-das-chuvas", skill: "rejuvenescer" },
  mago: { id: "estrela-cadente", skill: "meteoro" },
  cacador: { id: "pulso-firme", skill: "tiro-carregado" },
  assassino: { id: "beijo-da-vibora", skill: "lamina-envenenada" },
  monge: { id: "divida-alheia", skill: "purgar-tormento" },
  alquimista: { id: "acido-vivo", skill: "frasco-de-acido" },
};
/** A skill da via compilada na build, no rank e nas bifurcações dados, com a via vestida ou não. */
const viaSkill = (
  cls: ClassId,
  forks: (ForkPick | null)[],
  on: boolean,
  rank = 10,
): SkillDef => {
  const { id, skill } = VIAS[cls];
  const base = allSkills(cls, [skill]);
  const hs: HeroSkillsV2 = {
    ...base,
    ranks: { ...base.ranks, [skill]: rank },
    forks: { [skill]: forks },
  };
  return skillOf(
    compileBuildV2(
      KITS_V2[cls]!,
      hs,
      { hands: 1, aps: 1 },
      B,
      {},
      on ? perkTalents(perkOf(id, 1), cls) : [],
    ),
    skill,
  );
};

test("D148: cada classe tem uma Terceira via, sem tamanho, que só vale para ela e diz a bifurcação que toma", () => {
  for (const cls of CLASS_IDS) {
    const { id, skill } = VIAS[cls];
    assert.deepEqual(rulePerks(cls, "via"), [id], cls);
    const p = perkOf(id, 1);
    assert.equal(perkKind(p), "via");
    assert.equal(perkClass(p), cls);
    assert.deepEqual(perkTriggers(p), [skill]);
    const content = kitSkill(cls, skill);
    const fork = perkFork(p);
    assert.ok(fork, id);
    assert.equal(fork.skill, skill);
    assert.equal(fork.fork, 1);
    assert.match(fork.text, /^[A-ZÀ-Ú0-9]/);
    assert.equal(PERKS[id]!.min, 1);
    assert.equal(PERKS[id]!.max, 1);
    assert.equal(perkRangeText(id), null);
    const text = perkText(p)!;
    assert.ok(text.startsWith("Terceira via · "), text);
    assert.ok(text.includes(`no lugar da 2ª bifurcação de ${content.name}, `), text);
    // De outra classe, nada; e os outros tipos não têm bifurcação.
    const other = CLASS_IDS.find((c) => c !== cls)!;
    assert.deepEqual(perkTalents(p, other), []);
    assert.equal(perkFork(perkOf(rulePerks(cls)[0]!, 1)), null);
    assert.equal(perkFork(perkOf(rulePerks(cls, "elo")[0]!, 1)), null);
    assert.equal(perkFork(perkOf(skill, PERKS[skill]!.max)), null);
    assert.equal(perkPool(cls).length, 11, cls);
  }
});

test("D148: a Terceira via entra no lugar da 2ª bifurcação, seja qual for a escolhida ali, e a 1ª segue valendo", () => {
  for (const cls of CLASS_IDS) {
    const { id } = VIAS[cls];
    for (const first of [null, "a", "b"] as const) {
      const c = viaSkill(cls, [first, null], true);
      // A, B ou nada na 2ª: com a via, a skill é a mesma.
      assert.deepEqual(viaSkill(cls, [first, "a"], true), c, `${id} ${first}a`);
      assert.deepEqual(viaSkill(cls, [first, "b"], true), c, `${id} ${first}b`);
      // E não é a A nem a B, nem a skill sem a 2ª bifurcação.
      for (const second of [null, "a", "b"] as const)
        assert.notDeepEqual(
          viaSkill(cls, [first, second], false),
          c,
          `${id} ${first}${second}`,
        );
    }
    // A 1ª bifurcação continua do jogador: A e B dão skills diferentes por baixo da via.
    assert.notDeepEqual(
      viaSkill(cls, ["a", null], true),
      viaSkill(cls, ["b", null], true),
      id,
    );
  }
});

test("D148: a via vale com a bifurcação ainda fechada, e não faz nada com a skill fora dos slots", () => {
  for (const cls of CLASS_IDS) {
    const { id, skill } = VIAS[cls];
    // Rank 5: a 2ª bifurcação abre no 8.
    assert.ok(B.cfg.build.forkRanks[1]! > 5);
    assert.notDeepEqual(
      viaSkill(cls, [null, null], true, 5),
      viaSkill(cls, [null, null], false, 5),
      id,
    );
    const others = KITS_V2[cls]!.skills
      .map((sk) => sk.id)
      .filter((x) => x !== skill)
      .slice(0, 4);
    assert.deepEqual(withRules(cls, others, [id]), withRules(cls, others, []), id);
  }
});

test("D148: o que cada Terceira via põe na skill", () => {
  const on = (cls: ClassId) => viaSkill(cls, [null, null], true);
  const off = (cls: ClassId) => viaSkill(cls, [null, null], false);
  // Guerreiro: cada Golpe Esmagador da luta deixa o seguinte 4% mais forte, até 20%.
  assert.deepEqual(on("guerreiro").hooks, [
    ...(off("guerreiro").hooks ?? []),
    { on: "bonus", when: "repetido", value: 0.04, max: 5 },
  ]);
  // Paladino: o golpe pega mais um inimigo, inteiro.
  assert.equal(effect(on("paladino"), "dano").jumps, 1);
  assert.equal(effect(off("paladino"), "dano").jumps, undefined);
  // Monge: o apagado vira dano no alvo.
  assert.equal(effect(on("monge"), "purga").focusPct, 1);
  assert.equal(effect(off("monge"), "purga").focusPct, undefined);
  // Padre: um salto, com um terço da cura, só em aliado abaixo de metade da vida (D155).
  const cura = effect(on("padre"), "cura");
  assert.equal(cura.jumps, 1);
  near(cura.jumpScale!, 1 / 3, "onda-de-luz");
  assert.equal(cura.jumpBelow, 0.5);
  near(cura.coefMatk!, effect(off("padre"), "cura").coefMatk!, "a cura em quem foi mirado não muda");
  // Druida: o mesmo total em 60% do tempo.
  const [h1, h0] = [effect(on("druida"), "hot"), effect(off("druida"), "hot")];
  near(h1.durationMs, h0.durationMs * 0.6, "estacao: tempo");
  near(
    h1.coefMatkPerSec! * h1.durationMs,
    h0.coefMatkPerSec! * h0.durationMs,
    "estacao: total",
  );
  // Alquimista: um ácido de 10 s a mais, físico; o resto do frasco fica.
  const dots = (s: SkillDef) => s.effects.filter((e) => e.type === "dot");
  assert.equal(dots(off("alquimista")).length, 0);
  const acid = effect(on("alquimista"), "dot");
  assert.equal(acid.durationMs, 10_000);
  assert.equal(acid.element, "fisico");
  // 8% do ATQ por segundo no rank 1; cresce com o rank na mesma razão do golpe (120% ATQ no rank 1),
  // como as opções da árvore.
  near(
    acid.coefPerSec / effect(on("alquimista"), "dano").parts[0]!.coef,
    0.08 / 1.2,
    "acido: cresce com o rank como o golpe",
  );
  near(
    effect(on("alquimista"), "dano").parts[0]!.coef,
    effect(off("alquimista"), "dano").parts[0]!.coef,
    "o golpe do frasco não muda",
  );
  // Mago: sem conjuração, metade da recarga, 60% do dano.
  assert.ok(!on("mago").castMs);
  assert.ok(off("mago").castMs! > 0);
  near(on("mago").cooldownMs, off("mago").cooldownMs / 2, "estrela: recarga");
  near(
    effect(on("mago"), "dano").parts[0]!.coef,
    effect(off("mago"), "dano").parts[0]!.coef * 0.6,
    "estrela: dano",
  );
  // Caçador: o crítico devolve 10 de Foco.
  assert.deepEqual(on("cacador").hooks, [
    ...(off("cacador").hooks ?? []),
    { on: "critico", resource: 10 },
  ]);
  // Assassino: 3% do veneno da Lâmina vira cura.
  assert.equal(effect(on("assassino"), "dot").leech, 0.03);
  assert.equal(effect(off("assassino"), "dot").leech, undefined);
});

test("D148: a via vestida chega ao lutador da classe dona, junto do Aspecto e do Elo, e aparece no tooltip", () => {
  const item = (slot: string, perks: ItemPerk[]): ItemInstance =>
    ({ slot, ilvl: 300, rarity: "lendario", refine: 0, affixes: [], perks }) as never;
  const hero = R.referenceBalanceHero("guerreiro", 300);
  const plan = KITS_V2.guerreiro!.plans.find((p) => p.id === "berserker-solo")!;
  const hs = planBuild("guerreiro", B.jobForLevel(300), plan, B);
  assert.ok(hs.slots.includes("golpe-esmagador"));
  const worn = {
    ...hero,
    equipment: {
      ...hero.equipment,
      // Um perk por item (o 2º só na Arma Suprema): cada tipo no seu.
      anel: item("anel", [perkOf("avalanche", 1)]),
      colar: item("colar", [perkOf(rulePerks("guerreiro")[0]!, 1)]),
      botas: {
        ...(hero.equipment.botas as ItemInstance),
        rarity: "lendario",
        perks: [perkOf(rulePerks("guerreiro", "elo")[0]!, 1)],
      },
    } as Equipment,
  };
  assert.equal(
    legendaryTalents(worn.equipment, "guerreiro").length,
    ["avalanche", rulePerks("guerreiro")[0]!, rulePerks("guerreiro", "elo")[0]!]
      .map((skill) => perkTalents(perkOf(skill, 1), "guerreiro").length)
      .reduce((a, b) => a + b, 0),
  );
  assert.ok(legendaryTalents(worn.equipment, "guerreiro").some((m) => m.kind === "via"));
  assert.deepEqual(legendaryTalents(worn.equipment, "monge"), []);
  assert.deepEqual(legendaryMods(worn.equipment), {});
  const ramp = (s: SkillDef | null) =>
    (s?.hooks ?? []).find((k) => k.on === "bonus" && k.when === "repetido");
  // O plano escolhe o Executar na 2ª bifurcação: com a via, ele sai e entra a Avalanche.
  const executar = (s: SkillDef | null) =>
    (s?.hooks ?? []).some((k) => k.on === "bonus" && k.when === "alvoAbaixo");
  const withVia = heroSkillDef(worn, hs, "golpe-esmagador", B, true);
  const without = heroSkillDef(worn, hs, "golpe-esmagador", B, false);
  assert.deepEqual(ramp(withVia), { on: "bonus", when: "repetido", value: 0.04, max: 5 });
  assert.equal(executar(withVia), false);
  assert.equal(ramp(without), undefined);
  assert.equal(executar(without), true);
  const f = heroFighter(worn, hs, {}, B, R);
  assert.ok(ramp(skillOf(f, "golpe-esmagador")));
  // A via do guerreiro num paladino fica no item e não liga nada.
  const pal = R.referenceBalanceHero("paladino", 300);
  const palHs = planBuild("paladino", B.jobForLevel(300), KITS_V2.paladino!.plans[0]!, B);
  const palWorn = { ...pal, equipment: { ...pal.equipment, anel: worn.equipment.anel } as Equipment };
  assert.deepEqual(
    heroFighter(palWorn, palHs, {}, B, R).skills,
    heroFighter(pal, palHs, {}, B, R).skills,
  );
  assert.deepEqual(itemTooltip(worn.equipment.anel as ItemInstance).perks, [
    {
      text: "Terceira via · Avalanche: no lugar da 2ª bifurcação de Golpe Esmagador, cada Golpe Esmagador da luta deixa o seguinte 4% mais forte, até 20%.",
      cls: "guerreiro",
    },
  ]);
});

test("D148: o sorteio foge dos tipos pedidos (a regra da Arma Suprema) e, sem saída, volta ao que há", () => {
  const r = rng(11);
  for (const cls of CLASS_IDS) {
    // O outro perk é de número: o que rola é o Aspecto, o Elo ou a Terceira via, os três saem.
    const special = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const p = rollPerk(cls, [], r, ["numero"]);
      assert.notEqual(perkKind(p), "numero");
      special.add(p.skill);
    }
    assert.equal(special.size, 3, cls);
    // O outro é a Terceira via: sai número, Aspecto ou Elo, nunca outra via.
    for (let i = 0; i < 200; i++)
      assert.notEqual(perkKind(rollPerk(cls, [VIAS[cls].id], r, ["via"])), "via");
    // Sem nenhum tipo livre, o sorteio não trava: sai do que não foi excluído.
    const p = rollPerk(cls, [VIAS[cls].id], r, ["numero", "regra", "elo", "via"]);
    assert.notEqual(p.skill, VIAS[cls].id);
  }
});
