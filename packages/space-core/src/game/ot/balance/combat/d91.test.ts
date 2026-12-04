import assert from "node:assert/strict";
import test from "node:test";

import { BALANCE } from "../config.ts";
import { createBalance } from "../formulas.ts";
import { belowLimitFighter } from "../sim/calibration.ts";
import { encounters as E } from "../sim/encounters.ts";
import { GABARITO_KITS } from "../sim/kits.ts";
import { fight } from "./fight.ts";
import type {
  EnemyInput,
  FighterInput,
  FightResult,
  HeroCarry,
} from "./types.ts";

// D91: a provocação do tanque entra pronta em cada sala. As outras recargas seguem passando (D40).

const L = 100;
const TAUNT = "golpe-provocador";
const SHOUT = "grito-de-guerra";

/** A regra desligada: a recarga da provocação passa de sala, como antes. */
const OLD = (() => {
  const cfg = structuredClone(BALANCE);
  cfg.threat.tauntReadyOnRoom = false;
  return createBalance(cfg);
})();

const hero = (cls: FighterInput["cls"]): FighterInput => ({
  ...E.fighter(cls, L),
  skills: GABARITO_KITS[cls],
});
const boss = (raw = E.dungeonBoss(L, 4).autoRaw, level = L): EnemyInput => ({
  archetype: "chefe",
  level,
  hp: 1e15,
  autoRaw: raw,
  attacksPerSecond: 0.5,
});
/** O herói chega da sala anterior inteiro, com estas recargas ainda correndo (em segundos). */
const from = (
  f: FighterInput,
  cooldowns: Record<string, number>,
): HeroCarry => ({
  hp: f.stats.hp,
  mp: f.stats.mp,
  alive: true,
  pots: 0,
  cooldowns,
  revived: false,
  cheatedDeath: false,
});
/** O segundo (o quadro) em que o herói `a` soltou a skill pela primeira vez; -1 se não soltou. */
const firstCast = (r: FightResult, a: number, skill: string): number =>
  r.frames!.findIndex((f) =>
    f.e.some(
      (e) =>
        (e.k === "magia" || e.k === "lanca") &&
        e.a === a &&
        (e as { s?: string }).s === skill,
    ),
  );

test("D91: o tanque abre a sala nova com a provocação, mesmo com a recarga vinda da sala anterior", () => {
  const war = hero("guerreiro");
  const go = (B = createBalance(BALANCE)) =>
    fight(
      [war],
      [boss()],
      {
        maxSeconds: 10,
        mode: "esperado",
        record: true,
        carry: [from(war, { [TAUNT]: 6, [SHOUT]: 6 })],
      },
      B,
    );
  const now = go();
  assert.equal(firstCast(now, 0, TAUNT), 0, "a provocação não abriu a sala");
  const before = go(OLD);
  assert.ok(
    firstCast(before, 0, TAUNT) >= 5,
    "com a regra desligada a provocação devia esperar a recarga",
  );
});

test("D91: as outras recargas do tanque seguem passando de sala (D40)", () => {
  // Um golpe de dano sem provocação, com a mesma recarga: não é a abertura do tanque, e espera.
  const strike = { ...GABARITO_KITS.guerreiro[0]!, id: "golpe-qualquer" };
  strike.effects = strike.effects.filter((e) => e.type !== "provocar");
  const war: FighterInput = { ...E.fighter("guerreiro", L), skills: [strike] };
  const r = fight([war], [boss()], {
    maxSeconds: 10,
    mode: "esperado",
    record: true,
    carry: [from(war, { [strike.id]: 6 })],
  });
  const at = firstCast(r, 0, strike.id);
  assert.ok(at >= 5, `o golpe sem provocação saiu no segundo ${at}`);
});

test("D91: só a provocação de quem é tanque; a do herói de dano espera a recarga", () => {
  const war: FighterInput = { ...hero("guerreiro"), role: "dps" };
  const r = fight([war], [boss()], {
    maxSeconds: 10,
    mode: "esperado",
    record: true,
    carry: [from(war, { [TAUNT]: 6 })],
  });
  const at = firstCast(r, 0, TAUNT);
  assert.ok(at >= 5, `a provocação de quem não é tanque saiu no segundo ${at}`);
});

test("D91: com o tanque abrindo a sala, a primeira magia do mago não vira o chefe para ele", () => {
  // O defeito: a provocação entrava na sala em recarga, o mago soltava a magia grande no 1º segundo,
  // passava a ameaça do tanque e o chefe virava para ele antes de a provocação voltar.
  // Os heróis de referência do farm no nível 260, na build nova: é onde a calibragem achou o defeito.
  const N = 260;
  const war = belowLimitFighter("guerreiro", N);
  const mage = belowLimitFighter("mago", N);
  const go = (B = createBalance(BALANCE)) =>
    fight(
      [war, mage],
      [boss(E.dungeonBoss(N, 4).autoRaw, N)],
      {
        maxSeconds: 8,
        mode: "esperado",
        carry: [from(war, { [TAUNT]: 6 }), from(mage, {})],
      },
      B,
    );
  assert.equal(go().heroes[1]!.hpPct, 1, "o mago apanhou");
  assert.ok(
    go(OLD).heroes[1]!.hpPct < 1,
    "com a regra desligada o cenário devia reproduzir o defeito",
  );
});
