// The local search index: a SQLite file of its own beside the store's database, never synced and never backed up,
// rebuilt from the store and the sources whenever it is lost. It holds each document's text in an FTS5 table, the text
// cut into overlapping pieces, and a vector for each piece from the embedder in use, tagged with that embedder and
// model. Only what changed is indexed again, by a hash of its text; embedding runs in batches, waits while a reply is
// written, and makes no call when nothing is new. Each pass notes the documents it wrote and embedded, for the
// maintenance jobs that make links from what changed.
//
// The index is a derived cache rather than a store feature, so it is reached with SQL of its own, which FTS5 and
// vector blobs need, rather than through Drizzle.

// ── Imports ──────────────────────────────────────────────────────────────────

import { PlainFailure } from "@x-tech-laboratories/x-app/endpoints";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";
import { chunk_text, text_hash } from "@x-tech-laboratories/x-app/text_index";

import { plugins_setting } from "../collectors/collector.ts";
import { open_plugin_host } from "../collectors/host.ts";
import { declarations } from "../declared/current.ts";
import { embedder_setting } from "../embedders/embedder.ts";
import { read_setting } from "../settings.ts";
import { host as current_host, use_host } from "../host.ts";
import { read_documents, type SourceDocument } from "./documents.ts";
import { index_host, meta_of, note_changed, set_meta } from "./index_tables.ts";
import { embed_pending } from "./embedding.ts";

// ── Host ─────────────────────────────────────────────────────────────────────

export interface IndexHost {
  // The store's database, and the index's own.
  database: () => SqlDatabase;
  index: () => SqlDatabase;
}

// What one pass did, as the rules and similarity read it: the documents written because their text changed, whether
// every document was, and the documents given vectors, with the embedder that made them.
export interface IndexPass {
  written: string[];
  all: boolean;
  embedded: string[];
  embedder: { id: string; model: string } | null;
}

// ── Indexing ─────────────────────────────────────────────────────────────────

interface IndexedRow {
  key: string;
  content: string;
  context_ids: string;
  sources: string;
  source_hash: string;
  text_hash: string;
}

// The text a document is searched and embedded by: its title, what the store says of it, and its app's text.
function full_text(document: SourceDocument, content: string): string {
  return [document.title, document.body, content].filter((part) => part.trim()).join("\n");
}

function remove_document(index: SqlDatabase, key: string): void {
  index.prepare("DELETE FROM docs WHERE key = ?").run(key);
  index.prepare("DELETE FROM docs_text WHERE key = ?").run(key);
  index.prepare("DELETE FROM chunks WHERE key = ?").run(key);
  index.prepare("DELETE FROM vectors WHERE key = ?").run(key);
}

function write_document(index: SqlDatabase, document: SourceDocument, content: string, hash: string): void {
  remove_document(index, document.key);
  index
    .prepare("INSERT INTO docs (key, kind, ref_id, collector, title, body, content, context_ids, sources, source_hash, text_hash, indexed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(document.key, document.kind, document.ref_id, document.collector, document.title, document.body, content, JSON.stringify(document.context_ids), JSON.stringify(document.sources), document.source_hash, hash, new Date().toISOString());
  index.prepare("INSERT INTO docs_text (key, title, body) VALUES (?, ?, ?)").run(document.key, document.title, [document.body, content].filter((part) => part.trim()).join("\n"));
  const insert = index.prepare("INSERT INTO chunks (key, seq, text) VALUES (?, ?, ?)");
  chunk_text(full_text(document, content)).forEach((text, seq) => insert.run(document.key, seq, text));
}

// Each item's text from its app, by item key, for the items whose app said something new of them; a collector that
// cannot give text, or fails, leaves its items' text as it was.
async function read_contents(database: SqlDatabase, wanted: SourceDocument[], problems: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (wanted.length === 0) return found;
  const collectors = (await open_plugin_host(database)).providers("collector");
  for (const { id, value } of collectors) {
    const own = wanted.filter((document) => document.collector === id);
    if (!value.content || own.length === 0) continue;
    try {
      const texts = await value.content(own.map((document) => document.source_id));
      for (const document of own) found.set(document.key, texts[document.source_id] ?? "");
    } catch (error) {
      problems.push(`${value.label}: ${(error as Error).message}`);
    }
  }
  return found;
}

// Brings the index in step with the store: new and changed documents written, gone ones removed, unchanged ones left
// alone. Gives back how many were written and removed.
// At most `most_texts` items' text is read from their apps in one go; the rest wait, unwritten, for a later pass.
export async function sync_documents(database: SqlDatabase, index: SqlDatabase, problems: string[] = [], most_texts = Infinity): Promise<{ written: number; removed: number; written_keys: string[]; was_empty: boolean; waiting: number }> {
  const documents = read_documents(database);
  const indexed = new Map((index.prepare("SELECT key, content, context_ids, sources, source_hash, text_hash FROM docs").all() as unknown as IndexedRow[]).map((row) => [row.key, row]));
  const all_needing_text = documents.filter((document) => document.kind === "item" && indexed.get(document.key)?.source_hash !== document.source_hash);
  const needs_text = all_needing_text.slice(0, Math.max(0, most_texts));
  const later = new Set(all_needing_text.slice(needs_text.length).map((document) => document.key));
  const contents = await read_contents(database, needs_text, problems);
  const written_keys: string[] = [];
  index.exec("BEGIN");
  try {
    for (const document of documents) {
      if (later.has(document.key)) continue;
      const was = indexed.get(document.key);
      const content = contents.get(document.key) ?? was?.content ?? "";
      const hash = text_hash(full_text(document, content));
      const places = JSON.stringify(document.context_ids);
      if (was?.text_hash === hash) {
        if (was.context_ids !== places) index.prepare("UPDATE docs SET context_ids = ? WHERE key = ?").run(places, document.key);
        if (was.sources !== JSON.stringify(document.sources)) index.prepare("UPDATE docs SET sources = ? WHERE key = ?").run(JSON.stringify(document.sources), document.key);
        if (was.source_hash !== document.source_hash) index.prepare("UPDATE docs SET source_hash = ? WHERE key = ?").run(document.source_hash, document.key);
        continue;
      }
      write_document(index, document, content, hash);
      written_keys.push(document.key);
    }
    const present = new Set(documents.map((document) => document.key));
    const gone = [...indexed.keys()].filter((key) => !present.has(key));
    for (const key of gone) remove_document(index, key);
    // A document written or gone may change the rules' links, from it or to it.
    note_changed(index, "rules", [...written_keys, ...gone]);
    index.exec("COMMIT");
    return { written: written_keys.length, removed: gone.length, written_keys, was_empty: indexed.size === 0, waiting: later.size };
  } catch (error) {
    index.exec("ROLLBACK");
    throw error;
  }
}

// How many documents the index is out of step with the store on, new, changed or gone, read from the store alone
// with no call to any app; an item whose app said something new counts, its text still to be read.
export function count_out_of_step(database: SqlDatabase, index: SqlDatabase): number {
  const documents = read_documents(database);
  const indexed = new Map((index.prepare("SELECT key, content, context_ids, sources, source_hash, text_hash FROM docs").all() as unknown as IndexedRow[]).map((row) => [row.key, row]));
  let count = 0;
  for (const document of documents) {
    const was = indexed.get(document.key);
    if (!was || was.source_hash !== document.source_hash || was.text_hash !== text_hash(full_text(document, was.content)) || was.context_ids !== JSON.stringify(document.context_ids) || was.sources !== JSON.stringify(document.sources)) count++;
  }
  const present = new Set(documents.map((document) => document.key));
  for (const key of indexed.keys()) if (!present.has(key)) count++;
  return count;
}

// ── Running ──────────────────────────────────────────────────────────────────

let stopping = new AbortController();
let working = false;
let again = false;
let running: Promise<void> = Promise.resolve();

// Whether a pass is going now.
export function is_indexing(): boolean {
  return working;
}
// Ends the pass in hand early, when the embedder's settings changed under it.
let pass_stop = new AbortController();
let pass_settings = "";

// What the embedder in use is and how it is set up, to tell when that changed.
function embedder_settings(database: SqlDatabase): string {
  const declared = declarations();
  return JSON.stringify([declared.embedder ?? read_setting(database, embedder_setting) ?? "", read_setting(database, plugins_setting) ?? {}, declared.plugins]);
}

// What one pass does beyond bringing the documents in step: embed what waits (unless told not to, as after a write,
// when the maintenance job embeds within its budget), and read at most so many items' text from their apps.
export interface PassOptions {
  embed?: boolean;
  most_texts?: number;
}

// A pass after a write reads at most this many items' text; the maintenance job reads the rest within its budget.
export const texts_after_write = 50;

// Indexes what changed and embeds what waits, once; a call while one runs makes it go round once more. An error is
// shown until a later attempt gets past where it failed or the embedder's settings change, then cleared at once.
export function index_now(options: PassOptions = {}): Promise<void> {
  if (working) {
    again = true;
    return running;
  }
  const host = index_host();
  working = true;
  running = (async () => {
    try {
      do {
        again = false;
        pass_stop = new AbortController();
        pass_settings = embedder_settings(host.database());
        const signal = AbortSignal.any([stopping.signal, pass_stop.signal]);
        const problems: string[] = [];
        const details: string[] = [];
        const record = () => {
          set_meta(host.index(), "last_error", problems.join(" "));
          set_meta(host.index(), "last_error_detail", details.join("\n"));
        };
        // A batch embedded shows the embedder answers again, so only this pass's own problems stay.
        const embedded_batch = () => {
          if (meta_of(host.index(), "last_error") !== problems.join(" ")) record();
        };
        try {
          await sync_documents(host.database(), host.index(), problems, options.most_texts);
          if (options.embed !== false) await embed_pending(host.database(), host.index(), signal, 250, new Set(), embedded_batch);
        } catch (error) {
          // A pass ended because the embedder's settings changed says nothing of the new settings.
          if (!pass_stop.signal.aborted) {
            problems.push((error as Error).message);
            if (error instanceof PlainFailure && error.detail) details.push(error.detail);
          }
        }
        if (pass_stop.signal.aborted && !stopping.signal.aborted) again = true;
        set_meta(host.index(), "last_indexed_at", new Date().toISOString());
        if (!pass_stop.signal.aborted || problems.length > 0) record();
      } while (again && !stopping.signal.aborted);
    } finally {
      working = false;
    }
  })();
  return running;
}

// Throws away everything indexed and starts again from the store and the sources, in the background.
export function clear_and_reindex(): void {
  const { index } = index_host();
  for (const table of ["docs", "docs_text", "chunks", "vectors"]) index().exec(`DELETE FROM ${table}`);
  set_meta(index(), "last_error", "");
  set_meta(index(), "last_error_detail", "");
  void index_now();
}

let poke_timer: ReturnType<typeof setTimeout> | undefined;

// Asks for an index pass soon, after a write; several close together make one. A change to the embedder's settings
// ends the embedding in hand, so the next pass tries the new settings, and clears the last problem, which was the old ones'.
export function poke_index(delay_ms = 1500): void {
  const current = current_host().index;
  if (!current) return;
  const settings = embedder_settings(current.database());
  if (settings !== pass_settings) {
    if (working) pass_stop.abort();
    else pass_settings = settings;
    set_meta(current.index(), "last_error", "");
    set_meta(current.index(), "last_error_detail", "");
  }
  clearTimeout(poke_timer);
  // The index may have been let go of meanwhile, as a test or a stopping host does.
  poke_timer = setTimeout(() => {
    if (current_host().index) void index_now({ embed: false, most_texts: texts_after_write }).catch((error: unknown) => console.warn("index:", error));
  }, delay_ms);
}

// Indexes the store at start, embedding nothing; the maintenance jobs keep it up from then on, catching changes that
// came by sync, and a write asks for a pass of its own. stop() ends the work in hand.
export function keep_indexing(host: IndexHost): { stop: () => Promise<void> } {
  use_host({ index: host });
  void index_now({ embed: false, most_texts: texts_after_write }).catch((error: unknown) => console.warn("index:", error));
  return {
    stop: async () => {
      clearTimeout(poke_timer);
      stopping.abort();
      await running;
      use_host({ index: null });
      // A later start runs anew.
      stopping = new AbortController();
    },
  };
}

// For tests: waits for the pass in hand and any asked for since.
export async function settle_index(): Promise<void> {
  clearTimeout(poke_timer);
  while (working) await running;
}
