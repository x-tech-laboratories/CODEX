// Adding a binding, or changing one: the node, the app, what in it to bind to, which way items go and its name; and
// the questions removing bindings or turning their pull off asks about the items they brought.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useMemo, useState } from "react";
import { SearchBox, Segmented, Select, Switch, TreePicker } from "@x-tech-laboratories/x-app/web/react/controls";
import { Dialog, open_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { FormRow } from "@x-tech-laboratories/x-app/web/react/layout";
import { Empty, Loaded } from "@x-tech-laboratories/x-app/web/react/states";
import { toast } from "@x-tech-laboratories/x-app/web/react/toasts";

import type { CollectorSummary } from "../../shared/collectors/collector.ts";
import { pulls, type Binding, type BindingDirection, type BindingTarget } from "../../shared/contexts/model.ts";
import { attempt, calls, succeeds, use_data } from "../api.ts";
import { binding_report_text, direction_labels } from "./words.ts";

// ── Targets ──────────────────────────────────────────────────────────────────

// The directions a target allows, in the order offered.
export function directions_for(target: Pick<BindingTarget, "can_pull" | "can_push">): BindingDirection[] {
  return [...(target.can_pull ? (["pull"] as const) : []), ...(target.can_push ? (["push"] as const) : []), ...(target.can_pull && target.can_push ? (["both"] as const) : [])];
}

// What one app offers to bind to, a tab per kind, narrowed as the filter is typed; one picked at a time.
function TargetList({ collector, taken, value, on_pick }: { collector: CollectorSummary; taken: Set<string>; value: string; on_pick: (target: BindingTarget) => void }) {
  const targets = use_data((api) => api.list_binding_targets(collector.id), [collector.id]);
  const [filter, set_filter] = useState("");
  const [tab, set_tab] = useState<string | null>(null);
  return (
    <Loaded resource={targets}>
      {(list) => {
        if (list.length === 0) return <Empty title="Nothing to bind to" hint={`${collector.label} offers no groups or containers yet; type an id below.`} />;
        const kinds = [...new Set(list.map((target) => target.kind))];
        const current = kinds.find((kind) => kind === tab) ?? kinds[0]!;
        const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
        const fits = (target: BindingTarget) => words.every((word) => `${target.label} ${target.id}`.toLowerCase().includes(word));
        return (
          <>
            {kinds.length > 1 && <Segmented label={`What ${collector.label} offers`} choices={kinds.map((kind) => ({ value: kind, label: kind }))} value={current} on_change={set_tab} />}
            <SearchBox label={`Filter ${collector.label}`} value={filter} on_input={set_filter} />
            <ul className="feed-list" aria-label={`${collector.label} ${current}`}>
              {list
                .filter((target) => target.kind === current && fits(target))
                .map((target) => (
                  <li key={target.id}>
                    <label>
                      <input type="radio" name="binding-target" checked={value === target.id} disabled={taken.has(target.id)} onChange={() => on_pick(target)} /> {target.label}
                      {target.group && <span className="muted"> · {target.group.label}</span>}
                      {taken.has(target.id) && <span className="muted"> · bound already</span>}
                    </label>
                  </li>
                ))}
            </ul>
          </>
        );
      }}
    </Loaded>
  );
}

// ── Adding ───────────────────────────────────────────────────────────────────

function AddBindingDialog({ node_id, on_close }: { node_id: string | null; on_close: () => void }) {
  const collectors = use_data(async (api) => (await api.list_collectors()).filter((collector) => collector.can_follow || collector.can_place));
  const contexts = use_data((api) => api.list_contexts(false), []);
  const existing = use_data((api) => api.list_bindings(null, null), []);
  const [node, set_node] = useState(node_id ?? "");
  const [chosen, set_chosen] = useState<string | null>(null);
  const [target, set_target] = useState<BindingTarget | null>(null);
  const [typed_id, set_typed_id] = useState("");
  const [label, set_label] = useState("");
  const [direction, set_direction] = useState<BindingDirection>("pull");
  const [busy, set_busy] = useState(false);

  const nodes = useMemo(() => (contexts.data ?? []).map((each) => ({ id: each.id, parent_id: each.parent_id, position: each.position, name: each.name })), [contexts.data]);

  return (
    <Loaded resource={collectors}>
      {(list) => {
        const collector = list.find((each) => each.id === chosen) ?? list[0];
        const taken = new Set((existing.data ?? []).filter((binding) => binding.node_id === node && binding.collector === collector?.id).map((binding) => binding.external_id));
        const external_id = target?.id ?? typed_id.trim();
        const allowed = target ? directions_for(target) : collector ? directions_for({ can_pull: collector.can_follow, can_push: collector.can_place }) : [];
        const way = allowed.includes(direction) ? direction : (allowed[0] ?? "pull");
        const submit = async () => {
          if (!collector || !node || !external_id) return;
          set_busy(true);
          const added = await attempt(() => calls().add_binding(node, collector.id, external_id, label.trim() || target?.label || external_id, way));
          if (added) {
            toast(`Bound ${added.label}. ${binding_report_text(added)}`, { tone: added.last_status === "failed" ? "bad" : "good" });
            on_close();
          } else set_busy(false);
        };
        return (
          <Dialog
            title="Add binding"
            subtitle="Ties a node to a group or container in another app: pull brings its items in, push places the node's items there."
            on_close={on_close}
            wide
            form={{
              submit_label: busy ? "Binding…" : "Bind",
              submit_disabled: busy || !collector || !node || !external_id || taken.has(external_id),
              on_submit: (event) => {
                event.preventDefault();
                void submit();
              },
            }}
            buttons={<button type="button" onClick={on_close}>Cancel</button>}
          >
            {!collector ? (
              <Empty title="No app to bind to" hint="Turn on a collector that offers groups or containers, such as X-Tasks, Files or Bookmarks, under Settings → Plugins." />
            ) : (
              <div className="add-item">
                {node_id === null && (
                  <TreePicker label="Node" items={nodes} name_of={(each) => each.name} value={node} placeholder="Find a node…" auto_focus on_change={set_node} />
                )}
                {list.length > 1 && (
                  <Segmented
                    label="App"
                    choices={list.map((each) => ({ value: each.id, label: each.label }))}
                    value={collector.id}
                    on_change={(id) => {
                      set_chosen(id);
                      set_target(null);
                      set_typed_id("");
                      set_label("");
                    }}
                  />
                )}
                <TargetList
                  key={collector.id}
                  collector={collector}
                  taken={taken}
                  value={target?.id ?? ""}
                  on_pick={(picked) => {
                    set_target(picked);
                    set_typed_id("");
                    set_label(picked.label.startsWith("/") ? (picked.label.split("/").filter(Boolean).at(-1) ?? picked.label) : picked.label);
                  }}
                />
                <FormRow label="Or its id" id="binding-external-id">
                  <input
                    id="binding-external-id"
                    value={target ? "" : typed_id}
                    placeholder={target ? target.id : "tag:<id>, folder:<guid> or a path"}
                    onChange={(event) => {
                      set_target(null);
                      set_typed_id(event.target.value);
                    }}
                  />
                </FormRow>
                <FormRow label="Name" id="binding-label">
                  <input id="binding-label" value={label} placeholder={target?.label ?? (typed_id.trim() || "As the app names it")} onChange={(event) => set_label(event.target.value)} />
                </FormRow>
                <Select<BindingDirection> label="Direction" options={allowed.map((each): [BindingDirection, string] => [each, direction_labels[each]])} value={way} on_change={set_direction} />
              </div>
            )}
          </Dialog>
        );
      }}
    </Loaded>
  );
}

// Adds a binding to the node given, or to one picked in the dialog.
export function add_binding_dialog(node_id: string | null = null): void {
  open_dialog((close) => <AddBindingDialog node_id={node_id} on_close={close} />);
}

// ── Changing ─────────────────────────────────────────────────────────────────

function EditBindingDialog({ bindings, on_close }: { bindings: Binding[]; on_close: () => void }) {
  const contexts = use_data((api) => api.list_contexts(false), []);
  const collectors = use_data((api) => api.list_collectors(), []);
  const first = bindings[0]!;
  const many = bindings.length > 1;
  const same_node = bindings.every((binding) => binding.node_id === first.node_id);
  const [label, set_label] = useState(many ? "" : first.label);
  const [direction, set_direction] = useState<BindingDirection | "">(bindings.every((binding) => binding.direction === first.direction) ? first.direction : "");
  const [node, set_node] = useState(same_node ? first.node_id : "");
  const [keep_items, set_keep_items] = useState(false);
  const [busy, set_busy] = useState(false);
  const nodes = useMemo(() => (contexts.data ?? []).map((each) => ({ id: each.id, parent_id: each.parent_id, position: each.position, name: each.name })), [contexts.data]);

  const by_id = new Map((collectors.data ?? []).map((collector) => [collector.id, collector]));
  const allowed = (["pull", "push", "both"] as const).filter((way) =>
    bindings.every((binding) => {
      const collector = by_id.get(binding.collector);
      return !collector || directions_for({ can_pull: collector.can_follow, can_push: collector.can_place }).includes(way);
    }),
  );
  const moving = node !== "" && bindings.some((binding) => binding.node_id !== node);
  const stops_pulling = direction !== "" && !pulls(direction) && bindings.some((binding) => pulls(binding.direction));
  const brought = bindings.reduce((sum, binding) => sum + binding.items, 0);
  const asks_items = brought > 0 && (moving || stops_pulling);

  const submit = async () => {
    set_busy(true);
    const patch = {
      ...(label.trim() && !many ? { label: label.trim() } : {}),
      ...(direction ? { direction } : {}),
      ...(moving ? { node_id: node } : {}),
      ...(asks_items ? { keep_items } : {}),
    };
    const ok = await succeeds(() => calls().update_bindings(bindings.map((binding) => binding.id), patch), many ? `Changed ${bindings.length} bindings.` : "Changed the binding.");
    if (ok) on_close();
    else set_busy(false);
  };

  return (
    <Dialog
      title={many ? `Change ${bindings.length} bindings` : "Change binding"}
      subtitle={many ? undefined : `${first.label} in ${first.collector}, on ${first.node_name}`}
      on_close={on_close}
      form={{
        submit_label: busy ? "Saving…" : "Save",
        submit_disabled: busy,
        on_submit: (event) => {
          event.preventDefault();
          void submit();
        },
      }}
      buttons={<button type="button" onClick={on_close}>Cancel</button>}
    >
      {!many && (
        <FormRow label="Name" id="binding-edit-label">
          <input id="binding-edit-label" value={label} onChange={(event) => set_label(event.target.value)} />
        </FormRow>
      )}
      <Select<BindingDirection | "">
        label="Direction"
        options={[...(direction === "" ? ([["", "As they are"]] as [BindingDirection | "", string][]) : []), ...allowed.map((way): [BindingDirection, string] => [way, direction_labels[way]])]}
        value={direction}
        on_change={set_direction}
      />
      <TreePicker label="Node" items={nodes} name_of={(each) => each.name} value={node} placeholder={same_node ? "Find a node…" : "Leave them where they are"} on_change={set_node} />
      {asks_items && (
        <Switch
          label={`Keep the ${brought} ${brought === 1 ? "item" : "items"} ${many ? "they" : "it"} brought where they are, as filed by hand`}
          show_label
          checked={keep_items}
          on_change={set_keep_items}
        />
      )}
    </Dialog>
  );
}

// Changes one binding, or several at once: their direction and node, and a single one's name.
export function edit_bindings_dialog(bindings: Binding[]): void {
  if (bindings.length === 0) return;
  open_dialog((close) => <EditBindingDialog bindings={bindings} on_close={close} />);
}

// ── Removing ─────────────────────────────────────────────────────────────────

function RemoveBindingsDialog({ bindings, on_done, on_close }: { bindings: Binding[]; on_done?: () => void; on_close: () => void }) {
  const brought = bindings.reduce((sum, binding) => sum + binding.items, 0);
  const [remove_items, set_remove_items] = useState(true);
  const [busy, set_busy] = useState(false);
  const many = bindings.length > 1;
  const submit = async () => {
    set_busy(true);
    const ok = await succeeds(
      () => calls().remove_bindings(bindings.map((binding) => binding.id), !remove_items),
      many ? `Removed ${bindings.length} bindings.` : `Removed the binding to ${bindings[0]!.label}.`,
    );
    if (ok) {
      on_done?.();
      on_close();
    } else set_busy(false);
  };
  return (
    <Dialog
      title={many ? `Remove ${bindings.length} bindings?` : `Remove the binding to ${bindings[0]!.label}?`}
      on_close={on_close}
      form={{
        submit_label: busy ? "Removing…" : "Remove",
        submit_disabled: busy,
        on_submit: (event) => {
          event.preventDefault();
          void submit();
        },
      }}
      buttons={<button type="button" onClick={on_close}>Cancel</button>}
    >
      <p>Nothing changes in the other {many ? "apps" : "app"}; the node stops pulling from or pushing to {many ? "them" : "it"}.</p>
      {brought > 0 && (
        <Switch label={`Also remove the ${brought} ${brought === 1 ? "item" : "items"} ${many ? "they" : "it"} brought`} show_label checked={remove_items} on_change={set_remove_items} />
      )}
    </Dialog>
  );
}

// Asks before removing bindings, and whether the items they brought go too.
export function remove_bindings_dialog(bindings: Binding[], on_done?: () => void): void {
  if (bindings.length === 0) return;
  open_dialog((close) => <RemoveBindingsDialog bindings={bindings} on_done={on_done} on_close={close} />);
}
