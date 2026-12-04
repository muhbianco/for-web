import assert from "node:assert/strict";
import test from "node:test";

import { fight } from "../combat/fight.ts";
import type { EnemyInput, FighterInput } from "../combat/types.ts";
import {
  type AffixId,
  type ClassId,
  type GearSlot,
  AFFIXES,
} from "../content.ts";
import { type BalanceHero, affixTotals } from "../equipment.ts";
import { heroFighter } from "../fighter.ts";
import { balance as B } from "../formulas.ts";
import { reference as R } from "../reference.ts";
import { referenceBuild } from "../sim/referenceBuild.ts";
import { affixRange, allowedAffixes } from "./generate.ts";
import { itemTooltip } from "./view.ts";

/**
 * Os dez afixos de luta da Fase 6 (09-rework-itens.md, seção 4; D104). Cada um muda a luta do herói
 * que o veste e só dele; sem o afixo o lutador sai igual ao de antes (a bateria da trava prova as
 * lutas). Os valores dos testes são os do meio da faixa.
 */

const L = 150;
const NEW: AffixId[] = [
  "lifestealPct",
  "hitDamagePct",
  "resourceGainPct",
  "effectTimePct",
  "shieldPowerPct",
  "impactPct",
  "potionPct",
  "vsStatedPct",
  "areaCutPct",
  "guardHealPct",
];

const hero = (cls: ClassId): BalanceHero =>
  structuredClone(R.referenceBalanceHero(cls, L));
/** O herói de referência com o afixo num item do slot. */
function withAffix(
  cls: ClassId,
  slot: GearSlot,
  id: AffixId,
  value: number,
): BalanceHero {
  const h = hero(cls);
  const it = h.equipment[slot];
  assert.ok(it, `${cls}: sem item em ${slot}`);
  it.affixes = [...it.affixes, { id, value }];
  return h;
}
const fighter = (h: BalanceHero, plan?: string): FighterInput =>
  heroFighter(h, referenceBuild(h.cls, L, plan ? { plan } : "grupo").skills);
/** Sem poção: para a cura que aparece ser só a do afixo. */
const dry = (h: BalanceHero): FighterInput =>
  heroFighter(h, referenceBuild(h.cls, L, "grupo").skills, {
    potions: { hp: 0, mp: 0, stock: 0 },
  });
/** Um chefe que bate pouco: ninguém morre, e todo mundo fica ferido. */
const soft = (o: Partial<EnemyInput> = {}): EnemyInput =>
  boss({ autoRaw: HIT * 0.05, ...o });

const HIT = R.monsterHits(L).chefe;
const boss = (o: Partial<EnemyInput> = {}): EnemyInput => ({
  archetype: "chefe",
  level: L,
  hp: 1e12,
  autoRaw: HIT * 0.5,
  attacksPerSecond: 1,
  ...o,
});
const run = (f: FighterInput, foe: EnemyInput, seconds = 60) =>
  fight([f], [foe], { maxSeconds: seconds, mode: "esperado" }).heroes[0]!;
const near = (a: number, b: number, what: string, rel = 1e-9) =>
  assert.ok(
    Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)),
    `${what}: ${a} contra ${b}`,
  );

test("afixos de luta: os dez existem, em fração, nos slots da ficha", () => {
  const slots: Record<string, GearSlot[]> = {
    lifestealPct: ["arma", "anel"],
    hitDamagePct: ["arma", "anel"],
    resourceGainPct: ["elmo", "colar"],
    effectTimePct: ["colar", "anel"],
    shieldPowerPct: ["secundaria", "armadura"],
    impactPct: ["arma", "calcas"],
    potionPct: ["calcas", "colar"],
    vsStatedPct: ["arma", "anel"],
    areaCutPct: ["armadura", "elmo"],
    guardHealPct: ["secundaria", "botas"],
  };
  for (const id of NEW) {
    const def = AFFIXES[id];
    assert.equal(def.scale, "pct", id);
    assert.deepEqual(def.slots, slots[id], id);
    const r = affixRange(id, L, "raro");
    assert.ok(r.min > 0 && r.max > r.min, `${id}: faixa`);
  }
  // Na mão secundária o afixo em % só sai em escudo: os dois novos seguem a regra.
  assert.ok(allowedAffixes("secundaria", "escudo").includes("guardHealPct"));
  assert.ok(allowedAffixes("secundaria", "escudo").includes("shieldPowerPct"));
  assert.ok(!allowedAffixes("secundaria", "focus").includes("shieldPowerPct"));
  assert.ok(!allowedAffixes("secundaria", "punhal").includes("guardHealPct"));
});

test("afixos de luta: não entram nos derivados, e sem eles o lutador sai igual", () => {
  const base = fighter(hero("guerreiro"));
  assert.equal(base.gear, undefined);
  const h = withAffix("guerreiro", "arma", "lifestealPct", 0.01);
  const totals = affixTotals(h.equipment).bonus as Record<string, number>;
  assert.equal(totals.lifestealPct, undefined);
  for (const v of Object.values(totals)) assert.ok(Number.isFinite(v));
  // Os derivados (a ficha do herói) não mudam com afixo de luta.
  assert.deepEqual(fighter(h).stats, base.stats);
});

test("afixos de luta: cada um chega ao campo que a luta lê", () => {
  const g = fighter(hero("guerreiro"));
  const thief = fighter(withAffix("guerreiro", "anel", "lifestealPct", 0.002));
  near(thief.lifesteal!, g.lifesteal!, "o traço (fração do dano) fica como é");
  assert.deepEqual(thief.gear, { leech: 0.002 });
  assert.deepEqual(
    fighter(withAffix("guerreiro", "anel", "hitDamagePct", 0.06)).gear,
    { hitDamage: 0.06 },
  );
  assert.deepEqual(
    fighter(withAffix("guerreiro", "elmo", "areaCutPct", 0.03)).gear,
    { areaCut: 0.03 },
  );
  assert.deepEqual(
    fighter(withAffix("guerreiro", "botas", "guardHealPct", 0.008)).gear,
    { guardHeal: 0.008 },
  );
  near(
    fighter(withAffix("guerreiro", "elmo", "resourceGainPct", 0.05)).resource!
      .gainMult ?? 1,
    (g.resource!.gainMult ?? 1) * 1.05,
    "ganho de recurso",
  );
  near(
    fighter(withAffix("guerreiro", "calcas", "impactPct", 0.08)).talents!
      .impact ?? 0,
    (g.talents?.impact ?? 0) + 0.08,
    "impacto",
  );
  const time = fighter(withAffix("druida", "colar", "effectTimePct", 0.06));
  const d = fighter(hero("druida"));
  for (const k of ["dotTime", "hotTime", "debuffTime"] as const)
    near(time.talents![k] ?? 0, (d.talents?.[k] ?? 0) + 0.06, k);
  near(
    fighter(withAffix("padre", "armadura", "shieldPowerPct", 0.06))
      .shieldBonus ?? 0,
    (fighter(hero("padre")).shieldBonus ?? 0) + 0.06,
    "potência de escudo",
  );
  const pot = fighter(withAffix("alquimista", "colar", "potionPct", 0.06));
  const a = fighter(hero("alquimista"));
  near(
    pot.talents!.potionSelf ?? 0,
    (a.talents?.potionSelf ?? 0) + 0.06,
    "poção que bebe",
  );
  near(
    pot.talents!.potionThrow ?? 0,
    (a.talents?.potionThrow ?? 0) + 0.06,
    "poção que arremessa",
  );
  near(
    fighter(withAffix("mago", "anel", "vsStatedPct", 0.05)).talents!.vsStated ??
      0,
    (fighter(hero("mago")).talents?.vsStated ?? 0) + 0.05,
    "alvo com estado",
  );
});

test("Dano por acerto: soma no golpe, não no dano contínuo, e vale mais em quem bate muitas vezes", () => {
  const idle = boss({ autoRaw: 0 });
  const V = 0.035;
  const gain = (cls: ClassId, plan: string) => {
    const base = run(fighter(hero(cls), plan), idle).damage;
    const more = run(
      fighter(withAffix(cls, "anel", "hitDamagePct", V), plan),
      idle,
    ).damage;
    return more / base - 1;
  };
  // Muitos golpes (o Monge do Vendaval) ganha mais que o dano contínuo (o Envenenador), e os dois
  // ficam na vizinhança do afixo de ATQ (3% no meio da faixa).
  const hits = gain("monge", "vendaval-solo");
  const dots = gain("assassino", "envenenador");
  assert.ok(hits > dots, `golpes ${hits} contra contínuo ${dots}`);
  assert.ok(dots > 0.005 && hits < 0.05, `${dots} a ${hits}`);
  // O tanto por golpe é o mesmo com qualquer arma: no golpe básico, a arma rápida e fraca ganha
  // mais, em proporção, que a lenta e forte.
  const autoGain = (family: "arco" | "besta") => {
    const mk = (affix: boolean) => {
      const h = affix
        ? withAffix("cacador", "anel", "hitDamagePct", V)
        : hero("cacador");
      h.equipment.arma!.family = family;
      return run(fighter(h), idle).autoDamage;
    };
    return mk(true) / mk(false) - 1;
  };
  assert.ok(
    autoGain("arco") > autoGain("besta"),
    `arco ${autoGain("arco")} contra besta ${autoGain("besta")}`,
  );
});

test("Roubo de vida: o dano devolve vida, até a taxa do afixo por segundo", () => {
  const RATE = 0.002;
  const SECONDS = 20;
  const foe = soft();
  // (O Guerreiro fica de fora: o traço dele já o deixa de vida cheia contra este chefe.)
  for (const cls of ["cacador", "mago", "monge"] as const) {
    const base = run(dry(hero(cls)), foe, SECONDS);
    const thief = dry(withAffix(cls, "arma", "lifestealPct", RATE));
    const more = run(thief, foe, SECONDS);
    assert.ok(base.alive && more.alive, `${cls}: ninguém morre`);
    near(more.damage, base.damage, `${cls}: o dano não muda`);
    // A vida que o herói recupera sozinho não entra em `healed` (é a cura que ele dá): a prova é
    // a vida no fim.
    assert.ok(base.hpPct < 1, `${cls}: o chefe fere`);
    assert.ok(more.hpPct > base.hpPct, `${cls}: cura pelo dano`);
    // O teto: a taxa × o tempo, mais o que o balde guarda. Quem causa 2 a 8 vezes a própria vida
    // por segundo (caçador, mago) não se cura mais do que quem causa menos que a própria vida (monge).
    const gained = more.hpPct - base.hpPct;
    assert.ok(
      gained <= RATE * (SECONDS + B.cfg.gearLeech.bucketSeconds) + 1e-6,
      `${cls}: ${gained} acima da taxa`,
    );
  }
  // Com dano de sobra, o que decide é a taxa: o dobro da taxa cura o dobro.
  const base = run(dry(hero("cacador")), foe, SECONDS);
  const one = run(
    dry(withAffix("cacador", "arma", "lifestealPct", RATE)),
    foe,
    SECONDS,
  );
  const two = run(
    dry(withAffix("cacador", "arma", "lifestealPct", RATE * 2)),
    foe,
    SECONDS,
  );
  near(
    (two.hpPct - base.hpPct) / (one.hpPct - base.hpPct),
    2,
    "a taxa decide",
    0.05,
  );
});

test("Menos dano em área: o Pulso entra menor, o golpe no alvo não", () => {
  const pulse = boss({
    autoRaw: 0,
    pulse: { everySeconds: 5, raw: HIT * 0.05, magic: true },
  });
  const base = run(fighter(hero("cacador")), pulse, 30);
  const cut = run(
    fighter(withAffix("cacador", "elmo", "areaCutPct", 0.04)),
    pulse,
    30,
  );
  assert.ok(base.taken > 0, "o Pulso bate");
  near(cut.taken, base.taken * 0.96, "Pulso 4% menor", 1e-6);
  const single = soft();
  near(
    run(fighter(withAffix("cacador", "elmo", "areaCutPct", 0.04)), single, 30)
      .taken,
    run(fighter(hero("cacador")), single, 30).taken,
    "o golpe no alvo entra igual",
    1e-9,
  );
});

test("Vida ao bloquear ou esquivar: cada bloqueio cura a fração da vida", () => {
  const foe = soft();
  // Quem bloqueia e não se cura sozinho: o alquimista de escudo, sem poção.
  const base = run(dry(hero("alquimista")), foe, 30);
  const guard = dry(
    withAffix("alquimista", "secundaria", "guardHealPct", 0.01),
  );
  const more = run(guard, foe, 30);
  assert.ok(base.alive && more.alive, "ninguém morre");
  assert.ok(more.blocks > 0, "o alquimista de escudo bloqueia");
  assert.ok(base.hpPct < 1, "o chefe fere");
  assert.ok(more.hpPct > base.hpPct, "o bloqueio cura");
  assert.ok(
    (more.hpPct - base.hpPct) * guard.stats.hp <=
      (more.blocks + more.dodges) * 0.01 * guard.stats.hp + 1e-6,
    "no máximo 1% da vida por bloqueio ou esquiva",
  );
  // Quem esquiva e não bloqueia: o assassino.
  const dodger = run(
    dry(withAffix("assassino", "botas", "guardHealPct", 0.01)),
    foe,
    30,
  );
  assert.ok(dodger.dodges > 0, "o assassino esquiva");
  assert.ok(
    dodger.hpPct > run(dry(hero("assassino")), foe, 30).hpPct,
    "a esquiva cura",
  );
});

test("Ganho de recurso e Impacto: o recurso enche mais e a Postura também", () => {
  const idle = boss({ autoRaw: 0 });
  const base = run(fighter(hero("assassino")), idle);
  const more = run(
    fighter(withAffix("assassino", "elmo", "resourceGainPct", 0.06)),
    idle,
  );
  assert.ok(
    more.resource!.gained > base.resource!.gained,
    "mais recurso ganho",
  );
  const posture = boss({
    autoRaw: 0,
    hp: 1e9,
    posture: { max: 1e9, hpPerBar: 0.5 },
  });
  const b = run(fighter(hero("guerreiro")), posture);
  const m = run(
    fighter(withAffix("guerreiro", "arma", "impactPct", 0.1)),
    posture,
  );
  assert.ok((b.impact ?? 0) > 0, "o guerreiro enche a Postura");
  near(m.impact ?? 0, (b.impact ?? 0) * 1.1, "impacto 10% maior", 1e-6);
});

test("afixos de luta: a dica do item diz o que cada um faz", () => {
  const h = withAffix("guerreiro", "arma", "hitDamagePct", 0.06);
  h.equipment.arma!.affixes.push({ id: "areaCutPct", value: 0.03 });
  const lines = itemTooltip(h.equipment.arma!).affixes.map((a) => a.text);
  assert.ok(
    lines.includes(
      "Dano por acerto: +6,0% do ataque de skill a mais em cada golpe básico e de skill",
    ),
    lines.join(" | "),
  );
  assert.ok(
    lines.includes(
      "Menos dano em área: −3,0% do golpe que pega o grupo inteiro",
    ),
    lines.join(" | "),
  );
});
