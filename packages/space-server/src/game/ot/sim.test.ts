import assert from "node:assert/strict";
import test from "node:test";

import {
  type ClassId,
  type HeroV5,
  Rng,
  createHero,
  dungeonById,
  heroRunFighter,
  packFrames,
  randomSource,
  simulateRun,
  supplyForecast,
} from "@muchat/space-core/game/ot/balance";

import { LocalSimulator, WorkerSimulator } from "./sim.ts";

// O cálculo da luta no worker (sim.ts): a mesma conta, e um worker ruim não prende ninguém.

let n = 0;
const fighter = (cls: ClassId, level: number) => {
  const h: HeroV5 = { ...createHero(cls, () => `sim-${++n}`), level };
  return heroRunFighter(h);
};

function logger() {
  const errors: Array<Record<string, unknown>> = [];
  return {
    errors,
    error: (msg: string, d?: Record<string, unknown>) =>
      void errors.push({ msg, ...d }),
  };
}

/** Um worker de mentira: `onJob` recebe o pedido (`id`, `job`) e a porta. */
const fake = (onJob: string) =>
  new URL(
    `data:text/javascript,${encodeURIComponent(
      `import { parentPort as port } from "node:worker_threads";
       port.on("message", ({ id, job }) => { ${onJob} });`,
    )}`,
  );
const ECHO = "port.postMessage({ id, ok: true, value: job.seed });";

test("a mesma semente dá a mesma corrida no worker, no laço e na chamada direta de antes", async (t) => {
  const worker = new WorkerSimulator({ log: logger() });
  t.after(() => worker.close());
  const local = new LocalSimulator();
  const cases: [string, [ClassId, number][]][] = [
    ["cacada-1", [["mago", 1]]],
    ["cacada-20", [["cacador", 30]]],
    ["masmorra-40", [["paladino", 60], ["padre", 60], ["mago", 60]]],
  ];
  for (const [id, party] of cases) {
    const dungeon = dungeonById(id);
    assert.ok(dungeon, id);
    const fighters = party.map(([cls, level]) => fighter(cls, level));
    for (const seed of [1, 0xffff_fffe]) {
      const direct = simulateRun(dungeon, fighters, {
        mode: "aleatorio",
        random: randomSource(new Rng(seed)),
        record: true,
        timeline: true,
      });
      const far = await worker.run(id, fighters, seed);
      assert.deepEqual(far, await local.run(id, fighters, seed), id);
      assert.ok(far.frames.length > 0, id);
      assert.deepEqual(far.frames, packFrames(direct.frames!), id);
      // O resultado é o mesmo; só os quadros (crus) ficam para trás.
      const { frames: _, ...rest } = direct;
      const rooms = rest.rooms.map(({ frames: __, ...room }) => room);
      assert.deepEqual(far.result, { ...rest, rooms }, id);
    }
    assert.deepEqual(
      await worker.supply(id, fighters),
      supplyForecast(dungeon, fighters),
      id,
    );
  }
});

test("conta que dá erro falha só o pedido dela", async (t) => {
  const log = logger();
  const sim = new WorkerSimulator({ log });
  t.after(() => sim.close());
  const f = [fighter("mago", 1)];
  const bad = sim.run("nao-existe", f, 1);
  const good = sim.run("cacada-1", f, 1);
  await assert.rejects(bad, /unknown dungeon nao-existe/);
  assert.ok((await good).frames.length > 0);
  assert.deepEqual(log.errors, [], "o worker é o mesmo");
});

test("worker que morre: o pedido em curso falha, outro entra no lugar e a fila segue", async (t) => {
  const log = logger();
  const sim = new WorkerSimulator({
    log,
    file: fake(`if (job.seed === 1) process.exit(3); ${ECHO}`),
  });
  t.after(() => sim.close());
  const dies = sim.run("cacada-1", [], 1);
  const next = sim.run("cacada-1", [], 2);
  await assert.rejects(dies, /worker exited \(3\)/);
  assert.equal(await next, 2);
  assert.equal(await sim.run("cacada-1", [], 5), 5);
  assert.equal(log.errors.length, 1);
  assert.equal(log.errors[0]!.msg, "rpg simulator worker lost");
  assert.equal(log.errors[0]!.waiting, 1);
});

test("conta que não acaba: passa do prazo, o worker é trocado e a fila segue", async (t) => {
  const log = logger();
  const sim = new WorkerSimulator({
    log,
    file: fake(`if (job.seed === 1) for (;;) {} ${ECHO}`),
    // Folga para o worker seguinte subir numa máquina de CI ocupada.
    timeoutMs: 5_000,
  });
  t.after(() => sim.close());
  const stuck = sim.run("cacada-1", [], 1);
  const next = sim.run("cacada-1", [], 2);
  await assert.rejects(stuck, /timeout after 5000 ms/);
  assert.equal(await next, 2);
  assert.equal(log.errors.length, 1);
});

test("worker que nem carrega: cada pedido falha uma vez, sem tentar para sempre", async (t) => {
  const log = logger();
  const sim = new WorkerSimulator({
    log,
    file: new URL("./nao-existe.ts", import.meta.url),
  });
  t.after(() => sim.close());
  const both = [sim.run("cacada-1", [], 1), sim.run("cacada-1", [], 2)];
  for (const r of await Promise.allSettled(both))
    assert.equal(r.status, "rejected");
  assert.equal(log.errors.length, 2);
});

test("fila cheia recusa na hora; fechar falha o que estava pedido e não aceita mais nada", async () => {
  const log = logger();
  const sim = new WorkerSimulator({ log, file: fake(""), maxWaiting: 1 });
  const running = sim.run("cacada-1", [], 1);
  const waiting = sim.run("cacada-1", [], 2);
  await assert.rejects(sim.run("cacada-1", [], 3), /simulator busy/);
  const both = Promise.allSettled([running, waiting]);
  await sim.close();
  for (const r of await both) {
    assert.equal(r.status, "rejected");
    assert.match(String((r as PromiseRejectedResult).reason), /closed/);
  }
  await assert.rejects(sim.run("cacada-1", [], 4), /simulator closed/);
  assert.deepEqual(log.errors, [], "fechar não é worker perdido");
});
