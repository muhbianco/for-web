/* global process, console */
// As telas da conta no painel do Idle Hunt (huntWindow.ts, HuntScreen.tsx), com o `window.native` do
// app falso.
//
//   node qa/game-lab/hunt-check.mjs [--base http://127.0.0.1:5203/qa/game-lab/index.html]
//
// O que tem de valer: com o painel (app 1.0.37 em diante) nada cobre o mapa, só uma barra no canto;
// "Ver" traz de volta sem apresentar de novo; o que não abriu mostra o cartão; "Batalha" leva para a
// corrida. Com o app de antes, o cartão de sempre. Sair da página do Espaço não fecha o jogo; sair da
// conta fecha. Precisa do vite do client no ar (e do `scripts/copyAssets.mjs` rodado uma vez).
import { chromium } from "@playwright/test";

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const BASE = arg("base", "http://127.0.0.1:5203/qa/game-lab/index.html");

const browser = await chromium.launch();
const failures = [];
const expect = (ok, label) => {
  console.log(`${ok ? "ok" : "FALHOU"}  ${label}`);
  if (!ok) failures.push(label);
};

/** Roda na página, antes do app: guarda o que o app recebe; `answer` é o que a janela responde. */
const fakeDesktop = ({ panel, delay }) => {
  const lab = { log: [], sent: [], says: new Set(), answer: "shown", delay };
  globalThis.__hunt = lab;
  const say = (m) => {
    for (const fn of lab.says) fn(m);
  };
  lab.say = say;
  const idleHunt = {
    screens: 3,
    open: () =>
      new Promise((r) => {
        lab.log.push("open");
        globalThis.setTimeout(() => r(true), lab.delay);
      }),
    close: () => void lab.log.push("close"),
    push: () => {},
    onState: () => () => {},
    onMessage: (fn) => {
      lab.says.add(fn);
      return () => lab.says.delete(fn);
    },
    send: async (m) => {
      lab.log.push(m.type);
      lab.sent.push(m);
      if (m.type === "present" && lab.answer)
        globalThis.setTimeout(() => say({ type: lab.answer, gen: m.gen }), 20);
      return true;
    },
  };
  if (panel)
    Object.assign(idleHunt, {
      panel: 1,
      cover: (on) => void lab.log.push(on ? "cover" : "uncover"),
      dock: (r) => void lab.log.push(r ? "dock" : "undock"),
    });
  globalThis.native = { idleHunt };
};

async function open(hash, options) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 820 },
  });
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String(e).split("\n")[0]));
  await page.addInitScript(fakeDesktop, options);
  await page.goto(`${BASE}#s=${hash}`);
  return page;
}
const lab = (page, code) => page.evaluate(code);
const log = (page) => lab(page, () => globalThis.__hunt.log);
const dialogs = (page) => page.getByRole("dialog").count();
const bar = (page) => page.getByRole("group", { name: "Tela do Idle Hunt" });
const button = (page, name) =>
  page.getByRole("button", { name, exact: true });

// 1. Com o painel: a abertura rápida não diz nada, e depois só a barra do canto.
{
  const page = await open("ficha", { panel: true, delay: 60 });
  await bar(page).waitFor({ timeout: 60_000 });
  expect((await dialogs(page)) === 0, "painel: nada cobre o mapa");
  expect(
    (await bar(page).innerText()).includes("Na janela do Idle Hunt"),
    "painel: a barra diz onde a tela está",
  );
  const shot = arg("shot", "");
  if (shot) await page.screenshot({ path: shot });
  const presents = async () =>
    (await log(page)).filter((x) => x === "present").length;
  expect((await presents()) === 1, "uma apresentação só");
  await button(page, "Ver").click();
  expect(
    (await log(page)).slice(-2).join(" ") === "uncover front" &&
      (await presents()) === 1,
    "Ver: traz de volta sem apresentar de novo",
  );
  // O teclado fica na página: ela repassa o que a tela usa, e o acento chega pronto.
  const keys = () =>
    lab(page, () =>
      globalThis.__hunt.sent
        .filter((m) => m.type === "key")
        .map((m) => m.key)
        .join(" "),
    );
  await page.evaluate(() => globalThis.document.activeElement?.blur());
  for (const key of ["Escape", "m", "ArrowUp", "w"])
    await page.keyboard.press(key);
  expect((await keys()) === "Escape ArrowUp", `teclas: "${await keys()}"`);
  await lab(page, () => {
    const { sent, say } = globalThis.__hunt;
    const { gen } = sent.findLast((m) => m.type === "present");
    globalThis.__huntGen = { gen };
    sent.length = 0;
    say({ type: "keyboard", gen, text: true, own: false, click: true });
  });
  // O Playwright cola o que não existe no teclado americano; o Chromium recebe a tecla com o texto.
  const cdp = await page.context().newCDPSession(page);
  for (const key of "maçã 7") {
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key,
      text: key,
    });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key });
  }
  await page.keyboard.press("Backspace");
  expect(
    (await keys()) === "m a ç ã   7 Backspace",
    `busca do jogo: "${await keys()}"`,
  );
  await lab(page, () => {
    const box = globalThis.document.createElement("textarea");
    box.id = "conversa";
    box.style.cssText = "position:fixed;left:8px;top:8px;z-index:99";
    globalThis.document.body.append(box);
    globalThis.__hunt.sent.length = 0;
  });
  await page.locator("#conversa").click();
  // O jogo responde que o campo dele fechou; a conversa não pode perder o cursor por isso.
  await lab(page, () =>
    globalThis.__hunt.say({
      type: "keyboard",
      gen: globalThis.__huntGen.gen,
      text: false,
      own: false,
      click: false,
    }),
  );
  await page.keyboard.type("oi");
  const talk = () => page.locator("#conversa").inputValue();
  expect(
    (await talk()) === "oi" && (await keys()) === "Enter",
    `clicou na conversa: ela escreve, a busca do jogo fecha ("${await keys()}")`,
  );
  await lab(page, () => {
    const { sent, say } = globalThis.__hunt;
    sent.length = 0;
    const { gen } = globalThis.__huntGen;
    say({ type: "keyboard", gen, text: true, own: false, click: true });
  });
  await page.keyboard.type("espada");
  await page.keyboard.press("Enter");
  expect(
    (await talk()) === "oi" && (await keys()) === "e s p a d a Enter",
    `clicou na busca do jogo: nada sai na conversa ("${await talk()}")`,
  );
  await lab(page, () => {
    const { sent, say } = globalThis.__hunt;
    sent.length = 0;
    say({ type: "keyboard", gen: 1, text: false, own: true, click: true });
  });
  await page.keyboard.press("ArrowUp");
  expect((await keys()) === "", "solto, o jogo tem o teclado dele");
  await lab(page, () => {
    globalThis.document.getElementById("conversa").remove();
    globalThis.__hunt.say({
      type: "keyboard",
      gen: 1,
      text: false,
      own: false,
      click: false,
    });
  });
  await button(page, "Fechar").click();
  await page.waitForTimeout(100);
  expect((await log(page)).at(-1) === "hide", "Fechar: a tela sai da janela");
  expect((await bar(page).count()) === 0, "Fechar: a barra sai junto");
  expect(!(await log(page)).slice(1).includes("close"), "o jogo não fecha");
  // Falhou: o cartão, com o botão de tentar de novo.
  await lab(page, () => (globalThis.__hunt.answer = "refused"));
  await page.getByRole("button", { name: "Abrir a tela" }).click();
  await button(page, "Tentar de novo").waitFor({ timeout: 5000 });
  expect((await dialogs(page)) === 1, "não abriu: o cartão explica");
  await lab(page, () => (globalThis.__hunt.answer = "shown"));
  await button(page, "Tentar de novo").click();
  await bar(page).waitFor({ timeout: 5000 });
  expect((await dialogs(page)) === 0, "tentou de novo: volta à barra");
  expect(page.errors.length === 0, `sem erro ${page.errors.join(" | ")}`);
  await page.close();
}

// 2. Abertura demorada: a barra avisa, sem botão para o que ainda não existe.
{
  const page = await open("ficha", { panel: true, delay: 2500 });
  await bar(page).waitFor({ timeout: 60_000 });
  expect(
    (await bar(page).innerText()).includes("Abrindo a janela do Idle Hunt"),
    "demorou: a barra diz que está abrindo",
  );
  expect(await button(page, "Ver").isDisabled(), "demorou: Ver espera");
  await button(page, "Ver").and(page.locator(":enabled")).waitFor();
  await page.close();
}

// 3. Batalha: com o herói em corrida, a tela recebe o caminho de volta e o pedido abre a corrida.
{
  const page = await open("corrida", { panel: true, delay: 60 });
  await page.waitForFunction(
    () => Object.keys(globalThis.labServer?.current.runs ?? {}).length > 0,
    null,
    { timeout: 60_000 },
  );
  await lab(page, () => {
    [globalThis.__run] = Object.values(globalThis.labServer.current.runs);
    globalThis.location.hash = "s=ficha";
  });
  await bar(page).waitFor({ timeout: 10_000 });
  const press = () =>
    lab(page, () => {
      const { sent, say } = globalThis.__hunt;
      const { gen } = sent.findLast((m) => m.type === "present");
      const at = { route: "perfil", instance: "heroi", params: {} };
      say({ type: "action", gen, id: 7, action: "battle", ...at });
    });
  const data = () =>
    lab(
      page,
      () =>
        globalThis.__hunt.sent.findLast(
          (m) => m.type === "present" || m.type === "update",
        ).data.battle,
    );
  expect(JSON.stringify(await data()) === "{}", "sem corrida: sem batalha");
  await press();
  await page.waitForTimeout(200);
  const refused = await lab(page, () => globalThis.__hunt.sent.at(-1));
  expect(
    refused.type === "result" && refused.ok === false && refused.id === 7,
    `sem corrida, o pedido é recusado: "${refused.label}"`,
  );
  // A corrida começa com a tela aberta.
  await lab(page, () => {
    const s = globalThis.labServer;
    const { rpg } = s.current;
    const { id, dungeon } = globalThis.__run.run;
    const run = { id, dungeon, ends_at: Date.now() + 60_000 };
    s.set({
      runs: { [id]: globalThis.__run },
      rpg: { ...rpg, hero: { ...rpg.hero, run } },
    });
  });
  await page.waitForTimeout(600);
  expect(!!(await data()).name, `em corrida: "${(await data()).name}"`);
  await press();
  await page.waitForTimeout(300);
  const [last, sent] = await lab(page, () => [
    globalThis.labServer.current.runOpen === globalThis.__run.run.id,
    globalThis.__hunt.sent.slice(-2),
  ]);
  expect(last, "Batalha: a página abre a corrida do herói");
  expect(
    sent[0].type === "run" && sent[0].on,
    "Batalha: a corrida toma a janela antes",
  );
  expect(sent[1].type === "hide", "Batalha: e só então a tela sai");
  expect((await bar(page).count()) === 0, "Batalha: a barra da tela sai");
  expect(page.errors.length === 0, `sem erro ${page.errors.join(" | ")}`);
  await page.close();
}

// 4. O app de antes: o cartão de sempre, e "Trazer para a frente" apresenta de novo.
{
  const page = await open("ficha", { panel: false, delay: 60 });
  await button(page, "Trazer para a frente").waitFor({ timeout: 60_000 });
  expect((await dialogs(page)) === 1, "app de antes: o cartão continua");
  expect((await bar(page).count()) === 0, "app de antes: sem a barra");
  expect(!(await log(page)).includes("cover"), "app de antes: sem esconder");
  await page.close();
}

// 5. A vida da janela e o encaixe, com o Solid e o layout de verdade (o node do huntSession.test.ts não
// tem nenhum dos dois).
{
  const page = await open("ficha", { panel: true, delay: 0 });
  await bar(page).waitFor({ timeout: 60_000 });
  const seen = await lab(page, async () => {
    const { document, Event, ResizeObserver, setTimeout } = globalThis;
    const solid = await import("/@id/solid-js");
    const { autoUpdate } = await import("/@id/@floating-ui/dom");
    const { createHuntWindow } = await import(
      "/components/space/game/huntWindow.ts"
    );
    const { overlayOpen, trackOverlay } = await import(
      "/components/ui/components/floating/overlay.ts"
    );
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const { log } = globalThis.__hunt;
    // A conta da ficha aberta segue se atualizando no meio.
    const take = async (ms = 300) => {
      await wait(ms);
      return log
        .splice(0)
        .filter((x) => x !== "update")
        .join(" ");
    };
    const map = document.createElement("div");
    map.style.cssText =
      "position:fixed;left:100px;top:50px;width:600px;height:400px";
    document.body.append(map);
    const [signedIn, setSignedIn] = solid.createSignal(true);
    const [menu, setMenu] = solid.createSignal(false);
    solid.createRoot(() => trackOverlay(menu));
    // O mesmo que o SpacePage.tsx liga na janela.
    const visit = (id) =>
      solid.createRoot((dispose) => {
        const hunt = createHuntWindow({ id, signedIn });
        solid.createEffect(() => hunt.cover(overlayOpen()));
        solid.createEffect(() => {
          const send = () => hunt.dock(map.getBoundingClientRect());
          const size = new ResizeObserver(send);
          size.observe(map);
          const stop = autoUpdate(map, map, send, { elementResize: false });
          solid.onCleanup(() => (size.disconnect(), stop()));
        });
        void hunt.followRun({ onAction() {}, onReturn() {} });
        return dispose;
      });
    const out = {};
    let leave = visit("ana");
    out.first = await take();
    map.style.left = "180px";
    out.moved = await take(500);
    map.style.width = "500px";
    out.resized = await take(500);
    out.still = await take(1200);
    setMenu(true);
    await wait(30);
    setMenu(false);
    out.menu = await take();
    leave();
    out.left = await take();
    leave = visit("ana");
    out.back = await take();
    setSignedIn(false);
    out.signedOut = await take(0);
    leave();
    setSignedIn(true);
    await take();
    leave = visit("bia");
    await take();
    globalThis.dispatchEvent(new Event("pagehide"));
    out.pagehide = await take(0);
    leave();
    return out;
  });
  expect(seen.first.includes("open"), `abre: ${seen.first}`);
  expect(seen.moved === "dock", `o mapa mudou de lugar: ${seen.moved}`);
  expect(seen.resized === "dock", `o mapa mudou de tamanho: ${seen.resized}`);
  expect(seen.still === "", "parado: nenhum recado");
  expect(seen.menu === "cover uncover", `um menu por cima: ${seen.menu}`);
  expect(seen.left === "undock run", `saiu do Espaço: ${seen.left}`);
  expect(!seen.back.includes("open"), `voltou sem carregar: ${seen.back}`);
  expect(seen.signedOut === "close", `saiu da conta: ${seen.signedOut}`);
  expect(seen.pagehide === "close", `a página do app saiu: ${seen.pagehide}`);
  expect(page.errors.length === 0, `sem erro ${page.errors.join(" | ")}`);
  await page.close();
}

await browser.close();
if (failures.length > 0) {
  console.log(`FALHOU (${failures.length})`);
  process.exit(1);
}
