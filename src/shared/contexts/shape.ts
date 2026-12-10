// The unfiled tray and deterministic checks on the tree's shape: items and leaf entries sitting directly under Global
// that belong further down, and nodes with too many children, clones that duplicate their home branch, or empty note
// branches with nothing filed in them.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, eq, ne } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { item_type } from "../entries/model.ts";
import { above, all_parent_rows, children_by_parent } from "../entries/parents.ts";
import { parse_sources, item_places } from "../entries/records.ts";
import { entries } from "../entries/schema.ts";
import { drizzle_of } from "../feature.ts";
import { global_context_id, type TreeShapeIssue, type TreeShapeLimits, type UnfiledEntry, type UnfiledItem, type UnfiledTray } from "./model.ts";
import { items } from "./schema.ts";
import { tree_nodes } from "./tree.ts";

// ── Defaults ─────────────────────────────────────────────────────────────────

export const default_shape_limits = { max_children: 12, max_items: 25 };

// Collectors whose items belong to CODEX's own conversations rather than user filing.
const internal_collectors = new Set(["conversation"]);

function first_line(text: string): string {
  const line = text.split("\n").map((each) => each.replace(/^[#>*\-\s]+/, "").trim()).find(Boolean) ?? "";
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

// ── Unfiled tray ─────────────────────────────────────────────────────────────

// Items filed directly under Global (and nowhere narrower) and leaf entries sitting directly under Global (other than
// guidance, which sits under Global to apply everywhere).
export function list_unfiled(database: SqlDatabase): UnfiledTray {
  const filed_items = item_places(database);
  const db = drizzle_of(database);
  const all_filed = db.select().from(filed_items).all();
  const nodes_by_item = new Map<string, Set<string>>();
  for (const row of all_filed) {
    const set = nodes_by_item.get(row.item_id) ?? new Set<string>();
    set.add(row.node_id);
    nodes_by_item.set(row.item_id, set);
  }
  const kept = new Map(db.select().from(items).all().map((row) => [row.id, row]));
  const unfiled_items: UnfiledItem[] = [];
  for (const row of all_filed) {
    if (row.node_id !== global_context_id) continue;
    const where = nodes_by_item.get(row.item_id);
    if (!where || where.size > 1) continue;
    const item = kept.get(row.item_id);
    const collector = item?.collector ?? (row.item_id.includes(":") ? row.item_id.slice(0, row.item_id.indexOf(":")) : "");
    if (internal_collectors.has(collector)) continue;
    unfiled_items.push({
      id: row.item_id,
      title: item?.title ?? row.item_id,
      collector,
      kind: item?.kind ?? "item",
      status: item?.status ?? "",
      note: row.note,
      added_at: row.added_at,
    });
  }
  unfiled_items.sort((first, second) => second.added_at.localeCompare(first.added_at) || first.title.localeCompare(second.title));

  const parent_rows = all_parent_rows(database);
  const live = new Map(
    db
      .select()
      .from(tree_nodes)
      .where(and(eq(tree_nodes.is_archived, 0), ne(tree_nodes.type, item_type)))
      .all()
      .map((row) => [row.id, row]),
  );
  const child_counts = new Map<string, number>();
  const home_by_child = new Map<string, { parent_id: string; added_at: string }>();
  for (const row of parent_rows) {
    if (live.has(row.child_id)) child_counts.set(row.parent_id, (child_counts.get(row.parent_id) ?? 0) + 1);
    if (row.is_home === 1) home_by_child.set(row.child_id, { parent_id: row.parent_id, added_at: row.added_at });
  }
  const entry_rows = db
    .select()
    .from(entries)
    .where(and(eq(entries.status, "accepted"), eq(entries.retired_at, ""), ne(entries.type, item_type)))
    .all();

  const unfiled_entries: UnfiledEntry[] = [];
  for (const row of entry_rows) {
    if (row.id === global_context_id || row.is_fixed === 1 || row.type === "guidance") continue;
    if (!live.has(row.id)) continue;
    const home = home_by_child.get(row.id);
    const parent_id = home?.parent_id ?? global_context_id;
    if (parent_id !== global_context_id) continue;
    if ((child_counts.get(row.id) ?? 0) > 0) continue;
    const line = parse_sources(row.sources).length === 0 ? first_line(row.body) : "";
    unfiled_entries.push({
      id: row.id,
      title: row.title,
      type: row.type,
      line,
      added_at: home?.added_at ?? row.created_at,
    });
  }
  unfiled_entries.sort((first, second) => second.added_at.localeCompare(first.added_at) || first.title.localeCompare(second.title));

  return { items: unfiled_items, entries: unfiled_entries };
}

// ── Tree shape checks ────────────────────────────────────────────────────────

// Checks the tree for overcrowded nodes, redundant clones duplicating their home branch, and empty note branches with
// nothing filed in them.
export function check_tree_shape(database: SqlDatabase, limits: TreeShapeLimits = {}): TreeShapeIssue[] {
  const filed_items = item_places(database);
  const max_children = Math.max(1, Math.floor(limits.max_children ?? default_shape_limits.max_children));
  const max_items = Math.max(1, Math.floor(limits.max_items ?? default_shape_limits.max_items));
  const db = drizzle_of(database);
  const live_nodes = db
    .select()
    .from(tree_nodes)
    .where(and(eq(tree_nodes.is_archived, 0), ne(tree_nodes.type, item_type)))
    .all();
  const by_id = new Map(live_nodes.map((node) => [node.id, node]));
  const fixed_ids = new Set(
    db
      .select({ id: entries.id })
      .from(entries)
      .where(eq(entries.is_fixed, 1))
      .all()
      .map((row) => row.id),
  );
  const parent_rows = all_parent_rows(database);
  const home_parent = new Map<string, string>();
  const direct_children = new Map<string, number>();
  for (const row of parent_rows) {
    if (row.is_home === 1) home_parent.set(row.child_id, row.parent_id);
    if (by_id.has(row.child_id)) direct_children.set(row.parent_id, (direct_children.get(row.parent_id) ?? 0) + 1);
  }
  const direct_items = new Map<string, number>();
  for (const row of db.select({ node_id: filed_items.node_id }).from(filed_items).all()) {
    direct_items.set(row.node_id, (direct_items.get(row.node_id) ?? 0) + 1);
  }

  const path_of = (id: string): string[] => {
    const out: string[] = [];
    const seen = new Set<string>([id, global_context_id]);
    let at = home_parent.get(id);
    while (at && !seen.has(at)) {
      seen.add(at);
      const node = by_id.get(at);
      if (node) out.unshift(node.name);
      at = home_parent.get(at);
    }
    return out;
  };

  const issues: TreeShapeIssue[] = [];

  // 1. Overcrowded nodes (too many direct children or too many directly filed items).
  for (const node of live_nodes) {
    if (node.id === global_context_id) continue;
    const children = direct_children.get(node.id) ?? 0;
    const items_count = direct_items.get(node.id) ?? 0;
    if (children > max_children || items_count > max_items) {
      const parts: string[] = [];
      if (children > max_children) parts.push(`${children} child nodes (limit ${max_children})`);
      if (items_count > max_items) parts.push(`${items_count} filed items (limit ${max_items})`);
      issues.push({
        kind: "too_many_children",
        node_id: node.id,
        node_name: node.name,
        node_type: node.type,
        path: path_of(node.id),
        detail: parts.join(" and "),
        children,
        items: items_count,
      });
    }
  }

  // 2. Redundant clones: a clone sitting under its own home parent, an ancestor of its home, or a descendant of its home.
  for (const row of parent_rows) {
    if (row.is_home !== 0) continue;
    const child = by_id.get(row.child_id);
    const clone_parent = by_id.get(row.parent_id);
    if (!child || !clone_parent) continue;
    const home_id = home_parent.get(child.id) ?? global_context_id;
    const home_node = by_id.get(home_id);
    const same_parent = row.parent_id === home_id;
    const clone_above_home = !same_parent && above(database, home_id, parent_rows).has(row.parent_id);
    const home_above_clone = !same_parent && above(database, row.parent_id, parent_rows).has(home_id);
    if (same_parent || clone_above_home || home_above_clone) {
      issues.push({
        kind: "redundant_clone",
        node_id: child.id,
        node_name: child.name,
        node_type: child.type,
        path: path_of(child.id),
        detail: `Clone under “${clone_parent.name}” duplicates its home under “${home_node?.name ?? home_id}”`,
        clone_parent_id: clone_parent.id,
        clone_parent_name: clone_parent.name,
        home_parent_id: home_id,
        home_parent_name: home_node?.name ?? home_id,
      });
    }
  }

  // 3. Empty branches: non-fixed note branches with no filed items and no non-note entries anywhere in their subtree.
  const children_map = children_by_parent(parent_rows);
  const non_empty = new Map<string, boolean>();
  const has_content = (id: string, visiting = new Set<string>()): boolean => {
    const cached = non_empty.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return false;
    visiting.add(id);
    const node = by_id.get(id);
    if (!node) return false;
    if (node.type !== "note" || (direct_items.get(id) ?? 0) > 0) {
      non_empty.set(id, true);
      return true;
    }
    for (const child_id of children_map.get(id) ?? []) {
      if (by_id.has(child_id) && has_content(child_id, visiting)) {
        non_empty.set(id, true);
        return true;
      }
    }
    non_empty.set(id, false);
    return false;
  };
  for (const node of live_nodes) has_content(node.id);
  for (const node of live_nodes) {
    if (node.id === global_context_id || node.type !== "note" || fixed_ids.has(node.id)) continue;
    if (non_empty.get(node.id)) continue;
    // Flag only the highest empty node of an empty branch so nested empty folders aren't listed repeatedly.
    const parent_id = home_parent.get(node.id) ?? global_context_id;
    if (parent_id !== global_context_id && by_id.get(parent_id)?.type === "note" && !fixed_ids.has(parent_id) && !non_empty.get(parent_id)) continue;
    issues.push({
      kind: "empty_branch",
      node_id: node.id,
      node_name: node.name,
      node_type: node.type,
      path: path_of(node.id),
      detail: "Branch has nothing filed in it",
    });
  }

  return issues;
}
