import assert from "node:assert/strict";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { NEWS_MAX_ITEMS, NewsWire } from "@muchat/space-core";

import { type Log, silentLog } from "../log.ts";
import { MarkdownNews, parseNote } from "./markdown.ts";

function note(id: string, publishedAt: string | null, body = `corpo de ${id}`, title = `Nota ${id}`): string {
  const head = ["---", `id: ${id}`, `title: ${JSON.stringify(title)}`];
  if (publishedAt) head.push(`publishedAt: ${publishedAt}`);
  return [...head, "---", "", body, ""].join("\n");
}

describe("quadro de avisos: pasta de .md", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "novidades-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));
  const put = (file: string, text: string) => writeFile(join(dir, file), text);

  it("da mais nova para a mais velha pela publicação, no contrato do cliente", async () => {
    await put("2026-11-25-start.md", note("a", "2026-11-25T18:00:00.000Z"));
    // Mesmo dia no nome: quem decide é a hora.
    await put("2026-11-26-zebra.md", note("b", "2026-11-26T10:00:00.000Z"));
    await put("2026-11-26-abelha.md", note("c", "2026-11-26T20:00:00.000Z"));
    const wire = await new MarkdownNews({ dir, log: silentLog }).get();
    assert.deepEqual(wire.items.map((i) => i.id), ["c", "b", "a"]);
    assert.equal(wire.items[0]!.markdown, "corpo de c");
    assert.equal(wire.url, null);
    assert.ok(NewsWire.safeParse(wire).success);
  });

  it("rascunho e arquivo que não é nota ficam de fora; nota quebrada não derruba as outras", async () => {
    const skipped: unknown[] = [];
    const log: Log = { ...silentLog, warn: (_msg: string, extra?: Record<string, unknown>) => void skipped.push(extra?.file) };
    await put("2026-11-25-boa.md", note("boa", "2026-11-25T18:00:00.000Z"));
    await put("2026-11-26-rascunho.md", note("rascunho", null));
    await put("2026-11-27-sem-cabecalho.md", "só texto");
    await put("2026-11-28-sem-fuso.md", note("sem-fuso", "2026-11-28T18:00:00"));
    await put("2026-11-29-grande.md", note("grande", "2026-11-29T18:00:00.000Z", "x".repeat(3_000)));
    await put("README.md", note("readme", "2026-11-30T18:00:00.000Z"));
    const wire = await new MarkdownNews({ dir, log, maxBytes: 2_000 }).get();
    assert.deepEqual(wire.items.map((i) => i.id), ["boa"]);
    assert.deepEqual(skipped.sort(), [
      "2026-11-27-sem-cabecalho.md",
      "2026-11-28-sem-fuso.md",
      "2026-11-29-grande.md",
    ]);
  });

  it("passou do teto, ficam as mais novas", async () => {
    for (let i = 0; i < NEWS_MAX_ITEMS + 5; i += 1) {
      const day = String(i + 1).padStart(2, "0");
      await put(`2026-10-${day}-n.md`, note(`n${day}`, `2026-10-${day}T12:00:00.000Z`));
    }
    const { items } = await new MarkdownNews({ dir, log: silentLog }).get();
    assert.equal(items.length, NEWS_MAX_ITEMS);
    assert.equal(items[0]!.id, `n${NEWS_MAX_ITEMS + 5}`);
    assert.equal(items.at(-1)!.id, "n06");
  });

  it("nota nova aparece quando o cache vence, e leituras juntas são uma só", async () => {
    let now = 0;
    let reads = 0;
    const log: Log = { ...silentLog, info: () => void (reads += 1) };
    const news = new MarkdownNews({ dir, log, now: () => now, ttlMs: 1_000 });
    await put("2026-11-25-a.md", note("a", "2026-11-25T18:00:00.000Z"));
    await Promise.all([news.get(), news.get(), news.get()]);
    assert.equal(reads, 1);
    await put("2026-11-26-b.md", note("b", "2026-11-26T18:00:00.000Z"));
    now = 999;
    assert.equal((await news.get()).items.length, 1);
    now = 1_000;
    assert.deepEqual((await news.get()).items.map((i) => i.id), ["b", "a"]);
  });

  it("pasta sumiu: serve a última leitura; sem nenhuma, dá erro (503 no gateway)", async () => {
    let now = 0;
    const news = new MarkdownNews({ dir, log: silentLog, now: () => now, ttlMs: 1_000 });
    await put("2026-11-25-a.md", note("a", "2026-11-25T18:00:00.000Z"));
    await news.get();
    const away = `${dir}-fora`;
    await rename(dir, away);
    try {
      now = 5_000;
      assert.deepEqual((await news.get()).items.map((i) => i.id), ["a"]);
      await assert.rejects(new MarkdownNews({ dir, log: silentLog }).get());
    } finally {
      await rename(away, dir);
    }
  });

  it("cabeçalho: aspas e dois-pontos no título, e quebra de linha do Windows", () => {
    const title = 'Ferreiro: a "Pedra" de Proteção';
    const raw = note("x", "2026-11-27T12:00:00-03:00", "um\n\n| a | b |\n|---|---|", title);
    assert.equal(parseNote(raw)!.title, title);
    const crlf = parseNote(raw.replaceAll("\n", "\r\n"))!;
    assert.equal(crlf.title, title);
    assert.ok(crlf.markdown.startsWith("um"));
    assert.throws(() => parseNote(raw.replace("id: x\n", "")));
  });
});
