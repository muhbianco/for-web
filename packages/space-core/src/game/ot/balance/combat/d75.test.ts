import assert from "node:assert/strict";
import test from "node:test";

import { Rng } from "../../../rng.ts";
import {
  ammoInUse,
  ammoOrder,
  ammoSpend,
  ammoSum,
  ammoTotal,
} from "../ammo.ts";
import { BALANCE } from "../config.ts";
import { type ClassId, AMMO_GRADES, CLASSES, FAMILIES } from "../content.ts";
import { ALL_DUNGEONS, DUNGEONS } from "../dungeons/catalog.ts";
import { type BalanceHero, heroDerived } from "../equipment.ts";
import { heroFighter } from "../fighter.ts";
import { balance as B } from "../formulas.ts";
import {
  applyRun,
  balanceHero,
  createHero,
  heroRunFighter,
  setAmmo,
} from "../hero.ts";
import { checkHero } from "../heroSchema.ts";
import { scoreHero } from "../items/autoequip.ts";
import { reference as R } from "../reference.ts";
import { simulateRun } from "../run/simulate.ts";
import { encounters as E, referenceSkills } from "../sim/encounters.ts";
import { compileSkill } from "../skills/compile.ts";
import { skillOf } from "../skills/index.ts";
import { fight, randomSource } from "./fight.ts";
import type { EnemyInput, FighterInput, SkillDef } from "./types.ts";

/**
 * D75 (02/12/2026): a munição entra na luta com estoque; a "+% de cura causada" alcança as curas em %
 * da vida; o acúmulo da cura contínua sai do traço do druida e é por quem lança; a Necrose 5/5 dura
 * +3 s; o catálogo lê o tamanho do grupo do config. O traço do mago mandou no auto-ataque mágico dele
 * só entre a D75 e a D76: hoje o traço é o Véu de Mana e o auto-ataque mágico é da arma.
 */

const L = 150;

const near = (a: number, b: number, tol: number, msg: string) =>
  assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} (esperado ${b} ± ${tol})`);

const refHero = (cls: ClassId): BalanceHero =>
  structuredClone(R.referenceBalanceHero(cls, L));
const refSkills = (cls: ClassId) => {
  const ref = R.referenceHero(cls, L);
  return referenceSkills(cls, ref.tier, ref.job, false);
};
/** O caçador de referência com o estoque de munição dado (sem o campo: o simulador). */
const hunter = (ammo?: {
  stock: Parameters<typeof ammoOrder>[0];
  chosen?: Parameters<typeof ammoOrder>[1];
}): FighterInput =>
  heroFighter(refHero("cacador"), refSkills("cacador"), ammo ? { ammo } : {});

const dummy: EnemyInput = {
  archetype: "chefe",
  level: L,
  hp: 1e15,
  autoRaw: 0,
  attacksPerSecond: 0.5,
};
const duel = (f: FighterInput, maxSeconds = 60) =>
  fight([f], [dummy], { maxSeconds, mode: "esperado", record: true });

let uid = 0;
const newId = () => `d75-${++uid}`;

// ------------------------------------------------------------------ munição

test("munição: a escolhida sai primeiro, depois da mais barata para a mais cara", () => {
  const stock = { comum: 10, afiada: 5, runica: 3 };
  assert.deepEqual(ammoOrder(stock), ["comum", "afiada", "runica"]);
  assert.deepEqual(ammoOrder(stock, "runica"), ["runica", "comum", "afiada"]);
  // A escolhida zerada não entra: vale a mais barata que há.
  assert.deepEqual(ammoOrder({ comum: 0, runica: 2 }, "comum"), ["runica"]);
  assert.equal(ammoInUse(stock, "afiada"), "afiada");
  assert.equal(ammoInUse({}), null);
  assert.equal(ammoTotal(stock), 18);
  assert.deepEqual(ammoSpend(stock, "runica", 6), {
    spent: { runica: 3, comum: 3 },
    improvised: 0,
  });
  // O que passa do estoque é tiro improvisado: não gasta nada.
  assert.deepEqual(ammoSpend(stock, undefined, 30), {
    spent: { comum: 10, afiada: 5, runica: 3 },
    improvised: 12,
  });
  assert.deepEqual(
    ammoSum([{ comum: 2 }, undefined, { comum: 3, runica: 1 }]),
    { comum: 5, runica: 1 },
  );
});

test("munição: cada ataque básico de arco gasta 1; as skills não gastam; o quadro leva o que resta", () => {
  const r = duel(hunter({ stock: { comum: 1000 } }));
  const h = r.heroes[0]!;
  const casts = Object.values(h.casts).reduce((a, n) => a + n, 0);
  assert.ok(h.autos > 20, `${h.autos} ataques básicos em 60 s`);
  assert.ok(casts > 5, `${casts} skills em 60 s`);
  assert.deepEqual(h.ammoUsed, { comum: h.autos });
  assert.deepEqual(h.carry.ammo, [1000 - h.autos]);
  const left = r.frames!.map((f) => f.am![0]!);
  assert.equal(left.at(-1), 1000 - h.autos);
  assert.ok(
    left.every((n, i) => i === 0 || n <= left[i - 1]!),
    "o contador subiu",
  );
});

test("munição: sem estoque informado (simulador, calibragem) nada muda e a comum não acaba", () => {
  const plain = hunter();
  assert.equal(plain.ammo, undefined);
  const a = duel(plain);
  assert.equal(a.heroes[0]!.ammoUsed, undefined);
  assert.equal(a.heroes[0]!.carry.ammo, undefined);
  assert.equal(a.frames!.at(-1)!.am, undefined);
  // Com comum de sobra a luta é a mesma, número por número.
  const b = duel(hunter({ stock: { comum: 1e6 } }));
  assert.equal(b.damage, a.damage);
  assert.equal(b.heroes[0]!.autos, a.heroes[0]!.autos);
});

test("munição: acabou a escolhida, a mais barata entra no tiro seguinte com o ATQ dela", () => {
  const f = hunter({ stock: { comum: 1000, runica: 5 }, chosen: "runica" });
  assert.deepEqual(
    f.ammo!.loads.map((l) => [l.grade, l.stock]),
    [
      ["runica", 5],
      ["comum", 1000],
    ],
  );
  assert.equal(f.stats, f.ammo!.loads[0]!.stats);
  assert.ok(f.ammo!.loads[0]!.stats.atk > f.ammo!.loads[1]!.stats.atk);
  const r = duel(f);
  const h = r.heroes[0]!;
  assert.deepEqual(h.ammoUsed, { runica: 5, comum: h.autos - 5 });
  assert.deepEqual(h.carry.ammo, [0, 1000 - (h.autos - 5)]);
  // Entre a comum pura e a rúnica pura: só 5 tiros (e as skills desse começo) levaram o bônus.
  const comum = duel(hunter({ stock: { comum: 1000 } })).damage;
  const runica = duel(hunter({ stock: { runica: 1000 } })).damage;
  assert.ok(r.damage > comum && r.damage < runica, "dano fora do intervalo");
  near(runica / comum, 1 + AMMO_GRADES.runica * 0.9, 0.03, "rúnica × comum");
});

test("munição: sem nenhuma o tiro é improvisado (metade do ATQ da arma), não gasta nada e a luta segue", () => {
  const none = hunter({ stock: {} });
  const full = hunter({ stock: { comum: 1e6 } });
  assert.deepEqual(none.ammo!.loads, []);
  assert.equal(none.stats, none.ammo!.empty);
  // O ATQ tem a parte da arma (W) e a de atributos: comum = S + W, rúnica = S + (1 + p)·W e o
  // improvisado = S + (1 − pena)·W.
  const atk = (ammo: BalanceHero["ammo"]) =>
    heroDerived({ ...refHero("cacador"), ammo }).atk;
  const weapon = (atk("runica") - atk("comum")) / AMMO_GRADES.runica;
  near(
    atk("comum") - atk("nenhuma"),
    weapon * B.cfg.items.noAmmoPenalty,
    1e-6,
    "queda do ATQ",
  );
  near(none.stats.atk, atk("nenhuma"), 1e-9, "ATQ do lutador sem flecha");

  const a = duel(none);
  const b = duel(full);
  assert.deepEqual(a.heroes[0]!.ammoUsed, {});
  assert.equal(a.heroes[0]!.autos, b.heroes[0]!.autos);
  assert.ok(
    a.damage < b.damage * 0.75 && a.damage > b.damage * 0.4,
    `dano improvisado ${(a.damage / b.damage).toFixed(2)} do normal`,
  );
  // Três flechas: gasta as três e segue improvisado.
  const three = duel(hunter({ stock: { comum: 3 } }));
  assert.deepEqual(three.heroes[0]!.ammoUsed, { comum: 3 });
  assert.deepEqual(three.heroes[0]!.carry.ammo, [0]);
  assert.equal(three.frames!.at(-1)!.am![0], 0);
  assert.ok(three.damage > a.damage && three.damage < b.damage);
});

test("munição: o estoque passa de sala em sala e a conta da corrida fecha por tipo", () => {
  const first = [...DUNGEONS]
    .filter((d) => d.kind === "cacada")
    .sort((a, b) => a.level - b.level)[0]!;
  const h = {
    ...createHero("cacador", newId),
    ammo: { comum: 40, afiada: 1000 },
  };
  const sim = () =>
    simulateRun(first, [heroRunFighter(h)], {
      mode: "aleatorio",
      random: randomSource(new Rng(7)),
      record: true,
    });
  const r = sim();
  assert.equal(r.outcome, "vitoria");
  const autos = r.rooms.reduce((a, x) => a + x.heroes[0]!.autos, 0);
  const spent = ammoSum(r.rooms.map((x) => x.heroes[0]!.ammoUsed));
  assert.ok(autos > 40, `${autos} ataques básicos na corrida`);
  assert.deepEqual(spent, { comum: 40, afiada: autos - 40 });
  assert.deepEqual(r.heroes[0]!.ammo, [0, 1000 - (autos - 40)]);
  assert.equal(r.frames!.at(-1)!.am![0], 1040 - autos);
  // A mesma semente refaz a mesma corrida (é como o servidor recupera os quadros).
  assert.deepEqual(sim().frames, r.frames);

  const settled = applyRun(h, {
    xp: 0,
    jobXp: 0,
    gold: 0,
    items: [],
    ores: {},
    stones: 0,
    potionsUsed: { hp: 0, mp: 0 },
    ammoUsed: autos,
    ammoSpent: spent,
  });
  assert.deepEqual(settled.hero.ammo, { comum: 0, afiada: 1040 - autos });
  // A conta nunca tira mais do que há (o jogador pode ter vendido ou trocado no meio da corrida).
  const short = applyRun(
    { ...h, ammo: { comum: 10 } },
    {
      xp: 0,
      jobXp: 0,
      gold: 0,
      items: [],
      ores: {},
      stones: 0,
      potionsUsed: { hp: 0, mp: 0 },
      ammoUsed: autos,
      ammoSpent: spent,
    },
  );
  assert.deepEqual(short.hero.ammo, { comum: 0 });
});

test("munição: o caçador de adaga não conta flecha nem perde ATQ por falta dela", () => {
  const hero = refHero("cacador");
  hero.equipment.arma = { ...hero.equipment.arma!, family: "adaga" };
  delete hero.equipment.secundaria;
  const f = heroFighter(hero, refSkills("cacador"), { ammo: { stock: {} } });
  assert.equal(f.ammo, undefined);
  const r = duel(f);
  assert.equal(r.heroes[0]!.ammoUsed, undefined);
  assert.equal(r.frames!.at(-1)!.am, undefined);
  assert.equal(
    f.stats.atk,
    heroFighter(hero, refSkills("cacador")).stats.atk,
  );
});

test("munição: o jogador escolhe a que usa; a ficha mostra o ATQ dela e, sem nenhuma, o do improvisado", () => {
  const h = { ...createHero("cacador", newId), ammo: { comum: 10, runica: 10 } };
  assert.equal(balanceHero(h).ammo, "comum");
  const pick = setAmmo(h, "runica");
  assert.ok(pick.ok);
  assert.equal(pick.hero.ammoInUse, "runica");
  assert.equal(balanceHero(pick.hero).ammo, "runica");
  assert.equal(heroRunFighter(pick.hero).ammo!.loads[0]!.grade, "runica");
  // A escolhida acabou: vale a mais barata que sobrou.
  assert.equal(balanceHero({ ...pick.hero, ammo: { comum: 10 } }).ammo, "comum");
  const dry = balanceHero({ ...h, ammo: {} });
  assert.equal(dry.ammo, "nenhuma");
  assert.ok(heroDerived(dry).atk < heroDerived(balanceHero(h)).atk);
  assert.equal(setAmmo(h, "dourada" as never).ok, false);
  // O campo novo passa pela conferência do herói salvo.
  const checked = checkHero(pick.hero);
  assert.ok(checked.ok, checked.ok ? "" : checked.reason);
  // Quem não usa arco nem besta não leva munição para a conta.
  assert.equal(balanceHero(createHero("guerreiro", newId)).ammo, undefined);
  assert.equal(heroRunFighter(createHero("guerreiro", newId)).ammo, undefined);
  // O kit de criação cobre as primeiras corridas.
  assert.equal(createHero("cacador", newId).ammo.comum, B.cfg.items.starterAmmo);
});

test("munição: a nota do auto-equipar não olha o estoque (sem flecha, o arco não perde para a adaga)", () => {
  const hero = refHero("cacador");
  const skills = refSkills("cacador");
  const base = scoreHero(hero, skills);
  assert.deepEqual(scoreHero({ ...hero, ammo: "nenhuma" }, skills), base);
  assert.deepEqual(scoreHero({ ...hero, ammo: "runica" }, skills), base);
});

// ------------------------------------------------------------------ cura causada

const bare = (cls: ClassId, skills: SkillDef[] = []): FighterInput => ({
  ...E.fighter(cls, L),
  skills,
});
/** A skill do conteúdo, compilada, com IA "Sempre". */
const always = (
  cls: ClassId,
  id: string,
  mechanics: Record<string, number> = {},
): SkillDef => ({
  ...compileSkill(skillOf(cls, id)!, { potency: 1, efficiency: 0, mechanics }),
  condition: { kind: "sempre" },
});
/** Luta curta contra um chefe que não bate, cada herói começando em `hpPct` do HP, sem poção. */
const hurt = (heroes: FighterInput[], hpPct: number[], maxSeconds = 2) =>
  fight(heroes, [dummy], {
    maxSeconds,
    mode: "esperado",
    record: true,
    carry: heroes.map((f, i) => ({
      hp: f.stats.hp * hpPct[i]!,
      mp: f.stats.mp,
      alive: true,
      pots: 0,
      cooldowns: {},
      revived: false,
      cheatedDeath: false,
    })),
  });
/** Quanto de HP o herói ganhou sozinho na luta curta, em fração do HP máximo. */
const gain = (f: FighterInput, seconds = 2) =>
  (hurt([f], [0.3], seconds).heroes[0]!.carry.hp - 0.3 * f.stats.hp) /
  f.stats.hp;

test("cura causada: alcança a cura em % da vida (Imposição de Mãos, Última Resistência)", () => {
  for (const [cls, id, pct] of [
    ["paladino", "imposicao-de-maos", 0.2],
    ["guerreiro", "ultima-resistencia", 0.085],
  ] as const) {
    const s = always(cls, id);
    const base = gain({ ...bare(cls), healBonus: 0 });
    const plain = gain({ ...bare(cls, [s]), healBonus: 0 }) - base;
    const boosted = gain({ ...bare(cls, [s]), healBonus: 0.15 }) - base;
    // A Última Resistência também sobe a vida com o +20% de HP máximo dela: o que o bônus muda é
    // só a parte da cura.
    assert.ok(plain >= pct - 1e-6, `${id}: curou ${plain} sem bônus`);
    near(boosted - plain, pct * 0.15, 1e-6, `${id}: o que os +15% somam`);
  }
});

test("cura causada: alcança a autocura da Consagração e a Terra Santa (% da vida por segundo)", () => {
  // Um inimigo consagrado cura 2% do HP máx./s; a Terra Santa 5/5, mais 1,5%/s em cada aliado.
  for (const [mech, perSec] of [
    [{}, 0.02],
    [{ "terra-santa": 5 }, 0.035],
  ] as const) {
    const s = always("paladino", "consagracao", mech);
    const base = gain({ ...bare("paladino"), healBonus: 0 }, 5);
    const plain = gain({ ...bare("paladino", [s]), healBonus: 0 }, 5) - base;
    const boosted =
      gain({ ...bare("paladino", [s]), healBonus: 0.15 }, 5) - base;
    near(plain, perSec * 5, perSec * 0.5, "cura em 5 s sem bônus");
    near(boosted / plain, 1.15, 1e-6, "razão com +15%");
  }
});

test("cura causada: o roubo de vida do guerreiro e a poção ficam de fora", () => {
  const hp = (f: FighterInput) =>
    hurt([f], [0.3], 20).frames!.map((x) => x.h[0]);
  const warrior = bare("guerreiro");
  assert.ok((warrior.lifesteal ?? 0) > 0, "o guerreiro perdeu o roubo de vida");
  const off = hp({ ...warrior, healBonus: 0 });
  assert.deepEqual(hp({ ...warrior, healBonus: 0.5 }), off);
  // O roubo de vida está agindo (sem ele a vida não sobe igual).
  assert.notDeepEqual(hp({ ...warrior, healBonus: 0, lifesteal: 0 }), off);
  // A poção cura o valor da faixa, com ou sem o bônus.
  const drink = (healBonus: number) => {
    const f: FighterInput = {
      ...bare("mago"),
      healBonus,
      potions: { hp: 1000, mp: 0, stock: 1 },
    };
    const r = fight([f], [dummy], {
      maxSeconds: 1,
      mode: "esperado",
      carry: [
        {
          hp: f.stats.hp * 0.2,
          mp: f.stats.mp,
          alive: true,
          pots: 1,
          cooldowns: {},
          revived: false,
          cheatedDeath: false,
        },
      ],
    });
    assert.equal(r.heroes[0]!.hpPotions, 1, "a poção não saiu");
    return r.heroes[0]!.carry.hp;
  };
  assert.equal(drink(0.5), drink(0));
});

// ------------------------------------------------------------------ acúmulo da cura contínua

test("cura contínua: o acúmulo sai do traço do druida e é por quem lança", () => {
  const stacksOf = (cls: ClassId, id: string) => {
    const hot = always(cls, id).effects.find((e) => e.type === "hot");
    return hot?.type === "hot" ? hot.stacks : undefined;
  };
  assert.equal(stacksOf("druida", "rejuvenescer"), CLASSES.druida.trait.hotStacks);
  assert.equal(CLASSES.druida.trait.hotStacks, 2);
  // Sem o traço, o HoT novo renova o anterior (a skill não escreve mais o 2).
  const trait = CLASSES.druida.trait as { hotStacks?: number };
  const was = trait.hotStacks;
  try {
    trait.hotStacks = undefined;
    assert.equal(stacksOf("druida", "rejuvenescer"), undefined);
  } finally {
    trait.hotStacks = was;
  }

  // A cura por segundo no guerreiro ferido, depois de três Rejuvenescer de cada druida.
  const rate = (druids: number) => {
    const party = [
      bare("guerreiro"),
      ...Array.from({ length: druids }, () =>
        bare("druida", [always("druida", "rejuvenescer")]),
      ),
    ];
    const r = hurt(
      party,
      party.map((_, i) => (i === 0 ? 0.05 : 1)),
      9,
    );
    const last = r.frames!.at(-1)!;
    return last.e.reduce(
      (n, e) =>
        n + (e.k === "magia" && e.cura && e.b === 0 && e.a !== 0 ? e.v : 0),
      0,
    );
  };
  const one = rate(1);
  const two = rate(2);
  assert.ok(one > 0, "o druida não curou");
  // Cada druida mantém os 2 acúmulos dele: dois druidas curam o dobro (antes dividiam o teto de 2).
  near(two / one, 2, 0.02, "dois druidas × um");
});

// ------------------------------------------------------------------ Necrose

test("Necrose 5/5: o veneno dura 9 s e acumula 2× com a recarga cheia", () => {
  const dot = (points: number) => {
    const e = always("assassino", "lamina-envenenada", {
      necrose: points,
    }).effects.find((x) => x.type === "dot");
    assert.ok(e?.type === "dot");
    return e;
  };
  assert.equal(dot(4).durationMs, 6000);
  assert.equal(dot(4).stacks, undefined);
  assert.equal(dot(5).durationMs, 9000);
  assert.equal(dot(5).stacks, 2);

  const poison = (points: number) => {
    const f = bare("assassino", [
      always("assassino", "lamina-envenenada", { necrose: points }),
    ]);
    const r = fight([f], [dummy], {
      maxSeconds: 60,
      mode: "esperado",
      record: true,
    });
    return r
      .frames!.flatMap((x) => x.e)
      .reduce(
        (n, e) => n + (e.k === "magia" && e.dt === "veneno" ? e.v : 0),
        0,
      );
  };
  const four = poison(4);
  const five = poison(5);
  assert.ok(four > 0, "o veneno não tirou vida");
  // 6 s de recarga e 9 s de veneno: 1,5 veneno em média, vezes os +4% do 5º ponto (1,20 ÷ 1,16).
  // Com os 6 s de antes os dois venenos nunca se encontravam e a razão era 1,03.
  near(five / four, 1.5 * (1.2 / 1.16), 0.12, "veneno 5/5 × 4/5");
});

// ------------------------------------------------------------------ constantes

test("o catálogo lê o tamanho do grupo do config e o auto-ataque mágico vem da arma", () => {
  for (const d of ALL_DUNGEONS)
    assert.equal(d.party.max, BALANCE.partyScale.maxParty, d.id);
  // D76: o traço do mago não é mais um número de auto-ataque; o 60% é do cajado e do cetro.
  const mage = () => heroFighter(refHero("mago"), refSkills("mago"));
  assert.equal(mage().magicAutoAttack, FAMILIES.cajado.magicAutoAttack);
  const fam = FAMILIES.cajado as { magicAutoAttack?: number };
  const was = fam.magicAutoAttack;
  try {
    fam.magicAutoAttack = 0.7;
    assert.equal(mage().magicAutoAttack, 0.7);
  } finally {
    fam.magicAutoAttack = was;
  }
  assert.equal(
    heroFighter(refHero("padre"), refSkills("padre")).magicAutoAttack,
    0.6,
  );
});
