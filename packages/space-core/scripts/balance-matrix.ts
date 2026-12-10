// A matriz de balanceamento (Fase 1 do rework): toda classe sozinha e os grupos de 2 a 5, em vários
// níveis e três perfis de equipamento, no modo aleatório. É a linha de base que cada fase do rework
// tem de comparar antes de fechar: quem vence, em quanto tempo, quem morre, e de onde vem o dano, a
// cura e o que o grupo aguenta. Só leitura: nada é gravado no jogo.
//
//   node scripts/balance-matrix.ts [--sementes 40] [--niveis 40,110,290,490] [--so solo|grupo|trilhas]
//                                  [--classe padre,druida] [--json caminho.json] [--md caminho.md]
//
// `--classe` vale no eixo das trilhas: só as builds dessas classes (as outras entram como parceiras).
//
// O eixo das trilhas (Fase 3, D93): cada build recomendada de cada classe, sozinha nas duas Caçadas,
// no lugar do herói da classe no trio e no grupo de 5, e no grupo de 4 da Região com o papel dela
// dobrado, com o resumo que o GDD pede (seção 13): em quantos cenários cada build é a melhor da classe
// e quanto ela fica atrás, no geral e em cada metade (sozinho e em grupo).
//
// Custa CPU: rode com prioridade baixa (nice -n 10) e uma rodada por vez.
import { writeFileSync } from "node:fs";

import { randomSource } from "../src/game/ot/balance/combat/fight.ts";
import type { FighterInput } from "../src/game/ot/balance/combat/types.ts";
import {
  type ClassId,
  CLASS_IDS,
  CLASSES,
} from "../src/game/ot/balance/content.ts";
import {
  type DungeonDef,
  DUNGEONS,
} from "../src/game/ot/balance/dungeons/catalog.ts";
import { balance as B } from "../src/game/ot/balance/formulas.ts";
import { createMonsters } from "../src/game/ot/balance/monsters/generate.ts";
import {
  ENGINE_VERSION,
  simulateRun,
} from "../src/game/ot/balance/run/simulate.ts";
import {
  belowLimitFighter,
  limitFighter,
} from "../src/game/ot/balance/sim/calibration.ts";
import { encounters } from "../src/game/ot/balance/sim/encounters.ts";
import { KITS_V2 } from "../src/game/ot/balance/skills/v2/index.ts";
import { Rng } from "../src/game/rng.ts";

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const SEEDS = Number(arg("sementes") ?? 40);
const LEVELS = (arg("niveis") ?? "40,110,290,490").split(",").map(Number);
const ONLY = arg("so");
const TRAIL_CLASSES = CLASS_IDS.filter(
  (c) => !arg("classe") || arg("classe")!.split(",").includes(c),
);
const M = createMonsters(B);

/** Os três equipamentos: o Raro +4 do spec, o do farm (abaixo do limite) e o do limite. */
const PROFILES = ["referencia", "farm", "limite"] as const;
type Profile = (typeof PROFILES)[number];

function fighter(
  profile: Profile,
  cls: ClassId,
  level: number,
  solo: boolean,
): FighterInput {
  if (profile === "limite") return limitFighter(cls, level, { solo });
  if (profile === "farm") return belowLimitFighter(cls, level, { solo });
  // D91: o Raro +4 do spec com a build recomendada da classe (a de grupo, ou a solo).
  return encounters.fighter(cls, level, { source: "build", solo });
}

const dungeonAt = (kind: DungeonDef["kind"], level: number): DungeonDef =>
  DUNGEONS.filter((d) => d.kind === kind).reduce((a, b) =>
    Math.abs(b.level - level) < Math.abs(a.level - level) ? b : a,
  );

interface HeroCell {
  cls: ClassId;
  /** Por corrida, em média. */
  damage: number;
  autoShare: number;
  healed: number;
  taken: number;
  absorbed: number;
  hpPotions: number;
  mpPotions: number;
  deaths: number;
}

interface Cell {
  dungeon: string;
  level: number;
  party: ClassId[];
  profile: Profile;
  runs: number;
  /** Fração de vitórias e o tempo médio das vitórias (s). */
  win: number;
  seconds: number;
  /** Vitórias por hora: 3600 / tempo × taxa de vitória (0 sem vitória). */
  perHour: number;
  /** Heróis caídos por corrida. */
  deaths: number;
  heroes: HeroCell[];
}

function measure(
  d: DungeonDef,
  classes: readonly ClassId[],
  profile: Profile,
  /** O nível dos heróis (sem ele, o da DG). */
  heroLevel: number = d.level,
  /** A build recomendada de cada herói, pelo id (sem ela, a de referência); só no perfil do limite. */
  plans: readonly (string | undefined)[] = [],
): Cell {
  const solo = classes.length === 1;
  const party = classes.map((c, j) =>
    plans[j]
      ? limitFighter(c, heroLevel, { plan: plans[j]! })
      : fighter(profile, c, heroLevel, solo),
  );
  let wins = 0;
  let secs = 0;
  let deaths = 0;
  const acc = classes.map(() => ({
    damage: 0,
    auto: 0,
    healed: 0,
    taken: 0,
    absorbed: 0,
    hp: 0,
    mp: 0,
    deaths: 0,
  }));
  for (let i = 0; i < SEEDS; i++) {
    const random = randomSource(new Rng(1009 + 7919 * i + 31 * d.level));
    const r = simulateRun(d, party, { mode: "aleatorio", random }, B, M);
    if (r.outcome === "vitoria") {
      wins++;
      secs += r.seconds;
    }
    for (const room of r.rooms) {
      deaths += room.deaths;
      room.heroes.forEach((h, j) => {
        const a = acc[j]!;
        a.damage += h.damage;
        a.auto += h.autoDamage;
        a.healed += h.healed;
        a.taken += h.taken;
        a.absorbed += h.absorbed;
        a.hp += h.hpPotions;
        a.mp += h.mpPotions;
      });
    }
    r.heroes.forEach((h, j) => {
      if (!h.alive) acc[j]!.deaths++;
    });
  }
  const seconds = wins ? secs / wins : 0;
  return {
    dungeon: d.id,
    level: heroLevel,
    party: [...classes],
    profile,
    runs: SEEDS,
    win: wins / SEEDS,
    seconds,
    perHour: seconds ? (3600 / seconds) * (wins / SEEDS) : 0,
    deaths: deaths / SEEDS,
    heroes: classes.map((cls, j) => {
      const a = acc[j]!;
      return {
        cls,
        damage: a.damage / SEEDS,
        autoShare: a.damage > 0 ? a.auto / a.damage : 0,
        healed: a.healed / SEEDS,
        taken: a.taken / SEEDS,
        absorbed: a.absorbed / SEEDS,
        hpPotions: a.hp / SEEDS,
        mpPotions: a.mp / SEEDS,
        deaths: a.deaths / SEEDS,
      };
    }),
  };
}

// ------------------------------------------------------------------------------------ grupos

const tanks = CLASS_IDS.filter((c) => CLASSES[c].role === "tanque");
const supports = CLASS_IDS.filter((c) => CLASSES[c].role === "suporte");
const dps = CLASS_IDS.filter((c) => CLASSES[c].role === "dps");
const T = tanks[0]!;
const S = supports[0]!;
const [D1, D2, D3] = [dps[0]!, dps[1]!, dps[2]!];

/**
 * As composições: as equilibradas (cada tanque com cada suporte), as com um papel dobrado, as sem um
 * papel, as de um papel só e os grupos menores. Saem das classes do conteúdo: classe nova entra sozinha.
 */
const COMPS: [string, ClassId[]][] = [
  ...tanks.flatMap((t) =>
    supports.map(
      (s) =>
        [`equilibrado (${t} + ${s})`, [t, s, D1, D2, D3]] as [
          string,
          ClassId[],
        ],
    ),
  ),
  ["2 tanques + suporte + 2 dano", [...tanks.slice(0, 2), S, D1, D2]],
  ["tanque + 2 suportes + 2 dano", [T, ...supports.slice(0, 2), D1, D2]],
  ["sem tanque (suporte + 4 dano)", [S, D1, D2, D3, D1]],
  ["sem suporte (tanque + 4 dano)", [T, D1, D2, D3, D1]],
  [
    "sem dano (2 tanques + 2 suportes)",
    [...tanks.slice(0, 2), ...supports.slice(0, 2)],
  ],
  ["só dano (5)", [D1, D2, D3, D1, D2]],
  ...dps.map((d) => [`5 × ${d}`, [d, d, d, d, d]] as [string, ClassId[]]),
  ["4: tanque + suporte + 2 dano", [T, S, D1, D2]],
  ["3: tanque + suporte + dano", [T, S, D1]],
  ...dps.map((d) => [`2: ${T} + ${d}`, [T, d]] as [string, ClassId[]]),
  ...dps.map((d) => [`2: ${S} + ${d}`, [S, d]] as [string, ClassId[]]),
];

// ------------------------------------------------------------------------------------ rodada

const pct = (v: number): string => `${Math.round(100 * v)}%`.padStart(4);
const sec = (c: Cell): string =>
  c.win > 0 ? `${Math.round(c.seconds)} s`.padStart(5) : "    —";
const short = (v: number): string =>
  v >= 1e6
    ? `${(v / 1e6).toFixed(1)}M`
    : v >= 1e3
      ? `${(v / 1e3).toFixed(0)}k`
      : `${Math.round(v)}`;
const out: string[] = [];
const say = (s = ""): void => {
  out.push(s);
  console.log(s);
};
const table = (head: string[], rows: string[][]): void => {
  say(`| ${head.join(" | ")} |`);
  say(`|${head.map(() => "---").join("|")}|`);
  for (const r of rows) say(`| ${r.join(" | ")} |`);
  say();
};

const cells: (Cell & {
  axis: "solo" | "grupo" | "trilha";
  label: string;
})[] = [];
const started = Date.now();
say(`# Matriz de balanceamento — motor ${ENGINE_VERSION}`);
say();
say(
  `${SEEDS} corridas por célula, modo aleatório. Níveis: ${LEVELS.join(", ")}. Cada célula: vitórias · tempo médio das vitórias.`,
);
say();

if (!ONLY || ONLY === "solo") {
  // Sozinho joga-se a Caçada de entrada (10 níveis abaixo: é a que o aperto garante, D41) e tenta-se
  // a do próprio nível.
  const HUNTS = [
    ["entrada", "a Caçada 10 níveis abaixo (a de entrada)", 10],
    ["nivel", "a Caçada do próprio nível", 0],
  ] as const;
  say("## Sozinho");
  say();
  for (const [key, title, below] of HUNTS)
    for (const profile of PROFILES) {
      say(`### ${title}, equipamento: ${profile}`);
      say();
      const rows: string[][] = [];
      for (const cls of CLASS_IDS) {
        const row = [`${cls} (${CLASSES[cls].role})`];
        for (const L of LEVELS) {
          const d = dungeonAt("cacada", L - below);
          const c = measure(d, [cls], profile, below ? L : d.level);
          cells.push({ ...c, axis: "solo", label: `${cls}|${key}` });
          row.push(`${pct(c.win)} · ${sec(c)}`);
        }
        rows.push(row);
      }
      table(["classe", ...LEVELS.map((L) => `nível ${L}`)], rows);
    }
  say("### De onde vem: Caçada de entrada, equipamento do limite, por corrida");
  say();
  const rows: string[][] = [];
  for (const cls of CLASS_IDS)
    for (const L of LEVELS) {
      const c = cells.find(
        (x) =>
          x.axis === "solo" &&
          x.profile === "limite" &&
          x.label === `${cls}|entrada` &&
          x.level === L,
      )!;
      const h = c.heroes[0]!;
      const fought = c.win > 0 ? c.seconds : 0;
      rows.push([
        cls,
        `${L}`,
        pct(c.win),
        sec(c),
        fought ? short(h.damage / fought) : "—",
        pct(h.autoShare),
        short(h.taken),
        `${h.hpPotions.toFixed(1)} / ${h.mpPotions.toFixed(1)}`,
        c.deaths.toFixed(2),
      ]);
    }
  table(
    [
      "classe",
      "nível",
      "vence",
      "tempo",
      "dano/s",
      "golpe básico",
      "dano recebido",
      "poções vida / mana",
      "mortes",
    ],
    rows,
  );
}

if (!ONLY || ONLY === "grupo") {
  const groupLevels = LEVELS.filter((L) => L >= 40);
  for (const [kind, title] of [
    ["masmorra", "Masmorra"],
    ["regional", "Chefe de Região"],
    ["cacada", "Caçada em grupo"],
  ] as const) {
    say(`## Grupos, equipamento do limite: ${title}`);
    say();
    const rows: string[][] = [];
    for (const [label, comp] of COMPS) {
      const row = [label, comp.map((c) => c.slice(0, 3)).join("+")];
      for (const L of groupLevels) {
        const c = measure(dungeonAt(kind, L), comp, "limite");
        cells.push({ ...c, axis: "grupo", label });
        row.push(`${pct(c.win)} · ${sec(c)} · ${c.perHour.toFixed(0)}/h`);
      }
      rows.push(row);
    }
    table(
      [
        "composição",
        "classes",
        ...groupLevels.map((L) => `${dungeonAt(kind, L).id}`),
      ],
      rows,
    );
  }

  say("## Quem faz o quê no grupo equilibrado (Masmorra, limite)");
  say();
  say(
    "Parte de cada herói no total do grupo: dano causado, dano recebido, e o que manteve o grupo de pé (cura + escudo).",
  );
  say();
  const rows: string[][] = [];
  for (const c of cells) {
    if (c.axis !== "grupo" || !c.label.startsWith("equilibrado")) continue;
    if (!c.dungeon.startsWith("masmorra")) continue;
    const sum = (pick: (h: HeroCell) => number): number =>
      c.heroes.reduce((a, h) => a + pick(h), 0) || 1;
    const dmg = sum((h) => h.damage);
    const taken = sum((h) => h.taken);
    const kept = sum((h) => h.healed + h.absorbed);
    for (const h of c.heroes)
      rows.push([
        c.dungeon,
        c.label.replace("equilibrado ", ""),
        `${h.cls} (${CLASSES[h.cls].role})`,
        pct(h.damage / dmg),
        pct(h.taken / taken),
        pct((h.healed + h.absorbed) / kept),
        h.deaths.toFixed(2),
      ]);
  }
  table(
    ["DG", "grupo", "herói", "dano", "recebido", "cura + escudo", "quedas"],
    rows,
  );
}

if (!ONLY || ONLY === "trilhas") {
  // O eixo das trilhas: cada build recomendada da classe, com a arma e o segundo item que ela pede.
  const groupLevels = LEVELS.filter((L) => L >= 40);
  const plansOf = (cls: ClassId) => KITS_V2[cls]?.plans ?? [];
  /** O grupo em que a build entra: o herói da classe, ou quem tem o papel dela, dá o lugar. */
  const around = (cls: ClassId, size: 3 | 5): ClassId[] => {
    const role = CLASSES[cls].role;
    const t = role === "tanque" ? cls : T;
    const s = role === "suporte" ? cls : S;
    if (size === 3) return [t, s, role === "dps" ? cls : D1];
    return [t, s, D1, D2, D3];
  };
  /**
   * O grupo de 4 da Região (D53): o papel da build dobrado. A build de tanque entra de segundo tanque,
   * a de suporte de segundo suporte e a de dano ao lado de outro dano. É onde as builds "de Região"
   * mostram o que valem: de tanque ou suporte único elas não foram feitas para ficar.
   */
  const around4 = (cls: ClassId): ClassId[] => {
    const role = CLASSES[cls].role;
    const other = (list: ClassId[]) => list.find((c) => c !== cls)!;
    if (role === "tanque") return [other(tanks), cls, S, D1];
    if (role === "suporte") return [T, other(supports), cls, D1];
    return [T, S, cls, other(dps)];
  };
  interface Scene {
    key: string;
    title: string;
    run: (cls: ClassId, plan: string, L: number) => Cell;
  }
  const inGroup =
    (kind: DungeonDef["kind"], size: 3 | 5) =>
    (cls: ClassId, plan: string, L: number): Cell => {
      const comp = around(cls, size);
      return measure(
        dungeonAt(kind, L),
        comp,
        "limite",
        undefined,
        comp.map((c) => (c === cls ? plan : undefined)),
      );
    };
  const SCENES: Scene[] = [
    {
      key: "entrada",
      title: "sozinho, a Caçada 10 níveis abaixo",
      run: (cls, plan, L) =>
        measure(dungeonAt("cacada", L - 10), [cls], "limite", L, [plan]),
    },
    {
      key: "nivel",
      title: "sozinho, a Caçada do próprio nível",
      run: (cls, plan, L) => {
        const d = dungeonAt("cacada", L);
        return measure(d, [cls], "limite", d.level, [plan]);
      },
    },
    {
      key: "trio",
      title: "no trio (tanque + suporte + dano), Masmorra",
      run: inGroup("masmorra", 3),
    },
    {
      key: "masmorra",
      title: "no grupo de 5 equilibrado, Masmorra",
      run: inGroup("masmorra", 5),
    },
    {
      key: "regiao",
      title: "no grupo de 5 equilibrado, Chefe de Região",
      run: inGroup("regional", 5),
    },
    {
      key: "regiao4",
      title: "no grupo de 4 com o papel dobrado, Chefe de Região",
      run: (cls, plan, L) => {
        const comp = around4(cls);
        return measure(
          dungeonAt("regional", L),
          comp,
          "limite",
          undefined,
          comp.map((c) => (c === cls ? plan : undefined)),
        );
      },
    },
  ];
  say("## Trilhas: cada build recomendada, equipamento do limite");
  say();
  say(
    "A build entra com a arma e o segundo item que ela pede. Em grupo, os outros heróis usam a build de grupo de referência da classe. Cada célula: vitórias · tempo médio das vitórias · vitórias por hora.",
  );
  say();
  /** Por classe e build: o ritmo (vitórias por hora) em cada cenário e nível. */
  const pace = new Map<string, Map<string, number>>();
  for (const scene of SCENES) {
    const solo = scene.key === "entrada" || scene.key === "nivel";
    const levels = solo ? LEVELS : groupLevels;
    say(`### ${scene.title}`);
    say();
    const rows: string[][] = [];
    for (const cls of TRAIL_CLASSES)
      for (const plan of plansOf(cls)) {
        const row = [cls, plan.name];
        for (const L of levels) {
          const c = scene.run(cls, plan.id, L);
          cells.push({
            ...c,
            axis: "trilha",
            label: `${cls}|${plan.id}|${scene.key}`,
          });
          row.push(`${pct(c.win)} · ${sec(c)} · ${c.perHour.toFixed(0)}/h`);
          const id = `${cls}|${plan.id}`;
          if (!pace.has(id)) pace.set(id, new Map());
          pace.get(id)!.set(`${scene.key}|${L}`, c.perHour);
        }
        rows.push(row);
      }
    table(["classe", "build", ...levels.map((L) => `nível ${L}`)], rows);
  }
  // O critério do GDD (seção 13): cada build é a melhor da classe em pelo menos um cenário, e nenhuma
  // fica mais de 25% atrás no geral. "No geral" é a média, pelos cenários, do ritmo dela sobre o da
  // melhor build da classe naquele cenário (o cenário que ninguém da classe vence fica de fora). A
  // média sai também por metade, sozinho e em grupo: a build de grupo não caça sozinha e a de caça
  // não é feita para o grupo, então "na metade dela" é a melhor das duas.
  say("### Resumo por classe: onde cada build é a melhor e quanto fica atrás");
  say();
  const rows: string[][] = [];
  for (const cls of TRAIL_CLASSES) {
    const plans = plansOf(cls);
    const scenes = [...(pace.get(`${cls}|${plans[0]?.id}`)?.keys() ?? [])];
    for (const plan of plans) {
      const mine = pace.get(`${cls}|${plan.id}`)!;
      let best = 0;
      let sum = 0;
      let n = 0;
      const half = { solo: [0, 0], grupo: [0, 0] };
      const where = new Set<string>();
      for (const sc of scenes) {
        const top = Math.max(
          ...plans.map((p) => pace.get(`${cls}|${p.id}`)!.get(sc) ?? 0),
        );
        if (top <= 0) continue;
        const v = mine.get(sc) ?? 0;
        n++;
        sum += v / top;
        const h = sc.startsWith("entrada|") || sc.startsWith("nivel|");
        const acc = h ? half.solo : half.grupo;
        acc[0]! += v / top;
        acc[1]!++;
        if (v >= top * 0.999) {
          best++;
          where.add(sc.split("|")[0]!);
        }
      }
      const overall = n ? sum / n : 0;
      const alone = half.solo[1] ? half.solo[0]! / half.solo[1]! : 0;
      const grouped = half.grupo[1] ? half.grupo[0]! / half.grupo[1]! : 0;
      rows.push([
        cls,
        plan.name,
        `${best} de ${n}`,
        [...where].join(", ") || "—",
        pct(alone),
        pct(grouped),
        pct(overall),
        best === 0
          ? "nenhum cenário"
          : overall < 0.75
            ? "mais de 25% atrás"
            : "ok",
        Math.max(alone, grouped) < 0.75 ? "mais de 25% atrás" : "ok",
      ]);
    }
  }
  table(
    [
      "classe",
      "build",
      "é a melhor em",
      "onde",
      "sozinho",
      "em grupo",
      "ritmo sobre a melhor (média)",
      "critério do GDD",
      "na metade dela",
    ],
    rows,
  );
}

say(
  `Rodou em ${((Date.now() - started) / 1000).toFixed(0)} s (${cells.length} células, ${cells.length * SEEDS} corridas).`,
);

const json = arg("json");
if (json)
  writeFileSync(
    json,
    JSON.stringify(
      { engine: ENGINE_VERSION, seeds: SEEDS, levels: LEVELS, cells },
      null,
      1,
    ),
  );
const md = arg("md");
if (md) writeFileSync(md, out.join("\n") + "\n");
