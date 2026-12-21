import assert from "node:assert/strict";
import { test } from "node:test";

import { SKILLS_BY_CLASS } from "@muchat/space-core/game/ot/balance";

import { type Cue, LOB_MS, heroGear, planSecond, RAIN_MS } from "./script.ts";
import {
  CAST_FX,
  FX_COLOR,
  SCHOOL_COLOR,
  classSignKey,
  classSigns,
  lingerFor,
  lingersOf,
} from "./skillFx.ts";

const FOE = 100;
const plan = (
  cls: string[],
  events: object[],
  looks = cls.map(() => "espada"),
) =>
  planSecond({
    events: events as { k: string }[],
    gears: looks.map((l) => heroGear(l as never, null)),
    classes: cls as never,
    foes: [
      { magic: false },
      { magic: false },
      { magic: false },
      { magic: false },
    ],
  });
const of = <K extends Cue["k"]>(cues: Cue[], k: K) =>
  cues.filter((c): c is Extract<Cue, { k: K }> => c.k === k);

test("efeitos de skill: toda receita é de uma skill que existe", () => {
  const ids = new Set(
    Object.values(SKILLS_BY_CLASS)
      .flat()
      .map((s) => s.id),
  );
  for (const id of Object.keys(CAST_FX)) assert.ok(ids.has(id), id);
});

test("Redemoinho em 3 monstros: um giro só em quem soltou, um corte e um número em cada alvo, juntos", () => {
  const p = plan(
    ["guerreiro"],
    [0, 1, 2].map((i) => ({
      k: "magia",
      a: 0,
      b: FOE + i,
      v: 50,
      s: "redemoinho",
    })),
  );
  const spin = of(p.cues, "spin");
  assert.equal(spin.length, 1);
  assert.equal(spin[0]!.who, 0);
  const hits = of(p.cues, "hit");
  assert.deepEqual(
    hits.map((h) => h.who),
    [FOE, FOE + 1, FOE + 2],
  );
  assert.equal(
    new Set(hits.map((h) => h.at)).size,
    1,
    "os três ao mesmo tempo",
  );
  assert.equal(of(p.cues, "slash").length, 3);
  assert.equal(of(p.cues, "lunge").length, 0, "não avança: gira");
});

test("Chuva de Flechas: flechas caindo em cada alvo, o número chega com elas; sem projétil do caçador", () => {
  const p = plan(
    ["cacador"],
    [0, 1].map((i) => ({
      k: "magia",
      a: 0,
      b: FOE + i,
      v: 30,
      s: "chuva-de-flechas",
    })),
    ["arco"],
  );
  const rain = of(p.cues, "rain");
  assert.equal(rain.length, 2);
  assert.equal(of(p.cues, "shot").length, 0);
  for (const h of of(p.cues, "hit")) assert.equal(h.at, rain[0]!.at + RAIN_MS);
});

test("Raio em Cadeia: do mago ao 1º alvo e de um alvo ao seguinte, em ordem", () => {
  const p = plan(
    ["mago"],
    [2, 0, 1].map((i) => ({
      k: "magia",
      a: 0,
      b: FOE + i,
      v: 80,
      s: "raio-em-cadeia",
    })),
    ["cajado"],
  );
  const beams = of(p.cues, "beam");
  assert.deepEqual(
    beams.map((b) => [b.from, b.to]),
    [
      [0, FOE + 2],
      [FOE + 2, FOE],
      [FOE, FOE + 1],
    ],
  );
  assert.ok(beams[0]!.at < beams[1]!.at && beams[1]!.at < beams[2]!.at);
});

test("Meteoro: a pedra cai em cada alvo e estoura; skill sem receita segue como antes", () => {
  const p = plan(
    ["mago"],
    [{ k: "magia", a: 0, b: FOE, v: 300, s: "meteoro" }],
    ["cajado"],
  );
  assert.equal(of(p.cues, "drop").length, 1);
  assert.equal(of(p.cues, "burst").length, 1);
  const plain = plan(
    ["mago"],
    [{ k: "magia", a: 0, b: FOE, v: 90, s: "seta-arcana" }],
    ["cajado"],
  );
  assert.deepEqual(
    plain.cues.map((c) => c.k),
    ["shot", "burst", "hit"],
  );
});

test("lançamento: a Nuvem Tóxica e a Consagração viram o gatilho do efeito; o tique do DoT continua número", () => {
  const p = plan(
    ["assassino", "paladino"],
    [
      { k: "magia", a: 0, b: FOE, v: 12, s: "fumaca", dt: "veneno" },
      { k: "lanca", a: 0, s: "fumaca" },
      { k: "lanca", a: 1, s: "consagracao" },
      { k: "lanca", a: 1, s: "golpe-sagrado" },
    ],
  );
  assert.deepEqual(
    of(p.cues, "cast").map((c) => [c.who, c.s]),
    [
      [0, "fumaca"],
      [1, "consagracao"],
    ],
  );
  assert.equal(of(p.cues, "hit")[0]!.dot, "veneno");
});

test("o que dura: nuvem verde no veneno da Nuvem Tóxica, círculo dourado da Consagração, bolha dos escudos", () => {
  assert.deepEqual(lingerFor({ s: "fumaca", k: "dot" }), {
    art: "nuvem",
    color: FX_COLOR.veneno,
    layer: "cima",
  });
  assert.equal(lingerFor({ s: "consagracao", k: "dot" })?.layer, "chao");
  assert.equal(lingerFor({ s: "nevasca", k: "debuff" })?.art, "floco");
  assert.equal(
    lingerFor({ s: "escudo-de-mana", k: "mana" })?.color,
    FX_COLOR.mana,
  );
  assert.equal(
    lingerFor({ s: "escudo-sagrado", k: "escudo" })?.color,
    FX_COLOR.branco,
  );
  // D66: a Devoção vira um elo dourado do aliado até quem protege (um por paladino).
  assert.deepEqual(lingerFor({ s: "intervencao-divina", k: "buff", st: "devocao", a: 2 }), {
    art: "elo",
    color: FX_COLOR.sagrado,
    layer: "chao",
    from: 2,
  });
  assert.equal(
    lingersOf([
      { s: "intervencao-divina", k: "buff", st: "devocao", a: 0 },
      { s: "intervencao-divina", k: "buff", st: "devocao", a: 3 },
    ]).length,
    2,
  );
  // O veneno da Lâmina não vira nuvem (só o da Nuvem Tóxica).
  assert.equal(lingerFor({ s: "lamina-envenenada", k: "dot" }), null);
  // A Nevasca põe DoT e lentidão: um floco só.
  assert.equal(
    lingersOf([
      { s: "nevasca", k: "dot" },
      { s: "nevasca", k: "debuff" },
    ]).length,
    1,
  );
});

// ---- assinaturas de classe (peça 70, D150) ---------------------------------------

const banner = (a?: number) => ({
  s: "estandarte-de-guerra",
  k: "buff" as const,
  st: "dano",
  t: 12,
  ...(a === undefined ? {} : { a }),
});

test("assinatura do guerreiro: a chama da Fúria só com ele Enfurecido, e cresce com a barra", () => {
  const cls = ["guerreiro", "padre"] as const;
  const at = (r: number) =>
    classSigns(cls, { h: [100, 100], r: [r, -1] }).filter(
      (s) => s.kind === "furia",
    );
  assert.deepEqual(at(49), []);
  assert.deepEqual(at(50), [{ kind: "furia", ref: 0, k: 0 }]);
  assert.deepEqual(at(75), [{ kind: "furia", ref: 0, k: 0.5 }]);
  assert.deepEqual(at(100), [{ kind: "furia", ref: 0, k: 1 }]);
  // Caído não tem chama; sem o recurso no quadro também não.
  assert.deepEqual(classSigns(cls, { h: [0, 100], r: [80, -1] }), []);
  assert.deepEqual(classSigns(cls, { h: [100, 100] }), []);
  assert.deepEqual(classSigns(cls, null), []);
});

test("assinatura do guerreiro: o recurso cheio de outra classe não acende a chama", () => {
  assert.deepEqual(
    classSigns(["monge", "mago"], { h: [100, 100], r: [100, 100] }).filter(
      (s) => s.kind === "furia" || s.kind === "estandarte",
    ),
    [],
  );
});

test("assinatura do guerreiro: o estandarte fica fincado enquanto o buff dele vale no grupo", () => {
  const cls = ["padre", "guerreiro", "guerreiro"] as const;
  const h = [100, 100, 100];
  // O buff do grupo diz de quem é: só o guerreiro que soltou finca.
  assert.deepEqual(
    classSigns(cls, {
      h,
      u: { h: [[banner(1)], [banner(1)], [banner(1)]], x: [] },
    }),
    [{ kind: "estandarte", ref: 1, k: 1 }],
  );
  // Sem o buff, sem estandarte; outro buff do mesmo guerreiro não conta.
  assert.deepEqual(classSigns(cls, { h, u: { h: [[], [], []], x: [] } }), []);
  assert.deepEqual(
    classSigns(cls, {
      h,
      u: {
        h: [[{ ...banner(1), s: "grito-de-guerra" }], [], []],
        x: [],
      },
    }),
    [],
  );
  // Sozinho, o buff vem sem autor na lista do próprio guerreiro.
  assert.deepEqual(
    classSigns(["guerreiro"], { h: [100], u: { h: [[banner()]], x: [] } }),
    [{ kind: "estandarte", ref: 0, k: 1 }],
  );
  // O guerreiro caiu: o estandarte sai com ele.
  assert.deepEqual(
    classSigns(cls, {
      h: [100, 0, 100],
      u: { h: [[banner(1)], [], [banner(1)]], x: [] },
    }),
    [],
  );
});

// ---- as outras oito classes (peça 71, D151) -----------------------------------------

const st = (
  s: string,
  k: "buff" | "debuff" | "dot" | "hot" | "estado",
  more: { st?: string; a?: number } = {},
) => ({ s, k, t: 6, ...more });

test("assinatura do paladino: o resplendor só em Convicção (Fé de 3 para cima), e cresce com a Fé", () => {
  const at = (r: number) =>
    classSigns(["paladino", "padre"], { h: [100, 100], r: [r, 0] });
  assert.deepEqual(at(2), []);
  assert.deepEqual(at(3), [{ kind: "conviccao", ref: 0, k: 0 }]);
  assert.deepEqual(at(4), [{ kind: "conviccao", ref: 0, k: 0.5 }]);
  assert.deepEqual(at(5), [{ kind: "conviccao", ref: 0, k: 1 }]);
});

test("assinatura do monge: uma esfera por ponto inteiro de Chi", () => {
  const at = (r: number) => classSigns(["monge"], { h: [100], r: [r] });
  assert.deepEqual(at(0.9), []);
  assert.deepEqual(at(1), [{ kind: "chi", ref: 0, k: 0.2, n: 1 }]);
  assert.deepEqual(at(4.9), [{ kind: "chi", ref: 0, k: 0.8, n: 4 }]);
  assert.deepEqual(at(5), [{ kind: "chi", ref: 0, k: 1, n: 5 }]);
});

test("assinatura do padre: a auréola só com a Graça cheia", () => {
  const at = (r: number) =>
    classSigns(["guerreiro", "padre"], { h: [100, 100], r: [0, r] });
  assert.deepEqual(at(2), []);
  assert.deepEqual(at(3), [{ kind: "graca", ref: 1, k: 1 }]);
});

test("assinatura do druida: o broto em quem tem a cura contínua dele e os espinhos em quem tem a Casca", () => {
  const cls = ["guerreiro", "druida", "alquimista"] as const;
  const h = [100, 100, 100];
  const hot = st("rejuvenescer", "hot", { a: 1 });
  const bark = st("casca-de-espinhos", "buff", { st: "espinhos", a: 1 });
  assert.deepEqual(
    classSigns(cls, { h, u: { h: [[hot, bark], [hot], []], x: [] } }),
    [
      { kind: "broto", ref: 1, k: 1, on: 0 },
      { kind: "espinhos", ref: 1, k: 1, on: 0 },
      { kind: "broto", ref: 1, k: 1, on: 1 },
    ],
  );
  // A cura contínua de outro (a poção do alquimista) e o reforço de outro tipo não plantam nada.
  assert.deepEqual(
    classSigns(cls, {
      h,
      u: {
        h: [
          [
            st("pocao", "hot", { a: 2 }),
            st("cancao-da-floresta", "buff", { st: "dano", a: 1 }),
          ],
          [],
          [],
        ],
        x: [],
      },
    }),
    [],
  );
  // Aliado caído não tem broto; sozinho, o efeito vem sem autor no próprio druida.
  assert.deepEqual(
    classSigns(cls, { h: [0, 100, 100], u: { h: [[hot], [], []], x: [] } }),
    [],
  );
  assert.deepEqual(
    classSigns(["druida"], {
      h: [100],
      u: { h: [[st("rejuvenescer", "hot")]], x: [] },
    }),
    [{ kind: "broto", ref: 0, k: 1, on: 0 }],
  );
});

test("assinatura do druida: cada broto tem a sua chave", () => {
  const keys = [
    { kind: "broto", ref: 1, k: 1, on: 0 },
    { kind: "broto", ref: 1, k: 1, on: 2 },
    { kind: "espinhos", ref: 1, k: 1, on: 0 },
    { kind: "chi", ref: 1, k: 1, n: 5 },
  ].map((s) => classSignKey(s as never));
  assert.equal(new Set(keys).size, keys.length);
});

test("assinatura do mago: uma runa por ponto de Sintonia, na cor do elemento da sequência", () => {
  const at = (r: number, school?: string) =>
    classSigns(["mago"], {
      h: [100],
      r: [r],
      u: {
        h: [school ? [st(school, "buff", { st: "escola" })] : []],
        x: [],
      },
    });
  assert.deepEqual(at(0, "fogo"), []);
  assert.deepEqual(at(1, "fogo"), [
    { kind: "sintonia", ref: 0, k: 0.5, n: 1, color: SCHOOL_COLOR.fogo },
  ]);
  assert.deepEqual(at(2, "gelo"), [
    { kind: "sintonia", ref: 0, k: 1, n: 2, color: SCHOOL_COLOR.gelo },
  ]);
  assert.deepEqual(at(2, "arcano"), [
    { kind: "sintonia", ref: 0, k: 1, n: 2, color: SCHOOL_COLOR.arcano },
  ]);
  // Sem o elemento no quadro, a cena pinta com a cor da classe.
  assert.deepEqual(at(1), [{ kind: "sintonia", ref: 0, k: 0.5, n: 1 }]);
});

test("assinatura do caçador: a mira no inimigo que ele marcou e a armadilha no que caiu nela", () => {
  const cls = ["cacador", "cacador"] as const;
  const h = [100, 100];
  const mark = (a: number) => st("marcado", "estado", { a });
  const trap = st("armadilha-explosiva", "dot", { a: 0 });
  const ice = st("armadilha-de-gelo", "debuff", { st: "velocidade", a: 0 });
  assert.deepEqual(
    classSigns(cls, {
      h,
      x: [50, 50, 50],
      u: { h: [[], []], x: [[mark(0)], [mark(1), trap], [ice]] },
    }),
    [
      { kind: "mira", ref: 0, k: 1, on: FOE },
      { kind: "armadilha", ref: 0, k: 1, on: FOE + 1 },
      { kind: "armadilha", ref: 0, k: 1, on: FOE + 2 },
      { kind: "mira", ref: 1, k: 1, on: FOE + 1 },
    ],
  );
  // O inimigo caiu: a mira sai com ele. E o veneno de outro não é armadilha.
  assert.deepEqual(
    classSigns(["cacador"], {
      h: [100],
      x: [0, 50],
      u: {
        h: [[]],
        x: [[mark(0)], [st("lamina-envenenada", "dot", { a: 0 })]],
      },
    }),
    [],
  );
});

test("assinatura do assassino: uma lâmina por ponto de Combo", () => {
  const at = (r: number) =>
    classSigns(["guerreiro", "assassino"], { h: [100, 100], r: [0, r] });
  assert.deepEqual(at(0.6), []);
  assert.deepEqual(at(2.9), [{ kind: "combo", ref: 1, k: 0.4, n: 2 }]);
  assert.deepEqual(at(5), [{ kind: "combo", ref: 1, k: 1, n: 5 }]);
});

test("frasco do alquimista: toda skill do kit dele sai em arco e estoura no verde, com a arma que for", () => {
  for (const look of ["adaga", "besta", "cetro"]) {
    const p = plan(
      ["alquimista"],
      [{ k: "magia", a: 0, b: FOE, v: 80, s: "fogo-alquimico" }],
      [look],
    );
    const shots = of(p.cues, "shot");
    assert.equal(shots.length, 1, look);
    assert.equal(shots[0]!.shot, "frasco");
    assert.equal(shots[0]!.dur, LOB_MS);
    // Não avança como golpe de perto, e o número cai junto com o estouro.
    assert.equal(of(p.cues, "lunge").length, 0, look);
    const burst = of(p.cues, "burst")[0]!;
    assert.equal(burst.el, "terra");
    assert.equal(of(p.cues, "hit")[0]!.at, burst.at);
  }
});

test("frasco do alquimista: o tique do fogo e a skill que não é do kit não viram frasco", () => {
  const tick = plan(
    ["alquimista"],
    [{ k: "magia", a: 0, b: FOE, v: 9, s: "fogo-alquimico", dt: "queimadura" }],
    ["adaga"],
  );
  assert.equal(of(tick.cues, "shot").length, 0);
  const other = plan(
    ["alquimista"],
    [{ k: "magia", a: 0, b: FOE, v: 30, s: "golpe-de-arma" }],
    ["besta"],
  );
  assert.ok(of(other.cues, "shot").every((c) => c.shot !== "frasco"));
  // Outra classe com a mesma skill no evento também não arremessa.
  const mage = plan(
    ["mago"],
    [{ k: "magia", a: 0, b: FOE, v: 30, s: "fogo-alquimico" }],
    ["cetro"],
  );
  assert.ok(of(mage.cues, "shot").every((c) => c.shot !== "frasco"));
});
