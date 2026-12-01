// The parent rows that make the entries one tree of nodes: reading a node's parents and what is beneath it, and
// writing a node's home and its clones. The tree's rules, such as Global at the root and no cycle, are kept by the
// contexts feature's calls and its tidying; this file only reads and writes the rows.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, eq, inArray, sql } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { global_context_id } from "../contexts/model.ts";
import { drizzle_of } from "../feature.ts";
import { now } from "./records.ts";
import { entry_parents } from "./schema.ts";

export type ParentRow = typeof entry_parents.$inferSelect;

// ── Reading ──────────────────────────────────────────────────────────────────

export function all_parent_rows(database: SqlDatabase): ParentRow[] {
  return drizzle_of(database).select().from(entry_parents).all();
}

// A node's parent rows, its home first, then its clones by parent id.
export function parents_of(database: SqlDatabase, id: string): ParentRow[] {
  return drizzle_of(database)
    .select()
    .from(entry_parents)
    .where(eq(entry_parents.child_id, id))
    .all()
    .sort((first, second) => second.is_home - first.is_home || first.parent_id.localeCompare(second.parent_id));
}

// The node's home parent, Global for one with no home row; null for Global itself.
export function home_of(database: SqlDatabase, id: string): string | null {
  if (id === global_context_id) return null;
  return parents_of(database, id).find((row) => row.is_home === 1)?.parent_id ?? global_context_id;
}

// The children of each parent by id, through home rows and clones alike.
export function children_by_parent(rows: ParentRow[]): Map<string, string[]> {
  const children = new Map<string, string[]>();
  for (const row of rows) children.set(row.parent_id, [...(children.get(row.parent_id) ?? []), row.child_id]);
  return children;
}

// The nodes given and every node beneath them, by home rows and clones alike, each once, the given ones first.
export function with_beneath(database: SqlDatabase, ids: string[], rows: ParentRow[] = all_parent_rows(database)): string[] {
  const children = children_by_parent(rows);
  const found = [...new Set(ids)];
  const seen = new Set(found);
  for (let index = 0; index < found.length; index++) {
    for (const child of children.get(found[index]!) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      found.push(child);
    }
  }
  return found;
}

// The nodes the given one sits under, its parents and theirs up to Global, by home rows and clones alike.
export function above(database: SqlDatabase, id: string, rows: ParentRow[] = all_parent_rows(database)): Set<string> {
  const parents = new Map<string, string[]>();
  for (const row of rows) parents.set(row.child_id, [...(parents.get(row.child_id) ?? []), row.parent_id]);
  const found = new Set<string>();
  const queue = [...(parents.get(id) ?? (id === global_context_id ? [] : [global_context_id]))];
  while (queue.length > 0) {
    const next = queue.shift()!;
    if (found.has(next)) continue;
    found.add(next);
    queue.push(...(parents.get(next) ?? (next === global_context_id ? [] : [global_context_id])));
  }
  return found;
}

export function next_position(database: SqlDatabase, parent_id: string): number {
  const row = drizzle_of(database)
    .select({ last: sql<number | null>`max(${entry_parents.position})` })
    .from(entry_parents)
    .where(eq(entry_parents.parent_id, parent_id))
    .get();
  return Number(row?.last ?? -1) + 1;
}

// ── Writing ──────────────────────────────────────────────────────────────────

// Puts a node's home under the parent at the place given, or last; a clone it had there becomes its home, and its old
// home row goes. Gives back whether anything changed.
export function set_home(database: SqlDatabase, id: string, parent_id: string, position: number | null = null): boolean {
  const db = drizzle_of(database);
  const rows = parents_of(database, id);
  const home = rows.find((row) => row.is_home === 1);
  const place = position ?? (home?.parent_id === parent_id ? home.position : next_position(database, parent_id));
  if (home && home.parent_id === parent_id && home.position === place && rows.filter((row) => row.is_home === 1).length === 1) return false;
  for (const row of rows.filter((each) => each.is_home === 1 && each.parent_id !== parent_id)) {
    db.delete(entry_parents).where(and(eq(entry_parents.child_id, id), eq(entry_parents.parent_id, row.parent_id))).run();
  }
  db.insert(entry_parents)
    .values({ child_id: id, parent_id, position: place, is_home: 1, added_at: now() })
    .onConflictDoUpdate({ target: [entry_parents.child_id, entry_parents.parent_id], set: { position: place, is_home: 1 } })
    .run();
  return true;
}

// Clones a node under another parent, last among its children; one already there is left as it is.
export function add_clone(database: SqlDatabase, id: string, parent_id: string): boolean {
  if (parents_of(database, id).some((row) => row.parent_id === parent_id)) return false;
  drizzle_of(database).insert(entry_parents).values({ child_id: id, parent_id, position: next_position(database, parent_id), is_home: 0, added_at: now() }).run();
  return true;
}

export function remove_parent_row(database: SqlDatabase, id: string, parent_id: string): void {
  drizzle_of(database).delete(entry_parents).where(and(eq(entry_parents.child_id, id), eq(entry_parents.parent_id, parent_id))).run();
}

// Takes away every row that puts these nodes under a parent or another node under them.
export function remove_rows_of(database: SqlDatabase, ids: string[]): void {
  if (ids.length === 0) return;
  const db = drizzle_of(database);
  db.delete(entry_parents).where(inArray(entry_parents.child_id, ids)).run();
  db.delete(entry_parents).where(inArray(entry_parents.parent_id, ids)).run();
}

// ── Removing ─────────────────────────────────────────────────────────────────

// What removing a node takes: the node and those whose home is beneath it, unless one also sits under a parent
// outside, or is one CODEX keeps under a fixed id; those stay, their home moved to that other parent or Global.
export function removed_with(database: SqlDatabase, id: string, is_fixed: (id: string) => boolean): { gone: string[]; rehomed: Map<string, string> } {
  const rows = all_parent_rows(database);
  const home_children = new Map<string, string[]>();
  for (const row of rows.filter((each) => each.is_home === 1)) home_children.set(row.parent_id, [...(home_children.get(row.parent_id) ?? []), row.child_id]);
  const gone = [id];
  const gone_set = new Set(gone);
  const candidates: string[] = [];
  for (let index = 0; index < gone.length; index++) {
    for (const child of (home_children.get(gone[index]!) ?? []).sort()) {
      if (gone_set.has(child)) continue;
      gone_set.add(child);
      gone.push(child);
      candidates.push(child);
    }
  }
  // A node kept elsewhere, and what sits under it, stay; the others go.
  const rehomed = new Map<string, string>();
  for (const child of candidates) {
    const outside = rows.filter((row) => row.child_id === child && row.is_home === 0 && !gone_set.has(row.parent_id)).map((row) => row.parent_id).sort()[0];
    if (outside === undefined && !is_fixed(child)) continue;
    rehomed.set(child, outside ?? global_context_id);
  }
  const staying = with_beneath(database, [...rehomed.keys()], rows.filter((row) => row.is_home === 1));
  return { gone: gone.filter((each) => each === id || !staying.includes(each)), rehomed };
}
