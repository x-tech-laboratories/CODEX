// One table of long-term-memory nodes at scale, filtered by type, flags and tree shape, with type-specific columns
// added through the node_types registry and an in-place side panel (NodePanel) for editing.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useEffect, useState, type ReactNode } from "react";
import { Badge } from "@x-tech-laboratories/x-app/web/react/badges";
import { Select, Switch } from "@x-tech-laboratories/x-app/web/react/controls";
import { confirm_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { PageHeading } from "@x-tech-laboratories/x-app/web/react/layout";
import { use_pref } from "@x-tech-laboratories/x-app/web/react/prefs";
import { Empty, Loaded } from "@x-tech-laboratories/x-app/web/react/states";
import { DataTable, type Sorting, type TableColumn } from "@x-tech-laboratories/x-app/web/react/table";
import { Table2 } from "lucide-react";

import { global_context_id, type ContextSummary, type TreeShapeIssue, type TreeShapeKind } from "../../shared/contexts/model.ts";
import { item_type, type Entry } from "../../shared/entries/model.ts";
import { calls, succeeds, use_data } from "../api.ts";
import { NodePanel } from "../graph/NodePanel.tsx";
import { context_href, move_destination_dialog, move_tree_node_raw, remove_tree_node_raw } from "./actions.tsx";
import { node_type_parts } from "./node_types.tsx";
import { TypeDot } from "./NodeTree.tsx";

// ── Filters ──────────────────────────────────────────────────────────────────

export type NodeFlagFilter = "all" | "proposed" | "retired" | "unfiled" | "archived" | "research";
export type NodeShapeFilter = "all" | "any_issue" | TreeShapeKind;

const flag_options: [NodeFlagFilter, string][] = [
  ["all", "All flags"],
  ["unfiled", "Unfiled (under Global)"],
  ["proposed", "Proposed"],
  ["retired", "Retired"],
  ["archived", "Archived"],
  ["research", "Research enabled"],
];

const shape_options: [NodeShapeFilter, string][] = [
  ["all", "Any shape"],
  ["any_issue", "Any shape issue"],
  ["too_many_children", "Too many children"],
  ["redundant_clone", "Redundant clone"],
  ["empty_branch", "Empty branch"],
];

// Computes the home breadcrumb path (excluding Global) for each context id.
function paths_by_id(contexts: ContextSummary[]): Map<string, string> {
  const by_id = new Map(contexts.map((each) => [each.id, each]));
  const result = new Map<string, string>();
  for (const node of contexts) {
    const parts: string[] = [];
    const seen = new Set<string>([node.id, global_context_id]);
    let at = node.parent_id;
    while (at && !seen.has(at)) {
      seen.add(at);
      const parent = by_id.get(at);
      if (!parent) break;
      parts.unshift(parent.name);
      at = parent.parent_id;
    }
    result.set(node.id, parts.join(" › "));
  }
  return result;
}

export interface NodesTableProps {
  initial_type?: string;
  lock_type?: boolean;
  focus?: string | null;
  title?: string;
  subtitle?: string;
  icon?: ReactNode;
  actions?: ReactNode;
  empty_title?: string;
}

const nodes_widths_pref = "codex-nodes-table-widths";
const nodes_order_pref = "codex-nodes-table-order";
const nodes_hidden_pref = "codex-nodes-table-hidden";

function is_width_map(value: unknown): value is Record<string, number> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && Object.values(value as Record<string, unknown>).every((v) => typeof v === "number"));
}

function is_string_list(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

// ── Page ─────────────────────────────────────────────────────────────────────

export function NodesTablePage({
  initial_type = "",
  lock_type = false,
  focus = null,
  title = "Nodes",
  subtitle = "Long-term memory as one filterable table of nodes, with type-specific columns and in-place editing.",
  icon,
  actions,
  empty_title,
}: NodesTableProps) {
  const [selected, set_selected] = useState<string | null>(focus);
  useEffect(() => set_selected(focus), [focus]);
  const [picked, set_picked] = useState<Set<string>>(new Set());
  const [sorting, set_sorting] = useState<Sorting[]>([]);
  const [saved_widths, set_saved_widths] = use_pref<Record<string, number>>(nodes_widths_pref, {}, is_width_map);
  const [widths, set_widths] = useState<Record<string, number>>(saved_widths);
  useEffect(() => set_widths(saved_widths), [saved_widths]);
  const [saved_order, set_saved_order] = use_pref<string[]>(nodes_order_pref, [], is_string_list);
  const [hidden_columns, set_hidden_columns] = use_pref<string[]>(nodes_hidden_pref, [], is_string_list);
  const [type_filter, set_type_filter] = useState(initial_type);
  const [flag_filter, set_flag_filter] = useState<NodeFlagFilter>("all");
  const [shape_filter, set_shape_filter] = useState<NodeShapeFilter>("all");
  const [query, set_query] = useState("");
  const [with_retired, set_with_retired] = useState(false);

  const include_retired = with_retired || flag_filter === "retired";
  const data = use_data(
    async (api) => {
      const [entries, contexts, types, unfiled, shape] = await Promise.all([
        api.list_entries({ ...(type_filter ? { type: type_filter } : {}), include_retired }, 1000),
        api.list_contexts(true),
        api.list_entry_types(),
        api.list_unfiled(),
        api.get_tree_shape(),
      ]);
      return { entries: entries.filter((entry) => entry.type !== item_type && entry.id !== global_context_id), contexts, types, unfiled, shape };
    },
    [type_filter, include_retired],
  );

  const extra_columns = type_filter ? node_type_parts(type_filter).columns ?? [] : [];

  return (
    <>
      <PageHeading title={title} icon={icon ?? <Icon icon={Table2} />} subtitle={subtitle} actions={actions} />
      <div className="graph-layout">
        <div className="graph-main">
          <div className="row-actions" style={{ flexWrap: "wrap", marginBottom: "0.75rem" }}>
            {!lock_type && data.data && (
              <Select<string>
                label="Type"
                options={[["", "All types"], ...data.data.types.filter((t) => t.name !== item_type).map((t): [string, string] => [t.name, t.name])]}
                value={type_filter}
                on_change={set_type_filter}
              />
            )}
            <Select<NodeFlagFilter> label="Flag" options={flag_options} value={flag_filter} on_change={set_flag_filter} />
            <Select<NodeShapeFilter> label="Shape" options={shape_options} value={shape_filter} on_change={set_shape_filter} />
            <input type="search" aria-label="Filter nodes" placeholder="Filter by title or body…" value={query} onChange={(event) => set_query(event.target.value)} />
            <Switch label="Show retired" show_label checked={with_retired} on_change={set_with_retired} />
          </div>
          <Loaded resource={data}>
            {({ entries, contexts, unfiled, shape }) => {
              const paths = paths_by_id(contexts);
              const context_by_id = new Map(contexts.map((each) => [each.id, each]));
              const unfiled_ids = new Set(unfiled.entries.map((entry) => entry.id));
              const shape_by_node = new Map<string, TreeShapeIssue[]>();
              for (const issue of shape) shape_by_node.set(issue.node_id, [...(shape_by_node.get(issue.node_id) ?? []), issue]);
              const q = query.trim().toLowerCase();

              const filtered = entries.filter((entry: Entry) => {
                const ctx = context_by_id.get(entry.id);
                const issues = shape_by_node.get(entry.id) ?? [];
                if (flag_filter === "proposed" && entry.status !== "proposed") return false;
                if (flag_filter === "retired" && !entry.retired_at) return false;
                if (flag_filter === "unfiled" && !unfiled_ids.has(entry.id)) return false;
                if (flag_filter === "archived" && !ctx?.is_archived) return false;
                if (flag_filter === "research" && entry.attributes.research_enabled !== true) return false;
                if (shape_filter === "any_issue" && issues.length === 0) return false;
                if (shape_filter !== "all" && shape_filter !== "any_issue" && !issues.some((issue) => issue.kind === shape_filter)) return false;
                if (q) {
                  const hay = `${entry.title} ${entry.body} ${paths.get(entry.id) ?? ""}`.toLowerCase();
                  if (!hay.includes(q)) return false;
                }
                return true;
              });

              if (filtered.length === 0) {
                return <Empty title={empty_title ?? `No matching ${title.toLowerCase()}`} hint="Adjust the filters above, or add a new node." />;
              }

              const visible_ids = new Set(filtered.map((entry) => entry.id));
              const picked_entries = filtered.filter((entry) => picked.has(entry.id));
              const all_picked = filtered.length > 0 && picked_entries.length === filtered.length;

              const toggle_pick = (id: string) => {
                set_picked((prev) => {
                  const next = new Set(prev);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                });
              };

              const toggle_all = () => {
                set_picked(all_picked ? new Set() : new Set(visible_ids));
              };

              const bulk_move = () => {
                const excluded = new Set(picked_entries.map((entry) => entry.id));
                move_destination_dialog({
                  title: `Move ${picked_entries.length} ${picked_entries.length === 1 ? "node" : "nodes"}`,
                  contexts: contexts.filter((ctx) => !ctx.is_archived),
                  excluded_ids: excluded,
                  on_move: async (parent_id) => {
                    const ok = await succeeds(async () => {
                      for (const entry of picked_entries) await move_tree_node_raw(entry, parent_id, null);
                    }, `Moved ${picked_entries.length} ${picked_entries.length === 1 ? "node" : "nodes"}.`);
                    if (ok) set_picked(new Set());
                  },
                });
              };

              const bulk_archive = (archive: boolean) => {
                void succeeds(async () => {
                  for (const entry of picked_entries) await calls().set_context_archived(entry.id, archive);
                }, archive ? `Archived ${picked_entries.length} ${picked_entries.length === 1 ? "node" : "nodes"}.` : `Brought back ${picked_entries.length} ${picked_entries.length === 1 ? "node" : "nodes"}.`).then((ok) => {
                  if (ok) set_picked(new Set());
                });
              };

              const bulk_delete = () => {
                confirm_dialog({
                  title: `Delete ${picked_entries.length} ${picked_entries.length === 1 ? "node" : "nodes"}?`,
                  message: "They go with everything whose home is beneath them, except what also sits under a parent elsewhere. Items stay in their own apps.",
                  confirm_label: "Delete",
                  danger: true,
                  run: async () => {
                    const ok = await succeeds(async () => {
                      for (const entry of picked_entries) await remove_tree_node_raw(entry);
                    }, `Deleted ${picked_entries.length} ${picked_entries.length === 1 ? "node" : "nodes"}.`);
                    if (ok) {
                      if (selected && picked.has(selected)) set_selected(null);
                      set_picked(new Set());
                    }
                  },
                });
              };

              const has_unarchived = picked_entries.some((entry) => !context_by_id.get(entry.id)?.is_archived);
              const has_archived = picked_entries.some((entry) => context_by_id.get(entry.id)?.is_archived);

              const columns: TableColumn<Entry>[] = [
                {
                  id: "select",
                  label: "Select",
                  header: (
                    <input
                      type="checkbox"
                      checked={all_picked}
                      onChange={toggle_all}
                      aria-label={all_picked ? "Clear selection" : "Select all nodes"}
                      onClick={(event) => event.stopPropagation()}
                    />
                  ),
                  sortable: false,
                  hideable: false,
                  movable: false,
                  width: 36,
                  min_width: 36,
                  max_width: 44,
                  cell: (entry) => (
                    <input
                      type="checkbox"
                      checked={picked.has(entry.id)}
                      onChange={() => toggle_pick(entry.id)}
                      onClick={(event) => event.stopPropagation()}
                      aria-label={`Select ${entry.title}`}
                    />
                  ),
                },
                {
                  id: "title",
                  label: "Title",
                  hideable: false,
                  movable: false,
                  width: 280,
                  min_width: 140,
                  max_width: 720,
                  sort: (entry) => entry.title.toLowerCase(),
                  text: (entry) => entry.title,
                  cell: (entry) => (
                    <div>
                      <div className="item-title">
                        <TypeDot type={entry.type} />
                        <button type="button" className="link" aria-current={entry.id === selected} onClick={() => set_selected(entry.id)}>
                          {entry.title}
                        </button>
                        <a href={context_href(entry.id)} className="muted small" title="Open node page" onClick={(event) => event.stopPropagation()}>
                          ↗
                        </a>
                      </div>
                      {entry.body && <div className="muted small item-snippet">{entry.body}</div>}
                    </div>
                  ),
                },
                ...(!lock_type
                  ? [
                      {
                        id: "type",
                        label: "Type",
                        width: 110,
                        min_width: 72,
                        max_width: 220,
                        movable: true,
                        sort: (entry: Entry) => entry.type.toLowerCase(),
                        text: (entry: Entry) => entry.type,
                        cell: (entry: Entry) => entry.type,
                      },
                    ]
                  : []),
                {
                  id: "path",
                  label: "Path",
                  width: 180,
                  min_width: 90,
                  max_width: 400,
                  movable: true,
                  sort: (entry) => (paths.get(entry.id) || "Global").toLowerCase(),
                  text: (entry) => paths.get(entry.id) || "Global",
                  cell: (entry) => <span className="muted small">{paths.get(entry.id) || "Global"}</span>,
                },
                ...extra_columns.map((col): TableColumn<Entry> => ({
                  id: `extra:${col.id}`,
                  label: col.label,
                  width: 140,
                  min_width: 80,
                  max_width: 360,
                  movable: true,
                  sortable: false,
                  cell: (entry) => col.value(entry),
                })),
                {
                  id: "flags",
                  label: "Flags",
                  width: 180,
                  min_width: 90,
                  max_width: 400,
                  movable: true,
                  sortable: false,
                  cell: (entry) => {
                    const ctx = context_by_id.get(entry.id);
                    const issues = shape_by_node.get(entry.id) ?? [];
                    return (
                      <>
                        {entry.status === "proposed" && <Badge tone="warn">Proposed</Badge>}
                        {entry.retired_at && <Badge>Retired</Badge>}
                        {ctx?.is_archived && <Badge>Archived</Badge>}
                        {unfiled_ids.has(entry.id) && <Badge tone="info">Unfiled</Badge>}
                        {issues.map((issue, idx) => (
                          <Badge key={`${issue.kind}:${idx}`} tone={issue.kind === "redundant_clone" ? "warn" : "info"}>
                            {issue.kind.replace(/_/g, " ")}
                          </Badge>
                        ))}
                      </>
                    );
                  },
                },
              ];

              const col_ids = columns.map((col) => col.id!);
              const movable_ids = col_ids.filter((id) => id !== "select" && id !== "title");
              const ordered_movable = [...saved_order.filter((id) => movable_ids.includes(id)), ...movable_ids.filter((id) => !saved_order.includes(id))];
              const column_order = ["select", "title", ...ordered_movable];

              return (
                <>
                  {picked_entries.length > 0 && (
                    <div className="bulk-action-bar" role="region" aria-label="Bulk actions">
                      <span className="bulk-action-count">{picked_entries.length} selected</span>
                      <span className="row-actions">
                        <button type="button" onClick={bulk_move}>
                          Move under…
                        </button>
                        {has_unarchived && (
                          <button type="button" onClick={() => bulk_archive(true)}>
                            Archive
                          </button>
                        )}
                        {has_archived && (
                          <button type="button" onClick={() => bulk_archive(false)}>
                            Bring back
                          </button>
                        )}
                        <button type="button" className="danger" onClick={bulk_delete}>
                          Delete…
                        </button>
                        <button type="button" className="quiet" onClick={() => set_picked(new Set())}>
                          Clear
                        </button>
                      </span>
                    </div>
                  )}
                  <DataTable<Entry>
                    caption={title}
                    columns={columns}
                    rows={filtered}
                    row_key={(entry) => entry.id}
                    sorting={sorting}
                    on_sorting_change={set_sorting}
                    column_order={column_order}
                    on_column_order_change={(next) => set_saved_order(next.filter((id) => id !== "select" && id !== "title"))}
                    column_widths={widths}
                    on_column_widths_change={(next, done) => {
                      set_widths(next);
                      if (done) set_saved_widths(next);
                    }}
                    column_hiding
                    hidden_columns={hidden_columns.filter((id) => movable_ids.includes(id))}
                    on_hidden_columns_change={set_hidden_columns}
                    row_selected={(entry) => picked.has(entry.id)}
                    row_class={(entry) => (entry.id === selected ? "picked" : undefined)}
                  />
                </>
              );
            }}
          </Loaded>
        </div>
        <div className="graph-side">
          {selected ? <NodePanel node_id={selected} on_pick={set_selected} on_close={() => set_selected(null)} /> : <p className="muted">Choose a node to inspect and edit it in place.</p>}
        </div>
      </div>
    </>
  );
}
