// The daily digest: one Inbox entry saying what background work did and what waits, written without a model.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { inbox_feature } from "../inbox/store.ts";
import { maintenance_jobs, maintenance_keys, type MaintenanceKey } from "./model.ts";
import { checks_of, runs_since } from "./records.ts";
import { type MaintenanceJob, count_words, done } from "./work.ts";

// ── 7. Digest ────────────────────────────────────────────────────────────────

export const digest_title = "Background work";

// What the loop did since the last digest, and what waits, as plain lines; empty when there is nothing to say.
export function digest_lines(database: SqlDatabase, now: number): string[] {
  const last = runs_since(database, "").find((run) => run.job_id === "maintenance:digest" && run.outcome === "done" && run.items > 0);
  const since = last?.started_at ?? new Date(now - 86_400_000).toISOString();
  const runs = runs_since(database, since).filter((run) => run.job_id !== "maintenance:digest");
  const lines: string[] = [];
  for (const key of maintenance_keys) {
    if (key === "digest") continue;
    const own = runs.filter((run) => run.job_id === `maintenance:${key}`);
    const did = own.flatMap((run) => [...run.applied, ...run.proposed]);
    const failed = own.filter((run) => run.outcome === "error").length;
    if (did.length === 0 && failed === 0) continue;
    const parts = [...new Set(did)].slice(0, 3);
    const more = new Set(did).size - parts.length;
    lines.push(`${maintenance_jobs[key].title}: ${[...parts, more > 0 ? `and ${count_words(more, "more", "more")}` : "", failed > 0 ? `${count_words(failed, "run", "runs")} failed.` : ""].filter(Boolean).join(" ")}`);
  }
  const used_up = checks_of(database).filter((check) => check.used_up && check.skipped_at >= since);
  for (const check of used_up) if (maintenance_jobs[check.job as MaintenanceKey]) lines.push(`${maintenance_jobs[check.job as MaintenanceKey].title} stopped for the day on ${check.device}: ${check.used_up}`);
  const waiting = inbox_feature.methods.list_inbox(database).filter((entry) => entry.kind !== "digest").length;
  if (lines.length > 0 || waiting > 0) lines.push(waiting > 0 ? `Waiting for you in the Inbox: ${waiting.toLocaleString("en")}.` : "Nothing waits for you in the Inbox.");
  return lines;
}

export const digest_job: MaintenanceJob = {
  check: ({ database, now }) => ({ count: digest_lines(database, now).length > 0 ? 1 : 0 }),
  async run({ database, now }) {
    const lines = digest_lines(database, now);
    return done(lines.length > 0 ? 1 : 0, lines, [], "");
  },
};
