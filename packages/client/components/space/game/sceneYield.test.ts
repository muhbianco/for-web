import assert from "node:assert/strict";
import test from "node:test";

import {
  SCENE_YIELD_HOLD_MS,
  SCENE_YIELD_MIN_FRAMES,
  SCENE_YIELD_SLOW_RATIO,
  calmUntil,
  voiceTight,
} from "./sceneYield.ts";

// A cena cede à voz (Fase 7): a cena da corrida sai da frente quando a chamada aperta, e só então.

const busy = (ratio: number, frames = 100) => ({
  deepFilterStatFrames: frames,
  deepFilterSlowRatio: ratio,
});

test("guarda da voz: sem chamada ou com a voz folgada, a cena anima", () => {
  assert.equal(voiceTight(undefined), false);
  assert.equal(voiceTight(null), false);
  assert.equal(voiceTight({}), false);
  assert.equal(voiceTight(busy(0)), false);
  assert.equal(voiceTight(busy(SCENE_YIELD_SLOW_RATIO - 0.01)), false);
});

test("guarda da voz: quadros atrasados bem antes do limite que troca o motor da voz", () => {
  assert.equal(voiceTight(busy(SCENE_YIELD_SLOW_RATIO)), true);
  assert.equal(voiceTight(busy(0.5)), true);
  // A voz só troca o DeepFilter pelo RNNoise com 25% em 3 segundos seguidos; a cena cede antes.
  assert.ok(SCENE_YIELD_SLOW_RATIO < 0.25);
});

test("guarda da voz: segundo com poucos quadros (portão fechado) não é julgado", () => {
  assert.equal(voiceTight(busy(1, SCENE_YIELD_MIN_FRAMES - 1)), false);
  assert.equal(voiceTight(busy(1, SCENE_YIELD_MIN_FRAMES)), true);
  assert.equal(voiceTight({ deepFilterSlowRatio: 1 }), false);
});

test("guarda da voz: a calma dura a folga depois do último aperto e não encurta", () => {
  const t0 = 1_000_000;
  // Nada apertado: fica como estava.
  assert.equal(calmUntil(0, busy(0), t0), 0);
  // Apertou: calma até a folga passar.
  const a = calmUntil(0, busy(0.3), t0);
  assert.equal(a, t0 + SCENE_YIELD_HOLD_MS);
  // Voltou ao normal no segundo seguinte: o prazo não muda (a cena espera a folga).
  assert.equal(calmUntil(a, busy(0), t0 + 1000), a);
  // Apertou de novo no meio: o prazo anda para frente, nunca para trás.
  const b = calmUntil(a, busy(0.3), t0 + 5000);
  assert.equal(b, t0 + 5000 + SCENE_YIELD_HOLD_MS);
  assert.equal(calmUntil(b, busy(0.3), t0 + 4000), b);
  // A chamada acabou (sem estado): o prazo que valia segue até passar.
  assert.equal(calmUntil(b, undefined, t0 + 6000), b);
});
