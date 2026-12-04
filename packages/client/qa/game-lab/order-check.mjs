/* global process, console */
// A luta em ordem na cena da corrida, em tempo real (Fase 7 do rework, 04/12/2026).
//
//   node qa/game-lab/order-check.mjs [--base http://127.0.0.1:5203/qa/game-lab/index.html]
//                                    [--seconds 25] [--shots <pasta>]
//
// O roteiro tem testes em node (space-client/src/game/script.test.ts); o que toca o roteiro é a
// cena, presa ao Pixi e ao relógio do navegador. Aqui a página do laboratório roda uma corrida de
// grupo e o script mede, por dentro da cena, três coisas:
//   - velocidade normal: cada golpe sai no instante do roteiro (atraso de no máximo um desenho), o
//     segundo novo começa quando chega e nenhum golpe é pulado;
//   - quadros chegando 4× mais rápido (a fila): a cena acelera e não fica para trás;
//   - "reduzir movimento": a cena fica no roteiro somado, sem a linha do tempo.
// Falha se a página der erro ou se um limite passar. Precisa do vite do client no ar.
import { chromium } from "@playwright/test";

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const BASE = arg("base", "http://127.0.0.1:5203/qa/game-lab/index.html");
const SECONDS = Number(arg("seconds", "25"));
const SHOTS = arg("shots", "");

const SCENE = /\/space-client\/src\/game\/scene\.ts(\?|$)/;

/** Roda na página: embrulha os métodos da cena e guarda o que cada um fez, com a hora. */
const instrument = async (url) => {
  const m = await import(url);
  const P = m.DungeonScene.prototype;
  const log = [];
  const now = () => globalThis.performance.now();
  globalThis.__order = { log, scene: m.DungeonScene, t0: now(), d0: 0 };
  globalThis.__order.d0 = m.DungeonScene.drawn;
  const { animate, fire, play } = P;
  P.play = function (frame) {
    log.push({
      e: "arrive",
      s: frame.s,
      real: now(),
      tl: Array.isArray(frame.tl) ? frame.tl.length : -1,
    });
    return play.call(this, frame);
  };
  P.animate = function (frame) {
    animate.call(this, frame);
    log.push({
      e: "animate",
      s: frame.s,
      real: now(),
      ordered: this.ordered,
      rate: this.rate,
      queue: this.queue.length,
      cues: this.plan ? this.plan.cues.length : 0,
      end: this.plan ? this.plan.end : 0,
    });
  };
  P.fire = function (c, t, instant) {
    log.push({
      e: "fire",
      k: c.k,
      at: c.at,
      real: now(),
      clock: this.planClock,
      rate: this.rate,
      instant: !!instant,
    });
    return fire.call(this, c, t, instant);
  };
};

/** Roda na página: o que foi guardado, mais os desenhos por segundo desde o começo. */
const collect = () => {
  const o = globalThis.__order;
  const sec = (globalThis.performance.now() - o.t0) / 1000;
  return {
    log: o.log,
    seconds: sec,
    fps: (o.scene.drawn - o.d0) / sec,
  };
};

const pct = (xs, p) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))];
};
const r1 = (x) => Math.round(x * 10) / 10;

/** Resume o que a cena fez. */
function summarize({ log, seconds, fps }) {
  const arrived = log.filter((x) => x.e === "arrive");
  const plans = log.filter((x) => x.e === "animate");
  const fires = log.filter((x) => x.e === "fire");
  const played = fires.filter((x) => !x.instant);
  // Atraso do golpe em relação ao instante dele no roteiro, em ms do roteiro.
  const late = played.map((x) => x.clock - x.at);
  // Do quadro chegar até o roteiro dele começar, em ms de relógio.
  const at = new Map(arrived.map((x) => [x.s, x.real]));
  const wait = plans
    .filter((x) => at.has(x.s))
    .map((x) => x.real - at.get(x.s));
  // Dentro de um roteiro, os golpes saem em ordem (do roteiro e do relógio).
  let disorder = 0;
  let prev = null;
  for (const x of log) {
    if (x.e === "animate") prev = null;
    if (x.e !== "fire" || x.instant) continue;
    if (prev && (x.at < prev.at || x.real < prev.real)) disorder++;
    prev = x;
  }
  const seen = new Set(plans.map((x) => x.s));
  // Descartado é o quadro que não tocou e já teve tempo de tocar (os últimos ainda esperam a vez).
  const closed = Math.max(0, ...log.map((x) => x.real)) - 2000;
  return {
    seconds: r1(seconds),
    fps: r1(fps),
    arrived: arrived.length,
    withTimeline: arrived.filter((x) => x.tl >= 0).length,
    plans: plans.length,
    ordered: plans.filter((x) => x.ordered).length,
    dropped: arrived.filter((x) => !seen.has(x.s) && x.real < closed).length,
    maxRate: Math.max(1, ...plans.map((x) => x.rate)),
    maxQueue: Math.max(0, ...plans.map((x) => x.queue)),
    planEndP50: Math.round(
      pct(
        plans.map((x) => x.end),
        0.5,
      ),
    ),
    planEndMax: Math.round(Math.max(0, ...plans.map((x) => x.end))),
    cues: fires.length,
    skipped: fires.length - played.length,
    lateP50: r1(pct(late, 0.5)),
    lateP95: r1(pct(late, 0.95)),
    lateMax: r1(Math.max(0, ...late)),
    early: late.filter((x) => x < -0.5).length,
    waitP50: r1(pct(wait, 0.5)),
    waitP95: r1(pct(wait, 0.95)),
    waitMax: r1(Math.max(0, ...wait)),
    disorder,
  };
}

const browser = await chromium.launch();
const failures = [];

/** Uma passada: abre o cenário, embrulha a cena, espera e devolve o resumo. */
async function pass(label, { speed, reduced = false, shots = 0 }) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 820 },
    reducedMotion: reduced ? "reduce" : "no-preference",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e).split("\n")[0]));
  let sceneUrl = "";
  page.on("request", (r) => {
    if (SCENE.test(r.url())) sceneUrl = r.url();
  });
  await page.goto(`${BASE}#s=corrida&speed=${speed}`);
  await page.locator("canvas").first().waitFor({ timeout: 30_000 });
  for (let i = 0; i < 100 && !sceneUrl; i++) await page.waitForTimeout(100);
  if (!sceneUrl) {
    failures.push(`${label}: o módulo da cena não foi pedido pela página`);
    await context.close();
    return null;
  }
  await page.evaluate(instrument, sceneUrl);
  const total = SECONDS * 1000;
  for (let i = 0; i < shots; i++) {
    await page.waitForTimeout(total / (shots + 1));
    if (SHOTS)
      await page.screenshot({ path: `${SHOTS}/ordem-${label}-${i + 1}.png` });
  }
  await page.waitForTimeout(total / (shots + 1));
  const sum = summarize(await page.evaluate(collect));
  if (errors.length)
    failures.push(`${label}: erros na página: ${errors.join(" | ")}`);
  await context.close();
  console.log(`${label}: ${JSON.stringify(sum)}`);
  return sum;
}

const expect = (label, ok, what) => {
  if (!ok) failures.push(`${label}: ${what}`);
};

// 1. Velocidade normal: um quadro por segundo, como em produção.
const normal = await pass("normal", { speed: 1, shots: 3 });
if (normal) {
  const L = "normal";
  expect(L, normal.plans >= SECONDS * 0.6, "poucos segundos tocados");
  expect(L, normal.ordered === normal.plans, "segundo fora da ordem real");
  expect(L, normal.withTimeline === normal.arrived, "quadro sem `tl`");
  expect(L, normal.disorder === 0, "golpe fora de ordem dentro do segundo");
  expect(L, normal.early === 0, "golpe antes do instante dele");
  expect(L, normal.lateP95 <= 70, "golpes atrasados (p95 acima de 70 ms)");
  expect(L, normal.waitP95 <= 250, "o segundo demora a começar (p95)");
  expect(L, normal.skipped <= normal.cues * 0.05, "golpes pulados");
  expect(L, normal.dropped === 0, "segundo descartado");
  expect(L, normal.fps >= 20, "cena abaixo de 20 desenhos por segundo");
}

// 2. Quadros 4× mais rápidos: a fila acelera a cena e ela não fica para trás.
const fast = await pass("rapido", { speed: 4 });
if (fast) {
  const L = "rapido";
  expect(L, fast.plans >= SECONDS * 2, "poucos segundos tocados");
  expect(L, fast.maxRate >= 2, "a fila não acelerou a cena");
  expect(L, fast.disorder === 0, "golpe fora de ordem dentro do segundo");
  expect(L, fast.waitMax <= 1500, "a cena ficou para trás (mais de 1,5 s)");
}

// 3. "Reduzir movimento": o roteiro somado, sem a linha do tempo.
const still = await pass("sem-movimento", { speed: 1, reduced: true });
if (still) {
  const L = "sem-movimento";
  expect(L, still.plans > 0, "nenhum segundo desenhado");
  expect(L, still.ordered === 0, "a ordem real tocou com movimento reduzido");
}

await browser.close();
if (failures.length) {
  console.error(`\nFALHOU:\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("\nok: a cena toca a luta em ordem, no tempo dela.");
