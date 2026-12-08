// The blueprint type: a workflow the user taught the assistant, registered with the entries. Its applies_when, steps
// and proposing conversation live in attributes; where it applies is its place in the tree (directly under Global for
// everywhere), and whether it is retired is entries.retired_at.

// ── Imports ──────────────────────────────────────────────────────────────────

import { z } from "zod";

import { register_entry_type } from "../entries/types.ts";
import { blueprint_type } from "./model.ts";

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
  own_calls: "add_blueprint, change_blueprint, retire_blueprint, restore_blueprint, remove_blueprint, propose_blueprint, and propose_blueprint_change",
});
