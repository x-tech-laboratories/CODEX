// The rows behind contexts and their items: each context an entry of type `context`, its place in the tree and view
// its attributes; reading the tree and what each context holds, writing them, and keeping Global at the top of
// the tree.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, asc, count, desc, eq, inArray, like, ne, notInArray, or, sql } from "@x-tech-laboratories/x-app/drizzle";
import { in_transaction, type SqlDatabase } from "@x-tech-laboratories/x-app/sql";
import { z } from "zod";

import { feed_key, item_id_of, type FoundItem } from "../collectors/collector.ts";
import { blueprint_collector } from "../blueprints/model.ts";
import { conversation_collector } from "../conversations/model.ts";
import { finding_collector } from "../interests/model.ts";
import { current_caller } from "../caller.ts";
import { attributes_of, checked_title } from "../entries/records.ts";
import { entries, entry_links } from "../entries/schema.ts";
import { guidance_type } from "../guidance/model.ts";
import { register_entry_type } from "../entries/types.ts";
import { delete_entry_rows, ensure_fixed_entry, insert_entry, set_entry_attributes } from "../entries/writing.ts";
import { drizzle_of } from "../feature.ts";
import { context_or_global, context_type, global_context_id, type CardPlace, type ContextDetail, type ContextItem, type ContextSummary, type ContextView, type FollowedFeed, type Item, type KeptItem, type SeededFrom } from "./model.ts";
import { context_feeds, context_items, items } from "./schema.ts";
import { contexts, type ContextRow } from "./tree.ts";
import { collector_of } from "./feeds.ts";

// ── The entry type ───────────────────────────────────────────────────────────

const context_views = ["list", "cards", "grouped", "graph"] as const;
const cells = (least: number) => z.number().int().min(least).max(1000);

// A context's attributes: where it sits in the tree, how its page shows its items, and the group in another app its
// children were made from; notes, which guidance entries part_of the context now hold, are left unused where kept. Every one may be missing, as a row not yet synced is, and
// reads as its default; Global has no parent.
register_entry_type({
  name: context_type,
  description:
    "A project or area of life in the tree rooted at Global, holding items from other apps; its body says what it is for, and other entries belong to it by a part_of link. Its place in the tree and view are attributes, written only with the context calls; how the assistant works in it is guidance entries part_of it.",
  attributes: z.strictObject({
    parent_id: z.string().optional(),
    position: z.number().optional(),
    archived: z.boolean().optional(),
    notes: z.string().optional(),
    view: z.enum(context_views).optional(),
    card_places: z.array(z.strictObject({ id: z.string(), x: cells(0), y: cells(0), w: cells(1), h: cells(1) })).optional(),
    seeded_from: z.strictObject({ collector: z.string(), group_id: z.string(), label: z.string(), added_at: z.string() }).optional(),
  }),
  own_calls: "the context calls (add_context, rename_context, move_context, set_context_archived, remove_context and the rest)",
});

// ── Reading ──────────────────────────────────────────────────────────────────

const most_kept_found = 50;

function as_item(row: typeof items.$inferSelect): Item {
  let detail: Record<string, string> = {};
  try {
    detail = JSON.parse(row.detail) as Record<string, string>;
  } catch {
    detail = {};
  }
  return { ...row, detail };
}

export function list_contexts(database: SqlDatabase, include_archived = false): ContextSummary[] {
  const db = drizzle_of(database);
  const counts = new Map(
    db
      .select({ context_id: context_items.context_id, total: count() })
      .from(context_items)
      .groupBy(context_items.context_id)
      .all()
      .map((row) => [row.context_id, row.total]),
  );
  return db
    .select()
    .from(contexts)
    .where(include_archived ? undefined : eq(contexts.is_archived, 0))
    .orderBy(asc(contexts.position), asc(contexts.name))
    .all()
    .map((row) => ({ id: row.id, parent_id: row.parent_id, name: row.name, position: row.position, is_archived: row.is_archived === 1, item_count: counts.get(row.id) ?? 0 }));
}

// A context as the tree reads it, Global with no parent and any other with none, as a row not yet synced, under Global.
export function context_row(database: SqlDatabase, id: string): ContextRow {
  const row = drizzle_of(database).select().from(contexts).where(eq(contexts.id, String(id ?? ""))).get();
  if (!row) throw new Error(`There is no context ${id}.`);
  return row;
}

// The contexts holding each item, by item id.
export function holders_of(database: SqlDatabase, item_ids: string[]): Map<string, { id: string; name: string }[]> {
  const holders = new Map<string, { id: string; name: string }[]>();
  if (item_ids.length === 0) return holders;
  const rows = drizzle_of(database)
    .select({ item_id: context_items.item_id, id: contexts.id, name: contexts.name })
    .from(context_items)
    .innerJoin(contexts, eq(contexts.id, context_items.context_id))
    .where(inArray(context_items.item_id, item_ids))
    .orderBy(asc(contexts.name))
    .all();
  for (const row of rows) holders.set(row.item_id, [...(holders.get(row.item_id) ?? []), { id: row.id, name: row.name }]);
  return holders;
}

export function get_context(database: SqlDatabase, id: string): ContextDetail {
  const row = context_row(database, id);
  const rows = drizzle_of(database)
    .select({ item: items, note: context_items.note, added_at: context_items.added_at, via: context_items.via })
    .from(context_items)
    .innerJoin(items, eq(items.id, context_items.item_id))
    .where(eq(context_items.context_id, id))
    .orderBy(desc(context_items.added_at))
    .all();
  const holders = holders_of(database, rows.map((each) => each.item.id));
  const feeds = feeds_of(database, id);
  const label_of = new Map(feeds.map((feed) => [feed_key(feed.collector, feed.feed_id), feed.label]));
  const held: ContextItem[] = rows.map((each) => ({
    ...as_item(each.item),
    note: each.note,
    added_at: each.added_at,
    also_in: (holders.get(each.item.id) ?? []).filter((holder) => holder.id !== id),
    via_label: each.via ? (label_of.get(each.via) ?? "") : "",
  }));
  return {
    id: row.id,
    parent_id: row.parent_id,
    name: row.name,
    position: row.position,
    is_archived: row.is_archived === 1,
    created_at: row.created_at,
    item_count: held.length,
    items: held,
    feeds,
    ...view_of(database, id),
    seeded_from: seed_of(database, id),
  };
}

function context_attributes(database: SqlDatabase, context_id: string): Record<string, unknown> {
  return attributes_of(database, [context_id]).get(context_id) ?? {};
}

export function seed_of(database: SqlDatabase, context_id: string): SeededFrom | null {
  const seed = context_attributes(database, context_id).seeded_from as Partial<SeededFrom> | undefined;
  return seed && typeof seed === "object" ? { collector: String(seed.collector ?? ""), group_id: String(seed.group_id ?? ""), label: String(seed.label ?? "") } : null;
}

// The group in another app a context's children were made from, or null to forget it.
export function set_seed(database: SqlDatabase, context_id: string, seed: (SeededFrom & { added_at: string }) | null): void {
  context_row(database, context_id);
  set_entry_attributes(database, context_id, { seeded_from: seed });
}

export function view_of(database: SqlDatabase, context_id: string): { view: ContextView; card_places: CardPlace[] } {
  const attributes = context_attributes(database, context_id);
  const view = (context_views as readonly unknown[]).includes(attributes.view) ? (attributes.view as ContextView) : "list";
  return { view, card_places: Array.isArray(attributes.card_places) ? (attributes.card_places as CardPlace[]) : [] };
}

// How the page shows a context's items: attributes that leave the context's row, and so its History, as they are.
export function save_view(database: SqlDatabase, context_id: string, values: { view?: ContextView; card_places?: CardPlace[] }): void {
  context_row(database, context_id);
  set_entry_attributes(database, context_id, values);
}

// A place is whole cells within reason; anything else is refused before it reaches other devices.
export function checked_places(places: CardPlace[]): CardPlace[] {
  const whole = (value: unknown, least: number) => Number.isInteger(value) && (value as number) >= least && (value as number) <= 1000;
  for (const place of places) {
    if (typeof place.id !== "string" || !whole(place.x, 0) || !whole(place.y, 0) || !whole(place.w, 1) || !whole(place.h, 1)) throw new Error("A card's place is whole cells: a column, a row, a width and a height.");
  }
  return places.map(({ id, x, y, w, h }) => ({ id, x, y, w, h }));
}

export function feeds_of(database: SqlDatabase, context_id: string): FollowedFeed[] {
  return drizzle_of(database)
    .select({ collector: context_feeds.collector, feed_id: context_feeds.feed_id, label: context_feeds.label, added_at: context_feeds.added_at })
    .from(context_feeds)
    .where(eq(context_feeds.context_id, context_id))
    .orderBy(asc(context_feeds.added_at))
    .all();
}

// Items already kept whose title, snippet or address holds the text, with the contexts holding each.
export function search_kept_items(database: SqlDatabase, query: string): KeptItem[] {
  const pattern = `%${query.trim()}%`;
  const rows = drizzle_of(database)
    .select()
    .from(items)
    .where(or(like(items.title, pattern), like(items.snippet, pattern), like(items.uri, pattern)))
    .orderBy(desc(items.created_at))
    .limit(most_kept_found)
    .all();
  const holders = holders_of(database, rows.map((row) => row.id));
  return rows.map((row) => ({ ...as_item(row), contexts: holders.get(row.id) ?? [] })).filter((item) => item.contexts.length > 0);
}

export function get_item(database: SqlDatabase, id: string): KeptItem {
  const row = drizzle_of(database).select().from(items).where(eq(items.id, id)).get();
  if (!row) throw new Error(`There is no item ${id}.`);
  return { ...as_item(row), contexts: holders_of(database, [id]).get(id) ?? [] };
}

// ── Writing ──────────────────────────────────────────────────────────────────

export function now(): string {
  return new Date().toISOString();
}

function next_position(database: SqlDatabase, parent_id: string): number {
  const row = drizzle_of(database)
    .select({ last: sql<number | null>`max(${contexts.position})` })
    .from(contexts)
    .where(eq(contexts.parent_id, parent_id))
    .get();
  return Number(row?.last ?? -1) + 1;
}

// Who a context is recorded as made by: the user at the page, or the engine or program that called. A context is
// accepted whoever makes it, under the context calls' own levels.
function context_maker(): "user" | "engine" | "program" {
  const caller = current_caller();
  return caller === "engine" || caller === "program" ? caller : "user";
}

// Marks a context's entry as changed, with its new title when given.
function touch(database: SqlDatabase, id: string, set: { title?: string } = {}): void {
  drizzle_of(database)
    .update(entries)
    .set({ ...set, changed_at: now() })
    .where(eq(entries.id, id))
    .run();
}

function checked_name(name: unknown): string {
  if (!String(name ?? "").trim()) throw new Error("Give the context a name.");
  return checked_title(name);
}

// Every context goes under another; null or none given puts it directly under Global.
export function add_context(database: SqlDatabase, name: string, given_parent: string | null = null): string {
  const title = checked_name(name);
  const parent_id = context_or_global(given_parent);
  context_row(database, parent_id);
  return insert_entry(database, { type: context_type, title, body: "", attributes: { parent_id, position: next_position(database, parent_id), archived: false }, status: "accepted", made_by: context_maker() });
}

export function rename_context(database: SqlDatabase, id: string, name: string): void {
  const title = checked_name(name);
  if (context_row(database, id).name !== title) touch(database, id, { title });
}

export function set_context_archived(database: SqlDatabase, id: string, is_archived: boolean): void {
  context_row(database, id);
  if (id === global_context_id) throw new Error(global_fixed);
  if (set_entry_attributes(database, id, { archived: is_archived === true })) touch(database, id);
}

// The ids of a context and every context inside it.
export function subtree_of(database: SqlDatabase, id: string): string[] {
  const all = drizzle_of(database).select({ id: contexts.id, parent_id: contexts.parent_id }).from(contexts).all();
  const found = [id];
  for (let index = 0; index < found.length; index++) for (const row of all) if (row.parent_id === found[index] && !found.includes(row.id)) found.push(row.id);
  return found;
}

export const global_fixed = "Global is the root that holds every other context, so it cannot be moved, archived or deleted; it can be renamed.";

export function move_context(database: SqlDatabase, id: string, given_parent: string | null, position: number | null = null): void {
  context_row(database, id);
  if (id === global_context_id) throw new Error(global_fixed);
  const parent_id = context_or_global(given_parent);
  if (subtree_of(database, id).includes(parent_id)) throw new Error("A context cannot go inside itself.");
  context_row(database, parent_id);
  if (set_entry_attributes(database, id, { parent_id, position: position ?? next_position(database, parent_id) })) touch(database, id);
}

// Told, after contexts are removed, which items they left in no context at all, such as CODEX's own conversations,
// which go with the last context holding them.
type ItemsLeft = (database: SqlDatabase, item_ids: string[]) => void;

const items_left_listeners: ItemsLeft[] = [];

export function when_items_left(listener: ItemsLeft): void {
  if (!items_left_listeners.includes(listener)) items_left_listeners.push(listener);
}

export function remove_context(database: SqlDatabase, id: string): void {
  context_row(database, id);
  if (id === global_context_id) throw new Error(global_fixed);
  const removed = subtree_of(database, id);
  const db = drizzle_of(database);
  const held = db.select({ item_id: context_items.item_id }).from(context_items).where(inArray(context_items.context_id, removed)).all().map((row) => row.item_id);
  const elsewhere = new Set(held.length > 0 ? db.select({ item_id: context_items.item_id }).from(context_items).where(and(inArray(context_items.item_id, held), notInArray(context_items.context_id, removed))).all().map((row) => row.item_id) : []);
  db.delete(context_items).where(inArray(context_items.context_id, removed)).run();
  db.delete(context_feeds).where(inArray(context_feeds.context_id, removed)).run();
  // Guidance part_of only the contexts removed goes with them, since guidance part_of no context is given everywhere.
  for (const each of own_guidance(database, removed)) delete_entry_rows(database, each);
  for (const each of removed) delete_entry_rows(database, each);
  const left = [...new Set(held)].filter((item_id) => !elsewhere.has(item_id));
  if (left.length > 0) for (const listener of items_left_listeners) listener(database, left);
}

// The guidance entries part_of some of the contexts given and of no other context.
function own_guidance(database: SqlDatabase, removed: string[]): string[] {
  const db = drizzle_of(database);
  const guidance = new Set(db.select({ id: entries.id }).from(entries).where(eq(entries.type, guidance_type)).all().map((row) => row.id));
  const parts = db.select({ from_id: entry_links.from_id, to_id: entry_links.to_id }).from(entry_links).where(eq(entry_links.type, "part_of")).all().filter((link) => guidance.has(link.from_id));
  const gone = new Set(removed);
  const in_removed = new Set(parts.filter((link) => gone.has(link.to_id)).map((link) => link.from_id));
  const elsewhere = new Set(parts.filter((link) => !gone.has(link.to_id)).map((link) => link.from_id));
  return [...in_removed].filter((id) => !elsewhere.has(id)).sort();
}

// Keeps what the collector said of the item, adding it the first time; the note and contexts stay as they are.
export function keep_item(database: SqlDatabase, collector: string, found: FoundItem): string {
  if (!found.source_id) throw new Error("The item has no id in its own app.");
  if (!found.title?.trim()) throw new Error("The item has no title.");
  const id = item_id_of(collector, found.source_id);
  const values = {
    kind: found.kind,
    title: found.title.trim(),
    snippet: found.snippet ?? "",
    uri: found.uri ?? "",
    status: found.status ?? "",
    detail: JSON.stringify(found.detail ?? {}),
    seen_at: now(),
  };
  drizzle_of(database)
    .insert(items)
    .values({ id, collector, source_id: found.source_id, created_at: now(), ...values })
    .onConflictDoUpdate({ target: items.id, set: values })
    .run();
  return id;
}

// Adds the item to each context given that does not hold it yet; the item itself stays in its own app.
export function add_item(database: SqlDatabase, context_ids: string[], collector: string, found: FoundItem, note = ""): string {
  if (context_ids.length === 0) throw new Error("Pick at least one context.");
  if (collector === conversation_collector) throw new Error("A conversation is started in the Assistant pane; add_item_to_contexts puts one in more contexts.");
  if (collector === blueprint_collector) throw new Error("A blueprint is written with add_blueprint; add_item_to_contexts makes one apply in more contexts.");
  if (collector === finding_collector) throw new Error("A finding is saved only by the Research interests job; add_item_to_contexts puts one in more contexts.");
  for (const context_id of context_ids) context_row(database, context_id);
  return in_transaction(database, () => {
    const item_id = keep_item(database, collector, found);
    for (const context_id of context_ids) {
      // Adding by hand an item a feed brought keeps it there when the feed lets it go.
      drizzle_of(database).insert(context_items).values({ context_id, item_id, note, added_at: now() }).onConflictDoUpdate({ target: [context_items.context_id, context_items.item_id], set: { via: "" } }).run();
    }
    return item_id;
  });
}

export async function add_manual_item(database: SqlDatabase, context_ids: string[], collector: string, values: Record<string, string>, note = ""): Promise<string> {
  const source = await collector_of(database, collector);
  if (!source.manual) throw new Error(`The ${source.label} collector does not take items typed in by hand.`);
  return add_item(database, context_ids, collector, source.manual.make(values), note);
}

// A note makes the item the user's own, so a feed that lets it go leaves it.
export function set_item_note(database: SqlDatabase, context_id: string, item_id: string, note: string): void {
  drizzle_of(database)
    .update(context_items)
    .set(note.trim() ? { note, via: "" } : { note })
    .where(and(eq(context_items.context_id, context_id), eq(context_items.item_id, item_id)))
    .run();
}

// A conversation or a blueprint is CODEX's own, so it is never left in no context by this: it is deleted with its own call.
export function remove_item(database: SqlDatabase, context_id: string, item_id: string): void {
  const db = drizzle_of(database);
  const memberships = db.select({ context_id: context_items.context_id }).from(context_items).where(eq(context_items.item_id, item_id)).all();
  const is_last = memberships.length === 1 && memberships[0]!.context_id === context_id;
  const collector = is_last ? db.select({ collector: items.collector }).from(items).where(eq(items.id, item_id)).get()?.collector : undefined;
  if (collector === conversation_collector) throw new Error("This is the last context holding that conversation; delete it with delete_conversation, or move it with move_item.");
  // A blueprint left in no context would apply everywhere, as one in Global does, so that is only done on purpose, with place_blueprint.
  if (collector === blueprint_collector) throw new Error("This is the last context holding that blueprint; delete it with remove_blueprint, move it with move_item, or make it apply everywhere on its page.");
  db.delete(context_items)
    .where(and(eq(context_items.context_id, context_id), eq(context_items.item_id, item_id)))
    .run();
}

function kept_item_row(database: SqlDatabase, item_id: string) {
  const row = drizzle_of(database).select().from(items).where(eq(items.id, item_id)).get();
  if (!row) throw new Error(`There is no item ${item_id}.`);
  if (row.collector === conversation_collector && row.status === "missing") throw new Error("That conversation was deleted.");
  if (row.collector === blueprint_collector && row.status === "missing") throw new Error("That blueprint was deleted.");
  return row;
}

// Puts an item CODEX already keeps, such as one in another context, in more contexts.
export function add_item_to_contexts(database: SqlDatabase, item_id: string, context_ids: string[], note = ""): void {
  if (context_ids.length === 0) throw new Error("Pick at least one context.");
  kept_item_row(database, item_id);
  for (const context_id of context_ids) context_row(database, context_id);
  in_transaction(database, () => {
    for (const context_id of context_ids) drizzle_of(database).insert(context_items).values({ context_id, item_id, note, added_at: now() }).onConflictDoNothing().run();
  });
}

// Moves an item from one context to another, its note with it; one the other already holds keeps that note.
export function move_item(database: SqlDatabase, context_id: string, item_id: string, to_context_id: string): void {
  kept_item_row(database, item_id);
  context_row(database, context_id);
  context_row(database, to_context_id);
  if (to_context_id === context_id) return;
  const db = drizzle_of(database);
  const membership = db.select().from(context_items).where(and(eq(context_items.context_id, context_id), eq(context_items.item_id, item_id))).get();
  if (!membership) throw new Error("That context does not hold that item.");
  in_transaction(database, () => {
    db.insert(context_items).values({ context_id: to_context_id, item_id, note: membership.note, added_at: now() }).onConflictDoNothing().run();
    db.delete(context_items).where(and(eq(context_items.context_id, context_id), eq(context_items.item_id, item_id))).run();
  });
}

// ── Global ───────────────────────────────────────────────────────────────────

// Where History keeps a context's versions, each a snapshot of its row and its memberships.
const context_versions = "context_history_versions";

// After Global's step, which ran with the triggers off: takes back what History has not seen, for ensure_global to redo.
export function hand_global_moves_to_ensure_global(database: SqlDatabase): void {
  const has_history = database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(context_versions) !== undefined;
  const latest = (item: string) => `(SELECT snapshot FROM ${context_versions} AS version WHERE version.item_id = ${item} ORDER BY changed_at DESC, id DESC LIMIT 1)`;
  const global_seen = has_history && database.prepare(`SELECT 1 FROM ${context_versions} WHERE item_id = ?`).get(global_context_id) !== undefined;
  if (!global_seen) {
    for (const table of ["context_items", "context_feeds", "context_views", "context_seeds"]) database.prepare(`DELETE FROM ${table} WHERE context_id = ?`).run(global_context_id);
    database.prepare("DELETE FROM contexts WHERE id = ?").run(global_context_id);
  }
  const last_seen_on_top = has_history ? ` AND json_extract(${latest("contexts.id")}, '$.contexts[0].parent_id') IS NULL` : "";
  database.prepare(`UPDATE contexts SET parent_id = NULL WHERE parent_id = ?${last_seen_on_top}`).run(global_context_id);
}

// Makes and keeps Global the root, after the migrations so sync sends it and History keeps it: the fixed entry
// `global`, accepted, never retired, with no parent and never archived; every other context with no parent, a parent
// that is gone, or caught in a cycle that two devices' moves made, under it; and CODEX's own conversations and
// blueprints in no context held by it. Sync can bring any of these, so this runs on every open and write; the fixed id,
// the attributes' keys and the memberships' keys make every device write the same values, so sync merges them. It
// writes only what is out of place.
export function ensure_global(database: SqlDatabase): void {
  ensure_fixed_entry(database, { id: global_context_id, type: context_type, title: "Global", attributes: { position: 0, archived: false } });
  const db = drizzle_of(database);
  const global = db.select().from(entries).where(eq(entries.id, global_context_id)).get()!;
  if (global.type === context_type && (global.status !== "accepted" || global.retired_at !== "" || global.is_fixed !== 1)) {
    db.update(entries).set({ status: "accepted", retired_at: "", is_fixed: 1 }).where(eq(entries.id, global_context_id)).run();
  }
  const ids = db.select({ id: entries.id }).from(entries).where(eq(entries.type, context_type)).all().map((row) => row.id);
  const attributes = attributes_of(database, ids);
  const own = attributes.get(global_context_id) ?? {};
  if ("parent_id" in own || own.archived === true) set_entry_attributes(database, global_context_id, { parent_id: null, ...(own.archived === true ? { archived: false } : {}) });
  for (const id of out_of_tree(ids, attributes)) set_entry_attributes(database, id, { parent_id: global_context_id });
  const held = db.selectDistinct({ item_id: context_items.item_id }).from(context_items);
  const loose = db
    .select({ id: items.id })
    .from(items)
    .where(and(inArray(items.collector, [conversation_collector, blueprint_collector]), ne(items.status, "missing"), notInArray(items.id, held)))
    .all();
  for (const row of loose) db.insert(context_items).values({ context_id: global_context_id, item_id: row.id, note: "", added_at: now() }).onConflictDoNothing().run();
}

// The contexts other than Global whose way up does not reach it: one with no parent, a parent that is no context, or
// every context of a cycle, so each device moves the same ones.
function out_of_tree(ids: string[], attributes: Map<string, Record<string, unknown>>): string[] {
  const parent_of = new Map(ids.map((id) => [id, attributes.get(id)?.parent_id]));
  const out = new Set<string>();
  for (const id of ids) {
    if (id === global_context_id) continue;
    const parent = parent_of.get(id);
    if (typeof parent !== "string" || !parent_of.has(parent)) {
      out.add(id);
      continue;
    }
    const path: string[] = [];
    for (let at: string | undefined = id; at !== undefined && at !== global_context_id; at = parent_of.get(at) as string | undefined) {
      const seen = path.indexOf(at);
      if (seen >= 0) {
        for (const member of path.slice(seen)) out.add(member);
        break;
      }
      path.push(at);
      if (typeof parent_of.get(at) !== "string" || !parent_of.has(parent_of.get(at) as string)) break;
    }
  }
  return [...out].sort();
}

// ── Carrying over ────────────────────────────────────────────────────────────

// A context as an export holds it: the columns contexts were kept in before they became entries.
export interface ContextExportRow {
  id: string;
  parent_id?: string | null;
  name: string;
  notes?: string;
  position?: number;
  is_archived?: number | boolean;
  created_at?: string;
}

// Writes a context under the id given, as an import or the owner's one-off copy brings it: made when it is not there,
// otherwise set to what is given. Global keeps its place at the root.
export function put_context(database: SqlDatabase, row: ContextExportRow, extra: { view?: ContextView; card_places?: CardPlace[]; seeded_from?: SeededFrom & { added_at: string } } = {}): "added" | "changed" | "same" {
  const id = String(row.id ?? "").trim();
  if (!id) throw new Error("A context needs an id.");
  const title = checked_name(row.name);
  const is_global = id === global_context_id;
  const attributes: Record<string, unknown> = {
    ...(is_global ? {} : { parent_id: row.parent_id || global_context_id, archived: row.is_archived === true || Number(row.is_archived) === 1 }),
    position: Number(row.position ?? 0) || 0,
    // Notes an older export holds are kept in the unused attribute, for the owner's one-off copy into guidance entries.
    ...(typeof row.notes === "string" && row.notes.trim() ? { notes: row.notes } : {}),
    ...((context_views as readonly unknown[]).includes(extra.view) ? { view: extra.view } : {}),
    ...(extra.card_places ? { card_places: checked_places(extra.card_places) } : {}),
    ...(extra.seeded_from ? { seeded_from: extra.seeded_from } : {}),
  };
  const existing = drizzle_of(database).select().from(entries).where(eq(entries.id, id)).get();
  if (existing && existing.type !== context_type) throw new Error(`${id} is already a ${existing.type} entry, not a context.`);
  if (!existing) {
    insert_entry(database, { id, type: context_type, title, body: "", attributes, status: "accepted", made_by: context_maker(), ...(row.created_at ? { created_at: String(row.created_at) } : {}) });
    return "added";
  }
  const changed = set_entry_attributes(database, id, attributes);
  if (!changed && existing.title === title) return "same";
  touch(database, id, { title });
  return "changed";
}
