// One table of long-term-memory nodes at scale, filtered by type, flags and tree shape, with type-specific columns
// added through the node_types registry and an in-place side panel (NodePanel) for editing.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useEffect, useState, type ReactNode } from "react";
import { Badge } from "@x-tech-laboratories/x-app/web/react/badges";
import { Select, Switch } from "@x-tech-laboratories/x-app/web/react/controls";
import { Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { PageHeading } from "@x-tech-laboratories/x-app/web/react/layout";
import { Empty, Loaded } from "@x-tech-laboratories/x-app/web/react/states";
import { Table2 } from "lucide-react";

import { global_context_id, type ContextSummary, type TreeShapeIssue, type TreeShapeKind } from "../../shared/contexts/model.ts";
import { item_type, type Entry } from "../../shared/entries/model.ts";
import { use_data } from "../api.ts";
import { NodePanel } from "../graph/NodePanel.tsx";
import { context_href } from "./actions.tsx";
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

              return (
                <table className="data-table" aria-label={title}>
                  <thead>
                    <tr>
                      <th>Title</th>
                      {!lock_type && <th>Type</th>}
                      <th>Path</th>
                      {extra_columns.map((col) => (
                        <th key={col.id}>{col.label}</th>
                      ))}
                      <th>Flags</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((entry) => {
                      const ctx = context_by_id.get(entry.id);
                      const issues = shape_by_node.get(entry.id) ?? [];
                      return (
                        <tr key={entry.id} className={entry.id === selected ? "picked" : undefined}>
                          <td>
                            <div className="item-title">
                              <TypeDot type={entry.type} />
                              <button type="button" className="link" aria-current={entry.id === selected} onClick={() => set_selected(entry.id)}>
                                {entry.title}
                              </button>
                              <a href={context_href(entry.id)} className="muted small" title="Open node page">
                                ↗
                              </a>
                            </div>
                            {entry.body && <div className="muted small item-snippet">{entry.body}</div>}
                          </td>
                          {!lock_type && <td>{entry.type}</td>}
                          <td className="muted small">{paths.get(entry.id) || "Global"}</td>
                          {extra_columns.map((col) => (
                            <td key={col.id}>{col.value(entry)}</td>
                          ))}
                          <td>
                            {entry.status === "proposed" && <Badge tone="warn">Proposed</Badge>}
                            {entry.retired_at && <Badge>Retired</Badge>}
                            {ctx?.is_archived && <Badge>Archived</Badge>}
                            {unfiled_ids.has(entry.id) && <Badge tone="info">Unfiled</Badge>}
                            {issues.map((issue, idx) => (
                              <Badge key={`${issue.kind}:${idx}`} tone={issue.kind === "redundant_clone" ? "warn" : "info"}>
                                {issue.kind.replace(/_/g, " ")}
                              </Badge>
                            ))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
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
