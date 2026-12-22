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
  // Por isso o tanque fica com a espada, e quem quer abrir a janela troca pelo martelo: de duas
  // mãos, ele tira o escudo, e por isso a troca espera o ok do jogador (D117).
  const same: ItemInstance = { ...sword, family: "martelo" };
  const stays = autoEquip(tank.hero, tank.skills, [same]);
  assert.equal(stays.changes.length, 0);
  assert.equal(stays.needsConfirmation.length, 0);
  const breaker = autoEquip(tank.hero, { ...tank.skills, goal: "quebrar" }, [
    same,
  ]);
  assert.equal(breaker.equipment.arma, sword);
  assert.deepEqual(
    breaker.needsConfirmation.map((x) => [x.candidate, x.why]),
    [[same, "empunhadura"]],
  );
  // Sem o escudo no braço a mesma troca sai sozinha.
  const bare = { ...tank.hero, equipment: { ...tank.hero.equipment } };
  delete (bare.equipment as { secundaria?: ItemInstance }).secundaria;
  const free = autoEquip(bare, { ...tank.skills, goal: "quebrar" }, [same]);
  assert.equal(free.equipment.arma, same);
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

  // O +14 segue pedindo o ok, com o motivo dele.
  const refined = { ...helm, refine: 14 } as ItemInstance;
  const kept = autoEquip(wear(b.hero, "elmo", refined), b.skills, [
    { ...stronger(helm as ItemInstance), refine: 14 } as ItemInstance,
  ]);
  assert.deepEqual(
    kept.needsConfirmation.map((x) => x.why),
    ["refino"],
  );
});

test("auto-equipar: a arma que tiraria a mão secundária vestida só entra com confirmação (D117)", () => {
  // O tanque com espada e escudo de 10 níveis atrás acha um martelo de duas mãos do nível dele. A
  // ameaça pesa 30% no objetivo de aguentar e o martelo passava na nota: o tanque ficava sem escudo.
  const b = referenceBuild(
    "guerreiro",
    20,
    { plan: "bastiao-de-masmorra" },
    B,
    R,
    {},
  );
  assert.equal(buildGoal("guerreiro", b.skills).goal, "aguentar");
  const gear = (
    level: number,
    weapon: "espada" | "martelo",
    offhand: "escudo" | null,
  ) =>
    R.referenceBalanceHero("guerreiro", level, { weapon, offhand }).equipment;
  const old = gear(10, "espada", "escudo");
  const hero = wear(
    wear(b.hero, "arma", old.arma!),
    "secundaria",
    old.secundaria!,
  );
  const hammer = gear(20, "martelo", null).arma!;
  const sword = gear(20, "espada", "escudo").arma!;

  // Só o martelo na mochila: nada troca sozinho, e ele espera o ok com o motivo da empunhadura.
  const held = autoEquip(hero, b.skills, [hammer]);
  assert.equal(held.changes.length, 0);
  assert.equal(held.equipment.secundaria, old.secundaria);
  assert.deepEqual(
    held.needsConfirmation.map((x) => [x.slot, x.why, x.candidate]),
    [["arma", "empunhadura", hammer]],
  );

  // Com uma espada nova junto: entra a espada, que mantém o escudo; no máximo um pedido na arma.
  const both = autoEquip(hero, b.skills, [hammer, sword]);
  assert.equal(both.equipment.arma, sword);
  assert.equal(both.equipment.secundaria, old.secundaria);
  assert.ok(
    both.needsConfirmation.filter((x) => x.slot === "arma").length <= 1,
  );
  assert.ok(both.needsConfirmation.every((x) => x.candidate !== sword));

  // Sem nada na mão secundária não há empunhadura a guardar: o martelo entra sozinho.
  const free = { ...hero, equipment: { ...hero.equipment } } as BalanceHero;
  delete (free.equipment as { secundaria?: ItemInstance }).secundaria;
  const taken = autoEquip(free, b.skills, [hammer]);
  assert.equal(taken.equipment.arma, hammer);
  assert.equal(taken.needsConfirmation.length, 0);

  // A regra vale em todo nível: com 30 níveis de item de diferença a lança também passava na nota.
  const late = referenceBuild(
    "guerreiro",
    100,
    { plan: "bastiao-de-masmorra" },
    B,
    R,
    {},
  );
  const past = R.referenceBalanceHero("guerreiro", 70, {
    weapon: "espada",
    offhand: "escudo",
  }).equipment;
  const lance = R.referenceBalanceHero("guerreiro", 100, {
    weapon: "lanca",
    offhand: null,
  }).equipment.arma!;
  const kept = autoEquip(
    wear(wear(late.hero, "arma", past.arma!), "secundaria", past.secundaria!),
    late.skills,
    [lance],
  );
  assert.equal(kept.equipment.secundaria, past.secundaria);
  assert.deepEqual(
    kept.needsConfirmation.map((x) => x.why),
    ["empunhadura"],
  );
});

test("auto-equipar: a arma é medida junto com a mão secundária da mochila que combina com ela (D119)", () => {
  // O tanque de lança de duas mãos tem espada e escudo do nível dele na mochila. A espada sozinha
  // perde da lança e o escudo não vai com a lança: olhando um espaço de cada vez, nada trocava.
  const b = referenceBuild(
    "guerreiro",
    60,
    { plan: "bastiao-de-masmorra" },
    B,
    R,
    {},
  );
  const gear = (
    cls: "guerreiro" | "cacador",
    level: number,
    weapon: "espada" | "lanca" | "arco" | "adaga",
    offhand: "escudo" | "aljava" | null,
  ) => R.referenceBalanceHero(cls, level, { weapon, offhand }).equipment;
  const lance = gear("guerreiro", 60, "lanca", null).arma!;
  const set = gear("guerreiro", 60, "espada", "escudo");
  const sword = set.arma!;
  const shield = set.secundaria!;
  const hero = wear(b.hero, "arma", lance);
  delete (hero.equipment as { secundaria?: ItemInstance }).secundaria;

  const base = goalMeasures(hero, b.skills, "aguentar", proof);
  const score = (h: BalanceHero) =>
    goalScore("aguentar", goalMeasures(h, b.skills, "aguentar", proof), base);
  const armed = wear(hero, "arma", sword);
  assert.ok(score(armed) <= 1, `a espada sozinha: ${score(armed)}`);
  assert.ok(
    score(wear(armed, "secundaria", shield)) > 1.05,
    `a espada com o escudo: ${score(wear(armed, "secundaria", shield))}`,
  );

  // Só a espada: nada. Com o escudo junto: entram os dois, sem pedir o ok (nada sai do corpo além
  // da arma, e o objetivo da build é aguentar).
  assert.equal(autoEquip(hero, b.skills, [sword]).changes.length, 0);
  const r = autoEquip(hero, b.skills, [sword, shield]);
  assert.equal(r.equipment.arma, sword);
  assert.equal(r.equipment.secundaria, shield);
  assert.deepEqual(
    r.changes.map((c) => [c.slot, c.from, c.to]),
    [
      ["arma", lance, sword],
      ["secundaria", null, shield],
    ],
  );
  assert.equal(r.needsConfirmation.length, 0);

  // O par é da build: quem busca dano fica com a lança.
  const striker = autoEquip(hero, { ...b.skills, goal: "dano" }, [
    sword,
    shield,
  ]);
  assert.equal(striker.equipment.arma, lance);
  assert.equal(striker.changes.length, 0);

  // O par entra com um dos escudos de maior nível de item; o espaço da mão secundária escolhe
  // depois entre todos, e a troca aparece uma vez só.
  const plain: ItemInstance[] = Array.from(
    { length: B.cfg.autoEquip.pair.offhands },
    () => ({ ...shield, affixes: [] }),
  );
  const strong: ItemInstance = {
    ...shield,
    ilvl: shield.ilvl - 1,
    affixes: [{ id: "VIT", value: 80 }],
  };
  const many = autoEquip(hero, b.skills, [sword, ...plain, strong]);
  assert.equal(many.equipment.arma, sword);
  assert.equal(many.equipment.secundaria, strong);
  assert.deepEqual(
    many.changes.map((c) => [c.slot, c.from, c.to]),
    [
      ["arma", lance, sword],
      ["secundaria", null, strong],
    ],
  );

  // A arma que tira a mão secundária vestida segue esperando o ok (D117), agora medida com o par:
  // o caçador de arco e aljava 20 níveis de item atrás, com adaga e escudo do nível dele na mochila.
  const hb = referenceBuild(
    "cacador",
    40,
    { plan: "armadilheiro-solo" },
    B,
    R,
    {},
  );
  const old = gear("cacador", 20, "arco", "aljava");
  const fresh = gear("cacador", 40, "adaga", "escudo");
  const hunter = wear(
    wear(hb.hero, "arma", old.arma!),
    "secundaria",
    old.secundaria!,
  );
  const asked = autoEquip(hunter, hb.skills, [fresh.arma!, fresh.secundaria!]);
  assert.equal(asked.equipment.arma, old.arma);
  assert.equal(asked.equipment.secundaria, old.secundaria);
  assert.equal(asked.changes.length, 0);
  assert.deepEqual(
    asked.needsConfirmation.map((x) => [x.slot, x.why, x.candidate, x.partner]),
    [["arma", "empunhadura", fresh.arma, fresh.secundaria]],
  );
  // Quem já aceitou mudar a empunhadura (a jornada sozinho) recebe os dois de uma vez.
  const went = autoEquip(
    hunter,
    hb.skills,
    [fresh.arma!, fresh.secundaria!],
    B,
    { rewield: true },
  );
  assert.deepEqual(
    went.changes.map((c) => [c.slot, c.from, c.to]),
    [
      ["arma", old.arma, fresh.arma],
      ["secundaria", old.secundaria, fresh.secundaria],
    ],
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

test("auto-equipar: o item cuja Terceira via tomaria o lugar de uma opção escolhida só entra com confirmação (D148)", () => {
  const top = (cls: Parameters<typeof referenceBuild>[0], plan: string, lvl = 300) =>
    referenceBuild(cls, lvl, { plan }, B, R, {});
  const picks = (b: ReturnType<typeof top>) =>
    (b.skills as { forks: Record<string, (string | null)[] | undefined> }).forks;
  const legendary = (it: ItemInstance, skill: string): ItemInstance =>
    ({ ...it, rarity: "lendario", perks: [{ skill, value: 1, v: 2 }] }) as ItemInstance;
  const stronger = (it: ItemInstance): ItemInstance =>
    ({ ...it, affixes: [{ id: "FOR", value: 30 }] }) as ItemInstance;

  // O Berserker do topo escolheu o Executar na 2ª bifurcação do Golpe Esmagador.
  const b = top("guerreiro", "berserker-solo");
  assert.ok(b.skills.slots.includes("golpe-esmagador"));
  assert.equal(picks(b)["golpe-esmagador"]?.[1], "a");
  const ring = { ...b.hero.equipment.anel!, affixes: [] } as ItemInstance;
  const start = wear(b.hero, "anel", ring);
  const avalanche = legendary(ring, "avalanche");
  // A luta de prova enxerga a via: a nota muda com ela.
  const base = goalMeasures(start, b.skills, "dano", proof);
  const score = goalScore(
    "dano",
    goalMeasures(wear(b.hero, "anel", avalanche), b.skills, "dano", proof),
    base,
  );
  assert.ok(score > 1.001, String(score));
  // Mesmo melhor na nota, o item não entra sozinho: ele trocaria a opção que o jogador escolheu.
  const held = autoEquip(start, b.skills, [avalanche]);
  assert.equal(held.changes.length, 0);
  assert.equal(held.equipment.anel, ring);
  assert.deepEqual(
    held.needsConfirmation.map((x) => [x.slot, x.why, x.candidate === avalanche]),
    [["anel", "via", true]],
  );
  // Com outro item melhor na mochila que não mexe na build, entra esse, e a via segue esperando
  // só se ainda for a melhor nota.
  const plain = stronger(ring);
  const both = autoEquip(start, b.skills, [avalanche, plain]);
  assert.equal(both.equipment.anel, plain);
  assert.ok(both.needsConfirmation.every((x) => x.why !== "via" || x.candidate === avalanche));

  // A mesma via já vestida noutro item: o anel novo não troca nada na build e entra sozinho.
  const worn = wear(start, "colar", legendary(b.hero.equipment.colar!, "avalanche"));
  const again = stronger(avalanche);
  const kept = autoEquip(worn, b.skills, [again]);
  assert.equal(kept.equipment.anel, again);
  assert.equal(kept.needsConfirmation.length, 0);

  // A via de outra classe não vale no herói: o item entra pela nota, sem pergunta.
  const foreign = stronger(legendary(ring, "arco-de-luz"));
  const other = autoEquip(start, b.skills, [foreign]);
  assert.equal(other.equipment.anel, foreign);
  assert.equal(other.needsConfirmation.length, 0);

  // Sem opção escolhida ali (a bifurcação ainda fechada), a via só soma: entra sozinha.
  const early = top("guerreiro", "berserker-solo", 150);
  assert.ok(early.skills.slots.includes("golpe-esmagador"));
  assert.equal(picks(early)["golpe-esmagador"]?.[1] ?? null, null);
  const ring150 = { ...early.hero.equipment.anel!, affixes: [] } as ItemInstance;
  const via150 = legendary(ring150, "avalanche");
  const free = autoEquip(wear(early.hero, "anel", ring150), early.skills, [via150]);
  assert.equal(free.equipment.anel, via150);
  assert.equal(free.needsConfirmation.length, 0);

  // A via que piora a nota nem é oferecida: o Piromante perderia a Cratera pela Estrela Cadente.
  const p = top("mago", "piromante");
  assert.equal(picks(p).meteoro?.[1], "a");
  const pring = { ...p.hero.equipment.anel!, affixes: [] } as ItemInstance;
  const none = autoEquip(wear(p.hero, "anel", pring), p.skills, [
    legendary(pring, "estrela-cadente"),
  ]);
  assert.equal(none.changes.length, 0);
  assert.equal(none.needsConfirmation.length, 0);
});
