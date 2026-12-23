import { Rng } from "../../../rng.ts";
import { fight, randomSource } from "../combat/fight.ts";
import type { EnemyInput, FighterInput } from "../combat/types.ts";
import { type ClassId, CLASSES } from "../content.ts";
import { type DungeonDef, DUNGEONS } from "../dungeons/catalog.ts";
import { type Balance, balance as gameBalance } from "../formulas.ts";
import { createMonsters } from "../monsters/generate.ts";
import { potionPrice } from "../npcs/merchant.ts";
import { runRewards } from "../run/rewards.ts";
import { type RunResult, simulateRun } from "../run/simulate.ts";
import { previewSkillV2 } from "../skills/v2/compile.ts";
import { KITS_V2 } from "../skills/v2/index.ts";
import {
  type LimitStep,
  FARM_TRIOS,
  LIMIT_GROUP_PARTIES,
  LIMIT_STEPS,
  REGION_PARTIES,
  belowLimitFighter,
  limitFighter,
} from "./calibration.ts";
import { type SimOptions, createEncounters } from "./encounters.ts";

/**
 * O relatório da §14 (Fase 7): as invariantes do spec rodadas na engine nova, com corridas inteiras
 * (as 4 salas) no modo esperado, o Monte Carlo do §14.9 no modo aleatório, o ritmo do §14.7 com o XP
 * real das Caçadas e a meta de economia do §13. Nada aqui cobra duração (D21): o tempo aparece só como
 * informação. Uma linha "aceita" é uma falha conhecida com decisão (D20) ou achado aberto (P63).
 */

export type LineStatus = "ok" | "falha" | "aceita" | "info";

export interface ReportLine {
  section: string;
  label: string;
  status: LineStatus;
  detail: string;
}

export interface ReportOptions {
  /** Corridas por cenário no Monte Carlo (o spec pede 200). */
  mcRuns?: number;
}

type Comp = ClassId[];
// D91: os heróis de referência do relatório são os da build nova (a build recomendada de cada classe).
const BUILD: SimOptions = { source: "build" };
const short = (c: Comp) => c.map((x) => x.slice(0, 3)).join("+");
const pct = (x: number) => `${Math.round(x * 100)}%`;

/** O que as partes dividem: heróis e monstros de referência, as Masmorras e as Regiões. */
function reportContext(B: Balance) {
  const E = createEncounters(B, "limite");
  const M = createMonsters(B);
  const masmorras = DUNGEONS.filter((d) => d.kind === "masmorra");
  const party = (c: Comp, L: number, extra: SimOptions = {}) =>
    c.map((x) => E.fighter(x, L, { ...BUILD, ...extra }));
  const run = (
    d: DungeonDef,
    c: Comp,
    extra: SimOptions = {},
    random?: { next(): number },
  ): RunResult =>
    simulateRun(
      d,
      party(c, d.level, extra),
      random ? { mode: "aleatorio", random } : { mode: "esperado" },
      B,
      M,
    );
  /** D53: a corrida com o herói abaixo do limite (o farm de Masmorra). */
  const runBelow = (
    d: DungeonDef,
    c: Comp,
    random?: { next(): number },
  ): RunResult =>
    simulateRun(
      d,
      c.map((x) => belowLimitFighter(x, d.level, {}, B)),
      random ? { mode: "aleatorio", random } : { mode: "esperado" },
      B,
      M,
    );
  const regioes = DUNGEONS.filter((d) => d.kind === "regional");
  return { B, E, M, masmorras, regioes, run, runBelow };
}
type ReportContext = ReturnType<typeof reportContext>;

/** As linhas de uma parte, na ordem em que ela as escreve. */
function collector() {
  const lines: ReportLine[] = [];
  const add = (
    section: string,
    label: string,
    status: LineStatus,
    detail: string,
  ) => lines.push({ section, label, status, detail });
  return { lines, add };
}

// -------------------------------------------------------------- §14.1 e §14.8
function compositionLines(ctx: ReportContext): ReportLine[] {
  const { B, M, masmorras, regioes, run, runBelow } = ctx;
  const { lines, add } = collector();
  // D53 (26/11/2026, o dono): a Masmorra é o farm — o trio tanque + cura + dano ABAIXO do limite vence a
  // do próprio nível; a Região é o desafio — 4 heróis no limite perfeito vencem, apertado. Perto do
  // limite a composição pesa menos (o grupo de 5 no limite passa com folga). Nada engessado: são
  // referências de build.
  const S1 = "§14.1 Composições (D53: farm de Masmorra abaixo do limite; Região com 4 no limite)";
  const groupDgs = DUNGEONS.filter((d) => d.kind !== "cacada");
  const stepRun = (d: DungeonDef, c: Comp, step?: LimitStep["id"]) =>
    simulateRun(
      d,
      c.map((x) => limitFighter(x, d.level, step ? { step } : {}, B)),
      { mode: "esperado" },
      B,
      M,
    );
  // D71 (28/11/2026, o dono aceitou o buff do chefe): o farm vence ~9 em 10 Masmorras do nível. O
  // grupo com um herói de dano só perde algumas (os invocados tiram ele do chefe); o de 4 e o de 5
  // seguem vencendo todas.
  let farmWins = 0;
  let farmRuns = 0;
  for (const c of FARM_TRIOS) {
    const lost = masmorras
      .filter((d) => runBelow(d, [...c]).outcome !== "vitoria")
      .map((d) => d.level);
    farmRuns += masmorras.length;
    farmWins += masmorras.length - lost.length;
    add(
      S1,
      `farm: trio ${short([...c])} abaixo do limite vence a Masmorra do nível`,
      lost.length === 0 ? "ok" : singleDps([...c]) ? "aceita" : "falha",
      lost.length === 0
        ? `${masmorras.length}/${masmorras.length}`
        : singleDps([...c])
          ? `perde em ${lost.join(", ")} (D71: um herói de dano só; os invocados tiram ele do chefe)`
          : `perde em ${lost.join(", ")} (rodar scripts/gen-edge.ts)`,
    );
  }
  add(
    S1,
    "D71: o farm vence ~9 em 10 Masmorras do nível (todos os grupos de farm somados, ≥ 88%)",
    farmWins / farmRuns >= 0.88 ? "ok" : "falha",
    `${farmWins}/${farmRuns} (${pct(farmWins / farmRuns)})`,
  );
  for (const c of REGION_PARTIES) {
    const lost = regioes
      .filter((d) => stepRun(d, [...c]).outcome !== "vitoria")
      .map((d) => d.level);
    add(
      S1,
      `Região: ${short([...c])} no limite vence`,
      lost.length === 0 ? "ok" : "falha",
      lost.length === 0
        ? `${regioes.length}/${regioes.length}`
        : `perde em ${lost.join(", ")} (rodar scripts/gen-edge.ts)`,
    );
  }
  for (const c of LIMIT_GROUP_PARTIES) {
    const won = groupDgs.filter((d) => stepRun(d, [...c]).outcome === "vitoria").length;
    add(S1, `grupo de 5 ${short([...c])} no limite`, "info", `vence ${won}/${groupDgs.length}`);
  }
  const main = [...REGION_PARTIES[0]!];
  for (const st of LIMIT_STEPS) {
    const won = regioes.filter((d) => stepRun(d, main, st.id).outcome === "vitoria").length;
    add(
      S1,
      `Região, um degrau abaixo (${st.label}) no ${short(main)}`,
      "info",
      `vence ${won}/${regioes.length} (${pct(won / regioes.length)})`,
    );
  }
  // Quem ficou de fora da calibração: medido, não cobrado.
  const others: [string, Comp, string][] = [
    ["2 tanques, padre e druida (sem DPS puro)", ["guerreiro", "padre", "druida", "paladino"], " (D42: o druida soma dano, mas não faz o papel do DPS)"],
    ["paladino com o druida", ["paladino", "druida", "mago", "cacador", "assassino"], " (D42: o druida rende como o padre também com o paladino de tanque)"],
    ["paladino de tanque", ["paladino", "padre", "mago", "cacador", "assassino"], ""],
    ["grupo de 4", ["guerreiro", "padre", "mago", "cacador"], " (D41: a PT completa é de 5; com 4 a falta aparece)"],
    ["trio", ["guerreiro", "padre", "mago"], " (a sala da Masmorra não encolhe abaixo de 3)"],
  ];
  for (const [what, c, why] of others) {
    const won = groupDgs.filter((d) => stepRun(d, c).outcome === "vitoria").length;
    add(S1, `${what} ${short(c)} no limite`, "info", `vence ${won}/${groupDgs.length}${why}`);
  }
  // D53: o farm precisa de tanque, cura e dano; no limite a composição pesa menos (não é cobrado lá).
  const mustLose: [string, Comp][] = [
    ["sem tanque", ["padre", "mago", "cacador"]],
    ["sem tanque", ["druida", "mago", "assassino"]],
    ["sem cura", ["guerreiro", "mago", "cacador"]],
    ["sem cura", ["paladino", "mago", "assassino"]],
    ["sem dano", ["guerreiro", "padre", "paladino"]],
  ];
  for (const [what, c] of mustLose) {
    const won = masmorras
      .filter((d) => runBelow(d, c).outcome === "vitoria")
      .map((d) => d.level);
    add(
      S1,
      `${what} ${short(c)} abaixo do limite perde a Masmorra do nível`,
      won.length === 0 ? "ok" : won.length <= 4 ? "aceita" : "falha",
      won.length === 0
        ? `perde as ${masmorras.length}`
        : `vence em ${won.join(", ")}`,
    );
  }

  // ------------------------------------------------------------ §14.8
  const S8 = "§14.8 Proficiência";
  // D41: a proficiência de 10 × L faz parte do limite; sem treino (b = 1) o grupo perde, e é o esperado.
  const ref: Comp = [...LIMIT_GROUP_PARTIES[0]!];
  const low = masmorras.filter((d) => d.level <= 100);
  const lowWon = low.filter(
    (d) => run(d, ref, { proficiency: () => 1 }).outcome === "vitoria",
  ).length;
  add(
    S8,
    `grupo de 5 sem treino (b = 1) até o L100`,
    "info",
    `vence ${lowWon}/${low.length} (D41: o treino faz parte do limite)`,
  );
  return lines;
}

// -------------------------------------------------------------- §14.9 e §14.10
const S10 = "§14.10 Sala de lacaios";

/** [o que é, composição, deve vencer, abaixo do limite?, onde] */
type Scenario = [string, Comp, boolean, boolean, DungeonDef[]];

/** Os cenários do Monte Carlo. Cada um semeia as próprias corridas, então roda sozinho. */
function monteCarloScenarios(ctx: ReportContext): Scenario[] {
  const { masmorras, regioes } = ctx;
  const mcLevels = [40, 70, 100, 150, 200, 300, 400, 500].map((L) =>
    masmorras.reduce((a, d) =>
      Math.abs(d.level - L) < Math.abs(a.level - L) ? d : a,
    ),
  );
  const regionLevels = [100, 200, 300, 400, 500].map(
    (L) => regioes.find((d) => d.level === L) ?? regioes.at(-1)!,
  );
  return [
    ...FARM_TRIOS.map((c): Scenario => ["farm", [...c], true, true, mcLevels]),
    ...REGION_PARTIES.map(
      (c): Scenario => ["Região", [...c], true, false, regionLevels],
    ),
    ["sem tanque", ["padre", "mago", "cacador"], false, true, mcLevels],
  ];
}

function monteCarloLines(
  ctx: ReportContext,
  scenarios: Scenario[],
  n: number,
): ReportLine[] {
  const { B, run, runBelow } = ctx;
  const { lines, add } = collector();
  const S9 = `§14.9 Monte Carlo (modo aleatório, ${n} corridas por cenário)`;
  const mc = (d: DungeonDef, c: Comp, below: boolean) => {
    const out: RunResult[] = [];
    for (let s = 1; s <= n; s++) {
      const random = randomSource(new Rng(s * 7919 + d.level));
      out.push(below ? runBelow(d, c, random) : run(d, c, {}, random));
    }
    return out;
  };
  // D41: "vence 9 em 10" (decisão do dono) no grupo de calibração; o gerador confere com 20 corridas,
  // aqui são `n`: até 5 p.p. abaixo fica aceito pelo sorteio.
  const WIN = B.cfg.limit.winTarget;
  const cloth = (Object.keys(CLASSES) as ClassId[]).filter(
    (c) => CLASSES[c].armor === "leve",
  );
  let roomLine: { L: number; roomDeath: number }[] | null = null;
  for (const [what, c, win, below, dgs] of scenarios) {
    const rates = dgs.map((d) => {
      const rs = mc(d, c, below);
      return {
        L: d.level,
        rate: rs.filter((r) => r.outcome === "vitoria").length / rs.length,
        roomDeath:
          rs.filter((r) =>
            r.rooms
              .slice(0, 3)
              .some((room) =>
                room.heroes.some((h, j) => !h.alive && cloth.includes(c[j]!)),
              ),
          ).length / rs.length,
      };
    });
    const bad = rates.filter((x) => (win ? x.rate < WIN : x.rate > 0.05));
    const nearWin = win && bad.every((x) => x.rate >= WIN - 0.05);
    // D71: com o chefe novo, o grupo de um herói de dano só fica abaixo de 9 em 10 (aceito pelo dono).
    const d71 = win && bad.length > 0 && singleDps(c);
    // D29 e D33: até o L90 (onde a Consagração do paladino entra, D32) quem devia perder pode
    // vencer às vezes no aleatório; do 100 em diante, não.
    const earlyBand = !win && bad.length > 0 && bad.every((x) => x.L < 100);
    add(
      S9,
      `${what} ${short(c)} ${win ? `vence em ≥ ${pct(WIN)}` : "vence em ≤ 5%"}`,
      bad.length === 0 ? "ok" : earlyBand || nearWin || d71 ? "aceita" : "falha",
      rates.map((x) => `L${x.L} ${pct(x.rate)}`).join(" · ") +
        (bad.length && d71 && !nearWin
          ? " (D71: um herói de dano só; os invocados tiram ele do chefe)"
          : bad.length && nearWin
          ? " (D41: a até 5 p.p. da meta, sorteio)"
          : bad.length && !win
            ? earlyBand
              ? " (D29/D33: até o L90 fica como exceção)"
              : " (P73: no começo da faixa o sorteio às vezes fecha antes do Cataclismo)"
            : ""),
    );
    if (what === "sem tanque") roomLine = rates;
  }
  if (roomLine) {
    const weak = roomLine.filter((x) => x.roomDeath < 0.5);
    add(
      S10,
      "sem tanque, um herói de pano morre nas salas 1–3 em ≥ 50%",
      // D31: aceito pelo dono; na sala de lacaios o tanque não faz falta, só o chefe cobra o tanque.
      weak.length === 0 ? "ok" : "aceita",
      roomLine.map((x) => `L${x.L} ${pct(x.roomDeath)}`).join(" · ") +
        (weak.length
          ? " (D31: aceito; nas salas os DPS tiram os lacaios do tanque, e subir o golpe mataria a PT completa junto)"
          : ""),
    );
  }
  return lines;
}

function mechanicsLines(ctx: ReportContext): ReportLine[] {
  const { B, E, M } = ctx;
  const { lines, add } = collector();
  add(
    S10,
    "a PT de referência limpa cada sala em 25–40 s",
    "info",
    "não cobrado: nada se balanceia por tempo (D21/D22)",
  );

  // Mecânicas sem [SIM]: Maldição e Drenar Mana.
  const SM = "§14.9 Mecânicas";
  const dummy = (extra: Partial<EnemyInput>): EnemyInput => ({
    archetype: "chefe",
    level: 100,
    hp: 1e15,
    autoRaw: 0,
    attacksPerSecond: 0.5,
    ...extra,
  });
  const boss100 = M.chefe(100, { partySize: 4, type: "masmorra" });
  const lone = (c: ClassId, skills = true): FighterInput => {
    const f = E.fighter(c, 100, BUILD);
    return {
      ...f,
      ...(skills ? {} : { skills: [] }),
      potions: { hp: 0, mp: 0, stock: 0 },
    };
  };
  const cursed = (withPriest: boolean) =>
    fight(
      withPriest ? [lone("mago", false), lone("padre")] : [lone("mago", false)],
      [dummy({ curse: boss100.curse! })],
      { maxSeconds: 20 + boss100.curse!.maxSeconds, mode: "esperado" },
    ).heroes[0]!.hpPct;
  const curseAlone = 1 - cursed(false);
  const curseCleansed = 1 - cursed(true);
  add(
    SM,
    "Maldição: o Santuário purifica",
    curseCleansed < curseAlone ? "ok" : "falha",
    `o mago perde ${pct(curseAlone)} sem purificação e ${pct(curseCleansed)} com o padre`,
  );
  add(
    SM,
    "Maldição sem purificação mata um alvo de pano em ≤ 15 s",
    "info",
    `sozinha ela tira ${pct(curseAlone)} (D71: ${pct(B.cfg.bossMechanics.dots.arcano.pct)} da vida de referência por segundo, na MDEF, por no máximo ${B.cfg.bossMechanics.dots.arcano.maxSeconds} s): só mata somada ao dano do chefe (P71)`,
  );
  // Na build nova o dreno seca quem cura o tanque (o Arcanista devolve a própria mana, D84), e a
  // resposta é a Harmonia, a bifurcação II da Canção de Guerra: o druida de referência só chega nela
  // lá em cima, então aqui a Canção entra no rank que abre a bifurcação (D91).
  const harmonia = previewSkillV2(
    KITS_V2.druida!.skills.find((s) => s.id === "cancao-da-floresta")!,
    { rank: B.cfg.build.forkRanks[1]!, forks: ["a", "a"] },
    B,
  );
  const drained = (
    L: number,
    cls: ClassId,
    withSong: boolean,
    drain = true,
  ) => {
    const at = (c: ClassId): FighterInput => ({
      ...E.fighter(c, L, BUILD),
      potions: { hp: 0, mp: 0, stock: 0 },
    });
    const third = at(withSong ? "druida" : "guerreiro");
    if (withSong)
      third.skills = [
        harmonia,
        ...third.skills.filter((x) => x.id !== harmonia.id).slice(0, 3),
      ];
    const heroes = [at(cls), at("guerreiro"), third];
    // O chefe bate no tanque: sem golpe para curar, o curandeiro não gasta e o dreno não aparece.
    const boss = M.chefe(L, { partySize: 4, type: "masmorra" });
    const r = fight(
      heroes,
      [
        dummy({
          level: L,
          autoRaw: boss.autoRaw,
          attacksPerSecond: boss.attacksPerSecond,
          ...(drain ? { manaDrain: boss.manaDrain! } : {}),
        }),
      ],
      { maxSeconds: 100, mode: "esperado" },
    );
    return r.heroes[0]!.carry.mp / heroes[0]!.stats.mp;
  };
  // Com o equipamento do limite o padre não chega a zero em 100 s (a luta do chefe passa disso): a
  // prova cobra o que o dreno tira dele nesse tempo e onde ele o deixa.
  const free = drained(100, "padre", false, false);
  const dry = drained(100, "padre", false);
  const wet = drained(100, "padre", true);
  add(
    SM,
    "Drenar Mana (L100, sem poção): em 100 s tira mais de 40 pontos da mana do padre que cura o tanque e o deixa abaixo de 20%; com a Harmonia do druida ele fica acima de 50%",
    free - dry > 0.4 && dry < 0.2 && wet > 0.5 ? "ok" : "falha",
    `mana do padre aos 100 s: ${pct(free)} sem o dreno, ${pct(dry)} com ele e ${pct(wet)} com a Harmonia`,
  );
  add(
    SM,
    "Drenar Mana mais acima",
    "info",
    [200, 400]
      .map(
        (L) =>
          `L${L} ${pct(drained(L, "padre", false, false))} sem o dreno, ${pct(drained(L, "padre", false))} com ele, ${pct(drained(L, "padre", true))} com a Harmonia`,
      )
      .join(" · ") + " (o dreno pesa menos conforme o nível sobe; fica para a Fase 4)",
  );
  add(
    SM,
    "Drenar Mana no mago de referência",
    "info",
    [100, 200, 400]
      .map((L) => `L${L} ${pct(drained(L, "mago", false))}`)
      .join(" · ") +
      " de mana aos 100 s, sem a Harmonia (D84: o Arcanista devolve a própria mana; o dreno tira dano dele, não as magias)",
  );
  return lines;
}

// -------------------------------------------------------------- §14.7 ritmo
function paceLines(ctx: ReportContext): ReportLine[] {
  const { B, E, M } = ctx;
  const { lines, add } = collector();
  const S7 = "§14.7 Ritmo";
  const cacadas = DUNGEONS.filter((d) => d.kind === "cacada");
  const ratioAt = new Map<number, { ratio: number; seconds: number }>();
  // D40: sem descanso entre as salas o mago solo perde algumas Caçadas do próprio nível. A curva mede
  // o XP de uma Caçada vencida, então nessas faixas entra a vitória do caçador (a derrota do mago já
  // aparece na §14.4/testes).
  const magoLost: number[] = [];
  for (const d of cacadas) {
    const solo = (cls: ClassId) =>
      simulateRun(
        d,
        [E.fighter(cls, d.level, { ...BUILD, solo: true })],
        { mode: "esperado" },
        B,
        M,
      );
    let r = solo("mago");
    if (r.outcome !== "vitoria") {
      magoLost.push(d.level);
      r = solo("cacador");
    }
    const xp = runRewards(d, [d.level], r, B).heroes[0]!.xp;
    ratioAt.set(d.level, {
      ratio: xp / (B.xpToNext(d.level) / B.runsPerLevel(d.level)),
      seconds: r.seconds,
    });
  }
  const nearest = (l: number) => {
    let best = cacadas[0]!;
    for (const d of cacadas) if (d.level <= l) best = d;
    return ratioAt.get(best.level)!;
  };
  const marks = [10, 20, 40, 70, 100, 150, 200, 300, 400, 500];
  const devs = marks.map((L) => {
    let real = 0;
    let hours = 0;
    for (let l = 1; l < L; l++) {
      const x = nearest(l);
      const runs = B.runsPerLevel(l) / x.ratio;
      real += runs;
      hours += (runs * x.seconds) / 3600;
    }
    return { L, dev: real / B.runsTo(L) - 1, hours };
  });
  const off = devs.filter((x) => Math.abs(x.dev) > 0.1);
  add(
    S7,
    "corridas acumuladas a ±10% da tabela do §17 (XP real da Caçada solo)",
    off.length === 0 ? "ok" : "falha",
    devs
      .map(
        (x) => `L${x.L} ${x.dev >= 0 ? "+" : ""}${(x.dev * 100).toFixed(1)}%`,
      )
      .join(" · ") +
      (magoLost.length
        ? ` (D40: o mago perde a do ${magoLost.join(", ")}; ali conta a vitória do caçador)`
        : ""),
  );
  let job20 = 1;
  while (B.jobForLevel(job20) < 20) job20++;
  add(
    S7,
    "job 20 entre o L24 e o L28",
    job20 >= 24 && job20 <= 28 ? "ok" : "falha",
    `job 20 no L${job20}`,
  );
  add(
    S7,
    "Dojô até 10·L em 70–100% das horas de DG",
    "info",
    devs
      .map((x) => `L${x.L} ${pct(B.dojoHoursTo(10 * x.L) / x.hours)}`)
      .join(" · ") +
      " (horas de DG da Caçada solo do mago; tempo só informa, D21)",
  );
  return lines;
}

// -------------------------------------------------------------- §13 economia
function economyLines(ctx: ReportContext): ReportLine[] {
  const { B, M, masmorras } = ctx;
  const { lines, add } = collector();
  const ref: Comp = [...LIMIT_GROUP_PARTIES[0]!];
  const S13 = "§13 Economia";
  const eco = masmorras.map((d) => {
    const ps = ref.map((c) => limitFighter(c, d.level, {}, B));
    const r = simulateRun(d, ps, { mode: "esperado" }, B, M);
    const rw = runRewards(
      d,
      ref.map(() => d.level),
      r,
      B,
    );
    const price = potionPrice(d.level, B);
    let spent = 0;
    let gold = 0;
    ref.forEach((_, j) => {
      const hp = r.rooms.reduce((a, room) => a + room.heroes[j]!.hpPotions, 0);
      const mp = r.rooms.reduce((a, room) => a + room.heroes[j]!.mpPotions, 0);
      spent += hp * price.hp + mp * price.mp;
      gold += rw.heroes[j]!.gold;
    });
    return { L: d.level, share: spent / Math.max(1, gold) };
  });
  const outside = eco.filter((x) => x.share < 0.05 || x.share > 0.1);
  // D115 (08/12/2026): o preço da poção voltou ao §10 em todo tier e a meta deixou de ficar em
  // aberto (P83). Antes se aceitava qualquer gasto acima de 4,5% (D40, D41); agora, fora da faixa,
  // só o que fica perto dela. D116: com a Luz Sagrada do padre a metade do custo, as Masmorras 40 e
  // 60 entraram na faixa e o aceite desceu de 13% para 11%. Ficam de fora a 70 (10,6%: o caçador
  // bebe 31 poções de mana e o mago 14) e a 140 (4,3%, o fim da faixa 100–149: o ouro da corrida
  // cresce e a poção custa o mesmo). D143 (19/12/2026): a mana do caçador custa menos (×0,65) e a
  // conta do grupo desce de 4,7%–10,6% para 3,7%–9,1%. As Masmorras 40 e 70 entram na faixa; saem
  // dela, por baixo, oito do fim das faixas largas de preço (120, 130, 140, 160, 170, 180, 190 e
  // 230, de 3,7% a 4,9%). O aceite por baixo desceu de 4% para 3,5%.
  const near = outside.every((x) => x.share >= 0.035 && x.share <= 0.11);
  add(
    S13,
    "as poções de uma Masmorra custam 5–10% do ouro da corrida (grupo de 5 no limite, 37 Masmorras)",
    outside.length === 0 ? "ok" : near ? "aceita" : "falha",
    `${eco.length - outside.length}/${eco.length} na faixa` +
      (outside.length
        ? `; fora: ${outside.map((x) => `L${x.L} ${(x.share * 100).toFixed(1)}%`).join(", ")}${near ? " (D115, D116 e D143: perto da faixa, aceito de 3,5% a 11%)" : ""}`
        : "") +
      ` · de ${(Math.min(...eco.map((x) => x.share)) * 100).toFixed(1)}% a ${(Math.max(...eco.map((x) => x.share)) * 100).toFixed(1)}%`,
  );

  return lines;
}

/** Um pedaço do relatório que roda sozinho: não lê nada do que as outras partes calculam. */
export interface ReportPart {
  id: string;
  lines(): ReportLine[];
}

/**
 * As partes, na ordem em que o relatório as escreve. O CI roda cada uma num processo
 * (scripts/balance-gate.ts); juntas, nesta ordem, são o relatório inteiro.
 */
export function reportParts(
  opts: ReportOptions = {},
  B: Balance = gameBalance,
): ReportPart[] {
  const ctx = reportContext(B);
  const n = opts.mcRuns ?? 200;
  return [
    { id: "composicoes", lines: () => compositionLines(ctx) },
    ...monteCarloScenarios(ctx).map((s) => ({
      id: `monte-carlo:${s[0]}:${short(s[1])}`,
      lines: () => monteCarloLines(ctx, [s], n),
    })),
    { id: "mecanicas", lines: () => mechanicsLines(ctx) },
    { id: "ritmo", lines: () => paceLines(ctx) },
    { id: "economia", lines: () => economyLines(ctx) },
  ];
}

export function balanceReport(
  opts: ReportOptions = {},
  B: Balance = gameBalance,
): ReportLine[] {
  return reportParts(opts, B).flatMap((p) => p.lines());
}

/** O relatório em texto, por seção, com o resumo no fim. */
export function formatReport(lines: ReportLine[]): string {
  const mark: Record<LineStatus, string> = {
    ok: "ok    ",
    falha: "FALHA ",
    aceita: "aceita",
    info: "info  ",
  };
  const out: string[] = [];
  let section = "";
  for (const l of lines) {
    if (l.section !== section) {
      section = l.section;
      out.push("", section);
    }
    out.push(`  [${mark[l.status]}] ${l.label}: ${l.detail}`);
  }
  const count = (s: LineStatus) => lines.filter((l) => l.status === s).length;
  out.push(
    "",
    `${count("ok")} ok · ${count("falha")} falha(s) · ${count("aceita")} aceita(s) · ${count("info")} informativa(s)`,
  );
  return out.join("\n");
}

/** D71: o grupo tem um herói de dano só (os invocados do chefe tiram ele do chefe). */
function singleDps(c: readonly ClassId[]): boolean {
  return c.filter((x) => CLASSES[x].role === "dps").length === 1;
}
