// One table of long-term-memory nodes at scale, filtered by type, flags and tree shape, with type-specific columns
// added through the node_types registry and an in-place side panel (NodePanel) for editing.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Badge } from "@x-tech-laboratories/x-app/web/react/badges";
import { Select, Switch } from "@x-tech-laboratories/x-app/web/react/controls";
import { confirm_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { PageHeading } from "@x-tech-laboratories/x-app/web/react/layout";
import { use_pref } from "@x-tech-laboratories/x-app/web/react/prefs";
import { Empty, Loaded } from "@x-tech-laboratories/x-app/web/react/states";
import { DataTable, use_table_layout, type TableColumn, type TableLayoutValue } from "@x-tech-laboratories/x-app/web/react/table";
import { BulkActionBar, use_selection } from "@x-tech-laboratories/x-app/web/react/view_controls";
import { Table2 } from "lucide-react";

import { global_context_id, type ContextSummary, type TreeShapeIssue, type TreeShapeKind } from "../../shared/contexts/model.ts";
import { field_type, group_of, item_type, type Entry } from "../../shared/entries/model.ts";
import { calls, succeeds, use_data } from "../api.ts";
import { NodePanel } from "../graph/NodePanel.tsx";
import { context_href, move_destination_dialog, move_tree_node_raw, remove_tree_node_raw } from "./actions.tsx";
import { node_type_parts, type NodeColumn } from "./node_types.tsx";
import { TypeDot } from "./NodeTree.tsx";

// A custom field's value as a table cell shows it.
function custom_text(value: unknown): string {
  return value === true ? "Yes" : value === false ? "No" : value === undefined || value === null ? "" : String(value);
}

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
  // What a type's page shows above its table, such as its runs or what waits for the user.
  panel?: ReactNode;
}

const nodes_layout_pref = "codex-nodes-table-layout";

function is_table_layout(value: unknown): value is TableLayoutValue {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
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
  panel,
}: NodesTableProps) {
  const [selected, set_selected] = useState<string | null>(focus);
  useEffect(() => set_selected(focus), [focus]);
  const [saved_layout, set_saved_layout] = use_pref<TableLayoutValue>(lock_type && initial_type ? `${nodes_layout_pref}-${initial_type}` : nodes_layout_pref, {}, is_table_layout);
  const [type_filter, set_type_filter] = useState(initial_type);
  const [flag_filter, set_flag_filter] = useState<NodeFlagFilter>("all");
  const [shape_filter, set_shape_filter] = useState<NodeShapeFilter>("all");
  const [query, set_query] = useState("");
  const [with_retired, set_with_retired] = useState(false);

  const include_retired = with_retired || flag_filter === "retired";
  const data = use_data(
    async (api) => {
      const [entries, contexts, types, unfiled, shape, fields] = await Promise.all([
        api.list_entries({ ...(type_filter ? { type: type_filter } : {}), include_retired }, 1000),
        api.list_contexts(true),
        api.list_entry_types(),
        api.list_unfiled(),
        api.get_tree_shape(),
        api.list_entries({ type: field_type }),
      ]);
      return { entries: entries.filter((entry) => entry.type !== item_type && entry.id !== global_context_id), contexts, types, unfiled, shape, fields };
    },
    [type_filter, include_retired],
  );

  const fields = data.data?.fields;
  const extra_columns = useMemo(() => {
    // The custom fields marked to show as a column, after the type's own.
    const custom = (fields ?? []).flatMap((field): NodeColumn[] => {
      const shape = group_of(field.attributes, field_type);
      const key = String(shape.key ?? "");
      if (!key || shape.column !== true) return [];
      return [{ id: `custom_${key}`, label: field.title, value: (entry) => custom_text(group_of(entry.attributes, "custom")[key]) }];
    });
    return [...(type_filter ? (node_type_parts(type_filter).columns ?? []) : []), ...custom];
  }, [type_filter, fields]);
  const all_column_ids = useMemo(
    () => ["title", ...(!lock_type ? ["type"] : []), "path", ...extra_columns.map((col) => `extra:${col.id}`), "flags"],
    [lock_type, extra_columns],
  );
  const table_layout = use_table_layout({
    all_columns: all_column_ids,
    pinned_start: ["title"],
    value: saved_layout,
    on_change: set_saved_layout,
  });

  const derived = useMemo(() => {
    if (!data.data) return null;
    const { entries, contexts, unfiled, shape } = data.data;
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

    return { contexts, paths, context_by_id, unfiled_ids, shape_by_node, filtered };
  }, [data.data, flag_filter, shape_filter, query]);

  const visible_ids = useMemo(() => derived?.filtered.map((entry) => entry.id) ?? [], [derived]);
  const selection = use_selection(visible_ids);

  return (
    <>
      <PageHeading title={title} icon={icon ?? <Icon icon={Table2} />} subtitle={subtitle} actions={actions} />
      {panel}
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
            {() => {
              const { contexts, paths, context_by_id, unfiled_ids, shape_by_node, filtered } = derived!;

              if (filtered.length === 0) {
                return <Empty title={empty_title ?? `No matching ${title.toLowerCase()}`} hint="Adjust the filters above, or add a new node." />;
              }

              const picked_entries = filtered.filter((entry) => selection.selected.has(entry.id));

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
                    if (ok) selection.clear();
                  },
                });
              };

              const bulk_archive = (archive: boolean) => {
                void succeeds(async () => {
                  for (const entry of picked_entries) await calls().set_context_archived(entry.id, archive);
                }, archive ? `Archived ${picked_entries.length} ${picked_entries.length === 1 ? "node" : "nodes"}.` : `Brought back ${picked_entries.length} ${picked_entries.length === 1 ? "node" : "nodes"}.`).then((ok) => {
                  if (ok) selection.clear();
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
                      if (selected && selection.selected.has(selected)) set_selected(null);
                      selection.clear();
                    }
                  },
                });
              };

              const has_unarchived = picked_entries.some((entry) => !context_by_id.get(entry.id)?.is_archived);
              const has_archived = picked_entries.some((entry) => context_by_id.get(entry.id)?.is_archived);

              const columns: TableColumn<Entry>[] = [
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
                        {entry.retired_at && <Badge tone="none">Retired</Badge>}
                        {ctx?.is_archived && <Badge tone="none">Archived</Badge>}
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

              return (
                <>
                  <BulkActionBar
                    count={selection.count}
                    total={filtered.length}
                    on_select_all={selection.select_all}
                    on_clear={selection.clear}
                  >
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
                  </BulkActionBar>
                  <DataTable<Entry>
                    caption={title}
                    columns={columns}
                    rows={filtered}
                    row_key={(entry) => entry.id}
                    row_label={(entry) => entry.title}
                    column_hiding
                    {...table_layout}
                    selected_keys={selection.selected}
                    on_selected_keys_change={selection.set_selected}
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
