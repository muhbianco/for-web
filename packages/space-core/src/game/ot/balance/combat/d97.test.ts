import assert from "node:assert/strict";
import test from "node:test";

import { balance as B } from "../formulas.ts";
import { createMonsters } from "../monsters/generate.ts";
import { limitFighter } from "../sim/calibration.ts";
import { encounters as E } from "../sim/encounters.ts";
import { fight } from "./fight.ts";
import type {
  EnemyInput,
  FighterInput,
  FightEvent,
  FightResult,
  SkillDef,
} from "./types.ts";

// D97 (Fase 4 do rework): os avisos de verdade (o evento sai quando a janela abre, no quadro) e as
// quatro mecânicas novas de chefe: Marca de Execução, Conjuração, Carapaça e Peste.

const L = 100;
const M = createMonsters(B);
const mech = B.cfg.bossMechanics;
const boss = (over: Partial<EnemyInput> = {}): EnemyInput => ({
  archetype: "chefe",
  level: L,
  hp: 1e15,
  autoRaw: 0,
  attacksPerSecond: 0.5,
  ...over,
});
const plain = (cls: Parameters<typeof E.fighter>[0]): FighterInput => ({
  ...E.fighter(cls, L),
  skills: [],
});
type Ev = FightEvent;
const events = (r: FightResult): { s: number; ev: Ev }[] =>
  (r.frames ?? []).flatMap((f) => f.e.map((ev) => ({ s: f.s, ev })));
const run = (
  heroes: FighterInput[],
  foes: EnemyInput[],
  maxSeconds: number,
): FightResult =>
  fight(heroes, foes, { maxSeconds, mode: "esperado", record: true });

test("D97: o aviso sai no quadro quando a janela abre, antes do golpe, e diz quem é o alvo", () => {
  const tank = plain("guerreiro");
  const r = run(
    [tank],
    [boss({ autoRaw: 1, buster: { everySeconds: 10, mult: 3 } })],
    25,
  );
  const ev = events(r);
  const warn = ev.filter((x) => x.ev.k === "aviso" && x.ev.s === "golpe-pesado");
  const hit = ev.filter((x) => x.ev.k === "mecanica" && x.ev.s === "golpe-pesado");
  assert.equal(warn.length, 2);
  assert.equal(hit.length, 2);
  for (let i = 0; i < 2; i++) {
    const w = warn[i]!;
    assert.ok(w.s <= hit[i]!.s, `aviso aos ${w.s} s, golpe aos ${hit[i]!.s} s`);
    assert.ok(w.ev.k === "aviso" && w.ev.b === 0, "o aviso diz o alvo");
    // 1,5 s de janela: de 1 a 15 décimos de segundo até o golpe.
    assert.ok(w.ev.k === "aviso" && w.ev.in >= 1 && w.ev.in <= 15);
  }
});

test("D97: Marca de Execução — marca um não tanque, avisa 3 s antes e o golpe cai nele", () => {
  const tank = plain("guerreiro");
  const mage = plain("mago");
  const exec = { everySeconds: 20, delaySeconds: 3, mult: 2 };
  const r = run([tank, mage], [boss({ autoRaw: 100, execution: exec })], 30);
  const ev = events(r);
  const warn = ev.find((x) => x.ev.k === "aviso" && x.ev.s === "marca");
  const land = ev.find((x) => x.ev.k === "mecanica" && x.ev.s === "marca");
  assert.ok(warn && land, "a marca não saiu");
  assert.ok(warn.ev.k === "aviso" && warn.ev.b === 1, "marcou o mago");
  assert.ok(land.ev.k === "mecanica" && land.ev.b === 1);
  assert.ok(warn.s >= 17 && warn.s <= 18, `aviso aos ${warn.s} s`);
  assert.ok(land.s >= 20 && land.s <= 21, `golpe aos ${land.s} s`);
  // Enquanto marcado, o herói mostra a marca nos efeitos.
  const marked = (r.frames ?? []).filter((f) =>
    f.u?.h[1]?.some((st) => st.s === "marca"),
  );
  assert.ok(marked.length >= 2 && marked.length <= 4, `${marked.length} quadros`);
  // O dano da marca vem com o nome dela, no mago.
  const dmg = ev.find(
    (x) => x.ev.k === "magia" && x.ev.s === "marca" && x.ev.b === 1,
  );
  assert.ok(dmg, "o golpe da marca não aparece no quadro");
  // Sem não tanque no grupo, não há quem marcar.
  const solo = run([tank], [boss({ autoRaw: 100, execution: exec })], 30);
  assert.ok(!events(solo).some((x) => x.ev.k === "mecanica" && x.ev.s === "marca"));
});

test("D97: Conjuração — 4 s de preparo à vista e, se terminar, dano em todo o grupo", () => {
  const tank = plain("guerreiro");
  const mage = plain("mago");
  const conj = { everySeconds: 20, castSeconds: 4, raw: 500 };
  const r = run([tank, mage], [boss({ conjure: conj })], 25);
  const ev = events(r);
  const warn = ev.find((x) => x.ev.k === "aviso" && x.ev.s === "conjuracao");
  const land = ev.find((x) => x.ev.k === "mecanica" && x.ev.s === "conjuracao");
  assert.ok(warn && land);
  assert.ok(warn.s >= 16 && warn.s <= 17, `aviso aos ${warn.s} s`);
  assert.ok(warn.ev.k === "aviso" && warn.ev.in >= 30 && warn.ev.in <= 40);
  assert.ok(land.s >= 20 && land.s <= 21);
  const hit = ev.filter((x) => x.ev.k === "magia" && x.ev.s === "conjuracao");
  assert.deepEqual(
    hit.map((x) => (x.ev.k === "magia" ? x.ev.b : -1)).sort(),
    [0, 1],
    "pegou os dois heróis",
  );
});

test("D97: a Postura quebrada cancela a Marca e interrompe a Conjuração", () => {
  const tank = plain("guerreiro");
  const mage = plain("mago");
  // A barra quebra entre o aviso (aos 16–17 s) e o golpe (aos 20 s): o dano do grupo a enche.
  const probe = fight([tank, mage], [boss()], { maxSeconds: 10, mode: "esperado" });
  const perSec = probe.damage / 10;
  // Metade da vida em dano = uma barra: com a vida abaixo, a barra enche aos ~18,5 s.
  const hp = perSec * 18.5 * 2;
  const foe = boss({
    hp: hp * 50,
    posture: { max: 600, hpPerBar: 1 / 100 },
    autoRaw: 100,
    execution: { everySeconds: 20, delaySeconds: 3, mult: 2 },
    conjure: { everySeconds: 20, castSeconds: 4, raw: 500 },
  });
  const r = run([tank, mage], [foe], 24);
  const ev = events(r);
  const broke = ev.find((x) => x.ev.k === "mecanica" && x.ev.s === "quebra");
  assert.ok(broke, "a Postura não quebrou");
  assert.ok(broke.s >= 17 && broke.s <= 20, `quebrou aos ${broke.s} s`);
  assert.ok(ev.some((x) => x.ev.k === "aviso" && x.ev.s === "conjuracao"));
  assert.ok(
    !ev.some((x) => x.ev.k === "mecanica" && x.ev.s === "conjuracao"),
    "a Conjuração terminou mesmo com a quebra",
  );
  assert.ok(
    !ev.some((x) => x.ev.k === "mecanica" && x.ev.s === "marca"),
    "a marca caiu mesmo com a quebra",
  );
});

test("D97: Carapaça — o chefe sofre menos até a primeira quebra da Postura", () => {
  // Sem recurso, sem nós e sem a identidade da arma: o herói bate igual do começo ao fim, e o que
  // muda de uma luta para a outra é só a Carapaça.
  const { resource: _r, talents: _t, weapon: _w, ...bare } = plain("guerreiro");
  const hero: FighterInput = bare;
  const free = fight([hero], [boss()], { maxSeconds: 10, mode: "esperado" }).damage;
  const armored = fight([hero], [boss({ armor: { reduction: 0.4 } })], {
    maxSeconds: 10,
    mode: "esperado",
  }).damage;
  assert.ok(Math.abs(armored / free - 0.6) < 1e-9, `${armored / free}`);
  // Com a barra: depois da primeira quebra o dano volta ao normal (e a janela ainda soma 25%).
  const hp = free * 20;
  const r = run(
    [hero],
    [boss({ hp, armor: { reduction: 0.4 }, posture: { max: 600, hpPerBar: 0.1 } })],
    60,
  );
  const broke = events(r).find(
    (x) => x.ev.k === "mecanica" && x.ev.s === "quebra",
  );
  assert.ok(broke, "a Postura não quebrou");
  // A mesma luta sem Carapaça e sem barra: a razão entre elas, janela a janela, é só a Carapaça.
  const control = run([hero], [boss({ hp })], 60);
  const per = (x: FightResult, from: number, to: number) => {
    let v = 0;
    for (const f of x.frames ?? [])
      if (f.s > from && f.s <= to)
        for (const e of f.e)
          if ((e.k === "golpe" || e.k === "magia") && e.a === 0) v += e.v;
    return v;
  };
  const before = per(r, 2, broke.s - 1) / per(control, 2, broke.s - 1);
  // Depois da janela do Vulnerável (6 s), para o +25% dela não entrar na conta.
  const after =
    per(r, broke.s + 8, broke.s + 16) / per(control, broke.s + 8, broke.s + 16);
  assert.ok(Math.abs(before - 0.6) < 0.02, `antes da quebra: ${before}`);
  assert.ok(Math.abs(after - 1) < 0.02, `depois da quebra: ${after}`);
});

test("D97: Peste — acumula em quem a carrega, pula ao expirar e some com a purificação", () => {
  const tank = plain("guerreiro");
  const mage = plain("mago");
  const pl = { everySeconds: 10, seconds: 25, rawPerSecond: 50, maxStacks: 3 };
  // Dura mais que o intervalo: a mesma vítima junta camadas até o teto.
  const r = run([tank, mage], [boss({ plague: pl })], 45);
  const stacksAt = (s: number, hero: number) =>
    (r.frames ?? [])
      .find((f) => f.s === s)
      ?.u?.h[hero]?.find((st) => st.s === "peste")?.n ?? 0;
  const has = (s: number, hero: number) =>
    (r.frames ?? [])
      .find((f) => f.s === s)
      ?.u?.h[hero]?.some((st) => st.s === "peste") ?? false;
  assert.ok(has(12, 1), "a Peste começa no não tanque");
  assert.ok(!has(12, 0));
  assert.equal(stacksAt(22, 1), 2);
  assert.equal(stacksAt(32, 1), 3);
  assert.equal(stacksAt(42, 1), 3, "o teto de camadas");
  // O tique cresce com as camadas.
  const tick = (s: number) =>
    (r.frames ?? [])
      .find((f) => f.s === s)
      ?.e.find((e) => e.k === "magia" && e.s === "peste" && e.b === 1);
  const one = tick(15);
  const three = tick(35);
  assert.ok(one && three && one.k === "magia" && three.k === "magia");
  assert.ok(Math.abs(three.v / one.v - 3) < 0.05, `${three.v} contra ${one.v}`);
  // Mais curta que o intervalo: expira e pula para o outro herói, com as camadas.
  const short = { everySeconds: 30, seconds: 6, rawPerSecond: 50, maxStacks: 3 };
  const j = run([tank, mage], [boss({ plague: short })], 44);
  const carrier = (s: number) =>
    [0, 1].filter((i) =>
      (j.frames ?? [])
        .find((f) => f.s === s)
        ?.u?.h[i]?.some((st) => st.s === "peste"),
    );
  assert.deepEqual(carrier(32), [1]);
  assert.deepEqual(carrier(38), [0], "pulou para o tanque");
  assert.deepEqual(carrier(44), [1], "e voltou");
  // Com quem purifica, ela não chega a pular.
  const priest = limitFighter("padre", L, { plan: "resguardo" });
  const cleanse = priest.skills.find((s: SkillDef) =>
    s.effects.some((e) => e.type === "purificar"),
  );
  assert.ok(cleanse, "o padre do Resguardo não purifica");
  const healer: FighterInput = {
    ...priest,
    skills: [{ ...cleanse, condition: { kind: "aliadoAmaldicoado" } }],
  };
  const c = run([tank, mage, healer], [boss({ plague: short })], 44);
  const seconds = (c.frames ?? []).filter((f) =>
    f.u?.h.some((list) => list.some((st) => st.s === "peste")),
  ).length;
  assert.ok(seconds <= 6, `a Peste ficou ${seconds} s no grupo com quem purifica`);
});

test("D97: a IA enxerga o golpe mirado — quem protege um aliado responde à Marca", () => {
  const tank = plain("guerreiro");
  const mage = plain("mago");
  const priest = E.fighter("padre", L);
  const heal = priest.skills.find((s: SkillDef) =>
    s.effects.some((e) => e.type === "cura" && e.target === "aliado"),
  );
  assert.ok(heal);
  const healer: FighterInput = {
    ...priest,
    skills: [{ ...heal, condition: { kind: "aliadoAlvoAnunciado" } }],
  };
  const foe = boss({
    // Bate no tanque sem derrubar ninguém; a marca é o único golpe anunciado.
    autoRaw: mage.stats.hp * 0.2,
    execution: { everySeconds: 20, delaySeconds: 3, mult: 2 },
  });
  const r = run([tank, mage, healer], [foe], 24);
  const ev = events(r);
  const warn = ev.find((x) => x.ev.k === "aviso" && x.ev.s === "marca");
  assert.ok(warn && warn.ev.k === "aviso");
  const marked = warn.ev.b!;
  const cast = ev.find((x) => x.ev.k === "lanca" && x.ev.s === heal.id);
  assert.ok(cast, "a cura não saiu");
  assert.ok(cast.s >= warn.s && cast.s <= warn.s + 3, `saiu aos ${cast.s} s`);
  assert.notEqual(marked, 0, "o tanque não é marcado");
});

test("D97: o chefe que conjura não pulsa — o Pulso espera a Conjuração e a folga depois dela", () => {
  const tank = plain("guerreiro");
  const lull = mech.lullSeconds;
  const r = run(
    [tank],
    [
      boss({
        pulse: { everySeconds: 5, raw: 1 },
        conjure: { everySeconds: 13, castSeconds: 4, raw: 1 },
      }),
    ],
    60,
  );
  const ev = events(r);
  const casts = ev.filter((x) => x.ev.k === "mecanica" && x.ev.s === "conjuracao");
  const pulses = ev.filter((x) => x.ev.k === "mecanica" && x.ev.s === "pulso");
  assert.ok(casts.length >= 3, `${casts.length} Conjurações`);
  assert.ok(pulses.length >= 4, `${pulses.length} Pulsos`);
  // Nenhum Pulso do começo do preparo (menos o aviso dele, que já tinha saído) até a folga acabar.
  const w = B.cfg.monsters.warningSeconds;
  for (const c of casts)
    for (const p of pulses)
      assert.ok(
        p.s <= c.s - 4 + Math.ceil(w) || p.s >= c.s + lull,
        `Pulso aos ${p.s} s com a Conjuração caindo aos ${c.s} s`,
      );
});

test("D97: um golpe grande de cada vez — Pulso, Investida, Marca e Conjuração nunca caem juntos", () => {
  const tank = plain("guerreiro");
  const mage = plain("mago");
  const lull = mech.lullSeconds;
  const foe = boss({
    autoRaw: 1,
    // Os relógios de verdade: com eles muito mais curtos a fila enche e a Investida não acha vaga.
    pulse: { everySeconds: 12, raw: 1 },
    charge: { everySeconds: 20, mult: 1 },
    execution: { ...mech.execution, mult: 1 },
    conjure: { everySeconds: mech.conjure.everySeconds, castSeconds: mech.conjure.castSeconds, raw: 1 },
  });
  const r = run([tank, mage], [foe], 240);
  const BIG = ["pulso", "investida", "marca", "conjuracao"];
  const big = events(r)
    .filter((x) => x.ev.k === "mecanica" && BIG.includes(x.ev.s))
    .map((x) => ({ s: x.s, k: x.ev.k === "mecanica" ? x.ev.s : "" }));
  for (const k of BIG)
    assert.ok(big.filter((x) => x.k === k).length >= 3, `${k} caiu menos de 3 vezes`);
  // O quadro é por segundo: dois golpes a 3,0 s um do outro aparecem a 2 ou 3 quadros.
  for (let i = 1; i < big.length; i++)
    assert.ok(
      big[i]!.s - big[i - 1]!.s >= lull - 1,
      `${big[i - 1]!.k} aos ${big[i - 1]!.s} s e ${big[i]!.k} aos ${big[i]!.s} s`,
    );
  // Sem Marca nem Conjuração o chefe pulsa como sempre: nada é empurrado.
  const only = run([tank, mage], [boss({ autoRaw: 1, pulse: { everySeconds: 5, raw: 1 } })], 32);
  const pulses = events(only).filter((x) => x.ev.k === "mecanica" && x.ev.s === "pulso");
  assert.deepEqual(
    pulses.map((x) => x.s - pulses[0]!.s),
    [0, 5, 10, 15, 20, 25],
  );
});

test("D97: a IA só trata a Conjuração como golpe anunciado em quem ela pesa", () => {
  const guard = (f: FighterInput): FighterInput => {
    const s = f.skills[0]!;
    return { ...f, skills: [{ ...s, condition: { kind: "chefePreparando" } }] };
  };
  const tank = guard(E.fighter("guerreiro", L));
  const mage = guard(E.fighter("mago", L));
  const cast = (r: FightResult, hero: number) =>
    events(r).filter((x) => x.ev.k === "lanca" && x.ev.a === hero);
  // Um golpe que tira metade da vida do mago mal arranha o tanque.
  const raw = mage.stats.hp * 0.5;
  const r = run(
    [tank, mage],
    [boss({ conjure: { everySeconds: 12, castSeconds: 4, raw } })],
    30,
  );
  assert.equal(cast(r, 0).length, 0, "o tanque gastou a skill no preparo");
  const first = cast(r, 1)[0];
  assert.ok(first && first.s >= 8 && first.s <= 12, `o mago: ${first?.s} s`);
  // Fraca para todos, ninguém reage.
  const weak = run(
    [tank, mage],
    [boss({ conjure: { everySeconds: 12, castSeconds: 4, raw: 1 } })],
    30,
  );
  assert.equal(cast(weak, 0).length + cast(weak, 1).length, 0);
});

test("D97: quem recebe o quê — a Marca desde o 70, a Conjuração desde o 100, a Carapaça desde o 150, a Peste desde o 200", () => {
  const at = (level: number) =>
    M.chefe(level, { partySize: 5, type: "masmorra" });
  const has = (level: number) => {
    const c = at(level);
    return [!!c.execution, !!c.conjure, !!c.armor, !!c.plague];
  };
  assert.deepEqual(has(60), [false, false, false, false]);
  assert.deepEqual(has(mech.executionFrom), [true, false, false, false]);
  assert.deepEqual(has(mech.conjureFrom), [true, true, false, false]);
  assert.deepEqual(has(mech.armorFrom), [true, true, true, false]);
  assert.deepEqual(has(mech.plagueFrom), [true, true, true, true]);
  // A Conjuração é o Pulso do chefe × o multiplicador; na Região, com o desconto do Pulso de lá.
  const c = at(200);
  assert.ok(
    Math.abs(c.conjure!.raw / c.pulse!.raw - mech.conjure.mult) < 1e-9,
  );
  const reg = M.regional(200, { partySize: 4, type: "regional" });
  assert.ok(
    Math.abs(reg.conjure!.raw / reg.pulse!.raw - mech.conjure.mult) < 1e-9,
  );
  // O chefe da Caçada e o resto da sala não ganham nenhuma.
  const hunt = M.chefeMenor(300, { partySize: 1, type: "cacada" });
  assert.equal(hunt.execution ?? hunt.conjure ?? hunt.armor ?? hunt.plague, undefined);
});
