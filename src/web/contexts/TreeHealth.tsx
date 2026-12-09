// The unfiled tray, missing items and tree shape checks shown on Global: items and leaf entries sitting directly under
// Global offered for filing, items gone from their apps and deleted conversations' leftovers to clear, and structural
// issues (overcrowded nodes, redundant clones, empty branches) with quick actions.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useState } from "react";
import { Badge } from "@x-tech-laboratories/x-app/web/react/badges";
import { Select } from "@x-tech-laboratories/x-app/web/react/controls";
import { confirm_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { Section } from "@x-tech-laboratories/x-app/web/react/layout";

import { global_context_id, type ContextSummary, type MissingItem, type TreeShapeIssue, type TreeShapeKind } from "../../shared/contexts/model.ts";
import { calls, succeeds, use_data } from "../api.ts";
import { context_href } from "./actions.tsx";
import { TypeDot } from "./NodeTree.tsx";

// ── Unfiled tray ─────────────────────────────────────────────────────────────

// Lists items and leaf entries sitting directly under Global so they can be filed into a narrower node in one step.
export function UnfiledTraySection({ all }: { all: ContextSummary[] }) {
  const tray = use_data((api) => api.list_unfiled());
  const [targets, set_targets] = useState<Record<string, string>>({});
  const data = tray.data;
  if (!data || (data.items.length === 0 && data.entries.length === 0)) return null;
  const destinations = all.filter((node) => !node.is_archived && node.id !== global_context_id);
  const choices: [string, string][] = [["", "File under…"], ...destinations.map((node): [string, string] => [node.id, node.name])];
  const file_item = async (item_id: string, title: string, target_id: string) => {
    if (!target_id) return;
    const dest = destinations.find((each) => each.id === target_id);
    if (await succeeds(() => calls().move_item(global_context_id, item_id, target_id), `Filed “${title}” under ${dest?.name ?? target_id}.`)) {
      void tray.reload(true);
    }
  };
  const file_entry = async (entry_id: string, title: string, target_id: string) => {
    if (!target_id || target_id === entry_id) return;
    const dest = destinations.find((each) => each.id === target_id);
    if (await succeeds(() => calls().move_context(entry_id, target_id, null), `Moved “${title}” under ${dest?.name ?? target_id}.`)) {
      void tray.reload(true);
    }
  };
  return (
    <Section title={`Unfiled tray (${data.items.length + data.entries.length})`}>
      <p className="muted small">Items and leaf nodes sitting directly under Global that may belong further down in the tree.</p>
      <ul className="item-list">
        {data.items.map((item) => (
          <li key={`item:${item.id}`} className="item-row">
            <div className="item-text">
              <div className="item-title">
                <a href={context_href(item.id)}>{item.title}</a>
                <Badge>{item.kind}</Badge>
              </div>
              {item.note && <span className="muted small">{item.note}</span>}
            </div>
            {destinations.length > 0 && (
              <Select<string>
                label={`File ${item.title}`}
                options={choices}
                value={targets[`item:${item.id}`] ?? ""}
                on_change={(value) => {
                  set_targets((prev) => ({ ...prev, [`item:${item.id}`]: value }));
                  void file_item(item.id, item.title, value);
                }}
              />
            )}
          </li>
        ))}
        {data.entries.map((entry) => (
          <li key={`entry:${entry.id}`} className="item-row">
            <div className="item-text">
              <div className="item-title">
                <TypeDot type={entry.type} />
                <a href={context_href(entry.id)}>{entry.title}</a>
                <Badge>{entry.type}</Badge>
              </div>
              {entry.line && <span className="muted small">{entry.line}</span>}
            </div>
            {destinations.length > 0 && (
              <Select<string>
                label={`Move ${entry.title}`}
                options={choices.filter(([value]) => value !== entry.id)}
                value={targets[`entry:${entry.id}`] ?? ""}
                on_change={(value) => {
                  set_targets((prev) => ({ ...prev, [`entry:${entry.id}`]: value }));
                  void file_entry(entry.id, entry.title, value);
                }}
              />
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}

// ── Missing items ────────────────────────────────────────────────────────────

function count_items(total: number): string {
  return total === 1 ? "1 item" : `${total} items`;
}

// Lists items their apps no longer have and deleted conversations' leftovers, to clear one by one or all at once.
export function MissingItemsSection() {
  const missing = use_data((api) => api.list_missing_items());
  const rows: MissingItem[] = missing.data ?? [];
  if (rows.length === 0) return null;
  const clear = (ids: string[] | undefined, what: string) => {
    confirm_dialog({
      title: `Clear ${what}?`,
      message: "They go from every node filing them, and anything filed beneath one moves up to its parent. Their apps are not touched, and History cannot bring them back.",
      confirm_label: "Clear",
      busy_label: "Clearing…",
      danger: true,
      run: async () => {
        if (await succeeds(() => calls().remove_missing_items(ids), `Cleared ${what}.`)) void missing.reload(true);
      },
    });
  };
  return (
    <Section
      title={`Missing (${rows.length})`}
      tools={
        <button type="button" className="danger" onClick={() => clear(undefined, `all ${count_items(rows.length)}`)}>
          Clear all
        </button>
      }
    >
      <p className="muted small">Items their apps no longer have, and what is left of deleted conversations.</p>
      <ul className="item-list">
        {rows.map((item) => (
          <li key={item.id} className="item-row">
            <div className="item-text">
              <div className="item-title">
                <span>{item.title}</span>
                <Badge>{item.is_conversation ? "conversation" : item.kind}</Badge>
                <Badge tone="bad">{item.is_conversation ? "Deleted" : "Missing"}</Badge>
              </div>
              <span className="muted small">
                {item.is_conversation ? "CODEX" : item.collector}
                {item.contexts.length > 0 ? ` — under ${item.contexts.map((context) => context.name).join(", ")}` : ""}
              </span>
            </div>
            <button type="button" onClick={() => clear([item.id], `“${item.title}”`)}>
              Clear
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

// ── Tree shape checks ────────────────────────────────────────────────────────

const shape_labels: Record<TreeShapeKind, string> = {
  too_many_children: "Too many children",
  redundant_clone: "Redundant clone",
  empty_branch: "Empty branch",
};

// Lists structural issues across the tree with links to the affected node and one-click removal for redundant clones.
export function TreeShapeSection() {
  const shape = use_data((api) => api.get_tree_shape());
  const issues: TreeShapeIssue[] = shape.data ?? [];
  if (issues.length === 0) return null;
  const drop_clone = async (issue: TreeShapeIssue) => {
    if (!issue.clone_parent_id) return;
    if (await succeeds(() => calls().remove_node_parent(issue.node_id, issue.clone_parent_id!), `Removed redundant clone of “${issue.node_name}”.`)) {
      void shape.reload(true);
    }
  };
  return (
    <Section title={`Tree shape (${issues.length})`}>
      <ul className="item-list">
        {issues.map((issue, index) => (
          <li key={`${issue.kind}:${issue.node_id}:${issue.clone_parent_id ?? index}`} className="item-row">
            <div className="item-text">
              <div className="item-title">
                <TypeDot type={issue.node_type} />
                <a href={context_href(issue.node_id)}>{issue.node_name}</a>
                <Badge tone={issue.kind === "redundant_clone" ? "warn" : "info"}>{shape_labels[issue.kind]}</Badge>
              </div>
              <span className="muted small">
                {issue.path.length > 0 ? `${issue.path.join(" › ")} — ` : ""}
                {issue.detail}
              </span>
            </div>
            {issue.kind === "redundant_clone" && issue.clone_parent_id && (
              <button type="button" onClick={() => void drop_clone(issue)}>
                Remove clone
              </button>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}
