// Every change to a context, its name, notes and the items it holds, to the graph's entities and links, to the
// entries with their links and references, to the blueprints, to the jobs and to the guidance kept in settings, kept
// as versions through X-App history: any version can be restored, and a deleted item brought back. The versions sync.

// ── Imports ──────────────────────────────────────────────────────────────────

import { create_history, type History, type HistoryWatch, type Version, type VersionKind } from "@x-tech-laboratories/x-app/history";
import { read_setting, write_setting } from "@x-tech-laboratories/x-app/settings";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { id_of, text } from "../api_schemas.ts";
import { define_feature } from "../feature.ts";
import { blueprint_history } from "../blueprints/history.ts";
import { context_type, global_context_id } from "../contexts/model.ts";
import { entry_history, with_kept_attributes } from "../entries/history.ts";
import { attributes_json, parse_attributes } from "../entries/records.ts";
import { entity_history, link_ends_exist, link_history } from "../graph/history.ts";
import { guidance_history } from "../guidance/history.ts";
import { insert_row } from "../rows.ts";

// ── Snapshots ────────────────────────────────────────────────────────────────

// An item's rows by table, such as a context's row with its memberships.
export type Snapshot = Record<string, Record<string, unknown>[]>;

// One table of an item: its rows whose column holds the item's id, or a value from the rows of an earlier level.
interface Level {
  table: string;
  column: string;
  from?: { level: number; column: string };
}

function read_levels(database: SqlDatabase, levels: Level[], item_id: string): Record<string, unknown>[][] {
  const found: Record<string, unknown>[][] = [];
  for (const level of levels) {
    const values = level.from ? found[level.from.level]!.map((row) => row[level.from!.column]) : [item_id];
    const rows = values.length
      ? (database.prepare(`SELECT * FROM ${level.table} WHERE ${level.column} IN (${values.map(() => "?").join(", ")}) ORDER BY rowid`).all(...(values as string[])) as Record<string, unknown>[])
      : [];
    found.push(rows.map((row) => ({ ...row })));
  }
  return found;
}

function read_snapshot(database: SqlDatabase, levels: Level[], item_id: string): Snapshot | null {
  const found = read_levels(database, levels, item_id);
  if (found.every((rows) => rows.length === 0)) return null;
  return Object.fromEntries(levels.map((level, index) => [level.table, found[index]!]));
}

// Puts an item's rows back as the snapshot has them: its rows now go, children first, and the snapshot's go in.
function apply_snapshot(database: SqlDatabase, levels: Level[], item_id: string, snapshot: Snapshot): void {
  const current = read_levels(database, levels, item_id);
  for (let index = levels.length - 1; index >= 0; index--) {
    const level = levels[index]!;
    const values = level.from ? current[level.from.level]!.map((row) => row[level.from!.column]) : [item_id];
    if (values.length) database.prepare(`DELETE FROM ${level.table} WHERE ${level.column} IN (${values.map(() => "?").join(", ")})`).run(...(values as string[]));
  }
  for (const level of levels) {
    // A version made before a column was dropped puts back only the columns the table still has.
    const existing = new Set((database.prepare(`SELECT name FROM pragma_table_info('${level.table}')`).all() as { name: string }[]).map((column) => column.name));
    for (const row of snapshot[level.table] ?? []) {
      const columns = Object.keys(row).filter((column) => existing.has(column));
      database.prepare(`INSERT INTO ${level.table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(...(columns.map((column) => row[column]) as never[]));
    }
  }
}

// ── Contexts ─────────────────────────────────────────────────────────────────

// A context's versions hold its entry and the attributes History keeps, its memberships and feeds, the links to it,
// entries' and the graph's, and its row as the tree reads it (`contexts`), which readers of History show. Its view and
// card places are left out, so moving a card leaves no version.
const unversioned = ["view", "card_places"];
const context_links = "SELECT * FROM graph_links WHERE (from_kind = 'context' AND from_id = ?) OR (to_kind = 'context' AND to_id = ?) ORDER BY id";

function rows_of(database: SqlDatabase, sql: string, ...values: string[]): Record<string, unknown>[] {
  return (database.prepare(sql).all(...values) as Record<string, unknown>[]).map((row) => ({ ...row }));
}

// A context's attributes split into those History keeps and the view and card places it leaves out.
function split_attributes(json: unknown): { kept: Record<string, unknown>; left_out: Record<string, unknown> } {
  const attributes = parse_attributes(typeof json === "string" ? json : "{}");
  const kept: Record<string, unknown> = {};
  const left_out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(attributes)) (unversioned.includes(key) ? left_out : kept)[key] = value;
  return { kept, left_out };
}

function read_context(database: SqlDatabase, id: string): Snapshot | null {
  const entry = rows_of(database, "SELECT * FROM entries WHERE id = ? AND type = ?", id, context_type);
  if (entry.length === 0) return null;
  return {
    contexts: rows_of(database, "SELECT * FROM context_tree WHERE id = ?", id),
    entries: entry.map((row) => ({ ...row, attributes: attributes_json(split_attributes(row.attributes).kept) })),
    context_items: rows_of(database, "SELECT * FROM context_items WHERE context_id = ? ORDER BY rowid", id),
    context_feeds: rows_of(database, "SELECT * FROM context_feeds WHERE context_id = ? ORDER BY rowid", id),
    entry_links: rows_of(database, "SELECT * FROM entry_links WHERE from_id = ? OR to_id = ? ORDER BY id", id, id),
    graph_links: rows_of(database, context_links, id, id),
  };
}

// The entry rows a version puts back: its own, with attributes kept as rows in older versions folded in, or for a
// version kept before contexts were entries, made from its `contexts` row as they are now.
function context_entry_rows(snapshot: Snapshot): Record<string, unknown>[] {
  if (snapshot.entries) return snapshot.entries.map((row) => with_kept_attributes(row, snapshot.entry_attributes));
  const row = snapshot.contexts?.[0];
  if (!row) return [];
  const id = String(row.id);
  const is_global = id === global_context_id;
  const attributes = { ...(is_global ? {} : { parent_id: row.parent_id ?? global_context_id, archived: Number(row.is_archived) === 1 }), position: Number(row.position ?? 0), notes: String(row.notes ?? "") };
  return [{ id, type: context_type, title: String(row.name ?? ""), body: "", attributes: attributes_json(attributes), status: "accepted", made_by: "user", created_at: row.created_at, changed_at: new Date().toISOString(), is_fixed: is_global ? 1 : 0 }];
}

// Puts a context's entry, attributes, memberships and feeds back, its view and card places as they are now, and each
// of its links that is gone while both its ends exist; a link still there, as the user may have decided it since, is
// left as it is.
function apply_context(database: SqlDatabase, id: string, snapshot: Snapshot): void {
  const now_left_out = split_attributes((database.prepare("SELECT attributes FROM entries WHERE id = ?").get(id) as { attributes: string } | undefined)?.attributes).left_out;
  database.prepare("DELETE FROM context_items WHERE context_id = ?").run(id);
  database.prepare("DELETE FROM context_feeds WHERE context_id = ?").run(id);
  database.prepare("DELETE FROM entries WHERE id = ?").run(id);
  for (const row of context_entry_rows(snapshot)) insert_row(database, "entries", { ...row, attributes: attributes_json({ ...split_attributes(row.attributes).kept, ...now_left_out }) });
  for (const row of snapshot.context_items ?? []) insert_row(database, "context_items", row);
  for (const row of snapshot.context_feeds ?? []) insert_row(database, "context_feeds", row);
  const entry_exists = (entry_id: unknown) => database.prepare("SELECT 1 FROM entries WHERE id = ?").get(String(entry_id)) !== undefined;
  for (const row of snapshot.entry_links ?? []) {
    if (database.prepare("SELECT 1 FROM entry_links WHERE id = ?").get(String(row.id))) continue;
    if (entry_exists(row.from_id) && entry_exists(row.to_id)) insert_row(database, "entry_links", row);
  }
  for (const row of snapshot.graph_links ?? []) {
    if (database.prepare("SELECT 1 FROM graph_links WHERE id = ?").get(String(row.id))) continue;
    if (link_ends_exist(database, row)) insert_row(database, "graph_links", row);
  }
}

// ── Items ────────────────────────────────────────────────────────────────────

// An item kept by levels of tables, or read and put back by its own functions, as the graph's are.
interface ItemKind {
  kind: string;
  label: string;
  item_table: string;
  item_key?: string;
  levels?: Level[];
  read?: (database: SqlDatabase, item_id: string) => Snapshot | null;
  apply?: (database: SqlDatabase, item_id: string, snapshot: Snapshot) => void;
  watches: HistoryWatch[];
  name_of: (snapshot: Snapshot) => string;
  summary: (snapshot: Snapshot) => string;
}

const first = (snapshot: Snapshot, table: string) => snapshot[table]?.[0];
const count = (snapshot: Snapshot, table: string, word: string) => {
  const total = snapshot[table]?.length ?? 0;
  return `${total} ${word}${total === 1 ? "" : "s"}`;
};

export const item_kinds: ItemKind[] = [
  {
    kind: "context",
    label: "Context",
    // The view of the tree, so only contexts keep their newest version when older ones are pruned.
    item_table: "context_tree",
    read: read_context,
    apply: apply_context,
    // An entry or link end that is not a context reads as nothing here, and keeps no version; a change to a context's
    // view or card places alone reads the same as before, and keeps none either.
    watches: [
      { table: "entries", item_columns: ["id"] },
      { table: "context_items", item_columns: ["context_id"] },
      { table: "context_feeds", item_columns: ["context_id"] },
      { table: "entry_links", item_columns: ["from_id", "to_id"] },
      { table: "graph_links", item_columns: ["from_id", "to_id"] },
    ],
    name_of: (snapshot) => String(first(snapshot, "contexts")?.name ?? "Context"),
    summary: (snapshot) => count(snapshot, "context_items", "item"),
  },
  entity_history,
  link_history,
  entry_history,
  blueprint_history,
  guidance_history,
  {
    kind: "job",
    label: "Job",
    item_table: "jobs",
    levels: [{ table: "jobs", column: "id" }],
    watches: [{ table: "jobs", item_columns: ["id"] }],
    name_of: (snapshot) => String(first(snapshot, "jobs")?.title ?? "Job"),
    summary: (snapshot) => (Number(first(snapshot, "jobs")?.is_on) === 1 ? "on" : "off"),
  },
];

const histories = new Map<string, History<Snapshot>>(
  item_kinds.map((item) => [
    item.kind,
    create_history<Snapshot>({
      name: `${item.kind}_history`,
      item_table: item.item_table,
      item_key: item.item_key,
      watches: item.watches,
      read: item.read ?? ((database, item_id) => read_snapshot(database, item.levels ?? [], item_id)),
      apply: item.apply ?? ((database, item_id, snapshot) => apply_snapshot(database, item.levels ?? [], item_id, snapshot)),
    }),
  ]),
);

function kind_of(kind: string): { item: ItemKind; history: History<Snapshot> } {
  const item = item_kinds.find((each) => each.kind === kind);
  const history = histories.get(kind);
  if (!item || !history) throw new Error(`no history of ${kind}`);
  return { item, history };
}

// The versions of one kind of item, such as "context" or "entity", for other features to read.
export function history_of(kind: string): History<Snapshot> {
  return kind_of(kind).history;
}

// ── Keeping ──────────────────────────────────────────────────────────────────

export const history_tables = [...histories.values()].map((history) => history.synced_table);

// How many days of versions CODEX keeps unless the user chose, under the base app's history_days.
export const default_keep_days = 180;

// The setting an older CODEX kept the days under, before the base app's history_days.
const old_keep_days_setting = "history.keep_days";

function keep_days(database: SqlDatabase): number {
  const days = Number(read_setting(database, "history_days") ?? default_keep_days);
  return Number.isFinite(days) && days > 0 ? days : default_keep_days;
}

// The days an older CODEX kept, when the user chose some, move to the base's history_days once.
function move_keep_days(database: SqlDatabase): void {
  if (read_setting(database, "history_days") !== undefined) return;
  const old = Number(read_setting(database, old_keep_days_setting));
  if (Number.isFinite(old) && old > 0) write_setting(database, "history_days", old);
}

// Run each time the database opens, before sync installs, since the versions tables sync too; the base app does this
// for CODEX's histories, and tests that open a store of their own call it.
export function install_history(database: SqlDatabase): void {
  for (const history of histories.values()) history.install(database);
  prune_history(database);
}

export function prune_history(database: SqlDatabase, now = Date.now()): void {
  const cutoff = new Date(now - keep_days(database) * 24 * 60 * 60 * 1000).toISOString();
  for (const history of histories.values()) history.prune(database, cutoff);
}

const pruned_at = new WeakMap<SqlDatabase, number>();

// Saves a version of every item a write touched; the base app does this after every call, and tests call it.
export function record_history(database: SqlDatabase, now = Date.now()): void {
  for (const history of histories.values()) history.record(database);
  prune_daily(database, now);
}

// Old versions go at most once a day after a write, so a server that runs for weeks still prunes.
function prune_daily(database: SqlDatabase, now = Date.now()): void {
  const last = pruned_at.get(database);
  if (last !== undefined && now - last < 24 * 60 * 60 * 1000) return;
  pruned_at.set(database, now);
  prune_history(database, now);
}

// Writes that arrive by sync are recorded by the device that made them.
export function forget_synced_changes(database: SqlDatabase): void {
  for (const history of histories.values()) history.forget_touched(database);
}

// ── Calls ────────────────────────────────────────────────────────────────────

export interface ItemChange {
  id: string;
  kind: string;
  kind_label: string;
  item_id: string;
  item_name: string;
  summary: string;
  changed_at: string;
  change: VersionKind;
  origin: "here" | "elsewhere";
}

function as_change(item: ItemKind, version: Version<Snapshot>): ItemChange {
  return {
    id: version.id,
    kind: item.kind,
    kind_label: item.label,
    item_id: version.item_id,
    item_name: item.name_of(version.snapshot),
    summary: item.summary(version.snapshot),
    changed_at: version.changed_at,
    change: version.kind,
    origin: version.origin,
  };
}

const kinds = item_kinds.map((item) => item.kind);

export const history_feature = define_feature({
  id: "history",
  migrations: [],
  tables: [],
  // The base app installs, records, forgets on sync and prunes them under history_days.
  histories: [...histories.values()],
  on_open: (database) => {
    move_keep_days(database);
    // What the features made on opening, such as Global on every device, is first seen under an id each device gives it alike.
    for (const history of histories.values()) history.install(database);
  },
  after_write: (database) => prune_daily(database),
  methods: {
    list_item_history: (database: SqlDatabase, kind: string, item_id: string): ItemChange[] => {
      const { item, history } = kind_of(kind);
      return history.read_versions(database, item_id).map((version) => as_change(item, version));
    },
    list_recent_changes: (database: SqlDatabase, limit: number): ItemChange[] =>
      item_kinds
        .flatMap((item) => kind_of(item.kind).history.read_recent(database, limit).map((version) => as_change(item, version)))
        .sort((first_change, second_change) => second_change.changed_at.localeCompare(first_change.changed_at))
        .slice(0, limit),
    restore_item_version: (database: SqlDatabase, kind: string, version_id: string): void => kind_of(kind).history.restore(database, version_id),
  },
  api: {
    list_item_history: {
      description: "Lists one item's versions, newest first: when each was made, whether it was created, edited, deleted or restored, and on this device or another.",
      params: [
        { name: "kind", schema: { type: "string", enum: kinds, description: "What the item is." } },
        { name: "item_id", schema: { ...id_of("item"), description: "The context's, entity's, link's, entry's, blueprint's or job's id, or for guidance the setting's key: plugin_guidance or linking_guidance." } },
      ],
    },
    list_recent_changes: {
      description: "Lists the latest changes to every item, newest first, deleted items included.",
      params: [{ name: "limit", schema: { type: "integer", minimum: 1, description: "How many changes at most." } }],
    },
    restore_item_version: {
      description: "Brings an item back to one of its versions, or a deleted item back with what was deleted along with it.",
      params: [
        { name: "kind", schema: { type: "string", enum: kinds, description: "What the item is." } },
        { name: "version_id", schema: text("The version's id from list_item_history or list_recent_changes.") },
      ],
    },
  },
});
