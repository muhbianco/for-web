// O aperto de cada DG (D41, 25/11/2026, pedido do dono: "as dgs precisam exigir o limite de cada
// herói, equipamentos, skills e status"). Duas travas, para cada composição ficar no limite dela num
// eixo (o dono: "não estou pedindo que isso seja engessado"):
// 1. golpe: a busca binária do maior multiplicador (sobre todo monstro da DG) que cada grupo de
//    calibração no perfil do limite ainda vence no modo esperado, sem Cataclismo; vale o do grupo
//    mais frágil, menos `limit.edgeMargin`;
// 2. tempo (Masmorra e Região): com esse golpe, o tempo de cada grupo na sala do chefe; o Cataclismo
//    vem `limit.timeMargin` depois do mais lento. Na Caçada (D53) o tempo é o da classe mais lenta
//    das 7, sozinha no limite 10 níveis acima; o grupo de 2 a 5 tem o tempo dele, um por tamanho (D91).
//
// Grupos de calibração (D53, 26/11/2026):
// - Masmorra (farm): o trio tanque + cura + dano ABAIXO do limite vence a do próprio nível ~9 em 10;
// - Região (o chefe de cada 50 níveis, até o do 500): 4 heróis no limite perfeito — tanque, tanque,
//   cura, dano; tanque, cura, cura, dano; tanque, cura, dano, dano — vencem, apertado; e os seis
//   grupos de 5 no limite (D50, `LIMIT_GROUP_PARTIES`) não podem perder: são o piso dela (D91);
// - Caçada: cada classe de dano sozinha (D53: o herói 10 níveis acima, e ~50% no próprio nível) e a
//   dupla e o trio no próprio nível. D124: e o grupo de quem chega (cada herói 10 acima, com os itens
//   da Caçada de baixo, na build de caça e na de grupo) vence ~9 em 10 em cada tamanho — é o piso do
//   golpe e do Cataclismo do grupo, como o de quem chega sozinho (D95) é o do golpe solo.
//
// Rodar (no space-core), depois de mexer em fórmula, skill ou config:
//   node scripts/gen-monsters.ts && node scripts/gen-edge.ts --write
// Sem --write, só mostra os pontos. Com --fresh, calcula os monstros na hora (sem a tabela gerada).
// Com --only masmorra,regiao, só esses tipos são recalculados; os outros ficam como estão gravados
// (D47: as Caçadas 40–90 não se regeram sem rever a jornada do mago solo). Com --ids, só as DGs
// nomeadas (combina com --hunt-parties).
// D53 (26/11/2026, pedido do dono: "o jogo é difícil e precisa de grupo; farmar sozinho exige DG de
// nível mais baixo"): o golpe solo de cada Caçada (`hit`) é o menor entre (a) o maior que o herói
// sozinho no limite 10 níveis ACIMA dela vence em `winTarget` das corridas (farmar 10 abaixo é
// seguro) e (b) o que deixa o herói sozinho do próprio nível vencendo ~50% (média dos três de dano;
// o dono: "50% só para não ficar tão apertado"). A dupla e o trio (`party`) seguem no próprio nível.
// Substitui o ajuste à mão das Caçadas 51–90 da D51; a jornada solo farma 10 abaixo
// (`node scripts/balance-journey.ts solo dojo 100`).
//
// Em partes (D91: as DGs não dependem umas das outras, e regerar as 97 numa linha só leva de 15 a 30
// minutos): `--part i/n --json arquivo` calcula só as DGs de índice i (mod n) e grava o resultado num
// JSON; `--merge a.json,b.json --write` junta as partes e grava a tabela (a DG que nenhuma parte
// trouxe fica como está gravada).
import { readFileSync, writeFileSync } from "node:fs";

import { randomSource } from "../src/game/ot/balance/combat/fight.ts";
import type { ClassId } from "../src/game/ot/balance/content.ts";
import {
  type DungeonDef,
  DUNGEONS,
} from "../src/game/ot/balance/dungeons/catalog.ts";
import {
  type DungeonEdge,
  DUNGEON_EDGE,
} from "../src/game/ot/balance/dungeons/edge.generated.ts";
import { balance as B } from "../src/game/ot/balance/formulas.ts";
import { createMonsters } from "../src/game/ot/balance/monsters/generate.ts";
import { simulateRun } from "../src/game/ot/balance/run/simulate.ts";
import {
  FARM_TRIOS,
  LIMIT_GROUP_PARTIES,
  HUNT_FARM_ABOVE,
  LIMIT_HUNT_GROUPS,
  LIMIT_HUNT_SOLO,
  REGION_PARTIES,
  arrivingFighter,
  belowLimitFighter,
  limitFighter,
} from "../src/game/ot/balance/sim/calibration.ts";
import { Rng } from "../src/game/rng.ts";

const WRITE = process.argv.includes("--write");
const FRESH = process.argv.includes("--fresh");
const onlyArg = process.argv.indexOf("--only");
const ONLY =
  onlyArg >= 0 ? new Set(process.argv[onlyArg + 1]!.split(",")) : null;
/**
 * Com --hunt-parties 4,5, só o golpe desses tamanhos de grupo nas Caçadas com aperto (27/11/2026: a
 * Caçada abriu para 5); o resto de cada DG fica como está gravado (D47).
 */
const huntArg = process.argv.indexOf("--hunt-parties");
const HUNT_SIZES =
  huntArg >= 0 ? process.argv[huntArg + 1]!.split(",").map(Number) : null;
/**
 * Com --ids cacada-220,cacada-230, só essas DGs são recalculadas; as outras ficam como estão gravadas.
 * Serve para corrigir um ponto medido sem regerar o aperto inteiro (D76: o golpe do grupo de 5 de
 * quatro Caçadas, com --hunt-parties 5).
 */
const idsArg = process.argv.indexOf("--ids");
const IDS = idsArg >= 0 ? new Set(process.argv[idsArg + 1]!.split(",")) : null;
const partArg = process.argv.indexOf("--part");
const PART =
  partArg >= 0
    ? (process.argv[partArg + 1]!.split("/").map(Number) as [number, number])
    : null;
const jsonArg = process.argv.indexOf("--json");
const JSON_OUT = jsonArg >= 0 ? process.argv[jsonArg + 1]! : null;
const mergeArg = process.argv.indexOf("--merge");
const MERGE = mergeArg >= 0 ? process.argv[mergeArg + 1]!.split(",") : null;
if (PART && WRITE) throw new Error("--part não grava a tabela: use --json e depois --merge --write");
/** O que esta rodada calculou (`null`: a DG fica sem aperto, a zona de entrada). */
const computed: Record<string, DungeonEdge | null> = {};
const M = createMonsters(B, FRESH ? null : undefined);
const NO_TIMER = 1e9;

const MASMORRA_PARTIES = FARM_TRIOS as ClassId[][];
const REGIAO_PARTIES = REGION_PARTIES as ClassId[][];
/** D91: os grupos de 5 no limite que a Região não pode derrubar (o piso do golpe e do tempo dela). */
const REGIAO_FLOOR = LIMIT_GROUP_PARTIES as ClassId[][];
const HUNT_PARTIES = LIMIT_HUNT_SOLO as ClassId[][];
const HUNT_GROUPS = LIMIT_HUNT_GROUPS as Record<number, ClassId[][]>;

function limitHero(cls: ClassId, L: number, solo: boolean) {
  return limitFighter(cls, L, { solo }, B);
}
/** D53: a Masmorra é calibrada pelo herói abaixo do limite (o farm); o resto, pelo do limite. */
function heroFor(d: DungeonDef, cls: ClassId, L: number, solo: boolean) {
  return d.kind === "masmorra"
    ? belowLimitFighter(cls, L, { solo }, B)
    : limitHero(cls, L, solo);
}

/** O herói solo da Caçada que farma: este tanto acima dela (D53). */
const FARM_ABOVE = HUNT_FARM_ABOVE;
/** As sete classes: o Cataclismo da Caçada sozinho e o piso de quem chega (D95) olham todas. */
const ALL_CLASSES: ClassId[] = [
  "guerreiro",
  "paladino",
  "padre",
  "druida",
  "mago",
  "cacador",
  "assassino",
];

/**
 * D95: a corrida de quem acaba de chegar à Caçada (o herói 10 acima, com os itens da Caçada de baixo
 * e a build de caça), no modo esperado e nas `mcRuns` com rolagem. É o piso do golpe e do Cataclismo.
 */
function arrivingRun(d: DungeonDef, cls: ClassId, edge: DungeonEdge) {
  DUNGEON_EDGE[d.id] = edge;
  return simulateRun(
    d,
    [arrivingFighter(cls, d.level, B)],
    { mode: "esperado" },
    B,
    M,
  );
}
function arrivingWins(d: DungeonDef, cls: ClassId, edge: DungeonEdge): boolean {
  if (arrivingRun(d, cls, edge).outcome !== "vitoria") return false;
  const party = [arrivingFighter(cls, d.level, B)];
  const maxLosses = Math.floor(
    B.cfg.limit.mcRuns * (1 - (B.cfg.limit.winTarget + B.cfg.limit.mcSafety)) +
      1e-9,
  );
  let losses = 0;
  for (let i = 0; i < B.cfg.limit.mcRuns; i++) {
    const random = randomSource(new Rng(17 + 7919 * i + 31 * d.level));
    if (
      simulateRun(d, party, { mode: "aleatorio", random }, B, M).outcome !==
        "vitoria" &&
      ++losses > maxLosses
    )
      return false;
  }
  return true;
}
/** A vitória do herói solo do próprio nível que o golpe busca (D53). */
const SOLO_OWN_WIN = 0.5;

function runWith(
  d: DungeonDef,
  comp: ClassId[],
  edge: DungeonEdge,
  level = d.level,
) {
  DUNGEON_EDGE[d.id] = edge;
  const party = comp.map((c) => heroFor(d, c, level, comp.length === 1));
  return simulateRun(d, party, { mode: "esperado" }, B, M);
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const { mcRuns, mcSafety } = B.cfg.limit;
const winTarget = B.cfg.limit.winTarget + mcSafety;
/** Fração de vitórias em `mcRuns` corridas no modo aleatório (sementes fixas por DG). */
function winRate(
  d: DungeonDef,
  comp: ClassId[],
  edge: DungeonEdge,
  level = d.level,
): number {
  DUNGEON_EDGE[d.id] = edge;
  const party = comp.map((c) => heroFor(d, c, level, comp.length === 1));
  let w = 0;
  for (let i = 0; i < mcRuns; i++) {
    const random = randomSource(new Rng(17 + 7919 * i + 31 * d.level));
    if (
      simulateRun(d, party, { mode: "aleatorio", random }, B, M).outcome ===
      "vitoria"
    )
      w++;
  }
  return w / mcRuns;
}

/**
 * "Vence `winTarget` das corridas" sem rodar as `mcRuns` inteiras quando já não dá: para na derrota
 * que tira a meta do alcance. A resposta é a mesma de `winRate(...) >= winTarget`.
 */
function winsEnough(
  d: DungeonDef,
  comp: ClassId[],
  edge: DungeonEdge,
  level = d.level,
): boolean {
  DUNGEON_EDGE[d.id] = edge;
  const party = comp.map((c) => heroFor(d, c, level, comp.length === 1));
  const maxLosses = Math.floor(mcRuns * (1 - winTarget) + 1e-9);
  let losses = 0;
  for (let i = 0; i < mcRuns; i++) {
    const random = randomSource(new Rng(17 + 7919 * i + 31 * d.level));
    if (
      simulateRun(d, party, { mode: "aleatorio", random }, B, M).outcome !==
        "vitoria" &&
      ++losses > maxLosses
    )
      return false;
  }
  return true;
}

/**
 * D124: o grupo de quem chega à Caçada — cada herói 10 níveis acima dela, com os itens da Caçada de
 * baixo (o herói da D95), todos na build de caça ou todos na de grupo. Juntar-se não pode deixar a
 * Caçada mais difícil: quem a vence sozinho tem de vencê-la junto. É o piso do golpe e do Cataclismo
 * de cada tamanho de grupo; medindo só o grupo no limite (D53, D91), o de quem chega vencia de 28 a 74
 * em 100 na Caçada que o jogo recomenda a ele (build de grupo, sete dos oito grupos de calibração), e
 * a dupla com tanque perdia todas nas 440 e 490.
 */
const ARRIVING_BUILDS = ["solo", "grupo"] as const;
const arrivingCache = new Map<string, ReturnType<typeof arrivingFighter>[]>();
function arrivingParty(
  d: DungeonDef,
  comp: ClassId[],
  build: (typeof ARRIVING_BUILDS)[number],
) {
  const key = `${d.id}:${build}:${comp.join("+")}`;
  let party = arrivingCache.get(key);
  if (!party) {
    party = comp.map((c) => arrivingFighter(c, d.level, B, build));
    arrivingCache.set(key, party);
  }
  return party;
}
/** As corridas no modo esperado dos grupos de quem chega (as duas builds de cada composição). */
function arrivingGroupRuns(
  d: DungeonDef,
  group: ClassId[][],
  edge: DungeonEdge,
) {
  DUNGEON_EDGE[d.id] = edge;
  return ARRIVING_BUILDS.flatMap((b) =>
    group.map((p) =>
      simulateRun(d, arrivingParty(d, p, b), { mode: "esperado" }, B, M),
    ),
  );
}
/** Cada grupo de quem chega vence no modo esperado e `winTarget` das corridas com rolagem. */
function arrivingGroupsWin(
  d: DungeonDef,
  group: ClassId[][],
  edge: DungeonEdge,
): boolean {
  if (arrivingGroupRuns(d, group, edge).some((r) => r.outcome !== "vitoria"))
    return false;
  const maxLosses = Math.floor(mcRuns * (1 - winTarget) + 1e-9);
  for (const b of ARRIVING_BUILDS)
    for (const p of group) {
      const party = arrivingParty(d, p, b);
      let losses = 0;
      for (let i = 0; i < mcRuns; i++) {
        const random = randomSource(new Rng(17 + 7919 * i + 31 * d.level));
        if (
          simulateRun(d, party, { mode: "aleatorio", random }, B, M).outcome !==
            "vitoria" &&
          ++losses > maxLosses
        )
          return false;
      }
    }
  return true;
}

/**
 * O golpe em que o grupo deixa de vencer, subindo em passos de `STEP` (modo esperado, sem Cataclismo).
 * Varredura e não busca binária: perto do limite a vitória vai e volta (a IA de cura e de poção muda
 * de decisão), e a busca binária caía numa ilha de vitória acima de uma derrota (medido em 25/11/2026).
 *
 * D91 (03/12/2026): a varredura não para mais na primeira derrota. Com as builds novas (recurso de
 * classe, limiares, ganchos) a vitória vai e volta numa faixa larga: o trio do farm da Masmorra 260
 * perdia em 0,60, vencia de 0,625 a 0,675 e seguia vencendo e perdendo até 1,20, enquanto o kit antigo
 * tinha um corte só. Parando na primeira derrota, a DG saía com 0,552 e a vizinha (270) com 0,933. O
 * ponto agora é a última vitória antes de uma sequência de derrotas (8 passos, ou 15% do golpe); quem
 * decide o golpe gravado segue sendo o `settle`, que desce até todos vencerem no esperado e
 * `winTarget` das corridas com rolagem.
 */
const STEP = 0.025;
/** O teto da varredura: o grupo de 5 da Caçada passa de ×6 (27/11/2026; com 6, o golpe dele parava no teto). */
const MAX_HIT = 12;
/** Derrotas seguidas que fecham a varredura: este tanto de passos, ou esta fração do último golpe vencido. */
const STREAK_STEPS = 8;
const STREAK_PCT = 0.15;
function hitEdge(d: DungeonDef, comp: ClassId[], level = d.level): number {
  const timer = d.kind === "cacada" ? {} : { cataclysmAt: NO_TIMER };
  const wins = (k: number) =>
    runWith(d, comp, { hit: k, ...timer }, level).outcome === "vitoria";
  let k = 0.3;
  if (!wins(k)) return k;
  let last = k;
  while (k < MAX_HIT) {
    k = r3(k + STEP);
    if (wins(k)) last = k;
    else if (k - last >= Math.max(STREAK_STEPS * STEP, STREAK_PCT * last) - 1e-9)
      break;
  }
  return last + STEP;
}

const { edgeMargin, timeMargin } = B.cfg.limit;

/**
 * D91: o Cataclismo da Caçada em grupo, um por tamanho. O `cataclysmAt` da Caçada é o do herói sozinho
 * (D53: o da classe mais lenta, sozinha, 10 níveis acima). Com as builds de quem caça sozinho ele vem
 * bem mais cedo, e o grupo, que leva a build de grupo contra um chefe com a vida do tamanho dele, não
 * chegava: 76 dos 368 grupos de calibração perdiam para ele com o golpe já calibrado. O do grupo vem
 * `timeMargin` depois do grupo de calibração mais lento daquele tamanho e é empurrado até todos
 * vencerem `winTarget` das corridas, como o da Masmorra.
 */
function huntPartyTimer(
  d: DungeonDef,
  n: number,
  group: ClassId[][],
  edge: DungeonEdge,
): number | undefined {
  const sized = (at: number): DungeonEdge => ({
    ...edge,
    partyCataclysmAt: { ...edge.partyCataclysmAt, [n]: at },
  });
  // D124: o tempo espera também o grupo de quem chega, que mata mais devagar que o do limite.
  const times = [
    ...group.map((p) => runWith(d, p, sized(NO_TIMER))),
    ...arrivingGroupRuns(d, group, sized(NO_TIMER)),
  ]
    .map((r) =>
      r.outcome === "vitoria" ? (r.rooms.at(-1)?.seconds ?? 0) : NaN,
    )
    .filter(Number.isFinite);
  if (times.length === 0) return undefined;
  // O golpe do grupo foi achado com o Cataclismo do config (o `settle` da Caçada e, desde a D124, o
  // piso de quem chega): se nem empurrando o tempo o grupo fecha as corridas, fica o do config, que é
  // onde o golpe foi conferido. D124: e o tempo não passa dele (o grupo de quem chega mata mais
  // devagar que o do limite, e com a margem e os empurrões o Cataclismo passava do número do spec).
  const fallback = B.cfg.monsters.menorCataclysmAtSeconds;
  let at = Math.min(fallback, Math.ceil(Math.max(...times) * (1 + timeMargin)));
  const ok = (t: number) => {
    const e = sized(t);
    return (
      group.every((p) => runWith(d, p, e).outcome === "vitoria") &&
      group.every((p) => winsEnough(d, p, e)) &&
      arrivingGroupsWin(d, group, e)
    );
  };
  for (let i = 0; i < 12 && at < fallback && !ok(at); i++)
    at = Math.min(fallback, Math.ceil(at * 1.05));
  return at < fallback && !ok(at) ? fallback : at;
}

/**
 * D124: o piso do golpe do grupo de tamanho `n`. Parte do golpe do grupo no limite (`from`) e desce
 * até os grupos de quem chega vencerem com o Cataclismo do config, que é onde o golpe do grupo no
 * limite também é conferido (o `settle` da Caçada); o `huntPartyTimer` acerta o tempo depois. Sem
 * tempo nenhum o piso saía alto demais: na Caçada 490 o grupo de 5 com duas curas "vencia" em quase
 * cinco minutos, com os três de dano mortos, e o Cataclismo dele ia de 67 s a 292 s.
 */
function arrivingGroupFloor(
  d: DungeonDef,
  n: number,
  group: ClassId[][],
  edge: DungeonEdge,
  from: number,
): number {
  const sized = (h: number): DungeonEdge => ({
    ...edge,
    party: { ...edge.party, [n]: h },
    partyCataclysmAt: {
      ...edge.partyCataclysmAt,
      [n]: B.cfg.monsters.menorCataclysmAtSeconds,
    },
  });
  // O grupo no limite tem de seguir vencendo no golpe do piso: a vitória dele vai e volta com o golpe
  // (na Caçada 370 o trio com o padre vence em 3,966, perde em 3,916 e 3,866 e volta a vencer em
  // 3,816), e descendo só pelo grupo de quem chega o piso parava numa dessas ilhas de derrota.
  const ok = (e: DungeonEdge) =>
    arrivingGroupsWin(d, group, e) &&
    group.every((p) => runWith(d, p, e).outcome === "vitoria") &&
    group.every((p) => winsEnough(d, p, e));
  let h = from;
  while (h > STEP && !ok(sized(h))) h = r3(h - STEP);
  return h;
}

const out: Record<string, DungeonEdge> = {};
const short = (c: ClassId[]) => c.map((x) => x.slice(0, 3)).join("+");
if (MERGE) {
  const merged: Record<string, DungeonEdge | null> = Object.assign(
    {},
    ...MERGE.map((file) => JSON.parse(readFileSync(file, "utf8"))),
  );
  for (const d of DUNGEONS) {
    if (d.id in merged) {
      if (merged[d.id]) out[d.id] = merged[d.id]!;
    } else if (DUNGEON_EDGE[d.id]) out[d.id] = DUNGEON_EDGE[d.id]!;
  }
  console.log(`juntado: ${Object.keys(merged).length} DGs de ${MERGE.length} partes`);
}
for (const [index, d] of DUNGEONS.entries()) {
  if (MERGE) break;
  if (PART && index % PART[1] !== PART[0]) continue;
  if (
    (ONLY && !ONLY.has(d.kind)) ||
    (HUNT_SIZES && d.kind !== "cacada") ||
    (IDS && !IDS.has(d.id))
  ) {
    if (DUNGEON_EDGE[d.id]) out[d.id] = DUNGEON_EDGE[d.id]!;
    continue;
  }
  if (d.kind === "cacada" && d.level <= B.cfg.limit.entryHuntsUpTo) {
    delete DUNGEON_EDGE[d.id];
    computed[d.id] = null;
    console.log(`${d.id.padEnd(14)} zona de entrada, fora do aperto`);
    continue;
  }
  const parties =
    d.kind === "cacada"
      ? HUNT_PARTIES
      : d.kind === "masmorra"
        ? MASMORRA_PARTIES
        : REGIAO_PARTIES;
  // Na Caçada o solo é medido no herói que farma (10 acima; D53); o grupo no próprio nível.
  const soloLevel = d.kind === "cacada" ? d.level + FARM_ABOVE : d.level;
  const timerOff = d.kind === "cacada" ? {} : { cataclysmAt: NO_TIMER };
  /**
   * O golpe gravado: o ponto do mais frágil menos a margem, descendo até todos vencerem nele no modo
   * esperado e `winTarget` das corridas no aleatório ("vence 9 em 10", decisão do dono).
   */
  const settle = (
    group: ClassId[][],
    k: number,
    extra: Partial<DungeonEdge> = {},
    level = d.level,
  ) => {
    const margin = d.kind === "regional" ? B.cfg.limit.regionEdgeMargin : edgeMargin;
    let h = r3(k * (1 - margin));
    // D91: na Região, os grupos de 5 no limite (D50: com o paladino de tanque único, com o druida de
    // cura única) também têm de vencer. Com o kit antigo eles passavam com folga no golpe dos três
    // grupos de 4; com as builds novas o golpe dos três subiu e o paladino de tanque único caía.
    const all = d.kind === "regional" ? [...group, ...REGIAO_FLOOR] : group;
    const ok = (e: DungeonEdge) =>
      all.every((p) => runWith(d, p, e, level).outcome === "vitoria") &&
      all.every((p) => winsEnough(d, p, e, level));
    // Desce até valer, sem teto de passos. Com 40 passos de teto (como era), a varredura que não para
    // na primeira derrota (D91) deixava passar um golpe em que o grupo perde: no grupo de 5 da
    // Caçada 160 a última vitória da varredura era em ×7,57, a descida parava 1,0 abaixo, em ×5,969,
    // e ali o grupo sem tanque perdia no modo esperado e vencia 21 de 40 com rolagem.
    while (h > STEP && !ok({ hit: h, ...timerOff, ...extra })) h = r3(h - STEP);
    return h;
  };
  if (HUNT_SIZES && d.kind === "cacada") {
    // Só os tamanhos pedidos: o golpe e o Cataclismo deles (D91); o golpe solo, o tempo do herói
    // sozinho e os outros tamanhos ficam como estão gravados.
    const stored = DUNGEON_EDGE[d.id]!;
    const party: Record<number, number> = { ...stored.party };
    const partyCataclysmAt: Record<number, number> = { ...stored.partyCataclysmAt };
    const notes: string[] = [];
    for (const n of HUNT_SIZES) {
      const group = HUNT_GROUPS[n]!;
      const each = group.map((p) => hitEdge(d, p));
      const limit = settle(group, Math.min(...each), {});
      // D124: o piso do grupo de quem chega (o golpe desce onde preciso; o tempo espera por ele).
      party[n] = arrivingGroupFloor(d, n, group, { ...stored, party }, limit);
      const at = huntPartyTimer(d, n, group, { ...stored, party });
      if (at !== undefined) partyCataclysmAt[n] = at;
      notes.push(`${n}: ${group.map((p, i) => `${short(p)} ${each[i]!.toFixed(2)}`).join("  ")} → ${limit}${party[n] < limit ? ` (piso de quem chega: ${party[n]})` : ""}, Cataclismo ${partyCataclysmAt[n]}s`);
    }
    out[d.id] = { ...stored, party, partyCataclysmAt };
    computed[d.id] = out[d.id]!;
    DUNGEON_EDGE[d.id] = out[d.id]!;
    const fail = [
      ...Object.values(HUNT_GROUPS)
        .flat()
        .filter((p) => runWith(d, p, out[d.id]!).outcome !== "vitoria")
        .map(short),
      ...HUNT_SIZES.filter(
        (n) => !arrivingGroupsWin(d, HUNT_GROUPS[n]!, out[d.id]!),
      ).map((n) => `chega(${n})`),
    ];
    console.log(
      `${d.id.padEnd(14)} ${notes.join("  |  ")}  (2 ${party[2]}, 3 ${party[3]})${fail.length ? `  ✗ ${fail.join(" ")}` : ""}`,
    );
    continue;
  }
  const ks = parties.map((p) => hitEdge(d, p, soloLevel));
  let hit = settle(parties, Math.min(...ks), {}, soloLevel);
  let ownWin = NaN;
  let floorNote = "";
  if (d.kind === "cacada") {
    // (b) O golpe em que o herói solo do próprio nível vence ~50% (média dos três de dano), por busca
    // binária entre um golpe fácil e um impossível; vale o menor dos dois (o mais fácil).
    const own = (h: number) =>
      parties.reduce((a, p) => a + winRate(d, p, { hit: h }), 0) /
      parties.length;
    let lo = 0.3;
    let hi = Math.max(...ks) * 1.5;
    for (let i = 0; i < 9; i++) {
      const mid = (lo + hi) / 2;
      if (own(mid) > SOLO_OWN_WIN) lo = mid;
      else hi = mid;
    }
    hit = Math.min(hit, r3(lo));
    // (c) D95: o piso de quem chega. Desce até as sete classes vencerem com os itens da Caçada de
    // baixo (o Cataclismo fica para depois: ele é empurrado até elas chegarem).
    const before = hit;
    while (
      hit > STEP &&
      !ALL_CLASSES.every((c) =>
        arrivingWins(d, c, { hit, cataclysmAt: NO_TIMER }),
      )
    )
      hit = r3(hit - STEP);
    if (hit < before) floorNote = ` (piso de quem chega: ${before} → ${hit})`;
    ownWin = own(hit);
  }
  const edge: DungeonEdge = { hit };
  if (d.kind === "cacada") {
    const party: Record<number, number> = {};
    for (const [n, group] of Object.entries(HUNT_GROUPS)) {
      // O golpe do solo fica no hit; o do grupo sobe sozinho (party[n]) até o mais frágil dele cair.
      const kn = Math.min(...group.map((p) => hitEdge(d, p)));
      // D124: e desce até o grupo de quem chega (10 acima, com os itens da Caçada de baixo) vencer.
      party[Number(n)] = arrivingGroupFloor(
        d,
        Number(n),
        group,
        { hit, party },
        settle(group, kn, {}),
      );
    }
    edge.party = party;
    // D53: o tempo do chefe da Caçada sozinho — o da classe mais lenta das 7, sozinha no limite 10
    // acima, mais a margem; quem mata devagar abaixo do limite (tanque e suporte) esbarra nele.
    // D95: e o de quem chega com os itens da Caçada de baixo, que mata mais devagar que o do limite.
    const ALL = ALL_CLASSES;
    const soloTimes = [
      ...ALL.map((c) =>
        runWith(d, [c], { ...edge, cataclysmAt: NO_TIMER }, soloLevel),
      ),
      ...ALL.map((c) => arrivingRun(d, c, { ...edge, cataclysmAt: NO_TIMER })),
    ]
      .map((r) =>
        r.outcome === "vitoria" ? (r.rooms.at(-1)?.seconds ?? 0) : NaN,
      )
      .filter(Number.isFinite);
    if (soloTimes.length > 0) {
      edge.cataclysmAt = Math.ceil(Math.max(...soloTimes) * (1 + timeMargin));
      for (let i = 0; i < 12; i++) {
        if (
          ALL.every((c) => winsEnough(d, [c], edge, soloLevel)) &&
          ALL.every((c) => arrivingWins(d, c, edge))
        )
          break;
        edge.cataclysmAt = Math.ceil(edge.cataclysmAt * 1.05);
      }
    }
    // D91: o tempo do grupo, um por tamanho (o do herói sozinho não serve para ele).
    const partyCataclysmAt: Record<number, number> = {};
    for (const [n, group] of Object.entries(HUNT_GROUPS)) {
      const at = huntPartyTimer(d, Number(n), group, edge);
      if (at !== undefined) partyCataclysmAt[Number(n)] = at;
    }
    edge.partyCataclysmAt = partyCataclysmAt;
  }
  let times: number[] = [];
  if (d.kind !== "cacada") {
    times = parties.map((p) => {
      const r = runWith(d, p, { hit, cataclysmAt: NO_TIMER });
      return r.outcome === "vitoria" ? (r.rooms[3]?.seconds ?? 0) : NaN;
    });
    const tm =
      d.kind === "regional"
        ? B.cfg.limit.regionTimeMargin
        : d.kind === "masmorra"
          ? B.cfg.limit.farmTimeMargin
          : timeMargin;
    edge.cataclysmAt = Math.ceil(
      Math.max(...times.filter(Number.isFinite)) * (1 + tm),
    );
    // No aleatório o grupo lento às vezes chega no Cataclismo: empurra até todos vencerem `winTarget`
    // (na Região, os grupos de 5 do piso também).
    const timed = d.kind === "regional" ? [...parties, ...REGIAO_FLOOR] : parties;
    for (let i = 0; i < 12; i++) {
      if (timed.every((p) => winsEnough(d, p, edge))) break;
      edge.cataclysmAt = Math.ceil(edge.cataclysmAt * 1.05);
    }
  }
  out[d.id] = edge;
  computed[d.id] = edge;
  // Conferência: cada grupo no limite vence com as duas travas.
  const check = parties.map((p) =>
    runWith(d, p, edge, soloLevel).outcome === "vitoria" ? "" : "✗",
  );
  console.log(
    `${d.id.padEnd(14)} golpe ${ks.map((x, i) => `${short(parties[i]!)} ${x.toFixed(2)}${check[i]}`).join("  ")}  → ${hit}` +
      floorNote +
      (Number.isFinite(ownWin) ? `  solo no nível ${Math.round(ownWin * 100)}%` : "") +
      (d.kind === "cacada"
        ? `  Cataclismo ${edge.cataclysmAt}s sozinho, grupo ${Object.entries(edge.partyCataclysmAt ?? {}).map(([n, t]) => `${n}: ${t}s`).join(" ")}`
        : "") +
      (times.length
        ? `  chefe ${times.map((t) => `${Math.round(t)}s`).join(" ")} → Cataclismo ${edge.cataclysmAt}s`
        : ""),
  );
}

if (JSON_OUT) {
  writeFileSync(JSON_OUT, JSON.stringify(computed, null, 1));
  console.log(`parte gravada: ${Object.keys(computed).length} DGs em ${JSON_OUT}`);
}

if (WRITE) {
  const body = Object.entries(out)
    .map(
      ([id, v]) =>
        `  ${JSON.stringify(id)}: ${JSON.stringify(v)
          .replace(/"(\w+)":/g, "$1: ")
          .replace(/,/g, ", ")},`,
    )
    .join("\n");
  writeFileSync(
    new URL(
      "../src/game/ot/balance/dungeons/edge.generated.ts",
      import.meta.url,
    ),
    `// GERADO por scripts/gen-edge.ts — não editar à mão.

/** D41: o aperto de uma DG. */
export interface DungeonEdge {
  /** Multiplicador do golpe de todo monstro dela (lacaio, elite, chefe, pulso e invocados). */
  hit: number;
  /** Segundo do Cataclismo do chefe (Masmorra, Região e, desde a D53, Caçada); sem ele, o do config. */
  cataclysmAt?: number;
  /** Caçada em grupo (2 a 5): o golpe de cada tamanho (sem a entrada, vale o \`hit\`). */
  party?: Record<number, number>;
  /** Caçada em grupo (2 a 5): o segundo do Cataclismo de cada tamanho (sem a entrada, o \`cataclysmAt\`). */
  partyCataclysmAt?: Record<number, number>;
}

/**
 * O golpe é o maior que o grupo de calibração mais frágil no perfil do limite ainda vence no modo
 * esperado, menos \`limit.edgeMargin\`; o Cataclismo vem \`limit.timeMargin\` depois do grupo mais
 * lento na sala do chefe. DG sem entrada fica com os números do config. Na Caçada, o golpe e o
 * Cataclismo têm ainda o piso de quem chega: sozinho (D95) e em grupo, por tamanho (D124).
 */
export const DUNGEON_EDGE: Record<string, DungeonEdge> = {
${body}
};
`,
  );
  console.log(
    `gravado: ${Object.keys(out).length} DGs (margem de golpe ${edgeMargin}, de tempo ${timeMargin})`,
  );
}
