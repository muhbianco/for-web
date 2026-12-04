import assert from "node:assert/strict";
import test from "node:test";

import { fight } from "../../combat/fight.ts";
import type {
  Effect,
  EnemyInput,
  FighterInput,
  SkillDef,
} from "../../combat/types.ts";
import type { FamilyId } from "../../content.ts";
import type { BalanceHero } from "../../equipment.ts";
import { heroFighter } from "../../fighter.ts";
import { balance as B } from "../../formulas.ts";
import { perkMods } from "../../items/perks.ts";
import { reference as R } from "../../reference.ts";
import { referenceSkills } from "../../sim/encounters.ts";
import { efeito, fis } from "../dsl.ts";
import { MAX_SLOTS } from "../tree.ts";
import {
  type HeroSkillsV2,
  type TrackBuild,
  emptyTrack,
  freshHeroSkillsV2,
} from "./build.ts";
import { compileBuildV2, compileSkillV2 } from "./compile.ts";
import { depois, junto, principal } from "./dsl.ts";
import { KITS_V2 } from "./index.ts";
import type { ForkPick, SkillContentV2, SkillMod } from "./schema.ts";

/**
 * A compilação da build nova com a ficha do Guerreiro (08a): o rank, cada bifurcação e cada nó de
 * trilha têm de chegar ao motor. O critério da peça: nenhuma escolha paga é inerte.
 */

const CLS = "guerreiro";
const kit = KITS_V2[CLS]!;
const L = 150;
const RANK_MULT = 1 + B.cfg.build.rankPerPoint * (B.cfg.build.rankMax - 1);
/** O que o rank dá a uma skill de apoio puro: × no valor dos buffs e debuffs dela. */
const support = (rank: number) => 1 + B.cfg.build.supportPerPoint * (rank - 1);

const content = (id: string): SkillContentV2 => {
  const s = kit.skills.find((x) => x.id === id);
  assert.ok(s, `skill ${id}`);
  return s;
};
const compiled = (
  id: string,
  rank = 1,
  forks: (ForkPick | null)[] = [],
): SkillDef => compileSkillV2(content(id), { rank, forks });
const effect = <T extends Effect["type"]>(s: SkillDef, type: T, nth = 0) => {
  const e = s.effects.filter((x) => x.type === type)[nth];
  assert.ok(e, `${s.id}: efeito ${type} #${nth}`);
  return e as Extract<Effect, { type: T }>;
};
const near = (actual: number, expected: number, what: string) =>
  assert.ok(
    Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
    `${what}: ${actual} contra ${expected}`,
  );

/** Tudo aprendido, no tier 4, com os slots dados e as trilhas dadas. */
function build(
  slots: string[],
  o: {
    rank?: number;
    forks?: Record<string, (ForkPick | null)[]>;
    tree?: Record<string, Partial<TrackBuild>>;
  } = {},
): HeroSkillsV2 {
  const hs = freshHeroSkillsV2(CLS);
  for (const s of kit.skills) hs.ranks[s.id] = o.rank ?? 1;
  const tree: HeroSkillsV2["tree"] = {};
  for (const [id, t] of Object.entries(o.tree ?? {}))
    tree[id] = { ...emptyTrack(), ...t };
  return { ...hs, tier: 4, slots, forks: o.forks ?? {}, tree };
}
const ALL = kit.skills.map((s) => s.id);
const FIRST = ALL.slice(0, MAX_SLOTS);
const LAST = ALL.slice(MAX_SLOTS);

function heroWith(family: FamilyId, shield: boolean): BalanceHero {
  const hero = structuredClone(R.referenceBalanceHero(CLS, L));
  assert.ok(hero.equipment.arma, "o guerreiro de referência tem arma");
  hero.equipment.arma.family = family;
  if (!shield) delete hero.equipment.secundaria;
  return hero;
}

// ------------------------------------------------------------------ a ficha

test("ficha: 8 skills (3 no T1, 2 no T2, 2 no T3, 1 no T4), a assinatura no T2 e 3 trilhas", () => {
  assert.equal(kit.skills.length, 8);
  const perTier = [1, 2, 3, 4].map(
    (t) => kit.skills.filter((s) => s.tier === t).length,
  );
  assert.deepEqual(perTier, [3, 2, 2, 1]);
  const signature = kit.skills.filter((s) => s.signature);
  assert.equal(signature.length, 1);
  assert.equal(signature[0]!.tier, 2);
  assert.equal(kit.tracks.length, 3);
  const ids = [
    ...kit.skills.map((s) => s.id),
    ...kit.skills.flatMap((s) => s.forks.flatMap((f) => [f.a.id, f.b.id])),
    ...kit.tracks.flatMap((t) => [
      t.id,
      ...t.fundamentals.map((n) => n.id),
      ...t.notables.map((n) => n.id),
      t.special.id,
      t.final.id,
    ]),
  ];
  assert.equal(new Set(ids).size, ids.length, "ids repetidos na ficha");
  for (const s of kit.skills) {
    assert.equal(s.cls, CLS);
    assert.equal(s.forks.length, 2);
    assert.ok(s.text.length > 0 && s.ai.length > 0, s.id);
  }
});

test("toda skill compila em qualquer rank e combinação de bifurcação", () => {
  const picks: (ForkPick | null)[] = [null, "a", "b"];
  const finite = (v: unknown, where: string): void => {
    if (typeof v === "number") assert.ok(Number.isFinite(v), where);
    else if (v && typeof v === "object")
      for (const [k, x] of Object.entries(v)) finite(x, `${where}.${k}`);
  };
  for (const s of kit.skills)
    for (const rank of [1, 4, 8, 10])
      for (const i of picks)
        for (const ii of picks) {
          const d = compiled(s.id, rank, [i, ii]);
          const where = `${s.id} r${rank} ${i}/${ii}`;
          assert.ok(d.effects.length > 0, `${where}: sem efeito`);
          assert.ok(d.cooldownMs > 0 && d.manaPct >= 0, where);
          // A aura (Hasteado) não tem prazo: a duração dela é 0 de propósito.
          finite(d, where);
        }
});

test("nenhuma opção de bifurcação é inerte, e A é diferente de B", () => {
  for (const s of kit.skills) {
    const base = JSON.stringify(compiled(s.id, 10));
    s.forks.forEach((f, i) => {
      const pick = (p: ForkPick) => {
        const forks: (ForkPick | null)[] = [null, null];
        forks[i] = p;
        return JSON.stringify(compiled(s.id, 10, forks));
      };
      const a = pick("a");
      const b = pick("b");
      assert.notEqual(a, base, `${s.id}: ${f.a.id} não muda nada`);
      assert.notEqual(b, base, `${s.id}: ${f.b.id} não muda nada`);
      assert.notEqual(a, b, `${s.id}: ${f.a.id} = ${f.b.id}`);
    });
  }
});

test("a bifurcação só entra no rank dela (4 e 8)", () => {
  const id = "golpe-provocador";
  const at = (rank: number) => compiled(id, rank, ["b", "b"]);
  assert.equal(at(3).effects.length, 2, "rank 3: nenhuma");
  assert.ok(
    at(4).effects.some((e) => e.type === "buff"),
    "rank 4: Quebra-Guarda",
  );
  assert.ok(
    at(7).effects.some((e) => e.type === "provocar"),
    "rank 7: ainda provoca",
  );
  assert.ok(
    !at(8).effects.some((e) => e.type === "provocar"),
    "rank 8: Golpe Brutal",
  );
});

// ------------------------------------------------------------------ o rank

test("rank: +6% por rank no número principal; a mana sobe 2% por rank", () => {
  const r1 = compiled("golpe-provocador", 1);
  const r10 = compiled("golpe-provocador", 10);
  near(effect(r1, "dano").parts[0]!.coef, 1.5, "rank 1");
  near(effect(r10, "dano").parts[0]!.coef, 1.5 * RANK_MULT, "rank 10");
  assert.equal(RANK_MULT, 1.54);
  near(r10.manaPct / r1.manaPct, 1 + 9 * B.cfg.build.manaPerRank, "mana");
  assert.equal(r10.ownCooldownCut, 0);
  // A provocação não escala.
  assert.equal(effect(r10, "provocar").durationMs, 4000);
  // A cura da Última Resistência escala; o buff de vida máxima, não.
  const ur = compiled("ultima-resistencia", 10);
  near(effect(ur, "cura").pctMaxHp!, 0.085 * RANK_MULT, "cura");
  assert.equal(effect(ur, "buff").value, 0.2);
  // O contra-golpe é o número principal do Contra-Golpe.
  const cg = compiled("contra-golpe", 10);
  const hook = cg.hooks!.find((h) => h.on === "contraGolpe");
  assert.ok(hook && hook.on === "contraGolpe");
  near(hook.coef, 1.2 * RANK_MULT, "contra-golpe");
});

test("rank em skill de apoio puro: +3% por rank no valor; duração e recarga ficam", () => {
  assert.equal(support(10), 1.27);
  const wall = (rank: number) => compiled("muralha-de-ferro", rank);
  near(effect(wall(10), "buff").value, 0.3 * support(10), "Muralha");
  assert.equal(effect(wall(10), "buff").durationMs, 8000);
  const banner = compiled("estandarte-de-guerra", 10);
  near(effect(banner, "buff").value, 0.08 * support(10), "Estandarte");
  // O Grito: a redução escala, a provocação (duração) não.
  const shout = compiled("grito-de-guerra", 10, ["a", null]);
  near(effect(shout, "buff").value, 0.1 * support(10), "Grito");
  near(effect(shout, "debuff").value, 0.1 * support(10), "Intimidar");
  near(
    effect(shout, "debuff").bossValue!,
    0.1 * support(10),
    "Intimidar no chefe",
  );
  assert.equal(effect(shout, "provocar").durationMs, 3000);
  for (const id of [
    "muralha-de-ferro",
    "grito-de-guerra",
    "estandarte-de-guerra",
  ]) {
    const [r1, r10] = [compiled(id, 1), compiled(id, 10)];
    assert.equal(r10.ownCooldownCut, 0, id);
    assert.equal(r10.cooldownMs, r1.cooldownMs, id);
  }
  // Em skill com número principal, o buff não escala (a vida máxima da Última Resistência).
  assert.equal(effect(compiled("ultima-resistencia", 10), "buff").value, 0.2);
  // Tudo ou Nada tira a cura: a Última Resistência vira apoio puro e os buffs dela escalam.
  const ton = compiled("ultima-resistencia", 10, [null, "b"]);
  assert.ok(!ton.effects.some((e) => e.type === "cura"));
  near(effect(ton, "buff", 0).value, 0.2 * support(10), "vida máxima");
  near(effect(ton, "buff", 1).value, 0.3 * support(10), "Tudo ou Nada");
});

// ------------------------------------------------------------------ as bifurcações, por regra

test("Golpe Brutal: +40% de dano em cima do rank e sem provocar", () => {
  const d = compiled("golpe-provocador", 10, [null, "b"]);
  near(effect(d, "dano").parts[0]!.coef, 1.5 * 1.4 * RANK_MULT, "dano");
  assert.ok(!d.effects.some((e) => e.type === "provocar"));
  assert.equal(d.resourceGain, 15);
  assert.equal(d.threatMult, 1.6);
});

test("Grito: Brado de Fúria troca a redução por Fúria; o Eco estica o que sobrou", () => {
  const brado = compiled("grito-de-guerra", 8, ["b", "a"]);
  assert.ok(!brado.effects.some((e) => e.type === "buff"));
  assert.equal(brado.resourceGain, 30);
  assert.equal(effect(brado, "provocar").durationMs, 6000);
  const eco = compiled("grito-de-guerra", 8, ["a", "a"]);
  assert.equal(effect(eco, "provocar").durationMs, 6000);
  assert.equal(effect(eco, "buff").durationMs, 9000);
  // Intimidar entrou antes do Eco e não é um dos dois efeitos da base: fica com 6 s.
  assert.equal(effect(eco, "debuff").durationMs, 6000);
  const stun = compiled("grito-de-guerra", 8, [null, "b"]);
  assert.equal(effect(stun, "atordoar").durationMs, 1500);
  assert.equal(stun.impact, 15);
});

test("Golpe Esmagador: custo, impacto, Tremor nos outros e Golpe Contínuo", () => {
  const base = compiled("golpe-esmagador", 1);
  assert.equal(base.resourceCost, 40);
  assert.equal(base.impact, 30);
  const tremor = compiled("golpe-esmagador", 10, ["a", "b"]);
  assert.equal(effect(tremor, "dano", 1).targets, "outros");
  near(
    effect(tremor, "dano", 1).parts[0]!.coef,
    0.7 * effect(tremor, "dano", 0).parts[0]!.coef,
    "Tremor: 70% do golpe, com o rank",
  );
  assert.deepEqual(tremor.resourceDump, { above: 40, perPoint: 0.01 });
  assert.equal(tremor.resourceCost, 40);
  const bleed = effect(compiled("golpe-esmagador", 10, ["b", null]), "dot");
  assert.equal(bleed.kind, "sangramento");
  near(bleed.coefPerSec, 0.3 * RANK_MULT, "Sangria com o rank");
});

test("Muralha: Muralha Viva vai para o grupo; Última Linha liga sozinha", () => {
  const viva = compiled("muralha-de-ferro", 8, ["b", "a"]);
  const buff = effect(viva, "buff");
  assert.equal(buff.target, "grupo");
  near(buff.value, 0.15 * support(8), "Muralha Viva");
  assert.equal(buff.durationMs, 11000);
  const linha = compiled("muralha-de-ferro", 8, ["a", "b"]);
  assert.deepEqual(linha.autoCast, { hpBelow: 0.3, cooldownMs: 60000 });
  assert.ok(linha.hooks!.some((h) => h.on === "reflete" && h.pct === 0.15));
});

test("Estandarte: a Bandeira dura o que o estandarte dura, aura inclusive", () => {
  const base = compiled("estandarte-de-guerra", 1);
  assert.equal(effect(base, "buff").group, "impeto");
  assert.equal(effect(base, "buff").stat, "dano");
  // Hasteado + Bandeira de Sangue: os dois sem prazo.
  const hasteado = compiled("estandarte-de-guerra", 8, ["a", "a"]);
  near(effect(hasteado, "buff", 0).value, 0.06 * support(8), "Hasteado");
  assert.equal(effect(hasteado, "buff", 0).aura, true);
  assert.equal(effect(hasteado, "buff", 1).stat, "rouboVida");
  assert.equal(effect(hasteado, "buff", 1).aura, true);
  assert.equal(effect(hasteado, "buff", 1).excludeCaster, true);
  // Toque de Carga + Bandeira de Ferro: os dois por 8 s.
  const toque = compiled("estandarte-de-guerra", 8, ["b", "b"]);
  near(effect(toque, "buff", 0).value, 0.12 * support(8), "Toque de Carga");
  assert.equal(effect(toque, "buff", 0).durationMs, 8000);
  assert.equal(effect(toque, "buff", 1).stat, "reducao");
  assert.equal(effect(toque, "buff", 1).durationMs, 8000);
  assert.equal(effect(toque, "buff", 1).aura, undefined);
  // Sem a bifurcação I, a Bandeira segue os 20 s da base.
  assert.equal(
    effect(compiled("estandarte-de-guerra", 8, [null, "a"]), "buff", 1)
      .durationMs,
    20000,
  );
});

test("Contra-Golpe: os ajustes caem no gancho e o Aparar pede duas mãos", () => {
  const hookOf = (forks: (ForkPick | null)[]) => {
    const h = compiled("contra-golpe", 8, forks).hooks![0]!;
    assert.ok(h.on === "contraGolpe");
    return h;
  };
  assert.equal(hookOf(["a", null]).stunMs, 1000);
  assert.equal(hookOf(["a", null]).impact, 8);
  assert.equal(hookOf([null, "a"]).resource, 10);
  assert.equal(hookOf([null, "b"]).all, true);
  const aparar = compiled("contra-golpe", 8, ["b", null]);
  assert.equal(effect(aparar, "buff", 0).value, 0);
  assert.equal(effect(aparar, "buff", 1).value, 0.25);
  assert.equal(effect(aparar, "buff", 1).requires, "duasMaos");
  assert.equal(effect(aparar, "buff", 1).durationMs, 6000);
});

test("Última Resistência: a Fúria Final dura o que a vida máxima dura", () => {
  const ff = compiled("ultima-resistencia", 8, ["b", "a"]);
  assert.equal(effect(ff, "buff").durationMs, 6500);
  assert.equal(effect(ff, "recurso").durationMs, 6500);
  assert.equal(effect(ff, "recurso").value, 100);
  near(effect(ff, "cura").pctMaxHp!, 0.15 * (1 + 7 * 0.06), "Segundo Fôlego");
  assert.ok(
    compiled("ultima-resistencia", 8, ["a", null]).hooks!.some(
      (h) => h.on === "recusaMorte",
    ),
  );
});

// ------------------------------------------------------------------ as trilhas

test("nenhum nó de trilha é inerte", () => {
  // Cada nó, sozinho, tem de mudar o lutador em pelo menos uma das situações: uma ou duas mãos,
  // os quatro primeiros slots ou os quatro últimos.
  const patch = (hs: HeroSkillsV2, hands: 1 | 2) =>
    JSON.stringify(compileBuildV2(kit, hs, { hands }, B));
  const cases = [FIRST, LAST].flatMap((slots) =>
    ([1, 2] as const).map((hands) => ({ slots, hands })),
  );
  const changes = (tree: Record<string, Partial<TrackBuild>>): boolean =>
    cases.some(
      ({ slots, hands }) =>
        patch(build(slots, { tree }), hands) !== patch(build(slots), hands),
    );
  for (const t of kit.tracks) {
    t.fundamentals.forEach((n, i) => {
      const f = [0, 0, 0, 0];
      f[i] = 1;
      assert.ok(changes({ [t.id]: { f } }), `${t.id}: ${n.id} não muda nada`);
    });
    t.notables.forEach((n, i) => {
      const got = [false, false, false, false];
      got[i] = true;
      assert.ok(
        changes({ [t.id]: { n: got } }),
        `${t.id}: ${n.id} não muda nada`,
      );
    });
    assert.ok(changes({ [t.id]: { s: true } }), `${t.id}: ${t.special.id}`);
    assert.ok(changes({ [t.id]: { final: true } }), `${t.id}: ${t.final.id}`);
  }
});

test("Bastião: os fundamentais somam por rank e os notáveis ligam a regra", () => {
  const p = compileBuildV2(
    kit,
    build(FIRST, {
      tree: {
        bastiao: {
          f: [5, 5, 5, 5],
          n: [true, true, true, true],
          s: true,
          final: true,
        },
      },
    }),
    { hands: 1 },
    B,
  );
  near(p.blockBonus, 0.1, "bloqueio");
  near(p.mult.hp, 1.15, "vida");
  near(p.mult.threat, 1.2, "ameaça");
  near(p.mult.def, 1.1, "DEF");
  near(p.damageMult, 0.8, "o preço da Fortaleza");
  assert.deepEqual(p.talents, {
    blockReduce: 0.75,
    heavyCut: { skill: "muralha-de-ferro", pct: 0.15 },
    tauntShield: 0.15,
    blockMagic: true,
    lastWall: { value: 0.3, seconds: 4 },
  });
  assert.deepEqual(
    p.resource!.gain.find((g) => g.on === "bloqueio"),
    { on: "bloqueio", value: 8 },
  );
});

test("Berserker: duas mãos, Fúria e o preço do Sem Escudo, Sem Medo", () => {
  const tree = {
    berserker: {
      f: [5, 5, 5, 5],
      n: [true, true, true, true],
      s: true,
      final: true,
    },
  };
  const two = compileBuildV2(kit, build(FIRST, { tree }), { hands: 2 }, B);
  near(two.damageBonus, 0.1, "dano com duas mãos");
  assert.equal(two.damageMult, 1);
  near(two.lifesteal, 0.03, "roubo de vida");
  near(two.mult.attackSpeed, 1.1, "velocidade de ataque");
  near(two.resource!.gainMult!, 1.25, "Fúria ganha");
  assert.equal(two.resource!.gain.find((g) => g.on === "sofrido")!.value, 2);
  assert.deepEqual(
    two.resource!.states!.map((s) => s.id),
    ["enfurecido", "sede-insaciavel"],
  );
  assert.equal(two.reach, 0.4);
  assert.equal(two.noShield, true);
  assert.deepEqual(two.talents, {
    vsBleedOrVulnerable: 0.15,
    missingHp: { perPct: 0.005, cap: 0.4 },
    allyHealCut: 0.3,
    frenzy: { seconds: 8, lockHits: 10 },
  });
  // Com arma de uma mão, o que é de duas mãos não entra.
  const one = compileBuildV2(kit, build(FIRST, { tree }), { hands: 1 }, B);
  assert.equal(one.damageBonus, 0);
  assert.equal(one.reach, 0);
  // O conteúdo não é tocado: a Fúria da ficha segue com o ganho da base.
  assert.equal(kit.resource!.gain.find((g) => g.on === "sofrido")!.value, 1);
  assert.equal(kit.resource!.gainMult, undefined);
});

test("Senhor da Guerra: os nós mexem no Grito e no Estandarte", () => {
  const slots = ["grito-de-guerra", "estandarte-de-guerra", "muralha-de-ferro"];
  const of = (tree: Partial<TrackBuild>, forks = {}) => {
    const p = compileBuildV2(
      kit,
      build(slots, { tree: { "senhor-da-guerra": tree }, forks, rank: 8 }),
      { hands: 1 },
      B,
    );
    return { p, grito: p.skills[0]!, banner: p.skills[1]!, wall: p.skills[2]! };
  };
  const base = of({});
  // Fundamentais: +20% de duração nos dois, −7,5% de recarga no Grito, vida e impacto.
  const f = of({ f: [5, 5, 5, 5] });
  near(effect(f.grito, "provocar").durationMs, 3000 * 1.2, "provocação");
  near(effect(f.banner, "buff").durationMs, 20000 * 1.2, "estandarte");
  assert.deepEqual(f.wall, base.wall, "a Muralha não é grito");
  near(f.grito.ownCooldownCut! - base.grito.ownCooldownCut!, 0.075, "recarga");
  assert.equal(f.banner.ownCooldownCut, base.banner.ownCooldownCut);
  near(f.p.mult.hp, 1.1, "vida");
  near(f.p.talents!.impact!, 0.15, "impacto");
  // Notáveis.
  const n = of({ n: [true, true, true, true] });
  const mana = n.grito.effects.find(
    (e) => e.type === "buff" && e.stat === "regenManaPct",
  );
  assert.ok(mana && mana.type === "buff" && mana.excludeCaster === true);
  near(n.p.talents!.impact!, 0.4, "Quebra-Linhas");
  assert.equal(n.p.talents!.breakCrit, 0.06);
  assert.equal(n.banner.cooldownMs, 20000, "Porta-Estandarte");
  assert.equal(n.banner.baseCooldownMs, 20000);
  assert.equal(n.banner.ownCooldownCut, 0);
  // Com os fundamentais, a recarga acompanha a duração esticada.
  near(
    of({ f: [5, 0, 0, 0], n: [false, false, true, false] }).banner.cooldownMs,
    24000,
    "24 s",
  );
  // Com o Hasteado (aura), o Porta-Estandarte não tem o que igualar.
  const aura = of(
    { n: [false, false, true, false] },
    { "estandarte-de-guerra": ["a", null] },
  );
  assert.equal(aura.banner.cooldownMs, 24000);
  // General: +50% nos aliados e nada no próprio guerreiro.
  const g = of({ s: true }, { "estandarte-de-guerra": [null, "a"] });
  const [imp, steal] = [
    effect(g.banner, "buff", 0),
    effect(g.banner, "buff", 1),
  ];
  near(imp.value, 0.08 * 1.5 * support(8), "Ímpeto com o General");
  assert.equal(imp.excludeCaster, true);
  near(
    steal.value,
    0.03 * 1.5 * support(8),
    "Bandeira de Sangue com o General",
  );
  assert.ok(
    !g.grito.effects.some((e) => e.type === "buff" && e.target === "proprio"),
    "o Grito deixa de proteger o guerreiro",
  );
  assert.deepEqual(g.wall, base.wall);
  assert.equal(of({ final: true }).p.talents!.breakReset, true);
});

// ------------------------------------------------------------------ lendários

test("os perks de lendário do Guerreiro mudam a skill na build nova, todas as 8", () => {
  for (const s of kit.skills) {
    const mods = perkMods({ skill: s.id, value: 0.1, v: 2 });
    assert.ok(mods.length > 0, `${s.id} sem perk`);
    const plain = compileSkillV2(s, { rank: 5 });
    const perk = compileSkillV2(s, { rank: 5 }, { extra: mods });
    assert.notDeepEqual(perk, plain, `o perk de ${s.id} não muda nada`);
  }
});

test("`principal` entra junto com o rank; `depois` entra com o número que diz", () => {
  const withMods = (
    id: string,
    rank: number,
    extra: SkillMod[],
    forks: (ForkPick | null)[] = [],
  ) => compileSkillV2(content(id), { rank, forks }, { extra });
  // Número principal: o dano do Golpe Esmagador, e o DoT que a Sangria põe nele.
  for (const rank of [1, 10]) {
    const a = compiled("golpe-esmagador", rank, [null, null]);
    const b = withMods("golpe-esmagador", rank, [principal(0.1)]);
    near(
      effect(b, "dano").parts[0]!.coef,
      effect(a, "dano").parts[0]!.coef * 1.1,
      `dano no rank ${rank}`,
    );
  }
  near(
    effect(withMods("golpe-esmagador", 10, [principal(0.1)], ["b"]), "dot")
      .coefPerSec,
    effect(compiled("golpe-esmagador", 10, ["b"]), "dot").coefPerSec * 1.1,
    "o DoT da Sangria",
  );
  // Apoio puro: o valor do buff (e o rank segue na taxa de apoio).
  near(
    effect(withMods("muralha-de-ferro", 10, [principal(0.1)]), "buff").value,
    0.3 * support(10) * 1.1,
    "a Muralha",
  );
  // `depois`: o efeito a mais não cresce com o rank nem com o `principal`.
  const late = depois(
    efeito(
      { type: "dano", parts: [fis(0)], targets: "area" },
      ["parts.0.coef"],
      0.5,
    ),
  );
  const hit = withMods("golpe-esmagador", 10, [principal(0.1), late]);
  near(effect(hit, "dano", 1).parts[0]!.coef, 0.5, "o dano de depois");
  near(effect(hit, "dano", 0).parts[0]!.coef, 2.2 * RANK_MULT * 1.1, "o golpe");
  // `depois` com `junto`: pega a duração e a aura do efeito já pronto (o Hasteado é aura).
  const follow = depois(
    junto(0, {
      type: "buff",
      target: "proprio",
      stat: "dano",
      value: 0.05,
      durationMs: 0,
    }),
  );
  const flag = withMods("estandarte-de-guerra", 10, [follow]);
  const own = flag.effects.find(
    (e) => e.type === "buff" && e.target === "proprio",
  );
  assert.ok(own && own.type === "buff");
  near(own.value, 0.05, "o buff de depois");
  assert.equal(own.durationMs, effect(flag, "buff").durationMs);
  const aura = withMods("estandarte-de-guerra", 10, [follow], ["a"]).effects.find(
    (e) => e.type === "buff" && e.target === "proprio",
  );
  assert.ok(aura && aura.type === "buff" && aura.aura === true);
});

// ------------------------------------------------------------------ na luta

const foe = (extra: Partial<EnemyInput> = {}): EnemyInput => ({
  archetype: "chefe",
  level: L,
  hp: 1e12,
  autoRaw: 900,
  attacksPerSecond: 1,
  ...extra,
});
const run = (f: FighterInput, enemies: EnemyInput[] = [foe()]) =>
  fight([f], enemies, { maxSeconds: 60, mode: "esperado", record: true });

test("o lutador da build nova leva a Fúria, os nós e as skills dos slots", () => {
  const hs = build(
    ["golpe-provocador", "golpe-esmagador", "muralha-de-ferro"],
    {
      rank: 10,
      tree: { bastiao: { f: [5, 5, 5, 5], n: [true, false, false, false] } },
    },
  );
  const plain = heroFighter(heroWith("espada", true), build([]));
  const f = heroFighter(heroWith("espada", true), hs);
  assert.deepEqual(
    f.skills.map((s) => s.id),
    hs.slots,
  );
  assert.equal(f.resource?.id, "furia");
  assert.equal(f.resource && "name" in f.resource, false, "o nome é da tela");
  assert.equal(f.talents?.blockReduce, 0.75);
  assert.equal(f.hands, 1);
  assert.equal(f.stats.hp, Math.round(plain.stats.hp * 1.15));
  near(f.stats.def, plain.stats.def * 1.1, "DEF");
  near(f.stats.threat, plain.stats.threat * 1.2, "ameaça");
  near(f.blockBonus!, 0.1, "bloqueio");
  near(f.lifesteal!, 0.06, "a Sede de Batalha é o traço da classe");
  assert.equal(f.damageMult, undefined);
});

test("Sem Escudo, Sem Medo tira o escudo da conta; Golpes Largos pede duas mãos", () => {
  const tree = { berserker: { n: [false, false, true, false], s: true } };
  const shielded = heroFighter(heroWith("espada", true), build(FIRST));
  const bare = heroFighter(heroWith("espada", true), build(FIRST, { tree }));
  assert.ok(shielded.stats.block > 0, "com escudo há bloqueio");
  assert.equal(bare.stats.block, 0);
  assert.ok(bare.stats.def < shielded.stats.def);
  assert.equal(bare.weapon?.reach, undefined, "espada é de uma mão");
  const axe = heroFighter(heroWith("machado", false), build(FIRST, { tree }));
  assert.equal(axe.weapon?.reach, 0.4);
  assert.equal(axe.hands, 2);
  // A lança já tem alcance próprio: vale o maior.
  const spear = heroFighter(heroWith("lanca", false), build(FIRST, { tree }));
  assert.ok((spear.weapon?.reach ?? 0) >= 0.4);
});

test("na luta: a Fúria enche, o Golpe Esmagador gasta e o quadro mostra", () => {
  const hs = build(["golpe-esmagador", "golpe-provocador"], { rank: 10 });
  const r = run(heroFighter(heroWith("espada", true), hs));
  const h = r.heroes[0]!;
  assert.ok(h.resource, "o resultado traz o recurso");
  assert.ok(h.resource.gained > 100, `Fúria ganha: ${h.resource.gained}`);
  assert.ok(h.resource.spent >= 80, `Fúria gasta: ${h.resource.spent}`);
  assert.ok((h.casts["golpe-esmagador"] ?? 0) >= 2);
  assert.ok((h.casts["golpe-provocador"] ?? 0) >= 2);
  assert.ok(
    r.frames!.some((fr) => (fr.r?.[0] ?? -1) > 0),
    "o quadro leva a Fúria",
  );
  // Com o Golpe Contínuo o gasto é a Fúria toda.
  const dump = run(
    heroFighter(
      heroWith("espada", true),
      build(["golpe-esmagador"], {
        rank: 10,
        forks: { "golpe-esmagador": [null, "b"] },
      }),
    ),
  );
  assert.ok(dump.heroes[0]!.resource!.spent > 0);
});

test("a build antiga segue igual: o lutador de referência não ganha campo novo", () => {
  const ref = R.referenceHero(CLS, L);
  const f = heroFighter(
    heroWith("espada", true),
    referenceSkills(CLS, ref.tier, ref.job, false),
  );
  for (const k of [
    "resource",
    "talents",
    "hands",
    "damageMult",
    "damageBonus",
  ] as const)
    assert.equal(f[k], undefined, k);
});

test("build nova em classe que ainda não virou é erro de programação", () => {
  // Com as sete classes na build nova (Fase 3, peças 9 a 11), o teste tira o kit de uma classe
  // e devolve no fim.
  const kit = KITS_V2.cacador;
  delete KITS_V2.cacador;
  try {
    const hero = structuredClone(R.referenceBalanceHero("cacador", L));
    assert.throws(
      () => heroFighter(hero, freshHeroSkillsV2("cacador")),
      /sem kit/,
    );
  } finally {
    if (kit) KITS_V2.cacador = kit;
  }
});
