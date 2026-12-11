import assert from "node:assert/strict";
import test from "node:test";

import {
  bossPrereqs,
  dungeonById,
  dungeonLootOdds,
} from "@muchat/space-core/game/ot/balance";

import {
  bossLoot,
  dungeonAsksOf,
  dungeonCatalog,
  dungeonLock,
  dungeonRow,
  kindParty,
  membersWithoutRegion,
  partySizeFor,
  partySizes,
  rarityRows,
  readinessOf,
  recommendedDungeons,
  recommendedGap,
  regionChallenge,
  shortOfFullParty,
  topRarities,
} from "./dungeonUi.ts";

const dg = (id: string) => dungeonById(id)!;
const ids = (list: { id: string }[]) => list.map((d) => d.id);

test("recomendadas: a mais alta de cada tipo que a calibragem garante ao nível (D123), sem o Chefe de Região (D127)", () => {
  assert.deepEqual(ids(recommendedDungeons(1)), ["cacada-1"]);
  // Até a D123 o selo ia para a DG 5 níveis acima: o herói do 5 era mandado à Caçada 10, que não vence.
  assert.deepEqual(ids(recommendedDungeons(5)), ["cacada-1"]);
  assert.deepEqual(ids(recommendedDungeons(10)), ["cacada-10"]);
  // A Masmorra no próprio nível; a Caçada depois da zona de entrada, 10 abaixo. O Chefe de Região
  // não leva o selo (D127): nenhum nível garante a vitória nele.
  assert.deepEqual(ids(recommendedDungeons(39)), ["cacada-30"]);
  assert.deepEqual(ids(recommendedDungeons(45)), ["cacada-30", "masmorra-40"]);
  assert.deepEqual(ids(recommendedDungeons(50)), ["cacada-40", "masmorra-40"]);
  assert.deepEqual(ids(recommendedDungeons(61)), ["cacada-51", "masmorra-60"]);
  // No teto do herói o selo fica nas últimas DGs calibradas (o fim de jogo é acima dele).
  assert.deepEqual(ids(recommendedDungeons(500)), [
    "cacada-490",
    "masmorra-490",
  ]);
  for (let level = 1; level <= 1000; level++)
    assert.ok(
      recommendedDungeons(level).every((d) => d.kind !== "regional"),
      `nível ${level}`,
    );
});

test("D127: o Chefe de Região é o desafio da vez, sem o selo, e pede o grupo cheio", () => {
  // O desafio é o Chefe mais alto ao alcance do nível: o do 50 do 50 ao 99, o do 100 dali em diante.
  assert.equal(regionChallenge(49), null);
  assert.equal(regionChallenge(50)!.id, "regiao-1");
  assert.equal(regionChallenge(99)!.id, "regiao-1");
  assert.equal(regionChallenge(100)!.id, "regiao-2");
  assert.equal(regionChallenge(500)!.id, "regiao-10");
  // A linha do Chefe: desafio, nunca recomendada; os outros tipos, o contrário.
  const boss = dungeonRow(dg("regiao-1"), 60, []);
  assert.deepEqual([boss.recommended, boss.challenge], [false, true]);
  assert.equal(dungeonRow(dg("regiao-1"), 45, []).challenge, false);
  assert.equal(dungeonRow(dg("regiao-1"), 120, []).challenge, false);
  assert.equal(dungeonRow(dg("regiao-2"), 120, []).challenge, true);
  const farm = dungeonRow(dg("masmorra-60"), 60, []);
  assert.deepEqual([farm.recommended, farm.challenge], [true, false]);
  for (const level of [45, 60, 120, 500]) {
    const rows = dungeonCatalog(level, [], "todas").flatMap((g) => g.rows);
    assert.deepEqual(
      rows.filter((r) => r.challenge).map((r) => r.def.id),
      regionChallenge(level) ? [regionChallenge(level)!.id] : [],
    );
    assert.ok(rows.every((r) => !(r.recommended && r.challenge)));
  }
  // O aviso do saguão: o Chefe pede o grupo cheio; a Caçada e a Masmorra não cobram tamanho.
  assert.deepEqual(
    [1, 3, 4, 5].map((n) => shortOfFullParty(dg("regiao-1"), n)),
    [true, true, true, false],
  );
  assert.equal(shortOfFullParty(dg("masmorra-60"), 3), false);
  assert.equal(shortOfFullParty(dg("cacada-40"), 1), false);
});

test("D123: o detalhe diz quantos níveis acima dela a Caçada é recomendada", () => {
  assert.equal(recommendedGap(dg("cacada-30")), 0);
  assert.equal(recommendedGap(dg("cacada-40")), 10);
  assert.equal(recommendedGap(dg("cacada-990")), 10);
  assert.equal(recommendedGap(dg("masmorra-40")), 0);
  assert.equal(recommendedGap(dg("regiao-1")), 0);
});

test("trava: o nível não trava (27/11/2026); o chefe pede o resto da região", () => {
  assert.equal(dungeonLock(dg("masmorra-40"), 30, []), null);
  assert.equal(dungeonLock(dg("masmorra-590"), 1, []), null);
  assert.equal(dungeonLock(dg("masmorra-40"), 35, []), null);
  const boss = dungeonLock(dg("regiao-1"), 45, ["cacada-1", "cacada-10"]);
  assert.equal(boss?.why, "region");
  assert.deepEqual(boss?.why === "region" ? ids(boss.missing) : [], [
    "cacada-20",
    "cacada-30",
    "cacada-40",
    "masmorra-40",
  ]);
  const all = ids(bossPrereqs(dg("regiao-1")));
  assert.equal(dungeonLock(dg("regiao-1"), 45, all), null);
  // Abaixo do nível recomendado, com a região concluída, o chefe abre.
  assert.equal(dungeonLock(dg("regiao-1"), 40, all), null);
});

test("catálogo: concluídas por região, filtro por tipo, a região do nível marcada", () => {
  const g = dungeonCatalog(45, ["toca", "cacada-10", "masmorra-40"], "todas");
  // As 10 regiões calibradas e as 10 do fim de jogo (501–1000, D69).
  assert.equal(g.length, 20);
  assert.equal(g.at(-1)!.rows.at(-1)!.def.id, "regiao-20");
  const r1 = g[0]!;
  assert.equal(r1.current, true);
  assert.deepEqual([r1.done, r1.total], [3, 7]);
  assert.deepEqual(
    r1.rows.filter((r) => r.done).map((r) => r.def.id),
    ["cacada-1", "cacada-10", "masmorra-40"],
  );
  assert.deepEqual(
    r1.rows.filter((r) => r.recommended).map((r) => r.def.id),
    ["cacada-30", "masmorra-40"],
  );
  // O filtro tira linhas, não muda a conta da região.
  const only = dungeonCatalog(45, ["masmorra-40"], "masmorra");
  assert.ok(only[0]!.rows.every((r) => r.def.kind === "masmorra"));
  assert.deepEqual([only[0]!.done, only[0]!.total], [1, 7]);
  assert.equal(dungeonRow(dg("cacada-40"), 45, []).recommended, false);
  assert.equal(dungeonRow(dg("cacada-40"), 50, []).recommended, true);
});

test("grupo: os tamanhos da DG e o de saída (o meu grupo dentro do que ela aceita)", () => {
  assert.deepEqual(partySizes(dg("cacada-40")), [1, 2, 3, 4, 5]);
  assert.deepEqual(partySizes(dg("masmorra-40")), [1, 2, 3, 4, 5]);
  assert.equal(partySizeFor(dg("cacada-40")), 1);
  assert.equal(partySizeFor(dg("cacada-40"), 5), 5);
  assert.equal(partySizeFor(dg("cacada-40"), 7), 5);
  assert.equal(partySizeFor(dg("masmorra-40"), 4), 4);
  assert.deepEqual(kindParty("cacada"), { min: 1, max: 5 });
  assert.deepEqual(kindParty("regional"), { min: 1, max: 5 });
});

test("raridades: as 5 em ordem; o destaque são as duas mais altas que saem", () => {
  const o = dungeonLootOdds(dg("masmorra-40"), 3, "mago");
  const rows = rarityRows(o);
  assert.deepEqual(
    rows.map((r) => r.rarity),
    ["comum", "incomum", "raro", "epico", "lendario"],
  );
  assert.deepEqual(
    topRarities(o).map((r) => r.rarity),
    ["lendario", "epico"],
  );
  const c = dungeonLootOdds(dg("cacada-40"), 1, "mago");
  assert.deepEqual(
    topRarities(c).map((r) => r.rarity),
    ["epico", "raro"],
  );
});

test("o chefe de cada tipo: um para o grupo ou um para cada, e a raridade mínima", () => {
  assert.deepEqual(bossLoot("cacada"), { perPlayer: false, floor: "incomum" });
  assert.deepEqual(bossLoot("masmorra"), { perPlayer: true, floor: "raro" });
  assert.deepEqual(bossLoot("regional"), { perPlayer: true, floor: "epico" });
});

test("no grupo do chefe: quem ainda não concluiu a região (sem dado, ninguém)", () => {
  const m = (id: string, regions?: number[]) => ({
    user_id: id,
    name: id,
    cls: "mago" as const,
    level: 50,
    ...(regions ? { regions } : {}),
  });
  const members = [m("a", [1]), m("b", []), m("c"), m("d", [2])];
  assert.deepEqual(
    membersWithoutRegion(members, dg("regiao-1")).map((x) => x.user_id),
    ["b", "d"],
  );
  assert.deepEqual(membersWithoutRegion(members, dg("masmorra-40")), []);
});

test("o cartão do grupo: o que o chefe pede contra a build ativa de cada um (D98)", () => {
  const m = (id: string, have?: string[], kit: string[] = []) => ({
    user_id: id,
    name: id,
    cls: "mago" as const,
    level: 300,
    ...(have ? { caps: { have, kit: [...have, ...kit] } as never } : {}),
  });
  const d = dg("masmorra-210");
  // O chefe da 210 traz a Marca: a saída principal dela é interceptar.
  assert.ok(dungeonAsksOf(d).some((a) => a.mechanic === "marca"));
  assert.equal(dungeonAsksOf(d), dungeonAsksOf(d));
  // Servidor anterior à D98 (ninguém traz capacidades): o cartão não aparece.
  assert.equal(readinessOf([m("a"), m("b")], d), null);
  // Um membro sem capacidades não esconde o que os outros trazem.
  const r = readinessOf(
    [m("a", ["aguentar", "proteger", "sustentar"], ["interceptar"]), m("b")],
    d,
  )!;
  const state = (c: string) => r.asked.find((x) => x.cap === c)?.state;
  assert.equal(state("aguentar"), "tem");
  assert.equal(state("interceptar"), "kit");
  assert.equal(state("purificar"), "falta");
  // Toda mecânica grande tem saída: o risco é a primeira sem a saída principal.
  assert.deepEqual(r.risk, {
    mechanic: "marca",
    missing: "interceptar",
    fallback: "proteger",
  });
  // Sem purificar nem sustentar, a Peste fica sem saída nenhuma: ela passa na frente.
  assert.deepEqual(
    readinessOf([m("a", ["aguentar", "proteger"], ["interceptar"])], d)!.risk,
    { mechanic: "peste", missing: "purificar" },
  );
});
