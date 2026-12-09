// What a container node adds to its node page and to the unified table of nodes: its inbound routing rules, and the
// count of its bindings; the bindings themselves show in the node page's Bindings table.

// ── Imports ──────────────────────────────────────────────────────────────────

import { container_type } from "../../shared/containers/model.ts";
import type { Entry } from "../../shared/entries/model.ts";
import { use_data } from "../api.ts";
import { register_node_type } from "../contexts/node_types.tsx";

// ── Widget ───────────────────────────────────────────────────────────────────

function ContainerParts({ entry }: { entry: Entry }) {
  const rules = (use_data((api) => api.list_routing_rules()).data ?? []).filter((rule) => rule.target_node_id === entry.id);
  return (
    <div className="node-type-parts row gap-sm">
      <a className="button" href="#/routing">
        Routing ({rules.length})
      </a>
    </div>
  );
}

// How many bindings a container has, for the nodes table's column.
function BindingCount({ entry }: { entry: Entry }) {
  const count = use_data((api) => api.list_bindings(entry.id, null), [entry.id]).data?.length;
  return <>{count ?? ""}</>;
}

register_node_type(container_type, {
  widget: ({ entry }) => <ContainerParts entry={entry} />,
  columns: [{ id: "bindings", label: "Bindings", value: (entry) => <BindingCount entry={entry} /> }],
});
