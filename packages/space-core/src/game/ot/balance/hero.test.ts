import assert from "node:assert/strict";
import test from "node:test";

import { Rng } from "../../rng.ts";
import { resetAllocation } from "./attributes.ts";
import { fight, randomSource } from "./combat/fight.ts";
import { CLASS_IDS, CLASSES } from "./content.ts";
import { cannotEquip } from "./equipment.ts";
import { balance as B } from "./formulas.ts";
import {
  type HeroV5,
  type OwnedItem,
  applyRun,
  accountLevel,
  autoEquipBag,
  balanceHero,
  buyAmmo,
  buyCommonItem,
  buyPotions,
  createHero,
  discardItem,
  dismantleItem,
  dismantleItems,
  equipItem,
  evolveTier,
  fitItemRules,
  ITEM_RULES,
  fitVault,
  fitWornGear,
  heroAs,
  onClass,
  heroRunFighter,
  raiseAttributes,
  refineItem,
  respecAttributes,
  respecSkills,
  sellItem,
  sellItems,
  setBelt,
  startDojo,
  stopDojo,
  switchClass,
  unequipItem,
  vaultMoveMany,
} from "./hero.ts";
import { generateItem, materialOf } from "./items/generate.ts";
import { stoneMatters } from "./items/smith.ts";
import { buyBackPrice } from "./npcs/merchant.ts";
import { freshHeroSkills } from "./skills/tree.ts";

// O herói v5 (Fase 8): criação e cada ação do jogador.

let n = 0;
const id = () => `i${++n}`;
const rng = (seed = 1) => randomSource(new Rng(seed));
const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
  assert.ok(r.ok, JSON.stringify(r));
  return r as Extract<T, { ok: true }>;
};
const own = (
  base: Parameters<typeof generateItem>[0],
  ilvl = 1,
  rarity: Parameters<typeof generateItem>[2] = "comum",
): OwnedItem => ({
  ...generateItem(base, ilvl, rarity, rng(ilvl), B),
  uid: id(),
});

test("jogador novo de cada classe: nível 1, kit de referência (Raro +8) que ele veste, 100 poções de vida e de mana, flechas no caçador (D37)", () => {
  for (const cls of CLASS_IDS) {
    const h = createHero(cls, id);
    assert.equal(h.level, 1);
    assert.equal(h.skills.tier, 1);
    assert.ok(h.skills.slots.length > 0, cls);
    const worn = Object.values(h.equipment);
    assert.ok(worn.length >= 5, cls);
    for (const it of worn)
      assert.equal(cannotEquip(balanceHero(h), it!, B), null, cls);
    assert.equal(h.potions.hp.pequena, 100);
    assert.equal(h.potions.mp.pequena, 100);
    assert.ok(
      Object.values(h.equipment).every(
        (x) => x!.rarity === "raro" && x!.refine === 8,
      ),
      cls,
    );
    assert.deepEqual(h.belt, { hp: "pequena", mp: "pequena" });
    assert.equal((h.ammo.comum ?? 0) > 0, cls === "cacador");
    assert.equal(new Set(worn.map((x) => x!.uid)).size, worn.length);
    // Já luta: o lutador sai do herói salvo.
    const f = heroRunFighter(h);
    assert.equal(f.cls, cls);
    assert.equal(f.potions.hpStock, 100);
    assert.equal(CLASSES[cls].role, f.role);
  }
});

test("atributos sobem com os pontos do nível; a redistribuição cobra do 2º em diante", () => {
  let h: HeroV5 = { ...createHero("mago", id), level: 10, gold: 6000 };
  h = ok(raiseAttributes(h, { INT: 30 })).hero;
  assert.equal(h.attrs.INT, 31);
  assert.deepEqual(raiseAttributes(h, { INT: 100 }), {
    ok: false,
    error: "sem-pontos",
  });
  const first = ok(respecAttributes(h));
  assert.equal(first.cost, 0);
  assert.equal(first.hero.attrs.INT, 1);
  const second = ok(respecAttributes(first.hero));
  assert.equal(second.cost, 5000);
  assert.equal(second.hero.gold, 1000);
  assert.deepEqual(respecAttributes(second.hero), {
    ok: false,
    error: "sem-ouro",
  });
  assert.equal(ok(respecSkills({ ...h, gold: 0 })).cost, 0);
});

test("equipar troca com a mochila; a mochila tem teto; a arma de 2 mãos devolve o escudo", () => {
  let h = createHero("guerreiro", id);
  const axe = own({ slot: "arma", family: "espada" }, 1, "raro");
  h = { ...h, bag: [axe] };
  const r = ok(equipItem(h, axe.uid));
  assert.equal(r.hero.equipment.arma?.uid, axe.uid);
  assert.equal(r.hero.bag.length, 1);
  // Machado de 2 mãos: entra e o escudo volta para a mochila.
  const two = own({ slot: "arma", family: "machado" });
  const withAxe = ok(equipItem({ ...r.hero, bag: [two] }, two.uid));
  assert.equal(withAxe.hero.equipment.arma?.uid, two.uid);
  assert.equal(withAxe.hero.equipment.secundaria, undefined);
  assert.deepEqual(withAxe.hero.bag.map((x) => x.slot).sort(), [
    "arma",
    "secundaria",
  ]);
  // A mochila não tem limite (28/11/2026): desvestir com 300 itens na mochila vai.
  const full: HeroV5 = {
    ...h,
    bag: Array.from({ length: 300 }, () => own({ slot: "anel" })),
  };
  assert.equal(ok(unequipItem(full, "elmo")).hero.bag.length, 301);
  assert.equal(equipItem(h, "nao-existe").ok, false);
  const wrong = own({ slot: "arma", family: "cajado" });
  assert.deepEqual(equipItem({ ...h, bag: [wrong] }, wrong.uid), {
    ok: false,
    error: "classe-nao-usa",
  });
});

test("auto-equipar veste a arma melhor e devolve a do kit para a mochila", () => {
  const h: HeroV5 = { ...createHero("cacador", id), level: 10 };
  const bow = own({ slot: "arma", family: "arco" }, 10, "raro");
  const r = ok(autoEquipBag({ ...h, bag: [bow] }));
  assert.equal(r.hero.equipment.arma?.uid, bow.uid);
  assert.ok(r.hero.bag.some((x) => x.uid === h.equipment.arma!.uid));
  assert.equal(r.changed, 1);
});

test("Mercador: poções, munição e Comum pelo preço do tier; venda a 10%", () => {
  let h: HeroV5 = { ...createHero("cacador", id), level: 100, gold: 100_000 };
  const p = ok(buyPotions(h, "hp", "pequena", 10));
  assert.equal(p.hero.potions.hp.pequena, 110);
  assert.equal(p.cost, 10 * Math.ceil(0.25 * B.lacaioGold(100)));
  // D35: a grande custa e cura 3×, com recarga de 3 s.
  const g = ok(buyPotions(p.hero, "hp", "grande", 2));
  assert.equal(g.cost, 2 * 3 * Math.ceil(0.25 * B.lacaioGold(100)));
  const belted = ok(setBelt(g.hero, "hp", "grande")).hero;
  const f = heroRunFighter(belted);
  assert.equal(f.potions.hpStock, 2);
  assert.equal(f.potions.hpCooldownMs, 3000);
  assert.equal(f.potions.hp, 3 * heroRunFighter(p.hero).potions.hp);
  h = ok(buyAmmo(p.hero, "afiada", 2)).hero;
  assert.equal(h.ammo.afiada, 200);
  const c = ok(buyCommonItem(h, { slot: "anel" }, id, rng()));
  assert.equal(c.item.ilvl, 100);
  assert.equal(c.item.rarity, "comum");
  const s = ok(sellItem(c.hero, c.item.uid, false));
  assert.equal(s.gold, Math.floor(0.1 * 20 * B.lacaioGold(100)));
  assert.deepEqual(buyPotions({ ...h, gold: 0 }, "mp", "pequena", 1), {
    ok: false,
    error: "sem-ouro",
  });
  assert.deepEqual(buyPotions(h, "mp", "pequena", 0), {
    ok: false,
    error: "quantidade-invalida",
  });
  const refined = { ...own({ slot: "elmo", weight: "media" }), refine: 14 };
  assert.deepEqual(sellItem({ ...h, bag: [refined] }, refined.uid, false), {
    ok: false,
    error: "confirmacao",
  });
});

test("Ferreiro: refino cobra ouro e minério, a Pedra só se gasta do +16 ao +20; desmontar dá minério", () => {
  const sword = own({ slot: "arma", family: "espada" }, 100, "raro");
  const mat = materialOf(100);
  let h: HeroV5 = {
    ...createHero("guerreiro", id),
    level: 100,
    gold: 1e7,
    bag: [sword],
    ores: { [mat]: 100 },
    stones: 1,
  };
  for (let i = 0; i < 8; i++)
    h = ok(refineItem(h, sword.uid, rng(i), false)).hero;
  const it = h.bag.find((x) => x.uid === sword.uid)!;
  assert.equal(it.refine, 8);
  assert.equal(h.ores[mat], 100 - 8);
  assert.deepEqual(refineItem({ ...h, ores: {} }, sword.uid, rng(), false), {
    ok: false,
    error: "sem-minerio",
  });
  // A Pedra pedida onde ela não serve é ignorada: sem pedra, o +8 → +9 refina (26/11/2026, o pedido
  // preso de outro item travava o refino com "sem pedra").
  const noStone = ok(refineItem({ ...h, stones: 0 }, sword.uid, rng(9), true));
  assert.equal(noStone.hero.stones, 0);
  assert.equal(stoneMatters(it), false);
  // Do +15 em diante ela serve: pedir sem ter recusa (não refina sem a proteção pedida).
  const high = { ...it, refine: 15 };
  assert.equal(stoneMatters(high), true);
  assert.deepEqual(
    refineItem({ ...h, stones: 0, bag: [high] }, sword.uid, rng(), true),
    { ok: false, error: "sem-pedra" },
  );
  const d = ok(dismantleItem(h, sword.uid));
  assert.equal(d.hero.ores[mat], h.ores[mat]! + 4);
  assert.equal(d.hero.bag.length, 0);
  assert.equal(ok(discardItem({ ...h }, sword.uid)).hero.bag.length, 0);
});

test("o cofre do Banqueiro voltou (28/11/2026): da conta e só de itens; o ouro do cofre de antes vai para a mão, uma vez", () => {
  const ring = own({ slot: "anel" });
  const kept = own({ slot: "anel" }, 50, "raro");
  const old = {
    ...createHero("mago", id),
    gold: 1000,
    bag: [ring],
    vault: { gold: 500, items: [kept], expansions: 2 },
  } as HeroV5;
  const f = fitVault(old);
  assert.equal(f.gold, 500);
  assert.equal(f.hero.gold, 1500);
  assert.deepEqual(f.hero.vault, { items: [kept] });
  // Uma vez só: na forma de agora, nada muda.
  assert.deepEqual(fitVault(f.hero), { hero: f.hero, gold: 0 });
  // A leitura do servidor faz o mesmo e avisa para gravar; os itens ficam no cofre.
  const read = checkHero(JSON.parse(JSON.stringify(old)), B, { fitGear: true });
  assert.ok(read.ok && read.vaultGold === 500 && read.vaultFit);
  assert.ok(read.ok && read.hero.bag.length === 1 && read.hero.vault?.items.length === 1);
  // Guardar e retirar: tudo ou nada.
  const g = ok(vaultMoveMany(f.hero, "guardar", [ring.uid]));
  assert.deepEqual(g.hero.bag, []);
  assert.deepEqual(
    g.hero.vault!.items.map((x) => x.uid),
    [kept.uid, ring.uid],
  );
  assert.deepEqual(vaultMoveMany(g.hero, "guardar", [ring.uid]), {
    ok: false,
    error: "item-nao-encontrado",
  });
  assert.deepEqual(vaultMoveMany(g.hero, "retirar", [kept.uid, kept.uid]), {
    ok: false,
    error: "lista-invalida",
  });
  const t = ok(vaultMoveMany(g.hero, "retirar", [kept.uid, ring.uid]));
  assert.equal(t.hero.bag.length, 2);
  assert.deepEqual(t.hero.vault, { items: [] });
  assert.deepEqual(vaultMoveMany(createHero("mago", id), "retirar", ["x"]), {
    ok: false,
    error: "item-nao-encontrado",
  });
  // Sem limite: 300 itens na mochila e 300 no cofre passam no esquema.
  const big: HeroV5 = {
    ...t.hero,
    bag: Array.from({ length: 300 }, () => own({ slot: "anel" }, 50, "raro")),
    vault: {
      items: Array.from({ length: 300 }, () => own({ slot: "anel" }, 50, "raro")),
    },
  };
  assert.equal(checkHero(big).ok, true);
  // O mesmo item na mochila e no cofre: recusa (nada é consertado em silêncio).
  const dup = { ...old, vault: { items: [ring] } };
  assert.match(
    (checkHero(JSON.parse(JSON.stringify(dup)), B, { fitGear: true }) as { reason: string }).reason,
    /item repetido/,
  );
});

test("Dojô: o tempo vira Proficiência ao parar; não começa duas vezes", () => {
  let h = createHero("padre", id);
  h = ok(startDojo(h, 0)).hero;
  assert.equal(startDojo(h, 1).ok, false);
  const hours = B.dojoHoursTo(100);
  const r = ok(stopDojo(h, Math.ceil(hours * 3600 * 1000) + 1000, 0));
  assert.equal(r.hero.proficiency, 100);
  assert.equal(r.hero.dojo, null);
  assert.equal(stopDojo(r.hero, 0, 0).ok, false);
});

test("Mestre: evolui no marco com os pontos gastos", () => {
  const h: HeroV5 = { ...createHero("druida", id), level: 30, job: 20 };
  const r = evolveTier(h);
  // Com pontos sobrando o Mestre recusa; gastos (ou sem onde pôr), evolui.
  if (!r.ok) assert.equal(r.error, "pontos-nao-gastos");
  else assert.equal(r.hero.skills.tier, 2);
});

test("a corrida fecha no herói: XP, ouro, todos os itens na mochila (sem limite), poções e munição gastas", () => {
  const h: HeroV5 = {
    ...createHero("cacador", id),
    potions: {
      hp: { pequena: 10, media: 0, grande: 0 },
      mp: { pequena: 5, media: 0, grande: 0 },
    },
    ammo: { comum: 50, afiada: 30 },
    bag: Array.from({ length: 39 }, () => own({ slot: "anel" })),
  };
  const loot = [own({ slot: "colar" }), own({ slot: "colar" })];
  const r = ok(
    applyRun(h, {
      xp: B.xpTotalAt(5),
      jobXp: 0,
      gold: 1234,
      items: loot,
      ores: { [materialOf(1)]: 4 },
      stones: 1,
      potionsUsed: { hp: 3, mp: 1 },
      ammoUsed: 40,
    }),
  );
  assert.equal(r.hero.level, 5);
  assert.equal(r.hero.gold, 1234);
  // A mochila não tem limite (28/11/2026): os 2 itens entram nos 39 que havia.
  assert.equal(r.hero.bag.length, 41);
  assert.deepEqual(r.left, []);
  assert.deepEqual(
    r.hero.bag.slice(-2).map((x) => x.uid),
    loot.map((x) => x.uid),
  );
  assert.deepEqual(r.hero.potions.hp.pequena, 7);
  assert.deepEqual(r.hero.potions.mp.pequena, 4);
  // A afiada (melhor) sai primeiro.
  assert.deepEqual(r.hero.ammo, { comum: 40, afiada: 0 });
  assert.equal(r.hero.stones, 1);
});

test("estoques separados de poção no motor: vida e mana gastam cada uma a sua", () => {
  const h = {
    ...createHero("mago", id),
    potions: {
      hp: { pequena: 0, media: 0, grande: 0 },
      mp: { pequena: 3, media: 0, grande: 0 },
    },
  };
  const f = heroRunFighter(h);
  const r = fight(
    [f],
    [
      {
        archetype: "chefe",
        level: 1,
        hp: 1e9,
        autoRaw: f.stats.hp * 0.2,
        attacksPerSecond: 1,
      },
    ],
    { maxSeconds: 30, mode: "aleatorio", random: rng(3) },
  );
  // Sem poção de vida ele não bebe vida; a de mana segue a dela.
  assert.equal(r.heroes[0]!.hpPotions, 0);
  assert.ok(r.heroes[0]!.carry.hpPots === 0);
  assert.ok((r.heroes[0]!.carry.mpPots ?? 3) <= 3);
});

// ------------------------------------------------------------ o documento lido do banco

import { checkHero } from "./heroSchema.ts";

test("o herói salvo passa na conferência; documento torto volta com o motivo (sem conserto silencioso)", () => {
  for (const cls of CLASS_IDS) {
    const h = createHero(cls, id);
    const back = JSON.parse(JSON.stringify(h));
    assert.deepEqual(
      checkHero(back),
      {
        ok: true,
        hero: back,
        gearMoved: 0,
        itemsRescaled: 0,
        vaultGold: 0,
        vaultFit: false,
        rosterFit: false,
      },
      cls,
    );
  }
  const h = createHero("guerreiro", id);
  const bad = (x: unknown) => {
    const r = checkHero(x);
    assert.equal(r.ok, false);
    return r.ok ? "" : r.reason;
  };
  assert.match(bad({ ...h, v: 4 }), /forma/);
  assert.match(bad({ ...h, attrs: { ...h.attrs, FOR: 300 } }), /atributos/);
  const dup = { ...h.equipment.elmo!, slot: "elmo" as const };
  assert.match(bad({ ...h, bag: [dup] }), /repetido/);
  assert.match(
    bad({
      ...h,
      equipment: {
        ...h.equipment,
        arma: { ...h.equipment.arma!, family: "cajado" },
      },
    }),
    /arma: classe-nao-usa/,
  );
  // A mochila não tem limite (28/11/2026): 41 itens passam.
  assert.equal(
    checkHero({
      ...h,
      bag: Array.from({ length: 41 }, () => own({ slot: "anel" })),
    }).ok,
    true,
  );
});

test("regra de item que mudou (27/11/2026): a peça que não cabe sai para a mochila (sem limite); a arma fica e o escudo sai; nível baixo continua vestido", () => {
  const mage = createHero("mago", id);
  const dagger: OwnedItem = { ...mage.equipment.arma!, uid: "adaga", family: "adaga" };
  // O mago gravado com adaga (antes de 27/11/2026): a leitura sem ajuste recusa o herói.
  const old: HeroV5 = { ...mage, equipment: { ...mage.equipment, arma: dagger } };
  assert.match((checkHero(old) as { reason: string }).reason, /arma: classe-nao-usa/);
  const fit = fitWornGear(old, B);
  assert.deepEqual(fit.moved.map((x) => x.uid), ["adaga"]);
  assert.equal(fit.hero.equipment.arma, undefined);
  assert.ok(fit.hero.bag.some((x) => x.uid === "adaga"));
  const read = checkHero(old, B, { fitGear: true });
  assert.ok(read.ok && read.gearMoved === 1 && !read.hero.equipment.arma);
  // Com a mochila grande (40 e mais), a peça entra nela (a mochila não tem limite desde 28/11/2026).
  const full: HeroV5 = {
    ...old,
    bag: Array.from({ length: 40 }, () => own({ slot: "anel" })),
  };
  const moved = fitWornGear(full, B).hero;
  assert.equal(moved.bag.length, 41);
  assert.ok(moved.bag.some((x) => x.uid === "adaga"));
  // Arma de 2 mãos com escudo: confere na ordem de vestir; sai o escudo, a arma fica.
  const w = createHero("guerreiro", id);
  const axe: OwnedItem = { ...w.equipment.arma!, uid: "machado", family: "machado" };
  const both: HeroV5 = { ...w, equipment: { ...w.equipment, arma: axe } };
  assert.ok(both.equipment.secundaria, "o guerreiro começa de escudo");
  const fit2 = fitWornGear(both, B);
  assert.equal(fit2.hero.equipment.arma?.uid, "machado");
  assert.equal(fit2.hero.equipment.secundaria, undefined);
  // Dentro das regras: nada muda (o mesmo objeto), e o requisito de nível não tira a peça.
  const fine = createHero("guerreiro", id);
  assert.equal(fitWornGear(fine, B).hero, fine);
  const high: HeroV5 = {
    ...fine,
    equipment: { ...fine.equipment, arma: { ...fine.equipment.arma!, ilvl: 300 } },
  };
  assert.equal(fitWornGear(high, B).moved.length, 0);
});

test("D64: o herói de antes da faixa por raridade tem os afixos de épico e lendário levados uma vez; o novo já nasce na regra", () => {
  const fresh = createHero("guerreiro", id);
  assert.equal(fresh.itemRules, ITEM_RULES);
  assert.equal(fitItemRules(fresh, B).hero, fresh);
  const epic = (uid: string) => ({
    uid,
    slot: "colar" as const,
    ilvl: 40,
    rarity: "epico" as const,
    refine: 0,
    affixes: [{ id: "VIT" as const, value: 1.7 }],
  });
  const rare: OwnedItem = { ...epic("raro-1"), rarity: "raro" };
  const old: HeroV5 = {
    ...fresh,
    itemRules: undefined,
    equipment: { colar: epic("vestido") },
    bag: [epic("mochila"), rare],
    vault: { gold: 0, expansions: 0, items: [epic("cofre")] },
  };
  const r = fitItemRules(old, B);
  assert.equal(r.rescaled, 3);
  assert.equal(r.hero.itemRules, ITEM_RULES);
  const vit = (it: OwnedItem | undefined) => it!.affixes[0]!.value;
  assert.equal(vit(r.hero.equipment.colar), 1.9);
  assert.equal(vit(r.hero.bag[0]), 1.9);
  assert.equal(vit(r.hero.bag[1]), 1.7, "o raro não muda");
  assert.equal(vit(r.hero.vault!.items[0]), 1.9);
  // Uma vez só: ler de novo não sobe outra vez.
  assert.equal(fitItemRules(r.hero, B).rescaled, 0);
  // A leitura do servidor faz o mesmo (com o ajuste do que está vestido).
  const read = checkHero(JSON.parse(JSON.stringify(old)), B, { fitGear: true });
  assert.ok(read.ok && read.itemsRescaled === 3 && read.hero.itemRules === ITEM_RULES);
});

test("D158: o item da escada de 10 dobra o número uma vez, com a mesma força; a conta do Reencantar sai; o que já era da D64 não sobe de faixa de novo", () => {
  const fresh = createHero("guerreiro", id);
  const was = (uid: string, refine: number, more: object = {}) =>
    ({
      ...own({ slot: "elmo", weight: "pesada" }, 40, "epico"),
      uid,
      refine,
      ...more,
    }) as OwnedItem;
  const worn = was("vestido", 7);
  const zero = was("sem-refino", 0);
  const other = createHero("mago", id);
  const old: HeroV5 = {
    ...fresh,
    itemRules: 1,
    equipment: { ...fresh.equipment, elmo: worn as never },
    bag: [was("mochila", 10, { reenchants: 3 }), zero],
    vault: { gold: 0, expansions: 0, items: [was("cofre", 4)] },
    roster: {
      mago: {
        job: 1,
        jobXp: 0,
        proficiency: 0,
        proficiencyXp: 0,
        attrs: other.attrs,
        attrPoints: 0,
        skills: other.skills,
        equipment: { colar: { ...own({ slot: "colar" }, 1), uid: "do-mago", refine: 0 } },
        belt: other.belt,
      },
    } as unknown as HeroV5["roster"],
  };
  const r = fitItemRules(old, B);
  assert.equal(r.hero.itemRules, 2);
  assert.equal(r.hero.equipment.elmo!.refine, 14);
  assert.deepEqual(
    r.hero.equipment.elmo!.affixes,
    worn.affixes,
    "o afixo já estava na faixa da D64",
  );
  assert.equal(r.hero.bag[0]!.refine, 20);
  assert.ok(!("reenchants" in r.hero.bag[0]!));
  assert.equal(r.hero.bag[1], zero, "sem refino, o item é o mesmo");
  assert.equal(r.hero.vault!.items[0]!.refine, 8);
  assert.equal(fitItemRules(r.hero, B).rescaled, 0);
  const doc = JSON.parse(JSON.stringify({ ...old, roster: undefined }));
  const read = checkHero(doc, B, { fitGear: true });
  assert.ok(read.ok, read.ok ? "" : read.reason);
  assert.equal(read.hero.equipment.elmo!.refine, 14);
  assert.equal(read.hero.bag[0]!.refine, 20);
  // As falhas guardadas passam no esquema; uma chave fora da escada não.
  const kept = (fails: object) =>
    checkHero(
      JSON.parse(
        JSON.stringify({
          ...fresh,
          bag: [{ ...zero, refine: 16, fails }],
        }),
      ),
      B,
    );
  const good = kept({ 17: 2, 18: 1 });
  assert.ok(good.ok, good.ok ? "" : good.reason);
  assert.deepEqual(good.hero.bag[0]!.fails, { 17: 2, 18: 1 });
  assert.ok(!kept({ 21: 1 }).ok);
  assert.ok(!kept({ 18: 0 }).ok);
});

test("um herói por classe (D160): Proficiência, ouro, mochila e cofre são da conta; nível, job, atributos, skills e o kit vestido são de cada classe", () => {
  const ring = own({ slot: "anel" }, 1, "raro");
  const g: HeroV5 = {
    ...createHero("guerreiro", id),
    level: 40,
    xp: 12_345,
    job: 25,
    jobXp: 999,
    proficiency: 300,
    proficiencyXp: 50,
    gold: 777,
    attrs: { FOR: 60, AGI: 1, VIT: 40, INT: 1, DES: 20, SOR: 1 },
    attrResets: 1,
    bag: [ring],
    autoEquip: false,
  };
  const uidsOf = (e: HeroV5["equipment"]) =>
    Object.values(e)
      .map((x) => x!.uid)
      .sort();
  const kit = uidsOf(g.equipment);
  const r = ok(switchClass(g, "mago", id));
  assert.equal(r.created, true);
  const m = r.hero;
  assert.equal(m.cls, "mago");
  // A classe nova nasce do zero; da conta ela herda só a Proficiência (e o ouro, que é de todos).
  assert.deepEqual(
    [m.level, m.xp, m.job, m.jobXp, m.attrResets],
    [1, 0, 1, 0, 0],
  );
  assert.deepEqual([m.proficiency, m.proficiencyXp, m.gold], [300, 50, 777]);
  assert.deepEqual(m.attrs, resetAllocation(B));
  assert.ok(!raiseAttributes(m, { INT: 30 }).ok, "os pontos são os do nível 1");
  assert.deepEqual(m.skills, createHero("mago", id).skills);
  // A classe nova veste o kit do herói novo; o do guerreiro fica guardado nele, sem passar pela mochila.
  for (const it of Object.values(m.equipment))
    assert.equal(cannotEquip(balanceHero(m), it!, B), null);
  assert.deepEqual(
    m.bag.map((x) => x.uid),
    [ring.uid],
  );
  assert.deepEqual(uidsOf(m.roster!.guerreiro!.equipment), kit);
  assert.equal(checkHero(JSON.parse(JSON.stringify(m))).ok, true);

  // O nível e o job sobem para a classe que correu; os do guerreiro ficam como estavam.
  const ran = ok(
    applyRun(m, {
      xp: 1_000_000,
      jobXp: 1_000_000,
      gold: 0,
      items: [],
      ores: {},
      stones: 0,
      potionsUsed: { hp: 0, mp: 0 },
      ammoUsed: 0,
    }),
  ).hero;
  assert.ok(ran.level > 1 && ran.job > 1);
  const back = ok(switchClass(ran, "guerreiro", id));
  assert.equal(back.created, false);
  assert.deepEqual(
    [
      back.hero.level,
      back.hero.xp,
      back.hero.job,
      back.hero.proficiency,
      back.hero.attrs.FOR,
      back.hero.attrResets,
    ],
    [40, 12_345, 25, 300, 60, 1],
  );
  assert.equal(back.hero.roster!.mago!.level, ran.level);
  assert.deepEqual(uidsOf(back.hero.equipment), kit);
  assert.equal(back.hero.roster!.mago!.job, ran.job);
  assert.equal(back.hero.roster!.guerreiro, undefined);
  assert.equal(checkHero(JSON.parse(JSON.stringify(back.hero))).ok, true);
  // De volta ao mago: o mesmo de antes, sem kit novo.
  const again = ok(switchClass(back.hero, "mago", id));
  assert.equal(again.created, false);
  assert.deepEqual(again.hero.equipment, ran.equipment);
  assert.deepEqual([again.hero.level, again.hero.xp], [ran.level, ran.xp]);
  // O treino no Dojô é da conta: vale para a classe que treinou e para a que volta depois.
  const trained = ok(
    stopDojo(ok(startDojo(again.hero, 0)).hero, 10 * 3_600_000, 0),
  ).hero;
  assert.ok(trained.proficiency > 300);
  assert.equal(
    ok(switchClass(trained, "guerreiro", id)).hero.proficiency,
    trained.proficiency,
  );

  // `onClass`: o fim de uma corrida que saiu com outra classe vai para ela, e a classe em uso fica.
  const credited = onClass(back.hero, "mago", (x) => ({
    ...x,
    jobXp: x.jobXp + 1,
  }));
  assert.equal(credited.cls, "guerreiro");
  assert.equal(credited.job, 25);
  assert.equal(credited.roster!.mago!.jobXp, ran.jobXp + 1);
  assert.equal(heroAs(credited, "druida"), null);
  assert.equal(heroAs(credited, "mago")!.cls, "mago");

  assert.deepEqual(switchClass(m, "mago", id), {
    ok: false,
    error: "mesma-classe",
  });
  assert.deepEqual(switchClass(ok(startDojo(m, 0)).hero, "druida", id), {
    ok: false,
    error: "treinando",
  });
  // O caçador novo ganha flechas quando a conta não tem nenhuma.
  assert.equal(
    ok(switchClass({ ...m, ammo: {} }, "cacador", id)).hero.ammo.comum,
    500,
  );
  // Com o "escolher o melhor" ligado, a classe nova passa pela escolha da mochila; nada se perde.
  const better = own({ slot: "anel" }, 40, "epico");
  const auto = ok(
    switchClass({ ...g, autoEquip: true, bag: [better] }, "druida", id),
  ).hero;
  const all = [
    ...Object.values(auto.equipment).map((x) => x!.uid),
    ...auto.bag.map((x) => x.uid),
  ];
  assert.ok(all.includes(better.uid));
  assert.equal(new Set(all).size, all.length);
  assert.equal(checkHero(JSON.parse(JSON.stringify(auto))).ok, true);

  // A conferência da leitura olha cada classe guardada.
  const twice = {
    ...m,
    bag: [...m.bag, m.roster!.guerreiro!.equipment.arma!],
  };
  assert.match(
    (checkHero(JSON.parse(JSON.stringify(twice))) as { reason: string }).reason,
    /item repetido/,
  );
  const both = { ...m, roster: { ...m.roster, mago: m.roster!.guerreiro } };
  assert.match(
    (checkHero(JSON.parse(JSON.stringify(both))) as { reason: string }).reason,
    /classe em uso/,
  );
  const over = {
    ...m,
    roster: {
      guerreiro: {
        ...m.roster!.guerreiro!,
        attrs: { ...m.roster!.guerreiro!.attrs, FOR: 9999 },
      },
    },
  };
  assert.match(
    (checkHero(JSON.parse(JSON.stringify(over))) as { reason: string }).reason,
    /^guerreiro: atributos/,
  );
});

test("D160: o preço da poção e da munição segue o maior nível da conta, não o do herói de nível 1", () => {
  const main: HeroV5 = {
    ...createHero("guerreiro", id),
    level: 500,
    gold: 100_000,
    autoEquip: false,
  };
  const alt = ok(switchClass(main, "cacador", id)).hero;
  assert.deepEqual([alt.level, accountLevel(alt)], [1, 500]);
  assert.equal(accountLevel(createHero("mago", id)), 1);
  const cost = (h: HeroV5) => h.gold - ok(buyPotions(h, "hp", "pequena", 10)).hero.gold;
  assert.equal(cost(alt), cost(main));
  const arrows = (h: HeroV5) => h.gold - ok(buyAmmo(h, "comum", 1)).hero.gold;
  assert.equal(arrows(alt), arrows(main));
  // O equipamento Comum segue o nível de quem compra: é ele quem veste.
  const bow = ok(
    buyCommonItem(alt, { slot: "arma", family: "arco" }, id, rng(1), B),
  );
  assert.equal(bow.item.ilvl, 1);
});

test("D160: a conta da regra de antes — cada classe fica com o nível da conta, e a conta com a maior Proficiência; uma vez só", () => {
  const war: HeroV5 = {
    ...createHero("guerreiro", id),
    level: 120,
    xp: B.xpTotalAt(120) + 7,
    job: 60,
    proficiency: 90,
    proficiencyXp: 4,
    autoEquip: false,
  };
  const now = ok(switchClass(war, "mago", id)).hero;
  const { level: _l, xp: _x, ...saved } = now.roster!.guerreiro!;
  // Como estava gravado: mago em uso, nível da conta, e a Proficiência (maior) no guerreiro guardado.
  const old = JSON.parse(
    JSON.stringify({
      ...now,
      level: 120,
      xp: war.xp,
      proficiency: 3,
      proficiencyXp: 1,
      roster: { guerreiro: { ...saved, proficiency: 90, proficiencyXp: 4 } },
    }),
  );
  const read = checkHero(old, B, { fitGear: true });
  assert.ok(read.ok, read.ok ? "" : read.reason);
  assert.equal(read.rosterFit, true);
  const h = read.hero;
  assert.deepEqual([h.cls, h.level, h.xp], ["mago", 120, war.xp]);
  assert.deepEqual([h.proficiency, h.proficiencyXp], [90, 4]);
  assert.deepEqual(
    [h.roster!.guerreiro!.level, h.roster!.guerreiro!.xp],
    [120, war.xp],
  );
  assert.ok(!("proficiency" in h.roster!.guerreiro!));
  const again = checkHero(JSON.parse(JSON.stringify(h)), B, { fitGear: true });
  assert.ok(again.ok && !again.rosterFit);
  assert.deepEqual(again.hero, h);
  // Sem outra classe não há o que acertar.
  const one = checkHero(JSON.parse(JSON.stringify(war)), B, { fitGear: true });
  assert.ok(one.ok && !one.rosterFit);
});

test("venda e desmanche em lote: a soma dos itens, numa gravação só, tudo ou nada", () => {
  const a = own({ slot: "anel" }, 50);
  const b = own({ slot: "colar" }, 50);
  const c = { ...own({ slot: "elmo", weight: "media" }, 50), refine: 14 };
  const h: HeroV5 = {
    ...createHero("guerreiro", id),
    level: 50,
    gold: 10,
    bag: [a, b, c],
  };
  const s = ok(sellItems(h, [a.uid, b.uid], false));
  assert.equal(s.gold, buyBackPrice(a) + buyBackPrice(b));
  assert.equal(s.hero.gold, 10 + s.gold);
  assert.deepEqual(
    s.hero.bag.map((x) => x.uid),
    [c.uid],
  );
  // O +14 pede a confirmação; sem ela, nada sai (nem os outros).
  assert.deepEqual(sellItems(h, [a.uid, c.uid], false), {
    ok: false,
    error: "confirmacao",
  });
  assert.equal(ok(sellItems(h, [a.uid, b.uid, c.uid], true)).hero.bag.length, 0);
  assert.deepEqual(sellItems(h, [a.uid, "nao-tem"], false), {
    ok: false,
    error: "item-nao-encontrado",
  });
  for (const bad of [[], [a.uid, a.uid]])
    assert.deepEqual(sellItems(h, bad, false), {
      ok: false,
      error: "lista-invalida",
    });

  const d = ok(dismantleItems(h, [a.uid, b.uid, c.uid]));
  const one = [a, b, c].reduce((x, it) => ok(dismantleItem(x, it.uid)).hero, h);
  assert.deepEqual(
    [d.hero.ores, d.hero.essence, d.hero.bag],
    [one.ores, one.essence, []],
  );
  // O vestido não desmonta.
  const worn = Object.values(h.equipment).find(Boolean)!;
  assert.deepEqual(dismantleItems(h, [a.uid, worn.uid]), {
    ok: false,
    error: "item-nao-encontrado",
  });
});

// ------------------------------------------------------------ a build nova (Fase 3 do rework)

import {
  BUILD_BATCH_MAX,
  SKILLS_V1_KEEP_MS,
  buyBuildSlot,
  fitHeroSkills,
  setBuildGoal,
  setBurstHold,
  setSkillAi,
  setSkillSlots,
  spendBuildPoint,
  spendBuildPoints,
  spendSkillPoint,
  swapBuild,
} from "./hero.ts";
import {
  buildGoal,
  buildSlotCount,
  isV2,
  pointsSpentV2,
  savedBuildV2,
} from "./skills/v2/build.ts";
import { hasKitV2, KITS_V2 } from "./skills/v2/index.ts";

/** Um guerreiro como o banco guarda hoje: na build antiga, com pontos gastos e os slots dele. */
function oldWarrior(job = 150): HeroV5 {
  const h = createHero("guerreiro", id);
  const skills = freshHeroSkills("guerreiro");
  skills.tier = 4;
  for (const s of [
    "golpe-provocador",
    "grito-de-guerra",
    "muralha-de-ferro",
    "redemoinho",
    "ultima-resistencia",
    "estandarte-de-guerra",
  ])
    skills.builds[s] = { potency: 10, efficiency: 2, mechanics: {} };
  skills.builds["golpe-provocador"]!.mechanics = { "quebra-guarda": 5 };
  skills.slots = [
    "redemoinho",
    "golpe-provocador",
    "muralha-de-ferro",
    "estandarte-de-guerra",
  ];
  skills.resets = 2;
  return { ...h, level: 500, job, skills };
}

/**
 * Com as sete classes na build nova (Fase 3, peças 9 a 11), a build antiga só existe em documento
 * que ainda não foi lido. Para exercitar o caminho da classe sem kit, o teste tira o kit de uma
 * classe e devolve no fim.
 */
function withoutKit<T>(cls: HeroV5["cls"], run: () => T): T {
  const kit = KITS_V2[cls];
  delete KITS_V2[cls];
  try {
    return run();
  } finally {
    if (kit) KITS_V2[cls] = kit;
  }
}

test("build nova: herói novo de classe que já virou nasce nela; as outras seguem na antiga", () => {
  for (const cls of CLASS_IDS) {
    // Fase 3 fechada: toda classe de hoje já virou.
    assert.ok(hasKitV2(cls), cls);
    const h = createHero(cls, id);
    assert.equal(isV2(h.skills), hasKitV2(cls), cls);
    // A classe nova que entra pela tela Classes, igual.
    const other = cls === "guerreiro" ? "mago" : "guerreiro";
    const sw = ok(switchClass(createHero(other, id), cls, id)).hero;
    assert.equal(isV2(sw.skills), hasKitV2(cls), cls);
  }
  // A classe sem kit segue nascendo na build antiga, criada ou trocada pela tela Classes.
  withoutKit("cacador", () => {
    assert.ok(!hasKitV2("cacador"));
    assert.ok(!isV2(createHero("cacador", id).skills));
    const sw = ok(switchClass(createHero("guerreiro", id), "cacador", id)).hero;
    assert.ok(!isV2(sw.skills));
  });
  assert.ok(hasKitV2("cacador"));
});

test("build nova: os comandos de uma build recusam a outra, e slots e IA valem nas duas", () => {
  const w = createHero("guerreiro", id);
  // O documento que ainda não foi lido: a build antiga de uma classe que já virou.
  const m = oldWarrior();
  const rank = { kind: "rank", skill: "golpe-provocador" } as const;
  assert.equal(
    (spendSkillPoint(w, "golpe-provocador", "potencia") as { error: string })
      .error,
    "build-nova",
  );
  assert.equal(
    (spendBuildPoint(m, rank) as { error: string }).error,
    "build-antiga",
  );
  // Sem ponto no job 1; com job, gasta.
  assert.equal(
    (spendBuildPoint(w, rank) as { error: string }).error,
    "sem-pontos",
  );
  const spent = ok(spendBuildPoint({ ...w, job: 5 }, rank)).hero;
  assert.ok(isV2(spent.skills));
  assert.equal(spent.skills.ranks["golpe-provocador"], 2);
  // Em lote, na ordem: três ranks abrem a bifurcação I, que vai no mesmo comando.
  const fork = {
    kind: "bifurcacao",
    skill: "golpe-provocador",
    fork: 0,
    pick: "b",
  } as const;
  const many = ok(
    spendBuildPoints({ ...w, job: 7 }, [rank, rank, rank, fork]),
  ).hero;
  assert.ok(isV2(many.skills));
  assert.equal(many.skills.ranks["golpe-provocador"], 4);
  assert.deepEqual(many.skills.forks["golpe-provocador"], ["b", null]);
  // Tudo ou nada: faltou ponto para a bifurcação (job 6 dá 5 pontos), nenhum rank fica.
  assert.equal(
    (spendBuildPoints({ ...w, job: 6 }, [rank, rank, rank, fork]) as {
      error: string;
    }).error,
    "sem-pontos",
  );
  // Fora de ordem a bifurcação não sai, e o lote vazio ou grande demais é recusado.
  assert.equal(
    (spendBuildPoints({ ...w, job: 7 }, [fork, rank, rank, rank]) as {
      error: string;
    }).error,
    "rank-insuficiente",
  );
  for (const n of [0, BUILD_BATCH_MAX + 1])
    assert.equal(
      (spendBuildPoints({ ...w, job: 150 }, Array(n).fill(rank)) as {
        error: string;
      }).error,
      "lote-invalido",
    );
  const slots = ok(setSkillSlots(w, ["grito-de-guerra", "golpe-provocador"]));
  assert.deepEqual(slots.hero.skills.slots, [
    "grito-de-guerra",
    "golpe-provocador",
  ]);
  const ai = ok(
    setSkillAi(w, "grito-de-guerra", [{ kind: "sempre" }]),
  ).hero;
  assert.deepEqual(ai.skills.ai["grito-de-guerra"], [{ kind: "sempre" }]);
  assert.equal(
    (setSkillAi(w, "nao-existe", null) as { error: string }).error,
    "skill-desconhecida",
  );
  // Mestre: evolui no marco e redistribui (a primeira é grátis).
  const evolved = ok(evolveTier({ ...w, job: 20 })).hero;
  assert.equal(evolved.skills.tier, 2);
  const reset = ok(respecSkills(spent));
  assert.equal(reset.cost, 0);
  assert.ok(isV2(reset.hero.skills));
  assert.equal(pointsSpentV2(reset.hero.skills), 0);
  assert.equal(reset.hero.skills.resets, 1);
});

test("build nova: a leitura migra o herói antigo, guarda a build antiga e a apaga depois de 30 dias", () => {
  const old = oldWarrior();
  const now = 1_800_000_000_000;
  const read = fitHeroSkills(old, B, now);
  assert.equal(read.changed, true);
  const h = read.hero;
  assert.ok(isV2(h.skills));
  // Os slots dele, os 149 pontos gastos e a redistribuição grátis de volta.
  assert.deepEqual(h.skills.slots, old.skills.slots);
  assert.equal(pointsSpentV2(h.skills), 149);
  assert.equal(h.skills.resets, 0);
  // A bifurcação com o nome da mecânica que ele tinha.
  assert.equal(h.skills.forks["golpe-provocador"]![0], "b");
  assert.deepEqual(h.skillsV1, old.skills);
  assert.equal(h.skillsV1At, now);
  // O documento migrado passa na validação, vai e volta do banco e luta.
  const back = JSON.parse(JSON.stringify(h));
  const checked = checkHero(back);
  assert.equal(checked.ok, true, JSON.stringify(checked));
  assert.deepEqual((checked as { hero: HeroV5 }).hero, h);
  assert.ok(heroRunFighter(h).skills.length === 4);
  // Lido de novo, não muda; depois do prazo, a build antiga sai.
  assert.equal(fitHeroSkills(h, B, now + 1000).changed, false);
  const late = fitHeroSkills(h, B, now + SKILLS_V1_KEEP_MS + 1);
  assert.equal(late.changed, true);
  assert.equal(late.hero.skillsV1, undefined);
  assert.equal(late.hero.skillsV1At, undefined);
  assert.deepEqual(late.hero.skills, h.skills);
});

test("build nova: a classe guardada também migra, e a build antiga guardada é de cada classe", () => {
  // O guerreiro antigo fica guardado e a conta joga de caçador, que entra na build nova.
  const account = ok(switchClass(oldWarrior(120), "cacador", id)).hero;
  assert.equal(account.cls, "cacador");
  assert.ok(isV2(account.skills));
  assert.ok(!isV2(account.roster!.guerreiro!.skills));
  const read = fitHeroSkills(account, B, 5);
  assert.equal(read.changed, true);
  const h = read.hero;
  const saved = h.roster!.guerreiro!;
  assert.ok(isV2(saved.skills));
  assert.equal(saved.skillsV1At, 5);
  // O caçador em uso segue como estava e não ganhou a build antiga do guerreiro.
  assert.deepEqual(h.skills, account.skills);
  assert.equal(h.skillsV1, undefined);
  assert.equal(checkHero(JSON.parse(JSON.stringify(h))).ok, true);
  // Trocando: o guerreiro entra com a dele, e ao sair ela vai junto.
  const asWarrior = ok(switchClass(h, "guerreiro", id)).hero;
  assert.deepEqual(asWarrior.skillsV1, saved.skillsV1);
  const asHunter = ok(switchClass(asWarrior, "cacador", id)).hero;
  assert.equal(asHunter.skillsV1, undefined);
  assert.equal(asHunter.skillsV1At, undefined);
  assert.deepEqual(asHunter.roster!.guerreiro!.skillsV1, saved.skillsV1);
});

test("build nova: na virada o caçador antigo fica com as flechas do herói novo, uma vez só", () => {
  // O caçador de antes do rework: build antiga e as 100 flechas que a luta não gastava.
  const oldHunter = (comum: number): HeroV5 => ({
    ...createHero("cacador", id),
    level: 90,
    job: 50,
    skills: freshHeroSkills("cacador"),
    ammo: { comum, afiada: 7 },
  });
  const full = B.cfg.items.starterAmmo;
  const read = fitHeroSkills(oldHunter(100), B, 1);
  assert.equal(read.changed, true);
  assert.ok(isV2(read.hero.skills));
  assert.deepEqual(read.hero.ammo, { comum: full, afiada: 7 });
  assert.equal(checkHero(JSON.parse(JSON.stringify(read.hero))).ok, true);
  // Quem já tinha mais fica com o que tinha.
  assert.equal(fitHeroSkills(oldHunter(full + 300), B, 1).hero.ammo.comum, full + 300);
  // Só na virada: depois de gastar, a leitura seguinte não completa de novo.
  const spent = { ...read.hero, ammo: { ...read.hero.ammo, comum: 10 } };
  const again = fitHeroSkills(spent, B, 2);
  assert.equal(again.changed, false);
  assert.equal(again.hero.ammo.comum, 10);
  // Classe que não atira não ganha flecha.
  assert.deepEqual(fitHeroSkills(oldWarrior(), B, 1).hero.ammo, oldWarrior().ammo);
  // O caçador guardado, com a conta jogando de outra classe, também completa ao virar.
  const account = ok(switchClass(oldHunter(100), "guerreiro", id)).hero;
  assert.ok(!isV2(account.roster!.cacador!.skills));
  assert.equal(account.ammo.comum, 100);
  const saved = fitHeroSkills(account, B, 3);
  assert.equal(saved.changed, true);
  assert.equal(saved.hero.cls, "guerreiro");
  assert.ok(isV2(saved.hero.roster!.cacador!.skills));
  assert.equal(saved.hero.ammo.comum, full);
});

test("build nova: documento com mais pontos gastos que o job dá é recusado", () => {
  const h = fitHeroSkills(oldWarrior(), B, 1).hero;
  const cheat = JSON.parse(JSON.stringify({ ...h, job: 100 }));
  assert.match(
    (checkHero(cheat) as { reason: string }).reason,
    /skills acima dos pontos do job/,
  );
});

// ------------------------------------------------------------ as duas builds salvas (D92)

test("builds salvas: a troca não custa nada, vai e volta do banco e acompanha a classe", () => {
  const one = fitHeroSkills(oldWarrior(), B, 1).hero;
  assert.ok(isV2(one.skills));
  const two = ok(swapBuild(one, 1)).hero;
  assert.ok(isV2(two.skills));
  assert.equal(two.gold, one.gold);
  assert.equal(two.skills.resets, one.skills.resets);
  assert.equal(pointsSpentV2(two.skills), 0);
  assert.equal(pointsSpentV2(savedBuildV2(two.skills, 0)!), 149);
  // A segunda build gasta os mesmos pontos do job, por conta própria.
  const rank = { kind: "rank", skill: "golpe-provocador" } as const;
  const spent = ok(spendBuildPoints(two, [rank, rank, rank])).hero;
  assert.ok(isV2(spent.skills));
  assert.equal(pointsSpentV2(spent.skills), 3);
  // O documento com as duas builds passa na validação, vai e volta do banco e não muda na leitura.
  const checked = checkHero(JSON.parse(JSON.stringify(spent)));
  assert.equal(checked.ok, true, JSON.stringify(checked));
  assert.deepEqual((checked as { hero: HeroV5 }).hero, spent);
  assert.equal(fitHeroSkills(spent, B, 2).changed, false);
  // A luta usa a build em uso.
  assert.equal(heroRunFighter(spent).skills.length, 4);
  // Voltar devolve a primeira inteira.
  const back = ok(swapBuild(spent, 0)).hero;
  assert.ok(isV2(back.skills));
  assert.deepEqual(back.skills.ranks, one.skills.ranks);
  assert.deepEqual(back.skills.tree, one.skills.tree);
  assert.deepEqual(back.skills.slots, one.skills.slots);
  assert.equal(pointsSpentV2(savedBuildV2(back.skills, 1)!), 3);
  // As builds são da classe: trocar de classe e voltar traz as duas.
  const away = ok(switchClass(spent, "cacador", id)).hero;
  assert.deepEqual(away.roster!.guerreiro!.skills, spent.skills);
  const home = ok(switchClass(away, "guerreiro", id)).hero;
  assert.deepEqual(home.skills, spent.skills);
});

test("builds salvas: recusas (a vaga em uso, a build antiga) e a guardada acima dos pontos", () => {
  const one = fitHeroSkills(oldWarrior(), B, 1).hero;
  assert.equal((swapBuild(one, 0) as { error: string }).error, "vaga-ativa");
  // D149: a terceira vaga existe, mas a classe ainda não a abriu no Mestre.
  assert.equal((swapBuild(one, 2) as { error: string }).error, "vaga-fechada");
  assert.equal((swapBuild(one, 3) as { error: string }).error, "vaga-invalida");
  assert.equal(
    (swapBuild(oldWarrior(), 1) as { error: string }).error,
    "build-antiga",
  );
  // A build guardada tem 149 pontos; com o job 100 no documento, ela passa do que o job dá.
  const two = ok(swapBuild(one, 1)).hero;
  const cheat = JSON.parse(JSON.stringify({ ...two, job: 100 }));
  assert.match(
    (checkHero(cheat) as { reason: string }).reason,
    /build guardada acima dos pontos do job/,
  );
});

// ------------------------------------------------------------ o objetivo da build (D112)

test("objetivo da build: o jogador escolhe na build em uso, a validação aceita e o automático obedece", () => {
  const one = fitHeroSkills(oldWarrior(), B, 1).hero;
  assert.ok(isV2(one.skills));
  assert.equal(one.skills.goal, undefined);
  const set = ok(setBuildGoal(one, "quebrar")).hero;
  assert.ok(isV2(set.skills));
  assert.equal(set.skills.goal, "quebrar");
  assert.equal(buildGoal(set.cls, set.skills).from, "jogador");
  assert.equal(ok(autoEquipBag(set)).goal, "quebrar");
  // O documento passa na validação, vai e volta do banco e não muda na leitura.
  const checked = checkHero(JSON.parse(JSON.stringify(set)));
  assert.equal(checked.ok, true, JSON.stringify(checked));
  assert.deepEqual((checked as { hero: HeroV5 }).hero, set);
  assert.equal(fitHeroSkills(set, B, 2).changed, false);
  // Um objetivo que não existe não passa: nem pelo comando, nem pela validação do documento.
  assert.equal(
    (setBuildGoal(one, "sorte" as never) as { error: string }).error,
    "objetivo-invalido",
  );
  const bad = JSON.parse(JSON.stringify(set));
  bad.skills.goal = "sorte";
  assert.equal(checkHero(bad).ok, false);
  // É da build: a outra vaga começa no automático e voltar traz a escolha de volta.
  const two = ok(swapBuild(set, 1)).hero;
  assert.ok(isV2(two.skills));
  assert.equal(two.skills.goal, undefined);
  const back = ok(swapBuild(two, 0)).hero;
  assert.ok(isV2(back.skills));
  assert.equal(back.skills.goal, "quebrar");
  // `null` volta ao automático e apaga o campo; a build antiga não tem objetivo.
  const auto = ok(setBuildGoal(set, null)).hero;
  assert.equal("goal" in auto.skills, false);
  assert.notEqual(buildGoal(auto.cls, auto.skills).from, "jogador");
  assert.equal(
    (setBuildGoal(oldWarrior(), "dano") as { error: string }).error,
    "build-antiga",
  );
});

// ------------------------------------------------------------ a regra de papel das explosões (D94)

test("regra das explosões: liga e desliga na build em uso, passa na validação e chega à luta", () => {
  const one = fitHeroSkills(oldWarrior(), B, 1).hero;
  assert.ok(isV2(one.skills));
  assert.equal(one.skills.burstFree, undefined);
  assert.equal(heroRunFighter(one).burstFree, undefined);
  const free = ok(setBurstHold(one, false)).hero;
  assert.ok(isV2(free.skills));
  assert.equal(free.skills.burstFree, true);
  assert.equal(heroRunFighter(free).burstFree, true);
  // O documento passa na validação, vai e volta do banco e não muda na leitura.
  const checked = checkHero(JSON.parse(JSON.stringify(free)));
  assert.equal(checked.ok, true, JSON.stringify(checked));
  assert.deepEqual((checked as { hero: HeroV5 }).hero, free);
  assert.equal(fitHeroSkills(free, B, 2).changed, false);
  // A outra build salva começa segurando; voltar traz a regra da primeira.
  const two = ok(swapBuild(free, 1)).hero;
  assert.equal(heroRunFighter(two).burstFree, undefined);
  assert.equal(heroRunFighter(ok(swapBuild(two, 0)).hero).burstFree, true);
  // Segurar de novo apaga o campo; a build antiga não tem a regra.
  const held = ok(setBurstHold(free, true)).hero;
  assert.equal("burstFree" in held.skills, false);
  assert.equal(
    (setBurstHold(oldWarrior(), false) as { error: string }).error,
    "build-antiga",
  );
});

// ------------------------------------------------------------ a terceira vaga de build (D149)

test("terceira vaga: o Mestre abre por ouro, uma vez, e ela é da classe", () => {
  const price = B.cfg.build.extraSlotGold;
  assert.equal(price, 1_000_000);
  const one = fitHeroSkills(oldWarrior(), B, 1).hero;
  assert.ok(isV2(one.skills));
  // Sem o ouro, nada muda; a build antiga não tem builds salvas.
  const poor = { ...one, gold: price - 1 };
  assert.equal((buyBuildSlot(poor) as { error: string }).error, "sem-ouro");
  assert.equal(
    (buyBuildSlot({ ...oldWarrior(), gold: price }) as { error: string }).error,
    "build-antiga",
  );
  const rich = { ...one, gold: price + 500 };
  const bought = ok(buyBuildSlot(rich));
  assert.equal(bought.cost, price);
  assert.equal(bought.hero.gold, 500);
  assert.ok(isV2(bought.hero.skills));
  assert.equal(buildSlotCount(bought.hero.skills), 3);
  // A compra não mexe na build em uso nem gasta a redistribuição.
  assert.deepEqual(
    { ...bought.hero.skills, buildSlots: undefined },
    { ...one.skills, buildSlots: undefined },
  );
  // Uma vez por classe: a segunda compra é recusada mesmo com ouro.
  assert.equal(
    (buyBuildSlot({ ...bought.hero, gold: price }) as { error: string }).error,
    "vagas-no-teto",
  );

  // A terceira começa em branco, e o documento com as três vai e volta do banco sem mudar.
  const third = ok(swapBuild(bought.hero, 2)).hero;
  assert.ok(isV2(third.skills));
  assert.equal(pointsSpentV2(third.skills), 0);
  assert.equal(third.gold, 500, "trocar continua sem custo");
  const rank = { kind: "rank", skill: "golpe-provocador" } as const;
  const spent = ok(spendBuildPoints(third, [rank, rank])).hero;
  const second = ok(
    spendBuildPoints(ok(swapBuild(spent, 1)).hero, [rank]),
  ).hero;
  const checked = checkHero(JSON.parse(JSON.stringify(second)));
  assert.equal(checked.ok, true, JSON.stringify(checked));
  assert.deepEqual((checked as { hero: HeroV5 }).hero, second);
  assert.equal(fitHeroSkills(second, B, 2).changed, false);
  assert.ok(isV2(second.skills));
  assert.equal(pointsSpentV2(savedBuildV2(second.skills, 0)!), 149);
  assert.equal(pointsSpentV2(savedBuildV2(second.skills, 2)!), 2);

  // É da classe: a outra classe da conta segue com duas, e a volta traz as três.
  const away = ok(switchClass(second, "cacador", id)).hero;
  assert.ok(isV2(away.skills));
  assert.equal(buildSlotCount(away.skills), 2);
  assert.equal((swapBuild(away, 2) as { error: string }).error, "vaga-fechada");
  const home = ok(switchClass(away, "guerreiro", id)).hero;
  assert.deepEqual(home.skills, second.skills);

  // O documento que diz ter mais vagas do que existem é recusado.
  const cheat = JSON.parse(JSON.stringify(second));
  cheat.skills.buildSlots = 4;
  assert.equal(checkHero(cheat).ok, false);
});
