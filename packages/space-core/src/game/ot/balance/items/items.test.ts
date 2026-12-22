import assert from "node:assert/strict";
import test from "node:test";

import { Rng } from "../../../rng.ts";
import { fight, randomSource } from "../combat/fight.ts";
import { AFFIXES, type ClassId } from "../content.ts";
import type { BalanceHero, ItemInstance } from "../equipment.ts";
import { heroFighter } from "../fighter.ts";
import { balance as B } from "../formulas.ts";
import { reference as R } from "../reference.ts";
import { referenceSkills } from "../sim/encounters.ts";
import { referenceBuild } from "../sim/referenceBuild.ts";
import { compileSkillV2 } from "../skills/v2/compile.ts";
import { KITS_V2 } from "../skills/v2/index.ts";
import { planBuild } from "../skills/v2/plan.ts";
import { autoEquip } from "./autoequip.ts";
import {
  affixCount,
  affixRange,
  allowedAffixes,
  generateItem,
  itemName,
  materialOf,
  rollAffixes,
  rollAffixValue,
  upgradeAffixesToD64,
} from "./generate.ts";
import { jobXpBonus, LEGENDARIES, legendaryMods } from "./legendary.ts";
import {
  dismantle,
  refinable,
  refineAttempt,
  refineChanceOf,
  refineCostOf,
  reforge,
} from "./smith.ts";
import { itemTooltip, itemVisual } from "./view.ts";

// Itens (spec §9): geração, Ferreiro, lendários, auto-equipar e tooltip.

const rng = (seed: number) => randomSource(new Rng(seed));

test("material por faixa de iL, nome e sufixo do afixo principal", () => {
  assert.equal(materialOf(1), "Ferro");
  assert.equal(materialOf(50), "Ferro");
  assert.equal(materialOf(51), "Bronze");
  assert.equal(materialOf(500), "Vazio");
  const it: ItemInstance = {
    slot: "arma",
    family: "machado",
    ilvl: 120,
    rarity: "raro",
    refine: 0,
    affixes: [
      { id: "VIT", value: 2 },
      { id: "FOR", value: 4 },
    ],
  };
  assert.equal(itemName(it), "Machado de Aço do Touro");
  assert.equal(itemName({ ...it, affixes: [] }), "Machado de Aço");
  assert.equal(itemName(it, "Machado do Rugido"), "Machado do Rugido");
});

test("afixos: quantos (raridade + 1 em colar e anel), onde saem e dentro da faixa", () => {
  assert.equal(affixCount("arma", "comum"), 0);
  assert.equal(affixCount("elmo", "raro"), 2);
  assert.equal(affixCount("colar", "raro"), 3);
  assert.equal(affixCount("anel", "lendario"), 4);
  assert.ok(allowedAffixes("secundaria", "escudo").includes("defPct"));
  assert.ok(!allowedAffixes("secundaria", "focus").includes("defPct"));
  assert.ok(allowedAffixes("elmo", undefined).includes("cooldownPct"));
  assert.ok(!allowedAffixes("arma", undefined).includes("hpPct"));
  const r = rng(11);
  for (let i = 0; i < 300; i++) {
    const affixes = rollAffixes("anel", 200, 4, r);
    assert.equal(
      new Set(affixes.map((a) => a.id)).size,
      affixes.length,
      "afixo repetido",
    );
    for (const a of affixes) {
      const def = AFFIXES[a.id];
      if (def.scale === "pct")
        assert.ok(
          a.value >= def.min! - 1e-9 && a.value <= def.max! + 1e-9,
          a.id,
        );
      else {
        const nominal =
          def.scale === "atributo" ? B.attributeAffix(200) : B.ratingAffix(200);
        assert.ok(
          a.value >= nominal * 0.8 - 0.01 && a.value <= nominal * 1.2 + 0.01,
          `${a.id}: ${a.value}`,
        );
      }
    }
  }
});

test("gerar item: mesma semente, mesmo item", () => {
  const a = generateItem(
    { slot: "armadura", weight: "media" },
    77,
    "epico",
    rng(5),
  );
  const b = generateItem(
    { slot: "armadura", weight: "media" },
    77,
    "epico",
    rng(5),
  );
  assert.deepEqual(a, b);
  assert.equal(a.affixes.length, 3);
  assert.equal(a.refine, 0);
});

const sword = (refine: number): ItemInstance => ({
  slot: "arma",
  family: "espada",
  ilvl: 100,
  rarity: "raro",
  refine,
  affixes: [],
});

test("refino: o que refina, custo em ouro + minério da região", () => {
  assert.ok(refinable(sword(0)));
  assert.ok(
    refinable({
      slot: "secundaria",
      offhand: "escudo",
      ilvl: 1,
      rarity: "comum",
      refine: 0,
      affixes: [],
    }),
  );
  assert.ok(
    !refinable({
      slot: "secundaria",
      offhand: "focus",
      ilvl: 1,
      rarity: "comum",
      refine: 0,
      affixes: [],
    }),
  );
  assert.ok(
    !refinable({
      slot: "anel",
      ilvl: 1,
      rarity: "comum",
      refine: 0,
      affixes: [],
    }),
  );
  // Nível 100: a unidade é 50 × (1 + 100/20) = 300 de ouro.
  assert.deepEqual(refineCostOf(sword(8)), {
    gold: 300 * 12,
    ore: { material: "Bronze", count: 1 },
  });
  assert.deepEqual(refineCostOf(sword(19)), {
    gold: 300 * 950,
    ore: { material: "Bronze", count: 2 },
  });
  assert.equal(refineCostOf(sword(20)), null);
});

test("refino (D158): até o +8 é certo; até o +15 a falha só custa; do +16 ao +20 cai 1 (ou gasta a Pedra)", () => {
  const r = rng(99);
  const rate = (from: number) => {
    let up = 0;
    for (let i = 0; i < 20_000; i++) {
      const out = refineAttempt(sword(from), r);
      if (out.ok && out.outcome.kind === "subiu") up++;
    }
    return up / 20_000;
  };
  assert.equal(rate(7), 1);
  assert.ok(Math.abs(rate(8) - 0.95) < 0.01);
  assert.ok(Math.abs(rate(19) - 0.5) < 0.015);
  let sawFail = false;
  let sawDrop = false;
  let sawProtect = false;
  for (let i = 0; i < 200; i++) {
    const safe = refineAttempt(sword(14), r);
    if (safe.ok && safe.outcome.kind === "falhou") {
      sawFail = true;
      assert.equal(safe.outcome.item.refine, 14);
    }
    const risky = refineAttempt(sword(15), r);
    if (risky.ok && risky.outcome.kind === "caiu") {
      sawDrop = true;
      assert.equal(risky.outcome.item.refine, 14);
    }
    const prot = refineAttempt(sword(16), r, { protect: true });
    if (prot.ok && prot.outcome.kind === "protegido") {
      sawProtect = true;
      assert.ok(prot.stoneUsed);
      assert.equal(prot.outcome.item.refine, 16);
    }
  }
  assert.ok(sawFail && sawDrop && sawProtect);
  assert.deepEqual(refineAttempt(sword(20), r), {
    ok: false,
    error: "no-maximo",
  });
});

test("refino (D158): cada falha deixa aquele nível mais fácil naquele item, e o +20 zera a conta", () => {
  const lose = { next: () => 0.999999 };
  const win = { next: () => 0 };
  const go = (it: ItemInstance, r: typeof lose, protect = false) => {
    const out = refineAttempt(it, r, { protect });
    assert.ok(out.ok);
    return out.outcome;
  };
  const near = (a: number, b: number) =>
    assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
  // +17 → +18 falha duas vezes com a Pedra: a chance sobe 5 pontos por vez.
  let it = sword(17);
  near(refineChanceOf(it), 0.6);
  it = go(it, lose, true).item;
  near(refineChanceOf(it), 0.65);
  it = go(it, lose, true).item;
  near(refineChanceOf(it), 0.7);
  assert.deepEqual(it.fails, { 18: 2 });
  // Sem Pedra cai para o +16, onde ainda não falhou; ao voltar, a chance do +18 está maior.
  it = go(it, lose).item;
  assert.equal(it.refine, 16);
  near(refineChanceOf(it), 0.65);
  it = go(it, win).item;
  assert.equal(it.refine, 17);
  near(refineChanceOf(it), 0.75);
  assert.deepEqual(it.fails, { 18: 3 });
  // Do +19 ao +20, a 11ª tentativa é certa.
  let last = sword(19);
  for (let i = 0; i < 10; i++) last = go(last, lose, true).item;
  near(refineChanceOf(last), 1);
  const top = go(last, lose, true);
  assert.equal(top.kind, "subiu");
  assert.equal(top.item.refine, 20);
  assert.ok(!("fails" in top.item));
  // O nível por onde o item não volta mais sai da conta: o +10 não cai.
  let low = go(sword(9), lose).item;
  assert.deepEqual(low.fails, { 10: 1 });
  low = go(low, win).item;
  assert.equal(low.refine, 10);
  assert.ok(!("fails" in low));
});

test("refino (D158): o ouro médio até cada degrau de força é o da escada de 10, com bem menos azar", () => {
  // Em unidades de 50 × (1 + iL/20). A escada velha, sem Pedra: +5 58, +6 106, +7 188, +8 430,
  // +9 1.264, +10 5.112 (84 tentativas; 1 em 20 gastava 14.442, 2,8 vezes a média).
  const r = rng(158);
  const N = 6_000;
  const steps = [10, 12, 14, 16, 18, 20];
  const spent = steps.map(() => [] as number[]);
  let tries = 0;
  const cost = Array.from({ length: 20 }, (_, i) => refineCostOf(sword(i))!.gold / 300);
  for (let n = 0; n < N; n++) {
    let it = sword(0);
    let gold = 0;
    let next = 0;
    while (it.refine < 20) {
      gold += cost[it.refine]!;
      tries++;
      const out = refineAttempt(it, r);
      assert.ok(out.ok);
      it = out.outcome.item;
      while (next < steps.length && it.refine >= steps[next]!)
        spent[next++]!.push(gold);
    }
  }
  const mean = spent.map((x) => x.reduce((a, b) => a + b, 0) / N);
  const old = [58, 106, 188, 430, 1_264, 5_112];
  mean.forEach((m, i) =>
    assert.ok(
      Math.abs(m / old[i]! - 1) < 0.06,
      `+${steps[i]}: ${m.toFixed(0)} contra ${old[i]}`,
    ),
  );
  assert.ok(tries / N < 35, `${(tries / N).toFixed(1)} tentativas até o +20`);
  const sorted = [...spent[5]!].sort((a, b) => a - b);
  const p95 = sorted[Math.floor(N * 0.95)]!;
  assert.ok(p95 / mean[5]! < 2.2, `p95 ${p95.toFixed(0)}`);
});

test("reforja mantém raridade, refino e lendário; desmonte dá minério pela raridade", () => {
  const item: ItemInstance = {
    ...generateItem({ slot: "anel" }, 300, "lendario", rng(3)),
    refine: 0,
    legendary: "x",
  };
  const again = reforge(item, rng(4));
  assert.equal(again.rarity, "lendario");
  assert.equal(again.legendary, "x");
  assert.equal(again.affixes.length, item.affixes.length);
  assert.notDeepEqual(again.affixes, item.affixes);
  assert.deepEqual(dismantle(item), {
    ore: { material: "Obsidiana", count: 16 },
    essence: 2,
  });
  assert.deepEqual(dismantle(sword(0)), {
    ore: { material: "Bronze", count: 4 },
    essence: 0,
  });
});

test("lendários: o efeito único muda a skill na compilação", () => {
  const legendary = (id: string): ItemInstance => {
    const def = LEGENDARIES.find((l) => l.id === id)!;
    return {
      ...def.base,
      ilvl: 100,
      rarity: "lendario",
      refine: 0,
      affixes: [],
      legendary: id,
    } as ItemInstance;
  };
  // Os perks são escritos contra a build nova (D90): a skill do kit, com e sem o lendário vestido.
  const skill = (cls: ClassId, id: string, arma?: string) =>
    compileSkillV2(
      KITS_V2[cls]!.skills.find((s) => s.id === id)!,
      { rank: 1 },
      {
        extra: arma
          ? (legendaryMods({ arma: legendary(arma) as never })[id] ?? [])
          : [],
      },
    );
  const plain = skill("cacador", "chuva-de-flechas");
  const withBow = skill("cacador", "chuva-de-flechas", "arco-do-vendaval");
  assert.ok(
    Math.abs(withBow.ownCooldownCut! - plain.ownCooldownCut! - 0.2) < 1e-12,
  );

  const hot = (arma?: string) => {
    const e = skill("druida", "rejuvenescer", arma).effects[0]!;
    assert.ok(e.type === "hot");
    return e.coefMatkPerSec!;
  };
  assert.ok(
    Math.abs(hot("bastao-do-carvalho-velho") / hot() - 1.12) < 1e-12,
  );

  assert.ok(
    !skill("guerreiro", "grito-de-guerra").effects.some(
      (e) => e.type === "dano",
    ),
  );
  assert.ok(
    skill("guerreiro", "grito-de-guerra", "machado-do-rugido").effects.some(
      (e) => e.type === "dano",
    ),
  );

  assert.equal(
    jobXpBonus({ elmo: legendary("coroa-do-mentor") as never }),
    0.05,
  );
});

test("Cajado da Aurora: a chance de não gastar mana dá mais Curar quando a mana acaba", () => {
  const casts = (worn: boolean) => {
    const hero = R.referenceBalanceHero("padre", 100);
    const hs = planBuild(
      "padre",
      B.jobForLevel(100),
      KITS_V2.padre!.plans[0]!,
      B,
    );
    hs.slots = ["curar"];
    hs.ai["curar"] = [{ kind: "sempre" }];
    if (worn)
      hero.equipment.arma = {
        ...hero.equipment.arma!,
        rarity: "lendario",
        legendary: "cajado-da-aurora",
      };
    const base = heroFighter(hero, hs, {
      potions: { hp: 0, mp: 0, stock: 0 },
    });
    assert.equal(
      base.skills[0]!.hooks?.some((h) => h.on === "semCusto") ?? false,
      worn,
    );
    const f = {
      ...base,
      // Curar caro de propósito, para a mana acabar e a chance fazer diferença.
      skills: base.skills.map((s) => ({ ...s, manaPct: 0.5 })),
    };
    const r = fight(
      [f],
      [
        {
          archetype: "chefe",
          level: 100,
          hp: 1e15,
          autoRaw: 0,
          attacksPerSecond: 0.5,
        },
      ],
      {
        maxSeconds: 120,
        mode: "esperado",
      },
    );
    return r.heroes[0]!.casts["curar"] ?? 0;
  };
  assert.ok(casts(true) > casts(false));
});

test("auto-equipar: troca pelo que dá mais dano; colar e anel entram (D112); +14 só com confirmação", () => {
  const hero: BalanceHero = R.referenceBalanceHero("cacador", 100);
  const hs = referenceSkills("cacador", 4, 49, false, B);
  const weak: ItemInstance = {
    slot: "arma",
    family: "arco",
    ilvl: 60,
    rarity: "comum",
    refine: 0,
    affixes: [],
  };
  const strong: ItemInstance = {
    slot: "arma",
    family: "arco",
    ilvl: 100,
    rarity: "epico",
    refine: 12,
    affixes: [],
  };
  const ring: ItemInstance = {
    slot: "anel",
    ilvl: 100,
    rarity: "lendario",
    refine: 0,
    affixes: [{ id: "DES", value: 50 }],
  };
  const start = { ...hero, equipment: { ...hero.equipment, arma: weak } };
  const r = autoEquip(start, hs, [strong, ring]);
  assert.equal(r.equipment.arma, strong);
  assert.equal(r.equipment.anel, ring, "não vestiu o anel melhor");
  assert.equal(r.changes.length, 2);

  const keep = {
    ...hero,
    equipment: { ...hero.equipment, arma: { ...weak, refine: 14 } },
  };
  const k = autoEquip(keep, hs, [strong]);
  assert.equal(k.equipment.arma!.refine, 14);
  assert.equal(k.needsConfirmation.length, 1);
  assert.equal(
    autoEquip(hero, hs, [weak]).changes.length,
    0,
    "trocou por um pior",
  );
});

test("auto-equipar: o Alquimista não cura por magia, e a nota dele sobe com o dano (Fase 5)", () => {
  // A nota de suporte media a cura pelo MATQ. A dele sai da poção que arremessa, que não lê o
  // equipamento dele: com a conta antiga o automático trocava a adaga por um cetro e a DES por INT.
  const b = referenceBuild("alquimista", 150, "grupo");
  const hero = b.hero;
  const dagger = hero.equipment.arma!;
  assert.equal(dagger.family, "adaga");
  const scepter: ItemInstance = { ...dagger, family: "cetro" };
  assert.equal(
    autoEquip(hero, b.skills, [scepter]).changes.length,
    0,
    "trocou a adaga por um cetro igual",
  );
  const better: ItemInstance = { ...dagger, refine: dagger.refine + 4 };
  assert.equal(autoEquip(hero, b.skills, [better]).equipment.arma, better);

  const helm = hero.equipment.elmo!;
  const bare: BalanceHero = {
    ...hero,
    equipment: { ...hero.equipment, elmo: { ...helm, affixes: [] } },
  };
  const withInt: ItemInstance = {
    ...helm,
    affixes: [{ id: "INT", value: 20 }],
  };
  const withDes: ItemInstance = {
    ...helm,
    affixes: [{ id: "DES", value: 20 }],
  };
  assert.equal(
    autoEquip(bare, b.skills, [withInt, withDes]).equipment.elmo,
    withDes,
    "preferiu INT a DES",
  );
});

test("tooltip e visual: base, refino, afixos com diferença para o vestido", () => {
  const it: ItemInstance = {
    slot: "arma",
    family: "cajado",
    ilvl: 100,
    rarity: "epico",
    refine: 18,
    affixes: [
      { id: "INT", value: 4 },
      { id: "matkPct", value: 0.03 },
    ],
  };
  const t = itemTooltip(it, {
    ...it,
    refine: 0,
    affixes: [{ id: "INT", value: 3 }],
  });
  assert.equal(t.requiredLevel, 95);
  assert.equal(
    t.base.find((b) => b.label === "MATQ")!.value,
    Math.round(252 * 1.15 * 1.57 * 1.6),
  );
  assert.equal(t.affixes[0]!.delta, 1);
  assert.equal(t.affixes[1]!.text, "+3,0% MATQ");
  assert.deepEqual(itemVisual(it), {
    silhouette: "cajado",
    material: "Bronze",
    rarityColor: "roxo",
    refineGlow: "particulas",
    supreme: false,
  });
});

test("D64: a raridade sobe a faixa do afixo; o raro sorteia igual a antes; o item antigo vai para a faixa nova no mesmo ponto", () => {
  // Atributo no iL 40: indicado 2,0 → raro 1,6–2,4, épico 1,8–2,6, lendário 2,0–2,8.
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
  const r = (rar: "raro" | "epico" | "lendario") => affixRange("VIT", 40, rar, B);
  near(r("raro").min, 1.6);
  near(r("raro").max, 2.4);
  near(r("epico").min, 1.8);
  near(r("epico").max, 2.6);
  near(r("lendario").min, 2.0);
  near(r("lendario").max, 2.8);
  // Afixo de %: a faixa da tabela × (1 + desvio).
  near(affixRange("mpPct", 40, "epico", B).max, 0.04 * 1.1);
  // O mesmo número do sorteio: raro igual ao de antes (indicado × (0,8 + 0,4 × u)); épico +10% do indicado.
  const fixed = (u: number) => ({ next: () => u });
  assert.equal(rollAffixValue("VIT", 40, fixed(0.25), B), Math.round(2 * (0.8 + 0.4 * 0.25) * 100) / 100);
  assert.equal(rollAffixValue("VIT", 40, fixed(0.25), B, "epico"), 2);
  // No mesmo iL, o épico nunca sai abaixo do piso do raro (e tem um afixo a mais).
  for (let i = 0; i < 200; i++) {
    const it = generateItem({ slot: "colar" }, 70, "epico", randomSource(new Rng(i + 1)), B);
    for (const a of it.affixes) {
      const f = affixRange(a.id, 70, "epico", B);
      assert.ok(a.value >= f.min - 0.01 && a.value <= f.max + 0.01, `${a.id} ${a.value}`);
    }
  }
  // O colar épico do iL 40 sorteado antes da D64 (VIT 1,7, quase no piso de 1,6–2,4) vai para 1,9
  // (o mesmo ponto em 1,8–2,6); o % sobe 10%; o raro não muda.
  const old: ItemInstance = {
    slot: "colar",
    ilvl: 40,
    rarity: "epico",
    refine: 0,
    affixes: [
      { id: "VIT", value: 1.7 },
      { id: "mpPct", value: 0.032 },
    ],
  };
  const up = upgradeAffixesToD64(old, B);
  near(up.affixes[0]!.value, 1.9);
  near(up.affixes[1]!.value, 0.0352);
  const rare = { ...old, rarity: "raro" as const };
  assert.equal(upgradeAffixesToD64(rare, B), rare);
  // A dica mostra a faixa do afixo.
  assert.equal(itemTooltip(up).affixes[0]!.range, "1,8–2,6");
});
