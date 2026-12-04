import assert from "node:assert/strict";
import test from "node:test";

import { clockText, runStory, shareText } from "./runStory.ts";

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
