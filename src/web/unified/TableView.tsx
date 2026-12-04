// Hierarchical, sortable, column-configurable Table view built on X-App's DataTable, with tree expand/collapse
// navigation for contexts and nested filed items.

// ── Imports ──────────────────────────────────────────────────────────────────

import { Badge, Chip, Chips, ColorDot } from "@x-tech-laboratories/x-app/web/react/badges";
import { Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { DataTable, type Sorting, type TableColumn } from "@x-tech-laboratories/x-app/web/react/table";
import { ExternalLink, Tag as TagIcon } from "lucide-react";

import { global_context_id, type ContextSummary } from "../../shared/contexts/model.ts";
import type { Tag, TagGroup, ViewLayout } from "../../shared/tags/model.ts";
import { look_of } from "../contexts/kinds.tsx";
import { TypeDot } from "../contexts/NodeTree.tsx";
import { open_tag_picker_dialog } from "../tags/TagDialogs.tsx";
import { context_path_names, group_unified_entries, visible_tags_for_entry, type EntryGroup, type UnifiedEntry } from "./model.ts";

// ── Tree rows ────────────────────────────────────────────────────────────────

export interface TableTreeRow {
  id: string;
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
      entry: null,
      group: bucket,
      children: bucket.entries.map((entry): TableTreeRow => ({
        id: `${bucket.id}:${entry.key}`,
        entry,
        group: null,
        children: [],
      })),
    }));
    return { roots, all_parent_ids: roots.filter((row) => row.children.length > 0).map((row) => row.id) };
  }

  if (is_filtered) {
    return {
      roots: entries.map((entry): TableTreeRow => ({ id: entry.key, entry, group: null, children: [] })),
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

  function make_node_row(entry: UnifiedEntry, trail: Set<string>): TableTreeRow {
    const next_trail = new Set(trail);
    next_trail.add(entry.id);
    const sub_nodes = (child_nodes.get(entry.id) ?? []).filter((child) => !next_trail.has(child.id)).map((child) => make_node_row(child, next_trail));
    const sub_items = (child_items.get(entry.id) ?? []).map(
      (item): TableTreeRow => ({
        id: `${item.key}@${entry.id}`,
        entry: item,
        group: null,
        children: [],
      }),
    );
    const children = [...sub_nodes, ...sub_items];
    if (children.length > 0) all_parent_ids.push(entry.key);
    return { id: entry.key, entry, group: null, children };
  }

  const roots: TableTreeRow[] = [
    ...root_nodes.map((entry) => make_node_row(entry, new Set())),
    ...root_items.map((entry): TableTreeRow => ({ id: entry.key, entry, group: null, children: [] })),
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

// ── View ─────────────────────────────────────────────────────────────────────

const all_column_ids = ["title", "kind", "collector", "tags", "context", "status", "updated", "actions"] as const;

export function TableView({
  roots,
  expanded,
  on_expanded_change,
  tags,
  groups,
  contexts,
  has_tree,
  layout,
  on_layout_change,
  on_open,
  on_menu,
}: {
  roots: TableTreeRow[];
  expanded: string[];
  on_expanded_change: (next: string[]) => void;
  tags: Tag[];
  groups: TagGroup[];
  contexts: ContextSummary[];
  has_tree: boolean;
  layout: ViewLayout;
  on_layout_change: (next: ViewLayout) => void;
  on_open: (entry: UnifiedEntry) => void;
  on_menu: (event: React.MouseEvent<HTMLElement>, entry: UnifiedEntry) => void;
}) {
  const active_ids = layout.columns.length > 0 ? layout.columns : ["title", "kind", "collector", "tags", "context", "updated"];
  const hidden_columns = all_column_ids.filter((id) => id !== "title" && id !== "actions" && !active_ids.includes(id));

  const sorting: Sorting[] = layout.sort_by ? [{ key: layout.sort_by, descending: layout.sort_dir === "desc" }] : [];

  const columns: TableColumn<TableTreeRow>[] = [
    {
      id: "title",
      label: "Title",
      hideable: false,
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
            {entry.target_kind === "node" ? <TypeDot type={entry.kind} /> : <Icon icon={look_of(entry.kind).icon} />}
            <span className="unified-row-title">{entry.title}</span>
          </span>
        );
      },
    },
    {
      id: "kind",
      label: "Kind",
      sort: (row) => (row.entry ? row.entry.kind.toLowerCase() : ""),
      text: (row) => (row.entry ? row.entry.kind : ""),
      cell: (row) => (row.entry ? <Badge>{row.entry.target_kind === "node" ? row.entry.kind : look_of(row.entry.kind).singular}</Badge> : null),
    },
    {
      id: "collector",
      label: "Source",
      sort: (row) => (row.entry ? row.entry.collector.toLowerCase() : ""),
      text: (row) => (row.entry ? row.entry.collector || "node" : ""),
      cell: (row) => (row.entry ? <span className="muted small">{row.entry.collector || "node"}</span> : null),
    },
    {
      id: "tags",
      label: "Tags",
      sortable: false,
      cell: (row) => {
        if (!row.entry) return null;
        const row_tags = visible_tags_for_entry(row.entry, tags);
        if (row_tags.length === 0) return null;
        return (
          <Chips inline>
            {row_tags.map((tag) => (
              <Chip key={tag.id}>
                {tag.color && <ColorDot color={tag.color} />}
                {tag.icon ? `${tag.icon} ` : ""}
                {tag.name}
              </Chip>
            ))}
          </Chips>
        );
      },
    },
    {
      id: "context",
      label: "Context",
      sort: (row) => (row.entry ? context_text(row.entry, contexts).toLowerCase() : ""),
      text: (row) => (row.entry ? context_text(row.entry, contexts) : ""),
      cell: (row) => (row.entry ? <span className="muted small">{context_text(row.entry, contexts)}</span> : null),
    },
    {
      id: "status",
      label: "Status",
      sort: (row) => (row.entry ? row.entry.status.toLowerCase() : ""),
      text: (row) => (row.entry ? row.entry.status : ""),
      cell: (row) => (row.entry ? <span className="muted small">{row.entry.status}</span> : null),
    },
    {
      id: "updated",
      label: "Updated",
      sort: (row) => (row.entry ? row.entry.updated_at : ""),
      text: (row) => (row.entry ? format_date(row.entry.updated_at) : ""),
      cell: (row) => (row.entry ? <span className="muted small">{format_date(row.entry.updated_at)}</span> : null),
    },
    {
      id: "actions",
      label: "",
      sortable: false,
      hideable: false,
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
                  target_kind: entry.target_kind,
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
      column_hiding
      hidden_columns={hidden_columns}
      on_hidden_columns_change={(next_hidden) => {
        const hidden_set = new Set(next_hidden);
        const visible = all_column_ids.filter((id) => id !== "actions" && !hidden_set.has(id));
        on_layout_change({ ...layout, columns: visible });
      }}
      on_row_click={(row) => {
        if (row.entry) on_open(row.entry);
      }}
      on_row_context_menu={(row, event) => {
        if (row.entry) on_menu(event, row.entry);
      }}
    />
  );
}
