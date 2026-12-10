// Reading the graph as the page draws it: the entries of every type around a context, or all of them, with the links
// among them and the context tree beside them, and what one entry is linked to and references.

// ── Imports ──────────────────────────────────────────────────────────────────

import { eq, inArray } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { scope_of as context_scope } from "../contexts/model.ts";
import { tree_nodes } from "../contexts/tree.ts";
import { item_type, symmetric_entry_link_types, type EntryStatus } from "../entries/model.ts";
import { entry_row, is_open, item_places, links_touching, type EntryLinkRow } from "../entries/records.ts";
import { entries } from "../entries/schema.ts";
import { drizzle_of } from "../feature.ts";
import { context_tree, subtree } from "../search/documents.ts";
import type { GraphFilter, GraphLink, GraphNode, GraphView, NodeLinks } from "./model.ts";
import { as_link, evidence_labels, read_joins, read_nodes, references_of, type Joins } from "./records.ts";

// ── Filters ──────────────────────────────────────────────────────────────────

export const default_graph_limit = 300;
export const most_graph_nodes = 5000;

const default_statuses: EntryStatus[] = ["accepted", "proposed"];

function statuses_of(filter: GraphFilter): EntryStatus[] {
  return filter.statuses?.length ? filter.statuses : default_statuses;
}

function passes(row: EntryLinkRow, filter: GraphFilter, at: string): boolean {
  if (!statuses_of(filter).includes(row.status as EntryStatus)) return false;
  if (filter.link_types?.length && !filter.link_types.includes(row.type as never)) return false;
  return filter.include_closed === true || is_open(row, at);
}

// An accepted entry always shows, so the ends of what is proposed do; others only in a status asked for.
function node_passes(node: GraphNode, filter: GraphFilter): boolean {
  if (node.status !== "accepted" && !statuses_of(filter).includes(node.status)) return false;
  if (node.type === item_type && filter.include_items !== true && !filter.entry_types?.includes(item_type)) return false;
  return !filter.entry_types?.length || filter.entry_types.includes(node.type);
}

// The links given that pass the filter, each end read as the entity it is joined to, never one entry to itself.
function drawn_links(database: SqlDatabase, rows: EntryLinkRow[], joins: Joins, filter: GraphFilter): GraphLink[] {
  const at = new Date().toISOString();
  const kept = rows.filter((row) => passes(row, filter, at) && !joins.join_links.has(row.id));
  const labels = evidence_labels(database, kept.map((row) => row.evidence_ref).filter(Boolean));
  return kept.map((row) => as_link(row, joins, labels)).filter((link) => link.from !== link.to);
}

// ── Scope ────────────────────────────────────────────────────────────────────

// Every node in use in the tree, but the archived.
function every_entry(database: SqlDatabase, context_ids: Set<string>): string[] {
  return drizzle_of(database)
    .select({ id: entries.id })
    .from(entries)
    .where(eq(entries.retired_at, ""))
    .all()
    .filter((row) => context_ids.has(row.id))
    .map((row) => row.id);
}

// ── The graph ────────────────────────────────────────────────────────────────

// The graph around a node: it and every node beneath it, and the entries linked to those; or for Global or null every
// node not archived. With the links among them, where each sits in the tree, and how many more there were than shown.
export function get_graph(database: SqlDatabase, given_context: string | null = null, filter: GraphFilter = {}): GraphView {
  const context_id = context_scope(given_context);
  const given = filter ?? {};
  const joins = read_joins(database);
  const tree = context_tree(database);
  let context_ids: string[];
  if (context_id !== null) {
    if (!tree.has(context_id)) throw new Error(`There is no node ${context_id} in the tree.`);
    context_ids = [...subtree(database, context_id)];
  } else {
    context_ids = drizzle_of(database).select({ id: tree_nodes.id }).from(tree_nodes).where(eq(tree_nodes.is_archived, 0)).all().map((row) => row.id);
  }
  const shown_contexts = new Set(context_ids);
  let ids: Set<string>;
  if (context_id !== null) {
    const base = new Set(context_ids.map(joins.rep_of));
    const reached = drawn_links(database, links_touching(database, [...base].flatMap(joins.members_of)), joins, given);
    ids = new Set([...base, ...reached.flatMap((link) => [link.from, link.to])]);
  } else {
    ids = new Set(every_entry(database, shown_contexts).map(joins.rep_of));
  }
  const nodes = read_nodes(database, ids, joins);
  const wanted = new Map([...nodes].filter(([, node]) => node_passes(node, given)));
  const links = drawn_links(database, links_touching(database, [...wanted.keys()].flatMap(joins.members_of)), joins, given);
  const kept_links = [...new Map(links.filter((link) => wanted.has(link.from) && wanted.has(link.to)).map((link) => [link.id, link])).values()];
  for (const link of kept_links) {
    wanted.get(link.from)!.link_count += 1;
    wanted.get(link.to)!.link_count += 1;
  }
  // The node asked for leading, then those beneath it as the tree has them, then entries linked to them with the most links.
  const order = new Map(context_ids.map((id, index) => [id, index]));
  const rank = (node: GraphNode) => (order.has(node.id) ? 0 : 1);
  const sorted = [...wanted.values()].sort((first, second) => rank(first) - rank(second) || (rank(first) === 0 ? order.get(first.id)! - order.get(second.id)! : 0) || second.link_count - first.link_count || first.label.localeCompare(second.label));
  const limit = Math.max(1, Math.min(most_graph_nodes, Math.floor(Number(given.limit) || default_graph_limit)));
  const shown = sorted.slice(0, limit);
  const shown_ids = new Set(shown.map((node) => node.id));
  const shown_links = kept_links.filter((link) => shown_ids.has(link.from) && shown_ids.has(link.to));
  const structure = context_ids.flatMap((id) => {
    const parent = tree.get(id)?.parent_id;
    return parent && shown_ids.has(parent) && shown_ids.has(id) ? [{ from: parent, to: id }] : [];
  });
  return { nodes: shown, links: shown_links, structure, hidden_nodes: sorted.length - shown.length, hidden_links: kept_links.length - shown_links.length };
}

// ── One entry ────────────────────────────────────────────────────────────────

// Every link of an entry, of any status, open or closed, the joins within an entity left to its joined list, and the
// items it and the entities joined to it reference.
export function get_node_links(database: SqlDatabase, id: string): NodeLinks {
  const joins = read_joins(database);
  const key = joins.rep_of(entry_row(database, String(id ?? "").trim()).id);
  const own = joins.members_of(key);
  const rows = links_touching(database, own).filter((row) => !joins.join_links.has(row.id));
  const labels = evidence_labels(database, rows.map((row) => row.evidence_ref).filter(Boolean));
  const links = rows.map((row) => as_link(row, joins, labels)).filter((link) => link.from !== link.to);
  const nodes = read_nodes(database, [key, ...links.flatMap((link) => [link.from, link.to])], joins);
  const self = nodes.get(key)!;
  const at = new Date().toISOString();
  const order: Record<EntryStatus, number> = { proposed: 0, accepted: 1, rejected: 2 };
  const listed = links
    .flatMap((link) => {
      const other = nodes.get(link.from === key ? link.to : link.from);
      if (!other) return [];
      const direction: "out" | "in" | "both" = symmetric_entry_link_types.has(link.type) ? "both" : link.from === key ? "out" : "in";
      return [{ ...link, direction, other }];
    })
    .sort((first, second) => order[first.status] - order[second.status] || Number(!is_open(first, at)) - Number(!is_open(second, at)) || second.recorded_at.localeCompare(first.recorded_at));
  self.link_count = listed.filter((link) => link.status !== "rejected" && is_open(link, at)).length;
  const filed_items = item_places(database);
  const reference_rows = drizzle_of(database).select().from(filed_items).where(inArray(filed_items.node_id, own)).all();
  reference_rows.sort((first, second) => first.added_at.localeCompare(second.added_at) || first.item_id.localeCompare(second.item_id));
  return { node: self, links: listed, references: references_of(database, reference_rows) };
}
