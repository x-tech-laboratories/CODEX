// Items gone from their apps and deleted conversations' leftover items: listing them and clearing them out of CODEX,
// with every node filing them and the item entry mirroring them; what sits beneath an item moves up to its parent.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, desc, eq, inArray } from "@x-tech-laboratories/x-app/drizzle";
import { in_transaction, type SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { conversation_collector } from "../conversations/model.ts";
import { all_parent_rows, set_home } from "../entries/parents.ts";
import { entries } from "../entries/schema.ts";
import { delete_entry_rows } from "../entries/writing.ts";
import { drizzle_of } from "../feature.ts";
import { global_context_id, type MissingItem } from "./model.ts";
import { items } from "./schema.ts";
import { tree_nodes } from "./tree.ts";
import { item_places } from "../entries/records.ts";

// ── Reading ──────────────────────────────────────────────────────────────────

// Every item marked missing, newest seen first, with the nodes still filing it; a conversation's means it was deleted.
export function list_missing_items(database: SqlDatabase): MissingItem[] {
  const filed_items = item_places(database);
  const db = drizzle_of(database);
  const rows = db.select().from(items).where(eq(items.status, "missing")).orderBy(desc(items.seen_at), desc(items.id)).all();
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const names = new Map(db.select({ id: tree_nodes.id, name: tree_nodes.name }).from(tree_nodes).all().map((row) => [row.id, row.name]));
  const filed = new Map<string, { id: string; name: string }[]>();
  for (const row of db.select().from(filed_items).where(inArray(filed_items.item_id, ids)).all()) {
    filed.set(row.item_id, [...(filed.get(row.item_id) ?? []), { id: row.node_id, name: names.get(row.node_id) ?? row.node_id }]);
  }
  return rows.map((row) => ({
    id: row.id,
    collector: row.collector,
    kind: row.kind,
    title: row.title || row.id,
    is_conversation: row.collector === conversation_collector,
    seen_at: row.seen_at,
    contexts: filed.get(row.id) ?? [],
  }));
}

// ── Writing ──────────────────────────────────────────────────────────────────

// Removes the missing items given, or every one when none are given, and gives back how many went; an id that is not
// a missing item is left alone. History can no longer put a node back with them.
export function remove_missing_items(database: SqlDatabase, item_ids?: string[] | null): number {
  const db = drizzle_of(database);
  const wanted = Array.isArray(item_ids) ? [...new Set(item_ids.map(String))] : null;
  if (wanted !== null && wanted.length === 0) return 0;
  const gone = db
    .select({ id: items.id })
    .from(items)
    .where(wanted === null ? eq(items.status, "missing") : and(eq(items.status, "missing"), inArray(items.id, wanted)))
    .all()
    .map((row) => row.id);
  if (gone.length === 0) return 0;
  in_transaction(database, () => {
    const going = new Set(gone);
    const rows = all_parent_rows(database);
    const home_of = new Map(rows.filter((row) => row.is_home === 1).map((row) => [row.child_id, row.parent_id]));
    // What sits beneath a removed item, nearest parent that stays first.
    const parent_staying = (id: string): string => {
      let at = home_of.get(id);
      while (at !== undefined && going.has(at)) at = home_of.get(at);
      return at ?? global_context_id;
    };
    for (const row of rows) {
      if (row.is_home === 1 && going.has(row.parent_id) && !going.has(row.child_id)) set_home(database, row.child_id, parent_staying(row.parent_id));
    }
    const entry_ids = db.select({ id: entries.id }).from(entries).where(inArray(entries.id, gone)).all().map((row) => row.id);
    for (const id of entry_ids) delete_entry_rows(database, id);
    db.delete(items).where(inArray(items.id, gone)).run();
  });
  return gone.length;
}
