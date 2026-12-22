import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import { NewsItem, type NewsWire, NEWS_MAX_ITEMS } from "@muchat/space-core";

import type { Log } from "../log.ts";

/**
 * Fonte do quadro de avisos (22/12/2026, no lugar do Outline): uma pasta de `.md`, um arquivo por
 * nota, versionada no repo `muchat` (`novidades/`) e montada só para leitura no contêiner
 * (`SPACE_NEWS_DIR`). Nota nova é commit no `muchat`: o arquivo troca por baixo do servidor e o
 * quadro a mostra quando o cache vence, sem reiniciar o Espaço.
 *
 * Cada arquivo se chama `AAAA-MM-DD-<assunto>.md` e começa por um cabeçalho com `id`, `title` e
 * `publishedAt`. Sem `publishedAt` é rascunho: fica fora do quadro. Arquivo quebrado é avisado no
 * log e pulado, sem derrubar as outras notas.
 */
export interface NewsSource {
  get(): Promise<NewsWire>;
}

export interface MarkdownNewsOptions {
  dir: string;
  log: Log;
  now?: () => number;
  /** Por quanto tempo servir a última leitura (todo mundo lê a mesma coisa). */
  ttlMs?: number;
  /** Teto de bytes de cada arquivo. */
  maxBytes?: number;
  /** Quantos arquivos ler, no máximo (os de nome mais novo), antes de ficar com `NEWS_MAX_ITEMS`. */
  scanMax?: number;
}

/** O README da pasta e qualquer outro arquivo ficam de fora. */
const NOTE_FILE = /^\d{4}-\d{2}-\d{2}-[a-z0-9-]{1,120}\.md$/;
const HEADER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/;
const ZONED_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

export class MarkdownNews implements NewsSource {
  private readonly dir: string;
  private readonly log: Log;
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly maxBytes: number;
  private readonly scanMax: number;
  private cache: { wire: NewsWire; at: number } | null = null;
  private inflight: Promise<NewsWire> | null = null;

  constructor(opts: MarkdownNewsOptions) {
    this.dir = opts.dir;
    this.log = opts.log;
    this.now = opts.now ?? Date.now;
    this.ttlMs = opts.ttlMs ?? 60_000;
    this.maxBytes = opts.maxBytes ?? 1_000_000;
    this.scanMax = Math.max(NEWS_MAX_ITEMS, opts.scanMax ?? 100);
  }

  /** O quadro: do cache enquanto fresco; senão relê a pasta (uma leitura por vez para todo mundo). */
  async get(): Promise<NewsWire> {
    if (this.cache && this.now() - this.cache.at < this.ttlMs) return this.cache.wire;
    this.inflight ??= this.refresh().finally(() => {
      this.inflight = null;
    });
    try {
      return await this.inflight;
    } catch (err) {
      if (!this.cache) throw err;
      this.log.warn("news: folder unavailable, serving stale", {
        age_s: Math.round((this.now() - this.cache.at) / 1000),
        err: String(err),
      });
      return this.cache.wire;
    }
  }

  private async refresh(): Promise<NewsWire> {
    const files = (await readdir(this.dir))
      .filter((f) => NOTE_FILE.test(f))
      .sort()
      .reverse()
      .slice(0, this.scanMax);
    const notes = await Promise.all(files.map((f) => this.note(f)));
    const items = notes
      .filter((n): n is NewsItem => n !== null)
      .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
      .slice(0, NEWS_MAX_ITEMS);
    // O `url` era o "Abrir no Outline"; o campo fica no contrato para o cliente que já está aberto.
    const wire: NewsWire = { items, url: null };
    this.cache = { wire, at: this.now() };
    this.log.info("news: refreshed", { items: items.length, files: files.length });
    return wire;
  }

  private async note(file: string): Promise<NewsItem | null> {
    try {
      const path = join(this.dir, file);
      const info = await stat(path);
      if (!info.isFile()) throw new Error("não é um arquivo");
      if (info.size > this.maxBytes) throw new Error("arquivo grande demais");
      return parseNote(await readFile(path, "utf8"));
    } catch (err) {
      this.log.warn("news: note skipped", { file, err: String(err) });
      return null;
    }
  }
}

/** Uma nota a partir do texto do arquivo; `null` é rascunho (sem `publishedAt`). Erro = arquivo quebrado. */
export function parseNote(raw: string): NewsItem | null {
  const header = HEADER.exec(raw);
  if (!header) throw new Error("sem cabeçalho");
  const fields = new Map<string, string>();
  for (const line of header[1]!.split(/\r?\n/)) {
    const m = /^([A-Za-z]+):\s*(.*?)\s*$/.exec(line);
    if (!m) throw new Error(`linha inválida no cabeçalho: ${line.slice(0, 80)}`);
    fields.set(m[1]!, unquote(m[2]!));
  }
  const publishedAt = fields.get("publishedAt");
  if (!publishedAt) return null;
  if (!ZONED_ISO.test(publishedAt) || Number.isNaN(Date.parse(publishedAt))) {
    throw new Error("publishedAt precisa ser data e hora com fuso");
  }
  return NewsItem.parse({
    id: fields.get("id"),
    title: fields.get("title"),
    publishedAt,
    markdown: raw.slice(header[0].length).trim(),
  });
}

/** Valor entre aspas duplas segue as regras de JSON (o `:` e as aspas do título passam). */
function unquote(value: string): string {
  if (!value.startsWith('"')) return value;
  const parsed: unknown = JSON.parse(value);
  if (typeof parsed !== "string") throw new Error("valor inválido no cabeçalho");
  return parsed;
}

/** O quadro fixo do servidor de desenvolvimento: duas notas curtas. */
export class StaticNews implements NewsSource {
  private readonly wire: NewsWire;
  constructor(wire: NewsWire) {
    this.wire = wire;
  }
  async get(): Promise<NewsWire> {
    return this.wire;
  }
}
