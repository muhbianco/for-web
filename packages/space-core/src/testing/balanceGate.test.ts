import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { reportParts } from "../game/ot/balance/sim/report.ts";
import {
  type GateUnit,
  type Stamp,
  HEAVY_TESTS,
  STAMP_MAX_AGE_MS,
  allTests,
  dropStamp,
  gateUnits,
  groupCosts,
  importClosure,
  pruneStamps,
  quickTests,
  readStamp,
  unitKey,
  writeStamp,
} from "./balanceGate.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PARTS = reportParts({ mcRuns: 1 }).map((p) => p.id);
const UNITS = gateUnits(PARTS, 200);
const NOW = Date.parse("2026-12-22T12:00:00Z");

function inTemp(run: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "balance-gate-"));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
/** Um pacote mínimo: o teste importa `a`, que importa `b`; `solto` não é importado por ninguém. */
function fixture(dir: string, over: Record<string, string> = {}) {
  const files: Record<string, string> = {
    "lock.yaml": "zod: 1",
    "src/x.test.ts": 'import test from "node:test";\nimport { a } from "./a.ts";\ntest("x", () => void a);\n',
    "src/a.ts": 'import { z } from "zod";\nexport { b as a } from "./sub/b.ts";\nexport const s = z;\n',
    "src/sub/b.ts": "export const b = 1;\n",
    "src/solto.ts": "export const solto = 1;\n",
    ...over,
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
}
const X: GateUnit = { id: "x", group: "x", entry: "src/x.test.ts", args: [] };
const keyOf = (root: string, unit = X, runtime = "node-1") => unitKey(unit, { root, shared: ["lock.yaml"], runtime }).key;

test("portão: teste rápido e prova pesada cobrem todos os testes, sem repetir nem faltar", () => {
  const heavy = HEAVY_TESTS.map((t) => t.file);
  for (const f of heavy) assert.ok(existsSync(join(ROOT, f)), `${f} mudou de lugar: acerte HEAVY_TESTS`);
  const quick = quickTests(ROOT);
  assert.deepEqual([...quick, ...heavy].sort(), allTests(ROOT));
  assert.equal(new Set([...quick, ...heavy]).size, quick.length + heavy.length);
  assert.ok(quick.includes("src/testing/voiceGuard.test.ts"), "a varredura da voz roda em todo push");
  assert.ok(quick.includes("src/game/ot/balance/sim/golden.test.ts"), "a trava dos resultados roda em todo push");
});

test("portão: o CI roda os rápidos e o portão (os rápidos deixam as provas pesadas de fora)", () => {
  const ci = readFileSync(join(ROOT, "../../.woodpecker/ci.yaml"), "utf8");
  assert.match(ci, /space-core test:quick/);
  assert.match(ci, /node scripts\/balance-gate\.ts --stamps \/stamps\r?\n/);
  // Pull request não grava carimbo: a pasta entra só para leitura.
  const pr = ci.split(/\r?\n(?=  [a-z-]+:\r?\n)/).filter((step) => /balance-gate/.test(step) && /event: pull_request/.test(step));
  assert.equal(pr.length, 1);
  assert.match(pr[0]!, /:\/stamps:ro\r?\n/);
});

test("portão: cada parte do relatório é uma prova, e toda prova tem orçamento", () => {
  assert.equal(new Set(UNITS.map((u) => u.id)).size, UNITS.length);
  for (const id of PARTS) assert.equal(UNITS.filter((u) => u.args.at(-1) === id).length, 1, id);
  const budgets = JSON.parse(readFileSync(join(ROOT, "scripts/balance-budget.json"), "utf8")) as Record<string, number>;
  assert.deepEqual(Object.keys(budgets).sort(), [...new Set(UNITS.map((u) => u.group))].sort());
});

test("portão: a chave das provas de verdade cobre tudo que elas leem", () => {
  for (const u of UNITS) {
    const { files, leaks } = importClosure(ROOT, u.entry);
    assert.deepEqual(leaks, [], `${u.id} lê algo que a chave não cobre: rodaria inteira em todo push`);
    const names = files.map((f) => f.replaceAll("\\", "/"));
    for (const must of ["/combat/fight.ts", "/formulas.ts", "/config.ts", "/run/simulate.ts"])
      if (u.group !== "inertes" || must !== "/run/simulate.ts")
        assert.ok(names.some((f) => f.endsWith(must)), `${u.id} deveria depender de ${must}`);
  }
});

test("portão: a chave muda com o que a prova lê, e só com isso", () => {
  inTemp((dir) => {
    fixture(dir);
    const base = keyOf(dir);
    assert.match(base ?? "", /^[0-9a-f]{64}$/);
    assert.equal(keyOf(dir), base, "mesmo conteúdo, mesma chave");

    fixture(dir, { "src/solto.ts": "export const solto = 2;\n" });
    assert.equal(keyOf(dir), base, "arquivo que a prova não importa não conta");

    for (const [what, over] of [
      ["o próprio teste", { "src/x.test.ts": 'import { a } from "./a.ts";\nvoid a;\n' }],
      ["um import do import", { "src/sub/b.ts": "export const b = 2;\n" }],
      ["o lockfile", { "lock.yaml": "zod: 2" }],
    ] as const) {
      fixture(dir, over);
      assert.notEqual(keyOf(dir), base, what);
      fixture(dir);
    }
    assert.notEqual(keyOf(dir, X, "node-2"), base, "outro Node");
    assert.notEqual(keyOf(dir, { ...X, args: ["--mc", "4"] }), base, "outros argumentos");
  });
});

test("portão: toda forma de importar entra na chave", () => {
  for (const [name, source] of [
    ["export * as", 'export * as a from "./sub/b.ts";\n'],
    ["export *", 'export * from "./sub/b.ts";\nexport const a = 1;\n'],
    ["só o efeito", 'import "./sub/b.ts";\nexport const a = 1;\n'],
    ["em várias linhas", 'import {\n  b,\n} from "./sub/b.ts";\nexport const a = b;\n'],
    ["depois de uma regex com crase", 'const r = /`/;\nexport { b as a } from "./sub/b.ts";\nvoid r;\n'],
    ["depois de uma regex com /*", 'const r = /[/*]/;\nexport { b as a } from "./sub/b.ts";\nvoid r;\n'],
  ] as const)
    inTemp((dir) => {
      fixture(dir, { "src/a.ts": source });
      const before = keyOf(dir);
      assert.ok(before, name);
      fixture(dir, { "src/a.ts": source, "src/sub/b.ts": "export const b = 2;\n" });
      assert.notEqual(keyOf(dir), before, name);
    });
});

test("portão: prova que lê algo fora dos imports não ganha chave", () => {
  for (const src of [
    'import { readFileSync } from "node:fs";\nexport const b = readFileSync("x");\n',
    'const f = "./c.ts";\nexport const b = await import(f);\n',
    "export const b = process.env.X;\n",
    "const { env } = process;\nexport const b = env.X;\n",
    "export const b = Math.random();\n",
    "const { random } = Math;\nexport const b = random();\n",
    "export const b = crypto.randomUUID();\n",
    "export const b = Date.now();\n",
    "export const b = performance.now();\n",
    "export const b = new URL('./x.json', import.meta.url);\n",
  ])
    inTemp((dir) => {
      fixture(dir, { "src/sub/b.ts": src });
      const r = unitKey(X, { root: dir, shared: ["lock.yaml"] });
      assert.equal(r.key, null, src);
      assert.ok(r.leaks[0]?.startsWith("src/sub/b.ts"), r.leaks.join());
    });
  inTemp((dir) => {
    fixture(dir, { "src/sub/b.ts": "export const b = Math.pow(2, 3) + Math.max(1, 2);\n" });
    assert.ok(keyOf(dir), "conta comum não atrapalha");
  });
});

test("carimbo: só vale inteiro, com a chave certa e dentro do prazo", () => {
  inTemp((root) => {
    const dir = join(root, "ainda-nao-existe");
    const key = "a".repeat(64);
    const stamp: Stamp = { key, unit: "x", cpuSeconds: 12.5, at: new Date(NOW).toISOString(), commit: "abc", output: [1] };
    assert.equal(readStamp(dir, key, NOW), null, "sem pasta, a prova roda");
    writeStamp(dir, stamp);
    assert.deepEqual(readStamp(dir, key, NOW), stamp);
    assert.deepEqual(readdirSync(dir), [`${key}.json`], "não sobra arquivo temporário");
    dropStamp(dir, key);
    assert.equal(readStamp(dir, key, NOW), null, "carimbo tirado");
    dropStamp(dir, key);
    writeStamp(dir, stamp);
    assert.ok(readStamp(dir, key, NOW + STAMP_MAX_AGE_MS));
    assert.equal(readStamp(dir, key, NOW + STAMP_MAX_AGE_MS + 1), null, "vencido");
    assert.equal(readStamp(dir, key, NOW - 1), null, "data do futuro");
    for (const bad of ["", "{", "null", "[]", JSON.stringify({ ...stamp, key: "b".repeat(64) }), JSON.stringify({ ...stamp, cpuSeconds: null }), JSON.stringify({ ...stamp, at: "x" })]) {
      writeFileSync(join(dir, `${key}.json`), bad);
      assert.equal(readStamp(dir, key, NOW), null, bad);
    }
  });
});

test("carimbo: a limpeza apaga só carimbo vencido", () => {
  inTemp((dir) => {
    assert.equal(pruneStamps(join(dir, "nao-existe"), NOW), 0);
    const old = new Date(NOW - STAMP_MAX_AGE_MS - 1000);
    const names = [`${"a".repeat(64)}.json`, `${"b".repeat(64)}.json`, "leia-me.txt"];
    for (const n of names) writeFileSync(join(dir, n), "{}");
    utimesSync(join(dir, names[0]!), old, old);
    utimesSync(join(dir, names[1]!), new Date(NOW), new Date(NOW));
    utimesSync(join(dir, names[2]!), old, old);
    assert.equal(pruneStamps(dir, NOW), 1);
    assert.deepEqual(readdirSync(dir).sort(), names.slice(1).sort());
  });
});

test("orçamento: soma as partes do grupo e acusa só quem passou", () => {
  const spent = [
    { group: "relatorio", cpuSeconds: 60 },
    { group: "relatorio", cpuSeconds: 50 },
    { group: "jornada", cpuSeconds: 10 },
  ];
  assert.deepEqual(groupCosts(spent, { relatorio: 100, jornada: 10 }), [
    { group: "relatorio", cpuSeconds: 110, budget: 100, over: true },
    { group: "jornada", cpuSeconds: 10, budget: 10, over: false },
  ]);
  assert.throws(() => groupCosts(spent, { relatorio: 100 }), /jornada/);
});
