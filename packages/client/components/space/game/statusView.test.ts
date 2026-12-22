import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { type FrameStatus, FOE_BASE } from "@muchat/space-core/game/ot/balance";

// The texts come through the lingui macro, which only the build expands: here it is the plain text.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@lingui/core/macro")
      return { url: "test:macro", shortCircuit: true };
    const local =
      !!context.parentURL?.includes("/space/game/") &&
      /^\.\/\w+$/.test(specifier);
    return next(local ? `${specifier}.ts` : specifier, context);
  },
  load(url, context, next) {
    return url === "test:macro"
      ? {
          format: "module",
          shortCircuit: true,
          source:
            "export const t = (s, ...v) => s.reduce((a, x, i) => a + v[i - 1] + x);",
        }
      : next(url, context);
  },
});
const { statusViews } = await import("./statusView.ts");

// A explicação do ícone: o que é, o que faz, quanto falta e de onde veio.
const party = [
  { cls: "mago", name: "Ana" },
  { cls: "padre", name: "Bia" },
  { cls: "cacador", name: "Kael" },
] as const;
const foe = (i: number) => `Lobo ${i + 1}`;
const onFoe = (...list: FrameStatus[]) =>
  statusViews(list, party, null, { foe });
const onHero = (i: number, ...list: FrameStatus[]) =>
  statusViews(list, party, party[i]!.cls, { self: party[i]!.name, foe });

test("explicação: o atordoamento diz a skill e o herói de onde veio", () => {
  const [v] = onFoe({
    s: "atordoado",
    k: "atordoado",
    t: 2,
    a: 0,
    o: "meteoro",
  });
  assert.deepEqual(v!.tip.split("\n"), [
    "Atordoado",
    "Não age enquanto durar.",
    "Acaba em 2 s.",
    "Origem: habilidade Meteoro, de Ana.",
  ]);
});

test("explicação: o escudo diz quem pôs, seja o aliado ou o próprio herói", () => {
  const st: FrameStatus = { s: "escudo", k: "escudo", t: 5, v: 800 };
  assert.match(onHero(0, { ...st, a: 1 })[0]!.tip, /Origem: .*Bia\.$/);
  const own = onHero(0, st)[0]!.tip;
  assert.match(own, /Origem: .*Ana\.$/);
  assert.match(own, /Segura mais 800 de dano antes da vida\./);
});

test("explicação: o estado com nome vira um ícone só com a redução que veio junto", () => {
  const cold = onFoe(
    { s: "gelado", k: "debuff", st: "velocidade", t: 4, a: 0, p: 0.2 },
    { s: "gelado", k: "estado", t: 4, a: 0, o: "nevasca" },
  );
  assert.equal(cold.length, 1);
  assert.match(cold[0]!.tip, /^Gelado · marca\n/);
  assert.match(cold[0]!.tip, /20%/);
  const marked = onFoe(
    { s: "marcado", k: "estado", t: 9, a: 2, o: "marca-do-cacador" },
    {
      s: "marca-do-cacador",
      k: "debuff",
      st: "danoRecebido",
      t: 9,
      a: 2,
      p: 0.08,
    },
  );
  assert.equal(marked.length, 1);
  assert.match(marked[0]!.tip, /\+8% de dano recebido\./);
  // De outro herói é outro efeito: cada um com o seu ícone.
  assert.equal(
    onFoe(
      { s: "bencao", k: "buff", st: "dano", t: 5, a: 0, p: 0.1 },
      { s: "bencao", k: "buff", st: "dano", t: 5, a: 1, p: 0.1 },
    ).length,
    2,
  );
});

test("explicação: o efeito negativo do herói diz de qual inimigo veio", () => {
  const [v] = onHero(1, { s: "maldicao", k: "debuff", t: 6, a: FOE_BASE + 1 });
  assert.match(v!.tip, /\nOrigem: ataque de Lobo 2\.$/);
  const [bare] = onHero(1, { s: "maldicao", k: "debuff", t: 6 });
  assert.match(bare!.tip, /\nOrigem: ataque do inimigo\.$/);
  // O chefe tem nome próprio em cada tela: a frase não escolhe um.
  const [boss] = statusViews(
    [{ s: "sangramento", k: "debuff", t: 6, a: FOE_BASE }],
    party,
    "padre",
    { self: "Bia", foe: () => null },
  );
  assert.deepEqual(boss!.tip.split("\n"), [
    "Sangramento",
    "Perde vida a cada segundo (dano físico); a purificação tira.",
    "Acaba em 6 s.",
    "Origem: ataque do chefe.",
  ]);
});

test("explicação: a janela sem valor não vira +0%", () => {
  const [v] = onHero(0, {
    s: "contra-golpe",
    k: "buff",
    st: "dano",
    t: 3,
    p: 0,
  });
  assert.doesNotMatch(v!.tip, /\b0%/);
  assert.match(v!.tip, /Devolve um golpe quando bloqueia\./);
});
