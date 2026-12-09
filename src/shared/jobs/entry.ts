// The job type: the assistant's own triggered background work, registered with the entries. Its instruction, schedule,
// "only when changed", limits, on/off switch and conversation live in attributes; where it works is its place in the
// tree (directly under Global when it covers everything).

// ── Imports ──────────────────────────────────────────────────────────────────

import { eq } from "@x-tech-laboratories/x-app/drizzle";
import { z } from "zod";

import { current_caller } from "../caller.ts";
import { group_of, longest_entry_body } from "../entries/model.ts";
import { drizzle_of } from "../feature.ts";

import { register_entry_type } from "../entries/types.ts";
import { default_limits, job_type } from "./model.ts";
import { checked_job_schedule } from "./schedule.ts";
import { job_events } from "./schema.ts";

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
  // A job needs an instruction, taken from its body when none is given, which its body then mirrors; its schedule is
  // checked, and one a program adds starts off for the user to turn on.
  prepare: (_database, draft, before) => {
    const job = group_of(draft.attributes, job_type);
    const instruction = String(job.instruction || (before ? "" : draft.body)).trim();
    if (!instruction) throw new Error("A job needs an instruction: what the assistant is to do each time.");
    const is_on = before === null && current_caller() === "program" ? false : job.is_on;
    return { title: draft.title, body: instruction.slice(0, longest_entry_body), attributes: { ...draft.attributes, [job_type]: { ...job, instruction, is_on, schedule: checked_job_schedule(job.schedule) } } };
  },
  removed: (database, id) => {
    drizzle_of(database).delete(job_events).where(eq(job_events.job_id, id)).run();
  },
});
