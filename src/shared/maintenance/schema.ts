// The maintenance jobs' tables, from which drizzle-kit writes the migrations and the store reads its row types. Their
// runs are kept with the assistant's jobs' runs, in job_runs.

// ── Imports ──────────────────────────────────────────────────────────────────

import { integer, primaryKey, sqliteTable, text } from "@x-tech-laboratories/x-app/drizzle";

// ── Synced ───────────────────────────────────────────────────────────────────

// What each device last found when one of the jobs looked for work, so every device shows what the one doing it found.
export const maintenance_checks = sqliteTable(
  "maintenance_checks",
  {
    job: text().notNull(),
    device: text().notNull(),
    checked_at: text().notNull(),
    // The local day the counts below are for, such as 2026-11-27.
    day: text().notNull(),
    // How many times that day it looked and found nothing to do.
    skips: integer().notNull().default(0),
    // Why it last did nothing, and when; empty once it ran.
    skip_reason: text().notNull().default(""),
    skipped_at: text().notNull().default(""),
    // The part of its budget used up that day, in plain words; empty while it may run.
    used_up: text().notNull().default(""),
  },
  (table) => [primaryKey({ columns: [table.job, table.device] })],
);

// Changes a background tree pass applied by itself, kept with their before/after branches so the user can review and
// undo each one while its node's history still holds it.
export const pass_changes = sqliteTable("pass_changes", {
  id: text().primaryKey(),
  run_id: text().notNull().default(""),
  kind: text().notNull(),
  title: text().notNull(),
  node_id: text().notNull(),
  before_branch: text().notNull(),
  after_branch: text().notNull(),
  undo_data: text().notNull(),
  applied_at: text().notNull(),
  undone_at: text().notNull().default(""),
});

export const maintenance_tables = [maintenance_checks, pass_changes];
