// O portão das provas pesadas do Idle Hunt: os testes que simulam muitas corridas e o relatório da §14,
// cada prova num processo. Com --stamps, pula a que já passou com exatamente os mesmos arquivos
// (regras e motivo em src/testing/balanceGate.ts).
//   node scripts/balance-gate.ts                     roda tudo, sem carimbo
//   node scripts/balance-gate.ts --stamps PASTA      pula o que já passou e carimba o que passar
//   node scripts/balance-gate.ts --stamps PASTA --read-only   usa os carimbos, não grava
//   node scripts/balance-gate.ts --fresh             roda tudo de novo, mesmo com carimbo
//   node scripts/balance-gate.ts --workers 3 --mc 200 --only jornada
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { type ReportLine, formatReport, reportParts } from "../src/game/ot/balance/sim/report.ts";
import {
  type GateUnit,
  type Stamp,
  REPORT_GROUP,
  dropStamp,
  gateUnits,
  groupCosts,
  pruneStamps,
  readStamp,
  unitKey,
  writeStamp,
} from "../src/testing/balanceGate.ts";

const { values: opt } = parseArgs({
  options: {
    stamps: { type: "string" },
    "read-only": { type: "boolean", default: false },
    fresh: { type: "boolean", default: false },
    workers: { type: "string", default: "3" },
    mc: { type: "string", default: "200" },
    only: { type: "string" },
  },
});
const positive = (name: string, text: string) => {
  const n = Number(text);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} precisa de um número inteiro positivo`);
  return n;
};
const workers = positive("workers", opt.workers);
const mcRuns = positive("mc", opt.mc);

const root = fileURLToPath(new URL("..", import.meta.url));
const cpuProbe = pathToFileURL(join(root, "scripts/balance-gate-cpu.ts")).href;
const budgets = JSON.parse(readFileSync(join(root, "scripts/balance-budget.json"), "utf8")) as Record<string, number>;
// O orçamento fica fora da chave de propósito: mudar o limite não refaz prova nenhuma.
const SHARED = [
  "../../pnpm-lock.yaml",
  "package.json",
  "src/testing/balanceGate.ts",
  "scripts/balance-gate.ts",
  "scripts/balance-gate-cpu.ts",
];

interface Done {
  unit: GateUnit;
  ok: boolean;
  cpuSeconds: number;
  lines: ReportLine[] | null;
  /** Preenchido quando a prova foi pulada. */
  stamp: Stamp | null;
}

const isLines = (x: unknown): x is ReportLine[] =>
  Array.isArray(x) && x.length > 0 && x.every((l) => typeof l === "object" && l !== null && "status" in l);

function runUnit(unit: GateUnit): Promise<Done> {
  const started = Date.now();
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, ["--import", cpuProbe, unit.entry, ...unit.args], {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    const cpu: Buffer[] = [];
    child.stdout!.on("data", (b: Buffer) => out.push(b));
    child.stderr!.on("data", (b: Buffer) => err.push(b));
    child.stdio[3]!.on("data", (b: Buffer) => cpu.push(b));
    child.on("error", fail);
    child.on("close", (code, signal) => {
      const stdout = Buffer.concat(out).toString("utf8");
      const cpuSeconds = Number(Buffer.concat(cpu).toString("utf8") || Number.NaN);
      let lines: ReportLine[] | null = null;
      let problem = code === 0 ? "" : signal ? `morreu com ${signal}` : `saiu com ${code}`;
      if (unit.group === REPORT_GROUP) {
        try {
          const parsed: unknown = JSON.parse(stdout);
          if (isLines(parsed)) lines = parsed;
        } catch (e) {
          if (!(e instanceof SyntaxError)) throw e;
        }
        if (!lines) problem ||= "não devolveu as linhas do relatório";
      }
      // Sem a conta de CPU o processo não chegou ao fim normal.
      if (!Number.isFinite(cpuSeconds)) problem ||= "acabou sem contar a CPU";
      const wall = ((Date.now() - started) / 1000).toFixed(0);
      const cost = Number.isFinite(cpuSeconds) ? `${wall} s, ${cpuSeconds.toFixed(0)} s de CPU` : `${wall} s`;
      console.log(`${problem ? "✖" : "✔"} ${unit.id}: ${cost}${problem && ` (${problem})`}`);
      if (!lines) process.stdout.write(stdout);
      process.stderr.write(Buffer.concat(err));
      done({ unit, ok: !problem, cpuSeconds: Number.isFinite(cpuSeconds) ? cpuSeconds : 0, lines, stamp: null });
    });
  });
}

/** Mexer na pasta dos carimbos nunca decide o resultado: pasta sem permissão ou disco cheio só avisa. */
function onStamps<T>(what: string, run: () => T): T | null {
  try {
    return run();
  } catch (e) {
    if (!(e instanceof Error && "code" in e)) throw e;
    console.error(`! ${what}: ${e.message}`);
    return null;
  }
}

const now = Date.now();
const parts = reportParts({ mcRuns }).map((p) => p.id);
const every = gateUnits(parts, mcRuns);
const only = opt.only?.split(",");
const units = only ? every.filter((u) => only.includes(u.id) || only.includes(u.group)) : every;
if (units.length === 0) throw new Error(`--only precisa de alguma destas: ${every.map((u) => u.id).join(", ")}`);

const results = new Map<string, Done>();
const keys = new Map<string, string>();
const todo: GateUnit[] = [];
for (const unit of units) {
  const { key, leaks } = opt.stamps ? unitKey(unit, { root, shared: SHARED }) : { key: null, leaks: [] };
  if (leaks.length) console.log(`! ${unit.id} roda sempre, a chave não cobre: ${leaks.join("; ")}`);
  if (key) keys.set(unit.id, key);
  const stamp =
    key && !opt.fresh ? onStamps(`não leu o carimbo de ${unit.id}, a prova roda`, () => readStamp(opt.stamps!, key, now)) : null;
  const lines = unit.group === REPORT_GROUP && isLines(stamp?.output) ? stamp.output : null;
  if (!stamp || (unit.group === REPORT_GROUP && !lines)) {
    todo.push(unit);
    continue;
  }
  console.log(`= ${unit.id}: já passou em ${stamp.at.slice(0, 10)}, no commit ${stamp.commit.slice(0, 9)}`);
  results.set(unit.id, { unit, ok: true, cpuSeconds: stamp.cpuSeconds, lines, stamp });
}

// Os testes grandes primeiro (não se dividem); depois as partes do relatório, na ordem em que vêm.
const commit = process.env.CI_COMMIT_SHA ?? "local";
const next = async (): Promise<void> => {
  for (let unit = todo.shift(); unit; unit = todo.shift()) {
    const r = await runUnit(unit);
    results.set(unit.id, r);
    const key = keys.get(unit.id);
    if (!key || opt["read-only"]) continue;
    if (r.ok)
      onStamps(`${unit.id} passou, mas o carimbo não foi gravado`, () =>
        writeStamp(opt.stamps!, {
          key,
          unit: unit.id,
          cpuSeconds: r.cpuSeconds,
          at: new Date().toISOString(),
          commit,
          ...(r.lines ? { output: r.lines } : {}),
        }),
      );
    // Com --fresh pode haver um carimbo antigo dizendo que este conteúdo passa.
    else onStamps(`o carimbo de ${unit.id} não foi apagado`, () => dropStamp(opt.stamps!, key));
  }
};
const ran = todo.length;
await Promise.all(Array.from({ length: workers }, next));

const done = units.map((u) => results.get(u.id)!);
const report = done.filter((d) => d.unit.group === REPORT_GROUP);
if (report.length) {
  const missing = report.filter((d) => !d.lines).map((d) => d.unit.id);
  console.log(formatReport(report.flatMap((d) => d.lines ?? [])));
  if (missing.length) console.log(`RELATÓRIO INCOMPLETO, faltou: ${missing.join(", ")}`);
}

console.log(`\n${ran} prova(s) rodada(s), ${units.length - ran} já aprovada(s), ${((Date.now() - now) / 1000).toFixed(0)} s`);
const failed = done.filter((d) => !d.ok);
// Com --mc menor ou --only o gasto não é o da prova inteira, e uma falha para no meio.
const costs = groupCosts(done.map((d) => ({ group: d.unit.group, cpuSeconds: d.cpuSeconds })), budgets);
for (const c of costs)
  console.log(`  ${c.group}: ${c.cpuSeconds.toFixed(0)} de ${c.budget} s de CPU${c.over ? "  ACIMA DO LIMITE" : ""}`);

if (failed.length) {
  console.error(`\nFALHOU: ${failed.map((d) => d.unit.id).join(", ")}`);
  process.exitCode = 1;
}
const over = costs.filter((c) => c.over);
if (over.length) {
  // Sem os carimbos do grupo, reiniciar a pipeline mede de novo: um pico da máquina não trava o deploy.
  if (opt.stamps && !opt["read-only"])
    for (const d of done.filter((x) => over.some((c) => c.group === x.unit.group))) {
      const key = keys.get(d.unit.id);
      if (key) onStamps(`o carimbo de ${d.unit.id} não foi apagado`, () => dropStamp(opt.stamps!, key));
    }
  console.error(
    `\nA simulação de ${over.map((c) => c.group).join(", ")} passou do limite de CPU. Se foi pico da máquina,` +
      " reiniciar a pipeline mede de novo. Se ela cresceu, corte corridas ou suba o limite em" +
      " packages/space-core/scripts/balance-budget.json.",
  );
  process.exitCode = 1;
}
if (opt.stamps && !opt["read-only"]) onStamps("não limpou os carimbos vencidos", () => pruneStamps(opt.stamps!, now));
