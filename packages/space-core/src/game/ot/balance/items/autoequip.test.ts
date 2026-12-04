import assert from "node:assert/strict";
import test from "node:test";

import { CLASS_IDS, CLASSES } from "../content.ts";
import type { BalanceHero, ItemInstance } from "../equipment.ts";
import { balance as B } from "../formulas.ts";
import { reference as R } from "../reference.ts";
import { referenceBuild } from "../sim/referenceBuild.ts";
import { buildGoal, mainTrackV2 } from "../skills/v2/build.ts";
import { KITS_V2 } from "../skills/v2/index.ts";
import { BUILD_GOALS } from "../skills/v2/schema.ts";
import {
  AUTO_SLOTS,
  autoEquip,
  createProof,
  goalMeasures,
  goalScore,
} from "./autoequip.ts";
import { JOB_XP_PERK, perkPool, PERKS } from "./perks.ts";

// O "escolher o melhor sozinho" pelo objetivo da build (D112).

const proof = createProof(B, R);
const build = (cls: Parameters<typeof referenceBuild>[0], plan: string) =>
  referenceBuild(cls, 150, { plan }, B, R, {});
/** O herói com o item no espaço. */
const wear = (
  hero: BalanceHero,
  slot: string,
  item: ItemInstance,
): BalanceHero => ({
  ...hero,
  equipment: { ...hero.equipment, [slot]: item } as BalanceHero["equipment"],
});
/** A peça do espaço sem afixo nenhum (o ponto de partida) e a mesma com um afixo. */
function piece(hero: BalanceHero, slot: "armadura" | "anel" | "colar") {
  const it = hero.equipment[slot]!;
  const bare = { ...it, affixes: [] } as ItemInstance;
  const start = wear(hero, slot, bare);
  const having = (id: string, value: number) =>
    ({ ...it, affixes: [{ id, value }] }) as ItemInstance;
  return { start, having };
}

test("objetivo: toda trilha tem o seu, e os pesos de cada objetivo somam 1", () => {
  let tracks = 0;
  for (const cls of CLASS_IDS)
    for (const t of KITS_V2[cls]?.tracks ?? []) {
      assert.ok(BUILD_GOALS.includes(t.goal), `${cls}/${t.id}`);
      tracks++;
    }
  assert.equal(tracks, 27);
  for (const g of BUILD_GOALS) {
    const w = B.cfg.autoEquip.goals[g];
    const sum = w.dano + w.aguentar + w.ameaca + w.cura + w.impacto;
    assert.ok(Math.abs(sum - 1) < 1e-9, `${g} soma ${sum}`);
  }
  // Só o objetivo de curar paga a segunda luta.
  for (const g of BUILD_GOALS)
    assert.equal(B.cfg.autoEquip.goals[g].cura > 0, g === "curar");
});

test("objetivo: vem da trilha principal, a escolha do jogador passa na frente, e sem trilha é o papel", () => {
  const b = build("guerreiro", "berserker-solo");
  assert.equal(CLASSES.guerreiro.role, "tanque");
  assert.equal(mainTrackV2("guerreiro", b.skills)?.id, "berserker");
  const fromTrack = buildGoal("guerreiro", b.skills);
  assert.equal(fromTrack.goal, "dano");
  assert.equal(fromTrack.from, "trilha");
  assert.equal(fromTrack.track?.id, "berserker");

  const chosen = buildGoal("guerreiro", { ...b.skills, goal: "aguentar" });
  assert.deepEqual(chosen, { goal: "aguentar", from: "jogador" });

  const empty = buildGoal("guerreiro", { ...b.skills, tree: {} });
  assert.deepEqual(empty, { goal: "aguentar", from: "classe" });
  assert.equal(buildGoal("padre", { ...b.skills, tree: {} }).goal, "curar");
  assert.equal(buildGoal("mago", { ...b.skills, tree: {} }).goal, "dano");
});

test("auto-equipar: a build decide. O Berserker pega a armadura de ataque, o Bastião a de vida", () => {
  const berserker = build("guerreiro", "berserker-solo");
  const p = piece(berserker.hero, "armadura");
  const attack = p.having("FOR", 30);
  const life = p.having("VIT", 30);
  const r = autoEquip(p.start, berserker.skills, [attack, life]);
  assert.equal(r.goal, "dano");
  assert.equal(r.equipment.armadura, attack, "o Berserker ficou com a de vida");

  const bastion = build("guerreiro", "bastiao-de-masmorra");
  const q = piece(bastion.hero, "armadura");
  const attack2 = q.having("FOR", 30);
  const life2 = q.having("VIT", 30);
  const t = autoEquip(q.start, bastion.skills, [attack2, life2]);
  assert.equal(t.goal, "aguentar");
  assert.equal(t.equipment.armadura, life2, "o Bastião ficou com a de ataque");

  // O jogador manda: o mesmo Berserker com o objetivo de aguentar pega a de vida.
  const told = autoEquip(p.start, { ...berserker.skills, goal: "aguentar" }, [
    attack,
    life,
  ]);
  assert.equal(told.goal, "aguentar");
  assert.equal(told.equipment.armadura, life);
});

test("auto-equipar: quem busca dano também veste defesa quando ela é o que há de melhor", () => {
  // Com o chefe parado da conta antiga a peça de vida valia zero para o mago e nunca entrava.
  const mage = build("mago", "arcanista");
  const p = piece(mage.hero, "armadura");
  const life = p.having("VIT", 30);
  const r = autoEquip(p.start, mage.skills, [life]);
  assert.equal(r.goal, "dano");
  assert.equal(r.equipment.armadura, life);
});

test("luta de prova: enxerga DEF mágica, esquiva, resistência a efeitos, bloqueio da espada e o martelo", () => {
  const tank = build("guerreiro", "bastiao-de-masmorra");
  const measure = (hero: BalanceHero) =>
    goalMeasures(hero, tank.skills, "aguentar", proof);
  const ring = piece(tank.hero, "anel");
  const base = measure(ring.start);
  const wearing = (it: ItemInstance) => measure(wear(ring.start, "anel", it));
  assert.ok(
    wearing(ring.having("effectResPct", 0.12)).aguentar > base.aguentar,
  );
  assert.ok(wearing(ring.having("flee", 30)).aguentar > base.aguentar);
  const armor = piece(tank.hero, "armadura");
  const baseA = measure(armor.start);
  const magic = measure(
    wear(armor.start, "armadura", armor.having("mdefPct", 0.1)),
  );
  assert.ok(magic.aguentar > baseA.aguentar);

  // A identidade da arma: a espada apara (aguenta mais), o martelo pesa na Postura.
  const sword = tank.hero.equipment.arma!;
  assert.equal(sword.family, "espada");
  const now = measure(tank.hero);
  const hammer = measure({
    ...tank.hero,
    equipment: {
      ...tank.hero.equipment,
      arma: { ...sword, family: "martelo" },
    },
  });
  assert.ok(now.aguentar > hammer.aguentar, "a espada não aguentou mais");
  assert.ok(
    hammer.impacto > 1.5 * now.impacto,
    "o martelo não pesou na Postura",
  );
  // Por isso o tanque fica com a espada, e quem quer abrir a janela troca pelo martelo.
  const same: ItemInstance = { ...sword, family: "martelo" };
  assert.equal(autoEquip(tank.hero, tank.skills, [same]).changes.length, 0);
  const breaker = autoEquip(tank.hero, { ...tank.skills, goal: "quebrar" }, [
    same,
  ]);
  assert.equal(breaker.equipment.arma, same);
});

test("auto-equipar: colar e anel entram na conta", () => {
  assert.ok(AUTO_SLOTS.includes("colar") && AUTO_SLOTS.includes("anel"));
  const priest = build("padre", "luz-de-masmorra");
  const p = piece(priest.hero, "colar");
  const heal = p.having("healPct", 0.1);
  const r = autoEquip(p.start, priest.skills, [heal]);
  assert.equal(r.goal, "curar");
  assert.equal(r.equipment.colar, heal);
});

test("medida de cura: sobe com a cura do item; na classe que arremessa é o dano", () => {
  const priest = build("padre", "luz-de-masmorra");
  const p = piece(priest.hero, "colar");
  const base = goalMeasures(p.start, priest.skills, "curar", proof);
  assert.ok(base.cura > 0);
  const better = goalMeasures(
    wear(p.start, "colar", p.having("healPct", 0.1)),
    priest.skills,
    "curar",
    proof,
  );
  assert.ok(better.cura > base.cura * 1.02, `${better.cura} / ${base.cura}`);
  // Fora do objetivo de curar a segunda luta não roda.
  assert.equal(goalMeasures(p.start, priest.skills, "dano", proof).cura, 0);

  const alch = build("alquimista", "boticario");
  assert.equal(buildGoal("alquimista", alch.skills).goal, "curar");
  const m = goalMeasures(alch.hero, alch.skills, "curar", proof);
  assert.equal(m.cura, m.dano);
});

test("luta de prova: nenhuma build de referência cai, e o herói sem equipamento não quebra a conta", () => {
  for (const cls of CLASS_IDS)
    for (const role of ["grupo", "solo"] as const) {
      const b = referenceBuild(cls, 150, role, B, R, {});
      const goal = buildGoal(cls, b.skills).goal;
      const m = goalMeasures(b.hero, b.skills, goal, proof);
      // Quem fica de pé os 30 s tem `aguentar` acima deles.
      assert.ok(
        m.aguentar > B.cfg.autoEquip.seconds,
        `${cls} ${role} caiu na luta de prova (${m.aguentar.toFixed(1)} s)`,
      );
      assert.ok(m.dano > 0, `${cls} ${role} sem dano`);
    }
  const tank = build("guerreiro", "bastiao-de-masmorra");
  const naked: BalanceHero = { ...tank.hero, equipment: {} };
  const m = goalMeasures(naked, tank.skills, "aguentar", proof);
  for (const v of Object.values(m)) assert.ok(Number.isFinite(v) && v >= 0);
  assert.equal(goalScore("aguentar", m, m), 1);
  // E veste o que tiver.
  const all = Object.values(tank.hero.equipment) as ItemInstance[];
  const dressed = autoEquip(naked, tank.skills, all);
  assert.equal(dressed.changes.length, all.length);
});

test("auto-equipar: o Lendário com perk que a luta de prova não mede só sai com confirmação", () => {
  const b = build("guerreiro", "berserker-solo");
  const helm = { ...b.hero.equipment.elmo!, affixes: [], refine: 0 };
  const legendary = (skill: string, value: number): ItemInstance =>
    ({
      ...helm,
      rarity: "lendario",
      perks: [{ skill, value, v: 2 }],
    }) as ItemInstance;
  const stronger = (it: ItemInstance): ItemInstance =>
    ({ ...it, affixes: [{ id: "FOR", value: 30 }] }) as ItemInstance;

  // O XP de job não aparece em luta nenhuma: o elmo melhor espera o ok do jogador.
  const crown = legendary(JOB_XP_PERK, 0.05);
  const held = autoEquip(wear(b.hero, "elmo", crown), b.skills, [
    stronger(helm as ItemInstance),
  ]);
  assert.equal(held.changes.length, 0);
  assert.deepEqual(
    held.needsConfirmation.map((x) => [x.slot, x.why]),
    [["elmo", "perk"]],
  );

  // O perk que a luta mede já está na nota: o Lendário que perde sai sem pergunta.
  const start = wear(b.hero, "elmo", helm as ItemInstance);
  const base = goalMeasures(start, b.skills, "dano", proof);
  const seen = perkPool("guerreiro")
    .map((skill) => legendary(skill, PERKS[skill]!.max))
    .find(
      (it) =>
        goalScore(
          "dano",
          goalMeasures(wear(b.hero, "elmo", it), b.skills, "dano", proof),
          base,
        ) > 1.001,
    );
  assert.ok(seen, "nenhum perk do guerreiro apareceu na luta de prova");
  const better = stronger(seen);
  const swapped = autoEquip(wear(b.hero, "elmo", seen), b.skills, [better]);
  assert.equal(swapped.needsConfirmation.length, 0);
  assert.equal(swapped.equipment.elmo, better);

  // O +7 segue pedindo o ok, com o motivo dele.
  const refined = { ...helm, refine: 7 } as ItemInstance;
  const kept = autoEquip(wear(b.hero, "elmo", refined), b.skills, [
    { ...stronger(helm as ItemInstance), refine: 7 } as ItemInstance,
  ]);
  assert.deepEqual(
    kept.needsConfirmation.map((x) => x.why),
    ["refino"],
  );
});

test("auto-equipar: por espaço só entram os de maior nível de item (o teto do custo)", () => {
  const max = B.cfg.autoEquip.maxPerSlot;
  const hunter = build("cacador", "batedor");
  const p = piece(hunter.hero, "anel");
  const ring = p.start.equipment.anel!;
  // O melhor anel é o de menor nível de item: com a fila cheia de anéis mais altos ele nem é olhado.
  const best: ItemInstance = {
    ...ring,
    ilvl: ring.ilvl - 1,
    affixes: [{ id: "DES", value: 40 }],
  };
  const plain = (n: number): ItemInstance[] =>
    Array.from({ length: n }, () => ({ ...ring, affixes: [] }));
  assert.equal(
    autoEquip(p.start, hunter.skills, [best, ...plain(max - 1)]).equipment.anel,
    best,
  );
  assert.equal(
    autoEquip(p.start, hunter.skills, [best, ...plain(max)]).changes.length,
    0,
    "olhou mais candidatos que o teto",
  );
});
