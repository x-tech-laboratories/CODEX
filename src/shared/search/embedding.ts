// Embedding the index's pieces with the embedder in use, never sending a hosted one what its source may not reach, and the index's state.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";
import { to_blob, unit } from "@x-tech-laboratories/x-app/text_index";

import { open_plugin_host } from "../collectors/host.ts";
import { is_replying } from "../conversations/activity.ts";
import { declarations } from "../declared/current.ts";
import { embedder_setting, type Embedder } from "../embedders/embedder.ts";
import { is_hosted } from "../engines/engine.ts";
import { may_send, open_screen } from "../privacy/screen.ts";
import { read_setting } from "../settings.ts";
import type { IndexedEmbedder, IndexState } from "./model.ts";
import { meta_of, note_changed } from "./index_tables.ts";
import { is_indexing } from "./indexer.ts";

// ── Embedding ────────────────────────────────────────────────────────────────

export const embed_batch_size = 16;

export interface FoundEmbedder {
  id: string;
  embedder: Embedder;
}

// The embedder this computer's configuration declares, else the one the settings name, or why there is none; null with
// no problem when none is chosen.
export async function find_embedder(database: SqlDatabase): Promise<{ found: FoundEmbedder | null; problem: string }> {
  const chosen = declarations().embedder ?? String(read_setting(database, embedder_setting) ?? "");
  if (!chosen) return { found: null, problem: "" };
  const provided = (await open_plugin_host(database)).providers("embedder").find((each) => each.id === chosen);
  return provided ? { found: { id: provided.id, embedder: provided.value }, problem: "" } : { found: null, problem: `The ${chosen} embedder is not running; turn its plugin on under Settings → Index.` };
}

export function describe_embedder({ id, embedder }: FoundEmbedder): IndexedEmbedder {
  return { id, label: embedder.label, model: embedder.model(), dimensions: embedder.dimensions(), is_local: !is_hosted(embedder) };
}

// The sources whose content a hosted embedder may not be sent, items' and answers' alike; none for a local one.
async function withheld_collectors(database: SqlDatabase, index: SqlDatabase, embedder: Embedder): Promise<string[]> {
  if (!is_hosted(embedder)) return [];
  const screen = await open_screen(database, true);
  const sources = (index.prepare("SELECT DISTINCT s.value AS source FROM docs d, json_each(d.sources) s").all() as { source: string }[]).map((row) => row.source);
  return sources.filter((source) => !may_send(screen, source));
}

// A condition on a document that holds none of the sources given.
function holds_none(values: string[]): string {
  return values.length === 0 ? "1" : `NOT EXISTS (SELECT 1 FROM json_each(d.sources) s WHERE s.value IN (${values.map(() => "?").join(", ")}))`;
}

// Pieces still without a vector from this embedder and model, but those it may not be sent.
function pending_query(index: SqlDatabase, withheld: string[], limit: number): { key: string; seq: number; text: string }[] {
  return index
    .prepare(
      `SELECT c.key, c.seq, c.text FROM chunks c JOIN docs d ON d.key = c.key
       LEFT JOIN vectors v ON v.key = c.key AND v.seq = c.seq
       WHERE v.key IS NULL AND ${holds_none(withheld)} ORDER BY c.key, c.seq LIMIT ?`,
    )
    .all(...withheld, limit) as { key: string; seq: number; text: string }[];
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Waits while a reply is being written, so the model answering is not kept waiting by the embedder.
async function yield_to_replies(signal: AbortSignal, wait_ms: number): Promise<void> {
  while (is_replying() && !signal.aborted) await pause(wait_ms);
}

// Embeds every piece that has no vector from the embedder in use, in batches; vectors from any other embedder or
// model are let go first, so changing either embeds everything again. Gives back how many pieces were embedded.
// At most `most` pieces are embedded in one go; the rest wait for a later pass. Each item given vectors is noted for
// the similarity job.
export async function embed_pending(database: SqlDatabase, index: SqlDatabase, signal: AbortSignal, wait_ms = 250, embedded_keys: Set<string> = new Set(), on_batch?: () => void, most = Infinity): Promise<number> {
  const { found } = await find_embedder(database);
  if (!found) return 0;
  const { id, embedder } = found;
  const model = embedder.model();
  index.prepare("DELETE FROM vectors WHERE embedder != ? OR model != ?").run(id, model);
  const withheld = await withheld_collectors(database, index, embedder);
  let embedded = 0;
  while (!signal.aborted && embedded < most) {
    const batch = pending_query(index, withheld, Math.min(embed_batch_size, most - embedded));
    if (batch.length === 0) break;
    await yield_to_replies(signal, wait_ms);
    if (signal.aborted) break;
    const vectors = await embedder.embed(
      batch.map((piece) => piece.text),
      signal,
    );
    const insert = index.prepare("INSERT OR REPLACE INTO vectors (key, seq, embedder, model, vector) VALUES (?, ?, ?, ?, ?)");
    batch.forEach((piece, at) => {
      insert.run(piece.key, piece.seq, id, model, to_blob(unit(vectors[at]!)));
      embedded_keys.add(piece.key);
    });
    note_changed(index, "similarity", batch.map((piece) => piece.key).filter((key) => key.startsWith("item:")));
    embedded += batch.length;
    on_batch?.();
  }
  return embedded;
}

// How many pieces wait for a vector from the embedder in use, leaving out those it may not be sent; 0 with no embedder.
export async function count_unembedded(database: SqlDatabase, index: SqlDatabase): Promise<number> {
  const { found } = await find_embedder(database);
  if (!found) return 0;
  const withheld = await withheld_collectors(database, index, found.embedder);
  const row = index
    .prepare(
      `SELECT COUNT(*) AS total FROM chunks c JOIN docs d ON d.key = c.key
       LEFT JOIN vectors v ON v.key = c.key AND v.seq = c.seq AND v.embedder = ? AND v.model = ?
       WHERE v.key IS NULL AND ${holds_none(withheld)}`,
    )
    .get(found.id, found.embedder.model(), ...withheld) as { total: number };
  return row.total;
}

// ── State ────────────────────────────────────────────────────────────────────

export async function index_state(database: SqlDatabase, index: SqlDatabase): Promise<IndexState> {
  const count = (sql: string, ...args: string[]) => (index.prepare(sql).get(...args) as { total: number }).total;
  const { found, problem } = await find_embedder(database);
  const withheld = found ? await withheld_collectors(database, index, found.embedder) : [];
  const chunks = count("SELECT COUNT(*) AS total FROM chunks");
  const withheld_chunks = withheld.length === 0 ? 0 : count(`SELECT COUNT(*) AS total FROM chunks c JOIN docs d ON d.key = c.key WHERE NOT ${holds_none(withheld)}`, ...withheld);
  const embedded = found ? count("SELECT COUNT(*) AS total FROM vectors WHERE embedder = ? AND model = ?", found.id, found.embedder.model()) : 0;
  return {
    items: count("SELECT COUNT(*) AS total FROM docs WHERE kind = 'item'"),
    contexts: count("SELECT COUNT(*) AS total FROM docs WHERE kind = 'context'"),
    messages: count("SELECT COUNT(*) AS total FROM docs WHERE kind = 'message'"),
    chunks,
    embedded,
    pending: found ? Math.max(0, chunks - withheld_chunks - embedded) : 0,
    withheld: withheld_chunks,
    embedder: found ? describe_embedder(found) : null,
    embedder_problem: problem,
    embedders: (await open_plugin_host(database)).providers("embedder").map(({ id, value }) => ({ id, label: value.label })),
    is_working: is_indexing(),
    last_indexed_at: meta_of(index, "last_indexed_at"),
    last_error: meta_of(index, "last_error"),
    last_error_detail: meta_of(index, "last_error_detail"),
  };
}
