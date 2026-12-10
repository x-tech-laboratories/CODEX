// The eight maintenance jobs, each a cheap check that says how much work there is without calling a model or any app,
// and a run that does at most its budget's worth. Entities that look like one are only proposed to be joined, and
// research writes what it found under the action policy. No job writes to another app.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { RefreshReport } from "../contexts/model.ts";

import { assistant_host } from "../host.ts";
import { drizzle_of } from "../feature.ts";
import { count_out_of_step, sync_documents } from "../search/indexer.ts";
import { count_unembedded, embed_pending, find_embedder } from "../search/embedding.ts";
import { common_setting_defaults, read_setting } from "../settings.ts";
import { research_job } from "./research.ts";
import type { MaintenanceKey } from "./model.ts";
import { type MaintenanceJob, count_words, done } from "./work.ts";
import { tidy_job } from "./tidy_job.ts";
import { file_job } from "./tree_pass.ts";
import { digest_job } from "./digest.ts";
import { reference_job, restatement_job } from "./memory_checks.ts";
import { item_places } from "../entries/records.ts";

// ── 0. Refresh ───────────────────────────────────────────────────────────────

// Asks every collector what became of the items kept, through the same call the page makes, so History and every page hear of it.
const refresh_job: MaintenanceJob = {
  every_minutes: (database) => Number(read_setting(database, "refresh_minutes") ?? common_setting_defaults.refresh_minutes),
  check: ({ database }) => ({ count: drizzle_of(database).select({ id: item_places(database).item_id }).from(item_places(database)).limit(1).all().length }),
  async run() {
    const report = (await assistant_host().call("refresh_items", [null])) as RefreshReport;
    for (const problem of report.problems) console.warn(`refresh: ${problem}`);
    const applied = report.updated > 0 ? [`Brought ${count_words(report.updated, "item", "items")} up to date.`] : [];
    const note = [report.missing > 0 ? `${count_words(report.missing, "item is", "items are")} gone from its app.` : "", ...report.problems].filter(Boolean).join(" ");
    return { ...done(report.updated, applied, [], note), refreshed: report };
  },
};

// ── 1. Index ─────────────────────────────────────────────────────────────────

const index_job: MaintenanceJob = {
  check: ({ database, index }) => ({ count: count_out_of_step(database, index) }),
  async run({ database, index, budget }) {
    const problems: string[] = [];
    const synced = await sync_documents(database, index, problems, budget.items_per_run);
    const handled = synced.written + synced.removed;
    const applied = handled > 0 ? [`Brought ${count_words(handled, "document", "documents")} of the index up to date.`] : [];
    const note = [synced.waiting > 0 ? `${count_words(synced.waiting, "item's text waits", "items' text wait")} for the next run.` : "", ...problems].filter(Boolean).join(" ");
    return { ...done(handled, applied, [], note), ...(problems.length > 0 && handled === 0 ? { error: problems.join(" ") } : {}) };
  },
};

// ── 2. Embed ─────────────────────────────────────────────────────────────────

const embed_job: MaintenanceJob = {
  async check({ database, index }) {
    const { found, problem } = await find_embedder(database);
    if (problem) return { count: 0, reason: problem };
    if (!found) return { count: 0, reason: "No embedder is chosen under Settings → Index, so there is nothing to embed with." };
    return { count: await count_unembedded(database, index) };
  },
  async run({ database, index, signal, budget }) {
    const embedded = await embed_pending(database, index, signal, 250, new Set(), undefined, budget.items_per_run);
    const left = await count_unembedded(database, index);
    const note = signal.aborted ? "Stopped before it was done." : left > 0 ? `${count_words(left, "piece waits", "pieces wait")} for the next run.` : "";
    return { ...done(embedded, embedded > 0 ? [`Embedded ${count_words(embedded, "piece", "pieces")} of text.`] : [], [], note), gave_way: signal.aborted && embedded === 0 };
  },
};

// ── Jobs ─────────────────────────────────────────────────────────────────────

export const job_work: Record<MaintenanceKey, MaintenanceJob> = {
  refresh: refresh_job,
  index: index_job,
  embed: embed_job,
  references: reference_job,
  restatements: restatement_job,
  tidy: tidy_job,
  file: file_job,
  research: research_job,
  digest: digest_job,
};
