// The one New dialog every create button opens: a title, where the node goes, what it is, and the fields its type
// asks, such as an entity's kind or a job's schedule; an item from another app is filed from it too.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useState } from "react";
import { Select } from "@x-tech-laboratories/x-app/web/react/controls";
import { Dialog, open_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { FormRow } from "@x-tech-laboratories/x-app/web/react/layout";

import { global_context_id, global_first } from "../../shared/contexts/model.ts";
import { item_type, note_type } from "../../shared/entries/model.ts";
import { attempt, calls, use_data } from "../api.ts";
import { type_name } from "../graph/look.ts";
import { context_href } from "./actions.tsx";
import { add_item_dialog } from "./AddItemDialog.tsx";
import { node_type_parts } from "./node_types.tsx";

// ── Dialog ───────────────────────────────────────────────────────────────────

export interface NewNodeOptions {
  // Where the node goes; Global when none is given.
  parent?: { id: string; name: string } | null;
  // What it starts as; a note when none is given.
  type?: string;
  // Told the new node's id instead of opening its page.
  on_made?: (id: string) => void;
}

// Opens the New dialog beneath the node given, starting as the type given.
export function new_node(options: NewNodeOptions = {}): void {
  open_dialog((close) => <NewNodeDialog {...options} on_close={close} />);
}

function NewNodeDialog({ parent = null, type: first_type = note_type, on_made, on_close }: NewNodeOptions & { on_close: () => void }) {
  const types = use_data((api) => api.list_entry_types());
  const contexts = use_data((api) => api.list_contexts(false));
  const [type, set_type] = useState(first_type);
  const [title, set_title] = useState("");
  const [where, set_where] = useState(parent?.id ?? global_context_id);
  const [attributes, set_attributes] = useState<Record<string, unknown>>(() => node_type_parts(first_type).initial?.() ?? {});
  const parts = node_type_parts(type);
  const choose_type = (next: string) => {
    set_type(next);
    set_attributes(node_type_parts(next).initial?.() ?? {});
  };
  const ready = title.trim() !== "" && (parts.ready?.(attributes) ?? true);
  const make = async () => {
    // A note's title need not be unique, as two subjects of one name may sit in different places.
    const id = await attempt(() => (type === note_type ? calls().add_context(title, where) : calls().add_entry(type, title, "", attributes, null, where)));
    if (!id) return;
    on_close();
    if (on_made) on_made(id);
    else window.location.hash = context_href(id).slice(1);
  };
  const type_names = (types.data ?? [{ name: note_type }]).map((each) => each.name).filter((name) => name !== item_type);
  const places = global_first(contexts.data ?? []).map((context): [string, string] => [context.id, context.name]);
  const where_name = places.find(([id]) => id === where)?.[1] ?? parent?.name ?? "Global";
  return (
    <Dialog
      title={`New ${type_name({ type, kind: String(attributes.kind ?? "") }).toLowerCase()}`}
      subtitle={`Beneath ${where_name}`}
      on_close={on_close}
      form={{
        submit_label: "Add",
        submit_disabled: !ready,
        on_submit: (event) => {
          event.preventDefault();
          void make();
        },
      }}
      buttons={
        <>
          <button
            type="button"
            onClick={() => {
              on_close();
              add_item_dialog(where, where_name);
            }}
          >
            From an app…
          </button>
          <button type="button" onClick={on_close}>
            Cancel
          </button>
        </>
      }
    >
      <FormRow label="Title" id="new-node-title">
        <input id="new-node-title" value={title} autoFocus onChange={(event) => set_title(event.target.value)} />
      </FormRow>
      <Select<string> label="Type" options={type_names.map((name) => [name, type_name({ type: name, kind: "" })])} value={type} on_change={choose_type} />
      {places.length > 0 && <Select<string> label="Where" options={places} value={where} on_change={set_where} />}
      {parts.form?.({ attributes, on_change: set_attributes })}
    </Dialog>
  );
}
