// The jobs' tables, from which drizzle-kit writes the migrations and the store reads its row types.

// ── Imports ──────────────────────────────────────────────────────────────────

import { index, integer, primaryKey, sqliteTable, text } from "@x-tech-laboratories/x-app/drizzle";

// ── Synced ───────────────────────────────────────────────────────────────────

// Each run of a job, wherever it ran: what it used, applied and proposed, and how it ended.
export const job_runs = sqliteTable(
  "job_runs",
  {
    id: text().primaryKey(),
    job_id: text().notNull(),
    title: text().notNull().default(""),
    started_at: text().notNull(),
    ended_at: text().notNull().default(""),
    device: text().notNull().default(""),
    engine: text().notNull().default(""),
    model: text().notNull().default(""),
    rounds: integer().notNull().default(0),
    input_tokens: integer().notNull().default(0),
    output_tokens: integer().notNull().default(0),
    // JSON lists of plain sentences.
    applied: text().notNull().default("[]"),
    proposed: text().notNull().default("[]"),
    // "running", "done", "error", "limit" or "gave_way".
    outcome: text().notNull().default("running"),
    note: text().notNull().default(""),
    conversation_id: text().notNull().default(""),
    run_id: text().notNull().default(""),
    // What its context looked like when it ran, for "only when changed".
    context_mark: text().notNull().default(""),
    dismissed_at: text().notNull().default(""),
    // How many things a maintenance job's run handled, such as documents indexed or links ended; 0 for an assistant job.
    items: integer().notNull().default(0),
  },
  (table) => [index("job_runs_by_job").on(table.job_id, table.started_at)],
);

// Each device that can run background work, a desktop daemon or a server, as it last said of itself when it started.
export const background_devices = sqliteTable("background_devices", {
  id: text().primaryKey(),
  name: text().notNull(),
  // "desktop" or "server".
  kind: text().notNull(),
  started_at: text().notNull(),
});

export const job_tables = [job_runs, background_devices];

// ── This device's own ────────────────────────────────────────────────────────

// Settings of this device alone, never synced, such as whether it is the one that runs jobs.
export const job_device = sqliteTable("job_device", {
  key: text().primaryKey(),
  value: text().notNull(),
});

// Each time this device found a job's context unchanged and so made no call, so it waits for the next time.
export const job_checks = sqliteTable(
  "job_checks",
  {
    job_id: text().notNull(),
    checked_at: text().notNull(),
    context_mark: text().notNull(),
  },
  (table) => [primaryKey({ columns: [table.job_id] })],
);

// Pending event-trigger wakeups on this device, coalesced per job until the runner picks them up.
export const job_events = sqliteTable("job_events", {
  job_id: text().primaryKey(),
  event: text().notNull(),
  queued_at: text().notNull(),
});
