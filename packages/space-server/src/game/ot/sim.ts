import { join } from "node:path";
import { Worker } from "node:worker_threads";

import {
  type FighterInput,
  type RunFrame,
  type RunResult,
  type SupplyForecast,
  Rng,
  dungeonById,
  packFrames,
  randomSource,
  simulateRun,
  supplyForecast,
} from "@muchat/space-core/game/ot/balance";

import type { Log } from "../../log.ts";

// O cálculo da luta fora do laço principal (22/12/2026). Uma Masmorra com 3 heróis leva centenas de
// ms de conta; no laço principal isso parava o mapa, as portas e a entrada nas salas de voz de todo
// mundo a cada largada. A conta é a mesma nos dois simuladores (`runJob`): só muda onde ela roda.

/** Um pedido de conta: só dados, para atravessar de uma thread para a outra. */
export type SimJob =
  | { kind: "run"; dungeon: string; fighters: FighterInput[]; seed: number }
  | { kind: "supply"; dungeon: string; fighters: FighterInput[] };

export interface SimRun {
  /** O resultado sem os quadros (nem os de cada sala): é o que a recompensa e o registro leem. */
  result: RunResult;
  /** Os quadros da corrida, já no formato curto de rede. */
  frames: RunFrame[];
}

export interface RunSimulator {
  /** A corrida inteira pela semente. Rejeita se a conta falhar: quem chama não larga. */
  run(dungeon: string, fighters: FighterInput[], seed: number): Promise<SimRun>;
  /** A previsão das poções (uma corrida no modo esperado, D140). */
  supply(
    dungeon: string,
    fighters: FighterInput[],
  ): Promise<SupplyForecast | null>;
  close(): Promise<void>;
}

/** A conta de um pedido, síncrona. O worker e o simulador local chamam esta mesma função. */
export function runJob(job: SimJob): SimRun | SupplyForecast | null {
  const dungeon = dungeonById(job.dungeon);
  if (!dungeon) throw new Error(`unknown dungeon ${job.dungeon}`);
  if (job.kind === "supply") return supplyForecast(dungeon, job.fighters);
  const { frames, ...result } = simulateRun(dungeon, job.fighters, {
    mode: "aleatorio",
    random: randomSource(new Rng(job.seed)),
    record: true,
    timeline: true,
  });
  return {
    // Os quadros de cada sala são os mesmos da corrida, com os objetos da luta: não atravessam.
    result: {
      ...result,
      rooms: result.rooms.map(({ frames: _, ...room }) => room),
    },
    // A luta em ordem (Fase 7): cada quadro leva os acontecimentos um a um no formato curto de
    // rede (`tl`); os somados (`e`) seguem iguais, para a tela de quem ainda não atualizou.
    frames: packFrames(frames ?? []),
  };
}

/** No próprio laço, como era: os testes, e quem não se importa com a pausa. */
export class LocalSimulator implements RunSimulator {
  async run(dungeon: string, fighters: FighterInput[], seed: number) {
    return runJob({ kind: "run", dungeon, fighters, seed }) as SimRun;
  }
  async supply(dungeon: string, fighters: FighterInput[]) {
    return runJob({
      kind: "supply",
      dungeon,
      fighters,
    }) as SupplyForecast | null;
  }
  async close() {}
}

export type SimRequest = { id: number; job: SimJob };
export type SimReply =
  | { id: number; ok: true; value: SimRun | SupplyForecast | null }
  | { id: number; ok: false; error: string };

interface Pending {
  req: SimRequest;
  resolve: (value: SimRun | SupplyForecast | null) => void;
  reject: (err: Error) => void;
}

/** Na imagem o servidor é um arquivo só (CommonJS, sem `import.meta.url`: build.mjs) e o worker, outro. */
const WORKER_FILE = import.meta.url
  ? new URL("./simWorker.ts", import.meta.url)
  : join(__dirname, "simWorker.cjs");

/** Uma conta acima disto é defeito (a pior medida em produção levou 0,6 s): o worker é trocado. */
const JOB_TIMEOUT_MS = 15_000;
/**
 * O heap do worker, em MB: a maior luta medida coube em 32. Uma conta que saia do controle derruba só
 * o worker, e não o processo inteiro pelo teto do container.
 */
const HEAP_MB = 128;
/** Pedidos na fila, no máximo; acima disso o novo é recusado na hora, em vez de esperar minutos. */
const MAX_WAITING = 64;

/**
 * Um worker de vida longa, uma conta por vez, na ordem de chegada. Se ele morre ou passa do prazo, só
 * o pedido em curso falha: outro worker entra no lugar e a fila segue. Um pedido que falhou não é
 * repetido (o que derrubou um worker derrubaria o próximo).
 */
export class WorkerSimulator implements RunSimulator {
  private readonly log: Pick<Log, "error">;
  private readonly file: string | URL;
  private readonly timeoutMs: number;
  private readonly maxWaiting: number;
  private worker: Worker | null = null;
  private current: Pending | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly waiting: Pending[] = [];
  private lastId = 0;
  private closed = false;

  constructor(opts: {
    log: Pick<Log, "error">;
    file?: string | URL;
    timeoutMs?: number;
    maxWaiting?: number;
  }) {
    this.log = opts.log;
    this.file = opts.file ?? WORKER_FILE;
    this.timeoutMs = opts.timeoutMs ?? JOB_TIMEOUT_MS;
    this.maxWaiting = opts.maxWaiting ?? MAX_WAITING;
    // Sobe já: a primeira largada não espera as tabelas do jogo carregarem.
    this.ensureWorker();
  }

  run(dungeon: string, fighters: FighterInput[], seed: number) {
    return this.submit({
      kind: "run",
      dungeon,
      fighters,
      seed,
    }) as Promise<SimRun>;
  }

  supply(dungeon: string, fighters: FighterInput[]) {
    return this.submit({
      kind: "supply",
      dungeon,
      fighters,
    }) as Promise<SupplyForecast | null>;
  }

  /** O processo vai sair: o que estava pedido falha e nada mais entra. */
  async close(): Promise<void> {
    this.closed = true;
    const err = new Error("simulator closed");
    const worker = this.worker;
    this.worker = null;
    this.settle((p) => p.reject(err));
    for (const p of this.waiting.splice(0)) p.reject(err);
    await worker?.terminate();
  }

  private submit(job: SimJob): Promise<SimRun | SupplyForecast | null> {
    if (this.closed) return Promise.reject(new Error("simulator closed"));
    if (this.waiting.length >= this.maxWaiting)
      return Promise.reject(new Error("simulator busy"));
    return new Promise((resolve, reject) => {
      this.waiting.push({ req: { id: ++this.lastId, job }, resolve, reject });
      this.next();
    });
  }

  private next(): void {
    if (this.current || this.closed) return;
    const p = this.waiting.shift();
    if (!p) return;
    this.current = p;
    const worker = this.ensureWorker();
    // Só segura o processo aberto enquanto há conta em curso.
    worker.ref();
    this.timer = setTimeout(
      () => this.lost(worker, new Error(`timeout after ${this.timeoutMs} ms`)),
      this.timeoutMs,
    );
    try {
      worker.postMessage(p.req);
    } catch (err) {
      // Pedido que não atravessa (DataCloneError): o worker nem viu, segue bom.
      this.settle((x) => x.reject(err as Error));
      this.next();
    }
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(this.file, {
      resourceLimits: { maxOldGenerationSizeMb: HEAP_MB },
    });
    worker.unref();
    worker.on("message", (reply: SimReply) => {
      if (this.worker !== worker || reply.id !== this.current?.req.id) return;
      this.settle((p) =>
        reply.ok ? p.resolve(reply.value) : p.reject(new Error(reply.error)),
      );
      this.next();
    });
    worker.on("messageerror", (err) => this.lost(worker, err));
    worker.on("error", (err) => this.lost(worker, err as Error));
    worker.on("exit", (code) =>
      this.lost(worker, new Error(`worker exited (${code})`)),
    );
    this.worker = worker;
    return worker;
  }

  /** Este worker não serve mais: falha o pedido em curso e segue com outro (que só nasce no próximo). */
  private lost(worker: Worker, err: Error): void {
    if (this.worker !== worker) return;
    this.worker = null;
    this.log.error("rpg simulator worker lost", {
      err: String(err),
      job: this.current?.req.job.kind ?? null,
      dungeon: this.current?.req.job.dungeon ?? null,
      waiting: this.waiting.length,
    });
    void worker.terminate();
    this.settle((p) => p.reject(err));
    this.next();
  }

  private settle(how: (p: Pending) => void): void {
    clearTimeout(this.timer);
    this.worker?.unref();
    const p = this.current;
    this.current = null;
    if (p) how(p);
  }
}
