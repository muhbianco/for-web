import assert from "node:assert/strict";
import test from "node:test";

import {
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
    onReturn: (legacy) => got.push(`return ${legacy}`),
    onLost: (failed) => got.push(failed ? "failed" : "closed"),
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
  const { host, lab } = desktop(2);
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
  lab.say({ type: "return", gen, legacy: "skills" });
  lab.say({ type: "return", gen, legacy: "" });
  assert.deepEqual(got, ["action 1", "return skills"]);
  assert.equal(s.screen, null);
  // Back in the room: nothing more goes to a screen that is over.
  const n = lab.sent.length;
  s.update("npc-1", {});
  s.hide();
  assert.equal(lab.sent.length, n);
  s.dispose();
});

test("fechada, a janela espera um pouco para reabrir na hora e depois sai da memória", async () => {
  const { host, lab } = desktop(2);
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
    const { host, lab } = desktop(2);
    if (how === "missing") lab.opens = false;
    lab.answers = how === "refused" ? "refused" : "";
    const s = new HuntSession(host, () => {}, times);
    const { got, h } = handlers();
    assert.equal(await s.present(ask(), h), "failed", how);
    assert.equal(s.screen, null);
    assert.deepEqual(got, []);
    s.dispose();
  }
  const { host, lab } = desktop(2);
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
  const { host, lab } = desktop(2);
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
  const { host, lab } = desktop(2);
  const s = new HuntSession(host, () => {}, times);
  const { got, h } = handlers();
  const opening = s.present(ask(), h);
  lab.state("closed");
  assert.equal(await opening, "shown");
  assert.deepEqual(got, []);
  s.dispose();
});

test("a corrida e a tela dividem a janela", async () => {
  const { host, lab } = desktop(2);
  const s = new HuntSession(host, () => {}, times);
  const { h } = handlers();
  await s.toggleViewer();
  assert.equal(s.viewer, "active");
  await s.present(ask(), h);
  // Closing the run leaves the screen up; closing the screen goes back to the run.
  s.closeViewer();
  assert.deepEqual(lab.log, ["close", "open", "run", "present", "run"]);
  await s.toggleViewer();
  s.hide();
  await tick(90);
  assert.equal(lab.log.at(-1), "hide");
  s.push({} as never);
  assert.equal(lab.log.at(-1), "push 1");
  s.closeViewer();
  assert.equal(lab.log.at(-1), "close");
  s.dispose();
});

test("o app de antes só mostra a corrida, do jeito de antes", async () => {
  const { host, lab } = desktop();
  const s = new HuntSession(host, () => {}, times);
  assert.equal(s.screens, false);
  await s.toggleViewer();
  assert.equal(s.viewer, "active");
  s.push({} as never);
  await s.toggleViewer();
  assert.equal(s.viewer, "idle");
  assert.deepEqual(lab.log, ["open", "push 1", "close"]);
  lab.opens = false;
  await s.toggleViewer();
  assert.equal(s.viewer, "error");
  s.dispose();
});
