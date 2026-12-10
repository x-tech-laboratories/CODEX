// Running jobs where the store lives, on the one device the user chose: each due job starts an ordinary run in a
// conversation of its own, with nobody present, so only calls at the background level are applied and the rest wait as
// proposals. Nothing runs while background work is off; a live conversation always goes first; a job never runs twice
// at once and runs once however many times it was missed; the caps hold a day at a time on every device together; and a
// job that runs only when its context changed makes no engine call when nothing did.

// ── Imports ──────────────────────────────────────────────────────────────────

import { asc, eq, inArray } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";
import { text_hash } from "@x-tech-laboratories/x-app/text_index";

import { items } from "../contexts/schema.ts";
import { tree_nodes } from "../contexts/tree.ts";
import { assistant_host } from "../host.ts";
import { conversation_item_id } from "../conversations/model.ts";
import { add_conversation_record, has_conversation, rename_conversation_record } from "../conversations/records.ts";
import { has_live_runs, start_run, type RunEnd } from "../conversations/run.ts";
import { on_app_event } from "../events.ts";
import { drizzle_of, new_id } from "../feature.ts";
import { host_part, use_host } from "../host.ts";
import { note_event_mood } from "../mood/mood.ts";
import { proposal_of } from "../policy/proposals.ts";
import { with_beneath } from "../entries/parents.ts";
import type { JobRun } from "./model.ts";
import { as_run, background_setting, clear_job_event, counted_today, fields_of, is_paused, job_rows, last_mark, last_turn_at, note_check, pending_job_event, queue_job_event, rows_with_ids, runs_here, set_job_conversation, type JobRow } from "./records.ts";
import { is_job_due, matches_event_trigger } from "./schedule.ts";
import { job_runs } from "./schema.ts";
import { item_places } from "../entries/records.ts";

// ── Host ─────────────────────────────────────────────────────────────────────

export interface JobHost {
  database: () => SqlDatabase;
  // This device's name, which each run records.
  device: string;
  now: () => number;
  // Hears each run once it ended, such as to tell the user what waits for them.
  on_finished?: (run: JobRun) => void;
}

// The job whose run is going here now, if any; one at a time.
let running: { job_id: string; done: Promise<JobRun> } | null = null;

export function job_host(): JobHost {
  return host_part("jobs", "Jobs run");
}

export function job_running(): string | null {
  return running?.job_id ?? null;
}

// Settles once the job running now, if any, has ended; for tests and for stopping cleanly.
export async function wait_for_job(): Promise<void> {
  await running?.done;
}

// ── Context marks ────────────────────────────────────────────────────────────

// What a node and those beneath it hold now, as a hash, leaving out the job's own conversation; with no node, every
// node and item. Equal marks mean nothing changed.
export function context_mark(database: SqlDatabase, context_id: string | null, leave_out: string): string {
  const filed_items = item_places(database);
  const db = drizzle_of(database);
  const all = db.select({ id: tree_nodes.id, parent_id: tree_nodes.parent_id, name: tree_nodes.name, is_archived: tree_nodes.is_archived }).from(tree_nodes).orderBy(asc(tree_nodes.id)).all();
  const ids = context_id ? new Set(with_beneath(database, [context_id])) : new Set(all.map((row) => row.id));
  const held = db.select().from(filed_items).all().filter((row) => ids.has(row.node_id) && row.item_id !== leave_out).sort((first, second) => `${first.node_id}${first.item_id}`.localeCompare(`${second.node_id}${second.item_id}`));
  const item_ids = [...new Set(held.map((row) => row.item_id))];
  const kept = item_ids.length ? db.select({ id: items.id, title: items.title, snippet: items.snippet, status: items.status, detail: items.detail }).from(items).where(inArray(items.id, item_ids)).orderBy(asc(items.id)).all() : [];
  return text_hash(JSON.stringify([all.filter((row) => ids.has(row.id) && row.id !== leave_out), held.map((row) => [row.node_id, row.item_id, row.note]), kept]));
}

// ── Running ──────────────────────────────────────────────────────────────────

// What a run applied and proposed, in plain words, from its tool calls.
function what_it_did(database: SqlDatabase, end: RunEnd): { applied: string[]; proposed: string[] } {
  const applied: string[] = [];
  const proposed: string[] = [];
  for (const call of end.tool_calls) {
    if (call.outcome === "ran" && call.applied_by) applied.push(call.undo?.summary ?? call.name);
    else if (call.outcome === "proposed" && call.proposal_id) {
      try {
        proposed.push(proposal_of(database, call.proposal_id).summary);
      } catch {
        proposed.push(call.name);
      }
    } else if (call.outcome === "ran" && call.name.startsWith("propose_")) proposed.push(call.result.split("\n")[0]!.slice(0, 200));
  }
  return { applied, proposed };
}

// The conversation the job's runs are kept in, made in its context, named after it, when it has none or it was deleted.
function conversation_of(database: SqlDatabase, row: JobRow): string {
  if (row.conversation_id && has_conversation(database, row.conversation_id)) return row.conversation_id;
  const id = add_conversation_record(database, row.context_id || null);
  rename_conversation_record(database, id, row.title);
  set_job_conversation(database, row.id, id);
  return id;
}

function finish(database: SqlDatabase, run_id: string, values: Partial<typeof job_runs.$inferInsert>): JobRun {
  drizzle_of(database).update(job_runs).set(values).where(eq(job_runs.id, run_id)).run();
  return as_run(rows_with_ids(database, [run_id])[0]!);
}

// Starts one run of the job, within what is left of today's caps, and settles with its record once it ended.
function run_job(host: JobHost, row: JobRow, mark: string): Promise<JobRun> {
  const database = host.database();
  const fields = fields_of(row);
  const today = counted_today(database, host.now());
  const tokens_left = Math.max(1000, background_setting(database, "daily_tokens") - today.tokens);
  const limits = { max_rounds: fields.limits.max_rounds, max_tokens: Math.min(fields.limits.max_tokens, tokens_left) };
  const id = new_id();
  const started_at = new Date(host.now()).toISOString();
  const conversation_id = conversation_of(database, row);
  drizzle_of(database).insert(job_runs).values({ id, job_id: row.id, title: row.title, started_at, device: host.device, conversation_id, context_mark: mark }).run();
  assistant_host().announce();
  const done = new Promise<JobRun>((resolve) => {
    const on_end = (end: RunEnd) => {
      const did = what_it_did(host.database(), end);
      const outcome = end.stopped_by === "gave_way" ? "gave_way" : end.stopped_by ? "limit" : end.error ? "error" : "done";
      const record = finish(host.database(), id, {
        ended_at: new Date(host.now()).toISOString(),
        engine: end.engine,
        model: end.model,
        rounds: end.rounds,
        input_tokens: end.input_tokens,
        output_tokens: end.output_tokens,
        applied: JSON.stringify(did.applied),
        proposed: JSON.stringify(did.proposed),
        outcome,
        note: end.error,
        run_id: end.run_id,
      });
      assistant_host().announce();
      resolve(record);
    };
    start_run(database, row.context_id || null, row.instruction, conversation_id, { presence: "background", limits, on_end }).catch((error: unknown) => {
      const record = finish(host.database(), id, { ended_at: new Date(host.now()).toISOString(), outcome: "error", note: error instanceof Error ? error.message : String(error) });
      assistant_host().announce();
      resolve(record);
    });
  });
  const ending = done.then((record) => {
    running = null;
    // A job that failed leaves the assistant mildly concerned, and does nothing else.
    if (record.outcome === "error") note_event_mood(host.database(), "concerned", `The job “${record.title}” failed.`, host.now());
    host.on_finished?.(record);
    return record;
  });
  running = { job_id: row.id, done: ending };
  return ending;
}

// Why a job cannot run now, or empty when it can: background work off, a run going, or a cap reached.
export function why_not(database: SqlDatabase, row: JobRow, now: number): string {
  if (!background_setting(database, "enabled")) return "The assistant's jobs are off; turn them on under Settings → Assistant → The assistant's jobs.";
  if (is_paused(database)) return "Background work is paused; carry on under Settings → Assistant → Background work.";
  if (running) return running.job_id === row.id ? "This job is running now." : "Another job is running now; one runs at a time.";
  if (has_live_runs()) return "A reply is being written in a conversation, which goes first.";
  const today = counted_today(database, now);
  if (today.runs >= background_setting(database, "daily_runs")) return "Today's cap on background runs is reached.";
  if (today.tokens >= background_setting(database, "daily_tokens")) return "Today's cap on background tokens is reached.";
  if (counted_today(database, now, row.id).runs >= row.max_runs_per_day) return "This job has run as often as it may today.";
  return "";
}

// Runs the job now, whatever its schedule, within the switch, the caps and one at a time; its own condition is not asked.
export function run_now(row: JobRow): Promise<JobRun> {
  const host = job_host();
  const reason = why_not(host.database(), row, host.now());
  if (reason) throw new Error(reason);
  return run_job(host, row, context_mark(host.database(), row.context_id || null, row.conversation_id ? conversation_item_id(row.conversation_id) : ""));
}

// Records matching event triggers in device-local job_events so the next runner tick wakes them within daily caps.
on_app_event((database, event) => {
  const at = event.at ?? new Date().toISOString();
  for (const row of job_rows(database)) {
    if (row.is_on !== 1) continue;
    const schedule = fields_of(row).schedule;
    if (schedule.kind !== "event") continue;
    if (matches_event_trigger(database, row, schedule, event)) queue_job_event(database, row.id, event, at);
  }
});

// Looks once for a job that is due and starts it, if this device runs background work; gives back the run started.
export function check_jobs(): Promise<JobRun> | null {
  const host = job_host();
  const database = host.database();
  if (running || !runs_here(database) || !background_setting(database, "enabled") || is_paused(database) || has_live_runs()) return null;
  const now = host.now();
  for (const row of job_rows(database).filter((each) => each.is_on === 1)) {
    const schedule = fields_of(row).schedule;
    if (schedule.kind === "event") {
      if (!pending_job_event(database, row.id)) continue;
      if (why_not(database, row, now)) continue;
      clear_job_event(database, row.id);
      const mark = context_mark(database, row.context_id || null, row.conversation_id ? conversation_item_id(row.conversation_id) : "");
      return run_job(host, row, mark);
    }
    if (!is_job_due(schedule, last_turn_at(database, row), Date.parse(row.created_at), now)) continue;
    if (why_not(database, row, now)) continue;
    const mark = context_mark(database, row.context_id || null, row.conversation_id ? conversation_item_id(row.conversation_id) : "");
    if (row.only_when_changed === 1 && last_mark(database, row.id) === mark) {
      note_check(database, row.id, new Date(now).toISOString(), mark);
      continue;
    }
    return run_job(host, row, mark);
  }
  return null;
}

// Looks for due jobs every half minute; stop() ends the looking and waits for the run in hand.
export function keep_running_jobs(host: JobHost, interval_ms = 30_000): { stop: () => Promise<void>; check: () => Promise<JobRun> | null } {
  use_host({ jobs: host });
  const check = () => {
    try {
      return check_jobs();
    } catch (error) {
      console.warn("jobs:", error);
      return null;
    }
  };
  const timer = setInterval(check, interval_ms);
  return {
    check,
    stop: async () => {
      clearInterval(timer);
      await wait_for_job();
      use_host({ jobs: null });
    },
  };
}
