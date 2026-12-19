import assert from "node:assert/strict";
import test from "node:test";

import { Rng } from "../../../rng.ts";
import { fight, randomSource } from "../combat/fight.ts";
import type { EnemyInput, FighterInput } from "../combat/types.ts";
import { BALANCE } from "../config.ts";
import { CLASS_IDS } from "../content.ts";
import {
  ALL_DUNGEONS,
  DUNGEONS,
  HUNT_FARM_ABOVE,
  dungeonById,
  dungeonRooms,
  hasSeal,
} from "../dungeons/catalog.ts";
import { DUNGEON_EDGE } from "../dungeons/edge.generated.ts";
import { balance as B, createBalance } from "../formulas.ts";
import { createHero, heroRunFighter } from "../hero.ts";
import { simulateRun } from "../run/simulate.ts";
import {
  FARM_TRIOS,
  LIMIT_GROUP_PARTIES,
  LIMIT_HUNT_GROUPS,
  REGION_PARTIES,
  arrivingFighter,
  belowLimitFighter,
} from "../sim/calibration.ts";
import { limitEncounters as E } from "../sim/encounters.ts";
import { computeMonsterRow, createMonsters } from "./generate.ts";
import { MONSTER_TABLE } from "./table.generated.ts";

// Monstros gerados (spec §11), catálogo (§12), mecânicas de chefe (§12.3) e a corrida inteira.

const M = createMonsters();
// D91: os heróis de referência são os da build nova (a build recomendada de cada classe).
const BUILD = { source: "build" } as const;

test("a tabela gerada está em dia com as fórmulas (rodar scripts/gen-monsters.ts se mudar)", () => {
  for (const L of [1, 37, 100, 251, 500]) {
    const live = computeMonsterRow(L);
    const row = MONSTER_TABLE[L]!;
    for (const k of Object.keys(live) as (keyof typeof live)[])
      assert.ok(
        Math.abs(row[k] / live[k] - 1) < 1e-8,
        `L${L} ${k}: tabela ${row[k]} × agora ${live[k]}`,
      );
  }
});

test("§11.2: lacaio, elite, chefe menor e chefe de masmorra pelas fórmulas", () => {
  const L = 120;
  const r = M.row(L);
  const solo = { partySize: 1, type: "cacada" as const };
  const four = { partySize: 4, type: "masmorra" as const };
  const lac = M.lacaio(L, solo);
  // D22: a régua do spec (3 s; elite 4×); D17: golpe ×0,5 na Caçada solo, ×0,75 em dupla.
  assert.equal(lac.hp, 3 * r.soloDps);
  assert.equal(lac.autoRaw, r.lacaioHit * 0.5);
  assert.equal(
    M.lacaio(L, { partySize: 2, type: "cacada" }).autoRaw,
    r.lacaioHit * 0.75,
  );
  assert.equal(
    M.lacaio(L, { partySize: 4, type: "masmorra" }).autoRaw,
    r.lacaioHit,
  );
  assert.equal(M.elite(L, solo).hp, 4 * lac.hp);
  assert.equal(M.elite(L, solo).autoRaw, 1.8 * lac.autoRaw);
  assert.equal(
    M.lacaio(L, four).hp,
    3 * r.soloDps * B.partyScale(4, "masmorra"),
  );
  assert.equal(M.chefeMenor(L, solo).hp, 25 * r.soloDps);
  assert.ok(Math.abs(M.chefe(L, four).hp - 80 * r.partyDps) < 1e-6);
  assert.ok(
    Math.abs(
      M.chefe(L, { partySize: 2, type: "masmorra" }).hp -
        (80 * r.partyDps * 2.5) / 3.25,
    ) < 1e-6,
  );
});

test("§12.3: mecânicas do chefe entram por faixa", () => {
  const o = { partySize: 4, type: "masmorra" as const };
  const at = (L: number) => M.chefe(L, o);
  assert.ok(!at(39).curse && at(40).curse);
  assert.ok(!at(69).summon && at(70).summon);
  assert.ok(!at(99).manaDrain && at(100).manaDrain && at(100).charge);
  assert.ok(!at(149).phase && at(150).phase);
  const reg = M.regional(50, o);
  assert.equal(reg.archetype, "regional");
  assert.ok(reg.phase && reg.finalPhase);
});

test("§12.2 e D19: catálogo com 50 Caçadas, 37 Masmorras (só do 40) e 10 Chefes de Região", () => {
  const count = (k: string) => DUNGEONS.filter((d) => d.kind === k).length;
  assert.equal(count("cacada"), 50);
  assert.equal(count("masmorra"), 37);
  assert.equal(count("regional"), 10);
  assert.equal(new Set(DUNGEONS.map((d) => d.id)).size, DUNGEONS.length);
  assert.equal(dungeonById("toca")?.id, "cacada-1");
  assert.ok(!DUNGEONS.some((d) => d.kind === "masmorra" && d.level < 40));
  const m = dungeonById("masmorra-130")!;
  assert.deepEqual(m.party, { min: 1, max: 5 });
  assert.deepEqual(dungeonById("cacada-130")!.party, { min: 1, max: 5 });
});

test("D123: o jogo recomenda a DG a partir do nível que a calibragem garante", () => {
  // Até a D123 era R − 5 para tudo: o selo "Recomendada" ia para a Masmorra em que o grupo de
  // referência vencia de 0 a 34 em 100 (as do 40 ao 90) e para a Caçada que o herói sozinho não vence.
  const entry = B.cfg.limit.entryHuntsUpTo;
  for (const d of ALL_DUNGEONS) {
    const farm = d.kind === "cacada" && d.level > entry;
    assert.equal(d.minLevel, d.level + (farm ? HUNT_FARM_ABOVE : 0), d.id);
  }
  assert.equal(dungeonById("cacada-10")!.minLevel, 10);
  assert.equal(dungeonById("cacada-30")!.minLevel, 30);
  assert.equal(dungeonById("cacada-40")!.minLevel, 50);
  assert.equal(dungeonById("masmorra-130")!.minLevel, 130);
  assert.equal(dungeonById("regiao-1")!.minLevel, 50);
  // O nível recomendado é o do herói que calibra a DG: o trio abaixo do limite no nível da Masmorra
  // (D53) e quem chega à Caçada, `HUNT_FARM_ABOVE` acima dela, que o gerador usa de piso (D95). A
  // calibragem e o catálogo leem o mesmo número: mexer nele move os dois.
});

test("§12.1 e D14: salas 4 / 5 / 3 + elite / chefe; lacaios de R−4 a R; elite e chefe em R", () => {
  const d = dungeonById("masmorra-230")!;
  const rooms = dungeonRooms(d, 4, M);
  assert.deepEqual(
    rooms.map((r) => r.length),
    [4, 5, 4, 1],
  );
  for (const e of rooms.flat())
    if (e.archetype === "lacaio")
      assert.ok(e.level >= 226 && e.level <= 230, `lacaio ${e.level}`);
    else assert.equal(e.level, 230);
  // Região 5 (Terras Congeladas): metade dos lacaios bate com magia.
  const lacaios = rooms.flat().filter((e) => e.archetype === "lacaio");
  assert.ok(lacaios.filter((e) => e.magicAuto).length >= 5);
});

const hero = (cls: FighterInput["cls"], L = 120): FighterInput =>
  E.fighter(cls, L, BUILD);
const dummy = (extra: Partial<EnemyInput>): EnemyInput => ({
  archetype: "chefe",
  level: 120,
  hp: 1e15,
  autoRaw: 0,
  attacksPerSecond: 0.5,
  ...extra,
});

test("Maldição tira 3%/s de um não tanque; o Santuário do padre purifica", () => {
  const curse = {
    curse: { everySeconds: 20, pctPerSecond: 0.03, maxSeconds: 15 },
  };
  const noCleanse = fight([{ ...hero("mago"), skills: [] }], [dummy(curse)], {
    maxSeconds: 36,
    mode: "esperado",
  });
  assert.ok(
    noCleanse.heroes[0]!.hpPct < 0.6,
    `sem purificar: ${noCleanse.heroes[0]!.hpPct}`,
  );
  const withPriest = fight(
    [{ ...hero("mago"), skills: [] }, hero("padre")],
    [dummy(curse)],
    { maxSeconds: 36, mode: "esperado" },
  );
  assert.ok(withPriest.heroes[0]!.hpPct > noCleanse.heroes[0]!.hpPct);
});

test("Invocação traz lacaios; Drenar Mana seca o conjurador", () => {
  const minion = M.lacaio(120, { partySize: 1, type: "masmorra" });
  const s = fight(
    [hero("guerreiro")],
    [dummy({ summon: { everySeconds: 5, count: 2, minion } })],
    {
      maxSeconds: 11,
      mode: "esperado",
    },
  );
  assert.equal(s.enemiesLeft.length, 1 + 4);
  const drained = fight(
    [{ ...hero("mago"), skills: [], potions: { hp: 0, mp: 0, stock: 0 } }],
    [
      dummy({
        manaDrain: { everySeconds: 5, pctPerSecond: 0.03, durationSeconds: 6 },
      }),
    ],
    { maxSeconds: 12, mode: "esperado" },
  );
  assert.ok(drained.heroes[0]!.carry.mp < 0.9 * hero("mago").stats.mp);
});

test("a corrida leva HP e recargas de uma sala para a outra e acaba em vitória ou derrota, sem teto de tempo", () => {
  const d = dungeonById("masmorra-70")!;
  const party = ["guerreiro", "padre", "mago", "cacador"].map((c) =>
    hero(c as FighterInput["cls"], 70),
  );
  const win = simulateRun(d, party, { mode: "esperado" });
  assert.equal(win.outcome, "vitoria");
  assert.equal(win.rooms.length, 4);
  // Tolerância de ponto flutuante (127,3 × 127,30000000000001).
  assert.ok(win.seconds >= win.rooms.reduce((a, r) => a + r.seconds, 0) - 1e-6);
  // D53: perto do limite a composição pesa menos; sem tanque, abaixo do limite, perde.
  const lose = simulateRun(
    d,
    ["padre", "mago", "cacador", "assassino"].map((c) =>
      belowLimitFighter(c as FighterInput["cls"], 70),
    ),
    {
      mode: "esperado",
    },
  );
  assert.equal(lose.outcome, "derrota");
});

// ------------------------------------------------------------ calibragem da Fase 6 (D16–D19)

test("D16: a Investida vale 1,5× o golpe do chefe menor (não o do chefe, calibrado no tanque)", () => {
  const b = M.chefe(200, { partySize: 4, type: "masmorra" });
  const r = M.row(200);
  assert.ok(Math.abs(b.autoRaw * b.charge!.mult - 1.5 * r.menorHit) < 1e-6);
});

// D41 (25/11/2026, pedido do dono: "a pt só chega até o 500 se estiver no level máximo, com os
// melhores itens da classe, o kit do meta e os atributos da classe"): os monstros saem do perfil do
// limite e cada DG fica no ponto do grupo de calibração mais frágil (dungeons/edge.generated.ts). Os
// heróis destes testes estão no limite (limitEncounters); um degrau abaixo perde, e isso fica no relatório.
// D21/D22: nada se balanceia por tempo; a duração das salas não é cobrada.
/**
 * D71 (28/11/2026, o dono: "vamos aceitar o buff… temos mais níveis de DG do que força nos heróis"):
 * com o chefe novo o farm abaixo do limite vence ~9 em 10, não mais toda Masmorra. Quem perde é o
 * trio de um herói de dano só (os invocados tiram o dano dele do chefe); o grupo de 4 e o de 5 vencem
 * todas. Medido: 136 de 148 no modo esperado, toda Masmorra cai para 3 dos 4.
 */
test("D53/D71: o farm abaixo do limite vence ~9 em 10 Masmorras do nível (4 e 5 vencem todas); sem tanque e sem cura, perdem", () => {
  const below = (d: (typeof DUNGEONS)[number], c: readonly string[]) =>
    simulateRun(
      d,
      c.map((x) => belowLimitFighter(x as FighterInput["cls"], d.level)),
      { mode: "esperado" },
    );
  let wins = 0;
  let total = 0;
  for (const d of DUNGEONS.filter((x) => x.kind === "masmorra")) {
    let here = 0;
    for (const c of FARM_TRIOS) {
      const win = below(d, c).outcome === "vitoria";
      total++;
      if (win) wins++;
      if (win) here++;
      if (c.length >= 4) assert.ok(win, `${c.join("+")} ${d.id}`);
    }
    assert.ok(here >= FARM_TRIOS.length - 1, `${d.id}: só ${here} dos grupos de farm vencem`);
    if (![40, 70, 110, 160, 310, 490].includes(d.level)) continue;
    assert.notEqual(below(d, ["padre", "mago", "cacador"]).outcome, "vitoria", `${d.id} sem tanque`);
    assert.notEqual(below(d, ["guerreiro", "mago", "cacador"]).outcome, "vitoria", `${d.id} sem cura`);
  }
  assert.ok(wins / total >= 0.88, `o farm vence ${wins} de ${total}`);
});

// D134: o teste de cima cobra o farm no modo esperado. Com rolagem, medido em 18/12/2026 nas 37
// Masmorras até a 490, 100 corridas por grupo: o trio de farm vence 94,9%, o de 4 e o de 5, 99,4%; com
// os heróis 4, 8 e 12 níveis abaixo da Masmorra, 20%, 49% e 56%. Trazer mais gente não deixa a
// Masmorra mais difícil. O grupo de 5 só fica atrás do trio nas Masmorras 40, 60 e 80 (94% contra
// 99%): é uma cura para quatro, e o tanque cai num Golpe Pesado. Este teste segura os dois lados com
// rolagem: os três tamanhos acima de `limit.winTarget` no nível, e os maiores vencendo mais que o
// trio abaixo dele. São 30 corridas por Masmorra: com 8, o grupo de 5 somava 20 de 24 só pelo sorteio
// (com 100, de 93 a 98 em cada uma das três).
test("D134: com rolagem, o farm de 4 e o de 5 vencem a Masmorra do nível como o trio, e mais que ele abaixo do nível", () => {
  const [trio, , four, five] = FARM_TRIOS;
  const wins = (
    id: string,
    comp: readonly string[],
    level: number,
    seeds: number,
  ) => {
    const d = dungeonById(id)!;
    const party = comp.map((c) =>
      belowLimitFighter(c as FighterInput["cls"], level),
    );
    let won = 0;
    for (let seed = 1001; seed <= 1000 + seeds; seed++) {
      const run = simulateRun(
        d,
        party,
        { mode: "aleatorio", random: randomSource(new Rng(seed)) },
        B,
        M,
      );
      if (run.outcome === "vitoria") won++;
    }
    return won;
  };
  // No nível: as duas Masmorras onde o grupo de 5 mais perde (40 e 80) e uma do meio.
  const AT = [40, 80, 240];
  const SEEDS = 30;
  for (const comp of [trio!, four!, five!]) {
    const won = AT.reduce(
      (a, lv) => a + wins(`masmorra-${lv}`, comp, lv, SEEDS),
      0,
    );
    const runs = AT.length * SEEDS;
    assert.ok(
      won / runs >= B.cfg.limit.winTarget,
      `${comp.join("+")}: ${won} de ${runs}`,
    );
  }
  // Oito níveis abaixo da Masmorra o trio quase não vence; com mais um e com mais dois, vence.
  const below = (comp: readonly string[]) =>
    wins("masmorra-240", comp, 232, 10);
  const [t, f4, f5] = [below(trio!), below(four!), below(five!)];
  assert.ok(f4 > t, `4 heróis ${f4} × trio ${t}`);
  assert.ok(f5 > t, `5 heróis ${f5} × trio ${t}`);
});

// D135: a cura contínua que conta com o Golpe Pesado está pronta e desligada (`healHotBracesBuster`).
// O bolso da D134 era o grupo maior caindo mais que o trio abaixo do nível, com paladino e druida
// nas Masmorras 80 a 110: o tanque caía num Golpe Pesado com a cura contínua chegando depois dele.
// Medido em 100 corridas na Masmorra 80 com os heróis no 76: 70, 42 e 33 vitórias (3, 4 e 5 heróis)
// sem a chave; 98, 90 e 97 com ela. Ela fica desligada porque muda o aperto da Região: é o teste do
// D127, logo abaixo, que cai se alguém a ligar sem regerar a tabela.
test("D135: a cura contínua adiantada, se ligada, fecha o bolso do grupo maior abaixo do nível", () => {
  assert.equal(B.cfg.skills.healHotBracesBuster, false);
  const ON = (() => {
    const cfg = structuredClone(BALANCE);
    cfg.skills.healHotBracesBuster = true;
    return createBalance(cfg);
  })();
  const d = dungeonById("masmorra-80")!;
  const SEEDS = 20;
  const wins = (comp: readonly string[], Bx = B, Mx = M) => {
    const party = comp.map((c) =>
      belowLimitFighter(c as FighterInput["cls"], 76, {}, Bx),
    );
    let won = 0;
    for (let seed = 1001; seed <= 1000 + SEEDS; seed++) {
      const run = simulateRun(
        d,
        party,
        { mode: "aleatorio", random: randomSource(new Rng(seed)) },
        Bx,
        Mx,
      );
      if (run.outcome === "vitoria") won++;
    }
    return won;
  };
  const trio = FARM_TRIOS[1]!;
  const MON = createMonsters(ON);
  for (const comp of [
    [...trio, "mago"],
    [...trio, "mago", "assassino"],
  ]) {
    const on = wins(comp, ON, MON);
    const off = wins(comp);
    const who = `${comp.length} heróis`;
    assert.ok(on >= 0.8 * SEEDS, `${who}: ${on} de ${SEEDS}`);
    assert.ok(on >= off + 5, `${who}: ${on} com a chave, ${off} sem`);
  }
});

// D136: a cura não espera render em quem o golpe anunciado derrubaria. Era o mago a primeira queda do
// trio de guerreiro, padre e mago nas Masmorras do fim: a cura grande do padre só "rende" nele com
// menos de metade da vida, e ele entrava na Marca de Execução ou na Conjuração com 75% a 88% dela.
// Medido em 100 corridas nas Masmorras 370, 410 e 430: 89, 87 e 89 vitórias sem a regra; 98, 99 e 99
// com ela. Nas 37 Masmorras no nível o trio vai de 94,9% para 97,2%.
test("D136: com a cura completando quem o golpe anunciado derrubaria, o trio de um herói de dano vence as Masmorras do fim", () => {
  const OLD = (() => {
    const cfg = structuredClone(BALANCE);
    cfg.skills.healDoomedNoWait = false;
    return createBalance(cfg);
  })();
  const MOLD = createMonsters(OLD);
  const SEEDS = 40;
  const LEVELS = [370, 410, 430];
  const wins = (Bx = B, Mx = M) => {
    let won = 0;
    for (const lv of LEVELS) {
      const d = dungeonById(`masmorra-${lv}`)!;
      const party = FARM_TRIOS[0]!.map((c) =>
        belowLimitFighter(c as FighterInput["cls"], lv, {}, Bx),
      );
      for (let seed = 1001; seed <= 1000 + SEEDS; seed++) {
        const run = simulateRun(
          d,
          party,
          { mode: "aleatorio", random: randomSource(new Rng(seed)) },
          Bx,
          Mx,
        );
        if (run.outcome === "vitoria") won++;
      }
    }
    return won;
  };
  const total = SEEDS * LEVELS.length;
  const now = wins();
  const before = wins(OLD, MOLD);
  // D139: com o aperto das Masmorras gerado de novo o trio volta para perto dos 9 em 10 que a tabela
  // pede (111 de 120 aqui; com a tabela de antes, feita antes desta regra, passava de 93%). O que o
  // teste segura é o que a regra dá.
  assert.ok(now >= 0.88 * total, `${now} de ${total}`);
  assert.ok(now >= before + 5, `${now} com a regra, ${before} sem`);
});

// D137: o que derruba o trio de guerreiro, padre e mago nas Masmorras 160 a 190 é o estoque de poções
// da régua (100 por herói, vida e mana juntas), e não o golpe. O chefe dessas Masmorras dura uns 200 s
// contra 150 s das de antes, o padre bebe as 100 antes do fim, fica sem mana e o tanque cai nos
// últimos segundos. Medido em 100 corridas nas 37 Masmorras: o padre zera o estoque em 1.149 de
// 3.700, e em 98 das 103 derrotas ele tinha zerado; com 150 poções o trio vence 100 de 100 nas
// Masmorras 160, 170, 180 e 190 (eram 93, 97, 91 e 89) e nenhuma fica abaixo de 9 em 10. Os outros
// grupos não chegam perto de zerar. Quem mexer no estoque da régua, no tempo do chefe ou no gasto de
// mana de quem cura precisa rever este teste e o D137.
test("D137: nas Masmorras 180 e 190 o trio de um só curandeiro cai quando o estoque de poções da régua acaba", () => {
  const SEEDS = 40;
  const LEVELS = [180, 190];
  const tally = (stock?: number) => {
    let won = 0;
    let dry = 0;
    let lost = 0;
    let lostDry = 0;
    for (const lv of LEVELS) {
      const d = dungeonById(`masmorra-${lv}`)!;
      const party = FARM_TRIOS[0]!.map((c) => {
        const f = belowLimitFighter(c as FighterInput["cls"], lv, {}, B);
        return stock ? { ...f, potions: { ...f.potions, stock } } : f;
      });
      const healer = party.findIndex((f) => f.cls === "padre");
      for (let seed = 1001; seed <= 1000 + SEEDS; seed++) {
        const run = simulateRun(
          d,
          party,
          { mode: "aleatorio", random: randomSource(new Rng(seed)) },
          B,
          M,
        );
        const out = run.heroes[healer]!.pots <= 0;
        if (out) dry++;
        if (run.outcome === "vitoria") won++;
        else {
          lost++;
          if (out) lostDry++;
        }
      }
    }
    return { won, dry, lost, lostDry };
  };
  const total = SEEDS * LEVELS.length;
  const ruler = tally();
  // Com o estoque da régua quem cura quase sempre termina sem poção, e toda derrota é sem poção.
  assert.ok(ruler.dry >= 0.8 * total, `${ruler.dry} de ${total} sem poção`);
  assert.equal(ruler.lostDry, ruler.lost, "derrota com poção sobrando");
  // Com 150 poções ele não zera, e o trio não perde: não há outra causa escondida.
  const more = tally(150);
  assert.equal(more.dry, 0);
  assert.ok(more.won >= total - 1, `${more.won} de ${total}`);
});

// D138: dar à régua os dois estoques do herói de verdade (100 de vida e 100 de mana) não tira o trio do
// relógio das poções. O padre bebe quase só mana: de 2 a 4 poções de vida na corrida inteira e umas
// 120 de mana na Masmorra 190, quando ela não falta. Com os dois estoques ele segue sem mana em 355 de
// 400 corridas das Masmorras 160 a 190 (o trio vence 384; com o estoque único, 370). E o estoque maior
// piora: com 100 de vida e 200 de mana o gerador do aperto, que busca o golpe sem Cataclismo, sobe o
// golpe das Masmorras 410 a 490 em 11% a 41% e estica a luta do trio com o chefe até 425 s. O estoque
// é o fôlego do grupo de um só curandeiro, e é ele que segura a duração da luta na régua.
test("D138: com dois estoques de 100 o padre do trio continua sem poção de mana nas Masmorras 180 e 190", () => {
  const SEEDS = 40;
  const LEVELS = [180, 190];
  let dry = 0;
  let hpDrunk = 0;
  for (const lv of LEVELS) {
    const d = dungeonById(`masmorra-${lv}`)!;
    const party = FARM_TRIOS[0]!.map((c) => {
      const f = belowLimitFighter(c as FighterInput["cls"], lv, {}, B);
      return {
        ...f,
        potions: { ...f.potions, stock: 200, hpStock: 100, mpStock: 100 },
      };
    });
    const healer = party.findIndex((f) => f.cls === "padre");
    for (let seed = 1001; seed <= 1000 + SEEDS; seed++) {
      const h = simulateRun(
        d,
        party,
        { mode: "aleatorio", random: randomSource(new Rng(seed)) },
        B,
        M,
      ).heroes[healer]!;
      if ((h.mpPots ?? 0) <= 0) dry++;
      hpDrunk += 100 - (h.hpPots ?? 100);
    }
  }
  const total = SEEDS * LEVELS.length;
  assert.ok(dry >= 0.8 * total, `${dry} de ${total} sem poção de mana`);
  assert.ok(
    hpDrunk <= 10 * total,
    `${hpDrunk} poções de vida em ${total} corridas`,
  );
});

test("D53: o chefe de Região (até o do 500) cai para os 4 no limite perfeito: tanque, tanque, cura, dano; tanque, cura, cura, dano; tanque, cura, dano, dano", () => {
  for (const d of DUNGEONS.filter((x) => x.kind === "regional"))
    for (const c of REGION_PARTIES)
      assert.equal(
        simulateRun(
          d,
          c.map((x) => hero(x as FighterInput["cls"], d.level)),
          { mode: "esperado" },
        ).outcome,
        "vitoria",
        `${c.join("+")} ${d.id}`,
      );
});

// D91: o golpe e o Cataclismo da Região saíam só dos três grupos de 4; com a build nova o golpe quase
// dobrou e os grupos de 5 no limite (os do D50, com o paladino de tanque único e o druida de cura
// única) passaram a perder. Eles viraram o piso da Região no gerador.
test("D50/D91: os seis grupos de 5 no limite vencem todo chefe de Região", () => {
  for (const d of DUNGEONS.filter((x) => x.kind === "regional"))
    for (const c of LIMIT_GROUP_PARTIES)
      assert.equal(
        simulateRun(
          d,
          c.map((x) => hero(x, d.level)),
          { mode: "esperado" },
        ).outcome,
        "vitoria",
        `${c.join("+")} ${d.id}`,
      );
});

// D127: o Chefe de Região não leva o selo "Recomendada", porque nenhum nível garante a vitória nele a
// quem não está no limite. É a medida que sustenta o que a tela diz dele ("pede o grupo cheio"): se
// o aperto do Chefe mudar e isto deixar de valer, o texto e o selo têm de ser revistos juntos.
test("D127: abaixo do limite, só o grupo cheio vence o Chefe de Região perto do nível dele", () => {
  const wins = (
    d: (typeof DUNGEONS)[number],
    c: readonly string[],
    above: number,
  ) =>
    simulateRun(
      d,
      c.map((x) =>
        belowLimitFighter(x as FighterInput["cls"], d.level + above),
      ),
      { mode: "esperado" },
    ).outcome === "vitoria";
  assert.ok(hasSeal("cacada") && hasSeal("masmorra") && !hasSeal("regional"));
  const full = ["guerreiro", "padre", "druida", "mago", "cacador"];
  let four = 0;
  for (const d of DUNGEONS.filter((x) => x.kind === "regional")) {
    // O grupo cheio, com duas curas, vence no nível do Chefe ou um acima.
    assert.ok(wins(d, full, 0) || wins(d, full, 1), `${d.id}: o grupo cheio`);
    // O trio que farma a Masmorra do nível não vence o Chefe nem 3 níveis acima dele.
    for (const c of FARM_TRIOS.filter((x) => x.length === 3))
      for (const above of [0, 3])
        assert.ok(!wins(d, c, above), `${c.join("+")} ${d.id} +${above}`);
    for (const c of REGION_PARTIES) if (wins(d, c, 0)) four++;
  }
  // Os três grupos de 4 que calibram o Chefe no limite: abaixo dele, 3 vitórias em 30 no nível do
  // Chefe (o de duas curas, nas Regiões 1, 2 e 7).
  assert.ok(four <= 5, `${four} de 30 grupos de 4 vencem no nível do Chefe`);
});

// D91: o Cataclismo da Caçada sai do herói sozinho (D53) e vinha cedo demais para o grupo, que luta
// contra o chefe na escala do grupo. Cada tamanho de grupo tem o tempo dele.
test("D91: o Cataclismo do chefe menor da Caçada é por tamanho de grupo; sem o do tamanho, o do herói sozinho; sem aperto, o do config", () => {
  const at = (partySize: number, edge?: (typeof DUNGEON_EDGE)[string]) =>
    M.chefeMenor(120, { partySize, type: "cacada", edge }).cataclysm!
      .atSeconds;
  const edge = { hit: 1, cataclysmAt: 50, partyCataclysmAt: { 3: 77 } };
  assert.equal(at(1, edge), 50);
  assert.equal(at(3, edge), 77);
  assert.equal(at(4, edge), 50);
  assert.equal(at(4, { hit: 1 }), B.cfg.monsters.menorCataclysmAtSeconds);
  assert.equal(at(1), B.cfg.monsters.menorCataclysmAtSeconds);
  // A tabela gravada: toda Caçada com aperto traz o tempo dos quatro tamanhos de grupo.
  let hunts = 0;
  for (const d of DUNGEONS.filter((x) => x.kind === "cacada")) {
    const e = DUNGEON_EDGE[d.id];
    if (!e) continue;
    hunts++;
    for (const n of [2, 3, 4, 5]) {
      const t = e.partyCataclysmAt?.[n];
      assert.ok(t !== undefined && t >= 20 && t <= 150, `${d.id} grupo de ${n}: ${t}`);
    }
  }
  assert.ok(hunts >= 40, `só ${hunts} Caçadas com aperto`);
});

/** D40: na zona de entrada (fora do aperto do D41) o mago solo segue perdendo a Caçada do 30. */
const D40_MAGO_SOLO_ENTRY = new Set([30]);

test("D41/D53: no limite, toda classe vence sozinha a Caçada 10 níveis abaixo (a de entrada, a do nível), e os grupos de 2 a 5 a do próprio nível", () => {
  for (const d of DUNGEONS.filter((x) => x.kind === "cacada")) {
    // D53: fora da zona de entrada, sozinho se farma 10 abaixo; quem tem de vencer é o herói 10 acima.
    const soloLevel =
      d.level > B.cfg.limit.entryHuntsUpTo ? Math.min(500, d.level + 10) : d.level;
    for (const c of [
      "guerreiro",
      "paladino",
      "padre",
      "druida",
      "mago",
      "cacador",
      "assassino",
    ] as const) {
      const r = simulateRun(
        d,
        [E.fighter(c, soloLevel, { ...BUILD, solo: true })],
        { mode: "esperado" },
      );
      // Zona de entrada (sem aperto, como antes do D41): o mago solo perde a do 30 desde a D40.
      if (
        c === "mago" &&
        d.level <= B.cfg.limit.entryHuntsUpTo &&
        D40_MAGO_SOLO_ENTRY.has(d.level)
      )
        continue;
      assert.equal(r.outcome, "vitoria", `${c} ${d.id}`);
    }
    for (const group of Object.values(LIMIT_HUNT_GROUPS))
      for (const c of group)
        assert.equal(
          simulateRun(
            d,
            c.map((x) => hero(x, d.level)),
            { mode: "esperado" },
          ).outcome,
          "vitoria",
          `${c.join("+")} ${d.id}`,
        );
  }
});

// D37 e D41: as Caçadas da zona de entrada ficam fora do aperto (`limit.entryHuntsUpTo`): o herói
// recém-criado de toda classe, com o kit do jogo e sem treino, vence a 1ª (com o aperto, o mago novo
// perdia 59%, 26/11/2026).
test("D37: o herói recém-criado de toda classe vence a 1ª Caçada, no esperado e no aleatório", () => {
  const d = dungeonById("cacada-1")!;
  assert.equal(DUNGEON_EDGE[d.id], undefined);
  let n = 0;
  for (const cls of CLASS_IDS) {
    const f = heroRunFighter(createHero(cls, () => `h${n++}`));
    assert.equal(
      simulateRun(d, [f], { mode: "esperado" }).outcome,
      "vitoria",
      cls,
    );
    for (let i = 0; i < 40; i++)
      assert.equal(
        simulateRun(d, [f], {
          mode: "aleatorio",
          random: randomSource(new Rng(77 + i * 7919)),
        }).outcome,
        "vitoria",
        `${cls} semente ${i}`,
      );
  }
});

// D95: sozinho se farma a Caçada de baixo, e o herói chega à seguinte com os itens dela. O golpe e o
// Cataclismo do chefe têm de deixar esse herói vencer: medindo só o do limite (D91), o Cataclismo vinha
// antes de ele matar o chefe e a jornada solo empacava entre o 50 e o 90 em cinco das sete classes.
test("D95: quem chega à Caçada com os itens da Caçada de baixo vence, nas sete classes", () => {
  const hunts = DUNGEONS.filter((d) => d.kind === "cacada" && DUNGEON_EDGE[d.id]);
  assert.ok(hunts.length >= 40, `só ${hunts.length} Caçadas com aperto`);
  const lost: string[] = [];
  for (const d of hunts)
    for (const cls of CLASS_IDS) {
      const r = simulateRun(d, [arrivingFighter(cls, d.level)], {
        mode: "esperado",
      });
      if (r.outcome !== "vitoria") lost.push(`${cls} ${d.level}`);
    }
  assert.deepEqual(lost, []);
  // Com rolagem, nas Caçadas do começo do aperto (onde a jornada parava): 9 em 10.
  for (const level of [40, 70, 90]) {
    const d = hunts.find((x) => x.level === level)!;
    for (const cls of CLASS_IDS) {
      const f = arrivingFighter(cls, d.level);
      let wins = 0;
      for (let i = 0; i < 20; i++)
        if (
          simulateRun(d, [f], {
            mode: "aleatorio",
            random: randomSource(new Rng(311 + i * 7919 + level)),
          }).outcome === "vitoria"
        )
          wins++;
      assert.ok(wins >= 17, `${cls} na Caçada ${level}: ${wins} de 20`);
    }
  }
});

// D124: o piso de quem chega vale também em grupo. O gerador media a Caçada em grupo só no herói do
// limite (D53, D91), e o grupo de quem chega — cada herói 10 acima dela, com os itens da Caçada de
// baixo, cada um vencendo sozinho — perdia junto: de 28 a 74 em 100 na Caçada que o jogo recomenda (build
// de grupo, sete dos oito grupos de calibração), e todas as corridas da dupla com tanque nas 440 e 490,
// só pelo Cataclismo. Juntar-se não pode deixar a Caçada mais difícil.
test("D124: o grupo de quem chega à Caçada vence nos quatro tamanhos, com a build de caça e com a de grupo", () => {
  const hunts = DUNGEONS.filter(
    (d) => d.kind === "cacada" && DUNGEON_EDGE[d.id],
  );
  const builds = ["solo", "grupo"] as const;
  const groups = Object.values(LIMIT_HUNT_GROUPS).flat();
  const lost: string[] = [];
  for (const d of hunts)
    for (const comp of groups)
      for (const build of builds) {
        const party = comp.map((c) => arrivingFighter(c, d.level, B, build));
        if (simulateRun(d, party, { mode: "esperado" }).outcome !== "vitoria")
          lost.push(`${comp.join("+")} (${build}) ${d.level}`);
      }
  assert.deepEqual(lost, []);
  // Com rolagem, onde o grupo mais perdia: 9 em 10.
  for (const level of [160, 490]) {
    const d = hunts.find((x) => x.level === level)!;
    for (const comp of groups)
      for (const build of builds) {
        const party = comp.map((c) => arrivingFighter(c, d.level, B, build));
        let wins = 0;
        for (let i = 0; i < 20; i++)
          if (
            simulateRun(d, party, {
              mode: "aleatorio",
              random: randomSource(new Rng(311 + i * 7919 + level)),
            }).outcome === "vitoria"
          )
            wins++;
        assert.ok(
          wins >= 17,
          `${comp.join("+")} (${build}) na Caçada ${level}: ${wins} de 20`,
        );
      }
  }
});

// D21: sem teto de tempo — a Caçada lenta do druida termina, só leva mais.
test("Caçada solo sem teto de tempo: o druida termina a do 451", () => {
  const d = DUNGEONS.find((x) => x.kind === "cacada" && x.level === 451)!;
  const r = simulateRun(
    d,
    [E.fighter("druida", 451, { ...BUILD, solo: true })],
    { mode: "esperado" },
  );
  assert.equal(r.outcome, "vitoria");
});
