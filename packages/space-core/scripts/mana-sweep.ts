/* global console, process */
/**
 * Varredura do modelo de mana (26/11/2026, pedido do dono): skill melhorada (Potência e adereços)
 * gasta mais; INT aumenta a mana, a regeneração e barateia a skill; quem não tem INT paga em poção
 * ou precisa do druida. Para cada combinação de termos, os grupos de calibração (com e sem druida)
 * em Masmorras de 4 faixas, com os heróis gastando os pontos de skill como jogador ("agressivo":
 * adereços e Potência primeiro; "economico": Eficiência primeiro). Por classe (INT ou não):
 * poções de mana por corrida, a fatia do ouro da corrida que vai nelas, as skills que a mana barra
 * com poção e sem poção, e o efeito do druida (a mesma classe com e sem druida no grupo).
 *
 *   node scripts/mana-sweep.ts [--quick] [--build agressivo|economico] [--only "1,0.03,0.05,0.003,0.004,0.008"]
 *   node scripts/mana-sweep.ts --current [--potion-rule compartilhada|separada|alterna] [--int-potion 0.002]
 *     (29/11/2026: o jogo como está no config, sem os termos da varredura; as duas chaves trazem de
 *     volta a regra da poção de antes da D73 e a INT na poção de mana de antes da D72)
 */
import {
  type Balance,
  type ClassId,
  type DungeonDef,
  type FighterInput,
  type HeroSkills,
  BALANCE,
  DUNGEONS,
  SKILLS_BY_CLASS,
  createBalance,
  createMonsters,
  createReference,
  heroFighter,
  potionPrice,
  referenceSkills,
  runRewards,
  simulateRun,
  spendPoint,
} from "../src/game/ot/balance/index.ts";
import { randomSource } from "../src/game/ot/balance/combat/fight.ts";
import { Rng } from "../src/game/rng.ts";

const arg = (k: string) => {
  const i = process.argv.indexOf(k);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const QUICK = process.argv.includes("--quick");
const BUILD = (arg("--build") ?? "agressivo") as "agressivo" | "economico" | "ref";
const LEVELS = QUICK ? [190, 490] : [90, 190, 290, 490];
/** `--solo` (29/11/2026): cada classe sozinha na Caçada do nível, como quem joga sem grupo. */
const SOLO = process.argv.includes("--solo");
const PARTIES: ClassId[][] = SOLO
  ? (["guerreiro", "paladino", "cacador", "assassino", "mago", "padre", "druida"] as ClassId[]).map((c) => [c])
  : [
      ["guerreiro", "padre", "mago", "cacador", "assassino"],
      ["guerreiro", "druida", "mago", "cacador", "assassino"],
      ["guerreiro", "paladino", "padre", "mago", "cacador"],
    ];
const INT_CLASSES = new Set<ClassId>(["mago", "padre", "druida"]);
/**
 * Como os jogadores bebem (29/11/2026): `--at "0.7,0.55"` põe os limites de vida e de mana nos
 * heróis (sem ela, os do jogo novo: 50% e 30%); `--seeds N` roda o modo aleatório com N sementes
 * (sem ela, o esperado, uma vez).
 */
const AT = (() => {
  const v = arg("--at");
  if (!v) return null;
  const [hp, mp] = v.split(",").map(Number);
  return { hp: hp!, mp: mp! };
})();
const SEEDS: (number | null)[] = arg("--seeds")
  ? Array.from({ length: Number(arg("--seeds")) }, (_, i) => 101 + i)
  : [null];

interface Params {
  /** O config como está (sem os termos abaixo). */
  current?: boolean;
  costScale: number;
  perRank: number;
  perUp: number;
  cutPerInt: number;
  regenPct: number;
  cancao: number;
  /** Ajuste por classe (assassino, caçador). */
  classCost?: Record<string, number>;
  /** A mana da Canção não vale para o druida que soltou. */
  selfless?: boolean;
}

function balanceOf(p: Params): Balance {
  const cfg = structuredClone(BALANCE) as typeof BALANCE;
  const rule = arg("--potion-rule");
  if (rule) cfg.potions.cooldownRule = rule as typeof cfg.potions.cooldownRule;
  const intPot = arg("--int-potion");
  if (intPot !== undefined) cfg.int.manaPotionPerPoint = Number(intPot);
  if (p.current) return createBalance(cfg);
  (cfg.mana as Record<string, number>).costScale = p.costScale;
  (cfg.mana as Record<string, number>).costPerPotencyRank = p.perRank;
  (cfg.mana as Record<string, number>).costPerMechanicUp = p.perUp;
  (cfg.mana as Record<string, number>).costCutPerInt = p.cutPerInt;
  (cfg.regen as Record<string, number>).mpPctPerSecond = p.regenPct;
  cfg.mana.classCost = { ...(p.classCost ?? {}) };
  return createBalance(cfg);
}

/** O herói do limite (D41) com os pontos de skill gastos como jogador. */
function playerFighter(
  cls: ClassId,
  L: number,
  B: Balance,
  build: typeof BUILD,
  cancao: number,
  selfless = false,
): FighterInput {
  const RL = createReference(B, "limite");
  const R0 = createReference(B);
  const h = RL.referenceBalanceHero(cls, L);
  let hs: HeroSkills = referenceSkills(
    cls,
    B.tierFor(h.job),
    h.job,
    false,
    B,
    "gabarito",
  );
  if (build !== "ref") {
    const spend = (id: string, target: Parameters<typeof spendPoint>[4]) => {
      const r = spendPoint(cls, h.job, hs, id, target, B);
      if (r.ok) hs = r.skills;
      return r.ok;
    };
    const mechanicsOf = (id: string) =>
      (SKILLS_BY_CLASS[cls].find((s) => s.id === id)?.mechanics ?? [])
        .filter((m) => m.unlockTier <= hs.tier)
        .map((m) => ({ mechanic: m.id }));
    const order =
      build === "agressivo"
        ? (id: string) => [...mechanicsOf(id), "potencia" as const, "eficiencia" as const]
        : (id: string) => ["eficiencia" as const, ...mechanicsOf(id), "potencia" as const];
    for (const id of hs.slots)
      for (const target of order(id)) while (spend(id, target)) {}
  }
  const f = heroFighter(
    h,
    hs,
    { potions: { hp: R0.potionHp(L), mp: R0.potionMp(L), stock: 100 } },
    B,
    R0,
  );
  if (cancao !== 0.02)
    for (const s of f.skills)
      for (const e of s.effects)
        if (e.type === "buff" && e.stat === "regenManaPct") e.value = cancao;
  if (selfless)
    for (const s of f.skills)
      for (const e of s.effects)
        if (e.type === "buff" && e.stat === "regenManaPct") e.excludeCaster = true;
  return f;
}

const masmorraAt = (L: number): DungeonDef =>
  DUNGEONS.filter((d) => d.kind === (SOLO ? "cacada" : "masmorra")).reduce((a, b) =>
    Math.abs(b.level - L) < Math.abs(a.level - L) ? b : a,
  );

const casts = (r: ReturnType<typeof simulateRun>, j: number) =>
  r.rooms.reduce(
    (a, room) => a + Object.values(room.heroes[j]!.casts).reduce((x, y) => x + y, 0),
    0,
  );

interface Acc {
  potMP: number[];
  potHP: number[];
  share: number[];
  barred: number[];
  lostNoPot: number[];
  shareTotal: number[];
}
const acc = () =>
  ({ potMP: [], potHP: [], share: [], barred: [], lostNoPot: [], shareTotal: [] }) as Acc;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

function evaluate(p: Params) {
  const B = balanceOf(p);
  const M = createMonsters(B);
  const byCls = new Map<string, Acc>();
  const get = (k: string) => {
    let a = byCls.get(k);
    if (!a) byCls.set(k, (a = acc()));
    return a;
  };
  let wins = 0;
  let total = 0;
  let slower = 0;
  for (const L of LEVELS) {
    const d = masmorraAt(L);
    const price = potionPrice(d.level, B);
    for (const [pi, comp] of PARTIES.entries()) for (const seed of SEEDS) {
      const party = comp.map((c) => {
        const f = playerFighter(c, d.level, B, BUILD, p.cancao, p.selfless ?? false);
        return AT ? { ...f, potionAt: AT } : f;
      });
      const run = (fs: FighterInput[]) =>
        simulateRun(
          d,
          fs,
          seed === null
            ? { mode: "esperado" }
            : { mode: "aleatorio", random: randomSource(new Rng(seed)) },
          B,
          M,
        );
      const r = run(party);
      const inf = run(party.map((f) => ({ ...f, stats: { ...f.stats, mp: 1e12 } })));
      const dry = run(
        party.map((f) => ({
          ...f,
          potions: { ...f.potions, hpStock: f.potions.stock, mpStock: 0 },
        })),
      );
      total++;
      if (r.outcome === "vitoria") wins++;
      slower += r.seconds / Math.max(1, inf.seconds) - 1;
      const gold = runRewards(d, comp.map(() => d.level), r, B);
      comp.forEach((cls, j) => {
        const mp = r.rooms.reduce((a, x) => a + x.heroes[j]!.mpPotions, 0);
        const hp = r.rooms.reduce((a, x) => a + x.heroes[j]!.hpPotions, 0);
        const ci = casts(inf, j) || 1;
        const tag = `${cls}${pi === 1 && !SOLO ? "+dru" : ""}`;
        for (const k of [cls, tag, INT_CLASSES.has(cls) ? "INT" : "outras"]) {
          const a = get(k);
          a.potMP.push(mp);
          a.potHP.push(hp);
          a.share.push((mp * price.mp) / Math.max(1, gold.heroes[j]!.gold));
          a.barred.push(Math.max(0, 1 - casts(r, j) / ci));
          a.lostNoPot.push(Math.max(0, 1 - casts(dry, j) / ci));
          a.shareTotal.push(
            (mp * price.mp + hp * price.hp) / Math.max(1, gold.heroes[j]!.gold),
          );
        }
      });
    }
  }
  return { byCls, wins, total, slower: slower / total };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const n1 = (x: number) => (Math.round(x * 10) / 10).toFixed(1);
const fmt = (p: Params) =>
  `escala ${p.costScale} · +${p.perRank}/rank · +${p.perUp}/adereço · INT ${p.cutPerInt} · regen ${p.regenPct} · Canção ${p.cancao}`;

function report(p: Params, detail: boolean) {
  const e = evaluate(p);
  const g = (k: string) => e.byCls.get(k) ?? acc();
  const line = [
    fmt(p),
    `vitórias ${e.wins}/${e.total}`,
    `INT: poção ${n1(avg(g("INT").potMP))} (${pct(avg(g("INT").share))} do ouro) barra ${pct(avg(g("INT").barred))} sem poção ${pct(avg(g("INT").lostNoPot))}`,
    `outras: poção ${n1(avg(g("outras").potMP))} (${pct(avg(g("outras").share))}) barra ${pct(avg(g("outras").barred))} sem poção ${pct(avg(g("outras").lostNoPot))}`,
  ].join(" | ");
  console.log(line);
  if (detail) {
    console.log(
      "classe\tpoção MP/corrida\tpoção HP/corrida\t% do ouro (mana)\t% do ouro (vida+mana)\tbarradas c/ poção\tperdidas s/ poção",
    );
    for (const k of [
      "guerreiro",
      "paladino",
      "cacador",
      "assassino",
      "mago",
      "padre",
      "druida",
      "mago+dru",
      "cacador+dru",
      "assassino+dru",
      "guerreiro+dru",
    ]) {
      const a = e.byCls.get(k);
      if (!a) continue;
      console.log(
        [
          k,
          n1(avg(a.potMP)),
          n1(avg(a.potHP)),
          pct(avg(a.share)),
          pct(avg(a.shareTotal)),
          pct(avg(a.barred)),
          pct(avg(a.lostNoPot)),
        ].join("\t"),
      );
    }
  }
}

if (process.argv.includes("--druid")) {
  // D44 em vigor (o caçador em ×0,65 desde a D143); varia o custo do druida e se a Canção vale para ele.
  const base = { costScale: 1.3, perRank: 0.01, perUp: 0.02, cutPerInt: 0.003, regenPct: 0.004, cancao: 0.02 };
  console.log(`build ${BUILD}`);
  console.log("Canção no druida	druida×	vitórias	druida	druida % ouro	druida barra	druida s/ poção	mago	mago+dru	caçador+dru	assassino+dru	guerreiro+dru");
  for (const selfless of [true])
    for (const dc of [1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2]) {
      const e = evaluate({ ...base, selfless, classCost: { assassino: 0.86, cacador: 0.65, druida: dc } });
      const v = (k: string) => n1(avg(e.byCls.get(k)?.potMP ?? []));
      console.log([selfless ? "não" : "sim", dc, `${e.wins}/${e.total}`, v("druida"), pct(avg(e.byCls.get("druida")?.share ?? [])), pct(avg(e.byCls.get("druida")?.barred ?? [])), pct(avg(e.byCls.get("druida")?.lostNoPot ?? [])), v("mago"), v("mago+dru"), v("cacador+dru"), v("assassino+dru"), v("guerreiro+dru")].join("	"));
    }
  process.exit(0);
}

if (process.argv.includes("--tune")) {
  const base = { costScale: 1.3, perRank: 0.01, perUp: 0.02, cutPerInt: 0.003, regenPct: 0.004 };
  console.log("assassino×	caçador×	Canção	vitórias	assassino	assassino+dru	caçador	caçador+dru	guerreiro	guerreiro+dru");
  for (const cancao of [0.01, 0.0125])
    for (const a of [0.82, 0.86, 0.9])
      for (const c of [0.85, 0.9]) {
        const e = evaluate({ ...base, cancao, classCost: { assassino: a, cacador: c } });
        const v = (k: string) => n1(avg(e.byCls.get(k)?.potMP ?? []));
        console.log([a, c, cancao, `${e.wins}/${e.total}`, v("assassino"), v("assassino+dru"), v("cacador"), v("cacador+dru"), v("guerreiro"), v("guerreiro+dru")].join("	"));
      }
  process.exit(0);
}

if (process.argv.includes("--current")) {
  const p: Params = { current: true, costScale: 0, perRank: 0, perUp: 0, cutPerInt: 0, regenPct: 0, cancao: 0.02 };
  const rule = arg("--potion-rule");
  const intPot = arg("--int-potion");
  console.log(
    ["jogo atual", rule ? `poção ${rule}` : null, AT ? `limites vida ${AT.hp} / mana ${AT.mp}` : null, SEEDS[0] !== null ? `aleatório × ${SEEDS.length}` : "esperado", intPot !== undefined ? `INT na poção ${intPot}` : null, `build ${BUILD}`]
      .filter(Boolean)
      .join(" · "),
  );
  report(p, true);
  process.exit(0);
}

const only = arg("--only");
if (only) {
  const [costScale, perRank, perUp, cutPerInt, regenPct, cancao, assa, caca] = only
    .split(",")
    .map(Number);
  report(
    {
      costScale: costScale!,
      perRank: perRank!,
      perUp: perUp!,
      cutPerInt: cutPerInt!,
      regenPct: regenPct!,
      cancao: cancao!,
      classCost: { assassino: assa ?? 1, cacador: caca ?? 1 },
    },
    true,
  );
} else {
  const base: Params = { costScale: 1, perRank: 0, perUp: 0, cutPerInt: 0, regenPct: 0.004, cancao: 0.02 };
  report(base, true);
  const fine = process.argv.includes("--fine");
  if (fine)
    for (const costScale of [1.15, 1.3, 1.45])
      for (const perRank of [0.01, 0.02])
        for (const perUp of [0.02, 0.03])
          for (const cutPerInt of [0.003, 0.005])
            for (const regenPct of [0.004, 0.003])
              for (const cancao of [0.02, 0.01])
                report({ costScale, perRank, perUp, cutPerInt, regenPct, cancao }, false);
  else
    for (const costScale of [1.5, 2, 3])
      for (const perRank of [0, 0.03])
        for (const perUp of [0, 0.04])
          for (const cutPerInt of [0, 0.003])
            for (const regenPct of [0.004, 0.002])
              for (const cancao of [0.02, 0.008])
                report({ costScale, perRank, perUp, cutPerInt, regenPct, cancao }, false);
}
