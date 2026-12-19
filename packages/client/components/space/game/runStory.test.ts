import assert from "node:assert/strict";
import test from "node:test";

import {
  DRY_MAX,
  LOW_CALM,
  LOW_TIGHT_GROUP,
  LOW_TIGHT_HERO,
  WINDOW_MIN_CUT,
  clockText,
  potionsDry,
  runStory,
  shareText,
} from "./runStory.ts";

const meter = (o: Partial<Parameters<typeof runStory>[0]> = {}) => ({
  s: 120,
  dmg: [600, 300, 100],
  taken: [50, 900, 50],
  heal: [0, 20, 380],
  dmgBy: [
    { auto: 150, "tiro-carregado": 450 },
    { auto: 300 },
    { castigo: 100 },
  ],
  healBy: [{}, { pocao: 20 }, { curar: 300, pocao: 80 }],
  impact: [10, 70, 20],
  breaks: 2,
  ...o,
});

test("o resumo da corrida: quem fez mais dano, quem segurou, quem curou e a Postura", () => {
  const s = runStory(meter());
  assert.equal(s.seconds, 120);
  assert.equal(s.dps, 1000 / 120);
  assert.deepEqual(s.damage, {
    hero: 0,
    total: 600,
    share: 0.6,
    by: "tiro-carregado",
    byShare: 0.75,
  });
  assert.deepEqual(s.taken, {
    hero: 1,
    total: 900,
    share: 0.9,
    by: null,
    byShare: 0,
  });
  assert.equal(s.heal?.hero, 2);
  assert.equal(s.heal?.share, 0.95);
  assert.equal(s.heal?.by, "curar");
  assert.equal(s.heal?.byShare, 300 / 380);
  assert.equal(s.posture?.breaks, 2);
  assert.equal(s.posture?.lead?.hero, 1);
  assert.equal(s.posture?.lead?.share, 0.7);
});

test("o resumo da corrida: sozinho não há 'quem segurou'; sem cura e sem Postura as linhas somem", () => {
  const s = runStory(
    meter({
      dmg: [500],
      taken: [80],
      heal: [0],
      dmgBy: [{ auto: 500 }],
      healBy: [{}],
      impact: [0],
      breaks: 0,
    }),
  );
  assert.equal(s.taken, null);
  assert.equal(s.heal, null);
  assert.equal(s.posture, null);
  assert.equal(s.damage?.share, 1);
  assert.equal(s.damage?.by, "auto");
  assert.equal(s.damage?.byShare, 1);
});

test("o resumo da corrida: corrida sem dano nenhum, empate e Postura que não quebrou", () => {
  const empty = runStory(
    meter({
      s: 0,
      dmg: [0, 0],
      taken: [0, 0],
      heal: [0, 0],
      impact: [0, 0],
      breaks: 0,
    }),
  );
  assert.equal(empty.damage, null);
  assert.equal(empty.taken, null);
  assert.equal(empty.dps, 0);
  // No empate vale o primeiro (a ordem dos heróis na corrida).
  assert.equal(runStory(meter({ dmg: [300, 300, 0] })).damage?.hero, 0);
  // A barra encheu e não quebrou: a linha da Postura aparece com 0 quebras.
  const held = runStory(meter({ breaks: 0 }));
  assert.equal(held.posture?.breaks, 0);
  assert.equal(held.posture?.lead?.hero, 1);
});

test("o resumo da corrida: os textos de tempo e de fatia", () => {
  assert.equal(clockText(45), "45 s");
  assert.equal(clockText(161), "2 min 41 s");
  assert.equal(shareText(0.456), "46%");
  assert.equal(shareText(0.001), "1%");
  assert.equal(shareText(0), "0%");
  assert.equal(shareText(1), "100%");
});

test("o pior momento (D113): por um fio, folgado ou no meio; só de quem contou a corrida inteira", () => {
  const low = (o: object) => ({
    from: 1,
    s: 168,
    st: 3,
    hp: 0.6,
    up: 3,
    weak: 1,
    weakHp: 0.4,
    ...o,
  });
  const kind = (o: object, m: object = {}) =>
    runStory(meter({ low: low(o), ...m })).low?.kind;

  // O medidor de antes do D113, ou o de um servidor antigo, não traz o campo.
  assert.equal(runStory(meter()).low, null);
  assert.deepEqual(runStory(meter({ low: low({}) })).low, {
    s: 168,
    st: 3,
    hp: 0.6,
    up: 3,
    weak: 1,
    weakHp: 0.4,
    kind: "meio",
  });

  // Por um fio: alguém caído naquele segundo, um herói no limite, ou o grupo inteiro baixo.
  assert.equal(kind({ up: 2 }), "fio");
  assert.equal(kind({ weakHp: LOW_TIGHT_HERO }), "fio");
  assert.equal(kind({ weakHp: LOW_TIGHT_HERO + 0.01 }), "meio");
  assert.equal(kind({ hp: LOW_TIGHT_GROUP, weakHp: 0.3 }), "fio");
  assert.equal(kind({ hp: LOW_TIGHT_GROUP + 0.01, weakHp: 0.3 }), "meio");
  // Folga: a vida do grupo nunca desceu do limite de cima.
  assert.equal(kind({ hp: LOW_CALM, weakHp: 0.8 }), "folga");
  assert.equal(kind({ hp: LOW_CALM - 0.01, weakHp: 0.8 }), "meio");

  // Sozinho a vida do grupo é a do herói: o limite do grupo não vale, só o do herói.
  const solo = {
    dmg: [10],
    taken: [5],
    heal: [0],
    dmgBy: [{}],
    healBy: [{}],
    impact: [0],
  };
  assert.equal(kind({ up: 1, weak: 0, hp: 0.3, weakHp: 0.3 }, solo), "meio");
  assert.equal(kind({ up: 1, weak: 0, hp: 0.1, weakHp: 0.1 }, solo), "fio");

  // Quem abriu a corrida no meio não viu o começo: não há como dizer qual foi o pior momento.
  assert.equal(runStory(meter({ low: low({ from: 38 }) })).low, null);
  // O segundo em que todos caíram é a derrota, não um aperto.
  assert.equal(
    runStory(meter({ low: low({ up: 0, weak: -1, hp: 0, weakHp: 0 }) })).low,
    null,
  );
});

test("a janela da Postura (D114): a melhor da corrida, só de quem contou a corrida inteira", () => {
  const best = { s: 48, st: 3, cut: 0.31 };
  const win = (o: object = {}) => ({
    from: 1,
    cur: { s: 95, st: 3, cut: 0.04 },
    best,
    ...o,
  });
  const window = (o?: object) =>
    runStory(meter({ win: win(o) })).posture?.window;

  // O medidor de antes do D114, ou o de um servidor antigo, não traz o campo.
  assert.equal(runStory(meter()).posture?.window, null);
  assert.deepEqual(window(), best);
  // Quem abriu a corrida no meio pode ter perdido a melhor janela, ou um pedaço dela.
  assert.equal(window({ from: 38 }), null);
  // Nenhuma quebra ainda, ou uma janela em que quase nada saiu: o resumo não fala dela.
  assert.equal(window({ cur: null, best: null }), null);
  assert.equal(
    window({ best: { ...best, cut: WINDOW_MIN_CUT - 0.001 } }),
    null,
  );
  assert.equal(
    window({ best: { ...best, cut: WINDOW_MIN_CUT } })?.cut,
    WINDOW_MIN_CUT,
  );
});

test("as poções que acabaram (D137): quem largou com elas e bebeu todas, com o segundo do último gole", () => {
  const start = [
    { hp: 40, mp: 0 },
    { hp: 30, mp: 100 },
    { hp: 20, mp: 50 },
  ];
  const used = [
    { hp: 12, mp: 0 },
    { hp: 3, mp: 100 },
    { hp: 20, mp: 49 },
  ];
  const pot = [
    { hp: 190, mp: 0 },
    { hp: 77, mp: 185 },
    { hp: 120, mp: 191 },
  ];
  // O padre bebeu as 100 de mana (a última aos 185 s) e o mago, as 20 de vida (aos 120 s). O
  // guerreiro largou sem poção de mana: nada acabou, ele nunca teve.
  assert.deepEqual(potionsDry(start, used, { pot }), [
    { hero: 2, mana: false, s: 120 },
    { hero: 1, mana: true, s: 185 },
  ]);
  // Sobrou uma: não acabou.
  assert.deepEqual(
    potionsDry([{ hp: 5, mp: 5 }], [{ hp: 4, mp: 4 }], {
      pot: [{ hp: 9, mp: 9 }],
    }),
    [],
  );
  // Sem o medidor (servidor de antes, ou quem chegou depois do último gole) o resumo não diz quando,
  // e esses vão depois dos que têm hora.
  assert.deepEqual(potionsDry(start, used, {}), [
    { hero: 1, mana: true, s: 0 },
    { hero: 2, mana: false, s: 0 },
  ]);
  assert.deepEqual(
    potionsDry(start, used, {
      pot: [
        { hp: 0, mp: 0 },
        { hp: 0, mp: 0 },
        { hp: 120, mp: 0 },
      ],
    }),
    [
      { hero: 2, mana: false, s: 120 },
      { hero: 1, mana: true, s: 0 },
    ],
  );
  // Quem saiu da conta do fim (sem `used`) fica de fora; e o resumo não passa de `DRY_MAX` linhas.
  assert.deepEqual(
    potionsDry(start, [undefined, undefined, undefined], { pot }),
    [],
  );
  const many = Array.from({ length: 5 }, () => ({ hp: 1, mp: 1 }));
  const all = potionsDry(many, many, {
    pot: many.map((_, i) => ({ hp: 10 + i, mp: 50 + i })),
  });
  assert.equal(all.length, DRY_MAX);
  assert.deepEqual(
    all.map((d) => d.s),
    [10, 11, 12],
  );
});
