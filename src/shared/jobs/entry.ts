// The job type: the assistant's own triggered background work, registered with the entries. Its instruction, schedule,
// "only when changed", limits, on/off switch and conversation live in attributes; where it works is its place in the
// tree (directly under Global when it covers everything).

// ── Imports ──────────────────────────────────────────────────────────────────

import { z } from "zod";

import { register_entry_type } from "../entries/types.ts";
import { default_limits, job_type } from "./model.ts";

// ── Type ─────────────────────────────────────────────────────────────────────

export const job_attributes = z.strictObject({
  instruction: z.string().max(4000).default(""),
  schedule: z.record(z.string(), z.unknown()).default({ kind: "every", every: 1, unit: "days" }),
  only_when_changed: z.boolean().default(false),
  max_rounds: z.number().int().min(1).max(20).default(default_limits.max_rounds),
  max_tokens: z.number().int().min(1000).max(1_000_000).default(default_limits.max_tokens),
  max_runs_per_day: z.number().int().min(1).max(288).default(default_limits.max_runs_per_day),
  is_on: z.boolean().default(true),
  conversation_id: z.string().default(""),
});

register_entry_type({
  name: job_type,
  description:
    "The assistant's own background job: an instruction run on a trigger in a conversation of its own, within limits on rounds, tokens and runs a day. It sits beneath the node it is about, or directly under Global.",
  attributes: job_attributes,
  own_calls: "add_job, change_job, remove_job, and set_job_on",
});
