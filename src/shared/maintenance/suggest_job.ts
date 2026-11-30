// The maintenance job that asks the assistant to suggest links for contexts whose items changed.

// ── Imports ──────────────────────────────────────────────────────────────────

import { eq, ne } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { context_items, items } from "../contexts/schema.ts";
import { contexts } from "../contexts/tree.ts";
import { assistant_host } from "../host.ts";
import { conversation_collector, conversation_item_id } from "../conversations/model.ts";
import { has_conversation } from "../conversations/records.ts";
import { start_run, stop_run_of, type RunEnd } from "../conversations/run.ts";
import { drizzle_of } from "../feature.ts";
import { node_key, type NodeKind } from "../graph/model.ts";
import { graph_part, proposals_note, suggest_links_message, suggest_rounds, suggest_tools } from "../conversations/suggest_links.ts";
import { context_mark } from "../jobs/runner.ts";
import { background_engine } from "./engine.ts";
import { maintenance_contexts } from "./schema.ts";
import { type Done, type MaintenanceJob, done } from "./work.ts";
import { label_of } from "./graph_jobs.ts";

// ── 6. Suggest links ─────────────────────────────────────────────────────────

type SuggestRow = typeof maintenance_contexts.$inferSelect;

// Contexts holding items whose items changed since Suggest links last ran on them in the background, longest waiting first.
function contexts_to_suggest(database: SqlDatabase): { id: string; mark: string; row: SuggestRow | undefined }[] {
  const db = drizzle_of(database);
  const done_rows = new Map(db.select().from(maintenance_contexts).all().map((row) => [row.context_id, row]));
  const holding = new Set(db.select({ id: context_items.context_id }).from(context_items).innerJoin(items, eq(items.id, context_items.item_id)).where(ne(items.collector, conversation_collector)).all().map((row) => row.id));
  const found: { id: string; mark: string; row: SuggestRow | undefined }[] = [];
  for (const context of db.select({ id: contexts.id, is_archived: contexts.is_archived }).from(contexts).all()) {
    if (!holding.has(context.id) || context.is_archived) continue;
    const row = done_rows.get(context.id);
    const mark = context_mark(database, context.id, row?.conversation_id ? conversation_item_id(row.conversation_id) : "");
    if (row?.context_mark !== mark) found.push({ id: context.id, mark, row });
  }
  return found.sort((first, second) => (first.row?.suggested_at ?? "").localeCompare(second.row?.suggested_at ?? ""));
}

function keep_suggested(database: SqlDatabase, context_id: string, conversation_id: string, at: number): void {
  const mark = context_mark(database, context_id, conversation_item_id(conversation_id));
  const values = { context_mark: mark, conversation_id, suggested_at: new Date(at).toISOString() };
  drizzle_of(database).insert(maintenance_contexts).values({ context_id, ...values }).onConflictDoUpdate({ target: maintenance_contexts.context_id, set: values }).run();
}

// One Suggest links run in the background on a context, within what is left of today's model calls and tokens.
function suggest_on(database: SqlDatabase, context_id: string, conversation_id: string | null, limits: { max_rounds: number; max_tokens: number }, signal: AbortSignal): Promise<RunEnd> {
  return new Promise<RunEnd>((resolve, reject) => {
    start_run(database, context_id, suggest_links_message, conversation_id, {
      presence: "background",
      tools: suggest_tools,
      limits,
      instructions: (screen) => graph_part(database, context_id, screen),
      closing_note: proposals_note,
      on_end: resolve,
    }).then(
      async (started) => {
        if (conversation_id === null) await assistant_host().call("rename_conversation", [started.conversation_id, "Suggest links (background)"]);
        const stop = () => stop_run_of(started.conversation_id);
        if (signal.aborted) stop();
        else signal.addEventListener("abort", stop, { once: true });
      },
      reject,
    );
  });
}

export const suggest_job: MaintenanceJob = {
  async check({ database }) {
    const { problem, no_engine } = await background_engine(database);
    if (problem) return { count: 0, reason: no_engine ? `${problem} Suggest links needs one.` : problem };
    return { count: contexts_to_suggest(database).length };
  },
  async run({ database, budget, used, signal, now }) {
    const result: Done = { ...done(0), rounds: 0, input_tokens: 0, output_tokens: 0 };
    const proposed: string[] = [];
    for (const { id, row } of contexts_to_suggest(database).slice(0, budget.items_per_run)) {
      const calls_left = budget.model_calls_per_day - used.model_calls - result.rounds!;
      const tokens_left = budget.tokens_per_day - used.tokens - result.input_tokens! - result.output_tokens!;
      if (calls_left <= 0 || tokens_left <= 0 || signal.aborted) break;
      const conversation = row?.conversation_id && has_conversation(database, row.conversation_id) ? row.conversation_id : null;
      const end = await suggest_on(database, id, conversation, { max_rounds: Math.min(suggest_rounds, calls_left), max_tokens: tokens_left }, signal);
      result.rounds! += end.rounds;
      result.input_tokens! += end.input_tokens;
      result.output_tokens! += end.output_tokens;
      result.engine = end.engine;
      result.model = end.model;
      result.conversation_id = end.conversation_id;
      result.run_id = end.run_id;
      if (end.stopped_by === "gave_way" || (signal.aborted && end.rounds === 0)) {
        result.gave_way = true;
        break;
      }
      result.items += 1;
      keep_suggested(database, id, end.conversation_id, now);
      proposed.push(`${label_of(database, node_key("context" as NodeKind, id))}: ${proposals_note(end.tool_calls)}`);
      if (end.error && !end.stopped_by) {
        result.error = end.error;
        break;
      }
    }
    result.proposed = proposed;
    result.changed_store = result.items > 0;
    return result;
  },
};
