// A tabela de armas (Fase 2 do rework): quanto cada família de arma rende em cada classe, no herói do
// limite, com toda mão secundária que combina. É a medida da meta da fase: "pelo menos 3 famílias a
// até 10% da melhor, por classe" e "a adaga não é a pior de todo mundo". Só leitura: nada é gravado.
//
// Cada montagem (arma + mão secundária) é medida em duas builds de atributo:
//   - a da classe (a build de referência, a que calibra os monstros);
//   - a melhor para aquela arma: busca em grade, com a VIT da classe fixa e o resto dos pontos
//     repartido entre FOR, AGI, INT, DES e SOR de 10 em 10 partes (1.001 repartições), ficando a que
//     dá mais dano por segundo num alvo. Sem a busca a comparação mente: a build de força pura erra
//     demais, e a adaga (que escala com DES) parece pior do que é na mão de quem a monta direito.
// E luta, no modo esperado:
//   - contra um boneco que não morre e não bate (dano por segundo e a parte que é golpe básico);
//   - contra três bonecos (o dano de sala);
//   - contra o chefe menor da Caçada do nível, sozinho (em quanto tempo vence);
//   - tanque e suporte: contra o chefe de masmorra feito para 3, sozinho (quanto aguenta, quanto cura,
//     quanta ameaça segura), a nota do build-sweep.ts, na build da classe.
//
//   node scripts/weapon-table.ts [--niveis 110,290,490] [--classes mago,cacador] [--segundos 60]
//                                [--busca 30] [--json arquivo.json] [--md arquivo.md]
import { writeFileSync } from "node:fs";

import { fight } from "../src/game/ot/balance/combat/fight.ts";
import type {
  EnemyInput,
  FighterInput,
} from "../src/game/ot/balance/combat/types.ts";
import {
  type AffixId,
  type ClassId,
  type FamilyId,
  type OffhandId,
  type Stat,
  type Stats,
  CLASS_IDS,
  CLASSES,
  FAMILIES,
  RARITIES,
} from "../src/game/ot/balance/content.ts";
import {
  type BalanceHero,
  type Equipment,
  offhandMismatch,
} from "../src/game/ot/balance/equipment.ts";
import { heroFighter } from "../src/game/ot/balance/fighter.ts";
import { balance as B } from "../src/game/ot/balance/formulas.ts";
import {
  affixNominal,
  createReference,
} from "../src/game/ot/balance/reference.ts";
import { ENGINE_VERSION } from "../src/game/ot/balance/run/simulate.ts";
import {
  limitEncounters,
  limitMechanics,
  referenceSkills,
} from "../src/game/ot/balance/sim/encounters.ts";
import type { HeroSkills } from "../src/game/ot/balance/skills/tree.ts";

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1]! : d;
};
const LEVELS = arg("niveis", "110,290,490").split(",").map(Number);
const ONLY = arg("classes", "");
const CLASSES_RUN = (ONLY ? ONLY.split(",") : [...CLASS_IDS]) as ClassId[];
const SECONDS = Number(arg("segundos", "60"));
/** Duração da luta de cada repartição da busca (curta: são mil por montagem). */
const SEARCH_S = Number(arg("busca", "30"));
const JSON_OUT = arg("json", "");
const MD_OUT = arg("md", "");

const RL = createReference(B, "limite");
const R0 = createReference(B);

function fighterOf(h: BalanceHero, hs: HeroSkills): FighterInput {
  const L = h.level;
  return heroFighter(
    h,
    hs,
    { potions: { hp: R0.potionHp(L), mp: R0.potionMp(L), stock: 100 } },
    B,
    R0,
  );
}

/**
 * Troca a arma e a mão secundária do herói do limite. A mão secundária que a referência da classe
 * não usa nasce com os afixos do plano da classe (os da própria mão secundária; sem eles, os da
 * arma), no valor indicado: uma peça a mais de afixos é parte do que a montagem de uma mão compra.
 */
function withWeapon(
  base: BalanceHero,
  family: FamilyId,
  off: OffhandId | null,
): BalanceHero {
  const eq = { ...base.equipment } as Equipment;
  const w = base.equipment.arma!;
  eq.arma = { ...w, family };
  if (!off) delete eq.secundaria;
  else {
    const cur = base.equipment.secundaria;
    if (cur && cur.offhand === off) eq.secundaria = cur;
    else {
      const plan = (
        B.cfg.limit.affixPlan as Record<string, Record<string, string[]>>
      )[base.cls];
      const ids = plan?.secundaria ?? plan?.arma ?? [];
      eq.secundaria = {
        ilvl: w.ilvl,
        rarity: w.rarity,
        refine: off === "escudo" ? w.refine : 0,
        slot: "secundaria",
        offhand: off,
        affixes:
          cur?.affixes ??
          ids.slice(0, RARITIES[w.rarity].affixes).map((id) => ({
            id: id as AffixId,
            value: affixNominal(id as AffixId, w.ilvl, B),
          })),
      };
    }
  }
  return { ...base, equipment: eq };
}

const dummyOf = (level: number): EnemyInput => ({
  archetype: "chefe",
  level,
  hp: 1e15,
  autoRaw: 0,
  attacksPerSecond: 0.5,
});

/** Dano por segundo num boneco, em `seconds` de luta. */
function dummyDps(h: BalanceHero, hs: HeroSkills, seconds: number): number {
  return (
    fight(
      [fighterOf(h, hs)],
      [dummyOf(h.level)],
      { maxSeconds: seconds, mode: "esperado" },
      B,
    ).damage / seconds
  );
}

// -------------------------------------------------------------------------- busca de atributos

const FREE: readonly Stat[] = ["FOR", "AGI", "INT", "DES", "SOR"];
const PARTS = 10;

/** Todas as repartições de `PARTS` partes entre os cinco atributos livres. */
const SPLITS: number[][] = [];
(function fill(i: number, left: number, acc: number[]) {
  if (i === FREE.length - 1) return void SPLITS.push([...acc, left]);
  for (let k = 0; k <= left; k++) fill(i + 1, left - k, [...acc, k]);
})(0, PARTS, []);

/** A fatia de VIT da build de referência da classe (o que ela precisa para aguentar o próprio nível). */
function vitShare(cls: ClassId): number {
  return CLASSES[cls].referenceBuild.find(([s]) => s === "VIT")?.[1] ?? 10;
}

/** Os atributos de uma repartição: a VIT da classe fixa e o resto pelos pesos. */
function attrsOf(cls: ClassId, level: number, split: number[]): Stats {
  const vit = vitShare(cls);
  const weights: [Stat, number][] = [["VIT", vit]];
  FREE.forEach((s, i) => {
    if (split[i]! > 0) weights.push([s, ((100 - vit) * split[i]!) / PARTS]);
  });
  return B.allocateByWeights(B.attributePoints(level), weights);
}

function labelOf(split: number[]): string {
  return FREE.map((s, i) => [s, split[i]!] as const)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([s, n]) => `${s} ${n}`)
    .join(" · ");
}

/** A repartição que dá mais dano num alvo com esta montagem. */
function bestAttrs(
  h: BalanceHero,
  hs: HeroSkills,
): { attrs: Stats; label: string } {
  let best = SPLITS[0]!;
  let top = -1;
  for (const split of SPLITS) {
    const dps = dummyDps(
      { ...h, attrs: attrsOf(h.cls, h.level, split) },
      hs,
      SEARCH_S,
    );
    if (dps > top) {
      top = dps;
      best = split;
    }
  }
  return { attrs: attrsOf(h.cls, h.level, best), label: labelOf(best) };
}

// ------------------------------------------------------------------------------------ medição

interface Measure {
  /** Dano por segundo num alvo. */
  dps: number;
  /** A fração desse dano que é golpe básico. */
  auto: number;
  /** Dano por segundo em três alvos. */
  area: number;
  /** Segundos para vencer o chefe menor da Caçada sozinho (sem vencer: 120). */
  killS: number;
  won: boolean;
  /** Contra o chefe de masmorra feito para 3, sozinho. */
  stressS: number;
  stressHps: number;
  stressThreat: number;
}

const BOSS_S = 120;

function measure(h: BalanceHero, hs: HeroSkills): Measure {
  const f = fighterOf(h, hs);
  const dummy = dummyOf(h.level);
  const opts = { maxSeconds: SECONDS, mode: "esperado" as const };
  const r1 = fight([f], [dummy], opts, B);
  const r3 = fight([f], [dummy, dummy, dummy], opts, B);
  const boss = fight(
    [f],
    [limitEncounters.huntBoss(h.level)],
    { maxSeconds: BOSS_S, mode: "esperado" },
    B,
  );
  const stress = fight(
    [f],
    [limitEncounters.dungeonBoss(h.level, 3)],
    { maxSeconds: BOSS_S, mode: "esperado" },
    B,
  );
  const st = stress.heroes[0]!;
  const stressS = st.alive
    ? BOSS_S
    : (stress.firstDeath?.seconds ?? stress.seconds);
  return {
    dps: r1.damage / SECONDS,
    auto: r1.damage > 0 ? r1.heroes[0]!.autoDamage / r1.damage : 0,
    area: r3.damage / SECONDS,
    killS: boss.win ? boss.seconds : BOSS_S,
    won: boss.win,
    stressS,
    stressHps: st.healed / Math.max(1, stressS),
    stressThreat: (st.threat[0] ?? 0) / Math.max(1, stressS),
  };
}

/** A nota do papel contra a referência da classe (1 = igual), como no build-sweep.ts. */
function roleScore(cls: ClassId, m: Measure, ref: Measure): number {
  const rel = (a: number, b: number) => (b > 0 ? a / b : a > 0 ? 2 : 1);
  const role = CLASSES[cls].role;
  if (role === "dps") return rel(m.dps, ref.dps);
  if (role === "tanque")
    return (
      0.6 * rel(m.stressS, ref.stressS) +
      0.4 * rel(m.stressThreat, ref.stressThreat)
    );
  return (
    0.5 * rel(m.stressHps, ref.stressHps) + 0.5 * rel(m.stressS, ref.stressS)
  );
}

interface Row {
  cls: ClassId;
  level: number;
  family: FamilyId;
  off: OffhandId | null;
  reference: boolean;
  /** Na build de atributos da classe. */
  cls_: Measure;
  /** Na melhor build de atributos para a montagem. */
  best: Measure;
  bestAttrs: string;
  /** A nota do papel na build da classe. */
  role: number;
}

const rows: Row[] = [];
const t0 = Date.now();
for (const cls of CLASSES_RUN) {
  const c = CLASSES[cls];
  for (const L of LEVELS) {
    const base = RL.referenceBalanceHero(cls, L);
    const hs = limitMechanics(
      cls,
      referenceSkills(cls, B.tierFor(base.job), base.job, false, B, "gabarito"),
    );
    const ref = measure(base, hs);
    for (const family of c.weapons) {
      const offs: (OffhandId | null)[] = [
        null,
        ...c.offhands.filter(
          (o) => offhandMismatch(o, FAMILIES[family]) === null,
        ),
      ];
      for (const off of offs) {
        const h = withWeapon(base, family, off);
        const own = measure(h, hs);
        const opt = bestAttrs(h, hs);
        rows.push({
          cls,
          level: L,
          family,
          off,
          reference: family === c.referenceWeapon && off === c.referenceOffhand,
          cls_: own,
          best: measure({ ...h, attrs: opt.attrs }, hs),
          bestAttrs: opt.label,
          role: roleScore(cls, own, ref),
        });
      }
    }
    process.stderr.write(
      `${cls}@${L}: ${rows.length} montagens, ${Math.round((Date.now() - t0) / 1000)} s\n`,
    );
  }
}

// ------------------------------------------------------------------------------------------ saída

const pct = (x: number): string => `${Math.round(x * 100)}%`;
const combo = (r: { family: FamilyId; off: OffhandId | null }): string =>
  `${FAMILIES[r.family].name}${r.off ? ` + ${r.off}` : ""}`;

/** A melhor montagem de cada família, por `key`, da maior para a menor. */
function bestPerFamily(list: Row[], key: (r: Row) => number): Row[] {
  const best = new Map<FamilyId, Row>();
  for (const r of list) {
    const cur = best.get(r.family);
    if (!cur || key(r) > key(cur)) best.set(r.family, r);
  }
  return [...best.values()].sort((a, b) => key(b) - key(a));
}

const out: string[] = [];
out.push(
  `# Tabela de armas (motor ${ENGINE_VERSION})`,
  "",
  `Herói do limite de cada classe com o kit de referência, modo esperado, ${SECONDS} s contra o boneco.`,
  "**Melhor build**: a repartição de atributos que dá mais dano com aquela montagem (VIT da classe",
  "fixa; o resto em 10 partes entre FOR, AGI, INT, DES e SOR). **Build da classe**: os atributos de",
  "referência. Os % são sobre a melhor montagem da classe naquele nível, em cada coluna. `ref` é a",
  "montagem de referência.",
  "",
);

interface Summary {
  cls: ClassId;
  level: number;
  view: "melhor build" | "build da classe";
  best: string;
  worst: string;
  spread: number;
  within10: number;
  families: number;
  dagger: string;
}
const summary: Summary[] = [];

for (const cls of CLASSES_RUN) {
  const role = CLASSES[cls].role;
  out.push(`## ${cls} (${role})`, "");
  for (const L of LEVELS) {
    const list = rows
      .filter((r) => r.cls === cls && r.level === L)
      .sort((a, b) => b.best.dps - a.best.dps);
    const topBest = Math.max(...list.map((r) => r.best.dps));
    const topOwn = Math.max(...list.map((r) => r.cls_.dps));
    const topArea = Math.max(...list.map((r) => r.best.area));
    const head = [
      "Montagem",
      "Dano, melhor build",
      "Atributos da melhor build",
      "Golpe básico",
      "3 alvos",
      "Chefe menor",
      "Dano, build da classe",
    ];
    if (role !== "dps") head.push("Nota do papel");
    out.push(
      `### nível ${L}`,
      "",
      `| ${head.join(" | ")} |`,
      `|${head.map(() => "---").join("|")}|`,
    );
    for (const r of list) {
      const cells = [
        `${combo(r)}${r.reference ? " `ref`" : ""}`,
        pct(r.best.dps / topBest),
        r.bestAttrs,
        pct(r.best.auto),
        pct(r.best.area / topArea),
        r.best.won ? `${Math.round(r.best.killS)} s` : "não vence",
        pct(r.cls_.dps / topOwn),
      ];
      if (role !== "dps") cells.push(r.role.toFixed(2));
      out.push(`| ${cells.join(" | ")} |`);
    }
    out.push("");
    for (const view of ["melhor build", "build da classe"] as const) {
      const key = (r: Row) =>
        view === "melhor build" ? r.best.dps : r.cls_.dps;
      const fam = bestPerFamily(list, key);
      const top = key(fam[0]!);
      const worst = fam[fam.length - 1]!;
      const dagger = fam.findIndex((r) => r.family === "adaga");
      summary.push({
        cls,
        level: L,
        view,
        best: combo(fam[0]!),
        worst: combo(worst),
        spread: top / key(worst) - 1,
        within10: fam.filter((r) => key(r) >= 0.9 * top).length,
        families: fam.length,
        dagger: dagger < 0 ? "—" : `${dagger + 1}ª de ${fam.length}`,
      });
    }
  }
}

for (const view of ["melhor build", "build da classe"] as const) {
  out.push(
    `## Resumo por família, ${view} (a melhor montagem de cada família, dano em 1 alvo)`,
    "",
    "| Classe | Nível | Melhor | Pior | Melhor sobre a pior | Famílias a até 10% da melhor | Adaga |",
    "|---|---|---|---|---|---|---|",
  );
  for (const s of summary.filter((x) => x.view === view))
    out.push(
      `| ${s.cls} | ${s.level} | ${s.best} | ${s.worst} | +${pct(s.spread)} | ${s.within10} de ${s.families} | ${s.dagger} |`,
    );
  out.push("");
}

const text = out.join("\n");
if (MD_OUT) writeFileSync(MD_OUT, text);
else console.log(text);
if (JSON_OUT)
  writeFileSync(
    JSON_OUT,
    JSON.stringify({
      engine: ENGINE_VERSION,
      levels: LEVELS,
      seconds: SECONDS,
      rows,
      summary,
    }),
  );
process.stderr.write(
  `${rows.length} montagens em ${Math.round((Date.now() - t0) / 1000)} s\n`,
);
