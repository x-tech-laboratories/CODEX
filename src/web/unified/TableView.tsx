// Hierarchical, sortable, column-configurable Table view built on X-App's DataTable, with tree expand/collapse
// navigation for contexts and nested filed items, collapsible/droppable groups, and per-tag-group columns.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useMemo, useState } from "react";
import { Badge, ColorDot } from "@x-tech-laboratories/x-app/web/react/badges";
import { Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { DataTable, use_table_layout, type DropPlacement, type RowGroup, type TableColumn } from "@x-tech-laboratories/x-app/web/react/table";
import { tag_group_columns } from "@x-tech-laboratories/x-app/web/react/tag_sidebar";
import { ExternalLink, Tag as TagIcon } from "lucide-react";

import { global_context_id, type ContextSummary } from "../../shared/contexts/model.ts";
import type { Tag, TagGroup, ViewLayout } from "../../shared/tags/model.ts";
import { look_of } from "../contexts/kinds.tsx";
import { TypeDot } from "../contexts/NodeTree.tsx";
import { open_tag_picker_dialog } from "../tags/TagDialogs.tsx";
import { context_path_names, group_tags_for_entry, group_unified_entries, type UnifiedEntry } from "./model.ts";

// ── Tree rows ────────────────────────────────────────────────────────────────

export interface TableTreeRow {
  id: string;
  parent_id: string | null;
  entry: UnifiedEntry;
  children: TableTreeRow[];
}

export interface BuiltTableRows {
  roots: TableTreeRow[];
  groups: RowGroup<TableTreeRow>[] | null;
  all_parent_ids: string[];
  group_keys: string[];
}

export function build_table_rows(
  entries: readonly UnifiedEntry[],
  is_filtered: boolean,
  group_by: string | null,
  tags: readonly Tag[],
  groups: readonly TagGroup[],
  contexts: readonly ContextSummary[],
): BuiltTableRows {
  if (group_by && group_by !== "none") {
    const buckets = group_unified_entries(entries, group_by, tags, groups, contexts, false);
    const row_groups: RowGroup<TableTreeRow>[] = buckets.map((bucket) => ({
      key: bucket.id,
      label: (
        <span className="unified-row-main unified-group-label">
          {bucket.color && <ColorDot color={bucket.color} />}
          <strong>{bucket.label}</strong>
          <span className="muted small">{bucket.entries.length}</span>
        </span>
      ),
      rows: bucket.entries.map((entry): TableTreeRow => ({
        id: `${bucket.id}:${entry.key}`,
        parent_id: group_by === "context" && bucket.id !== "__unfiled__" ? bucket.id : null,
        entry,
        children: [],
      })),
    }));
    return { roots: [], groups: row_groups, all_parent_ids: [], group_keys: row_groups.map((group) => group.key) };
  }

  if (is_filtered) {
    return {
      roots: entries.map((entry): TableTreeRow => ({ id: entry.key, parent_id: null, entry, children: [] })),
      groups: null,
      all_parent_ids: [],
      group_keys: [],
    };
  }

  const tree = build_table_tree(entries);
  return { ...tree, groups: null, group_keys: [] };
}

function build_table_tree(entries: readonly UnifiedEntry[]): { roots: TableTreeRow[]; all_parent_ids: string[] } {
  const node_entries = entries.filter((entry) => entry.target_kind === "node" && entry.node);
  const item_entries = entries.filter((entry) => entry.target_kind === "item" && entry.item);
  const node_ids = new Set(node_entries.map((entry) => entry.id));

  const child_nodes = new Map<string, UnifiedEntry[]>();
  const root_nodes: UnifiedEntry[] = [];
  for (const entry of node_entries) {
    const parent = entry.node!.parent_id;
    if (parent && parent !== global_context_id && node_ids.has(parent)) {
      const list = child_nodes.get(parent);
      if (list) list.push(entry);
      else child_nodes.set(parent, [entry]);
    } else {
      root_nodes.push(entry);
    }
  }

  const child_items = new Map<string, UnifiedEntry[]>();
  const root_items: UnifiedEntry[] = [];
  for (const entry of item_entries) {
    const parents = entry.item!.node_ids.filter((id) => id !== global_context_id && node_ids.has(id));
    if (parents.length === 0) {
      root_items.push(entry);
    } else {
      for (const parent of parents) {
        const list = child_items.get(parent);
        if (list) list.push(entry);
        else child_items.set(parent, [entry]);
      }
    }
  }

  const all_parent_ids: string[] = [];

  function make_node_row(entry: UnifiedEntry, parent_id: string | null, trail: Set<string>): TableTreeRow {
    const next_trail = new Set(trail);
    next_trail.add(entry.id);
    const sub_nodes = (child_nodes.get(entry.id) ?? []).filter((child) => !next_trail.has(child.id)).map((child) => make_node_row(child, entry.id, next_trail));
    const sub_items = (child_items.get(entry.id) ?? []).map(
      (item): TableTreeRow => ({
        id: `${item.key}@${entry.id}`,
        parent_id: entry.id,
        entry: item,
        children: [],
      }),
    );
    const children = [...sub_nodes, ...sub_items];
    if (children.length > 0) all_parent_ids.push(entry.key);
    return { id: entry.key, parent_id, entry, children };
  }

  const roots: TableTreeRow[] = [
    ...root_nodes.map((entry) => make_node_row(entry, null, new Set())),
    ...root_items.map((entry): TableTreeRow => ({ id: entry.key, parent_id: null, entry, children: [] })),
  ];

  return { roots, all_parent_ids };
}

function context_text(entry: UnifiedEntry, contexts: readonly ContextSummary[]): string {
  const first = entry.subject.parent_ids[0];
  if (!first) return "";
  return context_path_names(first, contexts).join(" / ");
}

function format_date(iso: string): string {
  if (!iso) return "";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString();
}

// Checks whether a candidate target id sits inside the dragged node's subtree so a drop cannot create a cycle.
function is_descendant(dragged_id: string, target_id: string | null, contexts: readonly ContextSummary[]): boolean {
  if (!target_id) return false;
  const by_id = new Map(contexts.map((ctx) => [ctx.id, ctx]));
  const seen = new Set<string>();
  let current: string | null = target_id;
  while (current && !seen.has(current)) {
    if (current === dragged_id) return true;
    seen.add(current);
    current = by_id.get(current)?.parent_id ?? null;
  }
  return false;
}

// Collects every TableTreeRow into a row_id -> entry.key map so DataTable selection syncs with UnifiedEntry keys.
function index_row_keys(roots: readonly TableTreeRow[], row_groups: readonly RowGroup<TableTreeRow>[] | null): Map<string, string> {
  const map = new Map<string, string>();
  const walk = (list: readonly TableTreeRow[]) => {
    for (const row of list) {
      map.set(row.id, row.entry.key);
      if (row.children.length > 0) walk(row.children);
    }
  };
  if (row_groups) {
    for (const group of row_groups) walk(group.rows);
  } else {
    walk(roots);
  }
  return map;
}

// ── View ─────────────────────────────────────────────────────────────────────

export function TableView({
  roots,
  row_groups = null,
  expanded,
  on_expanded_change,
  collapsed_groups,
  on_collapsed_groups_change,
  tags,
  groups,
  contexts,
  has_tree,
  group_by = null,
  layout,
  on_layout_change,
  on_open,
  on_menu,
  selected_keys,
  on_selected_keys_change,
  on_drop_row,
  on_drop_group,
}: {
  roots: TableTreeRow[];
  row_groups?: RowGroup<TableTreeRow>[] | null;
  expanded: string[];
  on_expanded_change: (next: string[]) => void;
  collapsed_groups?: string[];
  on_collapsed_groups_change?: (next: string[]) => void;
  tags: Tag[];
  groups: TagGroup[];
  contexts: ContextSummary[];
  has_tree: boolean;
  group_by?: string | null;
  layout: ViewLayout;
  on_layout_change: (next: ViewLayout) => void;
  on_open: (entry: UnifiedEntry) => void;
  on_menu: (event: React.MouseEvent<HTMLElement>, entry: UnifiedEntry) => void;
  selected_keys?: ReadonlySet<string>;
  on_selected_keys_change?: (next: Set<string>) => void;
  on_drop_row?: (dragged: TableTreeRow, target: TableTreeRow, placement: DropPlacement) => void;
  on_drop_group?: (dragged: TableTreeRow, group_key: string) => void;
}) {
  const [dragged_row, set_dragged_row] = useState<TableTreeRow | null>(null);

  const group_column_ids = useMemo(() => groups.map((group) => `group:${group.id}`), [groups]);
  const all_column_ids = useMemo(() => ["title", "kind", "collector", ...group_column_ids, "context", "status", "updated", "actions"], [group_column_ids]);
  const default_visible = useMemo(() => ["title", "kind", "collector", ...group_column_ids, "context", "updated"], [group_column_ids]);
  const legacy_hidden =
    !layout.hidden_columns && layout.columns.length > 0
      ? all_column_ids.filter((id) => id !== "title" && id !== "actions" && !id.startsWith("group:") && !layout.columns.includes(id))
      : undefined;

  const table_layout = use_table_layout({
    all_columns: all_column_ids,
    default_visible,
    pinned_start: ["title"],
    pinned_end: ["actions"],
    value: {
      sorting: layout.sort_by ? [{ key: layout.sort_by, descending: layout.sort_dir === "desc" }] : [],
      column_order: layout.column_order,
      column_widths: layout.column_widths,
      hidden_columns: layout.hidden_columns ?? legacy_hidden,
    },
    on_change: (next) => {
      const first = next.sorting?.[0];
      const hidden_set = new Set(next.hidden_columns ?? []);
      const visible = all_column_ids.filter((id) => id !== "actions" && !hidden_set.has(id));
      on_layout_change({
        ...layout,
        sort_by: first ? first.key : null,
        sort_dir: first?.descending ? "desc" : "asc",
        column_order: next.column_order,
        column_widths: next.column_widths,
        columns: visible,
        hidden_columns: next.hidden_columns,
      });
    },
  });

  const row_to_entry_key = useMemo(() => index_row_keys(roots, row_groups), [roots, row_groups]);
  const table_selected_keys = useMemo(() => {
    const next = new Set<string>();
    if (!selected_keys || selected_keys.size === 0) return next;
    for (const [row_id, entry_key] of row_to_entry_key) {
      if (selected_keys.has(entry_key)) next.add(row_id);
    }
    return next;
  }, [row_to_entry_key, selected_keys]);

  const handle_selected_change = (next_row_ids: Set<string>) => {
    if (!on_selected_keys_change || !selected_keys) return;
    const next = new Set(selected_keys);
    for (const id of next_row_ids) {
      if (!table_selected_keys.has(id)) {
        const key = row_to_entry_key.get(id);
        if (key) next.add(key);
      }
    }
    for (const id of table_selected_keys) {
      if (!next_row_ids.has(id)) {
        const key = row_to_entry_key.get(id);
        if (key) next.delete(key);
      }
    }
    on_selected_keys_change(next);
  };

  const group_columns = tag_group_columns<TableTreeRow, TagGroup>({
    groups,
    tags_for: (row, group) => group_tags_for_entry(row.entry, group.id, tags),
  });

  const columns: TableColumn<TableTreeRow>[] = [
    {
      id: "title",
      label: "Title",
      hideable: false,
      movable: false,
      width: 280,
      min_width: 140,
      max_width: 720,
      sort: (row) => row.entry.title.toLowerCase(),
      text: (row) => row.entry.title,
      cell: (row) => (
        <span className="unified-row-main">
          {row.entry.target_kind === "node" ? <TypeDot type={row.entry.kind} /> : <Icon icon={look_of(row.entry.kind).icon} />}
          <span className="unified-row-title">{row.entry.title}</span>
        </span>
      ),
    },
    {
      id: "kind",
      label: "Kind",
      width: 110,
      min_width: 72,
      max_width: 240,
      movable: true,
      sort: (row) => row.entry.kind.toLowerCase(),
      text: (row) => row.entry.kind,
      cell: (row) => <Badge>{row.entry.target_kind === "node" ? row.entry.kind : look_of(row.entry.kind).singular}</Badge>,
    },
    {
      id: "collector",
      label: "Source",
      width: 120,
      min_width: 72,
      max_width: 260,
      movable: true,
      sort: (row) => row.entry.collector.toLowerCase(),
      text: (row) => row.entry.collector || "node",
      cell: (row) => <span className="muted small">{row.entry.collector || "node"}</span>,
    },
    ...group_columns,
    {
      id: "context",
      label: "Context",
      width: 160,
      min_width: 90,
      max_width: 400,
      movable: true,
      sort: (row) => context_text(row.entry, contexts).toLowerCase(),
      text: (row) => context_text(row.entry, contexts),
      cell: (row) => <span className="muted small">{context_text(row.entry, contexts)}</span>,
    },
    {
      id: "status",
      label: "Status",
      width: 110,
      min_width: 72,
      max_width: 220,
      movable: true,
      sort: (row) => row.entry.status.toLowerCase(),
      text: (row) => row.entry.status,
      cell: (row) => <span className="muted small">{row.entry.status}</span>,
    },
    {
      id: "updated",
      label: "Updated",
      width: 110,
      min_width: 80,
      max_width: 220,
      movable: true,
      sort: (row) => row.entry.updated_at,
      text: (row) => format_date(row.entry.updated_at),
      cell: (row) => <span className="muted small">{format_date(row.entry.updated_at)}</span>,
    },
    {
      id: "actions",
      label: "",
      sortable: false,
      hideable: false,
      movable: false,
      width: 76,
      min_width: 64,
      max_width: 120,
      cell: (row) => {
        const entry = row.entry;
        return (
          <span className="unified-row-meta" onClick={(event) => event.stopPropagation()}>
            {entry.uri && (
              <a href={entry.uri} target="_blank" rel="noreferrer" className="icon" title="Open link" aria-label={`Open ${entry.title}`}>
                <ExternalLink size={13} />
              </a>
            )}
            <button
              type="button"
              className="icon"
              title="Tags"
              aria-label={`Tag ${entry.title}`}
              onClick={() =>
                open_tag_picker_dialog({
                  target_id: entry.id,
                  title: entry.title,
                  groups,
                  tags,
                  current_tag_ids: entry.subject.tag_ids,
                })
              }
            >
              <TagIcon size={13} />
            </button>
          </span>
        );
      },
    },
  ];

  const can_drag = Boolean(on_drop_row) && (!group_by || group_by === "context");
  const can_drop_on = (target: TableTreeRow, placement: DropPlacement): boolean => {
    if (!dragged_row || !can_drag) return false;
    if (dragged_row.id === target.id) return false;
    if (placement === "inside" && target.entry.target_kind !== "node") return false;
    const dest_id = placement === "inside" ? target.entry.id : target.parent_id;
    if (dragged_row.entry.target_kind === "node" && is_descendant(dragged_row.entry.id, dest_id, contexts)) return false;
    return true;
  };

  const can_drop_group = (group: RowGroup<TableTreeRow>): boolean => {
    if (!dragged_row || !can_drag || group_by !== "context") return false;
    const dest_id = group.key === "__unfiled__" ? null : group.key;
    if (dragged_row.entry.target_kind === "node" && is_descendant(dragged_row.entry.id, dest_id, contexts)) return false;
    return true;
  };

  return (
    <DataTable<TableTreeRow>
      columns={columns}
      rows={roots}
      groups={row_groups ?? undefined}
      row_key={(row) => row.id}
      row_label={(row) => row.entry.title}
      get_children={has_tree && !row_groups ? (row) => (row.children.length > 0 ? row.children : undefined) : undefined}
      expanded={has_tree && !row_groups ? expanded : undefined}
      on_expanded_change={has_tree && !row_groups ? on_expanded_change : undefined}
      {...table_layout}
      // The context groups fold by the page's own state, not the layout X-App remembers since 0.224.
      collapsed_groups={row_groups ? collapsed_groups : undefined}
      on_collapsed_groups_change={row_groups ? on_collapsed_groups_change : undefined}
      column_hiding
      selected_keys={on_selected_keys_change ? table_selected_keys : undefined}
      on_selected_keys_change={on_selected_keys_change ? handle_selected_change : undefined}
      on_row_click={(row) => on_open(row.entry)}
      on_row_context_menu={(row, event) => on_menu(event, row.entry)}
      on_row_drag_start={can_drag ? (row) => set_dragged_row(row) : undefined}
      on_row_drag_end={can_drag ? () => set_dragged_row(null) : undefined}
      allow_inside_drop={can_drag}
      can_drop_on_row={can_drag ? can_drop_on : undefined}
      on_row_drop={
        can_drag
          ? (target, placement) => {
              if (dragged_row && can_drop_on(target, placement)) on_drop_row?.(dragged_row, target, placement);
              set_dragged_row(null);
            }
          : undefined
      }
      can_drop_on_group={can_drag && group_by === "context" ? can_drop_group : undefined}
      on_group_drop={
        can_drag && group_by === "context" && on_drop_group
          ? (group) => {
              if (dragged_row && can_drop_group(group)) on_drop_group(dragged_row, group.key);
              set_dragged_row(null);
            }
          : undefined
      }
    />
  );
}
