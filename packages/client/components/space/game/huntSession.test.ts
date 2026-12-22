import assert from "node:assert/strict";
import test from "node:test";

import {
  type HuntRunHandlers,
  type HuntScreenHandlers,
  type NativeHunt,
  HuntSession,
} from "./huntSession.ts";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** The desktop app's side: `answers` says what the window does with a screen. */
function desktop(screens?: number) {
  const states = new Set<(s: "ready" | "closed" | "error") => void>();
  const messages = new Set<(m: never) => void>();
  const lab = {
    log: [] as string[],
    sent: [] as Record<string, unknown>[],
    opens: true as boolean | Promise<boolean>,
    answers: "shown" as "shown" | "refused" | "",
    state: (s: "ready" | "closed" | "error") => {
      for (const fn of states) fn(s);
    },
    say: (m: object) => {
      for (const fn of messages) fn(m as never);
    },
    listeners: () => states.size + messages.size,
  };
  const host: NativeHunt = {
    async open(options) {
      lab.log.push(options?.quiet ? "open quiet" : "open");
      return lab.opens;
    },
    close: () => void lab.log.push("close"),
    push: (s) => void lab.log.push(`push ${s.seq}`),
    onState: (fn) => {
      states.add(fn);
      return () => states.delete(fn);
    },
  };
  if (screens) {
    host.screens = screens;
    host.send = async (m) => {
      lab.sent.push(m);
      lab.log.push(String(m.type));
      if (m.type === "present" && lab.answers)
        queueMicrotask(() => lab.say({ type: lab.answers, gen: m.gen }));
      return true;
    };
    host.onMessage = (fn) => {
      messages.add(fn as never);
      return () => messages.delete(fn as never);
    };
  }
  return { host, lab };
}
const times = { show: 40, idle: 60 };
function handlers() {
  const got: string[] = [];
  const h: HuntScreenHandlers = {
    onAction: (i) => got.push(`action ${i.id}`),
    onReturn: () => got.push("return"),
    onLost: (failed) => got.push(failed ? "failed" : "closed"),
  };
  return { got, h };
}
function run() {
  const got: string[] = [];
  const h: HuntRunHandlers = {
    onAction: (i) => got.push(`action ${i.id}`),
    onReturn: () => got.push("return"),
  };
  return { got, h };
}
const ask = (route = "perfil") => ({
  route,
  source: "npc-1",
  calm: false,
  data: () => ({ player: "Ana" }),
});

test("a tela abre fora de vista, aparece desenhada e devolve o que a pessoa pediu", async () => {
  const { host, lab } = desktop(3);
  const s = new HuntSession(host, () => {}, times);
  const { got, h } = handlers();
  assert.equal(await s.present(ask(), h), "shown");
  assert.equal(s.screen?.shown, true);
  assert.deepEqual(lab.log, ["close", "open quiet", "present"]);
  const gen = lab.sent[0]!.gen as number;
  lab.say({ type: "action", gen, id: 1 });
  lab.say({ type: "action", gen: gen - 1, id: 2 });
  s.update("npc-1", {});
  s.result(1, true, "x".repeat(900), {});
  assert.equal((lab.sent.at(-1)!.label as string).length, 400);
  lab.say({ type: "return", gen });
  lab.say({ type: "return", gen });
  assert.deepEqual(got, ["action 1", "return"]);
  assert.equal(s.screen, null);
  // Back in the room: nothing more goes to a screen that is over.
  const n = lab.sent.length;
  s.update("npc-1", {});
  s.hide();
  assert.equal(lab.sent.length, n);
  s.dispose();
});

test("fechada, a janela espera um pouco para reabrir na hora e depois sai da memória", async () => {
  const { host, lab } = desktop(3);
  const s = new HuntSession(host, () => {}, times);
  const { h } = handlers();
  await s.present(ask(), h);
  s.hide();
  await tick(20);
  assert.equal(await s.present(ask("ferreiro"), h), "shown");
  assert.equal(lab.log.filter((x) => x === "open quiet").length, 1);
  await tick(90);
  assert.equal(lab.log.filter((x) => x === "close").length, 1);
  s.hide();
  await tick(90);
  assert.equal(lab.log.at(-1), "close");
  await s.present(ask(), h);
  assert.equal(lab.log.filter((x) => x === "open quiet").length, 2);
  s.dispose();
  assert.equal(lab.log.at(-1), "close");
  assert.equal(lab.listeners(), 0);
});

test("recusa, silêncio, executável ausente e queda: quem abre é o chat, uma vez", async () => {
  for (const how of ["refused", "silent", "missing"] as const) {
    const { host, lab } = desktop(3);
    if (how === "missing") lab.opens = false;
    lab.answers = how === "refused" ? "refused" : "";
    const s = new HuntSession(host, () => {}, times);
    const { got, h } = handlers();
    assert.equal(await s.present(ask(), h), "failed", how);
    assert.equal(s.screen, null);
    assert.deepEqual(got, []);
    s.dispose();
  }
  const { host, lab } = desktop(3);
  const s = new HuntSession(host, () => {}, times);
  const { got, h } = handlers();
  await s.present(ask(), h);
  lab.state("error");
  lab.state("error");
  assert.deepEqual(got, ["failed"]);
  await s.present(ask(), h);
  lab.state("closed");
  assert.deepEqual(got, ["failed", "closed"]);
  assert.equal(s.viewer, "idle");
  s.dispose();
});

test("fechar enquanto abre, e abrir outra por cima, não deixa a primeira aparecer", async () => {
  const { host, lab } = desktop(3);
  let ready!: (ok: boolean) => void;
  lab.opens = new Promise((r) => (ready = r));
  const s = new HuntSession(host, () => {}, times);
  const { h } = handlers();
  const first = s.present(ask(), h);
  s.hide();
  const second = s.present(ask("ferreiro"), h);
  ready(true);
  assert.equal(await first, "dropped");
  assert.equal(await second, "shown");
  assert.deepEqual(
    lab.sent.map((m) => m.route),
    ["ferreiro"],
  );
  s.dispose();
});

test("o aviso atrasado da janela que saiu não derruba a que está abrindo", async () => {
  const { host, lab } = desktop(3);
  const s = new HuntSession(host, () => {}, times);
  const { got, h } = handlers();
  const opening = s.present(ask(), h);
  lab.state("closed");
  assert.equal(await opening, "shown");
  assert.deepEqual(got, []);
  s.dispose();
});

test("a corrida e a tela dividem a janela", async () => {
  const { host, lab } = desktop(3);
  const s = new HuntSession(host, () => {}, times);
  const { h } = handlers();
  await s.followRun(run().h);
  assert.equal(s.viewer, "active");
  await s.present(ask(), h);
  // Closing the run leaves the screen up; closing the screen goes back to the run.
  s.closeViewer();
  assert.deepEqual(lab.log, ["close", "open quiet", "run", "present", "run"]);
  await tick(90);
  await s.followRun(run().h);
  s.hide();
  await tick(90);
  assert.equal(lab.log.at(-1), "hide");
  s.push({} as never);
  assert.equal(lab.log.at(-1), "push 1");
  // Over, the game waits out of the way for the next one, then leaves.
  s.closeViewer();
  assert.equal(lab.log.at(-1), "run");
  assert.equal(lab.sent.at(-1)!.on, false);
  await tick(20);
  await s.followRun(run().h);
  await tick(90);
  assert.equal(lab.log.filter((x) => x === "open quiet").length, 1);
  s.closeViewer();
  await tick(90);
  assert.equal(lab.log.at(-1), "close");
  s.dispose();
});

test("na corrida, o que a pessoa pede na janela chega à página, e só desta corrida", async () => {
  const { host, lab } = desktop(3);
  const s = new HuntSession(host, () => {}, times);
  const early = run();
  const { got, h } = run();
  await s.followRun(early.h);
  // The panel takes the place of whoever asked for the window first.
  await s.followRun(h);
  assert.equal(lab.sent.length, 1);
  const gen = lab.sent[0]!.gen as number;
  lab.say({ type: "action", gen, id: 4 });
  lab.say({ type: "action", gen: gen - 1, id: 5 });
  await s.present(ask(), handlers().h);
  lab.say({ type: "action", gen, id: 6 });
  s.hide();
  lab.say({ type: "return", gen });
  lab.say({ type: "return", gen });
  assert.deepEqual(got, ["action 4", "return"]);
  assert.deepEqual(early.got, []);
  assert.equal(s.viewer, "idle");
  s.dispose();
});

test("com o app de outra versão nada abre: quem avisa é a página", async () => {
  for (const version of [undefined, 2]) {
    const { host, lab } = desktop(version);
    const s = new HuntSession(host, () => {}, times);
    assert.equal(s.screens, false);
    await s.followRun(run().h);
    s.push({} as never);
    assert.equal(s.viewer, "idle");
    assert.deepEqual(lab.log, []);
    s.dispose();
  }
});

test("a TV e a primeira luta usam o mesmo processo, mesmo com a resposta do portal atrasada", async () => {
  const { host, lab } = desktop(3);
  const s = new HuntSession(host, () => {}, times);
  const { got, h } = run();
  assert.equal(await s.present(ask("tv"), handlers().h), "shown");
  assert.ok(s.tvOpen);
  await s.followRun(h);
  assert.equal(s.viewer, "active");
  const gen = lab.sent.at(-1)!.gen;
  s.hide();
  assert.equal(s.tvOpen, false);
  s.push({} as never);
  assert.deepEqual(lab.log, [
    "close",
    "open quiet",
    "present",
    "run",
    "hide",
    "push 1",
  ]);
  lab.say({ type: "return", gen: lab.sent[0]!.gen });
  assert.deepEqual(got, []);
  lab.say({ type: "return", gen });
  assert.deepEqual(got, ["return"]);
  assert.equal(s.viewer, "idle");
  s.dispose();
});

test("a TV aberta por cima da corrida devolve a corrida com os botões respondendo", async () => {
  const { host, lab } = desktop(3);
  const s = new HuntSession(host, () => {}, times);
  const { got, h } = run();
  await s.followRun(h);
  const gen = lab.sent.at(-1)!.gen as number;
  await s.present(ask("tv"), handlers().h);
  // "Voltar à batalha": the panel of the run is already there and keeps its place.
  await s.awaitRun();
  s.hide();
  lab.say({ type: "action", gen, id: 8 });
  assert.deepEqual(got, ["action 8"]);
  s.closeViewer();
  // With no panel yet, the window waits for the one to come.
  await s.awaitRun();
  assert.equal(s.viewer, "active");
  await s.followRun(h);
  lab.say({ type: "action", gen: lab.sent.at(-1)!.gen as number, id: 9 });
  assert.deepEqual(got, ["action 8", "action 9"]);
  s.dispose();
});

test("a luta que não abriu diz que não abriu, e pedir de novo tenta de novo", async () => {
  const { host, lab } = desktop(3);
  const s = new HuntSession(host, () => {}, times);
  lab.opens = false;
  await s.followRun(run().h);
  assert.equal(s.viewer, "error");
  lab.opens = true;
  await s.followRun(run().h);
  assert.equal(s.viewer, "active");
  // It fell in the middle of the fight.
  lab.state("error");
  assert.equal(s.viewer, "error");
  await s.followRun(run().h);
  assert.equal(s.viewer, "active");
  // The player closed the window.
  lab.state("closed");
  assert.equal(s.viewer, "idle");
  s.dispose();
});
