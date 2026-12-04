import assert from "node:assert/strict";
import test from "node:test";

import { balance as B } from "../formulas.ts";
import { createMonsters } from "../monsters/generate.ts";
import { conditionSchema } from "../protocol.ts";
import { limitFighter } from "../sim/calibration.ts";
import { encounters as E } from "../sim/encounters.ts";
import { fight } from "./fight.ts";
import type {
  Condition,
  EnemyInput,
  FighterInput,
  FightResult,
  SkillDef,
} from "./types.ts";

// D96 (Fase 4 do rework): a barra de Postura nos chefes de Masmorra e de Região. Todo dano enche a
// barra (quem só bate quebra uma vez, na metade da vida), o impacto das skills soma por cima, o
// martelo dobra, e a IA ganha as três condições que dependem do chefe.

const L = 100;
const P = B.cfg.posture;
const M = createMonsters(B);
const boss = (over: Partial<EnemyInput> = {}): EnemyInput => ({
  archetype: "chefe",
  level: L,
  hp: 1e15,
  autoRaw: 0,
  attacksPerSecond: 0.5,
  ...over,
});
const bar = { max: P.bossMax.masmorra, hpPerBar: P.hpPerBar };
/** O segundo do primeiro evento que `pick` aceita (−1: não houve). */
const firstAt = (
  r: FightResult,
  pick: (e: NonNullable<FightResult["frames"]>[number]["e"][number]) => boolean,
): number => {
  for (const f of r.frames ?? []) if (f.e.some(pick)) return f.s;
  return -1;
};
const only = (f: FighterInput, s: SkillDef, c: Condition): FighterInput => ({
  ...f,
  skills: [{ ...s, condition: c }],
});

test("D96: todo chefe de Masmorra e de Região tem a barra de Postura; o resto da sala e a Caçada não", () => {
  for (const level of [40, 110, 290, 500]) {
    for (const size of [3, 4, 5]) {
      const c = M.chefe(level, { partySize: size, type: "masmorra" });
      const r = M.regional(level, { partySize: size, type: "regional" });
      assert.deepEqual(c.posture, bar, `Masmorra ${level}, grupo de ${size}`);
      assert.deepEqual(
        r.posture,
        { max: P.bossMax.regional, hpPerBar: P.hpPerBar },
        `Região ${level}, grupo de ${size}`,
      );
    }
    const hunt = { partySize: 1, type: "cacada" as const };
    assert.equal(M.chefeMenor(level, hunt).posture, undefined);
    assert.equal(M.lacaio(level, hunt).posture, undefined);
    const room = { partySize: 5, type: "masmorra" as const };
    assert.equal(M.lacaio(level, room).posture, undefined);
    assert.equal(M.elite(level, room).posture, undefined);
  }
});

test("D96: quem só bate quebra a Postura uma vez por luta, e a segunda barra não fecha só com dano", () => {
  const hero: FighterInput = { ...E.fighter("guerreiro", L), skills: [] };
  // Vida para uns 60 s de golpe básico: a luta acaba com o chefe morto.
  const probe = fight([hero], [boss()], { maxSeconds: 10, mode: "esperado" });
  const hp = probe.damage * 6;
  const r = fight([hero], [boss({ hp, posture: bar })], {
    maxSeconds: 600,
    mode: "esperado",
    record: true,
  });
  assert.ok(r.win, "o chefe não caiu");
  assert.equal(r.breaks, 1);
  const quebra = (r.frames ?? []).filter((f) =>
    f.e.some((e) => e.k === "mecanica" && e.s === "quebra"),
  );
  assert.equal(quebra.length, 1, "a quebra sai uma vez na tela");
  // A barra quebra perto da metade da luta (metade da vida do chefe em dano).
  const at = quebra[0]!.s / r.seconds;
  assert.ok(at > 0.4 && at < 0.6, `quebrou a ${(100 * at).toFixed(0)}% da luta`);
  // O que o herói pôs: a primeira barra inteira e parte da segunda (o dano no Vulnerável não conta).
  const put = r.heroes[0]!.impact ?? 0;
  assert.ok(put >= bar.max && put < bar.max * 2, `impacto ${put.toFixed(0)}`);
  // Sem a barra a luta não fala de Postura.
  const plain = fight([hero], [boss({ hp })], {
    maxSeconds: 600,
    mode: "esperado",
  });
  assert.equal(plain.breaks, undefined);
  assert.equal(plain.heroes[0]!.impact, undefined);
  // Com a janela de +25%, a luta com a barra é mais curta.
  assert.ok(r.seconds < plain.seconds, `${r.seconds} s contra ${plain.seconds} s`);
});

test("D96: o martelo dobra o impacto na Postura, e a build do Quebrador vem com ele", () => {
  const base: FighterInput = { ...E.fighter("guerreiro", L), skills: [] };
  const huge = boss({ posture: { max: 1e12, hpPerBar: P.hpPerBar } });
  const put = (f: FighterInput) =>
    fight([f], [huge], { maxSeconds: 30, mode: "esperado" }).heroes[0]!.impact!;
  const one = put(base);
  const two = put({ ...base, impactMult: 2 });
  assert.ok(one > 0);
  assert.ok(Math.abs(two / one - 2) < 1e-9, `${two} contra ${one}`);
  assert.equal(limitFighter("guerreiro", 110, { plan: "quebrador" }).impactMult, 2);
  assert.equal(limitFighter("guerreiro", 110).impactMult, undefined);
});

test('D96: "guardar para a quebra" — a skill só sai com o alvo Vulnerável; sem barra na sala, sai sempre', () => {
  const src = E.fighter("mago", L);
  const nuke = src.skills.find((s) => s.effects.some((e) => e.type === "dano"));
  assert.ok(nuke, "o mago de referência não tem skill de dano");
  const mage = only(src, nuke, { kind: "chefeVulneravel" });
  const probe = fight([{ ...src, skills: [] }], [boss()], {
    maxSeconds: 10,
    mode: "esperado",
  });
  const hp = probe.damage * 8;
  const r = fight([mage], [boss({ hp, posture: bar })], {
    maxSeconds: 600,
    mode: "esperado",
    record: true,
  });
  const broke = firstAt(r, (e) => e.k === "mecanica" && e.s === "quebra");
  const cast = firstAt(r, (e) => e.k === "lanca" && e.s === nuke.id);
  assert.ok(broke > 0, "a Postura não quebrou");
  assert.ok(
    cast >= broke && cast <= broke + P.vulnerableSeconds + 1,
    `a skill saiu aos ${cast} s e a quebra foi aos ${broke} s`,
  );
  // Sem barra de Postura não há o que esperar.
  const free = fight([mage], [boss({ hp })], {
    maxSeconds: 20,
    mode: "esperado",
    record: true,
  });
  const early = firstAt(free, (e) => e.k === "lanca" && e.s === nuke.id);
  assert.ok(early > 0 && early <= 3, `sem barra, saiu aos ${early} s`);
});

test('D96: "há invocados vivos" — a skill espera a Invocação do chefe', () => {
  const src = E.fighter("mago", L);
  const nuke = src.skills.find((s) => s.effects.some((e) => e.type === "dano"));
  assert.ok(nuke);
  const mage = only(src, nuke, { kind: "invocados" });
  const minion = M.lacaio(L, { partySize: 1, type: "masmorra" });
  const r = fight(
    [mage],
    [boss({ summon: { everySeconds: 10, count: 2, minion: { ...minion, autoRaw: 0 } } })],
    { maxSeconds: 40, mode: "esperado", record: true },
  );
  const cast = firstAt(r, (e) => e.k === "lanca" && e.s === nuke.id);
  assert.ok(cast >= 10 && cast <= 13, `saiu aos ${cast} s`);
  // Pedindo três invocados, dois não bastam.
  const three = fight(
    [only(src, nuke, { kind: "invocados", min: 3 })],
    [boss({ summon: { everySeconds: 10, count: 2, minion: { ...minion, autoRaw: 0, hp: 1e15 } } })],
    { maxSeconds: 19, mode: "esperado", record: true },
  );
  assert.equal(firstAt(three, (e) => e.k === "lanca" && e.s === nuke.id), -1);
});

test('D96: "um aliado é o alvo do golpe anunciado" — a skill espera o aviso e vai no alvo', () => {
  const tank: FighterInput = { ...E.fighter("guerreiro", L), skills: [] };
  const src = E.fighter("padre", L);
  const heal = src.skills.find((s) =>
    s.effects.some((e) => e.type === "cura" && e.target === "aliado"),
  );
  assert.ok(heal, "o padre de referência não tem cura num aliado");
  const priest = only(src, heal, { kind: "aliadoAlvoAnunciado" });
  const hitter = boss({
    // Bate o bastante para o tanque chegar ferido ao aviso (a cura em vida cheia não aparece).
    autoRaw: tank.stats.hp * 0.3,
    buster: { everySeconds: 15, mult: 3 },
  });
  const r = fight([tank, priest], [hitter], {
    maxSeconds: 40,
    mode: "esperado",
    record: true,
  });
  const w = B.cfg.monsters.warningSeconds;
  const cast = firstAt(r, (e) => e.k === "lanca" && e.s === heal.id);
  assert.ok(
    cast >= 15 - w - 1 && cast <= 16,
    `a cura saiu aos ${cast} s (o Golpe Pesado cai aos 15 s)`,
  );
  // A cura foi no tanque (0), que é quem o chefe mira: o padre (1) não é alvo de nada.
  const landed = firstAt(
    r,
    (e) => e.k === "magia" && e.s === heal.id && e.cura === true && e.b === 0,
  );
  assert.ok(landed >= cast && landed <= cast + 1, `a cura caiu aos ${landed} s`);
  // Sozinho não há aliado na mira: a skill não sai.
  const alone = fight([priest], [hitter], {
    maxSeconds: 40,
    mode: "esperado",
    record: true,
  });
  assert.equal(
    firstAt(alone, (e) => e.k === "lanca" && e.s === heal.id),
    -1,
  );
});

test("D96: o servidor aceita as três condições novas", () => {
  for (const c of [
    { kind: "chefeVulneravel" },
    { kind: "aliadoAlvoAnunciado" },
    { kind: "invocados" },
    { kind: "invocados", min: 3 },
  ])
    assert.ok(conditionSchema.safeParse(c).success, JSON.stringify(c));
  assert.ok(!conditionSchema.safeParse({ kind: "invocados", min: 0 }).success);
});
