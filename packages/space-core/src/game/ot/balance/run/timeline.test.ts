import assert from "node:assert/strict";
import test from "node:test";

import { Rng } from "../../../rng.ts";
import { randomSource } from "../combat/fight.ts";
import {
  type FighterInput,
  type FighterResult,
  type TimelineEvent,
  FOE_BASE,
} from "../combat/types.ts";
import type { ClassId } from "../content.ts";
import { DUNGEONS, dungeonById } from "../dungeons/catalog.ts";
import { balance as B } from "../formulas.ts";
import { limitFighter } from "../sim/calibration.ts";
import { type RunFrame, simulateRun } from "./simulate.ts";

// A linha do tempo da luta (Fase 1 do rework): os acontecimentos um a um, em ordem, com o décimo de
// segundo, e o aviso das mecânicas antes de elas caírem. Opcional; sem ela os quadros não mudam.

const party = (classes: ClassId[], L: number): FighterInput[] =>
  classes.map((c) => limitFighter(c, L));
const REF: ClassId[] = ["paladino", "padre", "mago", "cacador", "assassino"];
const opts = (mode: "esperado" | "aleatorio", seed = 5) =>
  mode === "esperado"
    ? { mode }
    : { mode, random: randomSource(new Rng(seed)) };
/** O instante de um evento da linha do tempo, em segundos da corrida. */
const at = (f: RunFrame, ev: TimelineEvent): number => f.s - 1 + ev.t / 10;

test("linha do tempo: ligar não muda a corrida nem os quadros de sempre", () => {
  const d = dungeonById("masmorra-110")!;
  for (const mode of ["esperado", "aleatorio"] as const) {
    const plain = simulateRun(d, party(REF, 110), {
      ...opts(mode),
      record: true,
    });
    const timed = simulateRun(d, party(REF, 110), {
      ...opts(mode),
      record: true,
      timeline: true,
    });
    assert.equal(timed.outcome, plain.outcome, mode);
    assert.equal(timed.seconds, plain.seconds, mode);
    assert.deepEqual(timed.heroes, plain.heroes, mode);
    assert.ok(plain.frames!.every((f) => f.ev === undefined));
    assert.ok(timed.frames!.every((f) => Array.isArray(f.ev)));
    assert.deepEqual(
      timed.frames!.map((f) => {
        const rest: Partial<RunFrame> = { ...f };
        delete rest.ev;
        return rest;
      }),
      plain.frames,
      mode,
    );
  }
});

test("linha do tempo: em ordem, com o décimo de 0 a 9, e o contínuo somado no fim do segundo", () => {
  const d = dungeonById("masmorra-110")!;
  const r = simulateRun(d, party(REF, 110), {
    ...opts("aleatorio"),
    record: true,
    timeline: true,
  });
  let discrete = 0;
  let flow = 0;
  for (const f of r.frames!) {
    let last = 0;
    for (const ev of f.ev!) {
      assert.ok(Number.isInteger(ev.t) && ev.t >= 0 && ev.t <= 9, `t=${ev.t}`);
      assert.ok(ev.t >= last, `fora de ordem no segundo ${f.s}`);
      last = ev.t;
      if (ev.fl) {
        flow++;
        assert.equal(ev.t, 9);
        assert.equal(ev.k, "magia");
      } else discrete++;
    }
  }
  assert.ok(discrete > 200, `${discrete} eventos`);
  assert.ok(flow > 0, "DoT ou HoT somado");
  // Um golpe por ataque: o herói que bate 2× no segundo aparece 2× (no quadro de sempre, 1 soma).
  const twice = r.frames!.some((f) => {
    const seen = new Set<string>();
    for (const ev of f.ev!)
      if (ev.k === "golpe" && ev.a < FOE_BASE && ev.v > 0) {
        const key = `${ev.a}|${ev.b}`;
        if (seen.has(key)) return true;
        seen.add(key);
      }
    return false;
  });
  assert.ok(twice, "nenhum segundo com dois golpes do mesmo herói no alvo");
});

test("linha do tempo: a soma dos eventos é a do quadro, por autor, alvo e origem", () => {
  const d = dungeonById("masmorra-110")!;
  type Sum = Map<string, { v: number; n: number }>;
  const bump = (m: Sum, k: string, v: number) => {
    const x = m.get(k) ?? { v: 0, n: 0 };
    x.v += v;
    x.n++;
    m.set(k, x);
  };
  const key = (ev: {
    k: string;
    a: number;
    b: number;
    s?: string;
    cura?: true;
  }) => `${ev.k}|${ev.a}|${ev.b}|${ev.s ?? ""}|${ev.cura ? 1 : 0}`;
  for (const mode of ["esperado", "aleatorio"] as const) {
    const r = simulateRun(d, party(REF, 110), {
      ...opts(mode, 9),
      record: true,
      timeline: true,
    });
    for (const f of r.frames!) {
      const framed: Sum = new Map();
      const timed: Sum = new Map();
      for (const ev of f.e)
        if ((ev.k === "golpe" || ev.k === "magia") && ev.v > 0)
          bump(framed, key(ev), ev.v);
      for (const ev of f.ev!)
        if ((ev.k === "golpe" || ev.k === "magia") && ev.v > 0)
          bump(timed, key(ev), ev.v);
      for (const [k, x] of framed) {
        const y = timed.get(k);
        assert.ok(y, `${mode} s${f.s}: ${k} no quadro e não na linha do tempo`);
        // O quadro arredonda cada soma para inteiro; a linha do tempo, cada evento para 1 casa.
        const slack = 0.5 * x.n + 0.05 * y.n + 1e-6;
        assert.ok(
          Math.abs(x.v - y.v) <= slack,
          `${mode} s${f.s} ${k}: quadro ${x.v} × linha ${y.v}`,
        );
      }
    }
  }
});

test("aviso: o Golpe Pesado é avisado ~1,5 s antes de cair, e o aviso diz em quem", () => {
  const d = DUNGEONS.find((x) => x.kind === "masmorra" && x.level === 110)!;
  const r = simulateRun(d, party(REF, 110), {
    ...opts("aleatorio", 3),
    record: true,
    timeline: true,
  });
  const warns: { at: number; lands: number; foe: number; b?: number }[] = [];
  const blows: { at: number; foe: number }[] = [];
  for (const f of r.frames!)
    for (const ev of f.ev!) {
      // Cada sala recomeça os contadores: aviso e golpe só casam dentro da mesma sala.
      const when = at(f, ev) + f.st * 1e4;
      if (ev.k === "aviso" && ev.s === "golpe-pesado")
        warns.push({
          at: when,
          lands: when + ev.in / 10,
          foe: ev.a,
          ...(ev.b !== undefined ? { b: ev.b } : {}),
        });
      if (ev.k === "mecanica" && ev.s === "golpe-pesado")
        blows.push({ at: when, foe: ev.a });
    }
  assert.ok(blows.length >= 2, `${blows.length} Golpes Pesados`);
  const lead = B.cfg.monsters.warningSeconds;
  for (const blow of blows) {
    const w = warns.find(
      (x) =>
        x.foe === blow.foe && x.at < blow.at && blow.at - x.at <= lead + 0.11,
    );
    assert.ok(w, `Golpe Pesado em ${blow.at} sem aviso antes`);
    assert.ok(
      blow.at - w.at >= lead - 0.21,
      `aviso só ${blow.at - w.at} s antes`,
    );
    assert.ok(
      Math.abs(w.lands - blow.at) <= 0.11,
      `previsto ${w.lands}, caiu ${blow.at}`,
    );
    assert.ok(w.b !== undefined, "o aviso não diz o alvo");
  }
  // Fase 4 (D97): o aviso também vai no quadro de sempre, que é o que a tela da corrida lê.
  const framed = r.frames!.flatMap((f) =>
    f.e.filter((ev) => ev.k === "aviso" && ev.s === "golpe-pesado"),
  );
  assert.equal(framed.length, warns.length);
});

test("aviso: as outras mecânicas com contador também avisam antes de disparar", () => {
  const d = DUNGEONS.find((x) => x.kind === "masmorra" && x.level === 110)!;
  const r = simulateRun(d, party(REF, 110), {
    ...opts("esperado"),
    record: true,
    timeline: true,
  });
  const all = r.frames!.flatMap((f) => f.ev!);
  const warned = new Set(all.flatMap((ev) => (ev.k === "aviso" ? [ev.s] : [])));
  const fired = new Set(
    all.flatMap((ev) => (ev.k === "mecanica" ? [ev.s] : [])),
  );
  // A troca de fase não tem contador: acontece quando a vida do chefe cruza o limiar. A quebra da
  // Postura também não: é o grupo que a faz (D96).
  fired.delete("fase");
  fired.delete("quebra");
  assert.ok(fired.size >= 3, [...fired].join(", "));
  for (const s of fired) assert.ok(warned.has(s), `${s} disparou sem aviso`);
});

test("conjuração: o lançar do Meteoro traz o tempo e o dano cai depois dele", () => {
  const d = dungeonById("masmorra-290")!;
  const r = simulateRun(d, party(REF, 290), {
    ...opts("esperado"),
    record: true,
    timeline: true,
  });
  const mage = REF.indexOf("mago");
  let cast: { at: number; c: number } | null = null;
  let checked = 0;
  for (const f of r.frames!)
    for (const ev of f.ev!) {
      if (ev.k === "lanca" && ev.a === mage && ev.s === "meteoro") {
        assert.ok(ev.c && ev.c > 0, "sem o tempo de conjuração");
        cast = { at: at(f, ev), c: ev.c };
      } else if (
        cast &&
        ev.k === "magia" &&
        ev.a === mage &&
        ev.s === "meteoro" &&
        !ev.fl
      ) {
        const waited = at(f, ev) - cast.at;
        assert.ok(
          Math.abs(waited - cast.c / 10) <= 0.21,
          `conjurou ${cast.c / 10} s, o dano veio em ${waited} s`,
        );
        cast = null;
        checked++;
      }
    }
  assert.ok(checked >= 1, "nenhum Meteoro conferido");
});

test("contribuição: recebido, escudo segurado, esquivas e bloqueios saem do resultado da luta", () => {
  const d = dungeonById("masmorra-110")!;
  const r = simulateRun(d, party(REF, 110), {
    ...opts("aleatorio", 21),
    record: true,
    timeline: true,
  });
  const total = (pick: (h: FighterResult) => number) =>
    REF.map((_, i) =>
      r.rooms.reduce((a, room) => a + pick(room.heroes[i]!), 0),
    );
  const taken = total((h) => h.taken);
  const absorbed = total((h) => h.absorbed);
  const blocks = total((h) => h.blocks);
  const dodges = total((h) => h.dodges);
  const tank = REF.indexOf("paladino");
  assert.ok(taken.every((v) => v >= 0));
  assert.equal(
    taken.indexOf(Math.max(...taken)),
    tank,
    `recebido: ${taken.map(Math.round).join(", ")}`,
  );
  assert.ok(blocks[tank]! > 0, "o paladino de escudo bloqueia");
  assert.ok(dodges.reduce((a, b) => a + b, 0) > 0, "alguém esquiva");
  // O escudo conta para quem o pôs: a soma bate com os eventos "absorve" da linha do tempo.
  const seen = r
    .frames!.flatMap((f) => f.ev!)
    .reduce((a, ev) => a + (ev.k === "absorve" ? ev.v : 0), 0);
  const sum = absorbed.reduce((a, b) => a + b, 0);
  assert.ok(sum > 0, "nenhum escudo segurou nada");
  assert.ok(
    Math.abs(seen - sum) <= 0.06 * r.frames!.length + 1,
    `${seen} × ${sum}`,
  );
});

test("linha do tempo: o roubo de vida do item vem somado no segundo e marcado, mesmo com DoT", () => {
  // O Alquimista deixa DoT em todos: solta, a cura do anel dele vinha umas 12 vezes por segundo e o
  // efeito de cura da tela não apagava.
  const d = dungeonById("cacada-110")!;
  const me = limitFighter("alquimista", 110);
  const r = simulateRun(d, [{ ...me, gear: { ...me.gear, leech: 0.003 } }], {
    ...opts("aleatorio", 7),
    record: true,
    timeline: true,
  });
  let seconds = 0;
  let ticks = 0;
  for (const f of r.frames!) {
    const mine = f.ev!.filter(
      (ev) => ev.k === "magia" && ev.s === "equipamento",
    );
    assert.ok(
      mine.length <= 1,
      `${mine.length} curas do item no segundo ${f.s}`,
    );
    assert.ok(mine.every((ev) => ev.fl === true && ev.rv === true));
    if (mine.length > 0) seconds++;
    ticks += f.ev!.filter((ev) => ev.k === "magia" && ev.dt).length;
    // A marca é da linha do tempo: o quadro de sempre não muda.
    assert.ok(f.e.every((ev) => !("rv" in ev)));
  }
  assert.ok(ticks > 0, "nenhum DoT na corrida de teste");
  assert.ok(seconds > 5, `roubo de vida em ${seconds} segundos`);
});

test("linha do tempo: só a cura que se repete a cada golpe leva a marca", () => {
  const d = dungeonById("masmorra-110")!;
  const r = simulateRun(d, party(["guerreiro", "padre", "mago"], 110), {
    ...opts("aleatorio", 9),
    record: true,
    timeline: true,
  });
  const heals = r.frames!.flatMap((f) =>
    f.ev!.flatMap((ev) => (ev.k === "magia" && ev.cura ? [ev] : [])),
  );
  // A Sede de Batalha do guerreiro sai com o id da skill que bateu, nele mesmo.
  const thirst = heals.filter((ev) => ev.a === 0 && ev.b === 0 && ev.rv);
  assert.ok(thirst.length > 0, "nenhum roubo de vida do guerreiro");
  const cast = heals.filter((ev) => ev.a === 1 && ev.s === "curar");
  assert.ok(cast.length > 0, "nenhum Curar do padre");
  assert.ok(cast.every((ev) => !ev.rv));
  assert.ok(
    r.frames!.every((f) =>
      f.ev!.every((ev) => !ev.rv || (ev.k === "magia" && ev.cura)),
    ),
  );
});

test("linha do tempo: as Raízes Fundas sob um DoT do chefe saem somadas no segundo e marcadas", () => {
  // O veneno bate a cada décimo; cada tique devolvia o que a cura contínua guardou, solto.
  const d = dungeonById("masmorra-110")!;
  let ticked = 0;
  for (const seed of [9, 11]) {
    const r = simulateRun(d, party(["guerreiro", "druida", "alquimista"], 110), {
      ...opts("aleatorio", seed),
      record: true,
      timeline: true,
    });
    for (const f of r.frames!) {
      const roots = f.ev!.filter((ev) => ev.k === "magia" && ev.s === "raizes-fundas");
      assert.ok(roots.every((ev) => ev.rv === true));
      const flows = roots.flatMap((ev) => (ev.fl && ev.k === "magia" ? [`${ev.a}|${ev.b}`] : []));
      assert.equal(new Set(flows).size, flows.length, `segundo ${f.s}`);
      ticked += flows.length;
      // Soltas ficam só as dos golpes inteiros.
      assert.ok(roots.length - flows.length <= 6, `${roots.length} no segundo ${f.s}`);
    }
  }
  assert.ok(ticked > 0, "nenhuma cura das Raízes em tique nas corridas de teste");
});
