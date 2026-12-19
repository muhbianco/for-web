import assert from "node:assert/strict";
import test from "node:test";

import {
  balance as B,
  bossPrereqs,
  createVictoryXp,
  dungeonById,
  dungeonLootOdds,
} from "@muchat/space-core/game/ot/balance";

import {
  askedGroupXp,
  askedParty,
  bossLoot,
  dungeonAsksOf,
  dungeonCatalog,
  dungeonLock,
  dungeonRow,
  joinView,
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
  shortOfGroup,
  shortOfSeal,
  supplyShopping,
  supplyView,
  topRarities,
  xpParty,
  xpRule,
  xpView,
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
  assert.deepEqual(kindParty("cacada"), { min: 1, max: 5, asked: 1 });
  assert.deepEqual(kindParty("regional"), { min: 1, max: 5, asked: 5 });
});

// D130: a tela mostrava a quem está sem grupo o XP da Masmorra vencida sozinho (94.291 no nível 65,
// "1 nível a cada 2 vitórias"), e sozinho ninguém a vence dentro da janela do selo.
test("D130: sem grupo, a conta é a do grupo que a DG pede; a Masmorra avisa quem vem com menos de três", () => {
  assert.equal(askedParty(dg("cacada-51")), 1);
  assert.equal(askedParty(dg("masmorra-60")), B.cfg.partyScale.masmorraMin);
  assert.equal(askedParty(dg("masmorra-60")), 3);
  assert.equal(askedParty(dg("regiao-1")), 5);
  assert.deepEqual(kindParty("masmorra"), { min: 1, max: 5, asked: 3 });
  // Sem grupo: sozinho na Caçada, três na Masmorra, cinco no Chefe. Com grupo, o tamanho dele.
  assert.equal(partySizeFor(dg("masmorra-60")), 3);
  assert.equal(partySizeFor(dg("regiao-1")), 5);
  assert.equal(partySizeFor(dg("masmorra-60"), 1), 1);
  assert.equal(partySizeFor(dg("masmorra-60"), 2), 2);
  // O aviso: só a Masmorra, e só com menos gente do que ela pede.
  assert.equal(shortOfGroup(dg("masmorra-60"), 1), true);
  assert.equal(shortOfGroup(dg("masmorra-60"), 2), true);
  assert.equal(shortOfGroup(dg("masmorra-60"), 3), false);
  assert.equal(shortOfGroup(dg("cacada-51"), 1), false);
  assert.equal(shortOfGroup(dg("regiao-1"), 1), false);
  // O XP que a tela mostra a quem está sem grupo é o de um trio do nível dele, não o de sozinho.
  const d = dg("masmorra-60");
  const trio = xpView(d, xpParty(d, 65, partySizeFor(d)))!;
  const solo = xpView(d, xpParty(d, 65, 1))!;
  assert.equal(trio.party, 3);
  assert.equal(trio.real, false);
  // (D131: sozinho a Masmorra não segura o XP; com o selo eram 94.291.)
  assert.equal(solo.xp, 90_765);
  assert.equal(trio.xp, createVictoryXp()(d.id, [65, 65, 65])![0]);
  assert.ok(trio.xp < solo.xp / 2, `${trio.xp} / ${solo.xp}`);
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

/** O XP sozinho no nível dado. */
const solo = (id: string, level: number, rate = 1) =>
  xpView(dg(id), xpParty(dg(id), level, 1), rate)!;

test("D129: o XP por vitória é a conta do servidor, com a taxa, e diz quantas vitórias enchem o nível", () => {
  const exact = createVictoryXp();
  for (const [id, level] of [
    ["cacada-1", 1],
    ["cacada-30", 45],
    ["cacada-40", 55],
    ["masmorra-60", 65],
    ["regiao-1", 55],
  ] as const) {
    const raw = exact(id, [level])![0]!;
    const v = solo(id, level);
    assert.equal(v.xp, raw, id);
    assert.equal(v.runs, Math.ceil(B.xpToNext(level) / raw), id);
    assert.equal(v.level, level);
    assert.equal(v.party, 1);
    // A taxa do servidor entra como entra na corrida (o piso do XP vezes a taxa).
    assert.equal(solo(id, level, 1.5).xp, Math.floor(raw * 1.5), id);
  }
  // No nível máximo não há próximo nível para encher.
  assert.equal(solo("cacada-30", B.cfg.levels.maxLevel).runs, null);
});

test("D129: o XP cheio, o bônus e o corte; o selo que segura e a ponte da Caçada 40", () => {
  // Na recomendada da zona de entrada e na Masmorra do nível: cheio, e segue cheio a janela toda.
  const entry = solo("cacada-30", 45);
  assert.deepEqual(
    [entry.tone, entry.paid, entry.holdsTo, entry.rampTo],
    ["full", 100, 49, null],
  );
  // (D131: a Masmorra segura o XP do grupo que ela pede, três ou mais.)
  const m60 = xpView(dg("masmorra-60"), xpParty(dg("masmorra-60"), 65, 3))!;
  assert.deepEqual([m60.tone, m60.paid, m60.holdsTo], ["full", 100, 69]);
  // A Caçada do aperto é recomendada 10 acima dela: paga menos que o cheio, mas preso pelo selo.
  const sealed = solo("cacada-51", 65);
  assert.deepEqual(
    [sealed.tone, sealed.paid, sealed.holdsTo, sealed.rampTo],
    ["cut", 65, 69, null],
  );
  assert.equal(solo("cacada-51", 61).xp, solo("cacada-51", 69).xp);
  // Passada a janela, cai a cada nível, até o piso.
  const past = solo("cacada-51", 75);
  assert.deepEqual([past.tone, past.holdsTo, past.rampTo], ["cut", null, null]);
  assert.ok(past.paid < sealed.paid);
  assert.equal(solo("cacada-30", 65).paid, xpRule().floor);
  // D128: na ponte o XP desce um pouco a cada nível do herói, do cheio (50) ao da regra (60).
  const first = solo("cacada-40", 50);
  assert.deepEqual(
    [first.tone, first.paid, first.holdsTo, first.rampTo],
    ["full", 100, null, 60],
  );
  const mid = solo("cacada-40", 55);
  assert.deepEqual([mid.tone, mid.holdsTo, mid.rampTo], ["cut", null, 60]);
  assert.ok(solo("cacada-40", 60).paid < mid.paid && mid.paid < 100);
  // Monstros acima do herói: bônus, até o teto da regra.
  const up = solo("cacada-70", 55);
  assert.deepEqual([up.tone, up.paid], ["bonus", 100 + xpRule().bonusMax]);
  assert.deepEqual(xpRule(), {
    free: 5,
    step: 6,
    floor: 10,
    bonusStep: 2,
    bonusMax: 20,
  });
});

// D131: a Masmorra conta como grupo de três no XP, e com o selo valendo para qualquer tamanho o
// guerreiro sozinho e a dupla com tanque levavam o XP cheio de 10 a 19 níveis acima dela.
test("D131: com menos de três a Masmorra não segura o XP, e a tela mostra o corte da regra", () => {
  const d = dg("masmorra-40");
  const at = (level: number, size: number) =>
    xpView(d, xpParty(d, level, size))!;
  // O trio no fim da janela de vinte níveis: cheio, preso pelo selo até o 59.
  const trio = at(58, 3);
  assert.deepEqual([trio.tone, trio.paid, trio.holdsTo], ["full", 100, 59]);
  // Sozinho ou em dupla, no mesmo nível: o corte da diferença de nível, sem selo.
  for (const size of [1, 2]) {
    const v = at(58, size);
    assert.deepEqual([v.tone, v.holdsTo, v.rampTo], ["cut", null, null]);
    assert.ok(v.paid < 30, String(v.paid));
    assert.equal(shortOfSeal(d, size), true);
    // No nível dela ainda é o cheio: os monstros estão perto.
    assert.deepEqual([at(40, size).tone, at(40, size).holdsTo], ["full", null]);
  }
  assert.equal(shortOfSeal(d, 3), false);
  // Só a Masmorra: a Caçada segue segurando o XP de quem vai sozinho.
  assert.equal(shortOfSeal(dg("cacada-51"), 1), false);
  assert.equal(shortOfSeal(dg("regiao-1"), 1), false);
  assert.equal(solo("cacada-51", 65).holdsTo, 69);
  // O tamanho do selo é o que a tela diz que a Masmorra pede.
  assert.equal(B.cfg.rewards.sealMinParty, askedParty(d));
});

test("D129: a conta usa o meu grupo de verdade quando ele tem o tamanho pedido; senão, heróis do meu nível", () => {
  const d = dg("masmorra-60");
  const group = { levels: [69, 66, 61, 68], me: 2 };
  // O grupo de verdade (a Masmorra 60 de produção do teste do núcleo): vale a média dos níveis (66).
  const real = xpParty(d, 61, 4, group);
  assert.deepEqual(real, { levels: [69, 66, 61, 68], me: 2, real: true });
  const v = xpView(d, real)!;
  assert.equal(v.xp, createVictoryXp()(d.id, group.levels)![2]);
  assert.deepEqual([v.level, v.counts, v.party, v.real], [61, 66, 4, true]);
  assert.equal(v.holdsTo, 69);
  // Outro tamanho escolhido no detalhe: heróis do meu nível, e nada de média.
  const alike = xpParty(d, 61, 3, group);
  assert.deepEqual(alike, { levels: [61, 61, 61], me: 0, real: false });
  assert.equal(xpView(d, alike)!.counts, null);
  // Sem grupo: sozinho; o tamanho fica dentro do que a DG aceita.
  assert.deepEqual(xpParty(d, 61, 1), { levels: [61], me: 0, real: false });
  assert.equal(xpParty(d, 61, 99).levels.length, d.party.max);
  // Grupo de um só (eu no saguão): é a conta de sozinho.
  assert.equal(xpParty(d, 61, 1, { levels: [61], me: 0 }).real, false);
  // Mais de 20 níveis de diferença no grupo: cada um conta pelo próprio nível.
  const far = xpView(d, xpParty(d, 95, 2, { levels: [95, 60], me: 0 }))!;
  assert.equal(far.counts, null);
  assert.equal(far.holdsTo, null);
});

test("D132: o cartão de um grupo aberto diz o XP de quem entra, o tamanho do grupo e o papel que ele traz", () => {
  const m40 = dg("masmorra-40");
  const tank = { level: 58, cls: "guerreiro" as const };
  const duo = [tank, { level: 57, cls: "padre" as const }];
  // Dupla de tanque e cura 18 níveis acima da Masmorra 40: com o mago o grupo chega aos três que
  // ela pede, fecha os papéis, e ela volta a segurar o XP cheio (D131).
  const j = joinView(m40, duo, { level: 58, cls: "mago" });
  assert.equal(j.size, 3);
  assert.equal(j.asked, askedParty(m40));
  assert.equal(j.group, "reaches");
  assert.equal(j.fills, "dps");
  assert.deepEqual(j.missing, []);
  assert.equal(j.xp!.tone, "full");
  assert.equal(j.xp!.holdsTo, 59);
  assert.equal(j.xp!.party, 3);
  // É a conta do servidor para o grupo como fica comigo: eu sou o último.
  const server = createVictoryXp()("masmorra-40", [58, 57, 58])!;
  assert.equal(j.xp!.xp, server[2]);
  assert.equal(
    joinView(m40, duo, { level: 58, cls: "mago" }, 2).xp!.xp,
    Math.floor(server[2]! * 2),
  );
  // E é mais do que cada um leva na dupla, que a Masmorra não segura.
  const now = xpView(m40, { levels: [58, 57], me: 0, real: true })!;
  assert.ok(j.xp!.xp > now.xp * 3, `${j.xp!.xp} × ${now.xp}`);

  // Mais um tanque ao lado do tanque: ficam dois, sem cura e sem dano, e o corte segue.
  const two = joinView(m40, [tank], { level: 58, cls: "paladino" });
  assert.equal(two.size, 2);
  assert.equal(two.group, "short");
  assert.equal(two.fills, null);
  assert.deepEqual(two.missing, ["suporte", "dps"]);
  assert.equal(two.xp!.tone, "cut");
  assert.equal(two.xp!.holdsTo, null);
  // Quem traz um papel que faltava, mas não fecha o grupo.
  const heal = joinView(m40, [tank], { level: 58, cls: "druida" });
  assert.equal(heal.group, "short");
  assert.equal(heal.fills, "suporte");
  assert.deepEqual(heal.missing, ["dps"]);
  // O grupo já tinha o tamanho e os papéis: nada a dizer.
  const four = joinView(m40, [...duo, { level: 58, cls: "mago" }], {
    level: 58,
    cls: "cacador",
  });
  assert.equal(four.group, "ok");
  assert.equal(four.fills, null);
  assert.deepEqual(four.missing, []);

  // Caçada: joga-se sozinho, e papel não conta.
  const c51 = dg("cacada-51");
  const hunt = joinView(c51, [{ level: 65, cls: "mago" }], {
    level: 65,
    cls: "mago",
  });
  assert.equal(hunt.asked, 1);
  assert.equal(hunt.group, "ok");
  assert.equal(hunt.fills, null);
  assert.deepEqual(hunt.missing, []);
  assert.equal(
    hunt.xp!.xp,
    xpView(c51, { levels: [65, 65], me: 1, real: true })!.xp,
  );

  // Chefe de Região: pede o grupo cheio (D127).
  const r1 = dg("regiao-1");
  const max = r1.party.max;
  const some = (n: number) =>
    Array.from({ length: n }, () => ({
      level: r1.level,
      cls: "guerreiro" as const,
    }));
  const priest = { level: r1.level, cls: "padre" as const };
  assert.equal(joinView(r1, some(max - 1), priest).group, "reaches");
  assert.equal(joinView(r1, some(max - 1), priest).asked, max);
  assert.equal(joinView(r1, some(max - 2), priest).group, "short");
  assert.deepEqual(joinView(r1, some(max - 2), priest).missing, ["dps"]);
});

test("D132: no saguão, o XP com o grupo que a DG pede fica ao lado do XP do grupo de agora", () => {
  const m40 = dg("masmorra-40");
  // A dupla 18 níveis acima: hoje, o corte da regra; com os três, o XP cheio, preso até o 59.
  const duo = { levels: [58, 57], me: 0, real: true };
  const now = xpView(m40, duo)!;
  const asked = askedGroupXp(m40, duo)!;
  assert.equal(now.tone, "cut");
  assert.equal(asked.party, 3);
  assert.equal(asked.tone, "full");
  assert.equal(asked.holdsTo, 59);
  assert.ok(asked.xp > now.xp * 3, `${asked.xp} × ${now.xp}`);
  // A vaga que falta é de um herói do meu nível, e eu sigo no meu lugar.
  assert.equal(
    asked.xp,
    xpView(m40, { levels: [58, 57, 58], me: 0, real: false })!.xp,
  );
  // Sozinho: duas vagas.
  const alone = askedGroupXp(m40, { levels: [58], me: 0, real: false })!;
  assert.equal(alone.party, 3);
  assert.equal(alone.xp, xpView(m40, xpParty(m40, 58, 3))!.xp);
  // A taxa do servidor entra na conta.
  assert.equal(askedGroupXp(m40, duo, 2)!.xp, asked.xp * 2);

  // No nível dela a dupla leva mais por vitória do que cada um do trio, e não vence (D130): o
  // número do trio é o que vale, e por isso a linha aparece mesmo sendo menor.
  const m60 = dg("masmorra-60");
  const at = { levels: [65, 64], me: 0, real: true };
  const trio = askedGroupXp(m60, at)!;
  assert.equal(trio.tone, "full");
  assert.equal(trio.holdsTo, 69);
  assert.ok(trio.xp < xpView(m60, at)!.xp);

  // Com o grupo que ela pede, ou na Caçada, não há o que mostrar.
  assert.equal(
    askedGroupXp(m40, { levels: [58, 57, 58], me: 0, real: true }),
    null,
  );
  assert.equal(
    askedGroupXp(dg("cacada-51"), { levels: [65], me: 0, real: false }),
    null,
  );
  // Chefe de Região: o grupo cheio.
  const r1 = dg("regiao-1");
  const of = (n: number) => ({
    levels: Array<number>(n).fill(r1.level),
    me: 0,
    real: true,
  });
  assert.equal(askedGroupXp(r1, of(r1.party.max - 1))!.party, r1.party.max);
  assert.equal(askedGroupXp(r1, of(r1.party.max)), null);
});

// D140: o aviso das poções antes da largada. A previsão vem do servidor; a tela só compara.
test("D140: o saguão diz quem pode ficar sem poção e para quantas corridas o estoque dá", () => {
  const member = (
    user_id: string,
    name: string,
    cls: "guerreiro" | "padre",
  ) => ({
    user_id,
    name,
    cls,
    level: 190,
  });
  const lobby = {
    dungeon: "masmorra-190",
    members: [member("U1", "Ana", "padre"), member("U2", "Beto", "guerreiro")],
  } as unknown as Parameters<typeof supplyView>[0];
  const reply = (ana: number, beto: number, won = true) => ({
    dungeon: "masmorra-190",
    won,
    you: "U1",
    members: [
      { user_id: "U1", hp: 300, mp: ana, need: { hp: 4, mp: 120 } },
      { user_id: "U2", hp: beto, mp: 400, need: { hp: 4, mp: 28 } },
    ],
  });
  // 80 de mana para uma corrida que pede de 120 a 155: avisa; a vida do Beto também.
  assert.deepEqual(supplyView(lobby, reply(80, 3)), {
    short: [
      { user_id: "U1", name: "Ana", kind: "mp", has: 80, from: 120, to: 155 },
      { user_id: "U2", name: "Beto", kind: "hp", has: 3, from: 4, to: 10 },
    ],
    left: null,
  });
  // Dá para a média e não para a folga: ainda avisa.
  assert.equal(supplyView(lobby, reply(130, 100))!.short.length, 1);
  // Ninguém em falta e pouco estoque: quantas corridas e de quem acaba primeiro.
  assert.deepEqual(supplyView(lobby, reply(400, 100)), {
    short: [],
    left: { runs: 3, name: "Ana", kind: "mp" },
  });
  // Com folga grande não diz nada.
  assert.deepEqual(supplyView(lobby, reply(5000, 100)), {
    short: [],
    left: null,
  });
  // O grupo cai na previsão: a conta é um piso, sem folga e sem conta de corridas.
  assert.deepEqual(supplyView(lobby, reply(80, 4, false)), {
    short: [
      { user_id: "U1", name: "Ana", kind: "mp", has: 80, from: 120, to: null },
    ],
    left: null,
  });
  assert.deepEqual(supplyView(lobby, reply(120, 4, false)), {
    short: [],
    left: null,
  });
  // Resposta de outra DG ou de outro grupo (chegou atrasada), ou sem previsão: nada.
  assert.equal(supplyView(lobby, null), null);
  assert.equal(
    supplyView(lobby, { ...reply(80, 3), dungeon: "masmorra-180" }),
    null,
  );
  assert.equal(
    supplyView(lobby, {
      ...reply(80, 3),
      members: reply(80, 3).members.slice(0, 1),
    }),
    null,
  );
  assert.equal(
    supplyView(lobby, {
      ...reply(80, 3),
      members: reply(80, 3).members.map((m) => ({ ...m, need: null })),
    }),
    null,
  );
});

test("D141: o Mercador diz quantas poções do cinto faltam para a corrida do grupo", () => {
  const hero = (mp: number, hp: number) =>
    ({
      belt: { hp: "media", mp: "pequena" },
      potions: {
        hp: { pequena: 900, media: hp, grande: 0 },
        mp: { pequena: mp, media: 900, grande: 0 },
      },
    }) as unknown as Parameters<typeof supplyShopping>[1];
  const reply = (won = true) => ({
    dungeon: "masmorra-190",
    won,
    you: "U1",
    members: [
      // O estoque da resposta pode estar velho (acabei de comprar): vale o do herói na tela.
      { user_id: "U1", hp: 0, mp: 0, need: { hp: 4, mp: 120 } },
      { user_id: "U2", hp: 50, mp: 400, need: { hp: 9, mp: 28 } },
    ],
  });
  // 30 de mana para uma corrida que pede de 120 a 155: faltam 125 para a próxima. Para dez corridas,
  // nove no ritmo previsto e a última com a folga: 9 × 120 + 155 − 30.
  assert.deepEqual(supplyShopping(reply(), hero(30, 2)), {
    dungeon: "masmorra-190",
    items: [
      { kind: "hp", has: 2, from: 4, to: 10, next: 8, many: 44 },
      { kind: "mp", has: 30, from: 120, to: 155, next: 125, many: 1205 },
    ],
  });
  // Dá para a próxima e não para dez: só a conta das dez.
  assert.deepEqual(
    supplyShopping(reply(), hero(200, 10))!.items.map((x) => [
      x.kind,
      x.next,
      x.many,
    ]),
    [
      ["hp", 0, 36],
      ["mp", 0, 1035],
    ],
  );
  // Estoque para dez corridas ou mais: a faixa aparece e não há o que comprar.
  assert.deepEqual(
    supplyShopping(reply(), hero(5000, 500))!.items.map((x) => [
      x.next,
      x.many,
    ]),
    [
      [0, 0],
      [0, 0],
    ],
  );
  // O grupo cai na previsão: só o piso, sem conta de dez corridas.
  assert.deepEqual(supplyShopping(reply(false), hero(30, 2)), {
    dungeon: "masmorra-190",
    items: [
      { kind: "hp", has: 2, from: 4, to: null, next: 2, many: null },
      { kind: "mp", has: 30, from: 120, to: null, next: 90, many: null },
    ],
  });
  // Fora de grupo, resposta sem a minha linha, sem previsão, ou corrida que não bebe: nada.
  assert.equal(supplyShopping(null, hero(30, 2)), null);
  assert.equal(
    supplyShopping(
      { dungeon: null, won: false, you: "U1", members: [] },
      hero(30, 2),
    ),
    null,
  );
  assert.equal(supplyShopping({ ...reply(), you: "U9" }, hero(30, 2)), null);
  assert.equal(
    supplyShopping(
      {
        ...reply(),
        members: reply().members.map((m) => ({ ...m, need: null })),
      },
      hero(30, 2),
    ),
    null,
  );
  assert.equal(
    supplyShopping(
      {
        ...reply(),
        members: reply().members.map((m) => ({ ...m, need: { hp: 0, mp: 0 } })),
      },
      hero(30, 2),
    ),
    null,
  );
});
