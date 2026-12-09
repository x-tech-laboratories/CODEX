// The blueprint type: a workflow the user taught the assistant, registered with the entries. Its applies_when, steps
// and proposing conversation live in attributes; where it applies is its place in the tree (directly under Global for
// everywhere), and whether it is retired is entries.retired_at.

// ── Imports ──────────────────────────────────────────────────────────────────

import { eq } from "@x-tech-laboratories/x-app/drizzle";
import { z } from "zod";

import { group_of } from "../entries/model.ts";
import { drizzle_of } from "../feature.ts";

import { register_entry_type } from "../entries/types.ts";
import { blueprint_type } from "./model.ts";
import { blueprint_changes, blueprint_uses } from "./schema.ts";

// ── Type ─────────────────────────────────────────────────────────────────────

export const blueprint_attributes = z.strictObject({
  applies_when: z.string().trim().max(400).default(""),
  steps: z.string().max(20_000).default(""),
  conversation_id: z.string().default(""),
});

register_entry_type({
  name: blueprint_type,
  description:
    "A workflow the user taught the assistant: when it applies and its rules and ordered steps in Markdown. It applies at the node it sits under and everything beneath that node, and everywhere when directly under Global.",
  attributes: blueprint_attributes,
  // A blueprint needs when it applies and its steps; its body mirrors when it applies, as its own calls write it.
  prepare: (_database, draft) => {
    const blueprint = group_of(draft.attributes, blueprint_type);
    const applies_when = String(blueprint.applies_when || draft.body).replace(/\s+/g, " ").trim();
    const steps = String(blueprint.steps ?? "").trim();
    if (!applies_when) throw new Error("A blueprint needs when it applies.");
    if (!steps) throw new Error("A blueprint needs its rules and steps.");
    return { title: draft.title, body: applies_when, attributes: { ...draft.attributes, [blueprint_type]: { ...blueprint, applies_when, steps } } };
  },
  removed: (database, id) => {
    drizzle_of(database).delete(blueprint_changes).where(eq(blueprint_changes.blueprint_id, id)).run();
    drizzle_of(database).delete(blueprint_uses).where(eq(blueprint_uses.blueprint_id, id)).run();
  },
});
