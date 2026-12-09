// The tree of nodes and the items filed under them: every entry is a node, sitting under a home parent and under any
// clones' parents by rows of `entry_parents`; reading the tree and what each node holds, writing them, and keeping
// Global at the root of one tree with no cycle.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, asc, count, desc, eq, inArray, like, ne, notInArray, or } from "@x-tech-laboratories/x-app/drizzle";
import { in_transaction, type SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { feed_key, item_id_of, type FoundItem } from "../collectors/collector.ts";
import { conversation_collector } from "../conversations/model.ts";
import { current_caller } from "../caller.ts";
import { item_type, longest_entry_title, note_type, type EntryMakerInput, type ExternalRef } from "../entries/model.ts";
import { add_clone, all_parent_rows, children_by_parent, parents_of, remove_parent_row, set_home, with_beneath, type ParentRow } from "../entries/parents.ts";
import { attributes_of, attributes_json, checked_title, now as entry_now, parse_attributes } from "../entries/records.ts";
import { entries, entry_parents } from "../entries/schema.ts";
import { node_attributes } from "../entries/types.ts";
import { ensure_fixed_entry, guard_node_write, insert_entry, remove_node, set_entry_attributes, when_items_left, with_maker_sources } from "../entries/writing.ts";
import { drizzle_of } from "../feature.ts";
import { as_direction, context_or_global, global_context_id, old_context_type, type CardPlace, type ContextDetail, type ContextItem, type ContextSummary, type ContextView, type FiledItemEntry, type FollowedFeed, type Item, type KeptItem, type NodeParent, type NodeResearch, type SeededFrom } from "./model.ts";
import { context_feeds, filed_items, items } from "./schema.ts";
import { tree_nodes, type TreeNodeRow } from "./tree.ts";
import { collector_of } from "./feeds.ts";

export { when_items_left };

// ── Reading ──────────────────────────────────────────────────────────────────

const most_kept_found = 50;
const node_views = ["list", "cards", "grouped", "graph"] as const;

function as_item(row: typeof items.$inferSelect): Item {
  let detail: Record<string, string> = {};
  try {
    detail = JSON.parse(row.detail) as Record<string, string>;
  } catch {
    detail = {};
  }
  return { ...row, detail };
}

// An item filed by its id alone, which CODEX keeps no pointer to: its app from the id, and nothing more.
function pointer_item(item_id: string, added_at: string): Item {
  const at = item_id.indexOf(":");
  const collector = at > 0 ? item_id.slice(0, at) : "";
  return { id: item_id, collector, source_id: at > 0 ? item_id.slice(at + 1) : item_id, kind: "link", title: item_id, snippet: "", uri: "", status: "", detail: {}, seen_at: "", created_at: added_at };
}

// The clones of each node: the parents other than its home, by node id.
function clones_by_node(rows: ParentRow[]): Map<string, string[]> {
  const clones = new Map<string, string[]>();
  for (const row of rows.filter((each) => each.is_home === 0).sort((first, second) => first.parent_id.localeCompare(second.parent_id))) clones.set(row.child_id, [...(clones.get(row.child_id) ?? []), row.parent_id]);
  return clones;
}

// Every node of the tree, Global first among its own, each with its home parent, its place, the parents it is cloned
// under, and how many items are filed under it; archived ones and external item nodes only when asked.
export function list_contexts(database: SqlDatabase, include_archived = false, include_items = false): ContextSummary[] {
  const db = drizzle_of(database);
  const counts = new Map(
    db
      .select({ node_id: filed_items.node_id, total: count() })
      .from(filed_items)
      .groupBy(filed_items.node_id)
      .all()
      .map((row) => [row.node_id, row.total]),
  );
  const clones = clones_by_node(all_parent_rows(database));
  const conditions = [...(include_archived ? [] : [eq(tree_nodes.is_archived, 0)]), ...(include_items ? [] : [ne(tree_nodes.type, item_type)])];
  return db
    .select()
    .from(tree_nodes)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(tree_nodes.position), asc(tree_nodes.name))
    .all()
    .map((row) => ({
      id: row.id,
      parent_id: row.parent_id,
      name: row.name,
      type: row.type,
      status: row.status,
      position: row.position,
      is_archived: row.is_archived === 1,
      item_count: counts.get(row.id) ?? 0,
      also_under: clones.get(row.id) ?? [],
    }));
}

// A node as the tree reads it, Global with no parent and any other whose home row is missing, as one not yet synced,
// under Global.
export function context_row(database: SqlDatabase, id: string): TreeNodeRow {
  const row = drizzle_of(database).select().from(tree_nodes).where(eq(tree_nodes.id, String(id ?? ""))).get();
  if (!row) throw new Error(`There is no node ${id} in the tree.`);
  return row;
}

// The nodes each item is filed under, by item id.
export function holders_of(database: SqlDatabase, item_ids: string[]): Map<string, { id: string; name: string }[]> {
  const holders = new Map<string, { id: string; name: string }[]>();
  if (item_ids.length === 0) return holders;
  const rows = drizzle_of(database)
    .select({ item_id: filed_items.item_id, id: tree_nodes.id, name: tree_nodes.name })
    .from(filed_items)
    .innerJoin(tree_nodes, eq(tree_nodes.id, filed_items.node_id))
    .where(inArray(filed_items.item_id, item_ids))
    .orderBy(asc(tree_nodes.name))
    .all();
  for (const row of rows) holders.set(row.item_id, [...(holders.get(row.item_id) ?? []), { id: row.id, name: row.name }]);
  return holders;
}

// The items filed under a node, newest first, each as CODEX keeps it or, for one it keeps no pointer to, by its id,
// with what the checks found and the other nodes it is filed under.
export function filed_under(database: SqlDatabase, id: string, feeds: FollowedFeed[] = feeds_of(database, id)): ContextItem[] {
  const rows = drizzle_of(database)
    .select({ filed: filed_items, item: items, found: entry_parents.found, restates: entry_parents.restates })
    .from(filed_items)
    .leftJoin(items, eq(items.id, filed_items.item_id))
    .leftJoin(entry_parents, and(eq(entry_parents.child_id, filed_items.item_id), eq(entry_parents.parent_id, filed_items.node_id)))
    .where(eq(filed_items.node_id, id))
    .orderBy(desc(filed_items.added_at), asc(filed_items.item_id))
    .all();
  const holders = holders_of(database, rows.map((each) => each.filed.item_id));
  const label_of = new Map(feeds.map((feed) => [feed_key(feed.collector, feed.feed_id), feed.label]));
  return rows.map(({ filed, item, found, restates }) => ({
    ...(item ? as_item(item) : pointer_item(filed.item_id, filed.added_at)),
    note: filed.note,
    added_at: filed.added_at,
    also_in: (holders.get(filed.item_id) ?? []).filter((holder) => holder.id !== id),
    via_label: filed.via ? (label_of.get(filed.via) ?? "") : "",
    is_kept: item !== null,
    found: found === null ? null : found === 1,
    restates: restates ?? "",
  }));
}

// Every kept or filed item across all contexts, with the context ids and notes where each item is filed.
export function list_filed_items(database: SqlDatabase): FiledItemEntry[] {
  const kept = drizzle_of(database).select().from(items).orderBy(desc(items.created_at), asc(items.id)).all();
  const filings = drizzle_of(database).select().from(filed_items).orderBy(desc(filed_items.added_at), asc(filed_items.item_id)).all();
  const by_id = new Map<string, FiledItemEntry>();
  for (const row of kept) {
    const item = as_item(row);
    by_id.set(item.id, { ...item, node_ids: [], notes_by_node: {}, added_at: item.created_at });
  }
  for (const filing of filings) {
    let entry = by_id.get(filing.item_id);
    if (!entry) {
      entry = { ...pointer_item(filing.item_id, filing.added_at), node_ids: [], notes_by_node: {}, added_at: filing.added_at };
      by_id.set(filing.item_id, entry);
    }
    if (!entry.node_ids.includes(filing.node_id)) entry.node_ids.push(filing.node_id);
    if (filing.note) entry.notes_by_node[filing.node_id] = filing.note;
    if (filing.added_at > entry.added_at) entry.added_at = filing.added_at;
  }
  return [...by_id.values()].sort((first, second) => second.added_at.localeCompare(first.added_at) || first.title.localeCompare(second.title));
}

function external_of(database: SqlDatabase, row: TreeNodeRow, entry: typeof entries.$inferSelect): Item | null {
  const item_row = drizzle_of(database).select().from(items).where(eq(items.id, row.id)).get();
  if (item_row) return as_item(item_row);
  const ext = parse_attributes(entry.attributes).external as Partial<ExternalRef> | undefined;
  if (!ext || typeof ext !== "object" || !ext.collector || !ext.source_id) return null;
  return {
    id: row.id,
    collector: String(ext.collector),
    source_id: String(ext.source_id),
    kind: String(ext.kind ?? "item"),
    title: row.name,
    snippet: "",
    uri: String(ext.uri ?? ""),
    status: "",
    detail: {},
    seen_at: entry.changed_at,
    created_at: entry.created_at,
  };
}

function research_of(entry: typeof entries.$inferSelect): NodeResearch | null {
  const attrs = parse_attributes(entry.attributes);
  if (attrs.research_enabled === undefined && attrs.research_query === undefined && attrs.researched_at === undefined) return null;
  return {
    enabled: attrs.research_enabled === true,
    query: typeof attrs.research_query === "string" ? attrs.research_query : "",
    researched_at: typeof attrs.researched_at === "string" ? attrs.researched_at : "",
  };
}

export function get_context(database: SqlDatabase, id: string): ContextDetail {
  const row = context_row(database, id);
  const entry = drizzle_of(database).select().from(entries).where(eq(entries.id, row.id)).get()!;
  const feeds = feeds_of(database, id);
  const held = filed_under(database, id, feeds);
  const parents: NodeParent[] = parents_of(database, id).map((parent) => ({ id: parent.parent_id, name: drizzle_of(database).select({ name: tree_nodes.name }).from(tree_nodes).where(eq(tree_nodes.id, parent.parent_id)).get()?.name ?? parent.parent_id, is_home: parent.is_home === 1 }));
  return {
    id: row.id,
    parent_id: row.parent_id,
    name: row.name,
    type: row.type,
    status: row.status,
    body: entry.body,
    made_by: entry.made_by,
    changed_at: entry.changed_at,
    position: row.position,
    is_archived: row.is_archived === 1,
    created_at: row.created_at,
    item_count: held.length,
    items: held,
    feeds,
    parents,
    also_under: parents.filter((parent) => !parent.is_home).map((parent) => parent.id),
    ...view_of(database, id),
    seeded_from: seed_of(database, id),
    external: external_of(database, row, entry),
    research: research_of(entry),
  };
}

function context_attributes(database: SqlDatabase, context_id: string): Record<string, unknown> {
  return attributes_of(database, [context_id]).get(context_id) ?? {};
}

export function seed_of(database: SqlDatabase, context_id: string): SeededFrom | null {
  const seed = context_attributes(database, context_id).seeded_from as Partial<SeededFrom> | undefined;
  return seed && typeof seed === "object" ? { collector: String(seed.collector ?? ""), group_id: String(seed.group_id ?? ""), label: String(seed.label ?? "") } : null;
}

// The group in another app a node's children were made from, or null to forget it.
export function set_seed(database: SqlDatabase, context_id: string, seed: (SeededFrom & { added_at: string }) | null): void {
  context_row(database, context_id);
  set_entry_attributes(database, context_id, { seeded_from: seed });
}

export function view_of(database: SqlDatabase, context_id: string): { view: ContextView; card_places: CardPlace[] } {
  const attributes = context_attributes(database, context_id);
  const view = (node_views as readonly unknown[]).includes(attributes.view) ? (attributes.view as ContextView) : "list";
  return { view, card_places: Array.isArray(attributes.card_places) ? (attributes.card_places as CardPlace[]) : [] };
}

// How the page shows a node's items: attributes that leave the node's row, and so its History, as they are.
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
    .select({ collector: context_feeds.collector, feed_id: context_feeds.feed_id, label: context_feeds.label, added_at: context_feeds.added_at, direction: context_feeds.direction })
    .from(context_feeds)
    .where(eq(context_feeds.context_id, context_id))
    .orderBy(asc(context_feeds.added_at))
    .all()
    .map((row) => ({ ...row, direction: as_direction(row.direction) }));
}

// Items already kept whose title, snippet or address holds the text, with the nodes each is filed under.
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

// The ids of a node and every node beneath it, through home rows and clones alike.
export function subtree_of(database: SqlDatabase, id: string): string[] {
  return with_beneath(database, [id]);
}

// ── Writing ──────────────────────────────────────────────────────────────────

export function now(): string {
  return entry_now();
}

// Who a node is recorded as made by, and its status: the user's own is accepted, an engine's applied change carries
// its engine/model/sources, and a program through a token or MCP only proposes.
function context_made(maker?: EntryMakerInput): { status: "accepted" | "proposed"; made_by: "user" | "engine" | "program"; engine: string; model: string; sources: string[] } {
  const caller = current_caller();
  if (caller === "program") return { status: "proposed", made_by: "program", engine: "", model: "", sources: [] };
  if (caller === "engine") return { status: "accepted", made_by: "engine", engine: String(maker?.engine ?? ""), model: String(maker?.model ?? ""), sources: Array.isArray(maker?.sources) ? maker.sources.map(String) : [] };
  return { status: "accepted", made_by: "user", engine: "", model: "", sources: [] };
}

// Marks a node's entry as changed, with its new title, body or sources when given.
function touch(database: SqlDatabase, id: string, set: { title?: string; body?: string; sources?: string } = {}): void {
  drizzle_of(database)
    .update(entries)
    .set({ ...set, changed_at: now() })
    .where(eq(entries.id, id))
    .run();
}

function checked_name(name: unknown): string {
  if (!String(name ?? "").trim()) throw new Error("Give it a name.");
  return checked_title(name);
}

// Adds a note under another node, or directly under Global for null or none given, and gives back its id. Names need
// not be unique: two of the same name may sit in different places.
export function add_context(database: SqlDatabase, name: string, given_parent: string | null = null, maker?: EntryMakerInput): string {
  const title = checked_name(name);
  const parent_id = context_or_global(given_parent);
  context_row(database, parent_id);
  const id = insert_entry(database, { type: note_type, title, body: "", attributes: {}, ...context_made(maker) });
  set_home(database, id, parent_id);
  return id;
}

export function rename_context(database: SqlDatabase, id: string, name: string, maker?: EntryMakerInput): void {
  const title = checked_name(name);
  const row = context_row(database, id);
  const entry = guard_node_write(database, id);
  if (row.name !== title) touch(database, id, { title, sources: with_maker_sources(entry, maker) });
}

export function set_context_archived(database: SqlDatabase, id: string, is_archived: boolean): void {
  context_row(database, id);
  if (id === global_context_id) throw new Error(global_fixed);
  guard_node_write(database, id);
  if (set_entry_attributes(database, id, { archived: is_archived === true })) touch(database, id);
}

export const global_fixed = "Global is the root that holds every other node, so it cannot be moved, archived or deleted; it can be renamed.";

// Refuses to put a node under itself or anything beneath it, through home rows and clones alike.
function guard_no_cycle(database: SqlDatabase, id: string, parent_id: string): void {
  if (subtree_of(database, id).includes(parent_id)) throw new Error("A node cannot go under itself or anything beneath it.");
}

// Moves a node's home under another node, or directly under Global for null; a clone it had there becomes its home.
export function move_context(database: SqlDatabase, id: string, given_parent: string | null, position: number | null = null): void {
  context_row(database, id);
  if (id === global_context_id) throw new Error(global_fixed);
  guard_node_write(database, id);
  const parent_id = context_or_global(given_parent);
  guard_no_cycle(database, id, parent_id);
  context_row(database, parent_id);
  set_home(database, id, parent_id, position ?? null);
}

// Puts a node under a second parent as well as its home, as a clone: it is one node shown in both places.
export function add_node_parent(database: SqlDatabase, id: string, parent_id: string): void {
  context_row(database, id);
  if (id === global_context_id) throw new Error(global_fixed);
  guard_node_write(database, id);
  context_row(database, parent_id);
  guard_no_cycle(database, id, parent_id);
  if (parents_of(database, id).some((row) => row.parent_id === parent_id)) throw new Error("It is already under that node.");
  add_clone(database, id, parent_id);
}

// Takes a node out from under one of its second parents; its home stays, and moving it changes that.
export function remove_node_parent(database: SqlDatabase, id: string, parent_id: string): void {
  context_row(database, id);
  guard_node_write(database, id);
  const row = parents_of(database, id).find((each) => each.parent_id === parent_id);
  if (!row) throw new Error("It is not under that node.");
  if (row.is_home === 1) throw new Error("That is its home parent, which its path follows; move it to another home instead.");
  remove_parent_row(database, id, parent_id);
}

// Removes a node and those whose home is beneath it, with what is filed under them; a node beneath also under a
// parent outside stays there. Global cannot be removed.
export function remove_context(database: SqlDatabase, id: string): void {
  const row = context_row(database, id);
  if (id === global_context_id) throw new Error(global_fixed);
  const entry = guard_node_write(database, id);
  if (entry.is_fixed === 1) throw new Error(`“${row.name}” is one CODEX keeps, so it cannot be removed.`);
  remove_node(database, id);
}

// Caps an external item's title to the entry title limit so collector imports never fail on long titles.
function item_title(title: string): string {
  const trimmed = String(title ?? "").replace(/\s+/g, " ").trim();
  return trimmed.length > longest_entry_title ? `${trimmed.slice(0, longest_entry_title - 1)}…` : trimmed;
}

// Mirrors a kept external item into `entries` with `type: "item"` and `attributes.external`, leaving user-owned fields untouched.
function ensure_item_entry(database: SqlDatabase, collector: string, found: Pick<FoundItem, "source_id" | "kind" | "title" | "uri">, created_at?: string): string {
  const id = item_id_of(collector, found.source_id);
  const title = item_title(found.title) || id;
  const external: ExternalRef = { collector, source_id: found.source_id, kind: found.kind, ...(found.uri ? { uri: found.uri } : {}) };
  const db = drizzle_of(database);
  const existing = db.select().from(entries).where(eq(entries.id, id)).get();
  if (!existing) {
    insert_entry(database, {
      id,
      type: item_type,
      title,
      body: "",
      attributes: { external },
      status: "accepted",
      made_by: "user",
      engine: "",
      model: "",
      // CODEX's own conversations carry no app's content.
      sources: collector === conversation_collector ? [] : [collector],
      ...(created_at ? { created_at } : {}),
    });
    return id;
  }
  set_entry_attributes(database, id, { external });
  if (existing.type === item_type && existing.title !== title) touch(database, id, { title });
  return id;
}

// Mirrors a filed_items link into entry_parents: first filing sets home (replacing an implicit Global home), extras add clones.
export function sync_item_parent(database: SqlDatabase, item_id: string, node_id: string, note = "", via = ""): void {
  const db = drizzle_of(database);
  if (!db.select({ id: entries.id }).from(entries).where(eq(entries.id, item_id)).get()) return;
  const current = parents_of(database, item_id);
  const existing = current.find((row) => row.parent_id === node_id);
  if (!existing) {
    const home = current.find((row) => row.is_home === 1);
    if (!home) {
      set_home(database, item_id, node_id);
    } else if (
      home.parent_id === global_context_id &&
      node_id !== global_context_id &&
      !db.select({ node_id: filed_items.node_id }).from(filed_items).where(and(eq(filed_items.node_id, global_context_id), eq(filed_items.item_id, item_id))).get()
    ) {
      set_home(database, item_id, node_id);
    } else {
      add_clone(database, item_id, node_id);
    }
  }
  db.update(entry_parents).set({ note, via }).where(and(eq(entry_parents.child_id, item_id), eq(entry_parents.parent_id, node_id))).run();
}

// Removes a mirrored entry_parents row when an item is unfiled from a node, promoting a remaining parent or falling back to Global.
export function unsync_item_parent(database: SqlDatabase, item_id: string, node_id: string): void {
  const current = parents_of(database, item_id);
  const target = current.find((row) => row.parent_id === node_id);
  if (!target) return;
  if (target.is_home === 0) {
    remove_parent_row(database, item_id, node_id);
    return;
  }
  const other = current.find((row) => row.parent_id !== node_id);
  if (other) set_home(database, item_id, other.parent_id, other.position);
  else if (node_id !== global_context_id) set_home(database, item_id, global_context_id);
}

// Keeps what the collector said of the item, adding it the first time; the note and nodes stay as they are.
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
  ensure_item_entry(database, collector, found);
  return id;
}

// Files the item under each node given that does not hold it yet; the item itself stays in its own app.
export function add_item(database: SqlDatabase, context_ids: string[], collector: string, found: FoundItem, note = ""): string {
  if (context_ids.length === 0) throw new Error("Pick at least one node to file it under.");
  if (collector === conversation_collector) throw new Error("A conversation is started in the Assistant pane; add_item_to_contexts files one under more nodes.");
  for (const context_id of context_ids) context_row(database, context_id);
  return in_transaction(database, () => {
    const item_id = keep_item(database, collector, found);
    for (const node_id of context_ids) {
      // Filing by hand an item a feed brought keeps it there when the feed lets it go.
      drizzle_of(database).insert(filed_items).values({ node_id, item_id, note, added_at: now() }).onConflictDoUpdate({ target: [filed_items.node_id, filed_items.item_id], set: { via: "" } }).run();
      sync_item_parent(database, item_id, node_id, note, "");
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
  const patch = note.trim() ? { note, via: "" } : { note };
  drizzle_of(database)
    .update(filed_items)
    .set(patch)
    .where(and(eq(filed_items.node_id, context_id), eq(filed_items.item_id, item_id)))
    .run();
  drizzle_of(database)
    .update(entry_parents)
    .set(patch)
    .where(and(eq(entry_parents.child_id, item_id), eq(entry_parents.parent_id, context_id)))
    .run();
}

// A conversation is CODEX's own, so it is never left under no node by this: it is deleted with its own call.
export function remove_item(database: SqlDatabase, context_id: string, item_id: string): void {
  const db = drizzle_of(database);
  const filings = db.select({ node_id: filed_items.node_id }).from(filed_items).where(eq(filed_items.item_id, item_id)).all();
  const is_last = filings.length === 1 && filings[0]!.node_id === context_id;
  const collector = is_last ? db.select({ collector: items.collector }).from(items).where(eq(items.id, item_id)).get()?.collector : undefined;
  if (collector === conversation_collector) throw new Error("This is the last node holding that conversation; delete it with delete_conversation, or move it with move_item.");
  db.delete(filed_items)
    .where(and(eq(filed_items.node_id, context_id), eq(filed_items.item_id, item_id)))
    .run();
  unsync_item_parent(database, item_id, context_id);
}

function kept_item_row(database: SqlDatabase, item_id: string) {
  const row = drizzle_of(database).select().from(items).where(eq(items.id, item_id)).get();
  if (!row) throw new Error(`There is no item ${item_id}.`);
  if (row.collector === conversation_collector && row.status === "missing") throw new Error("That conversation was deleted.");
  return row;
}

// Files an item CODEX already keeps, such as one under another node, under more nodes.
export function add_item_to_contexts(database: SqlDatabase, item_id: string, context_ids: string[], note = ""): void {
  if (context_ids.length === 0) throw new Error("Pick at least one node to file it under.");
  kept_item_row(database, item_id);
  for (const context_id of context_ids) context_row(database, context_id);
  in_transaction(database, () => {
    for (const node_id of context_ids) {
      drizzle_of(database).insert(filed_items).values({ node_id, item_id, note, added_at: now() }).onConflictDoNothing().run();
      sync_item_parent(database, item_id, node_id, note, "");
    }
  });
}

// Moves an item from one node to another, its note with it; one the other already holds keeps that note.
export function move_item(database: SqlDatabase, context_id: string, item_id: string, to_context_id: string): void {
  kept_item_row(database, item_id);
  context_row(database, context_id);
  context_row(database, to_context_id);
  if (to_context_id === context_id) return;
  const db = drizzle_of(database);
  const filed = db.select().from(filed_items).where(and(eq(filed_items.node_id, context_id), eq(filed_items.item_id, item_id))).get();
  if (!filed) throw new Error("That item is not filed under that node.");
  in_transaction(database, () => {
    db.insert(filed_items).values({ node_id: to_context_id, item_id, note: filed.note, added_at: now(), found: filed.found, checked_at: filed.checked_at, restates: filed.restates }).onConflictDoNothing().run();
    db.delete(filed_items).where(and(eq(filed_items.node_id, context_id), eq(filed_items.item_id, item_id))).run();
    const checks = db.select({ found: entry_parents.found, checked_at: entry_parents.checked_at, restates: entry_parents.restates }).from(entry_parents).where(and(eq(entry_parents.child_id, item_id), eq(entry_parents.parent_id, context_id))).get();
    sync_item_parent(database, item_id, to_context_id, filed.note, "");
    if (checks) db.update(entry_parents).set(checks).where(and(eq(entry_parents.child_id, item_id), eq(entry_parents.parent_id, to_context_id))).run();
    unsync_item_parent(database, item_id, context_id);
  });
}

// ── Global ───────────────────────────────────────────────────────────────────

// Where History keeps a context's versions, each a snapshot of its row and its memberships.
const context_versions = "context_history_versions";

// After Global's step, which ran with the triggers off: takes back what History has not seen, for ensure_tree to redo.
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

// An entry a device not yet updated keeps as a context, or whose place it keeps in its attributes, as sync brings it:
// it becomes a note, its parent and place taken into its home row. This is a change like any other, so sync sends it on.
function adopt_stray_contexts(database: SqlDatabase): void {
  const strays = database
    .prepare(`SELECT id, type, attributes FROM entries WHERE type = '${old_context_type}' OR json_extract(attributes, '$.parent_id') IS NOT NULL OR json_extract(attributes, '$.position') IS NOT NULL`)
    .all() as { id: string; type: string; attributes: string }[];
  for (const stray of strays) {
    const attributes = parse_attributes(stray.attributes);
    const parent = typeof attributes.parent_id === "string" ? attributes.parent_id : null;
    const exists = parent !== null && drizzle_of(database).select({ id: entries.id }).from(entries).where(eq(entries.id, parent)).get() !== undefined;
    if (stray.id !== global_context_id && exists && parent !== stray.id) set_home(database, stray.id, parent, typeof attributes.position === "number" ? attributes.position : null);
    delete attributes.parent_id;
    delete attributes.position;
    const kept = node_attributes.safeParse(Object.fromEntries(Object.entries(attributes).filter(([key]) => key in node_attributes.shape)));
    const json = attributes_json(stray.type === old_context_type && kept.success ? kept.data : attributes);
    drizzle_of(database).update(entries).set(stray.type === old_context_type ? { type: note_type, attributes: json } : { attributes: json }).where(eq(entries.id, stray.id)).run();
  }
}

// Every node's home row and the clones that are out of place: Global under nothing; rows under a node that is gone
// taken away; a node with no home given its first clone's parent or Global; a node with two homes, as two devices'
// moves make, keeping the newest; every node of a cycle of homes put under Global; and a clone that would close a
// cycle taken away. Every device has the same rows once synced, so each makes the same choices.
function tidy_parents(database: SqlDatabase): void {
  const db = drizzle_of(database);
  const ids = new Set(db.select({ id: entries.id }).from(entries).all().map((row) => row.id));
  // Load parent rows once and keep the in-memory view in sync so clean trees do zero extra DB reads.
  let rows = all_parent_rows(database);
  const drop_row = (target: ParentRow) => {
    remove_parent_row(database, target.child_id, target.parent_id);
    rows = rows.filter((each) => !(each.child_id === target.child_id && each.parent_id === target.parent_id));
  };
  const assign_home = (id: string, parent_id: string, position: number | null = null) => {
    set_home(database, id, parent_id, position);
    const prev = rows.find((each) => each.child_id === id && each.parent_id === parent_id);
    rows = rows.filter((each) => !(each.child_id === id && (each.is_home === 1 || each.parent_id === parent_id)));
    rows.push({ child_id: id, parent_id, position: position ?? prev?.position ?? 0, is_home: 1, added_at: prev?.added_at ?? now(), note: prev?.note ?? "", via: prev?.via ?? "", found: prev?.found ?? null, checked_at: prev?.checked_at ?? "", restates: prev?.restates ?? "" });
  };
  const initial = rows;
  for (const row of initial) if (row.child_id === global_context_id || !ids.has(row.parent_id) || row.child_id === row.parent_id) drop_row(row);
  const by_child = new Map<string, ParentRow[]>();
  for (const row of rows) by_child.set(row.child_id, [...(by_child.get(row.child_id) ?? []), row]);
  for (const id of [...ids].sort()) {
    if (id === global_context_id) continue;
    const own = by_child.get(id) ?? [];
    const homes = own.filter((row) => row.is_home === 1).sort((first, second) => second.added_at.localeCompare(first.added_at) || first.parent_id.localeCompare(second.parent_id));
    if (homes.length > 1) for (const row of homes.slice(1)) drop_row(row);
    else if (homes.length === 0) {
      const clone = own.sort((first, second) => first.parent_id.localeCompare(second.parent_id))[0];
      assign_home(id, clone?.parent_id ?? global_context_id, clone ? clone.position : null);
    }
  }
  // A cycle of homes, as two devices moving two nodes under each other make: each node of it goes under Global.
  const home_of = new Map(rows.filter((row) => row.is_home === 1).map((row) => [row.child_id, row.parent_id]));
  const out = new Set<string>();
  for (const id of [...home_of.keys()].sort()) {
    const path: string[] = [];
    for (let at: string | undefined = id; at !== undefined && at !== global_context_id; at = home_of.get(at)) {
      const seen = path.indexOf(at);
      if (seen >= 0) {
        for (const member of path.slice(seen)) out.add(member);
        break;
      }
      path.push(at);
    }
  }
  for (const id of [...out].sort()) assign_home(id, global_context_id);
  // A clone under its own child or anything beneath it would close a cycle, so it goes.
  const clones = rows.filter((row) => row.is_home === 0).sort((first, second) => first.child_id.localeCompare(second.child_id) || first.parent_id.localeCompare(second.parent_id));
  for (const clone of clones) {
    const without = rows.filter((row) => !(row.child_id === clone.child_id && row.parent_id === clone.parent_id));
    if (with_beneath(database, [clone.child_id], without).includes(clone.parent_id)) drop_row(clone);
  }
}

// Keeps every item a node: an `item` entry for each kept item and each bare id filed under a node (its collector and
// source read from the id), its entry_parents rows following filed_items, a conversation's title following it, and a
// deleted conversation's node gone once nothing holds it.
function sync_item_entries(database: SqlDatabase): void {
  const missing_entries = database
    .prepare(
      "SELECT i.id, i.collector, i.source_id, i.kind, i.title, i.uri, i.created_at FROM items AS i LEFT JOIN entries AS e ON e.id = i.id WHERE e.id IS NULL AND NOT (i.collector = ? AND i.status = 'missing') " +
        "UNION SELECT f.item_id, '', '', 'link', f.item_id, '', min(f.added_at) FROM filed_items AS f LEFT JOIN items AS i ON i.id = f.item_id LEFT JOIN entries AS e ON e.id = f.item_id WHERE i.id IS NULL AND e.id IS NULL GROUP BY f.item_id",
    )
    .all(conversation_collector) as { id: string; collector: string; source_id: string; kind: string; title: string; uri: string; created_at: string }[];
  const renamed = (
    database.prepare("SELECT e.id, e.title AS was, i.title FROM items AS i INNER JOIN entries AS e ON e.id = i.id WHERE i.collector = ? AND i.title != ''").all(conversation_collector) as { id: string; was: string; title: string }[]
  ).filter((row) => item_title(row.title) && item_title(row.title) !== row.was);
  const gone = database
    .prepare("SELECT e.id FROM entries AS e INNER JOIN items AS i ON i.id = e.id WHERE i.collector = ? AND i.status = 'missing' AND NOT EXISTS (SELECT 1 FROM filed_items AS f WHERE f.item_id = e.id)")
    .all(conversation_collector) as { id: string }[];
  const at = now();
  if (missing_entries.length > 0) in_transaction(database, () => {
    const insert_item_entry = database.prepare(
      "INSERT OR IGNORE INTO entries (id, type, title, body, attributes, status, made_by, engine, model, sources, created_at, changed_at, retired_at, is_fixed) VALUES (?, ?, ?, '', ?, 'accepted', 'user', '', '', ?, ?, ?, '', 0)",
    );
    for (const row of missing_entries) {
      const pointer = row.collector ? row : { ...row, ...pointer_item(row.id, row.created_at) };
      const title = item_title(pointer.title) || row.id;
      const external: ExternalRef = { collector: pointer.collector, source_id: pointer.source_id, kind: pointer.kind, ...(pointer.uri ? { uri: pointer.uri } : {}) };
      const created = row.created_at || at;
      insert_item_entry.run(row.id, item_type, title, attributes_json({ external }), JSON.stringify(pointer.collector && pointer.collector !== conversation_collector ? [pointer.collector] : []), created, created);
    }
  });
  const missing_parents = database
    .prepare("SELECT f.item_id, f.node_id, f.note, f.via, f.found, f.checked_at, f.restates FROM filed_items AS f INNER JOIN entries AS c ON c.id = f.item_id AND c.type = ? INNER JOIN entries AS p ON p.id = f.node_id LEFT JOIN entry_parents AS ep ON ep.child_id = f.item_id AND ep.parent_id = f.node_id WHERE ep.child_id IS NULL ORDER BY f.added_at ASC, f.node_id ASC")
    .all(item_type) as { item_id: string; node_id: string; note: string; via: string; found: number | null; checked_at: string; restates: string }[];
  if (missing_parents.length === 0 && renamed.length === 0 && gone.length === 0) return;
  in_transaction(database, () => {
    const has_home = new Set(
      (database.prepare("SELECT child_id FROM entry_parents WHERE is_home = 1").all() as { child_id: string }[]).map((row) => row.child_id),
    );
    const insert_parent = database.prepare("INSERT OR IGNORE INTO entry_parents (child_id, parent_id, position, is_home, added_at, note, via, found, checked_at, restates) VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?)");
    for (const row of missing_parents) {
      const is_home = has_home.has(row.item_id) ? 0 : 1;
      insert_parent.run(row.item_id, row.node_id, is_home, at, row.note, row.via, row.found, row.checked_at, row.restates);
      if (is_home === 1) has_home.add(row.item_id);
    }
    for (const row of renamed) touch(database, row.id, { title: item_title(row.title) });
    for (const row of gone) {
      database.prepare("DELETE FROM entry_parents WHERE child_id = ?").run(row.id);
      database.prepare("DELETE FROM entries WHERE id = ?").run(row.id);
    }
  });
}

// Makes and keeps Global the root of one tree, after the migrations so sync sends it and History keeps it: the fixed
// note `global`, accepted, never retired or archived, under nothing; every other node with exactly one home and no
// cycle; and CODEX's own conversations and blueprints filed under no node filed under Global. Sync can bring any of
// these out of place, so this runs on every open and write; the fixed id and the rows' keys make every device write
// the same values, so sync merges them. It writes only what is out of place.
export function ensure_tree(database: SqlDatabase): void {
  ensure_fixed_entry(database, { id: global_context_id, type: note_type, title: "Global" });
  const db = drizzle_of(database);
  adopt_stray_contexts(database);
  const global = db.select().from(entries).where(eq(entries.id, global_context_id)).get()!;
  if (global.status !== "accepted" || global.retired_at !== "" || global.is_fixed !== 1) {
    db.update(entries).set({ status: "accepted", retired_at: "", is_fixed: 1 }).where(eq(entries.id, global_context_id)).run();
  }
  if (parse_attributes(global.attributes).archived === true) set_entry_attributes(database, global_context_id, { archived: null });
  sync_item_entries(database);
  tidy_parents(database);
  const held = db.selectDistinct({ item_id: filed_items.item_id }).from(filed_items);
  const loose = db
    .select({ id: items.id })
    .from(items)
    .where(and(eq(items.collector, conversation_collector), ne(items.status, "missing"), notInArray(items.id, held)))
    .all();
  for (const row of loose) db.insert(filed_items).values({ node_id: global_context_id, item_id: row.id, note: "", added_at: now() }).onConflictDoNothing().run();
}

// The children of a node in the tree, by home rows and clones alike.
export function children_of(database: SqlDatabase, id: string): string[] {
  return children_by_parent(all_parent_rows(database)).get(id) ?? [];
}

// ── Carrying over ────────────────────────────────────────────────────────────

// A context as an export holds it: the columns contexts were kept in before they became nodes.
export interface ContextExportRow {
  id: string;
  parent_id?: string | null;
  name: string;
  notes?: string;
  position?: number;
  is_archived?: number | boolean;
  created_at?: string;
}

// Writes a node under the id given, as an import brings it: a note made when it is not there, otherwise set to what
// is given, with its home parent and place. Global keeps its place at the root.
export function put_context(database: SqlDatabase, row: ContextExportRow, extra: { view?: ContextView; card_places?: CardPlace[]; seeded_from?: SeededFrom & { added_at: string } } = {}): "added" | "changed" | "same" {
  const id = String(row.id ?? "").trim();
  if (!id) throw new Error("A node needs an id.");
  const title = checked_name(row.name);
  const is_global = id === global_context_id;
  const attributes: Record<string, unknown> = {
    ...(is_global ? {} : { archived: row.is_archived === true || Number(row.is_archived) === 1 }),
    // Notes an older export holds are kept in the unused attribute.
    ...(typeof row.notes === "string" && row.notes.trim() ? { notes: row.notes } : {}),
    ...((node_views as readonly unknown[]).includes(extra.view) ? { view: extra.view } : {}),
    ...(extra.card_places ? { card_places: checked_places(extra.card_places) } : {}),
    ...(extra.seeded_from ? { seeded_from: extra.seeded_from } : {}),
  };
  const existing = drizzle_of(database).select().from(entries).where(eq(entries.id, id)).get();
  const place = () => (is_global ? false : set_home(database, id, row.parent_id || global_context_id, Number(row.position ?? 0) || 0));
  if (!existing) {
    insert_entry(database, { id, type: note_type, title, body: "", attributes, ...context_made(), ...(row.created_at ? { created_at: String(row.created_at) } : {}) });
    place();
    return "added";
  }
  const changed = set_entry_attributes(database, id, attributes);
  const moved = place();
  if (!changed && !moved && existing.title === title) return "same";
  touch(database, id, { title });
  return "changed";
}

// The home row of each node and the rows of its clones, for an export.
export function parent_rows(database: SqlDatabase): ParentRow[] {
  return drizzle_of(database).select().from(entry_parents).orderBy(asc(entry_parents.child_id), asc(entry_parents.parent_id)).all();
}

