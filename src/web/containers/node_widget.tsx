// What a container node adds to its node page and to the unified table of nodes: its PARA role, bound external app
// containers, and inbound routing rules.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useState } from "react";
import { Dialog, open_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { FormRow } from "@x-tech-laboratories/x-app/web/react/layout";
import { Trash2 } from "lucide-react";

import type { ExternalContainer } from "../../shared/collectors/collector.ts";
import {
  container_roles,
  container_sync_directions,
  container_type,
  type ContainerBinding,
  type ContainerRole,
  type ContainerSyncDirection,
} from "../../shared/containers/model.ts";
import type { Entry } from "../../shared/entries/model.ts";
import { calls, succeeds, use_data } from "../api.ts";
import { register_node_type } from "../contexts/node_types.tsx";

// ── Helpers ──────────────────────────────────────────────────────────────────

const role_labels: Record<ContainerRole, string> = {
  project: "Project",
  area: "Area",
  resource: "Resource",
  archive: "Archive",
  custom: "Custom",
};

function role_of(entry: Entry): ContainerRole {
  const raw = String(entry.attributes.role ?? "custom");
  return (container_roles as readonly string[]).includes(raw) ? (raw as ContainerRole) : "custom";
}

function bindings_of(entry: Entry): ContainerBinding[] {
  return Array.isArray(entry.attributes.bindings) ? (entry.attributes.bindings as ContainerBinding[]) : [];
}

// ── Binding dialog ───────────────────────────────────────────────────────────

function AddBindingDialog({ node_id, on_close }: { node_id: string; on_close: () => void }) {
  const collectors = use_data((api) => api.list_collectors()).data ?? [];
  const bindable = collectors.filter((each) => each.can_follow || each.can_place);
  const [collector, set_collector] = useState("");
  const [available, set_available] = useState<ExternalContainer[]>([]);
  const [container_id, set_container_id] = useState("");
  const [label, set_label] = useState("");
  const [direction, set_direction] = useState<ContainerSyncDirection>("both");
  const [loading, set_loading] = useState(false);

  const pick_collector = async (next: string) => {
    set_collector(next);
    set_available([]);
    set_container_id("");
    set_label("");
    if (!next) return;
    set_loading(true);
    try {
      const list = await calls().list_collector_containers(next);
      set_available(list);
      if (list[0]) {
        set_container_id(list[0].id);
        set_label(list[0].label);
      }
    } catch {
      set_available([]);
    } finally {
      set_loading(false);
    }
  };

  const submit = async () => {
    if (!collector.trim() || !container_id.trim()) return;
    const ok = await succeeds(
      () => calls().add_container_binding(node_id, collector.trim(), container_id.trim(), label.trim() || container_id.trim(), direction),
      "Added container binding.",
    );
    if (ok) on_close();
  };

  return (
    <Dialog
      title="Bind app container"
      on_close={on_close}
      form={{
        submit_label: "Bind",
        submit_disabled: !collector.trim() || !container_id.trim(),
        on_submit: (event) => {
          event.preventDefault();
          void submit();
        },
      }}
      buttons={
        <button type="button" onClick={on_close}>
          Cancel
        </button>
      }
    >
      <FormRow label="App / collector" id="binding-collector">
        <select id="binding-collector" value={collector} onChange={(event) => void pick_collector(event.target.value)}>
          <option value="">Choose a collector…</option>
          {(bindable.length > 0 ? bindable : collectors).map((each) => (
            <option key={each.id} value={each.id}>
              {each.label}
            </option>
          ))}
        </select>
      </FormRow>
      {loading && <p className="muted small">Loading containers…</p>}
      {available.length > 0 ? (
        <FormRow label="External container" id="binding-container">
          <select
            id="binding-container"
            value={container_id}
            onChange={(event) => {
              const id = event.target.value;
              set_container_id(id);
              const found = available.find((each) => each.id === id);
              if (found) set_label(found.label);
            }}
          >
            {available.map((each) => (
              <option key={each.id} value={each.id}>
                {each.label}
              </option>
            ))}
          </select>
        </FormRow>
      ) : (
        <>
          <FormRow label="Container ID" id="binding-container-id">
            <input id="binding-container-id" value={container_id} onChange={(event) => set_container_id(event.target.value)} placeholder="folder:/path or tag:id" />
          </FormRow>
          <FormRow label="Label" id="binding-label">
            <input id="binding-label" value={label} onChange={(event) => set_label(event.target.value)} placeholder="Display name" />
          </FormRow>
        </>
      )}
      <FormRow label="Sync direction" id="binding-direction">
        <select id="binding-direction" value={direction} onChange={(event) => set_direction(event.target.value as ContainerSyncDirection)}>
          {container_sync_directions.map((dir) => (
            <option key={dir} value={dir}>
              {dir === "both" ? "Both (pull items & push moves)" : dir === "pull" ? "Pull only (follow external container)" : "Push only (move routed items here)"}
            </option>
          ))}
        </select>
      </FormRow>
    </Dialog>
  );
}

// ── Widget ───────────────────────────────────────────────────────────────────

function ContainerParts({ entry }: { entry: Entry }) {
  const role = role_of(entry);
  const bindings = bindings_of(entry);
  const rules = (use_data((api) => api.list_routing_rules()).data ?? []).filter((rule) => rule.target_node_id === entry.id);

  return (
    <div className="node-type-parts stack gap-sm">
      <div className="row gap-sm">
        <label className="row gap-xs">
          <span className="muted small">Role</span>
          <select
            aria-label="Container role"
            value={role}
            onChange={(event) => void succeeds(() => calls().set_container_role(entry.id, event.target.value as ContainerRole), "Updated role.")}
          >
            {container_roles.map((each) => (
              <option key={each} value={each}>
                {role_labels[each]}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => open_dialog((close) => <AddBindingDialog node_id={entry.id} on_close={close} />)}>
          Bind app container
        </button>
        <a className="button" href="#/routing">
          Routing ({rules.length})
        </a>
      </div>

      {bindings.length > 0 ? (
        <div className="stack gap-xs">
          {bindings.map((binding) => (
            <div key={binding.id} className="row gap-sm">
              <span className="pill">{binding.collector}</span>
              <span>{binding.label || binding.container_id}</span>
              <span className="muted small">({binding.direction})</span>
              <button
                type="button"
                className="icon"
                aria-label={`Remove binding ${binding.label || binding.container_id}`}
                onClick={() => void succeeds(() => calls().remove_container_binding(entry.id, binding.id), "Removed binding.")}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted small">No external app containers bound yet.</p>
      )}
    </div>
  );
}

register_node_type(container_type, {
  widget: ({ entry }) => <ContainerParts entry={entry} />,
  columns: [
    { id: "role", label: "Role", value: (entry) => role_labels[role_of(entry)] },
    { id: "bindings", label: "Bindings", value: (entry) => String(bindings_of(entry).length) },
  ],
});
