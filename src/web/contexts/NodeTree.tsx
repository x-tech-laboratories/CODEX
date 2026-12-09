// The sidebar's tree of nodes, every type in it: open one by clicking it, drag one onto or beside another to move its
// home, and right-click to put it under a second parent, which then shows it there too as an italic "also here" row.

// ── Imports ──────────────────────────────────────────────────────────────────

import { ColorDot } from "@x-tech-laboratories/x-app/web/react/badges";
import { tone_token } from "@x-tech-laboratories/x-app/web/react/graph";
import { open_context_menu } from "@x-tech-laboratories/x-app/web/react/menus";
import { use_pref } from "@x-tech-laboratories/x-app/web/react/prefs";
import { Tree } from "@x-tech-laboratories/x-app/web/react/tree";

import { global_context_id, type ContextSummary } from "../../shared/contexts/model.ts";
import { calls, succeeds, use_data } from "../api.ts";
import { type_tone } from "../graph/look.ts";
import { context_href, context_menu, move_tree_node } from "./actions.tsx";
import { new_node } from "./NewNodeDialog.tsx";

// ── Rows ─────────────────────────────────────────────────────────────────────

// A row of the tree: a node at its home, or the same node again under a parent it is cloned under.
export interface TreeRow {
  id: string;
  parent_id: string | null;
  position: number;
  node: ContextSummary;
  // The parent this row shows the node under as a clone; null at its home.
  clone_under: string | null;
}

// Each node at its home, and once more under each parent it is cloned under, that row's id naming both.
export function tree_rows(nodes: ContextSummary[]): TreeRow[] {
  const shown = new Set(nodes.map((node) => node.id));
  return nodes.flatMap((node) => [
    { id: node.id, parent_id: node.parent_id, position: node.position, node, clone_under: null },
    ...node.also_under.filter((parent) => shown.has(parent)).map((parent) => ({ id: `${node.id}@${parent}`, parent_id: parent, position: Number.MAX_SAFE_INTEGER, node, clone_under: parent })),
  ]);
}

// The dot in the colour of a node's type.
export function TypeDot({ type }: { type: string }) {
  return <ColorDot color={`var(${tone_token(type_tone(type))})`} />;
}

const collapsed_pref = "codex-contexts-collapsed";

function is_text_list(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

// ── Tree ─────────────────────────────────────────────────────────────────────

export function NodeTree({ active_id }: { active_id: string | null }) {
  const nodes = use_data((api) => api.list_contexts(false));
  const [collapsed, set_collapsed] = use_pref<string[]>(collapsed_pref, [], is_text_list);
  const list = (nodes.status === "loaded" ? nodes.data : null) ?? [];
  const rows = tree_rows(list);

  return (
    <nav className="context-tree" aria-label="Tree">
      <div className="context-tree-head">
        <span className="field-label">Tree</span>
        <span className="row-actions">
          <button type="button" onClick={() => new_node()}>
            New
          </button>
        </span>
      </div>
      {nodes.status === "loaded" && list.length <= 1 && <p className="muted context-tree-empty">Global holds everything. Add a note beneath it for each subject you keep things for, and narrower ones beneath those.</p>}
      <Tree<TreeRow>
        items={rows}
        label="Tree"
        render_item={(row) => (
          <span className={row.clone_under ? "tree-row is-clone" : "tree-row"}>
            <TypeDot type={row.node.type} />
            <span>{row.node.name}</span>
            {row.clone_under && <span className="muted small">also here</span>}
          </span>
        )}
        render_extra={(row) => (row.node.item_count > 0 && !row.clone_under ? <span className="muted">{row.node.item_count}</span> : null)}
        name_of={(row) => row.node.name}
        collapsed={new Set(collapsed)}
        on_collapsed_change={(next) => set_collapsed([...next])}
        selected_id={active_id}
        on_select={(row) => (window.location.hash = context_href(row.node.id).slice(1))}
        allow_inside
        // Global stays the root: it is never dragged and nothing goes beside it; a clone's row is moved from its home.
        can_drop={(dragged, target, placement) => dragged.id !== global_context_id && dragged.clone_under === null && (target.id !== global_context_id || placement === "inside") && (target.clone_under === null || placement !== "inside")}
        on_move={(row, move) => void move_tree_node(row.node, move.parent_id, move.position)}
        on_context_menu={(event, row) =>
          open_context_menu(
            event,
            row.clone_under
              ? [
                  { label: "Open", run: () => (window.location.hash = context_href(row.node.id).slice(1)) },
                  { label: "Take out from here", run: () => void succeeds(() => calls().remove_node_parent(row.node.id, row.clone_under!), `${row.node.name} stays under its home.`) },
                ]
              : context_menu(row.node),
          )
        }
      />
    </nav>
  );
}
