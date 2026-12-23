// Os testes que rodam em todo push: todos os do pacote, menos os pesados, que são do portão
// (scripts/balance-gate.ts). `pnpm test` segue rodando tudo.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { quickTests } from "../src/testing/balanceGate.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const run = spawnSync(process.execPath, ["--test", ...quickTests(root)], { cwd: root, stdio: "inherit" });
if (run.error) throw run.error;
process.exitCode = run.status ?? 1;
