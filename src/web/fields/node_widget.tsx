// What a custom field's node adds to its page and the New dialog: the kind of value it holds, its choices, and
// whether tables show it as a column.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useState } from "react";
import { Select, Switch } from "@x-tech-laboratories/x-app/web/react/controls";
import { FormRow } from "@x-tech-laboratories/x-app/web/react/layout";

import { field_kinds, field_type, group_of, type Entry, type FieldKind } from "../../shared/entries/model.ts";
import { register_node_type } from "../contexts/node_types.tsx";

// ── Widget ───────────────────────────────────────────────────────────────────

export const field_kind_names: Record<FieldKind, string> = {
  text: "Text",
  number: "Number",
  date: "Date",
  choice: "Choice",
  yes_no: "Yes or no",
  node: "A node",
};

function kind_of(attributes: Record<string, unknown>): FieldKind {
  return (field_kinds as readonly string[]).includes(String(attributes.kind)) ? (attributes.kind as FieldKind) : "text";
}

// The choices as typed, one per line, handing on only the lines with words in them.
function ChoicesField({ choices, on_change }: { choices: string[]; on_change: (choices: string[]) => void }) {
  const [text, set_text] = useState(choices.join("\n"));
  return (
    <FormRow label="Choices" id="new-field-choices" hint="One per line.">
      <textarea
        id="new-field-choices"
        rows={4}
        value={text}
        onChange={(event) => {
          set_text(event.target.value);
          on_change(event.target.value.split("\n").map((each) => each.trim()).filter(Boolean));
        }}
      />
    </FormRow>
  );
}

function FieldParts({ entry }: { entry: Entry }) {
  const field = group_of(entry.attributes, field_type);
  const choices = Array.isArray(field.choices) ? field.choices.map(String) : [];
  return (
    <p className="muted">
      {field_kind_names[kind_of(field)]} field, kept as <code>{String(field.key ?? "")}</code>
      {choices.length > 0 && `: ${choices.join(", ")}`}
      {field.column === true && "; shown as a column"}
    </p>
  );
}

register_node_type(field_type, {
  widget: ({ entry }) => <FieldParts entry={entry} />,
  initial: () => ({ kind: "text", choices: [], column: false }),
  ready: (attributes) => kind_of(attributes) !== "choice" || (Array.isArray(attributes.choices) && attributes.choices.length > 0),
  form: ({ attributes, on_change }) => (
    <>
      <Select<FieldKind> label="Holds" options={field_kinds.map((each) => [each, field_kind_names[each]])} value={kind_of(attributes)} on_change={(kind) => on_change({ ...attributes, kind })} />
      {kind_of(attributes) === "choice" && (
        <ChoicesField choices={Array.isArray(attributes.choices) ? attributes.choices.map(String) : []} on_change={(choices) => on_change({ ...attributes, choices })} />
      )}
      <FormRow label="Show as a column" id="new-field-column">
        <Switch label="Show as a column" checked={attributes.column === true} on_change={(column) => on_change({ ...attributes, column })} />
      </FormRow>
    </>
  ),
  columns: [{ id: "holds", label: "Holds", value: (entry) => field_kind_names[kind_of(group_of(entry.attributes, field_type))] }],
});
