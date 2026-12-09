// The blueprints themselves, kept as entries of type "blueprint" in the tree: their place in entry_parents says where
// they apply (under a node and everything beneath it, or directly under Global to apply everywhere).

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, asc, desc, eq, inArray, ne, or, sql } from "@x-tech-laboratories/x-app/drizzle";
import { in_transaction, type SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { context_or_global, global_context_id } from "../contexts/model.ts";
import { filed_items } from "../contexts/schema.ts";
import { tree_nodes } from "../contexts/tree.ts";
import { above } from "../entries/parents.ts";
import { group_of } from "../entries/model.ts";
import { attributes_json, parse_attributes } from "../entries/records.ts";
import { entries, entry_links, entry_parents } from "../entries/schema.ts";
import { drizzle_of, new_id } from "../feature.ts";
import { parse_sources } from "../privacy/sources.ts";
import {
  blueprint_link,
  blueprint_type,
  type Blueprint,
  type BlueprintChange,
  type BlueprintMaker,
  type BlueprintStatus,
  type BlueprintSummary,
  type ChangeStatus,
} from "./model.ts";
import { blueprint_changes, blueprint_uses } from "./schema.ts";

// ── Limits ───────────────────────────────────────────────────────────────────

export const longest_title = 120;
export const longest_applies_when = 400;
export const longest_body = 20_000;

function checked(text: unknown, longest: number, what: string, required = false): string {
  const value = String(text ?? "").trim();
  if (required && !value) throw new Error(`A blueprint needs ${what}.`);
  if (value.length > longest) throw new Error(`A blueprint's ${what} is at most ${longest.toLocaleString("en")} characters.`);
  return value;
}

// The text given, checked: a title, when it applies, and the body.
export function checked_text(text: { title?: unknown; applies_when?: unknown; body?: unknown }): { title: string; applies_when: string; body: string } {
  return {
    title: checked(text.title, longest_title, "a title", true).replace(/\s+/g, " "),
    applies_when: checked(text.applies_when, longest_applies_when, "when it applies", true).replace(/\s+/g, " "),
    body: checked(text.body, longest_body, "body with its rules and steps", true),
  };
}

export function now(): string {
  return new Date().toISOString();
}

// ── Reading ──────────────────────────────────────────────────────────────────

export interface BlueprintRow {
  id: string;
  title: string;
  applies_when: string;
  body: string;
  status: BlueprintStatus;
  made_by: string;
  engine: string;
  model: string;
  sources: string;
  conversation_id: string;
  created_at: string;
  updated_at: string;
}

function from_entry(row: typeof entries.$inferSelect): BlueprintRow {
  const attrs = group_of(parse_attributes(row.attributes), blueprint_type);
  const status: BlueprintStatus = row.status === "proposed" ? "proposed" : row.retired_at ? "retired" : "active";
  return {
    id: row.id,
    title: row.title,
    applies_when: typeof attrs.applies_when === "string" ? attrs.applies_when : row.body,
    body: typeof attrs.steps === "string" ? attrs.steps : "",
    status,
    made_by: row.made_by,
    engine: row.engine,
    model: row.model,
    sources: row.sources,
    conversation_id: typeof attrs.conversation_id === "string" ? attrs.conversation_id : "",
    created_at: row.created_at,
    updated_at: row.changed_at,
  };
}

export function blueprint_row(database: SqlDatabase, id: string): BlueprintRow {
  const row = drizzle_of(database)
    .select()
    .from(entries)
    .where(and(eq(entries.id, id), eq(entries.type, blueprint_type), ne(entries.status, "rejected")))
    .get();
  if (!row) throw new Error(`There is no blueprint ${id}.`);
  return from_entry(row);
}

export function has_blueprint(database: SqlDatabase, id: string): boolean {
  return (
    drizzle_of(database)
      .select({ id: entries.id })
      .from(entries)
      .where(and(eq(entries.id, id), eq(entries.type, blueprint_type), ne(entries.status, "rejected")))
      .get() !== undefined
  );
}

// The parent nodes holding each blueprint, by blueprint id, by name.
function holders_of(database: SqlDatabase, ids: string[]): Map<string, { id: string; name: string }[]> {
  const holders = new Map<string, { id: string; name: string }[]>();
  if (ids.length === 0) return holders;
  const rows = drizzle_of(database)
    .select({ child_id: entry_parents.child_id, id: tree_nodes.id, name: tree_nodes.name })
    .from(entry_parents)
    .innerJoin(tree_nodes, eq(tree_nodes.id, entry_parents.parent_id))
    .where(inArray(entry_parents.child_id, ids))
    .orderBy(asc(tree_nodes.name))
    .all();
  for (const row of rows) {
    holders.set(row.child_id, [...(holders.get(row.child_id) ?? []), { id: row.id, name: row.name }]);
  }
  return holders;
}

// How often and when each blueprint was last used, by blueprint id.
function uses_of(database: SqlDatabase, ids: string[]): Map<string, { count: number; last: string }> {
  if (ids.length === 0) return new Map();
  const rows = drizzle_of(database)
    .select({ id: blueprint_uses.blueprint_id, count: sql<number>`count(*)`, last: sql<string>`max(${blueprint_uses.used_at})` })
    .from(blueprint_uses)
    .where(inArray(blueprint_uses.blueprint_id, ids))
    .groupBy(blueprint_uses.blueprint_id)
    .all();
  return new Map(rows.map((row) => [row.id, { count: Number(row.count), last: row.last ?? "" }]));
}

function waiting_of(database: SqlDatabase, ids: string[]): Map<string, number> {
  if (ids.length === 0) return new Map();
  const rows = drizzle_of(database)
    .select({ id: blueprint_changes.blueprint_id, count: sql<number>`count(*)` })
    .from(blueprint_changes)
    .where(and(inArray(blueprint_changes.blueprint_id, ids), eq(blueprint_changes.status, "waiting")))
    .groupBy(blueprint_changes.blueprint_id)
    .all();
  return new Map(rows.map((row) => [row.id, Number(row.count)]));
}

// The blueprints with these ids as summaries, in the order of the rows given.
export function summaries_of(database: SqlDatabase, rows: BlueprintRow[]): BlueprintSummary[] {
  const ids = rows.map((row) => row.id);
  const holders = holders_of(database, ids);
  const uses = uses_of(database, ids);
  const waiting = waiting_of(database, ids);
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    applies_when: row.applies_when,
    status: row.status,
    made_by: row.made_by as BlueprintMaker,
    engine: row.engine,
    model: row.model,
    contexts: holders.get(row.id) ?? [],
    sources: parse_sources(row.sources),
    conversation_id: row.conversation_id,
    use_count: uses.get(row.id)?.count ?? 0,
    last_used_at: uses.get(row.id)?.last ?? "",
    waiting_changes: waiting.get(row.id) ?? 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
    link: blueprint_link(row.id),
  }));
}

export function as_change(row: typeof blueprint_changes.$inferSelect): BlueprintChange {
  return { ...row, status: row.status as ChangeStatus, made_by: row.made_by as BlueprintMaker, sources: parse_sources(row.sources) };
}

export function changes_of(database: SqlDatabase, blueprint_id: string): BlueprintChange[] {
  return drizzle_of(database).select().from(blueprint_changes).where(eq(blueprint_changes.blueprint_id, blueprint_id)).orderBy(desc(blueprint_changes.created_at), asc(blueprint_changes.id)).all().map(as_change);
}

export function blueprint_of(database: SqlDatabase, id: string): Blueprint {
  const row = blueprint_row(database, id);
  return { ...summaries_of(database, [row])[0]!, body: row.body, changes: changes_of(database, id) };
}

// The ids of the blueprints directly under a node, Global's for null: those apply everywhere.
export function blueprint_ids_in(database: SqlDatabase, context_id: string | null): string[] {
  const rows = drizzle_of(database)
    .select({ id: entries.id })
    .from(entry_parents)
    .innerJoin(entries, eq(entries.id, entry_parents.child_id))
    .where(and(eq(entry_parents.parent_id, context_or_global(context_id)), eq(entries.type, blueprint_type), ne(entries.status, "rejected")))
    .all();
  return rows.map((row) => row.id);
}

// The node and every node above it through home rows and clones alike, nearest first, Global last; one whose home row
// is not synced yet sits under Global.
export function context_and_above(database: SqlDatabase, context_id: string): string[] {
  if (!drizzle_of(database).select({ id: tree_nodes.id }).from(tree_nodes).where(eq(tree_nodes.id, context_id)).get()) throw new Error(`There is no node ${context_id} in the tree.`);
  const up = [...above(database, context_id)].filter((id) => id !== global_context_id);
  return context_id === global_context_id ? [global_context_id] : [context_id, ...up, global_context_id];
}

// The blueprints that apply in a context: its own and those of the contexts above it, up to Global's, which apply
// everywhere; for null, only Global's.
export function blueprint_ids_applying(database: SqlDatabase, context_id: string | null): string[] {
  const places = context_and_above(database, context_or_global(context_id));
  return [...new Set([...places.flatMap((place) => blueprint_ids_in(database, place)), ...blueprint_ids_in(database, null)])];
}

export function rows_of(database: SqlDatabase, ids: string[] | null, status?: BlueprintStatus): BlueprintRow[] {
  if (ids !== null && ids.length === 0) return [];
  const where = and(eq(entries.type, blueprint_type), ne(entries.status, "rejected"), ids === null ? undefined : inArray(entries.id, ids));
  const found = drizzle_of(database).select().from(entries).where(where).orderBy(asc(entries.title), asc(entries.id)).all().map(from_entry);
  return status ? found.filter((row) => row.status === status) : found;
}

// ── Writing ──────────────────────────────────────────────────────────────────

export interface NewBlueprint {
  title: string;
  applies_when: string;
  body: string;
  status: BlueprintStatus;
  made_by: BlueprintMaker;
  engine?: string;
  model?: string;
  sources?: string[];
  conversation_id?: string;
}

// Makes a blueprint entry under the node given, Global for null, and gives back its id.
export function insert_blueprint(database: SqlDatabase, values: NewBlueprint, context_id: string | null): string {
  const id = new_id();
  const at = now();
  const parent_id = context_or_global(context_id);
  const entry_status = values.status === "proposed" ? "proposed" : "accepted";
  const retired_at = values.status === "retired" ? at : "";
  const attributes = attributes_json({ [blueprint_type]: { applies_when: values.applies_when, steps: values.body, conversation_id: values.conversation_id ?? "" } });
  in_transaction(database, () => {
    drizzle_of(database)
      .insert(entries)
      .values({
        id,
        type: blueprint_type,
        title: values.title,
        body: values.applies_when,
        attributes,
        status: entry_status,
        made_by: values.made_by,
        engine: values.engine ?? "",
        model: values.model ?? "",
        sources: JSON.stringify([...new Set(values.sources ?? [])].sort()),
        created_at: at,
        changed_at: at,
        retired_at,
      })
      .run();
    drizzle_of(database).insert(entry_parents).values({ child_id: id, parent_id, position: 0, is_home: 1, added_at: at }).onConflictDoNothing().run();
  });
  return id;
}

export function update_blueprint(database: SqlDatabase, id: string, set: Partial<Omit<BlueprintRow, "id" | "created_at">>): void {
  const db = drizzle_of(database);
  const current = db.select().from(entries).where(and(eq(entries.id, id), eq(entries.type, blueprint_type))).get();
  if (!current) throw new Error(`There is no blueprint ${id}.`);
  const at = now();
  const all = parse_attributes(current.attributes);
  const attrs = group_of(all, blueprint_type);
  const next_applies_when = set.applies_when ?? (typeof attrs.applies_when === "string" ? attrs.applies_when : current.body);
  const next_steps = set.body ?? (typeof attrs.steps === "string" ? attrs.steps : "");
  const next_conversation = set.conversation_id ?? (typeof attrs.conversation_id === "string" ? attrs.conversation_id : "");
  const next_attrs = attributes_json({ ...all, [blueprint_type]: { ...attrs, applies_when: next_applies_when, steps: next_steps, conversation_id: next_conversation } });
  let next_status = current.status;
  let next_retired = current.retired_at;
  if (set.status === "proposed") {
    next_status = "proposed";
    next_retired = "";
  } else if (set.status === "active") {
    next_status = "accepted";
    next_retired = "";
  } else if (set.status === "retired") {
    next_status = "accepted";
    next_retired = current.retired_at || at;
  }
  db.update(entries)
    .set({
      ...(set.title !== undefined ? { title: set.title } : {}),
      body: next_applies_when,
      attributes: next_attrs,
      status: next_status,
      retired_at: next_retired,
      ...(set.sources !== undefined ? { sources: set.sources } : {}),
      changed_at: at,
    })
    .where(eq(entries.id, id))
    .run();
}

// Puts the blueprint under the one node given, or under Global for null so it applies everywhere.
export function place_blueprint_record(database: SqlDatabase, id: string, given_context: string | null): void {
  blueprint_row(database, id);
  const parent_id = context_or_global(given_context);
  in_transaction(database, () => {
    const db = drizzle_of(database);
    db.delete(entry_parents).where(eq(entry_parents.child_id, id)).run();
    db.insert(entry_parents).values({ child_id: id, parent_id, position: 0, is_home: 1, added_at: now() }).onConflictDoNothing().run();
  });
}

// Deletes a blueprint entry with its changes, uses, tree placements, links and filed items.
export function delete_blueprint_records(database: SqlDatabase, id: string): void {
  in_transaction(database, () => {
    const db = drizzle_of(database);
    db.delete(blueprint_changes).where(eq(blueprint_changes.blueprint_id, id)).run();
    db.delete(blueprint_uses).where(eq(blueprint_uses.blueprint_id, id)).run();
    db.delete(entry_parents).where(or(eq(entry_parents.child_id, id), eq(entry_parents.parent_id, id))).run();
    db.delete(entry_links).where(or(eq(entry_links.from_id, id), eq(entry_links.to_id, id))).run();
    db.delete(filed_items).where(eq(filed_items.node_id, id)).run();
    db.delete(entries).where(eq(entries.id, id)).run();
  });
}

// Notes that a run was given these blueprints to follow.
export function record_uses(database: SqlDatabase, ids: string[], conversation_id: string, run_id: string): void {
  if (ids.length === 0) return;
  const at = now();
  in_transaction(database, () => {
    for (const blueprint_id of ids) drizzle_of(database).insert(blueprint_uses).values({ id: new_id(), blueprint_id, conversation_id, run_id, used_at: at }).run();
  });
}
