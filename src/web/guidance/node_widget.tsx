// What a guidance node adds to its node page: whether it is an instruction or a convention, which can be changed, and
// what it is for.

// ── Imports ──────────────────────────────────────────────────────────────────

import { Select } from "@x-tech-laboratories/x-app/web/react/controls";

import type { Entry } from "../../shared/entries/model.ts";
import { general_target, guidance_type, linking_target } from "../../shared/guidance/model.ts";
import { calls, succeeds } from "../api.ts";
import { register_node_type } from "../contexts/node_types.tsx";
import { group_of } from "../../shared/entries/model.ts";

// ── Widget ───────────────────────────────────────────────────────────────────

function target_words(target: unknown): string {
  if (target === linking_target) return "For linking information together";
  if (typeof target === "string" && target.startsWith("plugin:")) return `For the ${target.slice("plugin:".length)} app or plugin`;
  return "For general use";
}

function GuidanceParts({ entry }: { entry: Entry }) {
  const own = group_of(entry.attributes, guidance_type);
  const kind = own.kind === "convention" ? "convention" : "instruction";
  return (
    <div className="node-type-parts">
      <Select<"instruction" | "convention">
        label="Kind"
        options={[
          ["instruction", "Instruction: how the assistant works"],
          ["convention", "Convention: how things are named and kept"],
        ]}
        value={kind}
        on_change={(next) => void succeeds(() => calls().change_entry(entry.id, { attributes: { kind: next } }))}
      />
      <span className="muted">{target_words(own.target ?? general_target)}</span>
    </div>
  );
}

register_node_type(guidance_type, {
  widget: ({ entry }) => <GuidanceParts entry={entry} />,
  initial: () => ({ kind: "instruction" }),
  form: ({ attributes, on_change }) => (
    <Select<"instruction" | "convention">
      label="Kind"
      options={[
        ["instruction", "Instruction: how the assistant works"],
        ["convention", "Convention: how things are named and kept"],
      ]}
      value={attributes.kind === "convention" ? "convention" : "instruction"}
      on_change={(kind) => on_change({ ...attributes, kind })}
    />
  ),
  columns: [{ id: "kind", label: "Kind", value: (entry) => (group_of(entry.attributes, guidance_type).kind === "convention" ? "Convention" : "Instruction") }],
});
