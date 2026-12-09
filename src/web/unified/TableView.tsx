// Hierarchical, sortable, column-configurable Table view built on X-App's DataTable, with tree expand/collapse
// navigation for contexts and nested filed items.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useEffect, useState } from "react";
import { Badge, Chip, Chips, ColorDot } from "@x-tech-laboratories/x-app/web/react/badges";
import { Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { DataTable, type DropPlacement, type Sorting, type TableColumn } from "@x-tech-laboratories/x-app/web/react/table";
import { ExternalLink, Tag as TagIcon } from "lucide-react";

import { global_context_id, type ContextSummary } from "../../shared/contexts/model.ts";
import type { Tag, TagGroup, ViewLayout } from "../../shared/tags/model.ts";
import { look_of } from "../contexts/kinds.tsx";
import { TypeDot } from "../contexts/NodeTree.tsx";
import { open_tag_picker_dialog } from "../tags/TagDialogs.tsx";
import { context_path_names, group_tags_for_entry, group_unified_entries, type EntryGroup, type UnifiedEntry } from "./model.ts";

// ── Tree rows ────────────────────────────────────────────────────────────────

export interface TableTreeRow {
  id: string;
  parent_id: string | null;
  entry: UnifiedEntry | null;
  group: EntryGroup | null;
  children: TableTreeRow[];
}

export function build_table_rows(
  entries: readonly UnifiedEntry[],
  is_filtered: boolean,
  group_by: string | null,
  tags: readonly Tag[],
  groups: readonly TagGroup[],
  contexts: readonly ContextSummary[],
): { roots: TableTreeRow[]; all_parent_ids: string[] } {
  if (group_by && group_by !== "none") {
    const buckets = group_unified_entries(entries, group_by, tags, groups, contexts, false);
    const roots: TableTreeRow[] = buckets.map((bucket) => ({
      id: `group:${bucket.id}`,
      parent_id: null,
      entry: null,
      group: bucket,
      children: bucket.entries.map((entry): TableTreeRow => ({
        id: `${bucket.id}:${entry.key}`,
        parent_id: group_by === "context" && bucket.id !== "__unfiled__" ? bucket.id : null,
        entry,
        group: null,
        children: [],
      })),
    }));
    return { roots, all_parent_ids: roots.filter((row) => row.children.length > 0).map((row) => row.id) };
  }

  if (is_filtered) {
    return {
      roots: entries.map((entry): TableTreeRow => ({ id: entry.key, parent_id: null, entry, group: null, children: [] })),
      all_parent_ids: [],
    };
  }

  return build_table_tree(entries);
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
        group: null,
        children: [],
      }),
    );
    const children = [...sub_nodes, ...sub_items];
    if (children.length > 0) all_parent_ids.push(entry.key);
    return { id: entry.key, parent_id, entry, group: null, children };
  }

  const roots: TableTreeRow[] = [
    ...root_nodes.map((entry) => make_node_row(entry, null, new Set())),
    ...root_items.map((entry): TableTreeRow => ({ id: entry.key, parent_id: null, entry, group: null, children: [] })),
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

// ── View ─────────────────────────────────────────────────────────────────────

export function TableView({
  roots,
  expanded,
  on_expanded_change,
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
  total_selectable = 0,
  on_toggle_select,
  on_toggle_all,
  on_drop_row,
}: {
  roots: TableTreeRow[];
  expanded: string[];
  on_expanded_change: (next: string[]) => void;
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
  total_selectable?: number;
  on_toggle_select?: (key: string, shift: boolean) => void;
  on_toggle_all?: () => void;
  on_drop_row?: (dragged: TableTreeRow, target: TableTreeRow, placement: DropPlacement) => void;
}) {
  const [widths, set_widths] = useState<Record<string, number>>(layout.column_widths ?? {});
  const [dragged_row, set_dragged_row] = useState<TableTreeRow | null>(null);

  useEffect(() => {
    set_widths(layout.column_widths ?? {});
  }, [layout.column_widths]);

  const group_column_ids = groups.map((group) => `group:${group.id}`);
  const all_column_ids = ["title", "kind", "collector", ...group_column_ids, "context", "status", "updated", "actions"];
  const default_visible = ["title", "kind", "collector", ...group_column_ids, "context", "updated"];

  // Respect explicit hidden_columns when present; otherwise upgrade legacy layout.columns while keeping new tag-group columns visible.
  const hidden_columns = layout.hidden_columns
    ? layout.hidden_columns.filter((id) => id !== "title" && id !== "actions" && all_column_ids.includes(id))
    : layout.columns.length > 0
      ? all_column_ids.filter((id) => id !== "title" && id !== "actions" && !id.startsWith("group:") && !layout.columns.includes(id))
      : all_column_ids.filter((id) => id !== "title" && id !== "actions" && !default_visible.includes(id));

  const saved_order = (layout.column_order ?? []).filter((id) => all_column_ids.includes(id) && id !== "title" && id !== "actions");
  const movable_ids = all_column_ids.filter((id) => id !== "title" && id !== "actions");
  const ordered_movable = [...saved_order, ...movable_ids.filter((id) => !saved_order.includes(id))];
  const column_order = ["title", ...ordered_movable, "actions"];

  const sorting: Sorting[] = layout.sort_by ? [{ key: layout.sort_by, descending: layout.sort_dir === "desc" }] : [];
  const all_selected = Boolean(selected_keys && total_selectable > 0 && selected_keys.size === total_selectable);

  const group_columns: TableColumn<TableTreeRow>[] = groups.map((group) => ({
    id: `group:${group.id}`,
    label: group.name,
    width: 140,
    min_width: 80,
    max_width: 480,
    movable: true,
    sort: (row) => (row.entry ? group_tags_for_entry(row.entry, group.id, tags).map((tag) => tag.name).join(", ").toLowerCase() : ""),
    text: (row) => (row.entry ? group_tags_for_entry(row.entry, group.id, tags).map((tag) => tag.name).join(", ") : ""),
    cell: (row) => {
      if (!row.entry) return null;
      const matched = group_tags_for_entry(row.entry, group.id, tags);
      if (matched.length === 0) return null;
      return (
        <Chips inline>
          {matched.map((tag) => (
            <Chip key={tag.id}>
              {tag.color && <ColorDot color={tag.color} />}
              {tag.icon ? `${tag.icon} ` : ""}
              {tag.name}
            </Chip>
          ))}
        </Chips>
      );
    },
  }));

  const columns: TableColumn<TableTreeRow>[] = [
    {
      id: "title",
      label: "Title",
      header: on_toggle_select ? (
        <span className="unified-title-header">
          <input
            type="checkbox"
            className="unified-row-check"
            checked={all_selected}
            onChange={() => on_toggle_all?.()}
            onClick={(event) => event.stopPropagation()}
            aria-label={all_selected ? "Clear selection" : "Select all"}
          />
          <span>Title</span>
        </span>
      ) : undefined,
      hideable: false,
      movable: false,
      width: 280,
      min_width: 140,
      max_width: 720,
      sort: (row) => (row.group ? row.group.label : row.entry!.title).toLowerCase(),
      text: (row) => (row.group ? row.group.label : row.entry!.title),
      cell: (row) => {
        if (row.group) {
          return (
            <span className="unified-row-main unified-group-label">
              {row.group.color && <ColorDot color={row.group.color} />}
              <strong>{row.group.label}</strong>
              <span className="muted small">{row.group.entries.length}</span>
            </span>
          );
        }
        const entry = row.entry!;
        return (
          <span className="unified-row-main">
            {on_toggle_select && (
              <input
                type="checkbox"
                className="unified-row-check"
                checked={Boolean(selected_keys?.has(entry.key))}
                onChange={() => on_toggle_select(entry.key, false)}
                onClick={(event) => event.stopPropagation()}
                aria-label={`Select ${entry.title}`}
              />
            )}
            {entry.target_kind === "node" ? <TypeDot type={entry.kind} /> : <Icon icon={look_of(entry.kind).icon} />}
            <span className="unified-row-title">{entry.title}</span>
          </span>
        );
      },
    },
    {
      id: "kind",
      label: "Kind",
      width: 110,
      min_width: 72,
      max_width: 240,
      movable: true,
      sort: (row) => (row.entry ? row.entry.kind.toLowerCase() : ""),
      text: (row) => (row.entry ? row.entry.kind : ""),
      cell: (row) => (row.entry ? <Badge>{row.entry.target_kind === "node" ? row.entry.kind : look_of(row.entry.kind).singular}</Badge> : null),
    },
    {
      id: "collector",
      label: "Source",
      width: 120,
      min_width: 72,
      max_width: 260,
      movable: true,
      sort: (row) => (row.entry ? row.entry.collector.toLowerCase() : ""),
      text: (row) => (row.entry ? row.entry.collector || "node" : ""),
      cell: (row) => (row.entry ? <span className="muted small">{row.entry.collector || "node"}</span> : null),
    },
    ...group_columns,
    {
      id: "context",
      label: "Context",
      width: 160,
      min_width: 90,
      max_width: 400,
      movable: true,
      sort: (row) => (row.entry ? context_text(row.entry, contexts).toLowerCase() : ""),
      text: (row) => (row.entry ? context_text(row.entry, contexts) : ""),
      cell: (row) => (row.entry ? <span className="muted small">{context_text(row.entry, contexts)}</span> : null),
    },
    {
      id: "status",
      label: "Status",
      width: 110,
      min_width: 72,
      max_width: 220,
      movable: true,
      sort: (row) => (row.entry ? row.entry.status.toLowerCase() : ""),
      text: (row) => (row.entry ? row.entry.status : ""),
      cell: (row) => (row.entry ? <span className="muted small">{row.entry.status}</span> : null),
    },
    {
      id: "updated",
      label: "Updated",
      width: 110,
      min_width: 80,
      max_width: 220,
      movable: true,
      sort: (row) => (row.entry ? row.entry.updated_at : ""),
      text: (row) => (row.entry ? format_date(row.entry.updated_at) : ""),
      cell: (row) => (row.entry ? <span className="muted small">{format_date(row.entry.updated_at)}</span> : null),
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
        if (!row.entry) return null;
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
    if (!dragged_row?.entry || !can_drag) return false;
    if (dragged_row.id === target.id) return false;
    // Dropping onto a context group row moves the dragged node/item into that context.
    if (target.group) {
      if (group_by !== "context") return false;
      const dest_id = target.group.id === "__unfiled__" ? null : target.group.id;
      if (dragged_row.entry.target_kind === "node" && is_descendant(dragged_row.entry.id, dest_id, contexts)) return false;
      return true;
    }
    if (!target.entry) return false;
    if (placement === "inside" && target.entry.target_kind !== "node") return false;
    const dest_id = placement === "inside" ? target.entry.id : target.parent_id;
    if (dragged_row.entry.target_kind === "node" && is_descendant(dragged_row.entry.id, dest_id, contexts)) return false;
    return true;
  };

  return (
    <DataTable<TableTreeRow>
      columns={columns}
      rows={roots}
      row_key={(row) => row.id}
      get_children={has_tree ? (row) => (row.children.length > 0 ? row.children : undefined) : undefined}
      expanded={has_tree ? expanded : undefined}
      on_expanded_change={has_tree ? on_expanded_change : undefined}
      sorting={sorting}
      on_sorting_change={(next) => {
        const first = next[0];
        on_layout_change({ ...layout, sort_by: first ? first.key : null, sort_dir: first?.descending ? "desc" : "asc" });
      }}
      column_order={column_order}
      on_column_order_change={(next) =>
        on_layout_change({ ...layout, column_order: next.filter((id) => id !== "select" && id !== "title" && id !== "actions") })
      }
      column_widths={widths}
      on_column_widths_change={(next, done) => {
        set_widths(next);
        if (done) on_layout_change({ ...layout, column_widths: next });
      }}
      column_hiding
      hidden_columns={hidden_columns}
      on_hidden_columns_change={(next_hidden) => {
        const hidden_set = new Set(next_hidden);
        const visible = all_column_ids.filter((id) => id !== "actions" && !hidden_set.has(id));
        on_layout_change({ ...layout, columns: visible, hidden_columns: next_hidden });
      }}
      row_selected={(row) => Boolean(row.entry && selected_keys?.has(row.entry.key))}
      on_row_click={(row, event) => {
        if (!row.entry) return;
        if (on_toggle_select && (event.ctrlKey || event.metaKey || event.shiftKey || (selected_keys && selected_keys.size > 0))) {
          on_toggle_select(row.entry.key, event.shiftKey);
          return;
        }
        on_open(row.entry);
      }}
      on_row_context_menu={(row, event) => {
        if (row.entry) on_menu(event, row.entry);
      }}
      on_row_drag_start={can_drag ? (row) => row.entry && set_dragged_row(row) : undefined}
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
    />
  );
}
