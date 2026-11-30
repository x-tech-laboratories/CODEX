// The search index's own tables: its documents, pieces and vectors, the documents each job has yet to look at, and its notes to itself.

// ── Imports ──────────────────────────────────────────────────────────────────

import { migrate, type MigrationStep, type SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { host_part } from "../host.ts";
import type { IndexHost } from "./indexer.ts";

// ── Schema ───────────────────────────────────────────────────────────────────

const schema: MigrationStep[] = [
  [
    `CREATE TABLE docs (
      key TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      ref_id TEXT NOT NULL,
      collector TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      context_ids TEXT NOT NULL DEFAULT '[]',
      source_hash TEXT NOT NULL DEFAULT '',
      text_hash TEXT NOT NULL,
      indexed_at TEXT NOT NULL
    )`,
    `CREATE VIRTUAL TABLE docs_text USING fts5(key UNINDEXED, title, body, tokenize = 'unicode61 remove_diacritics 2')`,
    `CREATE TABLE chunks (key TEXT NOT NULL, seq INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY (key, seq))`,
    `CREATE TABLE vectors (key TEXT NOT NULL, seq INTEGER NOT NULL, embedder TEXT NOT NULL, model TEXT NOT NULL, vector BLOB NOT NULL, PRIMARY KEY (key, seq))`,
    `CREATE TABLE meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  ],
  // The sources whose content each document carries, as a JSON list of collector ids.
  [`ALTER TABLE docs ADD COLUMN sources TEXT NOT NULL DEFAULT '["*"]'`, `UPDATE docs SET sources = json_array(collector) WHERE collector != ''`, `UPDATE docs SET sources = '[]' WHERE kind = 'context'`],
  // The documents written or embedded since a maintenance job last looked, by job: "rules" and "similarity".
  [`CREATE TABLE changed (job TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (job, key))`],
  // The jobs that read what changed, links from rules and similar items, are gone, and the table with them.
  [`DROP TABLE changed`],
];

// Brings an index file up to date; run once each time it opens.
export function open_index(index: SqlDatabase): void {
  migrate(index, schema, { owner: "index" });
}

// ── Host ─────────────────────────────────────────────────────────────────────

export function index_host(): IndexHost {
  return host_part("index", "The search index runs");
}

// ── Meta ─────────────────────────────────────────────────────────────────────

export function meta_of(index: SqlDatabase, name: string): string {
  return (index.prepare("SELECT value FROM meta WHERE name = ?").get(name) as { value: string } | undefined)?.value ?? "";
}

export function set_meta(index: SqlDatabase, name: string, value: string): void {
  index.prepare("INSERT INTO meta (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value").run(name, value);
}
