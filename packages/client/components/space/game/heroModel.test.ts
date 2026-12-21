import assert from "node:assert/strict";
import test from "node:test";

import {
  type HeroV5,
  balance as B,
  buyBuildSlot,
  createHero,
  evolveTier,
  freshHeroSkills,
  generateItem,
  raiseAttributes,
  swapBuildV2,
} from "@muchat/space-core/game/ot/balance";

import {
  ammoOptions,
  ammoState,
  autoPlan,
  bagMarks,
  beltOptions,
  buildBudget,
  buildCost,
  buildRows,
  buildSlotOffer,
  buildSlots,
  buildTracks,
  derivedOf,
  evolveCheck,
  heroBars,
  newBuildHero,
  oldBuildHero,
  pending,
  recommendedPlans,
  runRooms,
  skillBudget,
  skillPerkSources,
  skillRows,
  stageBuildSpend,
  stagePlan,
  stageSpend,
  suggestRaise,
  wornRules,
} from "./heroModel.ts";
import { ICON, iconPixels, OUTLINE } from "./pixelArt.ts";

let n = 0;
const id = () => `t${n++}`;

test("munição (D75): a que está em uso, e o aviso de pouca ou nenhuma", () => {
  const hunter = createHero("cacador", () => `a${n++}`);
  // O kit de criação cobre uma corrida longa com folga.
  const fresh = ammoState(hunter);
  assert.equal(fresh.ranged, true);
  assert.equal(fresh.level, "ok");
  assert.ok(
    fresh.need > 100 && fresh.need < hunter.ammo.comum!,
    `${fresh.need}`,
  );
  assert.deepEqual(
    ammoOptions(hunter).map((o) => [o.grade, o.inUse]),
    [
      ["comum", true],
      ["afiada", false],
      ["runica", false],
    ],
  );
  // Escolheu a rúnica e tem: é ela; zerada, volta a mais barata que há.
  const mixed = {
    ...hunter,
    ammo: { comum: 50, runica: 20 },
    ammoInUse: "runica" as const,
  };
  assert.equal(ammoOptions(mixed).find((o) => o.inUse)!.grade, "runica");
  assert.equal(
    ammoOptions({ ...mixed, ammo: { comum: 50 } }).find((o) => o.inUse)!.grade,
    "comum",
  );
  assert.equal(ammoState(mixed).level, "pouca");
  const dry = ammoState({ ...hunter, ammo: {} });
  assert.equal(dry.level, "sem");
  assert.ok(
    dry.improvisedLoss > 0.1 && dry.improvisedLoss < 0.5,
    `${dry.improvisedLoss}`,
  );
  assert.equal(
    ammoOptions({ ...hunter, ammo: {} }).some((o) => o.inUse),
    false,
  );
  // Quem não usa arco nem besta não recebe aviso, mesmo sem flecha.
  const mage = ammoState(createHero("mago", () => `a${n++}`));
  assert.equal(mage.ranged, false);
  assert.equal(mage.level, "ok");
});
const half = { next: () => 0.5 };

function at(cls: HeroV5["cls"], level: number, job: number): HeroV5 {
  return { ...createHero(cls, id), level, job, xp: 0, jobXp: 0 };
}

/**
 * O herói que o banco ainda não leu: a build antiga da classe. Com as sete classes na build nova
 * (Fase 3, peças 9 a 11) nenhum herói nasce assim; a tela antiga só abre para esse documento.
 */
function atOld(cls: HeroV5["cls"], level: number, job: number): HeroV5 {
  return { ...at(cls, level, job), skills: freshHeroSkills(cls) };
}

test("a new hero has its points pending and the T1 skills in the slots", () => {
  const h = atOld("cacador", 10, 8);
  const p = pending(h);
  assert.equal(p.attrPoints, 45);
  assert.equal(p.skillPoints, 7);
  assert.equal(heroBars(h).title, "Arqueiro");
  assert.equal(
    skillRows(oldBuildHero(h)!).filter((r) => r.slot >= 0).length,
    2,
  );
});

test("the suggestion spends the free points on the class build without going over", () => {
  const h = at("guerreiro", 30, 10);
  const add = suggestRaise(h, pending(h).attrPoints);
  const r = raiseAttributes(h, add);
  assert.ok(r.ok);
  assert.ok((add.VIT ?? 0) > (add.DES ?? 0));
  assert.equal(add.INT ?? 0, 0);
  if (r.ok) assert.ok(pending(r.hero).attrPoints < 2);
});

test("staging a Potency point raises the main number of the skill", () => {
  const h = oldBuildHero(atOld("cacador", 10, 8))!;
  const row = skillRows(h).find(
    (r) => r.learned && r.numbers.main.kind === "dano",
  )!;
  const s = stageSpend(h, h.skills, row.content.id, "potencia");
  assert.ok(s.ok);
  if (!s.ok) return;
  const after = skillRows(h, s.skills).find(
    (r) => r.content.id === row.content.id,
  )!;
  assert.ok(after.numbers.main.value > row.numbers.main.value);
  assert.equal(skillBudget(h, s.skills).spent, 1);
});

test("bag marks: a better weapon is ▲, a weapon of another class is blocked", () => {
  const h = at("guerreiro", 20, 10);
  const better = {
    ...generateItem({ slot: "arma", family: "espada" }, 20, "epico", half),
    uid: "best",
  };
  const staff = {
    ...generateItem({ slot: "arma", family: "cajado" }, 5, "comum", half),
    uid: "staff",
  };
  const m = bagMarks({ ...h, bag: [better, staff] });
  assert.equal(m.best?.mark, "up");
  assert.equal(m.staff?.mark, "blocked");
  assert.equal(m.staff?.reason, "classe-nao-usa");
  assert.equal(pending({ ...h, bag: [better, staff] }).upgrades, 1);
});

test("bag marks follow the goal of the build, like the auto-equip (D112)", () => {
  // No nível do kit de criação: com o equipamento muito abaixo do nível o herói cai na luta de
  // prova, e aí a vida também vira dano (quem cai perde o resto da janela).
  const h = at("guerreiro", 1, 1);
  const armor = h.equipment.armadura!;
  const life = {
    ...armor,
    uid: "life",
    affixes: [{ id: "VIT" as const, value: 2 }],
  };
  const attack = {
    ...armor,
    uid: "atk",
    affixes: [{ id: "FOR" as const, value: 2 }],
  };
  const bare = {
    ...h,
    equipment: { ...h.equipment, armadura: { ...armor, affixes: [] } },
    bag: [life, attack],
  };
  const want = (goal: "dano" | "aguentar") => {
    const m = bagMarks({ ...bare, skills: { ...bare.skills, goal } } as HeroV5);
    return m.atk!.score - m.life!.score;
  };
  // A vantagem da peça de ataque sobre a de vida é maior para quem busca dano.
  assert.ok(want("dano") > 0, "buscando dano, a de vida ficou na frente");
  assert.ok(
    want("dano") > want("aguentar") + 0.05,
    `${want("dano")} / ${want("aguentar")}`,
  );
  // A mesma pergunta de novo sai igual (as notas ficam guardadas), e a prévia concorda com a seta.
  assert.equal(want("dano"), want("dano"));
  const plan = autoPlan({
    ...bare,
    skills: { ...bare.skills, goal: "dano" },
  } as HeroV5);
  assert.equal(plan!.changes.find((c) => c.slot === "armadura")?.to.uid, "atk");
});

test("auto-equip preview never swaps a +7 without asking", () => {
  const h = at("guerreiro", 30, 10);
  const worn = { ...h.equipment.arma!, refine: 8 };
  const better = {
    ...generateItem({ slot: "arma", family: "espada" }, 30, "lendario", half),
    uid: "leg",
  };
  const plan = autoPlan({
    ...h,
    equipment: { ...h.equipment, arma: worn },
    bag: [better],
  });
  assert.ok(plan);
  assert.ok(!plan!.changes.some((c) => c.slot === "arma"));
  assert.equal(plan!.confirm[0]?.candidate.uid, "leg");
});

test("auto-equip preview never takes the off-hand away without asking (D117)", () => {
  // O guerreiro de espada e escudo acha um martelo de duas mãos muito melhor que a espada dele.
  const h = at("guerreiro", 30, 10);
  assert.equal(h.equipment.secundaria?.offhand, "escudo");
  const hammer = {
    ...generateItem({ slot: "arma", family: "martelo" }, 30, "raro", half),
    uid: "two",
  };
  const plan = autoPlan({ ...h, bag: [hammer] });
  assert.ok(plan);
  assert.ok(!plan!.changes.some((c) => c.slot === "arma"));
  assert.equal(plan!.after.equipment.secundaria?.offhand, "escudo");
  assert.deepEqual(
    plan!.confirm.map((c) => [c.slot, c.candidate.uid, c.why]),
    [["arma", "two", "empunhadura"]],
  );
});

test("auto-equip preview pairs the weapon with the off-hand from the bag (D119)", () => {
  // O guerreiro que busca aguentar, de lança de duas mãos, com a espada e o escudo dele na mochila:
  // a espada sozinha não ganha da lança, o escudo não vai com a lança, e os dois juntos ganham.
  const h = at("guerreiro", 30, 10);
  const { arma: sword, secundaria: shield, ...rest } = h.equipment;
  assert.ok(sword && shield);
  const lance = {
    ...generateItem(
      { slot: "arma", family: "lanca" },
      sword.ilvl,
      sword.rarity,
      half,
    ),
    uid: "lance",
    // O mesmo refino da espada: o que separa as duas é a empunhadura.
    refine: sword.refine,
  };
  const spear = {
    ...h,
    equipment: { ...rest, arma: lance as typeof h.equipment.arma },
    bag: [sword, shield],
  };
  assert.equal(autoPlan({ ...spear, bag: [sword] })!.changes.length, 0);
  const plan = autoPlan(spear);
  assert.ok(plan);
  assert.deepEqual(
    plan!.changes.map((c) => [c.slot, c.from?.uid, c.to.uid]),
    [
      ["arma", "lance", sword.uid],
      ["secundaria", undefined, shield.uid],
    ],
  );
  assert.equal(plan!.confirm.length, 0);

  // O caçador de arco e aljava do começo acha adaga e escudo do nível dele: a troca tira a aljava,
  // então espera o ok, e a prévia leva o escudo que entra junto.
  const hunter = at("cacador", 30, 10);
  assert.equal(hunter.equipment.secundaria?.offhand, "aljava");
  const dagger = {
    ...generateItem({ slot: "arma", family: "adaga" }, 30, "raro", half),
    uid: "dagger",
  };
  const guard = {
    ...generateItem(
      { slot: "secundaria", offhand: "escudo" },
      30,
      "raro",
      half,
    ),
    uid: "guard",
  };
  const asked = autoPlan({ ...hunter, bag: [dagger, guard] });
  assert.ok(asked);
  assert.equal(asked!.changes.length, 0);
  assert.deepEqual(
    asked!.confirm.map((c) => [c.slot, c.candidate.uid, c.why, c.partner?.uid]),
    [["arma", "dagger", "empunhadura", "guard"]],
  );
});

test("belt: the three sizes heal the same per second (D35)", () => {
  const rows = beltOptions(at("cacador", 40, 20), "hp");
  assert.equal(rows.length, 3);
  const ps = rows.map((r) => Math.round(r.perSecond));
  assert.ok(Math.max(...ps) - Math.min(...ps) <= 1);
  assert.equal(rows.find((r) => r.equipped)?.size, "pequena");
});

test("evolution: the milestone and the points that still fit", () => {
  // Um herói da build antiga: na nova, a evolução não espera os pontos (pointsLeft: null).
  const h = atOld("cacador", 15, 20);
  const c = evolveCheck(h);
  assert.equal(c.next, 2);
  assert.equal(c.milestone?.ok, true);
  assert.ok(c.pointsLeft !== null && c.pointsLeft > 0);
  assert.equal(c.ok, false);
});

test("dungeons: a run has the 4 rooms", () => {
  assert.equal(runRooms("cacada-1", 1).length, 4);
});

test("item icons: 32×32, every family drawn, outline around the shape", () => {
  for (const s of [
    "espada",
    "arco",
    "cajado",
    "escudo",
    "elmo-pesada",
    "botas-leve",
    "anel",
    "colar",
  ]) {
    const px = iconPixels({ silhouette: s, material: "Bronze" });
    assert.equal(px.length, ICON * ICON);
    const filled = px.filter((p) => p && p !== OUTLINE).length;
    assert.ok(filled > 40, `${s} has a body`);
    assert.ok(px.includes(OUTLINE), `${s} has an outline`);
  }
});

test("rarity and comparison colors pass 4.5:1 on every game background", async () => {
  const { GAME_BG, GAME_DOWN, GAME_UP, RARITY, contrast } =
    await import("./gameTheme.ts");
  for (const bg of GAME_BG)
    for (const c of [
      GAME_UP,
      GAME_DOWN,
      ...Object.values(RARITY).map((r) => r.color),
    ])
      assert.ok(
        contrast(c, bg) >= 4.5,
        `${c} on ${bg}: ${contrast(c, bg).toFixed(2)}`,
      );
  // Forma além da cor: cada raridade tem marcador ou moldura diferente.
  assert.equal(new Set(Object.values(RARITY).map((r) => r.frame)).size, 5);
});

// ------------------------------------------------------------ a identidade das classes (D150)

test("identidade visual (D150): a cor de cada classe passa 4,5:1 nos fundos do jogo", async () => {
  const { CLASS_COLOR, CLASS_IDS } =
    await import("@muchat/space-core/game/ot/balance");
  const { GAME_BG, contrast } = await import("./gameTheme.ts");
  for (const cls of CLASS_IDS)
    for (const bg of GAME_BG)
      assert.ok(
        contrast(CLASS_COLOR[cls], bg) >= 4.5,
        `${cls} em ${bg}: ${contrast(CLASS_COLOR[cls], bg).toFixed(2)}`,
      );
});

test("identidade visual (D150): o brasão do guerreiro é 16×16, na cor dele e com contorno", async () => {
  const { classTones } = await import("@muchat/space-core/game/ot/balance");
  const { EMBLEM, classEmblemPixels } = await import("./pixelArt.ts");
  const px = classEmblemPixels("guerreiro")!;
  assert.equal(px.length, EMBLEM * EMBLEM);
  const tones = classTones("guerreiro");
  // O pano é a maior parte do desenho e é da cor da classe.
  const own = px.filter((p) => p && tones.includes(p)).length;
  const filled = px.filter((p) => p && p !== OUTLINE).length;
  assert.ok(filled >= 90, `corpo: ${filled}`);
  assert.ok(own / filled > 0.6, `cor da classe: ${own} de ${filled}`);
  assert.ok(px.includes(OUTLINE));
  // A borda da grade fica livre: o contorno nunca é cortado.
  for (let i = 0; i < EMBLEM; i++)
    for (const cell of [
      px[i],
      px[(EMBLEM - 1) * EMBLEM + i],
      px[i * EMBLEM],
      px[i * EMBLEM + EMBLEM - 1],
    ])
      assert.ok(!cell || cell === OUTLINE);
});

test("identidade visual (D151): as nove classes têm brasão, cada um o seu e na cor da classe", async () => {
  const { CLASS_IDS, classTones } =
    await import("@muchat/space-core/game/ot/balance");
  const { EMBLEM, classEmblemPixels } = await import("./pixelArt.ts");
  const seen = new Set<string>();
  for (const cls of CLASS_IDS) {
    const px = classEmblemPixels(cls);
    assert.equal(px.length, EMBLEM * EMBLEM, cls);
    const tones = classTones(cls);
    const own = px.filter((p) => p && tones.includes(p)).length;
    const filled = px.filter((p) => p && p !== OUTLINE).length;
    // Um desenho com corpo (não um risco) e em que a cor da classe é o que mais aparece.
    assert.ok(filled >= 48, `${cls}: corpo ${filled}`);
    assert.ok(
      own / filled >= 0.45,
      `${cls}: cor da classe ${own} de ${filled}`,
    );
    // A borda da grade fica livre: o contorno nunca é cortado.
    for (let i = 0; i < EMBLEM; i++)
      for (const cell of [
        px[i],
        px[(EMBLEM - 1) * EMBLEM + i],
        px[i * EMBLEM],
        px[i * EMBLEM + EMBLEM - 1],
      ])
        assert.ok(!cell || cell === OUTLINE, cls);
    // O formato distingue sem a cor: a silhueta de cada um é só dele.
    const shape = px.map((p) => (p ? "#" : ".")).join("");
    assert.ok(!seen.has(shape), `${cls}: silhueta repetida`);
    seen.add(shape);
  }
});

// ------------------------------------------------------------ a build nova (Fase 3 do rework)

test("build nova: o guerreiro tem a tela nova, com as 8 skills e as 3 trilhas", () => {
  const h = newBuildHero(at("guerreiro", 60, 30))!;
  assert.ok(h);
  assert.equal(oldBuildHero(h), null);
  // O herói que o banco ainda não leu segue na tela antiga.
  assert.equal(newBuildHero(atOld("cacador", 10, 8)), null);
  const rows = buildRows(h);
  assert.equal(rows.length, 8);
  // Recém-criado é T1: só as do T1 aprendidas, as outras dizem o tier.
  assert.ok(rows.some((r) => r.learned));
  assert.ok(rows.some((r) => !r.learned && r.content.tier > 1));
  assert.equal(buildTracks(h).length, 3);
  assert.equal(pending(h).skillPoints, 29);
  assert.equal(buildBudget(h).free, 29);
  // A evolução pede só o marco de job: os pontos guardados não atrapalham.
  const c = evolveCheck(h);
  assert.equal(c.pointsLeft, null);
  assert.equal(c.ok, true);
});

test("build nova: um rank marcado sobe o número e a mana; o nó de vida entra na ficha", () => {
  const h = newBuildHero(at("guerreiro", 60, 30))!;
  const row = buildRows(h).find(
    (r) => r.learned && r.numbers.main.kind === "dano",
  )!;
  const s = stageBuildSpend(h, h.skills, {
    kind: "rank",
    skill: row.content.id,
  });
  assert.ok(s.ok);
  if (!s.ok) return;
  const after = buildRows(h, s.skills).find(
    (r) => r.content.id === row.content.id,
  )!;
  assert.equal(after.rank, 2);
  assert.ok(after.numbers.main.value > row.numbers.main.value);
  assert.ok(after.numbers.mana > row.numbers.mana);
  assert.equal(buildBudget(h, s.skills).spent, 1);
  // A bifurcação I pede rank 4: a regra do servidor recusa antes.
  const early = stageBuildSpend(h, h.skills, {
    kind: "bifurcacao",
    skill: row.content.id,
    fork: 0,
    pick: "a",
  });
  assert.equal(early.ok, false);
  // Bastião, 2º nó de número: vida.
  const hp = stageBuildSpend(h, h.skills, {
    kind: "fundamental",
    track: "bastiao",
    index: 1,
  });
  assert.ok(hp.ok);
  if (hp.ok)
    assert.ok(derivedOf({ ...h, skills: hp.skills }).hp > derivedOf(h).hp);
});

test("builds salvas: a tela mostra a vaga em uso, a guardada com os pontos dela e a vazia", () => {
  const h = newBuildHero(at("guerreiro", 60, 30))!;
  // Herói de antes da troca existir: a build dele é a vaga 1, a outra está vazia. A terceira
  // aparece fechada até a classe abri-la no Mestre (D149).
  const locked = {
    slot: 2,
    active: false,
    empty: true,
    spent: 0,
    locked: true,
  };
  assert.deepEqual(buildSlots(h), [
    { slot: 0, active: true, empty: false, spent: 0 },
    { slot: 1, active: false, empty: true, spent: 0 },
    locked,
  ]);
  const spent = stagePlan(h, h.skills, recommendedPlans(h).fit!).skills;
  const cost = buildBudget(h, spent).spent;
  assert.ok(cost > 0);
  const r = swapBuildV2(h.cls, spent, 1);
  assert.ok(r.ok);
  const two = newBuildHero({ ...h, skills: r.skills })!;
  const rows = buildSlots(two);
  assert.deepEqual(rows, [
    { slot: 0, active: false, empty: false, spent: cost },
    { slot: 1, active: true, empty: false, spent: 0 },
    locked,
  ]);
  // Na vaga nova todos os pontos do job estão livres de novo.
  assert.equal(buildBudget(two).free, 29);
});

test("terceira vaga (D149): o Mestre mostra o preço e o que falta, e a vaga aberta entra na lista", () => {
  const h = newBuildHero(at("guerreiro", 60, 30))!;
  const price = B.cfg.build.extraSlotGold;
  // Sem o ouro: a oferta diz quanto falta.
  const poor = buildSlotOffer({ ...h, gold: 250_000 })!;
  assert.deepEqual(poor, {
    owned: 2,
    max: 3,
    open: true,
    cost: price,
    missing: price - 250_000,
  });
  assert.equal(buildSlotOffer({ ...h, gold: price })!.missing, 0);
  // Comprada: a oferta fecha e a lista mostra a terceira como vaga vazia, sem cadeado.
  const bought = buyBuildSlot({ ...h, gold: price });
  assert.ok(bought.ok);
  const three = newBuildHero(bought.hero)!;
  assert.equal(three.gold, 0);
  assert.deepEqual(buildSlotOffer(three), {
    owned: 3,
    max: 3,
    open: false,
    cost: price,
    missing: price,
  });
  assert.deepEqual(buildSlots(three), [
    { slot: 0, active: true, empty: false, spent: 0 },
    { slot: 1, active: false, empty: true, spent: 0 },
    { slot: 2, active: false, empty: true, spent: 0 },
  ]);
});

test("build nova: a build recomendada marca o que cabe nos pontos livres, sem passar", () => {
  const h = newBuildHero(at("guerreiro", 60, 30))!;
  const { plans, fit } = recommendedPlans(h);
  assert.equal(plans.length, 3);
  assert.ok(fit);
  const r = stagePlan(h, h.skills, fit!);
  const cost = r.bought.reduce((n, x) => n + buildCost(x), 0);
  assert.ok(cost > 0 && cost <= 29);
  assert.equal(buildBudget(h, r.skills).spent, cost);
  // Para só quando falta ponto para a próxima compra (a mais cara custa 10).
  assert.ok(29 - cost < 10, `${29 - cost} pontos parados`);
  // Marcar de novo por cima não acha mais nada que caiba.
  assert.equal(stagePlan(h, r.skills, fit!).bought.length, 0);
});

test("D120: o padre que só evoluiu vê a Luz de Masmorra como a build dele, não o Resguardo", () => {
  let hero = at("padre", 60, 45);
  for (let e = evolveTier(hero); e.ok; e = evolveTier(hero)) hero = e.hero;
  const h = newBuildHero(hero)!;
  // No job 20 o jogo pôs o Purificar no slot livre: não foi escolha dele.
  assert.deepEqual(h.skills.slots, [
    "curar",
    "luz-sagrada",
    "escudo-sagrado",
    "purificar",
  ]);
  assert.equal(recommendedPlans(h).fit?.id, "luz-de-masmorra");
  // Quem pôs a Bênção no lugar da Luz Sagrada e ficou com o Purificar escolheu prevenir.
  const chosen = h.skills.slots.map((id) =>
    id === "luz-sagrada" ? "bencao" : id,
  );
  assert.equal(
    recommendedPlans({ ...h, skills: { ...h.skills, slots: chosen } }).fit?.id,
    "resguardo",
  );
});

test("D118: o assassino de katar com a Esquiva recebe o Duelista, e o de escudo também, sem a build pedir escudo", () => {
  const h = newBuildHero(at("assassino", 60, 30))!;
  // O herói de referência veste o katar e nasce com a Esquiva Sombria nos slots.
  assert.equal(h.equipment.arma?.family, "katar");
  assert.ok(h.skills.slots.includes("esquiva-sombria"));
  const two = recommendedPlans(h);
  assert.equal(two.fit?.id, "duelista-solo");
  assert.equal(two.fit?.wield, "duasMaos");
  assert.equal(two.also, false);
  // Sem a Esquiva nos slots, de duas mãos é o Carrasco.
  const noDodge = h.skills.slots.filter((id) => id !== "esquiva-sombria");
  assert.equal(
    recommendedPlans({ ...h, skills: { ...h.skills, slots: noDodge } }).fit?.id,
    "carrasco",
  );
  // De espada e escudo a build segue sendo a dele, e a tela diz que ela serve também à arma dele.
  const sword = {
    ...generateItem({ slot: "arma", family: "espada" }, 60, "raro", half),
    uid: "sword",
  };
  const shield = {
    ...generateItem(
      { slot: "secundaria", offhand: "escudo" },
      60,
      "raro",
      half,
    ),
    uid: "shield",
  };
  const guarded = recommendedPlans({
    ...h,
    equipment: {
      ...h.equipment,
      arma: sword as typeof h.equipment.arma,
      secundaria: shield as typeof h.equipment.secundaria,
    },
    skills: { ...h.skills, slots: noDodge },
  });
  assert.equal(guarded.fit?.id, "duelista-solo");
  assert.equal(guarded.also, true);
});

test("build nova: a build recomendada do paladino de escudo sai das skills dos slots", () => {
  const h = newBuildHero(at("paladino", 60, 30))!;
  const withSlots = (slots: string[]) =>
    recommendedPlans({ ...h, skills: { ...h.skills, slots } });
  assert.equal(withSlots([]).plans.length, 4);
  // Quem não leva skill de proteção de grupo caça sozinho: o Juiz de escudo.
  assert.equal(
    withSlots(["golpe-sagrado", "consagracao"]).fit?.id,
    "juiz-de-escudo",
  );
  // Com a Bênção da Égide ou a Devoção num slot, a Égide.
  assert.equal(
    withSlots(["golpe-sagrado", "bencao-da-egide"]).fit?.id,
    "egide-de-regiao",
  );
});

test("build nova: a ficha mostra a IA que a build compila, não a de base da skill", () => {
  const h = newBuildHero(at("assassino", 300, 150))!;
  const emboscada = (skills: typeof h.skills) =>
    buildRows(h, skills).find((r) => r.content.id === "emboscada")!;
  // No tier 3, com a Emboscada no rank 8: as duas bifurcações já podem ser escolhidas.
  const learned = {
    ...h.skills,
    tier: 3 as const,
    ranks: { ...h.skills.ranks, emboscada: 8 },
  };
  const combo5 = { kind: "recurso", min: 5 };
  assert.deepEqual(emboscada(learned).ai, [combo5]);
  // Garrote (bifurcação I, opção B): sai sempre que está pronta.
  const garrote = { ...learned, forks: { emboscada: ["b" as const, null] } };
  assert.deepEqual(emboscada(garrote).ai, [{ kind: "sempre" }]);
  // Sentença de Morte (a especialização final do Carrasco): também no alvo quase morto.
  const sentenca = {
    ...learned,
    tree: {
      carrasco: {
        f: [0, 0, 0, 0],
        n: [false, false, false, false],
        s: false,
        final: true,
      },
    },
  };
  assert.deepEqual(emboscada(sentenca).ai, [
    combo5,
    { kind: "alvoAbaixo", pct: 0.25 },
  ]);
  // A regra que o jogador escreveu é a que a luta recebe; a padrão (a que o editor restaura) segue
  // sendo a da build.
  const custom = {
    ...garrote,
    ai: { emboscada: [{ kind: "soEmChefe" as const }] },
  };
  const row = emboscada(custom);
  assert.deepEqual(row.ai, [{ kind: "sempre" }]);
  assert.deepEqual(row.numbers.def.condition, [{ kind: "soEmChefe" }]);
});

test("perks de lendário (D90): o mesmo perk em dois itens aparece nos dois, e só o maior vale", () => {
  const h = at("mago", 300, 120);
  const piece = (
    slot: "elmo" | "botas" | "colar",
    perk: { skill: string; value: number; v?: 2 },
  ) => ({
    ...generateItem(
      slot === "colar" ? { slot } : { slot, weight: "leve" },
      300,
      "lendario",
      { next: () => 0.5 },
    ),
    uid: id(),
    perks: [perk],
  });
  const worn: HeroV5 = {
    ...h,
    equipment: {
      ...h.equipment,
      // O do elmo foi rolado antes da D90 (30%, o meio da faixa de antes): hoje vale 9%.
      elmo: piece("elmo", { skill: "seta-arcana", value: 0.3 }),
      botas: piece("botas", { skill: "seta-arcana", value: 0.12, v: 2 }),
      colar: piece("colar", { skill: "meteoro", value: 0.2, v: 2 }),
    } as HeroV5["equipment"],
  };
  const seta = skillPerkSources(worn, "seta-arcana");
  assert.deepEqual(
    seta.map((p) => [p.slot, p.value, p.active]),
    [
      ["elmo", "9%", false],
      ["botas", "12%", true],
    ],
  );
  assert.equal(seta[1]!.text, "Seta Arcana +12%.");
  assert.equal(seta[1]!.range, "de 6% a 12%");
  const meteoro = skillPerkSources(worn, "meteoro");
  assert.deepEqual(
    meteoro.map((p) => [p.slot, p.active]),
    [["colar", true]],
  );
  assert.deepEqual(skillPerkSources(worn, "nevasca"), []);
});

test("Regra vestida (D146): a da classe aparece uma vez, com o item; a de outra classe não", () => {
  const h = at("mago", 300, 120);
  const piece = (slot: "elmo" | "botas" | "colar", skill: string) => ({
    ...generateItem(
      slot === "colar" ? { slot } : { slot, weight: "leve" },
      300,
      "lendario",
      { next: () => 0.5 },
    ),
    uid: id(),
    perks: [{ skill, value: 1, v: 2 as const }],
  });
  assert.deepEqual(wornRules(h), []);
  const worn: HeroV5 = {
    ...h,
    equipment: {
      ...h.equipment,
      elmo: piece("elmo", "sintonia-curta"),
      botas: piece("botas", "sintonia-curta"),
      colar: piece("colar", "setimo-portal"),
    } as HeroV5["equipment"],
  };
  const rules = wornRules(worn);
  assert.deepEqual(
    rules.map((r) => [r.id, r.name]),
    [["sintonia-curta", "Sintonia Curta"]],
  );
  assert.match(rules[0]!.text, /^a Sobrecarga sai na segunda magia/);
  assert.ok(rules[0]!.item.length > 0);
  // E nenhuma skill a lista como perk dela: a Regra é da classe.
  assert.deepEqual(skillPerkSources(worn, "seta-arcana"), []);
});

test("Elo vestido (D147): aparece depois da Regra; fora dos slots a skill que dispara, sai parado com o nome dela", () => {
  const h = at("mago", 300, 120);
  const piece = (slot: "anel" | "colar" | "elmo", skill: string) => ({
    ...generateItem(
      slot === "elmo" ? { slot, weight: "leve" } : { slot },
      300,
      "lendario",
      { next: () => 0.5 },
    ),
    uid: id(),
    perks: [{ skill, value: 1, v: 2 as const }],
  });
  const others = h.skills.slots.filter((x) => x !== "meteoro");
  const wear = (slots: string[]): HeroV5 => ({
    ...h,
    skills: { ...h.skills, slots },
    equipment: {
      ...h.equipment,
      // O Elo vem antes na ordem dos itens e mesmo assim sai depois da Regra.
      elmo: piece("elmo", "choque-termico"),
      colar: piece("colar", "sintonia-curta"),
      // O Elo de outra classe fica no item.
      anel: piece("anel", "veia-aberta"),
    } as HeroV5["equipment"],
  });
  // Com o Meteoro num slot, o Elo vale.
  const on = wornRules(wear([...others.slice(0, 3), "meteoro"]));
  assert.deepEqual(
    on.map((r) => [r.id, r.kind, r.name, r.needs]),
    [
      ["sintonia-curta", "regra", "Sintonia Curta", undefined],
      ["choque-termico", "elo", "Choque Térmico", undefined],
    ],
  );
  assert.match(on[1]!.text, /^o Meteoro causa \+30% de dano em inimigo Gelado/);
  assert.ok(on[1]!.item.length > 0);
  // Sem ele, o Elo segue na lista, parado, e diz a skill que falta. A Regra não depende de slot.
  const off = wornRules(wear(others.slice(0, 4)));
  assert.deepEqual(
    off.map((r) => [r.id, r.needs]),
    [
      ["sintonia-curta", undefined],
      ["choque-termico", ["Meteoro"]],
    ],
  );
  // Nenhuma skill lista o Elo como perk dela, nem a que o dispara.
  assert.deepEqual(skillPerkSources(wear(others.slice(0, 4)), "meteoro"), []);
});

test("Terceira via vestida (D148): sai depois do Elo, com a bifurcação que toma; fora dos slots a skill, sai parada", () => {
  const h = at("mago", 300, 120);
  const piece = (slot: "anel" | "colar" | "elmo" | "botas", skill: string) => ({
    ...generateItem(
      slot === "elmo" || slot === "botas" ? { slot, weight: "leve" } : { slot },
      300,
      "lendario",
      { next: () => 0.5 },
    ),
    uid: id(),
    perks: [{ skill, value: 1, v: 2 as const }],
  });
  const others = h.skills.slots.filter((x) => x !== "meteoro");
  const wear = (slots: string[]): HeroV5 => ({
    ...h,
    skills: { ...h.skills, slots },
    equipment: {
      ...h.equipment,
      // A via vem antes na ordem dos itens e mesmo assim sai por último.
      elmo: piece("elmo", "estrela-cadente"),
      botas: piece("botas", "choque-termico"),
      colar: piece("colar", "sintonia-curta"),
      // A via de outra classe fica no item.
      anel: piece("anel", "avalanche"),
    } as HeroV5["equipment"],
  });
  const on = wornRules(wear([...others.slice(0, 3), "meteoro"]));
  assert.deepEqual(
    on.map((r) => [r.id, r.kind, r.name, r.needs]),
    [
      ["sintonia-curta", "regra", "Sintonia Curta", undefined],
      ["choque-termico", "elo", "Choque Térmico", undefined],
      ["estrela-cadente", "via", "Estrela Cadente", undefined],
    ],
  );
  // A ficha diz o lugar; a caixa da bifurcação recebe só o que a opção C faz.
  assert.match(
    on[2]!.text,
    /^no lugar da 2ª bifurcação de Meteoro, o Meteoro cai sem conjuração/,
  );
  assert.deepEqual(on[2]!.fork, {
    skill: "meteoro",
    index: 1,
    text: "O Meteoro cai sem conjuração e com metade da recarga, com 60% do dano.",
  });
  assert.equal(on[0]!.fork, undefined);
  assert.equal(on[1]!.fork, undefined);
  // Sem o Meteoro num slot, a via e o Elo seguem na lista, parados.
  const off = wornRules(wear(others.slice(0, 4)));
  assert.deepEqual(
    off.map((r) => [r.id, r.needs]),
    [
      ["sintonia-curta", undefined],
      ["choque-termico", ["Meteoro"]],
      ["estrela-cadente", ["Meteoro"]],
    ],
  );
  // Nenhuma skill lista a via como perk dela.
  assert.deepEqual(skillPerkSources(wear(others.slice(0, 4)), "meteoro"), []);
});
