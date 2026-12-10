// The tree read one level at a time, in pages, for a model with a small window: a node's children with their counts,
// the items filed under a node, and the path from a node up to Global; and merging one node into another as one change.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, eq, inArray, ne } from "@x-tech-laboratories/x-app/drizzle";
import { in_transaction, type SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { item_type, symmetric_entry_link_types, type EntryLinkType } from "../entries/model.ts";
import { add_clone, all_parent_rows, parents_of, remove_parent_row, set_home } from "../entries/parents.ts";
import { checked_body, is_open, links_touching, parse_sources, sources_json, item_places } from "../entries/records.ts";
import { entries, entry_links, entry_parents } from "../entries/schema.ts";
import { guard_node_write, remove_node } from "../entries/writing.ts";
import { drizzle_of } from "../feature.ts";
import { context_or_global, global_context_id, type Item } from "./model.ts";
import { context_row, filed_under, global_fixed, now, subtree_of } from "./records.ts";
import { context_feeds } from "./schema.ts";
import { tree_nodes } from "./tree.ts";

// ── Pages ────────────────────────────────────────────────────────────────────

// How many a page lists when no limit is given, and the most it lists.
export const node_page = { size: 20, most: 50 };

// The longest line said of a node or an item.
const longest_line = 80;

function page_of(offset: unknown, limit: unknown): { offset: number; limit: number } {
  const from = Math.max(0, Math.floor(Number(offset) || 0));
  const size = Math.min(node_page.most, Math.max(1, Math.floor(Number(limit) || node_page.size)));
  return { offset: from, limit: size };
}

function line_of(text: string): string {
  const first = text.split("\n").map((each) => each.replace(/^[#>*\-\s]+/, "").trim()).find(Boolean) ?? "";
  return first.length > longest_line ? `${first.slice(0, longest_line - 1)}…` : first;
}

// ── Reading ──────────────────────────────────────────────────────────────────

export interface NodeLine {
  id: string;
  name: string;
  type: string;
  // How many nodes sit directly beneath it and how many items are filed directly under it.
  children: number;
  items: number;
  // The first line of what it says, when what it says is the user's own; left out otherwise.
  line?: string;
  // Set when it sits here as a clone, its home being elsewhere.
  clone?: true;
}

export interface NodePage {
  parent: { id: string; name: string };
  total: number;
  offset: number;
  nodes: NodeLine[];
  // The offset of the next page, when there is more.
  next_offset?: number;
}

// The nodes directly beneath one, Global for none, a page at a time, each with its counts and a short line.
export function list_nodes(database: SqlDatabase, parent_id: string | null = null, offset?: number, limit?: number): NodePage {
  const filed_items = item_places(database);
  const parent = context_row(database, context_or_global(parent_id));
  const page = page_of(offset, limit);
  const rows = all_parent_rows(database);
  const live = new Map(drizzle_of(database).select().from(tree_nodes).where(and(eq(tree_nodes.is_archived, 0), ne(tree_nodes.type, item_type))).all().map((row) => [row.id, row]));
  const beneath = rows.filter((row) => row.parent_id === parent.id && live.has(row.child_id)).sort((first, second) => first.position - second.position || live.get(first.child_id)!.name.localeCompare(live.get(second.child_id)!.name));
  const shown = beneath.slice(page.offset, page.offset + page.limit);
  const ids = shown.map((row) => row.child_id);
  const child_counts = new Map<string, number>();
  for (const row of rows) if (live.has(row.child_id)) child_counts.set(row.parent_id, (child_counts.get(row.parent_id) ?? 0) + 1);
  const item_counts = new Map<string, number>();
  if (ids.length > 0) for (const row of drizzle_of(database).select({ node_id: filed_items.node_id }).from(filed_items).where(inArray(filed_items.node_id, ids)).all()) item_counts.set(row.node_id, (item_counts.get(row.node_id) ?? 0) + 1);
  const bodies = new Map(ids.length > 0 ? drizzle_of(database).select({ id: entries.id, body: entries.body, sources: entries.sources }).from(entries).where(inArray(entries.id, ids)).all().map((row) => [row.id, row]) : []);
  const nodes = shown.map((row): NodeLine => {
    const node = live.get(row.child_id)!;
    const body = bodies.get(row.child_id);
    // A body written from what a run read carries that run's sources, so only the user's own is said here.
    const line = body && parse_sources(body.sources).length === 0 ? line_of(body.body) : "";
    return { id: node.id, name: node.name, type: node.type, children: child_counts.get(node.id) ?? 0, items: item_counts.get(node.id) ?? 0, ...(line ? { line } : {}), ...(row.is_home === 0 ? { clone: true as const } : {}) };
  });
  const next = page.offset + shown.length;
  return { parent: { id: parent.id, name: parent.name }, total: beneath.length, offset: page.offset, nodes, ...(next < beneath.length ? { next_offset: next } : {}) };
}

export interface NodeItem extends Pick<Item, "id" | "collector" | "kind" | "title" | "status"> {
  // What it is to this node, and how many other nodes it is filed under.
  note?: string;
  also_under?: number;
}

export interface NodeItemsPage {
  node: { id: string; name: string };
  total: number;
  offset: number;
  items: NodeItem[];
  next_offset?: number;
}

// The items filed directly under a node, newest first, a page at a time.
export function list_node_items(database: SqlDatabase, id: string, offset?: number, limit?: number): NodeItemsPage {
  const node = context_row(database, context_or_global(id));
  const page = page_of(offset, limit);
  const all = filed_under(database, node.id);
  const items = all.slice(page.offset, page.offset + page.limit).map((item): NodeItem => ({
    id: item.id,
    collector: item.collector,
    kind: item.kind,
    title: item.title.length > longest_line * 2 ? `${item.title.slice(0, longest_line * 2 - 1)}…` : item.title,
    status: item.status,
    ...(item.note ? { note: line_of(item.note) } : {}),
    ...(item.also_in.length > 0 ? { also_under: item.also_in.length } : {}),
  }));
  const next = page.offset + items.length;
  return { node: { id: node.id, name: node.name }, total: all.length, offset: page.offset, items, ...(next < all.length ? { next_offset: next } : {}) };
}

// The nodes from Global down to this one along its home parents.
export function get_node_path(database: SqlDatabase, id: string): { id: string; name: string; type: string }[] {
  const path: { id: string; name: string; type: string }[] = [];
  const seen = new Set<string>();
  for (let at: string | null = context_row(database, context_or_global(id)).id; at && !seen.has(at); ) {
    seen.add(at);
    const row = context_row(database, at);
    path.unshift({ id: row.id, name: row.name, type: row.type });
    at = row.parent_id;
  }
  return path;
}

// ── Merging ──────────────────────────────────────────────────────────────────

// Merges one node into another: what sits beneath it, the items filed under it, its links, the feeds it follows and
// what it says go to the other, then it is removed; one change, which History can undo.
export function merge_nodes(database: SqlDatabase, id: string, into_id: string): void {
  const from = context_row(database, id);
  const into = context_row(database, context_or_global(into_id));
  if (from.id === global_context_id) throw new Error(global_fixed);
  if (from.id === into.id) throw new Error("A node cannot be merged into itself.");
  if (subtree_of(database, from.id).includes(into.id)) throw new Error(`“${into.name}” sits beneath “${from.name}”; move it out with move_node first, or merge the other way round.`);
  const from_entry = guard_node_write(database, from.id);
  const into_entry = guard_node_write(database, into.id);
  if (from_entry.is_fixed === 1) throw new Error(`“${from.name}” is one CODEX keeps, so it cannot be merged away.`);
  const merged_body = from_entry.body.trim()
    ? checked_body(into_entry.body.trim() ? `${into_entry.body.trim()}\n\n${from_entry.body.trim()}` : from_entry.body.trim())
    : null;
  const db = drizzle_of(database);
  in_transaction(database, () => {
    for (const row of all_parent_rows(database).filter((each) => each.parent_id === from.id)) {
      const already = parents_of(database, row.child_id).some((each) => each.parent_id === into.id);
      if (row.is_home === 1) set_home(database, row.child_id, into.id);
      else {
        remove_parent_row(database, row.child_id, from.id);
        if (!already) add_clone(database, row.child_id, into.id);
      }
      // A child the target did not hold keeps its note, feed and what the checks found under the merged node.
      if (!already) db.update(entry_parents).set({ note: row.note, via: row.via, found: row.found, checked_at: row.checked_at, restates: row.restates }).where(and(eq(entry_parents.child_id, row.child_id), eq(entry_parents.parent_id, into.id))).run();
    }
    for (const feed of db.select().from(context_feeds).where(eq(context_feeds.context_id, from.id)).all()) db.insert(context_feeds).values({ ...feed, context_id: into.id }).onConflictDoNothing().run();
    // Move open links touching the merged node onto the target, dropping self-links and duplicates.
    const existing_into = links_touching(database, [into.id]).filter((row) => is_open(row));
    for (const link of links_touching(database, [from.id])) {
      const next_from = link.from_id === from.id ? into.id : link.from_id;
      const next_to = link.to_id === from.id ? into.id : link.to_id;
      if (next_from === next_to) continue;
      const sym = symmetric_entry_link_types.has(link.type as EntryLinkType);
      const dup = existing_into.some((other) => other.type === link.type && ((other.from_id === next_from && other.to_id === next_to) || (sym && other.from_id === next_to && other.to_id === next_from)));
      if (dup) continue;
      db.update(entry_links).set({ from_id: next_from, to_id: next_to }).where(eq(entry_links.id, link.id)).run();
      if (is_open(link)) existing_into.push({ ...link, from_id: next_from, to_id: next_to });
    }
    // What it says joins the other's, carrying the sources it was written from.
    if (merged_body !== null) {
      db.update(entries)
        .set({ body: merged_body, sources: sources_json(parse_sources(into_entry.sources), parse_sources(from_entry.sources)), changed_at: now() })
        .where(eq(entries.id, into.id))
        .run();
    }
    remove_node(database, from.id);
  });
}
