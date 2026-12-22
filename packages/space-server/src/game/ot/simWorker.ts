import { parentPort } from "node:worker_threads";

import { type SimReply, type SimRequest, runJob } from "./sim.ts";

// A thread que calcula as lutas (`WorkerSimulator`, em sim.ts). Não guarda nada entre um pedido e outro.
const port = parentPort!;
port.on("message", ({ id, job }: SimRequest) => {
  let reply: SimReply;
  try {
    reply = { id, ok: true, value: runJob(job) };
  } catch (err) {
    reply = { id, ok: false, error: String(err) };
  }
  port.postMessage(reply);
});
