import assert from "node:assert/strict";
import test from "node:test";

import { Rng } from "../../../rng.ts";
import { randomSource } from "../combat/fight.ts";
import { BALANCE } from "../config.ts";
import { CLASS_IDS } from "../content.ts";
import {
  ALL_DUNGEONS,
  DUNGEONS,
  dungeonById,
  dungeonRooms,
  hasSeal,
  sealWindow,
} from "../dungeons/catalog.ts";
import { balance as B, createBalance } from "../formulas.ts";
import { createMonsters } from "../monsters/generate.ts";
import { potionPrice } from "../npcs/merchant.ts";
import { belowLimitFighter } from "../sim/calibration.ts";
import { limitEncounters as E, encounters } from "../sim/encounters.ts";
import { createVictoryXp } from "./gain.ts";
import { dungeonLootOdds } from "./lootOdds.ts";
import {
  type PotionBill,
  type RewardKill,
  creatureGoldTotal,
  creatureXpTotal,
  killXp,
  potionCost,
  potionShares,
  rewardsFor,
  runRewards,
  xpDeltas,
  xpSealOf,
} from "./rewards.ts";
import { simulateRun } from "./simulate.ts";

// Recompensas da corrida (spec §13 e D4).

// D91: os heróis de referência são os da build nova (a build recomendada de cada classe).
const BUILD = { source: "build" } as const;
const kill = (
  alive: boolean[],
  extra: Partial<RewardKill> = {},
): RewardKill => ({
  archetype: "lacaio",
  level: 100,
  summoned: false,
  alive,
  ...extra,
});
const all4 = [true, true, true, true];
const levels4 = [100, 100, 100, 100];

test("XP e ouro divididos entre os vivos; bônus de fim só na vitória; job = 30%", () => {
  const each = creatureXpTotal(100, "lacaio", 4, "masmorra") / 4;
  const win = rewardsFor([kill(all4)], levels4, "masmorra", true);
  assert.equal(win.heroes[0]!.xp, Math.floor(each * 1.2));
  // O abate na hora (a barra da corrida): sem o fechamento.
  assert.equal(killXp(kill(all4), levels4, "masmorra")[0], Math.floor(each));
  assert.equal(win.heroes[0]!.jobXp, Math.floor(win.heroes[0]!.xp * 0.3));
  assert.equal(
    win.heroes[0]!.gold,
    Math.floor(creatureGoldTotal(100, "lacaio", 4, "masmorra") / 4),
  );
  // O XP do grupo: escala(4) × (1 + 0,1·3) dividido por 4, e a Masmorra vale 1,5×.
  assert.ok(Math.abs(each - (B.lacaioXp(100) * 3.25 * 1.3 * 1.5) / 4) < 1e-9);
});

test("D4: quem morreu não recebe dos abates seguintes; a parte dele vai para os vivos", () => {
  const first = kill(all4);
  const second = kill([true, true, true, false]);
  const r = rewardsFor([first, second], levels4, "masmorra", true);
  const total = creatureXpTotal(100, "lacaio", 4, "masmorra");
  assert.equal(r.heroes[3]!.xp, Math.floor((total / 4) * 1.2));
  assert.equal(r.heroes[0]!.xp, Math.floor((total / 4 + total / 3) * 1.2));
  // Ninguém vivo: o abate não rende para ninguém (ex.: o último golpe veio de um DoT).
  const none = rewardsFor([kill([false, false])], [100, 100], "cacada", false);
  assert.deepEqual(
    none.heroes.map((h) => h.xp),
    [0, 0],
  );
});

test("P65: o lacaio da Invocação não dá XP nem ouro", () => {
  const r = rewardsFor(
    [kill(all4, { summoned: true })],
    levels4,
    "masmorra",
    true,
  );
  assert.ok(r.heroes.every((h) => h.xp === 0 && h.gold === 0));
});

test("diferença de nível: PT de até 20 níveis usa a média; acima disso, cada um o seu (P66)", () => {
  assert.deepEqual(xpDeltas([100, 110], 100), [5, 5]);
  assert.deepEqual(xpDeltas([100, 130], 100), [0, 30]);
  const r = killXp(kill([true, true]), [100, 130], "cacada");
  const each = creatureXpTotal(100, "lacaio", 2, "cacada") / 2;
  assert.equal(r[0], Math.floor(each));
  // Δ = 30: −6% por nível acima de 5, no mínimo 10%.
  assert.equal(r[1], Math.floor(each * 0.1));
  // Monstro acima: +2% por nível, até +20%.
  const up = killXp(kill([true], { level: 120 }), [100], "cacada");
  assert.equal(
    up[0],
    Math.floor(creatureXpTotal(120, "lacaio", 1, "cacada") * 1.2),
  );
});

// D130: até aqui a derrota ficava com todo o XP e o ouro dos abates (D4) e só custava as poções.
test("D130: na derrota fica metade do XP e do ouro dos abates", () => {
  const share = B.cfg.rewards.defeatShare;
  assert.equal(share, 0.5);
  const kills = [kill(all4), kill(all4, { archetype: "elite" })];
  const xp =
    (creatureXpTotal(100, "lacaio", 4, "masmorra") +
      creatureXpTotal(100, "elite", 4, "masmorra")) /
    4;
  const gold =
    (creatureGoldTotal(100, "lacaio", 4, "masmorra") +
      creatureGoldTotal(100, "elite", 4, "masmorra")) /
    4;
  const lose = rewardsFor(kills, levels4, "masmorra", false).heroes[0]!;
  assert.equal(lose.xp, Math.floor(xp * share));
  assert.equal(lose.gold, Math.floor(gold * share));
  assert.equal(lose.jobXp, Math.floor(lose.xp * B.cfg.xp.jobShare));
  // A vitória segue igual: o XP dos abates com o bônus de fim e o ouro inteiro.
  const win = rewardsFor(kills, levels4, "masmorra", true).heroes[0]!;
  assert.equal(win.xp, Math.floor(xp * (1 + B.cfg.xp.endBonus)));
  assert.equal(win.gold, Math.floor(gold));
  // Quem caiu antes do fim perde a metade do que tinha ganho, como os outros.
  const fell = rewardsFor(
    [kill(all4), kill([true, true, true, false])],
    levels4,
    "masmorra",
    false,
  );
  const total = creatureXpTotal(100, "lacaio", 4, "masmorra");
  assert.equal(fell.heroes[3]!.xp, Math.floor((total / 4) * share));
  assert.equal(fell.heroes[0]!.xp, Math.floor((total / 4 + total / 3) * share));
});

test("D130: a barra da corrida soma o abate inteiro; a metade só entra no fechamento", () => {
  // O mago sozinho na Masmorra do nível dele: vence a primeira sala e cai na segunda.
  const d = dungeonById("masmorra-60")!;
  const me = encounters.fighter("mago", 65, { ...BUILD, solo: true });
  const run = simulateRun(d, [me], {
    mode: "aleatorio",
    random: randomSource(new Rng(1001)),
    record: true,
  });
  assert.equal(run.outcome, "derrota");
  let bar = 0;
  let kills = 0;
  for (const f of run.frames!)
    for (const e of f.e)
      if (e.k === "abate" && e.xp) {
        bar += e.xp[0]!;
        kills++;
      }
  assert.ok(kills >= 4, `abates: ${kills}`);
  const paid = runRewards(d, [65], run).heroes[0]!.xp;
  // A barra mostrou o dobro do que fica (a menos do arredondamento de cada abate).
  assert.ok(
    Math.abs(bar * B.cfg.rewards.defeatShare - paid) <= kills,
    `${bar} / ${paid}`,
  );
});

// A medida que pediu a regra (D130): o herói sozinho não vence a Masmorra recomendada e, com a
// derrota paga inteira, morrer nela rendia de 1,3 a 2,2 vezes o XP por hora da Caçada recomendada.
// Com a metade, morrer nunca passa de 15% acima dela, e a derrota desliga o laço (12 s entre uma
// corrida e outra entram na conta dos dois lados). Quem vence alguma fica de fora da conta: é o
// guerreiro, quinze níveis ou mais acima da Masmorra 40 (a janela de vinte níveis da D126).
test("D130: sozinho, morrer na Masmorra recomendada não rende mais que vencer a Caçada recomendada", () => {
  const GAP = 12;
  const sealed = (level: number, kind: "cacada" | "masmorra") =>
    ALL_DUNGEONS.filter((d) => d.kind === kind && d.minLevel <= level).at(-1)!;
  const M = createMonsters(B);
  const rate = (id: string, cls: (typeof CLASS_IDS)[number], level: number) => {
    const d = dungeonById(id)!;
    const me = encounters.fighter(cls, level, { ...BUILD, solo: true });
    let xp = 0;
    let secs = 0;
    let wins = 0;
    for (let seed = 1001; seed <= 1004; seed++) {
      const run = simulateRun(
        d,
        [me],
        { mode: "aleatorio", random: randomSource(new Rng(seed)) },
        B,
        M,
      );
      if (run.outcome === "vitoria") wins++;
      xp += runRewards(d, [level], run).heroes[0]!.xp;
      secs += run.seconds + GAP;
    }
    return { perSecond: xp / secs, wins };
  };
  let worst = 0;
  let above = 0;
  let cases = 0;
  const winners: string[] = [];
  for (const cls of CLASS_IDS)
    for (const level of [45, 55, 65, 75, 85, 95, 105]) {
      const hunt = rate(sealed(level, "cacada").id, cls, level);
      const dungeon = rate(sealed(level, "masmorra").id, cls, level);
      assert.equal(hunt.wins, 4, `${cls} ${level} perdeu a Caçada recomendada`);
      if (dungeon.wins > 0) {
        winners.push(`${cls} ${level}`);
        continue;
      }
      const ratio = dungeon.perSecond / hunt.perSecond;
      worst = Math.max(worst, ratio);
      if (ratio > 1) above++;
      cases++;
    }
  assert.deepEqual(winners, ["guerreiro 55"]);
  assert.ok(worst <= 1.15, `pior caso: ${worst.toFixed(2)}×`);
  assert.ok(above <= cases / 10, `acima da Caçada em ${above} de ${cases}`);
});

// D131: a Masmorra conta como grupo de três no XP, e quem a vence com menos gente só a vence bem
// acima do nível dela. Com o selo da D126 valendo para qualquer tamanho de grupo, esse herói levava
// o XP cheio de três: o guerreiro sozinho, de 16 a 19 níveis acima das Masmorras 40, 140, 190 e 340,
// tirava de 1,5 a 2,8 vezes o XP por hora da Caçada recomendada, e a dupla com tanque, de 1,3 a 2,2
// vezes na Masmorra 40.
test("D131: o selo da Masmorra só segura o XP para o grupo que ela pede", () => {
  const victoryXp = createVictoryXp();
  const xp = (id: string, level: number, size: number) =>
    victoryXp(
      id,
      Array.from({ length: size }, () => level),
    )![0]!;
  const m40 = dungeonById("masmorra-40")!;
  // O tamanho é o mesmo que a Masmorra conta no XP e que a tela diz que ela pede.
  assert.equal(B.cfg.rewards.sealMinParty, B.cfg.partyScale.masmorraMin);
  assert.equal(xpSealOf(m40, 1), undefined);
  assert.equal(xpSealOf(m40, 2), undefined);
  assert.deepEqual(xpSealOf(m40, 3), { from: 40, to: 59 });
  // A Caçada segue segurando o XP de quem vai sozinho.
  assert.deepEqual(xpSealOf(dungeonById("cacada-51")!, 1), {
    from: 61,
    to: 69,
  });
  for (const size of [1, 2]) {
    // Com menos de três vale a regra da diferença de nível: o XP cai a cada nível do herói.
    const at40 = xp("masmorra-40", 40, size);
    assert.equal(xp("masmorra-40", 41, size), at40);
    assert.ok(xp("masmorra-40", 50, size) < at40 * 0.75);
    assert.ok(xp("masmorra-40", 55, size) < xp("masmorra-40", 50, size));
    assert.ok(xp("masmorra-40", 59, size) < at40 * 0.2);
    // Nas janelas de dez níveis também.
    assert.ok(xp("masmorra-60", 69, size) < xp("masmorra-60", 60, size) * 0.85);
  }
  // O trio segue com o XP cheio a janela inteira.
  assert.equal(xp("masmorra-40", 59, 3), xp("masmorra-40", 40, 3));
});

// A medida que pediu a regra (D131): o guerreiro é o único que vence sozinho uma Masmorra ainda
// dentro da janela do selo dela, e com o selo tirava ali o dobro da Caçada recomendada.
test("D131: sozinho, vencer a Masmorra de vinte níveis de janela não rende mais que a Caçada recomendada", () => {
  const GAP = 12;
  const M = createMonsters(B);
  const rate = (id: string, level: number) => {
    const d = dungeonById(id)!;
    const me = encounters.fighter("guerreiro", level, { ...BUILD, solo: true });
    let xp = 0;
    let secs = 0;
    let wins = 0;
    for (let seed = 1001; seed <= 1004; seed++) {
      const run = simulateRun(
        d,
        [me],
        { mode: "aleatorio", random: randomSource(new Rng(seed)) },
        B,
        M,
      );
      if (run.outcome === "vitoria") wins++;
      xp += runRewards(d, [level], run).heroes[0]!.xp;
      secs += run.seconds + GAP;
    }
    return { perSecond: xp / secs, wins };
  };
  for (const [dungeon, hunt, level] of [
    ["masmorra-40", "cacada-40", 59],
    ["masmorra-140", "cacada-140", 159],
  ] as const) {
    const m = rate(dungeon, level);
    const h = rate(hunt, level);
    assert.equal(m.wins, 4, `${dungeon} no ${level}: ${m.wins} de 4`);
    assert.equal(h.wins, 4, `${hunt} no ${level}: ${h.wins} de 4`);
    const ratio = m.perSecond / h.perSecond;
    assert.ok(ratio < 0.6, `${dungeon} no ${level}: ${ratio.toFixed(2)}×`);
  }
});

// D133: no nível dela, a primeira Masmorra paga ao trio o mesmo XP por hora que caçar (de 0,98 a 1,20
// vez do 40 ao 49; as outras Masmorras, de 1,5 a 2,0 vez). Medido e deixado como está. Por vitória
// ela paga na curva das outras; quem está fora da curva é a caçada do 40 ao 49, que ainda é a Caçada
// 30 da zona de entrada (`limit.entryHuntsUpTo`), fácil e com o XP preso pelo selo (D125). O que a
// Masmorra 40 dá a mais é o equipamento: os itens do nível, três vezes os Épicos por hora, e só ela dá
// Lendário e Pedra de Proteção. O teste segura as duas pontas: se ela passar a render bem menos que a
// caçada, ou deixar de dar o equipamento, a primeira DG de grupo perde a razão de ser.
// D139: com o aperto das Masmorras gerado de novo o trio abaixo do limite vence a do próprio nível
// perto de 9 em 10 (a 40 no 40: 56 de 60; com a tabela de antes, 60 de 60), e ela paga 0,95 vez o XP
// por hora da caçada no 40 e 1,07 no 49. O teste media 4 corridas e pedia as 4 vitórias; passou a
// medir 20 e a pedir 8 em 10 da Masmorra.
test("D133: a primeira Masmorra não rende ao trio menos que a Caçada recomendada, e é ela que dá o equipamento", () => {
  const GAP = 12;
  const RUNS = 20;
  const M = createMonsters(B);
  const TRIO = ["guerreiro", "padre", "mago"] as const;
  const rate = (id: string, level: number) => {
    const d = dungeonById(id)!;
    const party = TRIO.map((c) => belowLimitFighter(c, level, {}, B));
    const levels = TRIO.map(() => level);
    let xp = 0;
    let secs = 0;
    let wins = 0;
    for (let seed = 1001; seed <= 1000 + RUNS; seed++) {
      const run = simulateRun(
        d,
        party,
        { mode: "aleatorio", random: randomSource(new Rng(seed)) },
        B,
        M,
      );
      if (run.outcome === "vitoria") wins++;
      xp += runRewards(d, levels, run).heroes[0]!.xp;
      secs += run.seconds + GAP;
    }
    return { perSecond: xp / secs, perHour: (3600 * RUNS) / secs, wins };
  };
  // Épico ou melhor que cada herói do trio espera por vitória.
  const epic = (id: string) => {
    const e = dungeonLootOdds(dungeonById(id)!, TRIO.length).perHero.expected;
    return e.epico + e.lendario;
  };

  // Por vitória, a Masmorra 40 paga na curva da 60: a razão entre as duas é a do XP do monstro.
  const victoryXp = createVictoryXp();
  const full = (id: string, level: number) =>
    victoryXp(id, [level, level, level])![0]!;
  const paid = full("masmorra-40", 40) / full("masmorra-60", 60);
  const curve = B.lacaioXp(40) / B.lacaioXp(60);
  assert.ok(
    Math.abs(paid / curve - 1) < 0.05,
    `${paid.toFixed(3)} × ${curve.toFixed(3)}`,
  );

  for (const level of [40, 49]) {
    const m = rate("masmorra-40", level);
    const h = rate("cacada-30", level);
    assert.ok(
      m.wins >= 0.8 * RUNS,
      `masmorra-40 no ${level}: ${m.wins} de ${RUNS}`,
    );
    assert.equal(h.wins, RUNS, `cacada-30 no ${level}: ${h.wins} de ${RUNS}`);
    const xp = m.perSecond / h.perSecond;
    assert.ok(xp > 0.85, `XP por hora no ${level}: ${xp.toFixed(2)}×`);
    const gear =
      (epic("masmorra-40") * m.perHour) / (epic("cacada-30") * h.perHour);
    assert.ok(gear > 2.5, `Épicos por hora no ${level}: ${gear.toFixed(2)}×`);
  }
  // Os itens são os do nível dela, dez acima dos da caçada, e só ela dá Lendário e Pedra.
  const mo = dungeonLootOdds(dungeonById("masmorra-40")!, TRIO.length);
  const co = dungeonLootOdds(dungeonById("cacada-30")!, TRIO.length);
  assert.deepEqual(mo.itemLevels, { min: 36, max: 40 });
  assert.equal(co.itemLevels.max, 30);
  assert.ok(mo.perHero.expected.lendario > 0);
  assert.equal(co.perHero.expected.lendario, 0);
  assert.ok(mo.protectionStone > 0);
  assert.equal(co.protectionStone, 0);

  // Fora da zona de entrada a Masmorra é também o XP do grupo.
  const m80 = rate("masmorra-80", 80);
  const h80 = rate("cacada-70", 80);
  assert.ok(
    m80.wins >= 0.8 * RUNS,
    `masmorra-80 no 80: ${m80.wins} de ${RUNS}`,
  );
  const later = m80.perSecond / h80.perSecond;
  assert.ok(later > 1.4, `XP por hora no 80: ${later.toFixed(2)}×`);
});

// D125: o jogo mandava o herói para a Caçada e cortava o XP dela a cada nível que ele subia. Do 40 ao
// 49 a recomendada era a Caçada 30, que pagava de 70% a 16% (369 corridas e 5,5 h de luta para dez
// níveis; os dez de antes, 71 corridas e 1,5 h), e do 50 em diante toda recomendada caía até 10%.
test("D125: enquanto a Caçada tem o selo, o XP dela não cai a cada nível do herói", () => {
  const victoryXp = createVictoryXp();
  const xp = (id: string, level: number) => victoryXp(id, [level])![0]!;
  // A janela do selo: do nível recomendado dela até um antes do da próxima Caçada.
  assert.deepEqual(sealWindow(dungeonById("cacada-30")!), { from: 30, to: 49 });
  // A Caçada 40 é a ponte (D128): a mesma janela, com a distância cobrada aos poucos.
  assert.deepEqual(sealWindow(dungeonById("cacada-40")!), {
    from: 50,
    to: 60,
    ramp: 10,
  });
  assert.deepEqual(sealWindow(dungeonById("cacada-51")!), { from: 61, to: 69 });
  // É a mesma DG que a tela marca: em todo nível, a do selo é a mais alta do tipo com nível
  // recomendado até o do herói, e só ela. O Chefe de Região não leva selo (D127): nenhum tem janela.
  for (let level = 1; level <= 500; level++)
    for (const kind of ["cacada", "masmorra", "regional"] as const) {
      const sealed = ALL_DUNGEONS.filter((d) => {
        const w = sealWindow(d);
        return d.kind === kind && !!w && w.from <= level && level <= w.to;
      });
      const top = hasSeal(kind)
        ? ALL_DUNGEONS.filter((d) => d.kind === kind && d.minLevel <= level).at(
            -1,
          )
        : undefined;
      assert.deepEqual(
        sealed.map((d) => d.id),
        top ? [top.id] : [],
        `${kind} no nível ${level}`,
      );
    }
  // Zona de entrada: a Caçada 30 paga o mesmo do 30 ao 49 e despenca quando a 40 ganha o selo.
  assert.equal(xp("cacada-30", 39), xp("cacada-30", 30));
  assert.equal(xp("cacada-30", 49), xp("cacada-30", 30));
  assert.ok(xp("cacada-30", 50) < xp("cacada-30", 49) * 0.2);
  // Depois dela (a 40 é a ponte, D128): a Caçada 51 paga do 61 ao 69 o que paga no 61, menos que
  // abaixo do recomendado (quem se arrisca antes ganha mais) e mais que depois de perder o selo.
  assert.equal(xp("cacada-51", 69), xp("cacada-51", 61));
  assert.ok(xp("cacada-51", 56) > xp("cacada-51", 61));
  assert.ok(xp("cacada-51", 70) < xp("cacada-51", 69) * 0.6);
  assert.ok(xp("cacada-40", 61) < xp("cacada-40", 60) * 0.5);
  // Em grupo vale a média do grupo (P66), dentro da mesma janela.
  const seal = xpSealOf(dungeonById("cacada-51")!, 1);
  assert.deepEqual(xpDeltas([62, 68], 51, B, seal), [10, 10]);
  assert.deepEqual(xpDeltas([72, 74], 51, B, seal), [22, 22]);
});

// D128: a troca de selo do 50 era a única do jogo em que a Caçada nova pagava menos por corrida que a
// anterior (6.905 de XP na 30 no nível 49, 6.493 na 40 no 50), no mesmo dia em que a luta deixa de ser
// passeio. A distância de dez níveis da regra do aperto entrava inteira de uma vez.
test("D128: a primeira Caçada do aperto cobra a distância aos poucos, e toda troca de selo paga mais", () => {
  const victoryXp = createVictoryXp();
  const xp = (id: string, level: number) => victoryXp(id, [level])![0]!;
  const bridge = dungeonById("cacada-40")!;
  // A ponte é uma só: a primeira Caçada recomendada acima do próprio nível.
  assert.deepEqual(
    ALL_DUNGEONS.filter((d) => sealWindow(d)?.ramp !== undefined).map(
      (d) => d.id,
    ),
    ["cacada-40"],
  );
  // No primeiro nível da janela o herói conta como o nível da Caçada, e sobe um por nível até o que
  // as outras contam o tempo todo (o primeiro nível da janela).
  const seal = xpSealOf(bridge, 1)!;
  assert.deepEqual(xpDeltas([50], 40, B, seal), [0]);
  assert.deepEqual(xpDeltas([55], 40, B, seal), [5]);
  assert.deepEqual(xpDeltas([60], 40, B, seal), [10]);
  assert.deepEqual(xpDeltas([61], 40, B, seal), [21]);
  assert.deepEqual(xpDeltas([49], 40, B, seal), [9]);
  // Em grupo vale a média do grupo (P66).
  assert.deepEqual(xpDeltas([52, 58], 40, B, seal), [5, 5]);
  // XP cheio ao ganhar o selo (o de quem está no nível dela), sem subir nunca dentro da janela, e no
  // fim o que ela pagava antes da D128 a janela inteira: o do herói de nível 50 pela regra de sempre.
  const M = createMonsters(B);
  const kills = dungeonRooms(bridge, 1, M)
    .flat()
    .map((e) => kill([true], { archetype: e.archetype, level: e.level }));
  const plain = (level: number) =>
    rewardsFor(kills, [level], "cacada", true).heroes[0]!.xp;
  assert.equal(xp("cacada-40", 50), plain(40));
  assert.equal(xp("cacada-40", 60), plain(50));
  for (let level = 51; level <= 60; level++)
    assert.ok(
      xp("cacada-40", level) <= xp("cacada-40", level - 1),
      `a ponte sobe no nível ${level}`,
    );
  // Medido: 10.048 no 50 (a 30 pagava 6.905 no 49) e 6.493 no 60 (a 51 paga 8.904 no 61).
  assert.ok(xp("cacada-40", 50) > xp("cacada-30", 49) * 1.3);
  assert.ok(xp("cacada-51", 61) > xp("cacada-40", 60) * 1.3);
  // A regra que a ponte restaura: em toda troca de selo, do 1 ao 1000, a Caçada nova paga por
  // corrida mais do que a anterior pagava no último nível dela. Antes, no 50, pagava 6% menos.
  const hunts = ALL_DUNGEONS.filter((d) => d.kind === "cacada");
  for (const d of hunts) {
    const w = sealWindow(d)!;
    const prev = hunts.find((x) => sealWindow(x)!.to === w.from - 1);
    if (!prev) continue;
    assert.ok(
      xp(d.id, w.from) > xp(prev.id, w.from - 1),
      `no nível ${w.from}, ${d.id} paga menos que ${prev.id} pagava`,
    );
  }
});

// D126: não existe Masmorra no X50 (ali fica o Chefe de Região), então a X40 tem o selo por vinte
// níveis. Do 50 ao 59 a Masmorra 40 pagava de 70% a 10% e o grupo que farma Masmorra fazia 156
// corridas e 3,3 h de luta para dez níveis (os trechos vizinhos, de 35 a 60 corridas).
test("D126: enquanto a Masmorra tem o selo, o XP dela não cai a cada nível do herói", () => {
  const victoryXp = createVictoryXp();
  const xp = (id: string, level: number, size = 4) =>
    victoryXp(
      id,
      Array.from({ length: size }, () => level),
    )![0]!;
  // A janela: do nível dela até um antes da próxima Masmorra (vinte níveis onde falta a do X50).
  assert.deepEqual(sealWindow(dungeonById("masmorra-40")!), {
    from: 40,
    to: 59,
  });
  assert.deepEqual(sealWindow(dungeonById("masmorra-60")!), {
    from: 60,
    to: 69,
  });
  assert.deepEqual(sealWindow(dungeonById("masmorra-90")!), {
    from: 90,
    to: 109,
  });
  // D131: o selo da Masmorra vale do grupo de três para cima (com menos gente, o teste da D131).
  for (const size of [3, 4, 5]) {
    // A Masmorra 40 paga o mesmo do 40 ao 59 e despenca quando a 60 ganha o selo.
    assert.equal(xp("masmorra-40", 50, size), xp("masmorra-40", 40, size));
    assert.equal(xp("masmorra-40", 59, size), xp("masmorra-40", 40, size));
    assert.ok(xp("masmorra-40", 60, size) < xp("masmorra-40", 59, size) * 0.2);
    // Nas janelas de dez níveis também, e quem entra antes do nível dela segue ganhando mais.
    assert.equal(xp("masmorra-60", 69, size), xp("masmorra-60", 60, size));
    assert.ok(xp("masmorra-60", 56, size) > xp("masmorra-60", 60, size));
    assert.equal(xp("masmorra-90", 109, size), xp("masmorra-90", 90, size));
  }
  // Em grupo vale a média do grupo (P66), dentro da mesma janela.
  const seal = xpSealOf(dungeonById("masmorra-40")!, 3);
  assert.deepEqual(xpDeltas([45, 59], 40, B, seal), [0, 0]);
  assert.deepEqual(xpDeltas([62, 64], 40, B, seal), [23, 23]);
  // Com mais de vinte níveis de diferença cada um conta o seu: quem passou da janela não é puxado.
  assert.deepEqual(xpDeltas([45, 70], 40, B, seal), [0, 30]);
  // O Chefe de Região fica de fora: não leva selo (D127) e paga como antes.
  assert.equal(xpSealOf(dungeonById("regiao-1")!, 5), undefined);
  assert.equal(sealWindow(dungeonById("regiao-1")!), undefined);
  assert.ok(xp("regiao-1", 60) < xp("regiao-1", 50) * 0.8);
  assert.ok(xp("regiao-1", 75) < xp("regiao-1", 50) * 0.2);
});

test("D125 e D126: a DG do selo é a que mais paga entre ela e as de baixo, e ninguém perde XP", () => {
  const victoryXp = createVictoryXp();
  const M = createMonsters(B);
  for (const [kind, size] of [
    ["cacada", 1],
    ["masmorra", 4],
  ] as const) {
    const dgs = DUNGEONS.filter((d) => d.kind === kind);
    const levels = (level: number) => Array.from({ length: size }, () => level);
    const alive = levels(0).map(() => true);
    const killsOf = new Map(
      dgs.map((d) => [
        d.id,
        dungeonRooms(d, size, M)
          .flat()
          .map((e) => kill(alive, { archetype: e.archetype, level: e.level })),
      ]),
    );
    for (let level = 1; level <= 500; level++) {
      // Antes do 40 nenhuma Masmorra tem o selo (D19): ali só se confere que ninguém perde.
      const sealed = dgs.filter((d) => d.minLevel <= level).at(-1);
      const mine = sealed ? victoryXp(sealed.id, levels(level))![0]! : 0;
      for (const d of dgs) {
        const now = victoryXp(d.id, levels(level))![0]!;
        if (sealed && d.level < sealed.level)
          assert.ok(
            now < mine,
            `nível ${level}: ${d.id} paga mais que ${sealed.id}`,
          );
        // A regra de sempre, sem a janela: os mesmos abates, todos vivos, com o bônus de fim.
        const before = rewardsFor(killsOf.get(d.id)!, levels(level), kind, true)
          .heroes[0]!.xp;
        assert.ok(now >= before, `nível ${level}, ${d.id}: ${now} < ${before}`);
      }
    }
  }
});

// A curva do §2 conta 28 lacaios do nível L por corrida; com os lacaios de R−4 a R (D14) a Caçada rende
// um pouco menos no começo (89% no L10, 94% no L20) e 96–100% do 30 em diante (P68).
// D41: o mago no perfil do limite vence toda Caçada solo do próprio nível (a calibração garante), menos
// a do 30 na zona de entrada, que ficou fora do aperto e segue como na D40.
const D40_MAGO_SOLO_ENTRY = new Set([30]);
test("§2: toda Caçada solo do próprio nível rende o XP de 1 corrida da curva", () => {
  for (const d of DUNGEONS.filter((x) => x.kind === "cacada")) {
    const L = d.level;
    if (D40_MAGO_SOLO_ENTRY.has(L)) continue;
    // D53: fora da zona de entrada o solo do próprio nível vence ~50%; a vitória vem do herói 10 acima
    // e o XP é contado para o nível da Caçada (a curva é da recompensa, não de quem vence).
    const hunter = L > B.cfg.limit.entryHuntsUpTo ? Math.min(500, L + 10) : L;
    const party = [E.fighter("mago", hunter, { ...BUILD, solo: true })];
    const run = simulateRun(d, party, { mode: "esperado" });
    assert.equal(run.outcome, "vitoria", `L${L}`);
    const r = runRewards(d, [L], run);
    const ratio = r.heroes[0]!.xp / (B.xpToNext(L) / B.runsPerLevel(L));
    const floor = L >= 30 ? 0.96 : 0.88;
    assert.ok(ratio > floor && ratio <= 1, `L${L}: ${ratio.toFixed(3)}`);
  }
});

test("a corrida conta cada criatura da sala uma vez e marca os invocados", () => {
  const d = dungeonById("masmorra-70")!;
  const party = ["guerreiro", "padre", "mago", "cacador"].map((c) =>
    E.fighter(c as "mago", 70, BUILD),
  );
  const run = simulateRun(d, party, { mode: "esperado" });
  assert.equal(run.outcome, "vitoria");
  const kills = run.rooms.flatMap((r) => r.kills);
  const own = kills.filter((k) => !k.summoned);
  // Salas 4 / 5 / 3 + elite / chefe.
  assert.deepEqual(
    run.rooms.map((r) => r.kills.filter((k) => !k.summoned).length),
    [4, 5, 4, 1],
  );
  assert.ok(
    kills.some((k) => k.summoned),
    "a Invocação do 70 não apareceu",
  );
  assert.ok(own.every((k) => k.alive.every(Boolean)));
  const r = runRewards(d, [70, 70, 70, 70], run);
  assert.ok(r.success && r.heroes.every((h) => h.xp > 0 && h.gold > 0));
});

// D142: o rateio das poções.

const bill = (hp: number, mp: number, gold = 4655, level = 60): PotionBill => ({
  level,
  belt: { hp: "pequena", mp: "pequena" },
  used: { hp, mp },
  gold,
});

test("D142: o grupo rateia as poções; quem bebeu menos paga a diferença a quem bebeu mais", () => {
  // Os preços da faixa do 60, de onde saem os números abaixo.
  assert.deepEqual(potionPrice(60), { hp: 23, mp: 28 });
  // O trio da Masmorra 60 no modo esperado: guerreiro, padre e mago, 4.655 de ouro cada.
  const trio = [bill(18, 12), bill(0, 72), bill(5, 43)];
  assert.deepEqual(
    trio.map((b) => potionCost(b)),
    [750, 2016, 1319],
  );
  // A parte de cada um é 4.085 / 3 = 1.361,7: o guerreiro e o mago pagam o que falta para ela e o
  // padre recebe. No fim os três ficam com a mesma conta.
  const shares = potionShares(trio);
  assert.deepEqual(shares, [-611, 653, -42]);
  assert.deepEqual(
    trio.map((b, i) => potionCost(b) - shares[i]!),
    [1361, 1363, 1361],
  );
  // Quem bebeu exatamente a parte dele não paga nem recebe.
  assert.deepEqual(
    potionShares([bill(0, 0), bill(0, 30), bill(0, 60)]),
    [-840, 0, 840],
  );
  // Sozinho, ninguém bebeu ou todos beberam igual: sem rateio.
  assert.deepEqual(potionShares([bill(10, 50)]), [0]);
  assert.deepEqual(potionShares([bill(0, 0), bill(0, 0)]), [0, 0]);
  assert.deepEqual(
    potionShares([bill(3, 7), bill(3, 7), bill(3, 7)]),
    [0, 0, 0],
  );
  // O tamanho do cinto e o nível do herói entram no preço, como no Mercador.
  assert.equal(
    potionCost({ ...bill(1, 1), belt: { hp: "media", mp: "grande" } }),
    23 * 2 + 28 * 3,
  );
  assert.ok(potionCost(bill(1, 1, 0, 200)) > potionCost(bill(1, 1)));
  // Com 0 no teto não há rateio.
  const cfg = structuredClone(BALANCE);
  cfg.rewards.potionShareCap = 0;
  assert.deepEqual(potionShares(trio, createBalance(cfg)), [0, 0, 0]);
});

test("D142: ninguém põe no rateio mais de um quarto do ouro que a corrida lhe pagou, e nenhum ouro é criado", () => {
  assert.equal(B.cfg.rewards.potionShareCap, 0.25);
  // Um bebeu 100 de mana (2.800) numa corrida que pagou 400 a cada um: a parte do colega seria
  // 1.400, e ele põe 100.
  assert.deepEqual(
    potionShares([bill(0, 0, 400), bill(0, 100, 400)]),
    [-100, 100],
  );
  // Dois pagam, cada um com o seu teto (um caiu cedo e levou menos ouro): quem bebeu recebe só o
  // que foi pago.
  assert.deepEqual(
    potionShares([bill(0, 0, 4000), bill(0, 0, 400), bill(0, 150, 4000)]),
    [-1000, -100, 1100],
  );
  // Em grupos quaisquer: a soma nunca passa de zero (o arredondamento perde menos de 1 de ouro por
  // herói), quem paga não passa do teto nem do que faltava, e quem recebe não passa do que bebeu a
  // mais.
  let seed = 7;
  const rnd = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  for (let k = 0; k < 500; k++) {
    const n = 2 + rnd(4);
    const bills = Array.from({ length: n }, () =>
      bill(rnd(60), rnd(140), rnd(9000), [40, 60, 190, 340][rnd(4)]!),
    );
    const cost = bills.map((b) => potionCost(b));
    const fair = cost.reduce((a, c) => a + c, 0) / n;
    const shares = potionShares(bills);
    const sum = shares.reduce((a, s) => a + s, 0);
    assert.ok(sum <= 0 && sum > -n, `a soma do rateio deu ${sum}`);
    shares.forEach((s, i) => {
      assert.ok(Number.isInteger(s));
      if (cost[i]! >= fair) assert.ok(s >= 0 && s <= cost[i]! - fair);
      else
        assert.ok(
          s <= 0 && -s <= fair - cost[i]! && -s <= 0.25 * bills[i]!.gold,
        );
    });
  }
});

test("D142: no trio da Masmorra 190 o padre é quem mais bebe; com o rateio os três ficam com a mesma conta", () => {
  const d = dungeonById("masmorra-190")!;
  const cs = ["guerreiro", "padre", "mago"] as const;
  const party = cs.map((c) => {
    const f = belowLimitFighter(c, 190, {}, B);
    return {
      ...f,
      potions: { ...f.potions, stock: 4000, hpStock: 2000, mpStock: 2000 },
    };
  });
  const run = simulateRun(d, party, { mode: "esperado" });
  assert.equal(run.outcome, "vitoria");
  const rw = runRewards(d, [190, 190, 190], run);
  const bills = cs.map(
    (_, i): PotionBill => ({
      level: 190,
      belt: { hp: "pequena", mp: "pequena" },
      used: {
        hp: run.rooms.reduce((a, r) => a + r.heroes[i]!.hpPotions, 0),
        mp: run.rooms.reduce((a, r) => a + r.heroes[i]!.mpPotions, 0),
      },
      gold: rw.heroes[i]!.gold,
    }),
  );
  const cost = bills.map((b) => potionCost(b));
  assert.ok(
    cost[1]! > 2 * cost[0]! && cost[1]! > 2 * cost[2]!,
    `a conta de cada um: ${cost.join(", ")}`,
  );
  const shares = potionShares(bills);
  assert.ok(shares[1]! > 0 && shares[0]! < 0 && shares[2]! < 0);
  const net = cost.map((c, i) => c - shares[i]!);
  assert.ok(
    Math.max(...net) - Math.min(...net) <= 2,
    `depois do rateio: ${net.join(", ")}`,
  );
});
