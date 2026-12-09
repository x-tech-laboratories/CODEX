// Reading and writing jobs (kept as entries of type "job" in the tree), their runs and this device's own job settings.

// ── Imports ──────────────────────────────────────────────────────────────────

import { start_of_day } from "@x-tech-laboratories/x-app/dates";
import { and, asc, desc, eq, gte, inArray, like, ne, not, or } from "@x-tech-laboratories/x-app/drizzle";
import { in_transaction, type SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { context_or_global, global_context_id } from "../contexts/model.ts";
import { filed_items } from "../contexts/schema.ts";
import { tree_nodes } from "../contexts/tree.ts";
import { device_id_of } from "../devices.ts";
import { group_of, longest_entry_body } from "../entries/model.ts";
import { attributes_json, parse_attributes } from "../entries/records.ts";
import { entries, entry_links, entry_parents } from "../entries/schema.ts";
import type { AppEvent } from "../events.ts";
import { drizzle_of, new_id } from "../feature.ts";
import { read_setting, write_setting } from "../settings.ts";
import {
  background_defaults,
  background_settings,
  default_limits,
  job_type,
  maintenance_prefix,
  type BackgroundDevice,
  type Job,
  type JobFields,
  type JobLimits,
  type JobMaker,
  type JobRun,
  type JobRunOutcome,
  type JobSchedule,
} from "./model.ts";
import { checked_job_schedule, describe_job_schedule, next_job_due } from "./schedule.ts";
import { background_devices, job_checks, job_events, job_runs } from "./schema.ts";

// ── Checking ─────────────────────────────────────────────────────────────────

const longest_title = 120;
const longest_instruction = 4000;

function whole(value: unknown, least: number, most: number, what: string): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < least || number > most) throw new Error(`A job's ${what} is a whole number from ${least.toLocaleString("en")} to ${most.toLocaleString("en")}.`);
  return number;
}

export function checked_limits(given: Partial<JobLimits> | undefined, base: JobLimits = default_limits): JobLimits {
  return {
    max_rounds: whole(given?.max_rounds ?? base.max_rounds, 1, 20, "most rounds a run"),
    max_tokens: whole(given?.max_tokens ?? base.max_tokens, 1000, 1_000_000, "most tokens a run"),
    max_runs_per_day: whole(given?.max_runs_per_day ?? base.max_runs_per_day, 1, 288, "most runs a day"),
  };
}

export function checked_fields(database: SqlDatabase, given: Partial<JobFields>, base?: JobFields): JobFields {
  const title = String(given.title ?? base?.title ?? "").replace(/\s+/g, " ").trim();
  const instruction = String(given.instruction ?? base?.instruction ?? "").trim();
  if (!title) throw new Error("A job needs a title.");
  if (title.length > longest_title) throw new Error(`A job's title is at most ${longest_title} characters.`);
  if (!instruction) throw new Error("A job needs an instruction: what the assistant is to do each time.");
  if (instruction.length > longest_instruction) throw new Error(`A job's instruction is at most ${longest_instruction.toLocaleString("en")} characters.`);
  const context_id = given.context_id === undefined ? (base?.context_id ?? null) : given.context_id || null;
  if (context_id && !drizzle_of(database).select({ id: tree_nodes.id }).from(tree_nodes).where(eq(tree_nodes.id, context_id)).get()) throw new Error(`There is no node ${context_id} in the tree.`);
  return {
    title,
    instruction,
    context_id,
    schedule: checked_job_schedule(given.schedule ?? base?.schedule),
    only_when_changed: Boolean(given.only_when_changed ?? base?.only_when_changed ?? false),
    limits: checked_limits(given.limits, base?.limits ?? default_limits),
  };
}

// ── Rows ─────────────────────────────────────────────────────────────────────

export interface JobRow {
  id: string;
  title: string;
  instruction: string;
  context_id: string;
  schedule: string;
  only_when_changed: number;
  max_rounds: number;
  max_tokens: number;
  max_runs_per_day: number;
  is_on: number;
  made_by: string;
  conversation_id: string;
  created_at: string;
  updated_at: string;
}

type RunRow = typeof job_runs.$inferSelect;

function home_parents_of(database: SqlDatabase, ids: string[]): Map<string, string> {
  if (ids.length === 0) return new Map();
  const rows = drizzle_of(database)
    .select({ child_id: entry_parents.child_id, parent_id: entry_parents.parent_id })
    .from(entry_parents)
    .where(and(inArray(entry_parents.child_id, ids), eq(entry_parents.is_home, 1)))
    .all();
  return new Map(rows.map((row) => [row.child_id, row.parent_id]));
}

function from_entry(row: typeof entries.$inferSelect, parent_id: string | undefined): JobRow {
  const attrs = group_of(parse_attributes(row.attributes), job_type);
  const context_id = parent_id && parent_id !== global_context_id ? parent_id : "";
  const schedule = attrs.schedule && typeof attrs.schedule === "object" ? JSON.stringify(attrs.schedule) : JSON.stringify({ kind: "every", every: 1, unit: "days" });
  return {
    id: row.id,
    title: row.title,
    instruction: typeof attrs.instruction === "string" ? attrs.instruction : row.body,
    context_id,
    schedule,
    only_when_changed: attrs.only_when_changed === true ? 1 : 0,
    max_rounds: typeof attrs.max_rounds === "number" ? attrs.max_rounds : default_limits.max_rounds,
    max_tokens: typeof attrs.max_tokens === "number" ? attrs.max_tokens : default_limits.max_tokens,
    max_runs_per_day: typeof attrs.max_runs_per_day === "number" ? attrs.max_runs_per_day : default_limits.max_runs_per_day,
    is_on: attrs.is_on === false ? 0 : 1,
    made_by: row.made_by,
    conversation_id: typeof attrs.conversation_id === "string" ? attrs.conversation_id : "",
    created_at: row.created_at,
    updated_at: row.changed_at,
  };
}

export function job_rows(database: SqlDatabase): JobRow[] {
  const found = drizzle_of(database)
    .select()
    .from(entries)
    .where(and(eq(entries.type, job_type), ne(entries.status, "rejected")))
    .orderBy(asc(entries.created_at), asc(entries.id))
    .all();
  const parents = home_parents_of(database, found.map((row) => row.id));
  return found.map((row) => from_entry(row, parents.get(row.id)));
}

export function job_row(database: SqlDatabase, id: string): JobRow {
  const row = drizzle_of(database)
    .select()
    .from(entries)
    .where(and(eq(entries.id, id), eq(entries.type, job_type), ne(entries.status, "rejected")))
    .get();
  if (!row) throw new Error(`There is no job ${id}.`);
  const parent = drizzle_of(database)
    .select({ parent_id: entry_parents.parent_id })
    .from(entry_parents)
    .where(and(eq(entry_parents.child_id, id), eq(entry_parents.is_home, 1)))
    .get()?.parent_id;
  return from_entry(row, parent);
}

// Maps each job's conversation id to its job's title; narrowed to the conversation ids given when supplied.
export function job_conversations_map(database: SqlDatabase, conversation_ids?: string[]): Map<string, string> {
  const wanted = conversation_ids ? new Set(conversation_ids) : null;
  const map = new Map<string, string>();
  for (const row of job_rows(database)) {
    if (!row.conversation_id) continue;
    if (wanted && !wanted.has(row.conversation_id)) continue;
    map.set(row.conversation_id, row.title);
  }
  return map;
}

export function insert_job_record(
  database: SqlDatabase,
  values: { checked: JobFields; is_on: boolean; made_by: string; at: string },
): string {
  const id = new_id();
  const { checked, is_on, made_by, at } = values;
  const parent_id = context_or_global(checked.context_id);
  const attributes = attributes_json({
    [job_type]: {
    instruction: checked.instruction,
    schedule: checked.schedule,
    only_when_changed: checked.only_when_changed,
    max_rounds: checked.limits.max_rounds,
    max_tokens: checked.limits.max_tokens,
    max_runs_per_day: checked.limits.max_runs_per_day,
    is_on,
      conversation_id: "",
    },
  });
  in_transaction(database, () => {
    drizzle_of(database)
      .insert(entries)
      .values({
        id,
        type: job_type,
        title: checked.title,
        body: checked.instruction.slice(0, longest_entry_body),
        attributes,
        status: "accepted",
        made_by,
        created_at: at,
        changed_at: at,
      })
      .run();
    drizzle_of(database).insert(entry_parents).values({ child_id: id, parent_id, position: 0, is_home: 1, added_at: at }).onConflictDoNothing().run();
  });
  return id;
}

export function update_job_record(
  database: SqlDatabase,
  id: string,
  values: { checked?: JobFields; is_on?: boolean; conversation_id?: string; at: string },
): void {
  const db = drizzle_of(database);
  const current = db.select().from(entries).where(and(eq(entries.id, id), eq(entries.type, job_type))).get();
  if (!current) throw new Error(`There is no job ${id}.`);
  const all = parse_attributes(current.attributes);
  const attrs = group_of(all, job_type);
  const next_attrs: Record<string, unknown> = {
    ...attrs,
    ...(values.checked
      ? {
          instruction: values.checked.instruction,
          schedule: values.checked.schedule,
          only_when_changed: values.checked.only_when_changed,
          max_rounds: values.checked.limits.max_rounds,
          max_tokens: values.checked.limits.max_tokens,
          max_runs_per_day: values.checked.limits.max_runs_per_day,
        }
      : {}),
    ...(values.is_on !== undefined ? { is_on: values.is_on } : {}),
    ...(values.conversation_id !== undefined ? { conversation_id: values.conversation_id } : {}),
  };
  in_transaction(database, () => {
    db.update(entries)
      .set({
        ...(values.checked ? { title: values.checked.title, body: values.checked.instruction.slice(0, longest_entry_body) } : {}),
        attributes: attributes_json({ ...all, [job_type]: next_attrs }),
        changed_at: values.at,
      })
      .where(eq(entries.id, id))
      .run();
    if (values.checked) {
      const parent_id = context_or_global(values.checked.context_id);
      const home = db.select({ parent_id: entry_parents.parent_id }).from(entry_parents).where(and(eq(entry_parents.child_id, id), eq(entry_parents.is_home, 1))).get();
      if (!home || home.parent_id !== parent_id) {
        db.delete(entry_parents).where(eq(entry_parents.child_id, id)).run();
        db.insert(entry_parents).values({ child_id: id, parent_id, position: 0, is_home: 1, added_at: values.at }).onConflictDoNothing().run();
      }
    }
  });
}

export function set_job_conversation(database: SqlDatabase, id: string, conversation_id: string): void {
  const db = drizzle_of(database);
  const current = db.select().from(entries).where(and(eq(entries.id, id), eq(entries.type, job_type))).get();
  if (!current) return;
  const all = parse_attributes(current.attributes);
  db.update(entries)
    .set({ attributes: attributes_json({ ...all, [job_type]: { ...group_of(all, job_type), conversation_id } }) })
    .where(eq(entries.id, id))
    .run();
}

export function delete_job_record(database: SqlDatabase, id: string): void {
  in_transaction(database, () => {
    const db = drizzle_of(database);
    db.delete(job_events).where(eq(job_events.job_id, id)).run();
    db.delete(entry_parents).where(or(eq(entry_parents.child_id, id), eq(entry_parents.parent_id, id))).run();
    db.delete(entry_links).where(or(eq(entry_links.from_id, id), eq(entry_links.to_id, id))).run();
    db.delete(filed_items).where(eq(filed_items.node_id, id)).run();
    db.delete(entries).where(eq(entries.id, id)).run();
  });
}

export function queue_job_event(database: SqlDatabase, job_id: string, event: AppEvent, at: string): void {
  drizzle_of(database)
    .insert(job_events)
    .values({ job_id, event: JSON.stringify(event), queued_at: at })
    .onConflictDoUpdate({ target: job_events.job_id, set: { event: JSON.stringify(event), queued_at: at } })
    .run();
}

export function pending_job_event(database: SqlDatabase, job_id: string): AppEvent | null {
  const row = drizzle_of(database).select().from(job_events).where(eq(job_events.job_id, job_id)).get();
  if (!row) return null;
  try {
    return JSON.parse(row.event) as AppEvent;
  } catch {
    return null;
  }
}

export function clear_job_event(database: SqlDatabase, job_id: string): void {
  drizzle_of(database).delete(job_events).where(eq(job_events.job_id, job_id)).run();
}

export function schedule_of(row: JobRow): JobSchedule {
  try {
    return checked_job_schedule(JSON.parse(row.schedule));
  } catch {
    return { kind: "every", every: 1, unit: "days" };
  }
}

export function fields_of(row: JobRow): JobFields {
  return {
    title: row.title,
    instruction: row.instruction,
    context_id: row.context_id || null,
    schedule: schedule_of(row),
    only_when_changed: row.only_when_changed === 1,
    limits: { max_rounds: row.max_rounds, max_tokens: row.max_tokens, max_runs_per_day: row.max_runs_per_day },
  };
}

function strings(json: string): string[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.map(String) : [];
  } catch {
    return [];
  }
}

export function as_run(row: RunRow): JobRun {
  const { context_mark: _mark, ...rest } = row;
  return { ...rest, applied: strings(row.applied), proposed: strings(row.proposed), outcome: row.outcome as JobRunOutcome };
}

// A job's runs, newest first.
export function runs_of(database: SqlDatabase, job_id: string, limit = 20): JobRun[] {
  return drizzle_of(database).select().from(job_runs).where(eq(job_runs.job_id, job_id)).orderBy(desc(job_runs.started_at)).limit(limit).all().map(as_run);
}

// When the job last ran or was checked unchanged here, or was made; a run that gave way does not count.
export function last_turn_at(database: SqlDatabase, row: JobRow): number {
  const db = drizzle_of(database);
  const ran = db.select({ at: job_runs.started_at }).from(job_runs).where(and(eq(job_runs.job_id, row.id), ne(job_runs.outcome, "gave_way"))).orderBy(desc(job_runs.started_at)).limit(1).get()?.at;
  const checked = db.select({ at: job_checks.checked_at }).from(job_checks).where(eq(job_checks.job_id, row.id)).get()?.at;
  return Math.max(Date.parse(row.created_at), ran ? Date.parse(ran) : 0, checked ? Date.parse(checked) : 0);
}

// What the job's context looked like at its last run or check, for "only when changed".
export function last_mark(database: SqlDatabase, job_id: string): string {
  const db = drizzle_of(database);
  const ran = db.select({ at: job_runs.started_at, mark: job_runs.context_mark }).from(job_runs).where(and(eq(job_runs.job_id, job_id), ne(job_runs.context_mark, ""))).orderBy(desc(job_runs.started_at)).limit(1).get();
  const checked = db.select().from(job_checks).where(eq(job_checks.job_id, job_id)).get();
  if (checked && (!ran || checked.checked_at > ran.at)) return checked.context_mark;
  return ran?.mark ?? "";
}

export function note_check(database: SqlDatabase, job_id: string, at: string, mark: string): void {
  drizzle_of(database).insert(job_checks).values({ job_id, checked_at: at, context_mark: mark }).onConflictDoUpdate({ target: job_checks.job_id, set: { checked_at: at, context_mark: mark } }).run();
}

// The runs started today that count against the caps: every one but those that gave way. Left without a job, the
// assistant's own jobs on every device together, the maintenance jobs, with budgets of their own, left out; a device
// given counts only its runs.
export function counted_today(database: SqlDatabase, now: number, job_id?: string, device?: string): { runs: number; tokens: number; rounds: number; items: number } {
  const since = start_of_day(new Date(now)).toISOString();
  const rows = drizzle_of(database)
    .select({ input: job_runs.input_tokens, output: job_runs.output_tokens, rounds: job_runs.rounds, items: job_runs.items })
    .from(job_runs)
    .where(and(gte(job_runs.started_at, since), ne(job_runs.outcome, "gave_way"), job_id ? eq(job_runs.job_id, job_id) : not(like(job_runs.job_id, `${maintenance_prefix}%`)), device ? eq(job_runs.device, device) : undefined))
    .all();
  return { runs: rows.length, tokens: rows.reduce((sum, row) => sum + row.input + row.output, 0), rounds: rows.reduce((sum, row) => sum + row.rounds, 0), items: rows.reduce((sum, row) => sum + row.items, 0) };
}

export function as_job(database: SqlDatabase, row: JobRow, now: number): Job {
  const fields = fields_of(row);
  const context_name = drizzle_of(database).select({ name: tree_nodes.name }).from(tree_nodes).where(eq(tree_nodes.id, context_or_global(fields.context_id))).get()?.name ?? "";
  return {
    ...fields,
    id: row.id,
    is_on: row.is_on === 1,
    made_by: row.made_by as JobMaker,
    context_name,
    conversation_id: row.conversation_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    when: describe_job_schedule(fields.schedule),
    last_run: runs_of(database, row.id, 1)[0] ?? null,
    next_due_at: next_job_due(fields.schedule, last_turn_at(database, row), Date.parse(row.created_at)),
    runs_today: counted_today(database, now, row.id).runs,
  };
}

export function rows_with_ids(database: SqlDatabase, ids: string[]): RunRow[] {
  return ids.length === 0 ? [] : drizzle_of(database).select().from(job_runs).where(inArray(job_runs.id, ids)).all();
}

// ── Settings ─────────────────────────────────────────────────────────────────

export function background_setting<Key extends keyof typeof background_settings>(database: SqlDatabase, key: Key): (typeof background_defaults)[(typeof background_settings)[Key]] {
  const name = background_settings[key];
  const saved = read_setting(database, name);
  const fallback = background_defaults[name];
  if (typeof fallback === "boolean") return (typeof saved === "boolean" ? saved : fallback) as never;
  if (typeof fallback === "string") return (typeof saved === "string" ? saved : fallback) as never;
  return (Number.isFinite(Number(saved)) && Number(saved) >= 0 && saved !== null && saved !== "" ? Number(saved) : fallback) as never;
}

// ── Devices ──────────────────────────────────────────────────────────────────

// Says this device can run background work, under its name now; the first to start with none chosen becomes the one.
export function register_device(database: SqlDatabase, name: string, kind: BackgroundDevice["kind"], now: number): string {
  const id = device_id_of(database);
  const started_at = new Date(now).toISOString();
  drizzle_of(database).insert(background_devices).values({ id, name, kind, started_at }).onConflictDoUpdate({ target: background_devices.id, set: { name, kind, started_at } }).run();
  if (!background_setting(database, "device")) write_setting(database, background_settings.device, id);
  return id;
}

// Whether this device is the one the user chose to run background work; every other device does none.
export function runs_here(database: SqlDatabase): boolean {
  const chosen = background_setting(database, "device");
  return chosen !== "" && chosen === device_id_of(database);
}

// Whether background work goes on at all now: not paused.
export function is_paused(database: SqlDatabase): boolean {
  return background_setting(database, "paused");
}
