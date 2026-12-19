import assert from "node:assert/strict";
import test from "node:test";

import { Rng } from "../../../rng.ts";
import { randomSource } from "../combat/fight.ts";
import type { FighterInput } from "../combat/types.ts";
import { dungeonById } from "../dungeons/catalog.ts";
import { balance as B } from "../formulas.ts";
import { createMonsters } from "../monsters/generate.ts";
import { belowLimitFighter } from "../sim/calibration.ts";
import { simulateRun } from "./simulate.ts";
import {
  SUPPLY_MARGIN,
  SUPPLY_SPARE,
  supplyCheck,
  supplyForecast,
} from "./supply.ts";

const M = createMonsters(B);
const party = (classes: readonly FighterInput["cls"][], level: number) =>
  classes.map((c) => belowLimitFighter(c, level, {}, B));
const withStock = (f: FighterInput, hp: number, mp: number): FighterInput => ({
  ...f,
  potions: { ...f.potions, stock: hp + mp, hpStock: hp, mpStock: mp },
});

// D140: medido em 30 corridas com estoque sem fim, na Masmorra 190: o padre do trio bebe 119 poções
// de mana em média (128 em 9 de cada 10 corridas, 132 no máximo), o guerreiro 28 e o mago nenhuma.
test("D140: a previsão das poções diz o que o padre do trio bebe na Masmorra 190", () => {
  const d = dungeonById("masmorra-190")!;
  const trio = party(["guerreiro", "padre", "mago"], 190);
  const forecast = supplyForecast(d, trio, B, M)!;
  assert.equal(forecast.won, true);
  const need = forecast.need;
  assert.equal(need.length, 3);
  const [tank, healer, mage] = need;
  assert.ok(healer!.mp >= 105 && healer!.mp <= 140, `padre: ${healer!.mp}`);
  assert.ok(tank!.mp >= 20 && tank!.mp <= 36, `guerreiro: ${tank!.mp}`);
  assert.ok(mage!.mp <= 3, `mago: ${mage!.mp}`);
  // O estoque que o herói leva não muda a previsão: ela diz o que a corrida pede.
  const empty = trio.map((f) => withStock(f, 0, 0));
  assert.deepEqual(supplyForecast(d, empty, B, M), forecast);

  // Com a folga, a conta cobre as corridas sorteadas do padre.
  const asked = supplyCheck(0, healer!.mp).asked;
  const open = trio.map((f) => withStock(f, 100_000, 100_000));
  const SEEDS = 12;
  let covered = 0;
  for (let seed = 1001; seed <= 1000 + SEEDS; seed++) {
    const run = simulateRun(
      d,
      open,
      { mode: "aleatorio", random: randomSource(new Rng(seed)) },
      B,
      M,
    );
    if (run.outcome !== "vitoria") continue;
    if (100_000 - run.heroes[1]!.mpPots! <= asked) covered++;
  }
  assert.ok(covered >= SEEDS - 2, `${covered} de ${SEEDS} dentro de ${asked}`);
});

// O mesmo herói pede outra conta em outro grupo: por isso a previsão é do grupo, e não da Masmorra.
test("D140: o caçador bebe muito mais mana no trio sem druida", () => {
  const d = dungeonById("masmorra-490")!;
  const withPriest = supplyForecast(
    d,
    party(["paladino", "padre", "cacador"], 490),
    B,
    M,
  )!.need;
  const withDruid = supplyForecast(
    d,
    party(["paladino", "druida", "cacador"], 490),
    B,
    M,
  )!.need;
  assert.ok(
    withPriest[2]!.mp >= 3 * withDruid[2]!.mp,
    `${withPriest[2]!.mp} com padre, ${withDruid[2]!.mp} com druida`,
  );
});

test("D140: quando o grupo cai na previsão, a conta é só um piso", () => {
  const d = dungeonById("masmorra-190")!;
  // Dois que curam e ninguém de dano: o Cataclismo chega com qualquer estoque.
  const lost = supplyForecast(
    d,
    party(["guerreiro", "padre", "druida"], 190),
    B,
    M,
  )!;
  assert.equal(lost.won, false);
  // Até cair, o padre bebeu mana: quem leva menos que isso fica sem antes.
  assert.ok(lost.need[1]!.mp > 20, `padre: ${lost.need[1]!.mp}`);
  assert.deepEqual(supplyCheck(10, 60, false), {
    asked: 60,
    short: true,
    runs: null,
  });
  // No piso não há folga nem conta de corridas.
  assert.deepEqual(supplyCheck(60, 60, false), {
    asked: 60,
    short: false,
    runs: null,
  });
  assert.equal(supplyForecast(d, [], B, M), null);
});

test("D140: o estoque diante do que a corrida pede", () => {
  assert.deepEqual(supplyCheck(0, 0), { asked: 0, short: false, runs: null });
  const asked = Math.ceil(120 * SUPPLY_MARGIN) + SUPPLY_SPARE;
  assert.equal(asked, 155);
  assert.deepEqual(supplyCheck(80, 120), { asked, short: true, runs: 0 });
  // Dá para a média e não para a folga: ainda avisa.
  assert.deepEqual(supplyCheck(130, 120), { asked, short: true, runs: 1 });
  assert.deepEqual(supplyCheck(150, 120), { asked, short: true, runs: 1 });
  assert.deepEqual(supplyCheck(155, 120), { asked, short: false, runs: 1 });
  assert.deepEqual(supplyCheck(600, 120), { asked, short: false, runs: 5 });
});
