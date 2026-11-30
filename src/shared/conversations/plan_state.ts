// A plan stopped on a question to the user, kept with its conversation so the user's answer carries it on even after a
// restart: the plan, the values its steps found, where it stopped and what became of each step. The values are the
// assistant's own record of the job, as the conversation's messages are, and go when the conversation does.

// ── Imports ──────────────────────────────────────────────────────────────────

import { eq } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { drizzle_of } from "../feature.ts";
import type { Plan } from "./plan.ts";
import { conversation_row } from "./records.ts";
import { conversations } from "./schema.ts";

// ── State ────────────────────────────────────────────────────────────────────

export interface PlanState {
  plan: Plan;
  // The values each finished step gave, by step id.
  values: [string, unknown][];
  // The question's step, whose answer the user's next message is.
  at: number;
  // What became of each step so far, in words, by step id.
  statuses: [string, string][];
}

function is_record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// A stored state read back; null when none is kept or what is kept no longer reads as a plan stopped on a question.
export function parse_plan_state(stored: string): PlanState | null {
  if (!stored) return null;
  try {
    const parsed: unknown = JSON.parse(stored);
    if (!is_record(parsed) || !is_record(parsed.plan) || !Array.isArray(parsed.plan.steps) || !Array.isArray(parsed.values) || !Array.isArray(parsed.statuses) || typeof parsed.at !== "number") return null;
    const step = (parsed.plan.steps as unknown[])[parsed.at];
    if (!is_record(step) || step.kind !== "ask_user") return null;
    return parsed as unknown as PlanState;
  } catch {
    return null;
  }
}

export function read_plan_state(database: SqlDatabase, conversation_id: string): PlanState | null {
  return parse_plan_state(conversation_row(database, conversation_id).plan_state);
}

// Keeps the state, or clears it for null; a conversation that is gone keeps nothing.
export function write_plan_state(database: SqlDatabase, conversation_id: string, state: PlanState | null): void {
  drizzle_of(database).update(conversations).set({ plan_state: state ? JSON.stringify(state) : "" }).where(eq(conversations.id, conversation_id)).run();
}

// Whether a plan in this conversation waits for the user's answer to its question.
export function is_waiting(database: SqlDatabase, conversation_id: string): boolean {
  return read_plan_state(database, conversation_id) !== null;
}
