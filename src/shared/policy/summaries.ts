// A change an engine asks for, said in plain words for the user deciding whether to approve it, with contexts and items
// named rather than given by id.

// ── Imports ──────────────────────────────────────────────────────────────────

import { checked_schedule, describe_schedule } from "@x-tech-laboratories/x-app/cron";
import { eq, inArray } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { contexts, items } from "../contexts/schema.ts";
import { conversation_collector } from "../conversations/model.ts";
import { context_or_global } from "../contexts/model.ts";
import { drizzle_of } from "../feature.ts";
import { parse_target } from "../guidance/model.ts";
import { job_schedule_limits } from "../jobs/model.ts";
import { jobs } from "../jobs/schema.ts";
import { offered_api } from "./policy.ts";

// ── Names ────────────────────────────────────────────────────────────────────

const longest_quote = 160;

function quote(value: unknown): string {
  const flat = String(value ?? "").replace(/\s+/g, " ").trim();
  return `“${flat.length > longest_quote ? `${flat.slice(0, longest_quote - 1)}…` : flat}”`;
}

function context_name(database: SqlDatabase, id: unknown): string {
  if (typeof id !== "string") return "a context";
  const row = drizzle_of(database).select({ name: contexts.name }).from(contexts).where(eq(contexts.id, id)).get();
  return row ? `the context ${quote(row.name)}` : `a context that does not exist (${id})`;
}

function context_names(database: SqlDatabase, ids: unknown): string {
  const list = Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  if (list.length === 0) return "no context";
  const rows = drizzle_of(database).select({ id: contexts.id, name: contexts.name }).from(contexts).where(inArray(contexts.id, list)).all();
  const name_of = new Map(rows.map((row) => [row.id, quote(row.name)]));
  // In the order the engine gave them.
  const names = list.flatMap((id) => (name_of.has(id) ? [name_of.get(id)!] : []));
  if (names.length < list.length) names.push(`${list.length - names.length} unknown`);
  return names.length === 1 ? `the context ${names[0]}` : `the contexts ${names.join(", ")}`;
}

function item_name(database: SqlDatabase, id: unknown): string {
  if (typeof id !== "string") return "an item";
  const row = drizzle_of(database).select({ title: items.title, collector: items.collector }).from(items).where(eq(items.id, id)).get();
  if (!row) return `the item ${id}`;
  return row.collector === conversation_collector ? `the conversation ${quote(row.title)}` : quote(row.title);
}

function parent_place(database: SqlDatabase, parent_id: unknown): string {
  return typeof parent_id === "string" && parent_id ? `inside ${context_name(database, parent_id)}` : "at the top level";
}

// ── Summaries ────────────────────────────────────────────────────────────────

type Args = Record<string, unknown>;

const summaries: Record<string, (database: SqlDatabase, args: Args) => string> = {
  add_context: (database, args) => `Add a context named ${quote(args.name)} ${parent_place(database, args.parent_id)}.`,
  rename_context: (database, args) => `Rename ${context_name(database, args.id)} to ${quote(args.name)}.`,
  set_context_notes: (database, args) => `Replace the notes of ${context_name(database, args.id)} with ${quote(args.notes)}.`,
  set_context_archived: (database, args) => `${args.is_archived ? "Archive" : "Bring back"} ${context_name(database, args.id)}.`,
  move_context: (database, args) => `Move ${context_name(database, args.id)} ${parent_place(database, args.parent_id)}.`,
  remove_context: (database, args) => `Delete ${context_name(database, args.id)} and every context inside it; the items stay in their apps.`,
  add_item: (database, args) => `Add ${quote((args.item as Args | undefined)?.title)} from ${String(args.collector)} to ${context_names(database, args.context_ids)}.`,
  add_manual_item: (database, args) => {
    const values = (args.values ?? {}) as Args;
    return `Add ${quote(values.title || values.url)} to ${context_names(database, args.context_ids)}.`;
  },
  set_item_note: (database, args) => `Set the note on ${item_name(database, args.item_id)} in ${context_name(database, args.context_id)} to ${quote(args.note)}.`,
  remove_item: (database, args) => `Take ${item_name(database, args.item_id)} out of ${context_name(database, args.context_id)}.`,
  add_item_to_contexts: (database, args) => `Add ${item_name(database, args.item_id)} to ${context_names(database, args.context_ids)}${args.note ? ` with the note ${quote(args.note)}` : ""}.`,
  move_item: (database, args) => `Move ${item_name(database, args.item_id)} from ${context_name(database, args.context_id)} to ${context_name(database, args.to_context_id)}.`,
  refresh_items: (database, args) => `Ask the apps what became of the items in ${args.context_id ? context_name(database, args.context_id) : "every context"}.`,
  follow_feed: (database, args) => `Make ${context_name(database, args.context_id)} follow ${quote(args.label)} in ${String(args.collector)}.`,
  unfollow_feed: (database, args) => `Stop ${context_name(database, args.context_id)} following ${String(args.feed_id)} in ${String(args.collector)}.`,
  add_contexts_from_feeds: (database, args) => {
    const labels = Array.isArray(args.feeds) ? args.feeds.map((feed) => quote((feed as Args).label)).join(", ") : "";
    return `Make a context following each of ${labels || "no feed"} in ${String(args.collector)}, ${parent_place(database, args.parent_id)}.`;
  },
  add_contexts_from_feed_group: (database, args) => `Make contexts from the group ${String(args.group_id)} in ${String(args.collector)}, ${parent_place(database, args.parent_id)}.`,
  stop_feed_group_news: (database, args) => `Stop offering ${context_name(database, args.id)} the feeds added to the group it was made from.`,
  add_job: (database, args) => job_words(database, "Add the job", (args.fields ?? {}) as Args),
  change_job: (database, args) => job_words(database, `Change the job ${job_name(database, args.id)}:`, (args.fields ?? {}) as Args),
  remove_job: (database, args) => `Remove the job ${job_name(database, args.id)}; its runs and conversation stay.`,
  set_guidance: (database, args) => {
    const said = String(args.guidance ?? "").trim();
    const why = typeof args.reason === "string" && args.reason.trim() ? ` Why: ${quote(args.reason)}` : "";
    return `${said ? "Replace" : "Clear"} ${guidance_name(database, args.target)}${said ? ` with ${quote(said)}` : ""}.${why}`;
  },
};

// Which guidance a target names, in words.
function guidance_name(database: SqlDatabase, target: unknown): string {
  const parsed = parse_target(target);
  if (!parsed) return `the guidance ${quote(target)}`;
  if (parsed.kind === "global") return "Global's notes (given in every conversation)";
  if (parsed.kind === "linking") return "the guidance on how information is linked together and used";
  if (parsed.kind === "context") return `the notes of ${context_name(database, parsed.id)}`;
  return `the guidance for ${parsed.id}`;
}

function job_name(database: SqlDatabase, id: unknown): string {
  const row = typeof id === "string" ? drizzle_of(database).select({ title: jobs.title }).from(jobs).where(eq(jobs.id, id)).get() : undefined;
  return row ? quote(row.title) : `that does not exist (${String(id)})`;
}

// A job in plain words: its title, when it runs, where, what it does, and its condition.
function job_words(database: SqlDatabase, lead: string, fields: Args): string {
  const parts: string[] = [];
  if (fields.title !== undefined) parts.push(quote(fields.title));
  if (fields.schedule !== undefined) {
    try {
      parts.push(describe_schedule(checked_schedule(fields.schedule, job_schedule_limits)));
    } catch {
      parts.push(`on the schedule ${JSON.stringify(fields.schedule)}`);
    }
  }
  if (fields.context_id !== undefined) parts.push(`in ${context_name(database, context_or_global(fields.context_id as string | null))}`);
  if (fields.instruction !== undefined) parts.push(`doing ${quote(fields.instruction)}`);
  if (fields.only_when_changed === true) parts.push("only when its context changed");
  if (fields.limits !== undefined) parts.push(`within ${JSON.stringify(fields.limits)}`);
  return `${lead} ${parts.join(", ")}.`;
}

// The change in plain words; a call without words of its own gets its description and arguments.
export function summarize_call(database: SqlDatabase, method: string, args: Args): string {
  const summary = summaries[method];
  if (summary) return summary(database, args);
  const description = offered_api[method]?.description ?? method;
  return `${description} (${JSON.stringify(args)})`;
}

// The sources whose content a summary may carry: the collector a call names, such as the one an added item or a feed
// comes from, and the collector of an item it names by id, whose title the summary quotes.
export function sources_named(database: SqlDatabase, args: Args): string[] {
  const found = new Set<string>();
  if (typeof args.collector === "string" && args.collector) found.add(args.collector);
  if (typeof args.item_id === "string") {
    const row = drizzle_of(database).select({ collector: items.collector }).from(items).where(eq(items.id, args.item_id)).get();
    if (row) found.add(row.collector);
  }
  return [...found];
}
