import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";

/**
 * O portão das provas pesadas do Idle Hunt (scripts/balance-gate.ts): o que roda, quando uma prova já
 * feita vale de novo e quanto ela pode custar.
 *
 * Uma prova é repetível: mesmos arquivos, mesmo Node, mesmo resultado (as sementes são fixas). Então
 * ela só precisa rodar uma vez para cada conteúdo. O carimbo guarda que aquele conteúdo passou; a chave
 * dele é o hash de todo arquivo que a prova importa, direto ou não. Mudou um deles, a chave é outra e a
 * prova roda. Na dúvida (um arquivo que lê algo que a chave não cobre), não há carimbo e ela roda.
 */

/** As provas que simulam muitas corridas. O resto dos testes roda em todo push (scripts/quick-tests.ts). */
export const HEAVY_TESTS: readonly { group: string; file: string }[] = [
  { group: "inertes", file: "src/game/ot/balance/skills/v2/inert.test.ts" },
  { group: "jornada", file: "src/game/ot/balance/sim/journey.test.ts" },
  { group: "monstros", file: "src/game/ot/balance/monsters/monsters.test.ts" },
];
export const REPORT_SCRIPT = "scripts/balance-report.ts";
export const REPORT_GROUP = "relatorio";

/** Uma prova que roda sozinha, num processo. */
export interface GateUnit {
  id: string;
  /** O orçamento de CPU é por grupo: as partes do relatório somam num só. */
  group: string;
  /** Caminho a partir da raiz do pacote. */
  entry: string;
  args: readonly string[];
}

export function gateUnits(reportParts: readonly string[], mcRuns: number): GateUnit[] {
  return [
    ...HEAVY_TESTS.map((t) => ({ id: t.group, group: t.group, entry: t.file, args: [] })),
    ...reportParts.map((id) => ({
      id: `${REPORT_GROUP}:${id}`,
      group: REPORT_GROUP,
      entry: REPORT_SCRIPT,
      args: ["--check", "--json", "--mc", String(mcRuns), "--part", id],
    })),
  ];
}

const isTest = (f: string) => f.endsWith(".test.ts");
const posix = (p: string) => p.replaceAll("\\", "/");

/** Todos os testes do pacote, a partir da raiz dele. */
export function allTests(root: string): string[] {
  return readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" })
    .filter(isTest)
    .map((f) => `src/${posix(f)}`)
    .sort();
}

/** Os que rodam em todo push: todos, menos os pesados. Teste novo entra aqui sozinho. */
export function quickTests(root: string): string[] {
  const heavy = new Set(HEAVY_TESTS.map((t) => t.file));
  return allTests(root).filter((f) => !heavy.has(f));
}

/** Pacotes que uma prova pode importar: a versão deles está no lockfile, que entra na chave. */
const KNOWN_PACKAGES = new Set(["zod", "node:test", "node:assert/strict"]);
/**
 * O que faria o resultado depender de algo fora dos arquivos importados: import que só se resolve
 * rodando, ambiente, relógio, sorteio sem semente, rede. Larga de propósito: engano aqui só faz a prova
 * rodar sempre. `Math` sozinho entra por `const { random } = Math`.
 */
const ESCAPES =
  /\bimport\s*\(|\brequire\b|\bimport\.meta\b|\bglobalThis\b|\bprocess\b|\bcrypto\b|\bperformance\b|\bDate\b|\bfetch\s*\(|\bMath\b(?!\.(?!random\b)\w)/;
/** Linhas conferidas à mão: citam algo da lista e não mudam o resultado de prova nenhuma. */
const HARMLESS: readonly { file: string; line: string }[] = [
  // Só data a migração da build antiga, e o servidor é quem chama (fitHeroSkills).
  { file: "src/game/ot/balance/hero.ts", line: "now: number = Date.now()," },
];
/** O script que embrulha uma prova lê os argumentos (que entram na chave) e mostra o tempo. Só isso. */
const WRAPPER_MAY = /\bprocess\.(?:argv|exit|exitCode)\b|\bDate\.now\b/g;

/** Os módulos que um arquivo importa ou reexporta, lidos da árvore de sintaxe do TypeScript. */
function importsOf(file: string, source: string): string[] {
  // Não troque por ts.preProcessFile: ele pula `export * as x from` e se perde depois de uma regex com
  // crase, e um import perdido aqui é uma regra quebrada que passa como aprovada.
  const out: string[] = [];
  for (const s of ts.createSourceFile(file, source, ts.ScriptTarget.Latest).statements) {
    const from =
      ts.isImportDeclaration(s) || ts.isExportDeclaration(s)
        ? s.moduleSpecifier
        : ts.isImportEqualsDeclaration(s) && ts.isExternalModuleReference(s.moduleReference)
          ? s.moduleReference.expression
          : undefined;
    if (from && ts.isStringLiteral(from)) out.push(from.text);
  }
  return out;
}

export interface Closure {
  /** Caminhos absolutos, em ordem. */
  files: string[];
  /** Por que a chave não cobriria a prova inteira. Vazio: pode carimbar. */
  leaks: string[];
}

/** Todo arquivo que `entry` importa, direto ou não. */
export function importClosure(root: string, entry: string): Closure {
  const files = new Set<string>();
  const leaks: string[] = [];
  const start = resolve(root, entry);
  const wrapper = entry.startsWith("scripts/") ? start : null;
  const todo = [start];
  while (todo.length) {
    const file = todo.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    const source = readFileSync(file, "utf8");
    const at = posix(relative(root, file));
    for (const name of importsOf(file, source)) {
      if (name.startsWith(".")) todo.push(resolve(dirname(file), name));
      else if (!KNOWN_PACKAGES.has(name)) leaks.push(`${at} importa ${name}`);
    }
    source.split(/\r?\n/).forEach((text, i) => {
      const line = text.trim();
      if (!ESCAPES.test(file === wrapper ? line.replace(WRAPPER_MAY, "") : line)) return;
      if (HARMLESS.some((h) => h.file === at && h.line === line)) return;
      leaks.push(`${at}:${i + 1} ${line}`);
    });
  }
  return { files: [...files].sort(), leaks };
}

/** O Node que roda a prova: `Math.pow` e a ordem de textos podem mudar de uma versão para outra. */
export const RUNTIME = [process.version, process.versions.v8, process.versions.icu, process.platform, process.arch].join(" ");

/** A chave do carimbo. `shared`: arquivos que valem para toda prova (lockfile, o próprio portão). */
export function unitKey(
  unit: GateUnit,
  opts: { root: string; shared: readonly string[]; runtime?: string },
): { key: string; leaks: [] } | { key: null; leaks: string[] } {
  const { files, leaks } = importClosure(opts.root, unit.entry);
  if (leaks.length) return { key: null, leaks };
  const h = createHash("sha256");
  h.update(JSON.stringify([opts.runtime ?? RUNTIME, unit.id, unit.entry, unit.args]));
  for (const f of [...opts.shared.map((s) => resolve(opts.root, s)).sort(), ...files]) {
    const content = createHash("sha256").update(readFileSync(f)).digest("hex");
    h.update(`\n${posix(relative(opts.root, f))} ${content}`);
  }
  return { key: h.digest("hex"), leaks: [] };
}

/** A prova de que um conteúdo passou. Só é gravado depois de a prova terminar bem. */
export interface Stamp {
  key: string;
  unit: string;
  /** Segundos de CPU que ela gastou, para o limite contar também o que foi pulado. */
  cpuSeconds: number;
  at: string;
  commit: string;
  /** A saída da prova, quando o portão precisa dela (as linhas do relatório). */
  output?: unknown;
}

/** Depois disto a prova roda de novo mesmo sem mudança: confere a própria chave de tempos em tempos. */
export const STAMP_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const STAMP_FILE = /^[0-9a-f]{64}\.json(\.[0-9a-f-]{36}\.tmp)?$/;
const stampFile = (dir: string, key: string) => join(dir, `${key}.json`);

const isMissing = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT";

/** O carimbo que vale agora; `null` quando não há, venceu ou está estragado (aí a prova roda). */
export function readStamp(dir: string, key: string, now: number): Stamp | null {
  let text: string;
  try {
    text = readFileSync(stampFile(dir, key), "utf8");
  } catch (e) {
    if (isMissing(e)) return null;
    throw e;
  }
  let s: Partial<Stamp> | null;
  try {
    s = JSON.parse(text) as Partial<Stamp> | null;
  } catch (e) {
    if (e instanceof SyntaxError) return null;
    throw e;
  }
  if (!s || s.key !== key || typeof s.unit !== "string" || typeof s.commit !== "string") return null;
  if (typeof s.cpuSeconds !== "number" || !Number.isFinite(s.cpuSeconds)) return null;
  const age = now - Date.parse(s.at ?? "");
  // Data do futuro também não vale: o relógio andou para trás.
  if (!(age >= 0 && age <= STAMP_MAX_AGE_MS)) return null;
  return s as Stamp;
}

/** Grava inteiro ou não grava: duas pipelines podem escrever o mesmo carimbo ao mesmo tempo. */
export function writeStamp(dir: string, stamp: Stamp): void {
  mkdirSync(dir, { recursive: true });
  const file = stampFile(dir, stamp.key);
  const tmp = `${file}.${randomUUID()}.tmp`;
  writeFileSync(tmp, JSON.stringify(stamp));
  renameSync(tmp, file);
}

/** Tira o carimbo de uma prova: ela falhou com aquele conteúdo, ou precisa ser medida de novo. */
export function dropStamp(dir: string, key: string): void {
  rmSync(stampFile(dir, key), { force: true });
}

/** Apaga os carimbos vencidos, para a pasta não crescer. Só mexe em arquivo com nome de carimbo. */
export function pruneStamps(dir: string, now: number): number {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (e) {
    if (isMissing(e)) return 0;
    throw e;
  }
  let gone = 0;
  for (const name of names) {
    if (!STAMP_FILE.test(name)) continue;
    const file = join(dir, name);
    // Outra pipeline pode renomear ou apagar o arquivo entre a listagem e aqui.
    const st = statSync(file, { throwIfNoEntry: false });
    if (!st || now - st.mtimeMs <= STAMP_MAX_AGE_MS) continue;
    rmSync(file, { force: true });
    gone++;
  }
  return gone;
}

export interface GroupCost {
  group: string;
  cpuSeconds: number;
  budget: number;
  over: boolean;
}

/** O gasto de CPU por grupo contra o orçamento. Grupo sem orçamento é erro de quem o criou. */
export function groupCosts(
  spent: readonly { group: string; cpuSeconds: number }[],
  budgets: Readonly<Record<string, number>>,
): GroupCost[] {
  const sum = new Map<string, number>();
  for (const s of spent) sum.set(s.group, (sum.get(s.group) ?? 0) + s.cpuSeconds);
  return [...sum].map(([group, cpuSeconds]) => {
    const budget = budgets[group];
    if (budget === undefined) throw new Error(`sem orçamento de CPU para "${group}" em scripts/balance-budget.json`);
    return { group, cpuSeconds, budget, over: cpuSeconds > budget };
  });
}
