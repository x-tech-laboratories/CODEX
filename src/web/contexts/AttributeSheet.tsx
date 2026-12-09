// What a node is, as the attribute groups it carries: each shown by its type's widget and removable, and a menu that
// adds another, asking the fields that group needs. The first group in deciding order says what the node is.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useState } from "react";
import { Chip, Chips } from "@x-tech-laboratories/x-app/web/react/badges";
import { Dialog, open_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { Section } from "@x-tech-laboratories/x-app/web/react/layout";
import { open_context_menu } from "@x-tech-laboratories/x-app/web/react/menus";

import { attribute_groups, type Entry } from "../../shared/entries/model.ts";
import { calls, succeeds } from "../api.ts";
import { type_name } from "../graph/look.ts";
import { node_type_parts } from "./node_types.tsx";

// ── Sheet ────────────────────────────────────────────────────────────────────

function group_label(name: string): string {
  return type_name({ type: name, kind: "" });
}

// Asks the fields a group needs and adds it to the node.
function add_group(entry: Entry, name: string): void {
  open_dialog((close) => <AddGroupDialog entry={entry} name={name} on_close={close} />);
}

function AddGroupDialog({ entry, name, on_close }: { entry: Entry; name: string; on_close: () => void }) {
  const parts = node_type_parts(name);
  const [attributes, set_attributes] = useState<Record<string, unknown>>(() => parts.initial?.() ?? {});
  return (
    <Dialog
      title={`Add ${group_label(name).toLowerCase()}`}
      subtitle={entry.title}
      on_close={on_close}
      form={{
        submit_label: "Add",
        submit_disabled: !(parts.ready?.(attributes) ?? true),
        on_submit: (event) => {
          event.preventDefault();
          void succeeds(() => calls().change_entry(entry.id, { attributes: { [name]: attributes } })).then((done) => done && on_close());
        },
      }}
      buttons={<button type="button" onClick={on_close}>Cancel</button>}
    >
      {parts.form?.({ attributes, on_change: set_attributes })}
    </Dialog>
  );
}

// The node's attribute groups besides the one its type already shows, and a way to add or remove one.
export function AttributeSheet({ entry }: { entry: Entry }) {
  const carried = attribute_groups.filter((name) => entry.attributes[name] !== undefined);
  const extra = carried.filter((name) => name !== entry.type);
  const addable = attribute_groups.filter((name) => !carried.includes(name) && node_type_parts(name).form);
  const remove = (name: string) => void succeeds(() => calls().change_entry(entry.id, { attributes: { [name]: null } }));
  return (
    <Section
      title="Attributes"
      tools={
        addable.length > 0 && (
          <button type="button" onClick={(event) => open_context_menu(event, addable.map((name) => ({ label: `${group_label(name)}…`, run: () => add_group(entry, name) })))}>
            Add attribute
          </button>
        )
      }
    >
      {carried.length > 0 ? (
        <Chips>
          {carried.map((name) => (
            <Chip key={name} on_remove={() => remove(name)} remove_label={`Remove ${group_label(name).toLowerCase()}`}>
              {group_label(name)}
            </Chip>
          ))}
        </Chips>
      ) : (
        <p className="muted">A plain note. Add an attribute to make it an entity, guidance, a job or a blueprint.</p>
      )}
      {extra.map((name) => {
        const Widget = node_type_parts(name).widget;
        return Widget ? <Widget key={name} entry={entry} /> : null;
      })}
    </Section>
  );
}
