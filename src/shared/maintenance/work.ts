// What a maintenance job is: how it says whether there is work, what it is given to run and what it hands back.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import type { RefreshReport } from "../contexts/model.ts";
import type { MaintenanceBudget, MaintenanceUse } from "./model.ts";

// ── Shapes ───────────────────────────────────────────────────────────────────

export interface JobContext {
  database: SqlDatabase;
  index: SqlDatabase;
  now: number;
  // Aborts at the run's time limit, when background work is paused, and when the loop stops.
  signal: AbortSignal;
  budget: MaintenanceBudget;
  // What the job used today before this run.
  used: MaintenanceUse;
  // This device's name, as runs record it.
  device: string;
}

// How much work there is, or why the job cannot run at all, in plain words.
export interface Work {
  count: number;
  reason?: string;
}

export interface Done {
  items: number;
  applied: string[];
  proposed: string[];
  // A plain note on how it ended, such as what waits for the next run.
  note: string;
  // Set when it failed; the run is kept as failed, and so listed in the Inbox.
  error?: string;
  // It gave way, to a conversation or a pause, before it was done.
  gave_way?: boolean;
  // It changed the store, so History records it and pages hear of it.
  changed_store?: boolean;
  engine?: string;
  model?: string;
  rounds?: number;
  input_tokens?: number;
  output_tokens?: number;
  conversation_id?: string;
  run_id?: string;
  // What a refresh of the items found, for the host to tell the user.
  refreshed?: RefreshReport;
}

export interface MaintenanceJob {
  // A job that runs on a clock of its own, every so many minutes as a setting says, rather than at each tick; 0 is never.
  every_minutes?: (database: SqlDatabase) => number;
  check(context: JobContext): Work | Promise<Work>;
  run(context: JobContext): Promise<Done>;
}

export function count_words(count: number, one: string, many: string): string {
  return `${count.toLocaleString("en")} ${count === 1 ? one : many}`;
}

export function done(items: number, applied: string[] = [], proposed: string[] = [], note = ""): Done {
  return { items, applied, proposed, note };
}
