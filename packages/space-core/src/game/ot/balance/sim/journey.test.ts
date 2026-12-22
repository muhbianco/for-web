import assert from "node:assert/strict";
import test from "node:test";

import { simulateJourney } from "./journey.ts";

// A jornada do jogador (P81): o simulador roda e o herói novo sai do lugar com o kit de referência (D37).

test("P86: o mago solo (com Dojô) passa das Caçadas 30 e 40 sem empacar", () => {
  // Com as faixas de poção antigas (20–34) o mago morria na Caçada 30 e a jornada parava no L30.
  // Com as de 10 em 10, regerar o aperto das Caçadas do 40 ao 90 (gen-edge --write) endurece os
  // monstros pelo herói no limite e o mago volta a parar, no L41: as Caçadas do aperto ficaram como
  // estavam (26/11/2026). Se este teste cair depois de um gen-edge, é isso.
  const r = simulateJourney("mago", { proficiency: "dojo", to: 50, maxRuns: 900 });
  assert.equal(r.stuckAt, null, `o mago empacou no L${r.stuckAt}`);
  assert.ok(r.reached >= 50, `mago: L${r.reached}`);
});

test("jornada: o guerreiro e o padre novos chegam ao L20 sem empacar, com o equipamento refinado", () => {
  // D130: a média de seis sementes, não a semente 1. O refino no L20 depende do que o herói acabou
  // de vestir e vai de 2,3 a 2,9 por semente; com a derrota pagando metade o caminho da jornada
  // mudou e a semente 1 do guerreiro caiu em 2,4, com a média igual (2,75 antes, 2,73 agora, em 12).
  const SEEDS = [1, 2, 3, 4, 5, 6];
  for (const cls of ["guerreiro", "padre"] as const) {
    let refine = 0;
    for (const seed of SEEDS) {
      const r = simulateJourney(cls, { to: 20, maxRuns: 400, seed });
      assert.equal(r.stuckAt, null, `${cls}, semente ${seed}`);
      assert.ok(r.reached >= 20, `${cls}, semente ${seed}: L${r.reached}`);
      const l20 = r.marks.find((m) => m.level === 20)!;
      assert.ok(
        l20.refine >= 4,
        `${cls}, semente ${seed}: refino ${l20.refine}`,
      );
      refine += l20.refine;
    }
    // D158: na escada de 20 os números dobram (5 é o 2,5 de antes).
    // 2,5 e não 3: na build nova o guerreiro chega ao L20 em 57 corridas, não em 70 (três skills no
    // T1 e a Fúria), e com menos corridas juntou menos minério: refino 2,9 no L20 e 4 no L30.
    const mean = refine / SEEDS.length;
    assert.ok(mean >= 5, `${cls}: refino médio ${mean.toFixed(2)}`);
  }
});

// D95: a jornada solo inteira. Com as tabelas regeradas na build nova (D91) e sem o piso de quem chega,
// o Cataclismo do chefe da Caçada vinha antes de o herói de equipamento atrasado matá-lo: o paladino
// parava no 50, o druida e o guerreiro no 80, o padre e o mago entre o 50 e o 90. Se este teste cair
// depois de um gen-edge, é a Caçada que ficou dura para quem veste os itens da Caçada de baixo.
test("D95: as sete classes chegam ao 100 sozinhas, com o Dojô em dia, sem empacar", () => {
  for (const cls of [
    "guerreiro",
    "paladino",
    "padre",
    "druida",
    "mago",
    "cacador",
    "assassino",
  ] as const) {
    const r = simulateJourney(cls, { proficiency: "dojo", to: 100 });
    assert.equal(r.stuckAt, null, `${cls} empacou no L${r.stuckAt}`);
    assert.ok(r.reached >= 100, `${cls}: L${r.reached}`);
  }
});

// D101 (Fase 5): o Monge nasceu fora da calibragem; a jornada solo dele é a prova de que as Caçadas
// feitas para as sete não o param. Sem cura própria, a conta dele é a de poção (27% do ouro até o
// 200, contra 6% do guerreiro): a trava é não empacar, não o custo.
test("D101: o Monge chega ao 100 sozinho, com o Dojô em dia, sem empacar", () => {
  const r = simulateJourney("monge", { proficiency: "dojo", to: 100 });
  assert.equal(r.stuckAt, null, `empacou no L${r.stuckAt}`);
  assert.ok(r.reached >= 100, `L${r.reached}`);
});

// D102 (Fase 5): o Alquimista também nasceu fora da calibragem. Com a adaga pedindo FOR ele empacava
// no 90 (o Cataclismo da Caçada 80 chegava com o chefe a 0,3% da vida); a regra da classe (o ATQ dele
// vem da DES com qualquer arma) é o que este teste guarda. A conta dele é a de poção: 30% do ouro até
// o 100, contra 18% do padre.
test("D102: o Alquimista chega ao 100 sozinho, com o Dojô em dia, sem empacar", () => {
  const r = simulateJourney("alquimista", { proficiency: "dojo", to: 100 });
  assert.equal(r.stuckAt, null, `empacou no L${r.stuckAt}`);
  assert.ok(r.reached >= 100, `L${r.reached}`);
});

// D117: a jornada em grupo (caça sozinho até a primeira Masmorra e depois é o tanque de um grupo de
// quatro, com padre, mago e caçador). O "escolher o melhor sozinho" trocava a espada com escudo dele
// por uma arma de duas mãos mais nova, a build virava a de dano e o grupo ficava sem tanque: em 3 de
// 11 sementes (1, 9 e 11, as que este teste roda) ele parava no 61 ou no 71, de lança.
test("D117: em grupo o guerreiro chega ao 100 de escudo no braço, sem empacar", () => {
  for (const seed of [1, 9, 11]) {
    const r = simulateJourney("guerreiro", {
      mode: "grupo",
      proficiency: "dojo",
      to: 100,
      seed,
    });
    assert.equal(r.stuckAt, null, `semente ${seed}: empacou no L${r.stuckAt}`);
    assert.ok(r.reached >= 100, `semente ${seed}: L${r.reached}`);
    assert.equal(
      r.hero.equipment.secundaria?.offhand,
      "escudo",
      `semente ${seed}: sem escudo`,
    );
  }
});

// D116: o padre de build de cura caça sozinho até a primeira Masmorra. Com a Luz Sagrada a 5% da
// mana-base ele parava no 12, com 64% do ouro em poção.
test("D116: em grupo o padre chega ao 100 sem empacar", () => {
  const r = simulateJourney("padre", {
    mode: "grupo",
    proficiency: "dojo",
    to: 100,
  });
  assert.equal(r.stuckAt, null, `empacou no L${r.stuckAt}`);
  assert.ok(r.reached >= 100, `L${r.reached}`);
});

// D120: o padre empacava no 90 em 2 de 8 sementes (a 2 e a 8), por dois vícios do simulador. O
// Purificar que o jogo põe no slot livre no job 20 dava a ele a build de quem previne no lugar da de
// grupo, e o jogador simulado nunca dava o ok à troca do cetro Lendário do 40, que ia até o 90.
test("D120: em grupo o padre chega ao 100 nas sementes em que empacava, de Luz de Masmorra e sem arma velha", () => {
  for (const seed of [2, 8]) {
    const r = simulateJourney("padre", {
      mode: "grupo",
      proficiency: "dojo",
      to: 100,
      seed,
    });
    assert.equal(r.stuckAt, null, `semente ${seed}: empacou no L${r.stuckAt}`);
    assert.ok(r.reached >= 100, `semente ${seed}: L${r.reached}`);
    const slots = r.hero.skills.slots;
    assert.ok(
      slots.includes("santuario") && !slots.includes("purificar"),
      `semente ${seed}: [${slots.join(", ")}]`,
    );
    const arma = r.hero.equipment.arma!;
    assert.ok(
      arma.ilvl >= r.reached - 30,
      `semente ${seed}: arma de nível de item ${arma.ilvl}`,
    );
  }
});

// D118: a build de caçar sozinho do assassino (Duelista solo) é medida no katar e não pede escudo. De
// espada e escudo, como a referência vestia, a mesma build caçava de 15% a 28% mais devagar.
test("D118: sozinho o assassino chega ao 100 de katar, e a jornada soma o tempo de luta", () => {
  const r = simulateJourney("assassino", {
    mode: "solo",
    proficiency: "dojo",
    to: 100,
  });
  assert.equal(r.stuckAt, null, `empacou no L${r.stuckAt}`);
  assert.ok(r.reached >= 100, `L${r.reached}`);
  assert.equal(r.hero.equipment.arma?.family, "katar");
  assert.equal(r.hero.equipment.secundaria, undefined);
  // Nas nove sementes medidas, de 20,5 a 21,2 horas de luta até o 100 (de 24 a 28 até a D125, com o
  // XP da Caçada recomendada caindo a cada nível).
  const hours = r.seconds / 3600;
  assert.ok(hours > 15 && hours < 28, `${hours.toFixed(1)} h de luta`);
});

test('D123: quem segue o selo "Recomendada" do jogo sobe sem empacar, sozinho e em grupo', () => {
  // O jogador que só entra na DG que a tela marca como recomendada, sem recuar depois da derrota.
  // Com o selo em R − 5 (até a D123) o mago empacava no 6, na Caçada 10 a que o jogo o mandava no 5,
  // e em grupo ninguém passava do 56 (as Masmorras do nível mínimo).
  for (const [cls, mode] of [
    ["mago", "solo"],
    ["guerreiro", "solo"],
    ["padre", "grupo"],
    ["mago", "grupo"],
  ] as const) {
    const r = simulateJourney(cls, {
      mode,
      proficiency: "dojo",
      to: 60,
      follow: "selo",
    });
    assert.equal(r.stuckAt, null, `${cls} ${mode}: empacou no L${r.stuckAt}`);
    assert.equal(r.reached, 60, `${cls} ${mode}: L${r.reached}`);
    assert.ok(
      r.losses <= 5,
      `${cls} ${mode}: ${r.losses} derrotas seguindo o selo`,
    );
  }
});

// O guerreiro que segue o selo sozinho até o 70: a mesma jornada serve à D125 e à D128.
let soloSealed70: ReturnType<typeof simulateJourney> | undefined;
const soloSealedTo70 = () =>
  (soloSealed70 ??= simulateJourney("guerreiro", {
    mode: "solo",
    proficiency: "dojo",
    to: 70,
    follow: "selo",
  }));

test("D125: quem segue o selo sozinho não bate num muro de XP ao sair da zona de entrada", () => {
  // Até a D125 o XP da Caçada recomendada caía a cada nível do herói: do 30 ao 40 eram 71 corridas e
  // do 40 ao 50, na mesma Caçada 30, 369 (5,5 h de luta contra 1,5 h); até o 70, 1.454 corridas.
  const r = soloSealedTo70();
  assert.equal(r.reached, 70);
  const runs = (from: number, to: number) =>
    r.reachedAt[to]!.runs - r.reachedAt[from]!.runs;
  // Cada trecho de dez níveis custa no máximo o dobro do anterior (medido: 63, 105, 125 e 185; até
  // a D128 o do 50 ao 60 eram 171).
  for (const from of [30, 40, 50]) {
    const [before, now] = [runs(from, from + 10), runs(from + 10, from + 20)];
    assert.ok(
      now <= before * 2,
      `do ${from + 10} ao ${from + 20}: ${now} corridas, depois de ${before}`,
    );
  }
  assert.ok(r.runs < 900, `${r.runs} corridas até o 70`);
});

test("D128: o nível 50 de quem segue o selo sozinho não custa quase o dobro do 49", () => {
  // No 50 o selo passa da Caçada 30 (passeio, 54 s por corrida) para a 40 (a primeira do aperto,
  // 93 s). Até a D128 a 40 ainda pagava 6% menos por corrida: o nível 49 custava 12 minutos de luta
  // e o 50, 22 (com cinco sementes, de 1,8 a 2,5 vezes o 49 conforme a classe), e dali ao 60 ficava
  // nisso. Com a distância cobrada aos poucos o 50 custa 15 (de 1,3 a 1,8 vezes) e sobe até os
  // mesmos 21 no 60.
  const r = soloSealedTo70();
  const minutes = (level: number) =>
    (r.reachedAt[level + 1]!.seconds - r.reachedAt[level]!.seconds) / 60;
  const hours = (from: number) =>
    (r.reachedAt[from + 10]!.seconds - r.reachedAt[from]!.seconds) / 3600;
  assert.ok(
    minutes(50) <= minutes(49) * 1.5,
    `o nível 49 custa ${minutes(49).toFixed(1)} min e o 50, ${minutes(50).toFixed(1)}`,
  );
  // Nenhum nível da ponte custa mais que o primeiro da Caçada seguinte: a subida é dentro da janela.
  for (let level = 50; level <= 60; level++)
    assert.ok(
      minutes(level) <= minutes(61) * 1.1,
      `o nível ${level} custa ${minutes(level).toFixed(1)} min e o 61, ${minutes(61).toFixed(1)}`,
    );
  // Os dez níveis: 1,8 h, 2,5 h e 3,8 h (até a D128, 1,8 h, 3,5 h e 3,6 h).
  assert.ok(
    hours(50) <= hours(40) * 1.7 && hours(60) <= hours(50) * 1.8,
    `${hours(40).toFixed(1)} h, ${hours(50).toFixed(1)} h e ${hours(60).toFixed(1)} h do 40 ao 70`,
  );
  assert.equal(r.losses, 0, `${r.losses} derrotas seguindo o selo`);
});

test("D126: o grupo que segue o selo não bate num muro de XP entre a Masmorra 40 e a 60", () => {
  // Não existe Masmorra no 50 (ali fica o Chefe de Região), então a 40 tem o selo até o 59. Até a
  // D126 o XP dela caía a cada nível do herói: do 40 ao 50 eram 35 corridas e 1,1 h de luta, e do 50
  // ao 60, na mesma Masmorra, 156 corridas e 3,3 h (os dez níveis seguintes, 45 corridas e 1,6 h).
  for (const cls of ["guerreiro", "mago"] as const) {
    const r = simulateJourney(cls, {
      mode: "grupo",
      proficiency: "dojo",
      to: 70,
      follow: "selo",
    });
    assert.equal(r.stuckAt, null, `${cls}: empacou no L${r.stuckAt}`);
    assert.equal(r.reached, 70, `${cls}: L${r.reached}`);
    const runs = (from: number) =>
      r.reachedAt[from + 10]!.runs - r.reachedAt[from]!.runs;
    const hours = (from: number) =>
      (r.reachedAt[from + 10]!.seconds - r.reachedAt[from]!.seconds) / 3600;
    // Medido: 31, 47 e 42 corridas; 1,0 h, 1,1 h e 1,5 h de luta. O trecho do 50 ao 60 fica entre
    // os vizinhos, e não três vezes acima deles.
    assert.ok(
      runs(50) <= runs(40) * 2 && runs(50) <= runs(60) * 1.5,
      `${cls}: ${runs(40)}, ${runs(50)} e ${runs(60)} corridas do 40 ao 70`,
    );
    assert.ok(
      hours(50) <= hours(40) * 1.5 && hours(50) <= hours(60),
      `${cls}: ${hours(40).toFixed(1)} h, ${hours(50).toFixed(1)} h e ${hours(60).toFixed(1)} h do 40 ao 70`,
    );
    assert.ok(r.losses <= 5, `${cls}: ${r.losses} derrotas seguindo o selo`);
  }
});
