import assert from "node:assert/strict";
import { test } from "node:test";

import {
  type ClassId,
  type HeroV5,
  DUNGEONS,
  FOE_BASE,
  createHero,
  dungeonById,
  heroRunFighter,
  packTimeline,
  simulateRun,
  unpackTimeline,
} from "@muchat/space-core/game/ot/balance";

import { avatarGearOf } from "../hero.ts";
import {
  type Cue,
  afterHit,
  DAMAGE_COLOR,
  damageColor,
  fitName,
  foeArt,
  frameStep,
  heroGear,
  heroSpots,
  isRanged,
  monsterSpots,
  nextTelegraphs,
  ORDER_MS,
  planSecond,
  withSteals,
  planTimeline,
  ROOM_H,
  ROOM_W,
  ROOMS,
  roomCleared,
  roomFoes,
  shownTelegraph,
  SECOND_MS,
  TILE,
} from "./script.ts";

let n = 0;
/** Um herói da classe no nível, com poções de sobra (as corridas de teste passam por elas). */
function hero(cls: ClassId, level: number): HeroV5 {
  const h = createHero(cls, () => `t${n++}`);
  return {
    ...h,
    level,
    proficiency: 10 * level,
    potions: { hp: { pequena: 100, media: 0, grande: 0 }, mp: { pequena: 100, media: 0, grande: 0 } },
    supplies: { hp: 0.95, mp: 0.95 },
  };
}

const PARTIES: Record<string, HeroV5[]> = {
  "cacada-1": [hero("guerreiro", 3), hero("mago", 3)],
  "cacada-10": [hero("cacador", 12), hero("padre", 12)],
  "masmorra-40": [hero("guerreiro", 45), hero("padre", 45), hero("mago", 45), hero("cacador", 45)],
};

const gearOf = (h: HeroV5) => {
  const g = avatarGearOf(h.equipment);
  return heroGear(g.weapon, g.shield);
};

test("a família da arma decide a cara do herói; sem arma, punhos", () => {
  assert.deepEqual(heroGear("bastao", null), { look: "cajado", element: "terra", shield: false });
  assert.equal(heroGear("cetro", null).look, "varinha");
  assert.equal(heroGear("arco", null).look, "arco");
  assert.equal(heroGear("besta", null).look, "besta");
  assert.equal(heroGear("martelo", null).look, "maca");
  assert.equal(heroGear("espada", "escudo").shield, true);
  assert.equal(heroGear("espada", "focus").shield, false);
  assert.equal(heroGear("item-de-outra-versao", null).look, "punhos");
  assert.equal(heroGear(null, null).look, "punhos");
  assert.equal(isRanged("arco"), true);
  assert.equal(isRanged("maca"), false);
});

test("heróis: um lugar para cada, quem bate de perto na frente, tudo dentro da sala", () => {
  for (const party of Object.values(PARTIES)) {
    const gears = party.map(gearOf);
    const spots = heroSpots(gears);
    assert.equal(new Set(spots.map((s) => `${s.x},${s.y}`)).size, spots.length);
    spots.forEach((s, i) => {
      assert.ok(s.x > 0 && s.x < ROOM_W * TILE && s.y > TILE && s.y <= (ROOM_H - 1) * TILE);
      if (!isRanged(gears[i]!.look)) for (let j = 0; j < spots.length; j++) if (isRanged(gears[j]!.look)) assert.ok(s.x > spots[j]!.x);
    });
  }
});

test("monstros: lugares distintos, o chefe 2 × 2 sem ninguém em cima, arte para todos", () => {
  for (const d of DUNGEONS) {
    for (let members = 1; members <= 4; members++) {
      const rooms = roomFoes(d.id, members);
      assert.equal(rooms.length, ROOMS);
      rooms.forEach((foes, st) => {
        assert.ok(foes.every((f) => f.art && f.name && f.hp > 0), `${d.id} ${st}`);
        const spots = monsterSpots(foes.map((f) => f.boss));
        assert.equal(new Set(spots.map((s) => `${s.x},${s.y}`)).size, spots.length, `${d.id} ${st} ${members}`);
        for (const s of spots) assert.ok(s.x > 8.5 * TILE && s.x < ROOM_W * TILE && s.y <= (ROOM_H - 1) * TILE);
        const boss = spots.find((s) => s.size === 2);
        if (boss)
          for (const s of spots) {
            if (s === boss) continue;
            const inside = s.x > boss.x - TILE && s.x < boss.x + TILE && s.y > boss.y - 2 * TILE && s.y <= boss.y;
            assert.ok(!inside, `${d.id} ${st}: monstro dentro do chefe`);
          }
      });
      assert.ok(rooms[3]!.some((f) => f.boss), `${d.id}: a última sala tem o chefe`);
    }
  }
  // Mais monstros que lugares (os invocados): não quebra e não empilha no mesmo ponto.
  const many = monsterSpots(Array.from({ length: 40 }, () => false));
  assert.equal(new Set(many.map((s) => `${s.x},${s.y}`)).size, 40);
  // A região escolhe o chefe e os elementais (Terras Congeladas: gelo).
  assert.equal(foeArt({ archetype: "chefe", family: "fera" }, 1, 0), "rei-javali");
  assert.equal(foeArt({ archetype: "lacaio", family: "elemental" }, 5, 0), "espirito-da-nevasca");
});

test("invocados que chegam no meio da sala não mexem no lugar de quem já está nela (28/11/2026)", () => {
  // A cena acrescenta os lacaios da Invocação com a sala montada (scene.ts, growRoom): os lugares dos
  // primeiros têm de ser os mesmos com e sem eles, senão o chefe e os vivos pulariam de lugar.
  for (const d of DUNGEONS.filter((x) => x.kind !== "cacada" && x.level >= 70)) {
    const boss = roomFoes(d.id, 4)[3]!.map((f) => f.boss);
    const before = monsterSpots(boss);
    for (let extra = 1; extra <= 12; extra++) {
      const after = monsterSpots([...boss, ...Array.from({ length: extra }, () => false)]);
      assert.deepEqual(after.slice(0, before.length), before, `${d.id} +${extra}`);
      assert.equal(new Set(after.map((s) => `${s.x},${s.y}`)).size, after.length, `${d.id} +${extra}: dois no mesmo lugar`);
    }
  }
});

test("D157: o preparo do chefe acende no aviso e apaga no golpe, na quebra e na sala nova", () => {
  const boss = FOE_BASE;
  const ev = (k: string, rest: Record<string, unknown> = {}): { k: string } => ({ k, ...rest });
  const aviso = (s: string, tenths: number, b?: number, a = boss) => ev("aviso", { a, s, in: tenths, ...(b === undefined ? {} : { b }) });
  const none = nextTelegraphs([ev("golpe", { a: 0, b: boss, v: 10 })], [], 0);
  assert.equal(none.length, 0);
  const one = nextTelegraphs([aviso("golpe-pesado", 15, 1)], none, 1000);
  assert.deepEqual(one, [{ who: boss, s: "golpe-pesado", target: 1, area: false, t0: 1000, ms: 1500 }]);
  // Nada novo no segundo: a mesma lista (a cena não recomeça a contagem).
  assert.equal(nextTelegraphs([ev("golpe", { a: 0, b: boss, v: 10 })], one, 2000), one);
  assert.equal(nextTelegraphs([], one, 2000), one);
  // O golpe apaga o dele; outra mecânica, ou a de outro chefe, não mexe.
  assert.equal(nextTelegraphs([ev("mecanica", { a: boss, s: "golpe-pesado", b: 1 })], one, 3000).length, 0);
  assert.equal(nextTelegraphs([ev("mecanica", { a: boss, s: "sangramento" })], one, 3000), one);
  assert.equal(nextTelegraphs([ev("mecanica", { a: boss + 1, s: "golpe-pesado" })], one, 3000), one);
  // A troca de fase não apaga (os golpes só chegam mais cedo); a sala nova apaga.
  assert.equal(nextTelegraphs([ev("mecanica", { a: boss, s: "fase" })], one, 3000), one);
  assert.equal(nextTelegraphs([ev("sala")], one, 3000).length, 0);
  // Dois preparos ao mesmo tempo: a Conjuração (4 s, no grupo todo) e o Golpe Pesado (1,5 s, num alvo).
  const two = nextTelegraphs([aviso("conjuracao", 40)], one, 1200);
  assert.equal(two.length, 2);
  assert.deepEqual(two[1], { who: boss, s: "conjuracao", area: true, t0: 1200, ms: 4000 });
  // A cena mostra o que cai primeiro; caído ele, o outro; passado o tempo e a folga, nenhum.
  assert.equal(shownTelegraph(two, 1300, 1500)!.s, "golpe-pesado");
  const after = nextTelegraphs([ev("mecanica", { a: boss, s: "golpe-pesado", b: 1 })], two, 3000);
  assert.equal(shownTelegraph(after, 3000, 1500)!.s, "conjuracao");
  assert.equal(shownTelegraph(two, 4100, 1500)!.s, "conjuracao");
  assert.equal(shownTelegraph(two, 6701, 1500), null);
  // A Postura quebrada apaga todos os daquele chefe, e só os dele; o que a luta avisa de novo no mesmo
  // segundo fica.
  const other = nextTelegraphs([aviso("talho", 15, undefined, boss + 1)], two, 1400);
  assert.deepEqual(nextTelegraphs([ev("mecanica", { a: boss, s: "quebra" })], other, 2000).map((t) => t.who), [boss + 1]);
  const again = nextTelegraphs([ev("mecanica", { a: boss, s: "quebra" }), aviso("sangramento", 12)], two, 2000);
  assert.deepEqual(again.map((t) => t.s), ["sangramento"]);
  assert.equal(again[0]!.area, false);
  // O aviso repetido da mesma mecânica recomeça o dele, sem duplicar.
  const twice = nextTelegraphs([aviso("golpe-pesado", 15, 2)], one, 5000);
  assert.deepEqual(twice, [{ who: boss, s: "golpe-pesado", target: 2, area: false, t0: 5000, ms: 1500 }]);
  // O Pulso e o Talho caem em todos. Aviso de herói não existe: se vier, a cena não põe sinal nele.
  assert.equal(nextTelegraphs([aviso("pulso", 15)], [], 0)[0]!.area, true);
  assert.equal(nextTelegraphs([aviso("talho", 15)], [], 0)[0]!.area, true);
  assert.equal(nextTelegraphs([aviso("golpe-pesado", 15, 0, 0)], [], 0).length, 0);
});

test("D157: em corridas inteiras, todo aviso do chefe vira preparo e sai com o golpe, sem ficar para trás", () => {
  let warned = 0;
  let landed = 0;
  let most = 0;
  for (const level of [70, 100]) {
    const party = (["guerreiro", "padre", "mago", "cacador"] as ClassId[]).map((c) => hero(c, level));
    for (let seed = 1; seed <= 3; seed++) {
      let s = seed;
      const random = { next: () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296) };
      const r = simulateRun(dungeonById("masmorra-40")!, party.map((h) => heroRunFighter(h)), { mode: "aleatorio", random, record: true });
      let cur: ReturnType<typeof nextTelegraphs> = [];
      r.frames!.forEach((f, i) => {
        // Um quadro por segundo: o relógio da cena anda 1000 ms a cada um.
        const now = i * 1000;
        const next = nextTelegraphs(f.e, cur, now);
        const avisos = f.e.filter((e) => e.k === "aviso") as { a: number; s: string; b?: number }[];
        warned += avisos.length;
        for (const a of avisos) {
          const t = next.find((x) => x.who === a.a && x.s === a.s);
          assert.ok(t, `aviso de ${a.s} sem preparo`);
          assert.ok(t.who - FOE_BASE < f.x.length, `chefe ${t.who}`);
          assert.equal(t.target, a.b);
          if (t.target !== undefined) assert.ok(t.target < party.length);
        }
        for (const t of cur) {
          if (next.includes(t)) continue;
          landed++;
          // Saiu com o golpe: no segundo em que a barra enche, nunca depois da folga da cena.
          assert.ok(now - t.t0 <= Math.ceil(t.ms / 1000) * 1000, `${t.s} saiu ${now - t.t0} ms depois do aviso de ${t.ms} ms`);
        }
        for (const t of next) assert.ok(now - t.t0 <= t.ms + 1500, `${t.s} ficou para trás`);
        most = Math.max(most, next.length);
        cur = next;
      });
    }
  }
  assert.ok(warned >= 10, `só ${warned} avisos nas corridas de teste`);
  assert.ok(landed >= 10, `só ${landed} golpes avisados caíram`);
  assert.ok(most >= 2, "nenhum segundo com dois preparos ao mesmo tempo");
});

test("cada segundo de corridas inteiras vira um roteiro de ~0,8 s, sem perder dano nem cura", () => {
  let seconds = 0;
  let areas = 0;
  let potions = 0;
  for (const [dungeon, party] of Object.entries(PARTIES)) {
    for (let seed = 1; seed <= 3; seed++) {
      let s = seed;
      const random = { next: () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296) };
      const r = simulateRun(dungeonById(dungeon)!, party.map((h) => heroRunFighter(h)), { mode: "aleatorio", random, record: true });
      const gears = party.map(gearOf);
      const rooms = roomFoes(dungeon, party.length);
      for (const f of r.frames!) {
        const foes = Array.from({ length: Math.max(f.x.length, rooms[f.st]!.length) }, (_, i) => rooms[f.st]![i] ?? { magic: false });
        const p = planSecond({ events: f.e, gears, classes: party.map((h) => h.cls), foes, delay: seed % 2 ? 350 : 0 });
        seconds++;
        assert.ok(p.end <= SECOND_MS + 200, `fim em ${p.end} ms`);
        const valid = (ref: number) => (ref >= FOE_BASE ? ref - FOE_BASE < foes.length : ref < party.length);
        for (const c of p.cues) {
          assert.ok(c.at >= 0);
          const refs = "who" in c ? [c.who] : "from" in c ? [c.from, c.to] : [c.on];
          for (const ref of refs) assert.ok(valid(ref), `ator ${ref} em ${c.k}`);
        }
        const hits = p.cues.filter((c): c is Extract<Cue, { k: "hit" }> => c.k === "hit");
        const dealt = (...how: string[]) => hits.filter((c) => how.includes(c.how)).reduce((a, c) => a + c.v, 0);
        const evs = f.e.filter((e) => e.k === "golpe" || e.k === "magia") as { k: string; a: number; b: number; v: number; cura?: true; bl?: string }[];
        const drunk = f.e.filter((e) => e.k === "pocao") as { v: number; mana?: true }[];
        potions += drunk.length;
        assert.equal(dealt("cura"), evs.filter((e) => e.cura).reduce((a, e) => a + e.v, 0) + drunk.filter((e) => !e.mana).reduce((a, e) => a + e.v, 0));
        assert.equal(dealt("mana"), drunk.filter((e) => e.mana).reduce((a, e) => a + e.v, 0));
        // Dano: tudo o que não é cura nem esquiva (a skill num aliado sem cura só brilha).
        const onAlly = (e: { a: number; b: number; k: string }) => e.k === "magia" && e.a < FOE_BASE && e.b < FOE_BASE;
        assert.equal(
          dealt("dano", "bloqueio", "imune"),
          evs.filter((e) => !e.cura && e.bl !== "erro" && !onAlly(e)).reduce((a, e) => a + e.v, 0),
        );
        const byTime = new Map<number, number>();
        for (const c of p.cues) if (c.k === "burst") byTime.set(c.at, (byTime.get(c.at) ?? 0) + 1);
        for (const k of byTime.values()) if (k > 1) areas++;
      }
    }
  }
  assert.ok(seconds > 200, `${seconds} segundos`);
  assert.ok(potions > 0, "nenhuma poção bebida nas corridas de teste");
  assert.ok(areas > 0, "nenhum ataque em área visto (o Pulso do chefe da masmorra)");
});

test("tipo de evento desconhecido (o que vier depois desta versão) passa batido", () => {
  const gears = [heroGear("espada", null)];
  const p = planSecond({
    events: [{ k: "evento-novo", a: 0 } as { k: string }, { k: "lanca", a: 0, s: "x" } as { k: string }, { k: "golpe", a: 0, b: 100, v: 12 } as { k: string }],
    gears,
    classes: ["guerreiro"],
    foes: [{ magic: false }],
  });
  assert.deepEqual(
    p.cues.map((c) => c.k),
    ["lunge", "hit"],
  );
  assert.deepEqual(planSecond({ events: [{ k: "novo" }], gears, classes: ["guerreiro"], foes: [] }), { cues: [], end: 0 });
});

test("poção: vida em verde, mana em azul sem mexer na vida; o Cataclismo é uma chama no chefe", () => {
  const p = planSecond({
    events: [
      { k: "pocao", a: 0, v: 40 },
      { k: "pocao", a: 1, v: 60, mana: true },
      { k: "cataclismo", a: 100, n: 2 },
      { k: "magia", a: 100, b: 0, v: 300, s: "cataclismo" },
      { k: "magia", a: 100, b: 1, v: 200, s: "cataclismo" },
    ] as unknown as { k: string }[],
    gears: [heroGear("espada", null), heroGear("cajado", null)],
    classes: ["guerreiro", "druida"],
    foes: [{ magic: false }],
  });
  const hits = p.cues.filter((c): c is Extract<Cue, { k: "hit" }> => c.k === "hit");
  assert.deepEqual(
    hits.map((h) => [h.who, h.how, h.v]),
    [
      [0, "cura", 40],
      [1, "mana", 60],
      [0, "dano", 300],
      [1, "dano", 200],
    ],
  );
  assert.equal(afterHit(10, 100, { v: 60, how: "mana" }), 10);
  assert.ok(p.cues.some((c) => c.k === "burst" && c.who === 100 && c.el === "fogo"));
  // Em área: os dois heróis no mesmo instante.
  const area = hits.filter((h) => h.v >= 200);
  assert.equal(area[0]!.at, area[1]!.at);
});

test("roubo de vida: a vida sobe igual, com a marca do sinal discreto; a cura lançada e a poção não têm", () => {
  const p = planTimeline({
    events: [
      { k: "magia", a: 0, b: 0, v: 6, s: "equipamento", cura: true, rv: true, t: 3 },
      { k: "magia", a: 0, b: 0, v: 80, s: "curar", cura: true, t: 5 },
      { k: "pocao", a: 0, v: 40, t: 7 },
    ],
    gears: [heroGear("adaga", null)],
    classes: ["alquimista"],
    foes: [{ magic: false }],
  });
  assert.deepEqual(
    hitsOf(p).map((c) => [c.how, c.v, c.steal ?? false]),
    [
      ["cura", 6, true],
      ["cura", 80, false],
      ["cura", 40, false],
    ],
  );
});

test("roubo de vida sem movimento: a soma do segundo leva a marca pela linha do tempo, menos a que junta cura lançada", () => {
  const heal = (s: string, v: number) => ({ k: "magia" as const, a: 0, b: 0, v, s, cura: true as const });
  const events = withSteals(
    [heal("equipamento", 6), heal("elo-sagrado", 90), heal("curar", 80), { k: "golpe", a: 0, b: 100, v: 12 }],
    [
      { ...heal("equipamento", 6), rv: true, t: 9, fl: true },
      { ...heal("elo-sagrado", 10), rv: true, t: 2 },
      { ...heal("elo-sagrado", 80), t: 5 },
      { ...heal("curar", 80), t: 5 },
    ],
  );
  assert.deepEqual(
    events.map((e) => e.rv ?? false),
    [true, false, false, false],
  );
  const p = planSecond({ events, gears: [heroGear("adaga", null)], classes: ["alquimista"], foes: [{ magic: false }] });
  assert.deepEqual(
    hitsOf(p).filter((c) => c.how === "cura").map((c) => [c.v, c.steal ?? false]),
    [
      [6, true],
      [90, false],
      [80, false],
    ],
  );
});

test("vida mostrada: dano e bloqueio tiram, cura põe, esquiva não mexe, nos limites", () => {
  assert.equal(afterHit(10, 50, { v: 30, how: "dano" }), 0);
  assert.equal(afterHit(40, 50, { v: 30, how: "cura" }), 50);
  assert.equal(afterHit(40, 50, { v: 8, how: "bloqueio" }), 32);
  assert.equal(afterHit(40, 50, { v: 9, how: "erro" }), 40);
});

test("quadro novo: corrida nova começa do estado, o segundo seguinte anima, o repetido não", () => {
  assert.equal(frameStep(null, "r1", 5), "reset");
  assert.equal(frameStep({ run: "r0", s: 9 }, "r1", 0), "reset");
  assert.equal(frameStep({ run: "r1", s: 5 }, "r1", 6), "animate");
  assert.equal(frameStep({ run: "r1", s: 5 }, "r1", 9), "animate");
  assert.equal(frameStep({ run: "r1", s: 5 }, "r1", 5), "same");
  assert.equal(frameStep({ run: "r1", s: 5 }, "r1", 3), "snap");
});

test("sala limpa com outra depois: hora de andar até a porta", () => {
  assert.equal(roomCleared({ st: 0, x: [0, 0] }), true);
  assert.equal(roomCleared({ st: 0, x: [0, 3] }), false);
  assert.equal(roomCleared({ st: 3, x: [0] }), false);
  assert.equal(roomCleared({ st: 0, x: [] }), false);
});

test("nome comprido corta em palavra, com reticências", () => {
  const m = (s: string) => s.length * 5;
  assert.equal(fitName("Lacaio humanoide", 100, m), "Lacaio humanoide");
  assert.equal(fitName("Chefe da masmorra", 60, m), "Chefe da…");
  assert.equal(fitName("Chefe da masmorra", 30, m), "Chefe…");
  assert.equal(fitName("X", 1, m), "…");
});

test("errou e esquivou: o golpe sai sem o impacto, com o erro em quem foi atacado (26/11/2026)", () => {
  const p = planSecond({
    events: [
      // O herói (espada) errou o monstro; a skill dele também.
      { k: "golpe", a: 0, b: FOE_BASE, v: 0, bl: "erro" },
      { k: "magia", a: 0, b: FOE_BASE, v: 0, s: "golpe-brutal", bl: "erro" },
      // O monstro errou o herói (esquiva) e depois bateu num bloqueio.
      { k: "golpe", a: FOE_BASE, b: 0, v: 0, bl: "erro" },
      { k: "golpe", a: FOE_BASE, b: 0, v: 7, bl: "bloqueio" },
    ] as unknown as { k: string }[],
    gears: [heroGear("espada", null)],
    classes: ["guerreiro"],
    foes: [{ magic: false }],
  });
  const hits = p.cues.filter((c): c is Extract<Cue, { k: "hit" }> => c.k === "hit");
  assert.deepEqual(
    hits.map((h) => [h.who, h.how, h.v]),
    [
      [FOE_BASE, "erro", 0],
      [FOE_BASE, "erro", 0],
      [0, "erro", 0],
      [0, "bloqueio", 7],
    ],
  );
  // A skill que errou não tem o corte do impacto.
  assert.equal(p.cues.filter((c) => c.k === "slash").length, 0);
});

test("cores do número de dano: físico branco, crítico amarelo, mágico magenta, veneno verde, queimadura laranja (26/11/2026)", () => {
  assert.equal(damageColor({ el: "fisico" }, false), DAMAGE_COLOR.fisico);
  assert.equal(damageColor({ el: "fisico", crit: true }, false), DAMAGE_COLOR.critico);
  for (const el of ["fogo", "gelo", "energia", "terra", "morte"] as const)
    assert.equal(damageColor({ el }, false), DAMAGE_COLOR.magico, el);
  assert.equal(damageColor({ el: "fisico", dot: "veneno" }, false), DAMAGE_COLOR.veneno);
  assert.equal(damageColor({ el: "fogo", dot: "queimadura" }, false), DAMAGE_COLOR.queimadura);
  assert.equal(damageColor({ el: "fisico", dot: "sangramento" }, false), DAMAGE_COLOR.sangramento);
  assert.equal(damageColor({ el: "sagrado" }, false), DAMAGE_COLOR.sagrado);
  // DoT sem tipo próprio (Nevasca, Espinhos) segue o elemento.
  assert.equal(damageColor({ el: "gelo", dot: "dot" }, false), DAMAGE_COLOR.magico);
  // O que o herói recebe é vermelho, qualquer que seja o tipo.
  assert.equal(damageColor({ el: "fisico", crit: true }, true), DAMAGE_COLOR.recebido);
  // As cores não se repetem.
  assert.equal(new Set(Object.values(DAMAGE_COLOR)).size, Object.keys(DAMAGE_COLOR).length);
});

test("crítico e tique de DoT chegam ao número; o tique não anima um golpe novo (26/11/2026)", () => {
  const p = planSecond({
    events: [
      { k: "golpe", a: 0, b: FOE_BASE, v: 80, cr: true },
      { k: "magia", a: 0, b: FOE_BASE, v: 30, s: "lamina-envenenada", dt: "veneno" },
    ] as unknown as { k: string }[],
    gears: [heroGear("adaga", null)],
    classes: ["assassino"],
    foes: [{ magic: false }],
  });
  const hits = p.cues.filter((c): c is Extract<Cue, { k: "hit" }> => c.k === "hit");
  assert.deepEqual(
    hits.map((h) => [h.v, h.crit ?? false, h.dot ?? null]),
    [
      [80, true, null],
      [30, false, "veneno"],
    ],
  );
  // Um golpe só (o do ataque básico): o veneno não avança de novo no monstro.
  assert.equal(p.cues.filter((c) => c.k === "lunge").length, 1);
});

// ---- a luta em ordem (Fase 7 do rework) ---------------------------------------------

const hitsOf = (p: { cues: Cue[] }) => p.cues.filter((c): c is Extract<Cue, { k: "hit" }> => c.k === "hit");
/** O número que a tela mostra para o valor de um acontecimento. */
const shownV = (v: number) => (v > 0 ? Math.max(1, Math.round(v)) : v);

test("luta em ordem: corridas inteiras cabem na janela, sem perder dano, cura nem escudo", () => {
  let seconds = 0;
  let flows = 0;
  for (const [dungeon, party] of Object.entries(PARTIES)) {
    for (let seed = 1; seed <= 3; seed++) {
      let s = seed;
      const random = { next: () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296) };
      const r = simulateRun(dungeonById(dungeon)!, party.map((h) => heroRunFighter(h)), { mode: "aleatorio", random, record: true, timeline: true });
      const gears = party.map(gearOf);
      const rooms = roomFoes(dungeon, party.length);
      for (const f of r.frames!) {
        const foes = Array.from({ length: Math.max(f.x.length, rooms[f.st]!.length) }, (_, i) => rooms[f.st]![i] ?? { magic: false });
        // Como chega pela rede: o formato curto, ida e volta.
        const line = unpackTimeline(JSON.parse(JSON.stringify(packTimeline(f.ev!))));
        const delay = seed % 2 ? 350 : 0;
        const p = planTimeline({ events: line, gears, classes: party.map((h) => h.cls), foes, delay });
        seconds++;
        flows += line.filter((e) => e.fl).length;
        const valid = (ref: number) => (ref >= FOE_BASE ? ref - FOE_BASE < foes.length : ref < party.length);
        for (const c of p.cues) {
          assert.ok(c.at >= delay, `passo antes do começo: ${c.at} < ${delay}`);
          const refs = "who" in c ? [c.who] : "from" in c ? [c.from, c.to] : [c.on];
          for (const ref of refs) assert.ok(valid(ref), `ator ${ref} em ${c.k}`);
        }
        // O segundo fecha antes do seguinte chegar (a folga é para a rede); só o raio em cadeia,
        // que salta de alvo em alvo, e o meteoro do último décimo podem passar um pouco.
        assert.ok(p.end <= 1000 + 300, `fim em ${p.end} ms`);
        if (p.cues.length) assert.equal(p.end, p.cues.at(-1)!.at + 40);
        const hits = hitsOf(p);
        const dealt = (...how: string[]) => hits.filter((c) => how.includes(c.how)).reduce((a, c) => a + c.v, 0);
        const sum = (list: { v: number }[]) => list.reduce((a, e) => a + shownV(e.v), 0);
        const evs = line.filter((e) => e.k === "golpe" || e.k === "magia") as { k: string; a: number; b: number; v: number; cura?: true; bl?: string }[];
        const drunk = line.filter((e) => e.k === "pocao") as { v: number; mana?: true }[];
        const held = line.filter((e) => e.k === "absorve") as { v: number }[];
        assert.equal(dealt("cura"), sum(evs.filter((e) => e.cura)) + sum(drunk.filter((e) => !e.mana)));
        assert.equal(dealt("mana"), sum(drunk.filter((e) => e.mana)));
        const onAlly = (e: { a: number; b: number; k: string }) => e.k === "magia" && e.a < FOE_BASE && e.b < FOE_BASE;
        assert.equal(dealt("dano", "bloqueio", "imune"), sum(evs.filter((e) => !e.cura && e.bl !== "erro" && !onAlly(e))));
        assert.equal(dealt("absorve"), sum(held));
      }
    }
  }
  assert.ok(seconds > 200, `${seconds} segundos`);
  assert.ok(flows > 0, "nenhum tique contínuo nas corridas de teste");
});

test("luta em ordem: cada acontecimento no décimo dele; o número no instante, o gesto antes", () => {
  const base = { gears: [heroGear("espada", null), heroGear("arco", null)], classes: ["guerreiro", "cacador"] as ClassId[], foes: [{ magic: false }, { magic: false }] };
  const slot = (ORDER_MS - 90) / 10;
  const at = (t: number, k = 0, n = 1) => Math.round(90 + (t + k / n) * slot);
  const p = planTimeline({
    ...base,
    events: [
      { k: "golpe", a: 0, b: 100, v: 10.4, t: 2 },
      { k: "golpe", a: 100, b: 0, v: 7, t: 5 },
      { k: "golpe", a: 1, b: 100, v: 20, cr: true, t: 5 },
      { k: "abate", b: 100, t: 5 },
      { k: "golpe", a: 0, b: 101, v: 0.3, t: 9 },
    ],
  });
  assert.deepEqual(
    hitsOf(p).map((c) => [c.who, c.v, c.at]),
    [
      [100, 10, at(2)],
      [0, 7, at(5, 0, 2)],
      [100, 20, at(5, 1, 2)],
      [101, 1, at(9)],
    ],
  );
  // O passo sai o tempo de chegar antes do número; a flecha, o tempo do voo.
  const lunges = p.cues.filter((c) => c.k === "lunge").map((c) => c.at);
  assert.deepEqual(lunges, [at(2) - 90, at(5, 0, 2) - 90, at(9) - 90]);
  const shot = p.cues.find((c) => c.k === "shot")!;
  assert.equal(shot.at, at(5, 1, 2) - 190);
  // O corpo cai logo depois do golpe que matou (o segundo dos dois do décimo).
  assert.equal(p.cues.find((c) => c.k === "die")!.at, at(5, 1, 2) + 30);
  assert.ok(at(9) < ORDER_MS);
});

test("luta em ordem: nenhum impacto passa na frente do anterior, mesmo com o tiro do primeiro décimo", () => {
  const base = { gears: [heroGear("arco", null), heroGear("espada", null)], classes: ["cacador", "guerreiro"] as ClassId[], foes: [{ magic: false }] };
  const p = planTimeline({
    ...base,
    events: [
      { k: "golpe", a: 0, b: 100, v: 30, t: 0 },
      { k: "golpe", a: 1, b: 100, v: 12, t: 1 },
      { k: "golpe", a: 1, b: 100, v: 13, t: 4 },
    ],
  });
  const hits = hitsOf(p);
  assert.deepEqual(hits.map((c) => c.v), [30, 12, 13]);
  // A flecha do décimo 0 leva 190 ms; o golpe de perto do décimo 1 espera por ela.
  assert.equal(hits[0]!.at, 190);
  assert.equal(hits[1]!.at, 190);
  assert.ok(hits[2]!.at > hits[1]!.at);
  // E o grupo que acabou de entrar na sala só começa depois de chegar.
  const late = planTimeline({ ...base, delay: 350, events: [{ k: "golpe", a: 1, b: 100, v: 12, t: 0 }] });
  assert.ok(late.cues.every((c) => c.at >= 350));
  assert.ok(hitsOf(late)[0]!.at <= ORDER_MS);
});

test("luta em ordem: o contínuo se espalha na janela e não passa da queda de quem ele derrubou", () => {
  const base = { gears: [heroGear("espada", null), heroGear("adaga", null)], classes: ["guerreiro", "assassino"] as ClassId[], foes: [{ magic: false }, { magic: false }] };
  const p = planTimeline({
    ...base,
    events: [
      { k: "golpe", a: 0, b: 100, v: 50, t: 3 },
      { k: "abate", b: 100, t: 3 },
      { k: "magia", a: 1, b: 100, v: 9.6, s: "veneno-de-teste", dt: "veneno", t: 9, fl: true },
      { k: "magia", a: 1, b: 101, v: 4, s: "veneno-de-teste", dt: "veneno", t: 9, fl: true },
      { k: "magia", a: 100, b: 0, v: 6, s: "maldicao", dt: "dot", t: 9, fl: true },
    ],
  });
  const die = p.cues.find((c) => c.k === "die")!;
  const ticks = hitsOf(p).filter((c) => c.dot);
  assert.deepEqual(ticks.map((c) => [c.who, c.v]), [[100, 10], [101, 4], [0, 6]]);
  // O tique em quem morreu sai antes do corpo cair; os outros, pelo meio e pelo fim da janela.
  assert.ok(ticks[0]!.at < die.at);
  assert.ok(ticks[1]!.at > 300 && ticks[1]!.at < ticks[2]!.at && ticks[2]!.at <= ORDER_MS);
  // Tique de monstro em herói: só o número, sem projétil novo a cada segundo.
  assert.equal(p.cues.filter((c) => c.k === "shot").length, 0);
});

test("luta em ordem: o escudo que segura o golpe aparece com o número dele e não mexe na vida", () => {
  const p = planTimeline({
    gears: [heroGear("espada", "escudo")],
    classes: ["paladino"],
    foes: [{ magic: false }],
    events: [
      { k: "absorve", a: 100, b: 0, v: 146.1, s: "escudo-da-fe", t: 4 },
      { k: "golpe", a: 100, b: 0, v: 12, t: 4 },
    ],
  });
  assert.deepEqual(
    hitsOf(p).map((c) => [c.who, c.how, c.v]),
    [
      [0, "absorve", 146],
      [0, "dano", 12],
    ],
  );
  assert.equal(afterHit(100, 100, { v: 146, how: "absorve" }), 100);
  // O roteiro dos eventos somados não conhece o escudo: passa batido, como todo evento novo.
  const old = planSecond({ events: [{ k: "aviso", a: 100, s: "pulso", in: 20 } as { k: string }], gears: [], classes: [], foes: [] });
  assert.deepEqual(old.cues, []);
});
