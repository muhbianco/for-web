import assert from "node:assert/strict";
import test from "node:test";

import { Rng } from "../../../rng.ts";
import { randomSource } from "../combat/fight.ts";
import { type FighterInput, FOE_BASE } from "../combat/types.ts";
import type { ClassId } from "../content.ts";
import {
  DUNGEONS,
  bossVariantOf,
  dungeonById,
  dungeonRooms,
} from "../dungeons/catalog.ts";
import { balance as gameBalance } from "../formulas.ts";
import { createMonsters } from "../monsters/generate.ts";
import { limitEncounters as E } from "../sim/encounters.ts";
import { addFrame, cloneMeter, emptyMeter, meterOf } from "./meter.ts";
import { belowLimitFighter } from "../sim/calibration.ts";
import { simulateRun } from "./simulate.ts";

// Quadros da corrida para a tela (Fase 8): um por segundo, com os eventos daquele segundo.

// D91: os heróis de referência são os da build nova (a build recomendada de cada classe).
const BUILD = { source: "build" } as const;
const party = (classes: ClassId[], L: number): FighterInput[] =>
  classes.map((c) => E.fighter(c, L, BUILD));
const REF: ClassId[] = ["guerreiro", "padre", "mago", "cacador"];

test("gravar os quadros não muda a corrida", () => {
  const d = dungeonById("masmorra-110")!;
  for (const mode of ["esperado", "aleatorio"] as const) {
    const opts = (seed: number) =>
      mode === "esperado"
        ? { mode }
        : { mode, random: randomSource(new Rng(seed)) };
    const plain = simulateRun(d, party(REF, 110), opts(7));
    const rec = simulateRun(d, party(REF, 110), { ...opts(7), record: true });
    assert.equal(rec.outcome, plain.outcome, mode);
    assert.equal(rec.seconds, plain.seconds, mode);
    assert.deepEqual(rec.heroes, plain.heroes, mode);
    assert.deepEqual(
      rec.rooms.map((r) => r.kills),
      plain.rooms.map((r) => r.kills),
      mode,
    );
    assert.equal(plain.frames, undefined);
  }
});

test("um quadro por segundo, sala anunciada, sem descanso entre as salas e XP em cada abate", () => {
  const d = dungeonById("masmorra-70")!;
  const r = simulateRun(d, party(REF, 70), { mode: "esperado", record: true });
  const f = r.frames!;
  assert.equal(r.outcome, "vitoria");
  f.forEach((x, i) => assert.equal(x.s, i + 1, `quadro ${i}`));
  // A corrida inteira cabe nos quadros (só as salas, em segundos inteiros).
  assert.ok(
    f.length >= Math.floor(r.seconds) && f.length <= Math.ceil(r.seconds) + 4,
  );
  const rooms = f.flatMap((x) => x.e).filter((e) => e.k === "sala");
  assert.deepEqual(
    rooms.map((e) => (e.k === "sala" ? e.st : -1)),
    [0, 1, 2, 3],
  );
  // D40: a próxima sala começa no segundo seguinte ao fim da anterior, sem pausa.
  assert.equal(f.filter((x) => x.e.some((e) => e.k === "descanso")).length, 0);
  // O tempo da corrida é só o das lutas: nenhum segundo entre uma sala e a outra.
  const fought = r.rooms.reduce((a, room) => a + room.seconds, 0);
  assert.ok(Math.abs(r.seconds - fought) < 0.11, `${r.seconds} × ${fought}`);
  const kills = r.rooms.flatMap((room) => room.kills);
  const abates = f.flatMap((x) => x.e).filter((e) => e.k === "abate");
  assert.equal(abates.length, kills.length);
  const own = abates.filter((e) => e.k === "abate" && e.xp);
  assert.equal(own.length, kills.filter((k) => !k.summoned).length);
  assert.ok(own.every((e) => e.k === "abate" && e.xp!.every((x) => x > 0)));
  // Dano e cura aparecem; as skills soltas também.
  const kinds = new Set(f.flatMap((x) => x.e.map((e) => e.k)));
  for (const k of ["golpe", "magia", "lanca"])
    assert.ok(kinds.has(k as "golpe"), k);
  // Vida e mana de todos em todo quadro.
  assert.ok(f.every((x) => x.h.length === 4 && x.m.length === 4));
});

test("mesma semente, mesmos quadros", () => {
  const d = dungeonById("masmorra-160")!;
  const run = () =>
    simulateRun(d, party(REF, 160), {
      mode: "aleatorio",
      random: randomSource(new Rng(42)),
      record: true,
    });
  assert.deepEqual(run().frames, run().frames);
});

test("o chefe anuncia as mecânicas e o Cataclismo cresce como buff até o fim", () => {
  const d = DUNGEONS.find((x) => x.kind === "masmorra" && x.level === 110)!;
  // Sem DPS (e abaixo do limite: D53) a sala do chefe passa do tempo: o Cataclismo entra e cresce.
  const r = simulateRun(
    d,
    (["guerreiro", "padre", "druida", "paladino"] as const).map((c) =>
      belowLimitFighter(c, 110),
    ),
    {
      mode: "esperado",
      record: true,
    },
  );
  assert.equal(r.outcome, "derrota");
  const ev = r.frames!.flatMap((x) => x.e);
  const mech = new Set(ev.flatMap((e) => (e.k === "mecanica" ? [e.s] : [])));
  // D71: o Pulso e o DoT seguem a variação do chefe da DG (a 110 é peçonhenta: Talho e Veneno).
  const own = {
    arcano: ["pulso", "maldicao"],
    sanguinario: ["talho", "sangramento"],
    peconhento: ["talho", "veneno"],
  }[bossVariantOf(d)];
  for (const m of ["golpe-pesado", ...own, "invocacao", "dreno", "investida"])
    assert.ok(mech.has(m as "pulso"), m);
  const stacks = ev.flatMap((e) => (e.k === "cataclismo" ? [e.n] : []));
  assert.ok(stacks.length >= 2);
  stacks.forEach((n, i) => assert.equal(n, i + 1));
  // Quem caiu aparece com 0 de vida e com a queda no registro.
  const last = r.frames!.at(-1)!;
  assert.ok(last.h.every((hp) => hp === 0));
  assert.equal(ev.filter((e) => e.k === "queda").length, 4);
});

test("os quadros mostram os efeitos ativos: o veneno do assassino no monstro, a Canção do druida no grupo (26/11/2026)", () => {
  const d = dungeonById("masmorra-110")!;
  const r = simulateRun(
    d,
    party(["guerreiro", "druida", "assassino", "mago"], 110),
    { mode: "esperado", record: true },
  );
  const f = r.frames!;
  const foe = f.flatMap((x) => x.u?.x.flat() ?? []);
  const hero = f.flatMap((x) => x.u?.h.flat() ?? []);
  assert.ok(foe.some((s) => s.k === "dot" && s.a === 2), "DoT do assassino");
  assert.ok(
    hero.some((s) => s.k === "buff" && s.s === "cancao-da-floresta"),
    "Canção de Guerra",
  );
  for (const s of [...foe, ...hero]) {
    assert.ok(s.t >= 1, "tempo que falta, para cima");
    assert.ok(s.s.length > 0);
  }
  // O tamanho bate com o quadro: um por herói e um por inimigo.
  for (const x of f)
    if (x.u) {
      assert.equal(x.u.h.length, x.h.length);
      assert.equal(x.u.x.length, x.x.length);
    }
});

test("medidor: dano, dano recebido e cura de cada herói somam os eventos; quadro repetido não conta duas vezes", () => {
  const d = dungeonById("masmorra-70")!;
  const r = simulateRun(d, party(REF, 70), { mode: "esperado", record: true });
  const f = r.frames!;
  const m = meterOf(f, 4);
  assert.equal(m.s, f.at(-1)!.s);
  // O dano do medidor é o que tirou de vida (sem o excesso do golpe que mata), até o total do herói;
  // cada evento sai arredondado, então a soma pode passar meio ponto por evento.
  const events = [0, 1, 2, 3].map(
    (i) =>
      f
        .flatMap((fr) => fr.e)
        .filter(
          (e) => (e.k === "golpe" || (e.k === "magia" && !e.cura)) && e.a === i,
        ).length,
  );
  r.rooms
    .reduce(
      (acc, room) => acc.map((v, i) => v + room.heroes[i]!.damage),
      [0, 0, 0, 0],
    )
    .forEach((total, i) =>
      assert.ok(
        m.dmg[i]! <= total + 0.5 * events[i]! && m.dmg[i]! >= total * 0.85,
        `${i}: ${m.dmg[i]} × ${total}`,
      ),
    );
  assert.ok(m.taken[0]! > m.taken[2]!, "o tanque apanha mais que o mago");
  assert.ok(m.heal[1]! > 0, "o padre cura");
  assert.ok((m.dmgBy[2]!.auto ?? 0) >= 0);
  const again = cloneMeter(m);
  addFrame(again, f.at(-1)!);
  assert.deepEqual(again, m);
  const half = meterOf(f, 4, 10);
  assert.equal(half.s, 10);
  assert.ok(half.dmg[2]! < m.dmg[2]!);
});

test("medidor: a Postura de cada herói soma o que a luta devolve, e as quebras batem (D99)", () => {
  const d = dungeonById("masmorra-70")!;
  const r = simulateRun(d, party(REF, 70), { mode: "esperado", record: true });
  const f = r.frames!;
  const m = meterOf(f, 4);
  const total = r.rooms.reduce(
    (acc, room) => acc.map((v, i) => v + (room.heroes[i]!.impact ?? 0)),
    [0, 0, 0, 0],
  );
  // Cada luta fecha com o próprio total arredondado a uma casa: meio décimo por sala, no máximo.
  total.forEach((v, i) =>
    assert.ok(
      Math.abs(m.impact[i]! - v) <= 0.05 * r.rooms.length + 1e-6,
      `${i}: ${m.impact[i]} × ${v}`,
    ),
  );
  assert.ok(Math.min(...m.impact) > 0, "todo mundo que bate enche a barra");
  const breaks = r.rooms.reduce((a, room) => a + (room.breaks ?? 0), 0);
  assert.ok(breaks >= 1, "o grupo de referência quebra a Postura do chefe");
  assert.equal(m.breaks, breaks);
  // Só o chefe tem barra: as salas antes dele não mandam o campo.
  const last = f.at(-1)!.st;
  assert.ok(f.every((x) => x.st === last || x.ip === undefined));
  // No segundo em que ninguém pôs nada (a janela do Vulnerável), o campo não vem.
  assert.ok(f.some((x) => x.st === last && x.pp && x.ip === undefined));
  // Quem chega no meio leva a parte que já passou.
  const half = meterOf(f, 4, f.length - 5);
  assert.ok(half.impact[0]! <= m.impact[0]!);
  // O medidor de um servidor anterior (sem a Postura) começa do zero, sem quebrar a conta.
  const old = cloneMeter({ ...m, impact: undefined, breaks: undefined } as never);
  assert.deepEqual(old.impact, [0, 0, 0, 0]);
  assert.equal(old.breaks, 0);
});

test("o erro do herói aparece nos quadros (ataque básico e skill), sem mudar a corrida (26/11/2026)", () => {
  // Precisão baixa contra a Fuga dos monstros: o herói erra; antes o golpe sumia da tela.
  const d = dungeonById("masmorra-70")!;
  const clumsy = party(REF, 70).map((f) => ({
    ...f,
    stats: { ...f.stats, hit: f.stats.hit * 0.1 },
  }));
  const opts = { mode: "aleatorio" as const, random: randomSource(new Rng(11)) };
  const rec = simulateRun(d, clumsy, { ...opts, record: true });
  const plain = simulateRun(d, clumsy, {
    mode: "aleatorio",
    random: randomSource(new Rng(11)),
  });
  assert.equal(rec.outcome, plain.outcome);
  assert.equal(rec.seconds, plain.seconds);
  const evs = rec.frames!.flatMap((x) => x.e);
  const heroMiss = (k: string) =>
    evs.filter(
      (e) =>
        e.k === k &&
        "bl" in e &&
        e.bl === "erro" &&
        e.a < FOE_BASE &&
        e.b >= FOE_BASE,
    ).length;
  assert.ok(heroMiss("golpe") > 0, "ataque básico que errou");
  assert.ok(heroMiss("magia") > 0, "skill que errou");
  // Errar não vira dano no medidor.
  for (const e of evs)
    if ("bl" in e && e.bl === "erro") assert.equal(e.v, 0);
  // No modo esperado (a calibração) nada muda: o erro já entra na média, sem evento.
  const exp = simulateRun(d, party(REF, 70), { mode: "esperado", record: true });
  assert.equal(
    exp.frames!.flatMap((x) => x.e).filter(
      (e) => "bl" in e && e.bl === "erro" && e.a < FOE_BASE,
    ).length,
    0,
  );
});

test("crítico e tique de DoT ficam marcados nos quadros, sem mudar a soma do dano (26/11/2026)", () => {
  const d = dungeonById("masmorra-70")!;
  const fs = party(["guerreiro", "padre", "mago", "assassino"], 70);
  const r = simulateRun(d, fs, {
    mode: "aleatorio",
    random: randomSource(new Rng(5)),
    record: true,
  });
  const evs = r.frames!.flatMap((x) => x.e);
  const mine = evs.filter(
    (e) => (e.k === "golpe" || e.k === "magia") && e.a === 3 && e.b >= FOE_BASE,
  );
  assert.ok(mine.some((e) => "cr" in e && e.cr), "o assassino critou");
  assert.ok(
    mine.some((e) => e.k === "magia" && e.dt === "veneno"),
    "o veneno da Lâmina aparece como tique de veneno",
  );
  // Gravar continua sem mudar a corrida.
  const plain = simulateRun(d, fs, {
    mode: "aleatorio",
    random: randomSource(new Rng(5)),
  });
  assert.equal(plain.outcome, r.outcome);
  assert.equal(plain.seconds, r.seconds);
});

test("a marca do DoT traz o tipo do número e o quadro traz quem cada monstro mira, com a ameaça em % do alvo (26/11/2026)", () => {
  const d = dungeonById("masmorra-110")!;
  const r = simulateRun(
    d,
    party(["guerreiro", "druida", "assassino", "mago"], 110),
    { mode: "aleatorio", random: randomSource(new Rng(11)), record: true },
  );
  const f = r.frames!;
  // O tipo da marca é o mesmo do tique que sobe como número (a tela pinta os dois igual).
  const tickKind = new Map<string, string>();
  for (const x of f)
    for (const e of x.e)
      if (e.k === "magia" && e.dt) tickKind.set(`${e.a}|${e.s}`, e.dt);
  const dots = f.flatMap((x) => x.u?.x.flat() ?? []).filter((s) => s.k === "dot");
  assert.ok(dots.length > 0);
  for (const s of dots) {
    assert.ok(s.dk, `DoT ${s.s} sem tipo`);
    const k = tickKind.get(`${s.a}|${s.s}`);
    if (k) assert.equal(s.dk, k, s.s);
  }
  assert.ok(dots.some((s) => s.a === 2 && s.dk === "veneno"), "veneno do assassino");
  // Ameaça: um por inimigo; o alvo tem 100%; quem passa de 110% já teria puxado.
  let seen = 0;
  for (const x of f) {
    if (!x.g) continue;
    assert.equal(x.g.length, x.x.length);
    for (const g of x.g) {
      if (!g) continue;
      seen++;
      assert.equal(g.p.length, x.h.length);
      assert.ok(g.a >= -1 && g.a < x.h.length);
      if (g.a >= 0 && x.h[g.a]! > 0) assert.equal(g.p[g.a], 100);
    }
  }
  assert.ok(seen > 0, "a ameaça aparece nas salas");
});

test("medidor: o pior momento do grupo é o segundo de menor vida somada (D113)", () => {
  const d = dungeonById("masmorra-70")!;
  // Oito níveis abaixo da Masmorra: o grupo passa aperto.
  const heroes = party(REF, 62);
  const max = heroes.map((p) => Math.round(p.stats.hp));
  const r = simulateRun(d, heroes, { mode: "esperado", record: true });
  const f = r.frames!;
  const m = meterOf(f, 4, f.length, max);
  const low = m.low!;
  // A conta à mão: a vida de cada um até a máxima, quem caiu conta zero; no empate, o primeiro.
  const total = max.reduce((a, b) => a + b, 0);
  let best = { s: 0, hp: 2 };
  for (const fr of f) {
    const sum = fr.h.reduce((a, h, i) => a + Math.min(h, max[i]!), 0);
    const hp = Math.round((sum / total) * 1e4) / 1e4;
    if (hp < best.hp) best = { s: fr.s, hp };
  }
  assert.equal(low.from, 1);
  assert.equal(low.s, best.s);
  assert.equal(low.hp, best.hp);
  assert.ok(low.hp < 0.9, `o grupo não passou aperto (${low.hp})`);
  const at = f.find((fr) => fr.s === low.s)!;
  assert.equal(low.st, at.st);
  assert.equal(low.up, at.h.filter((h) => h > 0).length);
  if (r.outcome === "vitoria") assert.ok(low.up > 0);
  if (low.up > 0) {
    assert.ok(at.h[low.weak]! > 0, "o mais fraco está de pé");
    at.h.forEach((h, i) => {
      if (h > 0) assert.ok(Math.min(h, max[i]!) / max[i]! >= low.weakHp - 1e-4);
    });
  } else assert.equal(low.weak, -1);

  // Quem chega no meio leva o que já passou, e somar o resto dá o mesmo que a corrida inteira.
  const half = meterOf(f, 4, 10, max);
  assert.equal(half.low!.from, 1);
  const rest = cloneMeter(half);
  for (const fr of f) addFrame(rest, fr);
  assert.deepEqual(rest, m);

  // Sem a vida máxima não há pior momento, e o resto do medidor não muda.
  const plain = meterOf(f, 4);
  assert.equal(plain.low, undefined);
  assert.equal(plain.hpMax, undefined);
  const { low: _low, hpMax: _max, ...same } = m;
  assert.deepEqual(same, plain);

  // Quem começa a contar no meio guarda desde quando.
  const late = emptyMeter(4, max);
  late.s = 10;
  for (const fr of f) addFrame(late, fr);
  assert.equal(late.low!.from, 11);

  // O que vem torto da rede não entra.
  assert.equal(
    cloneMeter({ ...m, low: { ...low, hp: Number.NaN } }).low,
    undefined,
  );
  assert.equal(cloneMeter({ ...m, hpMax: [1, 2] }).hpMax, undefined);
  assert.equal(emptyMeter(4, [1, 2, 3]).hpMax, undefined);
});

test("medidor: a melhor janela de Vulnerável é a quebra em que mais saiu vida do chefe (D114)", () => {
  const d = dungeonById("masmorra-70")!;
  const r = simulateRun(d, party(REF, 70), { mode: "esperado", record: true });
  const f = r.frames!;
  const m = meterOf(f, 4);
  const rooms = dungeonRooms(d, 4, createMonsters(gameBalance));
  const window = gameBalance.cfg.posture.vulnerableSeconds;

  // As janelas à mão: cada quebra abre uma, e o que o quadro traz entra na que está aberta.
  const wins: { s: number; st: number; b: number; cut: number }[] = [];
  for (const fr of f) {
    for (const ev of fr.e)
      if (ev.k === "mecanica" && ev.s === "quebra")
        wins.push({ s: fr.s, st: fr.st, b: ev.a, cut: 0 });
    if (fr.vd === undefined) continue;
    assert.ok(Number.isInteger(fr.vd) && fr.vd > 0, "vd inteiro e positivo");
    const w = wins.at(-1);
    assert.ok(w, `vida tirada na janela antes de qualquer quebra (s ${fr.s})`);
    // Nada fora da janela: do segundo da quebra ao segundo em que ela fecha.
    assert.ok(fr.s <= w.s + Math.ceil(window), `fora da janela (s ${fr.s})`);
    assert.equal(fr.st, w.st);
    w.cut = Math.round((w.cut + fr.vd / 1e4) * 1e4) / 1e4;
  }
  assert.ok(wins.length > 0, "a Postura do chefe não quebrou");
  assert.equal(m.breaks, wins.length);

  // Nos segundos inteiros dentro da janela, o que o quadro diz é o dano dos heróis no chefe sobre
  // a vida máxima dele (em centésimos de %; a folga é o arredondamento dos eventos e do total).
  for (const w of wins) {
    const hp = rooms[w.st]![w.b - FOE_BASE]!.hp;
    for (let k = w.s + 1; k <= w.s + Math.floor(window) - 1; k++) {
      const fr = f.find((x) => x.s === k);
      if (!fr || fr.st !== w.st) break;
      let dmg = 0;
      let n = 0;
      for (const ev of fr.e)
        if (
          (ev.k === "golpe" || ev.k === "magia") &&
          ev.b === w.b &&
          ev.a < 4
        ) {
          if (ev.k === "magia" && ev.cura) continue;
          dmg += ev.v;
          n++;
        }
      const slack = 1 + (n * 0.5 * 1e4) / hp;
      assert.ok(
        Math.abs((fr.vd ?? 0) - (dmg / hp) * 1e4) <= slack,
        `s ${k}: vd ${fr.vd} × dano ${dmg} de ${hp}`,
      );
    }
  }

  // O medidor guarda a melhor (no empate, a primeira) e a que a última quebra abriu.
  let best = wins[0]!;
  for (const w of wins) if (w.cut > best.cut) best = w;
  assert.ok(best.cut > 0.01, `a janela não tirou nada (${best.cut})`);
  assert.ok(best.cut < 1);
  const last = wins.at(-1)!;
  assert.deepEqual(m.win, {
    from: 1,
    cur: { s: last.s, st: last.st, cut: last.cut },
    best: { s: best.s, st: best.st, cut: best.cut },
  });

  // Quem chega no meio da janela leva o que já passou, e somar o resto dá a corrida inteira.
  const half = meterOf(f, 4, best.s + 2);
  assert.equal(half.win!.cur!.s, best.s);
  assert.ok(half.win!.cur!.cut > 0 && half.win!.cur!.cut < best.cut);
  const rest = cloneMeter(half);
  for (const fr of f) addFrame(rest, fr);
  assert.deepEqual(rest, m);

  // Quem começa a contar no meio guarda desde quando.
  const late = emptyMeter(4);
  late.s = 10;
  for (const fr of f) addFrame(late, fr);
  assert.equal(late.win!.from, 11);

  // O medidor de um servidor de antes das janelas não traz o campo, e o que vem torto não entra.
  const { win: _win, ...old } = m;
  assert.equal(cloneMeter(old).win, undefined);
  assert.equal(
    cloneMeter({ ...m, win: { ...m.win!, from: Number.NaN } }).win,
    undefined,
  );
  assert.equal(
    cloneMeter({
      ...m,
      win: { from: 1, cur: null, best: { s: 1, st: 0, cut: Number.NaN } },
    }).win,
    undefined,
  );

  // Sem Postura para quebrar não há janela: a conta existe e fica vazia.
  const hunt = simulateRun(
    dungeonById("cacada-60")!,
    party(["guerreiro"], 60),
    {
      mode: "esperado",
      record: true,
    },
  );
  assert.ok(hunt.frames!.every((fr) => fr.vd === undefined));
  assert.deepEqual(meterOf(hunt.frames!, 1).win, {
    from: 1,
    cur: null,
    best: null,
  });
});

test("medidor: o último gole de cada poção, que em quem zerou o estoque é quando as poções acabaram (D137)", () => {
  const d = dungeonById("masmorra-110")!;
  // O trio de referência com 10 poções cada: quem cura bebe todas antes do fim.
  const few = (["guerreiro", "padre", "mago"] as ClassId[]).map((c) => {
    const f = belowLimitFighter(c, 110);
    return { ...f, potions: { ...f.potions, stock: 10 } };
  });
  const r = simulateRun(d, few, { mode: "esperado", record: true });
  const f = r.frames!;
  const m = meterOf(f, 3);

  // À mão: o segundo do último evento de poção de cada herói, por tipo, e quantas ele bebeu.
  const last = few.map(() => ({ hp: 0, mp: 0 }));
  const drunk = few.map(() => 0);
  for (const fr of f)
    for (const ev of fr.e)
      if (ev.k === "pocao") {
        last[ev.a]![ev.mana ? "mp" : "hp"] = fr.s;
        drunk[ev.a]!++;
      }
  assert.deepEqual(m.pot, last);
  // Quem cura zerou o estoque, e o último gole dele (de mana) é o segundo em que ele acabou.
  assert.equal(r.heroes[1]!.pots, 0, "o estoque de quem cura acabou");
  assert.equal(drunk[1], 10);
  assert.ok(
    last[1]!.mp > 0 && last[1]!.mp < f.at(-1)!.s,
    "acabou antes do fim",
  );
  // Quem não bebeu fica em zero.
  assert.ok(last.some((p) => p.hp === 0 || p.mp === 0));

  // Quem chega no meio com o total do servidor termina igual; a cópia não divide a conta.
  const half = meterOf(f, 3, Math.floor(f.length / 2));
  const rest = cloneMeter(half);
  for (const fr of f) addFrame(rest, fr);
  assert.deepEqual(rest.pot, m.pot);
  assert.notDeepEqual(half.pot, m.pot);
  // Um medidor de antes do D137 (sem o campo, ou com ele torto) começa a contar daqui.
  const zeros = few.map(() => ({ hp: 0, mp: 0 }));
  assert.deepEqual(cloneMeter({ ...m, pot: undefined }).pot, zeros);
  assert.deepEqual(cloneMeter({ ...m, pot: [{ hp: 1, mp: 2 }] }).pot, zeros);
  assert.deepEqual(
    cloneMeter({ ...m, pot: m.pot!.map(() => ({ hp: Number.NaN, mp: 0 })) })
      .pot,
    zeros,
  );
  assert.deepEqual(emptyMeter(2).pot, [
    { hp: 0, mp: 0 },
    { hp: 0, mp: 0 },
  ]);
});
