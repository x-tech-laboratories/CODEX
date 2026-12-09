// What a node is, as the attribute groups it carries: each shown by its type's widget and removable, and a menu that
// adds another, asking the fields that group needs. The first group in deciding order says what the node is.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useState } from "react";
import { Chip, Chips } from "@x-tech-laboratories/x-app/web/react/badges";
import { Select, Switch } from "@x-tech-laboratories/x-app/web/react/controls";
import { Dialog, open_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { FormRow, Section } from "@x-tech-laboratories/x-app/web/react/layout";
import { open_context_menu } from "@x-tech-laboratories/x-app/web/react/menus";

import { global_first } from "../../shared/contexts/model.ts";
import { attribute_groups, field_kinds, field_type, group_of, type Entry, type FieldKind } from "../../shared/entries/model.ts";
import { calls, succeeds, use_data } from "../api.ts";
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
  const addable = attribute_groups.filter((name) => name !== field_type && !carried.includes(name) && node_type_parts(name).form);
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
      <CustomFields entry={entry} />
    </Section>
  );
}

// ── Custom fields ────────────────────────────────────────────────────────────

interface FieldShape {
  id: string;
  label: string;
  key: string;
  kind: FieldKind;
  choices: string[];
}

function field_of(entry: Entry): FieldShape {
  const field = group_of(entry.attributes, field_type);
  const kind = (field_kinds as readonly string[]).includes(String(field.kind)) ? (field.kind as FieldKind) : "text";
  return { id: entry.id, label: entry.title, key: String(field.key ?? ""), kind, choices: Array.isArray(field.choices) ? field.choices.map(String) : [] };
}

// What a field starts as when added to a node.
function first_value(field: FieldShape): string | number | boolean {
  return field.kind === "yes_no" ? false : field.kind === "choice" ? (field.choices[0] ?? "") : "";
}

// The custom fields the node carries, each changed in place and removable, and a menu adding another the user defined.
function CustomFields({ entry }: { entry: Entry }) {
  const defined = use_data((api) => api.list_entries({ type: field_type }));
  const fields = (defined.data ?? []).map(field_of).filter((field) => field.key);
  const custom = entry.attributes.custom && typeof entry.attributes.custom === "object" ? (entry.attributes.custom as Record<string, unknown>) : {};
  const set = (key: string, value: unknown) => void succeeds(() => calls().change_entry(entry.id, { attributes: { custom: { [key]: value } } }));
  const shown = fields.filter((field) => custom[field.key] !== undefined);
  const addable = fields.filter((field) => custom[field.key] === undefined);
  if (fields.length === 0) return null;
  return (
    <div className="custom-fields">
      {shown.map((field) => (
        <div key={field.key} className="custom-field">
          <FieldInput field={field} value={custom[field.key]} on_change={(value) => set(field.key, value)} />
          <button type="button" className="icon" aria-label={`Remove ${field.label}`} onClick={() => set(field.key, null)}>
            ×
          </button>
        </div>
      ))}
      {addable.length > 0 && (
        <button type="button" onClick={(event) => open_context_menu(event, addable.map((field) => ({ label: field.label, run: () => set(field.key, first_value(field)) })))}>
          Add field
        </button>
      )}
    </div>
  );
}

// One field's value, edited as its kind asks: text and numbers saved when left, the rest when changed.
function FieldInput({ field, value, on_change }: { field: FieldShape; value: unknown; on_change: (value: unknown) => void }) {
  const [draft, set_draft] = useState<string | null>(null);
  const nodes = use_data((api) => (field.kind === "node" ? api.list_contexts(false) : Promise.resolve([])));
  const id = `custom-${field.key}`;
  if (field.kind === "yes_no") return <Switch label={field.label} checked={value === true} on_change={on_change} />;
  if (field.kind === "choice") return <Select<string> label={field.label} options={field.choices.map((each) => [each, each])} value={String(value ?? "")} on_change={on_change} />;
  if (field.kind === "node") return <Select<string> label={field.label} options={[["", "None"], ...global_first(nodes.data ?? []).map((node): [string, string] => [node.id, node.name])]} value={String(value ?? "")} on_change={on_change} />;
  const shown = draft ?? (value === undefined || value === null ? "" : String(value));
  const save = (text: string) => {
    set_draft(null);
    on_change(field.kind === "number" ? (text.trim() === "" ? "" : Number(text)) : text);
  };
  return (
    <FormRow label={field.label} id={id}>
      <input
        id={id}
        type={field.kind === "number" ? "number" : field.kind === "date" ? "date" : "text"}
        value={shown}
        onChange={(event) => (field.kind === "date" ? save(event.target.value) : set_draft(event.target.value))}
        onBlur={(event) => draft !== null && save(event.target.value)}
      />
    </FormRow>
  );
}
