import assert from "node:assert/strict";
import test from "node:test";

import { overtaken, sameAsks } from "./huntAsks.ts";
import { huntKey } from "./huntKeys.ts";
import {
  type HuntRunHandlers,
  type HuntScreenHandlers,
  type NativeHunt,
  HuntKeeper,
  HuntSession,
} from "./huntSession.ts";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** The desktop app's side: `answers` says what the window does with a screen. */
function desktop(screens?: number, panel = false) {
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
  if (panel) {
    host.panel = 1;
    host.cover = (on) => void lab.log.push(on ? "cover" : "uncover");
    host.dock = (r) =>
      void lab.log.push(
        r ? `dock ${r.x},${r.y} ${r.width}x${r.height}` : "undock",
      );
  }
  return { host, lab };
}
const times = { show: 40, away: 60, awayWindow: 60, uncover: 15, dock: 15 };
const rect = (x: number, y: number, width: number, height: number) => ({
  x,
  y,
  width,
  height,
});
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

test("fora do Espaço, a janela espera um pouco para reabrir na hora e depois sai da memória", async () => {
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

test("com a página do Espaço aberta o jogo não sai da memória, nem parado", async () => {
  const { host, lab } = desktop(3);
  const s = new HuntSession(host, () => {}, times);
  const { h } = handlers();
  s.enter();
  await s.present(ask(), h);
  s.hide();
  await s.followRun(run().h);
  s.closeViewer();
  await tick(120);
  assert.equal(await s.present(ask("ferreiro"), h), "shown");
  assert.equal(lab.log.filter((x) => x === "open quiet").length, 1);
  assert.deepEqual(
    lab.log.filter((x) => x === "close"),
    ["close"],
  );
  s.dispose();
});

test("sair do Espaço tira tudo da janela sem fechar o jogo; voltar a tempo não carrega de novo", async () => {
  const { host, lab } = desktop(3);
  const s = new HuntSession(host, () => {}, times);
  const shown = () => s.screen?.shown;
  s.enter();
  await s.followRun(run().h);
  await s.present(ask(), handlers().h);
  s.leave();
  assert.deepEqual(lab.log.slice(-2), ["hide", "run"]);
  assert.equal(lab.sent.at(-1)!.on, false);
  assert.equal(s.viewer, "idle");
  assert.equal(shown(), undefined);
  await tick(20);
  s.enter();
  await tick(120);
  assert.equal(await s.present(ask(), handlers().h), "shown");
  assert.equal(lab.log.filter((x) => x === "open quiet").length, 1);
  // From one server to the other: the new page may come before the old one goes.
  s.enter();
  s.leave();
  await tick(120);
  assert.equal(shown(), true);
  assert.equal(lab.log.at(-1), "present");
  // Away for good.
  s.leave();
  await tick(120);
  assert.equal(lab.log.at(-1), "close");
  s.dispose();
});

test("sair do Espaço com o jogo ainda abrindo não o deixa para sempre na memória", async () => {
  const { host, lab } = desktop(3);
  let ready!: (ok: boolean) => void;
  lab.opens = new Promise((r) => (ready = r));
  const s = new HuntSession(host, () => {}, times);
  s.enter();
  const opening = s.followRun(run().h);
  s.leave();
  ready(true);
  await opening;
  // It came up with nothing to show.
  assert.deepEqual(lab.sent, []);
  await tick(120);
  assert.equal(lab.log.at(-1), "close");
  s.dispose();
});

test("fora do Espaço o jogo espera 30 minutos; sem o painel, 3, que ele fica na barra de tarefas", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  for (const [panel, minutes] of [
    [true, 30],
    [false, 3],
  ] as const) {
    const { host, lab } = desktop(3, panel);
    const s = new HuntSession(host, () => {});
    const closed = () => lab.log.at(-1) === "close";
    s.enter();
    await s.followRun(run().h);
    t.mock.timers.tick(3 * 60 * 60_000);
    assert.equal(closed(), false);
    s.leave();
    t.mock.timers.tick((minutes - 1) * 60_000);
    assert.equal(closed(), false);
    t.mock.timers.tick(60_000);
    assert.equal(closed(), true);
    s.dispose();
  }
});

test("a sessão é uma por pessoa: sair da conta fecha o jogo na hora, e a próxima começa do zero", async () => {
  const keeper = new HuntKeeper();
  const ana = desktop(3);
  const make = (d: ReturnType<typeof desktop>) => () =>
    new HuntSession(d.host, () => {}, times);
  const first = keeper.open("ana", make(ana));
  assert.equal(keeper.open("ana", make(desktop(3))), first);
  await first.present(ask(), handlers().h);
  first.leave();
  keeper.close();
  assert.equal(ana.lab.log.at(-1), "close");
  assert.equal(ana.lab.listeners(), 0);
  // The page of the Space goes after the account: nothing starts again, nothing is sent.
  const n = ana.lab.log.length;
  first.leave();
  await tick(90);
  assert.equal(ana.lab.log.length, n);

  // Someone else on the same page, without a sign-out in between, is the same case.
  const again = keeper.open("ana", make(ana));
  assert.notEqual(again, first);
  await again.present(ask(), handlers().h);
  const bia = desktop(3);
  const other = keeper.open("bia", make(bia));
  assert.notEqual(other, again);
  assert.equal(ana.lab.log.at(-1), "close");
  assert.deepEqual(bia.lab.log, ["close"]);
  keeper.close();
  keeper.close();
});

test("a página do app indo embora fecha o jogo, e ele abre de novo se ela voltar", async () => {
  const keeper = new HuntKeeper();
  const { host, lab } = desktop(3);
  const s = keeper.open("ana", () => new HuntSession(host, () => {}, times));
  s.enter();
  const { got, h } = handlers();
  await s.present(ask(), h);
  keeper.end();
  assert.equal(lab.log.at(-1), "close");
  assert.equal(s.screen, null);
  assert.deepEqual(got, []);
  assert.equal(await s.present(ask(), h), "shown");
  keeper.close();
});

test("a tecla vai para onde foi o último clique, e nada vai com o painel fora de vista", async () => {
  const { host, lab } = desktop(3, true);
  const s = new HuntSession(host, () => {}, times);
  let letGo = 0;
  s.onKeys = () => ++letGo;
  assert.equal(s.keysFor, null);
  // A run that comes up by itself only listens to Esc, and nobody loses the text box.
  await s.followRun(run().h);
  assert.deepEqual([s.keysFor, letGo], ["exit", 0]);
  s.key("Escape", false, false);
  assert.equal(
    lab.sent.at(-1)!.gen,
    lab.sent.find((m) => m.type === "run")!.gen,
  );
  // A screen was opened by a click.
  const { h } = handlers();
  await s.present(ask(), h);
  const gen = lab.sent.findLast((m) => m.type === "present")!.gen as number;
  assert.deepEqual([s.keysFor, letGo], ["screen", 1]);
  const click = (more: object) =>
    lab.say({
      type: "keyboard",
      gen,
      text: false,
      own: false,
      click: true,
      ...more,
    });
  click({ text: true, gen: gen - 1 });
  assert.equal(s.keysFor, "screen");
  click({ text: true });
  assert.deepEqual([s.keysFor, letGo], ["text", 3]);
  s.key("ç", false, false);
  assert.deepEqual(lab.sent.at(-1), {
    v: 3,
    type: "key",
    gen,
    key: "ç",
    shift: false,
    ctrl: false,
  });
  // Back to the page: the search closes there too, and only Esc still goes.
  s.pageClicked();
  assert.equal(lab.sent.at(-1)!.key, "Enter");
  assert.equal(s.keysFor, "exit");
  // The game answers that its field closed: that is not the player going back to it.
  const before = letGo;
  click({ click: false });
  assert.deepEqual([s.keysFor, letGo], ["exit", before]);
  const n = lab.sent.length;
  s.pageClicked();
  assert.equal(lab.sent.length, n);
  click({});
  s.cover(true);
  assert.equal(s.keysFor, null);
  s.reveal();
  assert.deepEqual(lab.log.slice(-2), ["uncover", "front"]);
  assert.equal(s.keysFor, "screen");
  // Loose, or in the window of before: it has a keyboard of its own.
  const kept = letGo;
  click({ own: true });
  assert.deepEqual([s.keysFor, letGo], [null, kept]);
  await s.present(ask("ferreiro"), h);
  assert.equal(s.keysFor, null);
  click({ own: false });
  lab.state("error");
  assert.equal(s.keysFor, null);
  s.dispose();
  const old = new HuntSession(desktop(3).host, () => {}, times);
  await old.present(ask(), h);
  assert.equal(old.keysFor, null);
  old.dispose();
});

test("cada tecla tem um dono: o jogo só recebe as que usa", () => {
  const e = (key: string, more = {}) => ({
    key,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    ...more,
  });
  assert.equal(huntKey(e("Escape"), null), null);
  assert.equal(huntKey(e("Escape"), "exit"), "send");
  for (const key of ["w", "ArrowUp", "m", "Enter", "1", "PageUp"])
    assert.equal(huntKey(e(key), "exit"), null, key);
  // A screen: what the old dialog took, never the microphone nor the walking.
  for (const key of ["Escape", "Tab", "Enter", " ", "ArrowUp", "PageDown", "1"])
    assert.equal(huntKey(e(key), "screen"), "send", key);
  for (const key of ["m", "M", "w", "e", "0", "F5"])
    assert.equal(huntKey(e(key), "screen"), null, key);
  assert.equal(huntKey(e("z", { ctrlKey: true }), "screen"), "send");
  assert.equal(huntKey(e("1", { ctrlKey: true }), "screen"), null);
  // A text field: every character, with the accent of the keyboard and AltGr; no chord.
  for (const key of ["m", "ç", "Dead", " ", "7"])
    assert.equal(huntKey(e(key), "text"), "text", key);
  assert.equal(
    huntKey(e("/", { ctrlKey: true, altKey: true }), "text"),
    "text",
  );
  assert.equal(huntKey(e("Backspace"), "text"), "send");
  assert.equal(huntKey(e("v", { ctrlKey: true }), "text"), null);
  assert.equal(huntKey(e("ArrowUp"), "text"), null);
});

test("sem o painel (app de antes), nada de esconder nem de encaixar", async () => {
  const { host, lab } = desktop(3);
  host.cover = () => void lab.log.push("cover");
  host.dock = () => void lab.log.push("dock");
  const s = new HuntSession(host, () => {}, times);
  assert.equal(s.panel, false);
  s.enter();
  s.cover(true);
  s.dock(rect(0, 0, 100, 100));
  s.reveal();
  s.leave();
  await tick(40);
  assert.deepEqual(lab.log, ["close"]);
  s.dispose();
  // The panel of an app that speaks other screens does not count either.
  assert.equal(
    new HuntSession(desktop(4, true).host, () => {}, times).panel,
    false,
  );
});

test("o painel sai da frente na hora e volta sem piscar entre um menu e o diálogo dele", async () => {
  const { host, lab } = desktop(3, true);
  const s = new HuntSession(host, () => {}, times);
  s.enter();
  await s.present(ask(), handlers().h);
  s.cover(true);
  s.cover(true);
  s.cover(false);
  s.cover(true);
  await tick(40);
  s.cover(false);
  await tick(40);
  s.cover(false);
  await tick(40);
  assert.deepEqual(lab.log, [
    "close",
    "open quiet",
    "present",
    "cover",
    "uncover",
  ]);
  // "Ver" only brings it back: nothing is presented again, so the tab and the selection stay.
  s.reveal();
  assert.deepEqual(lab.log.slice(-2), ["uncover", "front"]);
  assert.equal(lab.log.filter((x) => x === "present").length, 1);
  s.dispose();
});

test("o painel recebe o lugar do mapa quando muda, sem um recado por quadro", async () => {
  const { host, lab } = desktop(3, true);
  const s = new HuntSession(host, () => {}, times);
  const docks = () => lab.log.filter((x) => /dock/.test(x));
  s.enter();
  for (let i = 0; i < 20; i++) s.dock(rect(300 - i, 77.4, 700.2 + i, 723));
  await tick(40);
  assert.deepEqual(docks(), ["dock 281,77 719x723"]);
  s.dock(rect(281, 77.1, 719, 723));
  // Minimised, the page measures nothing.
  s.dock(rect(0, 0, 0, 0));
  await tick(40);
  assert.equal(docks().length, 1);
  // Only moved.
  s.dock(rect(281, 117, 719, 723));
  await tick(40);
  assert.equal(docks().at(-1), "dock 281,117 719x723");
  // The game that starts now has to know it too, and that there is something over it.
  s.cover(true);
  await s.present(ask(), handlers().h);
  assert.deepEqual(lab.log.slice(-4), [
    "open quiet",
    "dock 281,117 719x723",
    "cover",
    "present",
  ]);
  s.leave();
  assert.ok(lab.log.includes("undock"));
  s.dispose();
});

test("com uma tela aberta no painel, o que se abre depois toma o lugar dela", () => {
  const none = {};
  const npc = { npc: 1 };
  assert.deepEqual(overtaken(none, npc), []);
  assert.deepEqual(overtaken(npc, npc), []);
  // Another NPC, the hero from the header, the TV, a note on the wall.
  assert.deepEqual(overtaken(npc, { npc: 2 }), []);
  assert.deepEqual(overtaken(npc, { npc: 1, hero: true }), ["npc"]);
  assert.deepEqual(overtaken({ hero: true }, { hero: true, npc: 3 }), ["hero"]);
  assert.deepEqual(overtaken({ tv: 1 }, { tv: 1, chest: 1 }), ["tv"]);
  assert.deepEqual(overtaken(npc, { npc: 1, object: {} }), ["npc"]);
  // Closing one opens nothing.
  assert.deepEqual(overtaken({ npc: 1, hero: true }, { hero: true }), []);
  assert.ok(sameAsks({ npc: 1 }, { npc: 1, hero: undefined }));
  assert.ok(!sameAsks({ npc: 1 }, { npc: 2 }));
});
