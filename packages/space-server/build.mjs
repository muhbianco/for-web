// Bundles the space server into CommonJS files for the container image: the
// server itself and the worker thread that computes the dungeon runs.
//
// Why a bundle: @muchat/space-core is TypeScript source, and Node only strips
// types outside node_modules; in the image it would land inside node_modules.
// Bundling also leaves the runtime image without node_modules or pnpm.
// Optional native add-ons of the drivers (kerberos, snappy, bufferutil, …)
// are required inside try/catch by those drivers; esbuild leaves them out and
// they load as "not installed", exactly as in a plain npm install.
import { build } from "esbuild";

await build({
  // simWorker lands next to main.cjs, where sim.ts looks for it.
  entryPoints: { main: "src/main.ts", simWorker: "src/game/ot/simWorker.ts" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  outdir: "dist",
  outExtension: { ".js": ".cjs" },
  // CommonJS has no import.meta: sim.ts takes this as "running from the bundle".
  define: { "import.meta.url": "undefined" },
  sourcemap: "linked",
  legalComments: "eof",
  logLevel: "info",
});
