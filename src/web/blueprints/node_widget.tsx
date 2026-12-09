// What a blueprint node adds to its node page and to the unified table of nodes: when it applies, its status, a preview
// of its steps and a link to its full editor.

// ── Imports ──────────────────────────────────────────────────────────────────

import { FormRow } from "@x-tech-laboratories/x-app/web/react/layout";
import { RichText } from "@x-tech-laboratories/x-app/web/react/rich_text";

import { blueprint_route, blueprint_type } from "../../shared/blueprints/model.ts";
import type { Entry } from "../../shared/entries/model.ts";
import { register_node_type } from "../contexts/node_types.tsx";
import { group_of } from "../../shared/entries/model.ts";

// ── Helpers ──────────────────────────────────────────────────────────────────

function status_label(entry: Entry): string {
  if (entry.status === "proposed") return "Proposed";
  if (entry.retired_at) return "Retired";
  return "Active";
}

function applies_when_of(entry: Entry): string {
  const applies_when = group_of(entry.attributes, blueprint_type).applies_when;
  return typeof applies_when === "string" ? applies_when : entry.body;
}

function steps_of(entry: Entry): string {
  const steps = group_of(entry.attributes, blueprint_type).steps;
  return typeof steps === "string" ? steps : "";
}

// ── Widget ───────────────────────────────────────────────────────────────────

function BlueprintParts({ entry }: { entry: Entry }) {
  const steps = steps_of(entry);
  return (
    <div className="node-type-parts">
      <div className="row gap-sm">
        <span className="pill">{status_label(entry)}</span>
        <a className="button" href={blueprint_route(entry.id)}>
          Open blueprint
        </a>
      </div>
      {steps && <pre className="muted small">{steps.length > 600 ? `${steps.slice(0, 600)}…` : steps}</pre>}
    </div>
  );
}

register_node_type(blueprint_type, {
  widget: ({ entry }) => <BlueprintParts entry={entry} />,
  initial: () => ({ applies_when: "", steps: "" }),
  ready: (attributes) => String(attributes.applies_when ?? "").trim() !== "" && String(attributes.steps ?? "").trim() !== "",
  form: ({ attributes, on_change }) => (
    <>
      <FormRow label="Applies when" id="new-blueprint-applies" hint="One sentence naming the task; the assistant is given this blueprint when your message matches it.">
        <textarea id="new-blueprint-applies" rows={2} maxLength={400} value={String(attributes.applies_when ?? "")} onChange={(event) => on_change({ ...attributes, applies_when: event.target.value })} />
      </FormRow>
      <RichText label="Rules and steps" placeholder="The rules to keep, then the steps in order." value={String(attributes.steps ?? "")} on_change={(steps) => on_change({ ...attributes, steps })} />
    </>
  ),
  columns: [
    { id: "applies_when", label: "Applies when", value: (entry) => applies_when_of(entry) },
    { id: "status", label: "Status", value: (entry) => status_label(entry) },
  ],
});
