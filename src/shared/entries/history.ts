// How History keeps the entries: an entry's versions hold its row with its attributes, its links and its references, so
// a removed entry comes back with them, each link only while the entry at its other end exists. A context is kept by
// History's own kind "context", with its memberships, so it is left out here.

// ── Imports ──────────────────────────────────────────────────────────────────

import { eq, or } from "@x-tech-laboratories/x-app/drizzle";
import type { HistoryWatch } from "@x-tech-laboratories/x-app/history";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { context_type } from "../contexts/model.ts";
import { drizzle_of } from "../feature.ts";
import { insert_row } from "../rows.ts";
import { attributes_json, parse_attributes } from "./records.ts";
import { entries, entry_links, entry_references } from "./schema.ts";

// ── Snapshots ────────────────────────────────────────────────────────────────

type Row = Record<string, unknown>;
type Snapshot = Record<string, Row[]>;

const links_of = "SELECT * FROM entry_links WHERE from_id = ? OR to_id = ? ORDER BY id";
const references_of = "SELECT * FROM entry_references WHERE entry_id = ? ORDER BY id";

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

// ── Kind ─────────────────────────────────────────────────────────────────────

export interface EntryHistoryKind {
  kind: string;
  label: string;
  item_table: string;
  watches: HistoryWatch[];
  read: (database: SqlDatabase, item_id: string) => Snapshot | null;
  apply: (database: SqlDatabase, item_id: string, snapshot: Snapshot) => void;
  name_of: (snapshot: Snapshot) => string;
  summary: (snapshot: Snapshot) => string;
}

export const entry_history: EntryHistoryKind = {
  kind: "entry",
  label: "Entry",
  item_table: "entries",
  // A link is noted on both its entries, so each keeps a version with it.
  watches: [
    { table: "entries", item_columns: ["id"] },
    { table: "entry_links", item_columns: ["from_id", "to_id"] },
    { table: "entry_references", item_columns: ["entry_id"] },
  ],
  read: (database, id) => {
    const row = database.prepare("SELECT * FROM entries WHERE id = ?").get(id) as Row | undefined;
    if (!row || row.type === context_type) return null;
    return {
      entries: [{ ...row, attributes: attributes_json(parse_attributes(String(row.attributes ?? "{}"))) }],
      entry_links: (database.prepare(links_of).all(id, id) as Row[]).map((link) => ({ ...link })),
      entry_references: (database.prepare(references_of).all(id) as Row[]).map((reference) => ({ ...reference })),
    };
  },
  apply: (database, id, snapshot) => {
    const db = drizzle_of(database);
    db.delete(entry_links).where(or(eq(entry_links.from_id, id), eq(entry_links.to_id, id))).run();
    db.delete(entry_references).where(eq(entry_references.entry_id, id)).run();
    db.delete(entries).where(eq(entries.id, id)).run();
    for (const row of snapshot.entries ?? []) insert_row(database, "entries", with_kept_attributes(row, snapshot.entry_attributes));
    for (const row of snapshot.entry_references ?? []) insert_row(database, "entry_references", row);
    for (const row of snapshot.entry_links ?? []) if (entry_exists(database, row.from_id) && entry_exists(database, row.to_id)) insert_row(database, "entry_links", row);
  },
  name_of: (snapshot) => String(snapshot.entries?.[0]?.title ?? "Entry"),
  summary: (snapshot) => {
    const links = snapshot.entry_links?.length ?? 0;
    const references = snapshot.entry_references?.length ?? 0;
    return `${String(snapshot.entries?.[0]?.type ?? "entry")}, ${links} link${links === 1 ? "" : "s"}, ${references} reference${references === 1 ? "" : "s"}`;
  },
};
