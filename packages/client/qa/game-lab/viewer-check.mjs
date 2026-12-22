/* global process, console */
// A corrida na janela do IdleHunt.exe (huntWindow.ts), com o `window.native.idleHunt` do desktop falso.
//
//   node qa/game-lab/viewer-check.mjs [--base http://127.0.0.1:5203/qa/game-lab/index.html]
//
// O que tem de valer: sem o app (ou com um app antigo) o botão não existe; enquanto a janela abre, e
// se ela não abrir, a cena do chat segue a mesma, sem remontar; aberta, a cena sai e os quadros vão
// para a janela em ordem; fechada, por qualquer lado, a cena volta. Precisa do vite do client no ar.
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

/** Roda na página, antes do app: o desktop falso guarda o que recebe e abre quando o teste manda. */
const fakeDesktop = () => {
  const lab = { opens: 0, closes: 0, got: [], fns: new Set(), answer: null };
  globalThis.__hunt = lab;
  globalThis.native = {
    idleHunt: {
      open: () => {
        lab.opens++;
        return new Promise((r) => (lab.answer = r));
      },
      close: () => {
        lab.closes++;
      },
      push: (snapshot) => {
        lab.got.push(snapshot);
      },
      onState: (fn) => {
        lab.fns.add(fn);
        return () => lab.fns.delete(fn);
      },
    },
  };
};

async function open(withDesktop) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 820 },
  });
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String(e).split("\n")[0]));
  if (withDesktop) await page.addInitScript(fakeDesktop);
  await page.goto(`${BASE}#s=corrida`);
  await page.locator("canvas").first().waitFor({ timeout: 30_000 });
  return page;
}
const button = (page, name) => page.getByRole("button", { name });
const OPEN = "Abrir Idle Hunt em outra janela";
const BACK = "Voltar à cena do MuChat";
const NOTICE = "Corrida aberta na janela do Idle Hunt";
/** Marca o canvas de agora: se a cena remontar, a marca some. */
const mark = (page) =>
  page.evaluate(() => {
    globalThis.document.querySelector("canvas").dataset.mark = "1";
  });
const marked = (page) => page.locator("canvas[data-mark]").count();
const canvases = (page) => page.locator("canvas").count();

// 1. Navegador, ou desktop sem o jogo.
{
  const page = await open(false);
  expect((await button(page, OPEN).count()) === 0, "sem o app, sem botão");
  await page.close();
}

const page = await open(true);
// 2. Abrindo, e não abriu: a cena não pode piscar.
await mark(page);
await button(page, OPEN).click();
await page.waitForTimeout(700);
expect((await marked(page)) === 1, "abrindo: a cena do chat não remonta");
await page.evaluate(() => globalThis.__hunt.answer(false));
await page
  .getByText("A janela do Idle Hunt não abriu.")
  .waitFor({ timeout: 5000 });
await page.waitForTimeout(700);
expect((await marked(page)) === 1, "não abriu: a cena do chat é a mesma");

// 3. Abriu: a cena sai, o aviso entra e os quadros chegam em ordem.
await button(page, OPEN).click();
await page.evaluate(() => globalThis.__hunt.answer(true));
await page.getByText(NOTICE).waitFor({ timeout: 5000 });
expect((await canvases(page)) === 0, "aberta: a cena do chat sai");
await page.waitForTimeout(3500);
const got = await page.evaluate(() => globalThis.__hunt.got);
expect(got.length >= 3, `aberta: quadros chegando (${got.length})`);
expect(
  got.every((g, i) => g.v === 1 && (i === 0 || g.seq === got[i - 1].seq + 1)),
  "quadros numerados em ordem",
);
expect(
  got.every((g) => g.run?.members?.length > 0 && typeof g.me === "string"),
  "corrida e jogador em todo quadro",
);
expect(
  got.some((g) => g.frame?.e?.length > 0),
  "eventos da luta vão junto",
);

// 4. Fechar pelo botão, e pelo X da janela do jogo: a cena volta e o envio para.
await button(page, BACK).click();
await page.locator("canvas").first().waitFor({ timeout: 15_000 });
expect((await canvases(page)) === 1, "fechada pelo botão: a cena volta");
expect(
  (await page.evaluate(() => globalThis.__hunt.closes)) === 1,
  "fechada pelo botão: o jogo recebe o pedido de fechar",
);
await button(page, OPEN).click();
await page.evaluate(() => globalThis.__hunt.answer(true));
await page.getByText(NOTICE).waitFor({ timeout: 5000 });
await page.evaluate(() => {
  for (const fn of [...globalThis.__hunt.fns]) fn("closed");
});
await page.locator("canvas").first().waitFor({ timeout: 15_000 });
const before = await page.evaluate(() => globalThis.__hunt.got.length);
await page.waitForTimeout(1500);
expect((await canvases(page)) === 1, "fechada pelo X: a cena volta");
expect(
  (await page.evaluate(() => globalThis.__hunt.got.length)) === before,
  "fechada pelo X: nada mais é enviado",
);

// 5. Sair da corrida com a janela aberta: o jogo fecha junto.
await button(page, OPEN).click();
await page.evaluate(() => globalThis.__hunt.answer(true));
await page.getByText(NOTICE).waitFor({ timeout: 5000 });
const closes = await page.evaluate(() => globalThis.__hunt.closes);
await page.evaluate(() => {
  globalThis.location.hash = "s=ficha";
});
await page.waitForTimeout(1000);
expect(
  (await page.evaluate(() => globalThis.__hunt.closes)) === closes + 1,
  "saiu da corrida: o jogo fecha",
);
expect(
  page.errors.length === 0,
  `sem erro na página ${page.errors.join(" | ")}`,
);

await browser.close();
if (failures.length > 0) {
  console.log(`FALHOU (${failures.length})`);
  process.exit(1);
}
