// Pure unified model that normalizes CODEX contexts (nodes) and filed items into a single filterable, taggable list
// for the sidebar counts, rule-tag matching and main views.

// ── Imports ──────────────────────────────────────────────────────────────────

import { create_return_memory } from "@x-tech-laboratories/x-app/web/react/view_controls";
import { create_watch } from "@x-tech-laboratories/x-app/web/watch";

import { global_context_id, type ContextSummary, type FiledItemEntry } from "../../shared/contexts/model.ts";
import type { Tag, TagAssignment, TagGroup, TagTargetKind } from "../../shared/tags/model.ts";
import { rule_matches, tag_subtree_ids, type RuleSubject } from "../../shared/tags/rules.ts";

// ── Header search state ──────────────────────────────────────────────────────

let current_query = "";
export const unified_query_watch = create_watch();

export function get_unified_query(): string {
  return current_query;
}

export function set_unified_query(next: string): void {
  if (current_query === next) return;
  current_query = next;
  unified_query_watch.bump();
}

// ── Types ────────────────────────────────────────────────────────────────────

export interface UnifiedDataset {
  contexts: ContextSummary[];
  items: FiledItemEntry[];
  tag_groups: TagGroup[];
  tags: Tag[];
  assignments: TagAssignment[];
}

export interface UnifiedEntry {
  key: string;
  target_kind: TagTargetKind;
  id: string;
  title: string;
  kind: string;
  collector: string;
  status: string;
  uri: string;
  snippet: string;
  detail: Record<string, string>;
  updated_at: string;
  node?: ContextSummary;
  item?: FiledItemEntry;
  subject: RuleSubject;
}

// ── Navigation memory ────────────────────────────────────────────────────────

const list_return_memory = create_return_memory(
  (hash) => hash.startsWith("#/all") || hash.startsWith("#/tag/") || hash.startsWith("#/graph"),
  "#/all",
);

// Remembers the last list/graph hash (#/all, #/tag/..., #/graph) so detail views can step back to it.
export function remember_list_hash(hash: string): void {
  list_return_memory.remember(hash);
}

export function return_list_hash(): string {
  return list_return_memory.get();
}

export function tag_view_href(tag_ids: readonly string[]): string {
  if (tag_ids.length === 0) return "#/all";
  return `#/tag/${tag_ids.map(encodeURIComponent).join(",")}`;
}

export function parse_tag_route(parts: readonly string[]): string[] {
  const raw = parts[0] ?? "";
  if (!raw) return [];
  return raw
    .split(",")
    .map((part) => decodeURIComponent(part).trim())
    .filter(Boolean);
}

export function item_href(item_id: string): string {
  return `#/context/${encodeURIComponent(item_id)}`;
}

// ── Subject builder ──────────────────────────────────────────────────────────

function ancestors_of(node_id: string, by_id: Map<string, ContextSummary>): string[] {
  const result: string[] = [];
  const seen = new Set<string>([node_id]);
  const stack: string[] = [];
  const start = by_id.get(node_id);
  if (start) {
    if (start.parent_id) stack.push(start.parent_id);
    for (const clone_parent of start.also_under) stack.push(clone_parent);
  }
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    result.push(current);
    const parent = by_id.get(current);
    if (!parent) continue;
    if (parent.parent_id) stack.push(parent.parent_id);
    for (const clone_parent of parent.also_under) stack.push(clone_parent);
  }
  return result;
}

// Normalizes every non-global context node and every filed item into UnifiedEntry records with inherited tags.
export function build_unified_entries(data: UnifiedDataset): UnifiedEntry[] {
  const by_id = new Map(data.contexts.map((context) => [context.id, context]));
  const tags_by_target = new Map<string, string[]>();
  for (const assignment of data.assignments) {
    const list = tags_by_target.get(assignment.target_id);
    if (list) list.push(assignment.tag_id);
    else tags_by_target.set(assignment.target_id, [assignment.tag_id]);
  }

  const child_node_counts = new Map<string, number>();
  for (const context of data.contexts) {
    if (context.parent_id) child_node_counts.set(context.parent_id, (child_node_counts.get(context.parent_id) ?? 0) + 1);
    for (const extra of context.also_under) child_node_counts.set(extra, (child_node_counts.get(extra) ?? 0) + 1);
  }

  const entries: UnifiedEntry[] = [];

  for (const context of data.contexts) {
    if (context.id === global_context_id) continue;
    const parent_ids = [...new Set([...(context.parent_id ? [context.parent_id] : []), ...context.also_under])];
    const ancestor_ids = ancestors_of(context.id, by_id);
    const own_tags = tags_by_target.get(context.id) ?? [];
    const inherited = [...new Set(ancestor_ids.flatMap((ancestor_id) => tags_by_target.get(ancestor_id) ?? []))];
    const has_children = (child_node_counts.get(context.id) ?? 0) > 0 || context.item_count > 0;
    const subject: RuleSubject = {
      target_kind: "node",
      id: context.id,
      title: context.name,
      kind: context.type,
      collector: "",
      status: context.status,
      uri: "",
      detail: {},
      parent_ids,
      ancestor_ids,
      tag_ids: own_tags,
      inherited_tag_ids: inherited,
      has_children,
    };
    entries.push({
      key: `node:${context.id}`,
      target_kind: "node",
      id: context.id,
      title: context.name,
      kind: context.type,
      collector: "",
      status: context.status,
      uri: "",
      snippet: "",
      detail: {},
      updated_at: "",
      node: context,
      subject,
    });
  }

  for (const item of data.items) {
    const parent_ids = item.node_ids;
    const ancestor_set = new Set<string>(parent_ids);
    for (const parent_id of parent_ids) {
      for (const ancestor_id of ancestors_of(parent_id, by_id)) ancestor_set.add(ancestor_id);
    }
    const ancestor_ids = [...ancestor_set];
    const own_tags = tags_by_target.get(item.id) ?? [];
    const inherited = [...new Set(ancestor_ids.flatMap((ancestor_id) => tags_by_target.get(ancestor_id) ?? []))];
    const subject: RuleSubject = {
      target_kind: "item",
      id: item.id,
      title: item.title,
      kind: item.kind,
      collector: item.collector,
      status: item.status,
      uri: item.uri,
      detail: item.detail,
      parent_ids,
      ancestor_ids,
      tag_ids: own_tags,
      inherited_tag_ids: inherited,
      has_children: false,
    };
    entries.push({
      key: `item:${item.id}`,
      target_kind: "item",
      id: item.id,
      title: item.title,
      kind: item.kind,
      collector: item.collector,
      status: item.status,
      uri: item.uri,
      snippet: item.snippet,
      detail: item.detail,
      updated_at: item.added_at || item.created_at,
      item,
      subject,
    });
  }

  return entries;
}

// ── Tag matching and filtering ───────────────────────────────────────────────

export function entry_matches_tag(entry: UnifiedEntry, tag: Tag, tags: readonly Tag[]): boolean {
  if (tag.rule !== null) return rule_matches(tag.rule, entry.subject, tags);
  const subtree = tag_subtree_ids(tag.id, tags);
  return entry.subject.tag_ids.some((id) => subtree.has(id)) || entry.subject.inherited_tag_ids.some((id) => subtree.has(id));
}

export function filter_unified_entries(entries: readonly UnifiedEntry[], selected_tag_ids: readonly string[], tags: readonly Tag[], query: string): UnifiedEntry[] {
  const by_id = new Map(tags.map((tag) => [tag.id, tag]));
  const active_tags = selected_tag_ids.map((id) => by_id.get(id)).filter((tag): tag is Tag => tag !== undefined);
  const needle = query.trim().toLowerCase();
  return entries.filter((entry) => {
    for (const tag of active_tags) {
      if (!entry_matches_tag(entry, tag, tags)) return false;
    }
    if (!needle) return true;
    return (
      entry.title.toLowerCase().includes(needle) ||
      entry.kind.toLowerCase().includes(needle) ||
      entry.collector.toLowerCase().includes(needle) ||
      entry.uri.toLowerCase().includes(needle) ||
      entry.snippet.toLowerCase().includes(needle)
    );
  });
}

export function count_entries_for_tag(entries: readonly UnifiedEntry[], tag: Tag, tags: readonly Tag[]): number {
  let total = 0;
  for (const entry of entries) if (entry_matches_tag(entry, tag, tags)) total++;
  return total;
}

// Manual tags held directly by an entry, plus any rule tags with shows_on_rows enabled that match it.
export function visible_tags_for_entry(entry: UnifiedEntry, tags: readonly Tag[]): Tag[] {
  const own = new Set(entry.subject.tag_ids);
  return tags.filter((tag) => {
    if (!tag.shows_on_rows) return false;
    if (tag.rule !== null) return rule_matches(tag.rule, entry.subject, tags);
    return own.has(tag.id);
  });
}

// Tags belonging to one specific TagGroup that apply to an entry (own manual tags, or matching rule tags).
export function group_tags_for_entry(entry: UnifiedEntry, group_id: string, tags: readonly Tag[]): Tag[] {
  const own = new Set(entry.subject.tag_ids);
  return tags.filter((tag) => {
    if (tag.group_id !== group_id) return false;
    if (tag.rule !== null) return rule_matches(tag.rule, entry.subject, tags);
    return own.has(tag.id);
  });
}

// Breadcrumb path of context names from top-level down to a context id (excluding Global).
export function context_path_names(context_id: string, contexts: readonly ContextSummary[]): string[] {
  const by_id = new Map(contexts.map((context) => [context.id, context]));
  const path: string[] = [];
  const seen = new Set<string>();
  let current = by_id.get(context_id);
  while (current && current.id !== global_context_id && !seen.has(current.id)) {
    seen.add(current.id);
    path.unshift(current.name);
    current = current.parent_id ? by_id.get(current.parent_id) : undefined;
  }
  return path;
}

// ── Shared grouping ──────────────────────────────────────────────────────────

export interface EntryGroup {
  id: string;
  label: string;
  color: string | null;
  icon: string | null;
  entries: UnifiedEntry[];
}

// Options for the unified "Group by" picker across List, Table, Cards, and Kanban.
export function grouping_options(groups: readonly TagGroup[], include_none: boolean): [string, string][] {
  const tag_choices = groups
    .filter((group) => include_none || !group.is_rule)
    .map((group): [string, string] => [`group:${group.id}`, `By ${group.name}`]);
  const built_in: [string, string][] = [
    ["kind", "By Kind"],
    ["collector", "By Source"],
    ["context", "By Context"],
  ];
  return include_none ? [["none", "Ungrouped"], ...built_in, ...tag_choices] : [...tag_choices, ...built_in];
}

// Buckets unified entries by a Tag Group (manual or rule), kind, collector, or top-level context.
export function group_unified_entries(
  entries: readonly UnifiedEntry[],
  group_by: string,
  tags: readonly Tag[],
  groups: readonly TagGroup[],
  contexts: readonly ContextSummary[],
  keep_empty = false,
): EntryGroup[] {
  if (group_by.startsWith("group:")) {
    const group_id = group_by.slice(6);
    const group = groups.find((each) => each.id === group_id);
    const group_tags = tags.filter((tag) => tag.group_id === group_id);
    const buckets: EntryGroup[] = group_tags.map((tag) => ({
      id: tag.id,
      label: tag.icon ? `${tag.icon} ${tag.name}` : tag.name,
      color: tag.color,
      icon: tag.icon,
      entries: [],
    }));
    const by_tag = new Map(buckets.map((bucket) => [bucket.id, bucket]));
    const none: EntryGroup = {
      id: "__none__",
      label: group ? `No ${group.name}` : "None",
      color: null,
      icon: null,
      entries: [],
    };

    for (const entry of entries) {
      const matched: string[] = [];
      for (const tag of group_tags) {
        if (entry_matches_tag(entry, tag, tags)) matched.push(tag.id);
      }
      if (matched.length === 0) none.entries.push(entry);
      else for (const tag_id of matched) by_tag.get(tag_id)?.entries.push(entry);
    }

    const all = [...buckets, none];
    return keep_empty ? all : all.filter((bucket) => bucket.entries.length > 0);
  }

  if (group_by === "collector") {
    const map = new Map<string, EntryGroup>();
    for (const entry of entries) {
      const id = entry.collector || "__nodes__";
      const label = entry.collector || "Nodes";
      let bucket = map.get(id);
      if (!bucket) {
        bucket = { id, label, color: null, icon: null, entries: [] };
        map.set(id, bucket);
      }
      bucket.entries.push(entry);
    }
    return [...map.values()].sort((a, b) => a.label.localeCompare(b.label));
  }

  if (group_by === "context") {
    const top_contexts = contexts.filter((ctx) => ctx.id !== global_context_id && (ctx.parent_id === null || ctx.parent_id === global_context_id));
    const buckets: EntryGroup[] = top_contexts.map((ctx) => ({ id: ctx.id, label: ctx.name, color: null, icon: null, entries: [] }));
    const by_id = new Map(buckets.map((bucket) => [bucket.id, bucket]));
    const unfiled: EntryGroup = { id: "__unfiled__", label: "Unfiled / Top-level", color: null, icon: null, entries: [] };
    for (const entry of entries) {
      const target =
        entry.subject.parent_ids.find((id) => by_id.has(id)) ??
        entry.subject.ancestor_ids.find((id) => by_id.has(id));
      if (target) by_id.get(target)!.entries.push(entry);
      else unfiled.entries.push(entry);
    }
    const all = [...buckets, unfiled];
    return keep_empty ? all : all.filter((bucket) => bucket.entries.length > 0);
  }

  // Default: by kind.
  const map = new Map<string, EntryGroup>();
  for (const entry of entries) {
    const id = entry.kind || "other";
    const label = id.charAt(0).toUpperCase() + id.slice(1);
    let bucket = map.get(id);
    if (!bucket) {
      bucket = { id, label, color: null, icon: null, entries: [] };
      map.set(id, bucket);
    }
    bucket.entries.push(entry);
  }
  return [...map.values()].sort((a, b) => a.label.localeCompare(b.label));
}
