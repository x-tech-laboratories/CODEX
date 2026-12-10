// How History keeps the nodes: a node's versions hold its row with its attributes, its links, its rows in the tree,
// the items filed under it and the feeds it follows, so a removed node comes back with them, and with the nodes removed
// along with it beneath it; each link only while the entry at its other end exists. How its page shows its items, its
// view and card places, is left out, so moving a card keeps no version.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { HistoryWatch } from "@x-tech-laboratories/x-app/history";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { global_context_id } from "../contexts/model.ts";
import { insert_row } from "../rows.ts";
import { attributes_json, parse_attributes } from "./records.ts";

// ── Snapshots ────────────────────────────────────────────────────────────────

type Row = Record<string, unknown>;
type Snapshot = Record<string, Row[]>;

// The attributes History leaves out: how the node's page shows its items.
const unversioned = ["view", "card_places"];

function rows_of(database: SqlDatabase, sql: string, ...values: string[]): Row[] {
  return (database.prepare(sql).all(...values) as Row[]).map((row) => ({ ...row }));
}

// A node's attributes split into those History keeps and those it leaves out.
export function split_attributes(json: unknown): { kept: Record<string, unknown>; left_out: Record<string, unknown> } {
  const attributes = parse_attributes(typeof json === "string" ? json : "{}");
  const kept: Record<string, unknown> = {};
  const left_out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(attributes)) (unversioned.includes(key) ? left_out : kept)[key] = value;
  return { kept, left_out };
}

// An entry's row as a version puts it back; a version kept while attributes were rows of `entry_attributes` has them
// folded into the row's attributes, over any the row carries.
export function with_kept_attributes(row: Row, attribute_rows: Row[] | undefined): Row {
  if (!attribute_rows) return row;
  const attributes = parse_attributes(typeof row.attributes === "string" ? row.attributes : "{}");
  for (const attribute of attribute_rows) {
    try {
      attributes[String(attribute.key)] = JSON.parse(String(attribute.value));
    } catch {
      attributes[String(attribute.key)] = null;
    }
  }
  return { ...row, attributes: attributes_json(attributes) };
}

function entry_exists(database: SqlDatabase, id: unknown): boolean {
  return database.prepare("SELECT 1 FROM entries WHERE id = ?").get(String(id)) !== undefined;
}

// A reference as a version kept before references became filed items, as the item filed under the node it is now.
function as_filed(reference: Row): Row {
  return { node_id: reference.entry_id, item_id: reference.item_id, note: reference.note ?? "", position: 0, added_at: reference.created_at ?? new Date().toISOString(), via: "", found: reference.found ?? null, checked_at: reference.checked_at ?? "", restates: reference.restates ?? "" };
}

// The node's rows in the tree a version puts back: its own, or for a version kept before the tree, made from its
// accepted, open part_of links, the oldest its home.
export function parent_rows_of(id: string, snapshot: Snapshot): Row[] {
  if (snapshot.entry_parents) return snapshot.entry_parents;
  const parts = (snapshot.entry_links ?? [])
    .filter((link) => link.type === "part_of" && link.from_id === id && link.status === "accepted" && !link.valid_until && link.to_id !== id)
    .sort((first, second) => String(first.recorded_at).localeCompare(String(second.recorded_at)) || String(first.id).localeCompare(String(second.id)));
  return parts.map((link, at) => ({ child_id: id, parent_id: link.to_id, position: 0, is_home: at === 0 ? 1 : 0, added_at: link.recorded_at }));
}

// Puts back a node's entry, its kept attributes with its view and card places as they are now, its rows in the tree
// whose parent exists, the items a version from before item nodes kept as filed under it, its feeds, and its links as the version has them, each only while the
// entry at its other end exists. With links kept, as a context's version restored them, a link still there is left as
// it is and only one that is gone comes back. A part_of link a version kept from before the tree comes back as a
// parent row instead.
export function apply_node(database: SqlDatabase, id: string, snapshot: Snapshot, entry_rows: Row[], links: "replace" | "keep" = "replace"): void {
  const now_left_out = split_attributes((database.prepare("SELECT attributes FROM entries WHERE id = ?").get(id) as { attributes: string } | undefined)?.attributes).left_out;
  if (links === "replace") database.prepare("DELETE FROM entry_links WHERE from_id = ? OR to_id = ?").run(id, id);
  database.prepare("DELETE FROM entry_parents WHERE child_id = ?").run(id);
  database.prepare("DELETE FROM context_feeds WHERE context_id = ?").run(id);
  database.prepare("DELETE FROM entries WHERE id = ?").run(id);
  for (const row of entry_rows) insert_row(database, "entries", { ...row, attributes: attributes_json({ ...split_attributes(row.attributes).kept, ...now_left_out }) });
  if (id !== global_context_id) for (const row of parent_rows_of(id, snapshot)) if (entry_exists(database, row.parent_id)) insert_row(database, "entry_parents", row);
  for (const row of [...(snapshot.filed_items ?? []), ...(snapshot.entry_references ?? []).map(as_filed), ...(snapshot.context_items ?? []).map((item): Row => ({ ...item, node_id: item.context_id }))]) {
    const item_id = String(row.item_id);
    if (!entry_exists(database, item_id)) continue;
    const has_home = database.prepare("SELECT 1 FROM entry_parents WHERE child_id = ? AND is_home = 1").get(item_id) !== undefined;
    database.prepare("INSERT OR IGNORE INTO entry_parents (child_id, parent_id, position, is_home, added_at, note, via, found, checked_at, restates) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      item_id,
      String(row.node_id),
      Number(row.position ?? 0),
      has_home ? 0 : 1,
      String(row.added_at ?? new Date().toISOString()),
      String(row.note ?? ""),
      String(row.via ?? ""),
      row.found === null || row.found === undefined ? null : Number(row.found),
      String(row.checked_at ?? ""),
      String(row.restates ?? ""),
    );
  }
  for (const row of snapshot.context_feeds ?? []) insert_row(database, "context_feeds", row);
  for (const row of snapshot.entry_links ?? []) {
    if (row.type === "part_of" && !snapshot.entry_parents) continue;
    if (database.prepare("SELECT 1 FROM entry_links WHERE id = ?").get(String(row.id))) continue;
    if (entry_exists(database, row.from_id) && entry_exists(database, row.to_id)) insert_row(database, "entry_links", row);
  }
}

// ── Kind ─────────────────────────────────────────────────────────────────────

export interface EntryHistoryKind {
  kind: string;
  label: string;
  item_table: string;
  watches: HistoryWatch[];
  read: (database: SqlDatabase, item_id: string) => Snapshot | null;
  apply: (database: SqlDatabase, item_id: string, snapshot: Snapshot) => void;
  parent_of: (snapshot: Snapshot) => string | null;
  name_of: (snapshot: Snapshot) => string;
  summary: (snapshot: Snapshot) => string;
}

export const entry_history: EntryHistoryKind = {
  kind: "entry",
  label: "Entry",
  item_table: "entries",
  // A link is noted on both its entries, so each keeps a version with it; a row in the tree on its child.
  watches: [
    { table: "entries", item_columns: ["id"] },
    { table: "entry_links", item_columns: ["from_id", "to_id"] },
    { table: "entry_parents", item_columns: ["child_id"] },
    { table: "context_feeds", item_columns: ["context_id"] },
  ],
  read: (database, id) => {
    const row = database.prepare("SELECT * FROM entries WHERE id = ?").get(id) as Row | undefined;
    if (!row) return null;
    return {
      entries: [{ ...row, attributes: attributes_json(split_attributes(row.attributes).kept) }],
      entry_links: rows_of(database, "SELECT * FROM entry_links WHERE from_id = ? OR to_id = ? ORDER BY id", id, id),
      entry_parents: rows_of(database, "SELECT * FROM entry_parents WHERE child_id = ? ORDER BY parent_id", id),
      context_feeds: rows_of(database, "SELECT * FROM context_feeds WHERE context_id = ? ORDER BY collector, feed_id", id),
    };
  },
  apply: (database, id, snapshot) => apply_node(database, id, snapshot, (snapshot.entries ?? []).map((row) => with_kept_attributes(row, snapshot.entry_attributes))),
  // A node removed with the one above it comes back with it.
  parent_of: (snapshot) => {
    const id = String(snapshot.entries?.[0]?.id ?? "");
    const home = parent_rows_of(id, snapshot).find((row) => Number(row.is_home) === 1);
    return home ? String(home.parent_id) : null;
  },
  name_of: (snapshot) => String(snapshot.entries?.[0]?.title ?? "Node"),
  summary: (snapshot) => {
    const links = (snapshot.entry_links ?? []).filter((link) => link.type !== "part_of" || snapshot.entry_parents).length;
    // Only a version from before item nodes kept the items filed under it; an item node now keeps its own places.
    const filed = snapshot.filed_items ?? snapshot.entry_references;
    const items = filed ? `, ${filed.length} item${filed.length === 1 ? "" : "s"}` : "";
    return `${String(snapshot.entries?.[0]?.type ?? "note")}, ${links} link${links === 1 ? "" : "s"}${items}`;
  },
};
