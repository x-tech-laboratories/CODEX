// A change an engine asks for, said in plain words for the user deciding whether to approve it, with contexts and items
// named rather than given by id.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, eq, inArray } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { context_feeds, items } from "../contexts/schema.ts";
import { tree_nodes } from "../contexts/tree.ts";
import { conversation_collector } from "../conversations/model.ts";
import { context_or_global, parse_binding_id } from "../contexts/model.ts";
import { entries, entry_links } from "../entries/schema.ts";
import { drizzle_of } from "../feature.ts";
import { parse_target } from "../guidance/model.ts";
import { job_type } from "../jobs/model.ts";
import { checked_job_schedule, describe_job_schedule } from "../jobs/schedule.ts";
import { parse_sources, item_places } from "../entries/records.ts";
import { node_call_aliases, offered_api } from "./policy.ts";

// ── Names ────────────────────────────────────────────────────────────────────

const longest_quote = 160;

function quote(value: unknown): string {
  const flat = String(value ?? "").replace(/\s+/g, " ").trim();
  return `“${flat.length > longest_quote ? `${flat.slice(0, longest_quote - 1)}…` : flat}”`;
}

// A node of the tree in words, by its type's name, such as the note “Garden”.
function context_name(database: SqlDatabase, id: unknown): string {
  if (typeof id !== "string") return "a node";
  const row = drizzle_of(database).select({ name: tree_nodes.name, type: tree_nodes.type }).from(tree_nodes).where(eq(tree_nodes.id, id)).get();
  return row ? `the ${row.type} ${quote(row.name)}` : `a node that does not exist (${id})`;
}

// Which way a binding goes, in words.
function direction_words(direction: unknown): string {
  if (direction === "push") return "pushing the node's items there";
  if (direction === "both") return "pulling its items in and pushing the node's items there";
  return "pulling its items in";
}

// Bindings in words, by their label and node, in the order the engine gave them.
function binding_names(database: SqlDatabase, ids: unknown): string {
  const list = Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  if (list.length === 0) return "no binding";
  const names = list.map((id) => {
    try {
      const { node_id, collector, external_id } = parse_binding_id(id);
      const label = drizzle_of(database)
        .select({ label: context_feeds.label })
        .from(context_feeds)
        .where(and(eq(context_feeds.context_id, node_id), eq(context_feeds.collector, collector), eq(context_feeds.feed_id, external_id)))
        .get()?.label;
      return `the binding of ${context_name(database, node_id)} to ${quote(label ?? external_id)} in ${collector}`;
    } catch {
      return `a binding that does not exist (${id})`;
    }
  });
  return names.join(", ");
}

function context_names(database: SqlDatabase, ids: unknown): string {
  const list = Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  if (list.length === 0) return "no node";
  if (list.length === 1) return context_name(database, list[0]);
  const rows = drizzle_of(database).select({ id: tree_nodes.id, name: tree_nodes.name }).from(tree_nodes).where(inArray(tree_nodes.id, list)).all();
  const name_of = new Map(rows.map((row) => [row.id, quote(row.name)]));
  // In the order the engine gave them.
  const names = list.flatMap((id) => (name_of.has(id) ? [name_of.get(id)!] : []));
  if (names.length < list.length) names.push(`${list.length - names.length} unknown`);
  return names.length === 1 ? names[0]! : names.join(", ");
}

function item_name(database: SqlDatabase, id: unknown): string {
  if (typeof id !== "string") return "an item";
  const row = drizzle_of(database).select({ title: items.title, collector: items.collector }).from(items).where(eq(items.id, id)).get();
  if (!row) return `the item ${id}`;
  return row.collector === conversation_collector ? `the conversation ${quote(row.title)}` : quote(row.title);
}

function parent_place(database: SqlDatabase, parent_id: unknown): string {
  return typeof parent_id === "string" && parent_id ? `under ${context_name(database, parent_id)}` : "directly under Global";
}

// ── Summaries ────────────────────────────────────────────────────────────────

type Args = Record<string, unknown>;

const summaries: Record<string, (database: SqlDatabase, args: Args) => string> = {
  add_context: (database, args) => `Add a note named ${quote(args.name)} ${parent_place(database, args.parent_id)}.`,
  rename_context: (database, args) => `Rename ${context_name(database, args.id)} to ${quote(args.name)}.`,
  set_context_notes: (database, args) => `Replace the guidance in ${context_name(database, args.id)} with ${quote(args.notes)}.`,
  set_context_archived: (database, args) => `${args.is_archived ? "Archive" : "Bring back"} ${context_name(database, args.id)}.`,
  move_context: (database, args) => `Move ${context_name(database, args.id)} ${parent_place(database, args.parent_id)}.`,
  add_node_parent: (database, args) => `Put ${context_name(database, args.id)} under ${context_name(database, args.parent_id)} too, keeping its home.`,
  remove_node_parent: (database, args) => `Take ${context_name(database, args.id)} out from under ${context_name(database, args.parent_id)}; it stays under its home.`,
  remove_context: (database, args) => `Delete ${context_name(database, args.id)} and every node whose home is beneath it; the items stay in their apps.`,
  merge_nodes: (database, args) => `Merge ${context_name(database, args.id)} into ${context_name(database, args.into_id)}: what is beneath it and filed under it goes there, then it is removed.`,
  add_item: (database, args) => `File ${quote((args.item as Args | undefined)?.title)} from ${String(args.collector)} under ${context_names(database, args.context_ids)}.`,
  add_manual_item: (database, args) => {
    const values = (args.values ?? {}) as Args;
    return `File ${quote(values.title || values.url)} under ${context_names(database, args.context_ids)}.`;
  },
  set_item_note: (database, args) => `Set the note on ${item_name(database, args.item_id)} in ${context_name(database, args.context_id)} to ${quote(args.note)}.`,
  remove_item: (database, args) => `Take ${item_name(database, args.item_id)} out from under ${context_name(database, args.context_id)}.`,
  add_item_to_contexts: (database, args) => `File ${item_name(database, args.item_id)} under ${context_names(database, args.context_ids)}${args.note ? ` with the note ${quote(args.note)}` : ""}.`,
  move_item: (database, args) => `Move ${item_name(database, args.item_id)} from ${context_name(database, args.context_id)} to ${context_name(database, args.to_context_id)}.`,
  refresh_items: (database, args) => `Ask the apps what became of the items in ${args.context_id ? context_name(database, args.context_id) : "every node"}.`,
  add_binding: (database, args) => `Bind ${context_name(database, args.node_id)} to ${quote(args.label || args.external_id)} in ${String(args.collector)}, ${direction_words(args.direction)}.`,
  update_bindings: (database, args) => {
    const patch = (args.patch ?? {}) as Args;
    const parts = [
      ...(patch.label !== undefined ? [`rename it ${quote(patch.label)}`] : []),
      ...(patch.direction !== undefined ? [direction_words(patch.direction)] : []),
      ...(patch.node_id !== undefined ? [`move it to ${context_name(database, patch.node_id)}`] : []),
    ];
    return `Change ${binding_names(database, args.ids)}: ${parts.join(", ") || "nothing"}${patch.keep_items ? ", keeping the items it brought" : ""}.`;
  },
  remove_bindings: (database, args) => `Remove ${binding_names(database, args.ids)}; ${args.keep_items ? "the items they brought stay, as filed by hand" : "the items they brought leave"}.`,
  add_contexts_from_feeds: (database, args) => {
    const labels = Array.isArray(args.feeds) ? args.feeds.map((feed) => quote((feed as Args).label)).join(", ") : "";
    return `Make a note bound to pull each of ${labels || "no feed"} in ${String(args.collector)}, ${parent_place(database, args.parent_id)}.`;
  },
  add_contexts_from_feed_group: (database, args) => `Make notes from the group ${String(args.group_id)} in ${String(args.collector)}, ${parent_place(database, args.parent_id)}.`,
  stop_feed_group_news: (database, args) => `Stop offering ${context_name(database, args.id)} the feeds added to the group it was made from.`,
  add_job: (database, args) => job_words(database, "Add the job", (args.fields ?? {}) as Args),
  change_job: (database, args) => job_words(database, `Change the job ${job_name(database, args.id)}:`, (args.fields ?? {}) as Args),
  remove_job: (database, args) => `Remove the job ${job_name(database, args.id)}; its runs and conversation stay.`,
  add_entry: (database, args) => `Add the ${String(args.type)} entry ${quote(args.title)}${typeof args.parent_id === "string" && args.parent_id ? ` under ${context_name(database, args.parent_id)}` : ""}${typeof args.body === "string" && args.body.trim() ? `: ${quote(args.body)}` : ""}.`,
  change_entry: (database, args) => {
    const changes = (args.changes ?? {}) as Args;
    const parts = [
      ...(changes.title !== undefined ? [`its title to ${quote(changes.title)}`] : []),
      ...(changes.body !== undefined ? [`its body to ${quote(changes.body)}`] : []),
      ...(changes.attributes !== undefined ? [`its attributes to ${JSON.stringify(changes.attributes)}`] : []),
    ];
    return `Change ${entry_name(database, args.id)}: ${parts.join(", ") || "nothing"}.`;
  },
  retire_entry: (database, args) => `Retire ${entry_name(database, args.id)}, keeping it out of use.`,
  restore_entry: (database, args) => `Bring ${entry_name(database, args.id)} back into use.`,
  remove_entry: (database, args) => `Remove ${entry_name(database, args.id)} with its links, what is filed under it and the nodes whose home is beneath it.`,
  link_entries: (database, args) => `Link ${entry_name(database, args.from)} to ${entry_name(database, args.to)} as ${String(args.type).replace("_", " ")}${args.label ? ` (${quote(args.label)})` : ""}.`,
  unlink_entries: (database, args) => `End the link ${link_words(database, args.id)}, keeping it as what was once so.`,
  add_entry_reference: (database, args) => `File the item ${String(args.item_id)} under ${entry_name(database, args.entry_id)}${args.note ? ` as ${quote(args.note)}` : ""}.`,
  remove_entry_reference: (database, args) => {
    const id = typeof args.id === "string" ? args.id : "";
    const at = id.indexOf("/");
    const filed_items = item_places(database);
    const row = at > 0 ? drizzle_of(database).select().from(filed_items).where(and(eq(filed_items.node_id, id.slice(0, at)), eq(filed_items.item_id, id.slice(at + 1)))).get() : undefined;
    return row ? `Take the item ${row.item_id} off ${entry_name(database, row.node_id)}.` : `Remove a reference that does not exist (${String(args.id)}).`;
  },
  set_guidance: (database, args) => {
    const said = String(args.guidance ?? "").trim();
    const why = typeof args.reason === "string" && args.reason.trim() ? ` Why: ${quote(args.reason)}` : "";
    return `${said ? "Replace" : "Clear"} ${guidance_name(database, args.target, args.kind)}${said ? ` with ${quote(said)}` : ""}.${why}`;
  },
};

// Which guidance a target names, in words.
function guidance_name(database: SqlDatabase, target: unknown, kind: unknown): string {
  const parsed = parse_target(target);
  const what = kind === "convention" ? "the conventions" : "the guidance";
  if (!parsed) return `${what} ${quote(target)}`;
  if (parsed.kind === "global") return `${what} given everywhere`;
  if (parsed.kind === "linking") return `${what} on how information is linked together and used`;
  if (parsed.kind === "context") return `${what} in ${context_name(database, parsed.id)}`;
  return `${what} for ${parsed.id}`;
}

function entry_name(database: SqlDatabase, id: unknown): string {
  const row = typeof id === "string" ? drizzle_of(database).select({ type: entries.type, title: entries.title }).from(entries).where(eq(entries.id, id)).get() : undefined;
  return row ? `the ${row.type} entry ${quote(row.title)}` : `an entry that does not exist (${String(id)})`;
}

function link_words(database: SqlDatabase, id: unknown): string {
  const row = typeof id === "string" ? drizzle_of(database).select().from(entry_links).where(eq(entry_links.id, id)).get() : undefined;
  return row ? `from ${entry_name(database, row.from_id)} to ${entry_name(database, row.to_id)} (${row.type.replace("_", " ")})` : `that does not exist (${String(id)})`;
}

function job_name(database: SqlDatabase, id: unknown): string {
  const row = typeof id === "string" ? drizzle_of(database).select({ title: entries.title }).from(entries).where(and(eq(entries.id, id), eq(entries.type, job_type))).get() : undefined;
  return row ? quote(row.title) : `that does not exist (${String(id)})`;
}

// A job in plain words: its title, when it runs, where, what it does, and its condition.
function job_words(database: SqlDatabase, lead: string, fields: Args): string {
  const parts: string[] = [];
  if (fields.title !== undefined) parts.push(quote(fields.title));
  if (fields.schedule !== undefined) {
    try {
      parts.push(describe_job_schedule(checked_job_schedule(fields.schedule)));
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
  const summary = summaries[node_call_aliases[method] ?? method];
  if (summary) return summary(database, args);
  const description = offered_api[method]?.description ?? method;
  return `${description} (${JSON.stringify(args)})`;
}

// The sources whose content a summary may carry: the collector a call names, such as the one an added item or a feed
// comes from, the collector of an item it names by id, whose title the summary quotes, and what an entry it names
// carries.
export function sources_named(database: SqlDatabase, args: Args): string[] {
  const found = new Set<string>();
  if (typeof args.collector === "string" && args.collector) found.add(args.collector);
  if (typeof args.item_id === "string") {
    const row = drizzle_of(database).select({ collector: items.collector }).from(items).where(eq(items.id, args.item_id)).get();
    if (row) found.add(row.collector);
  }
  const entry_ids = [args.id, args.entry_id, args.from, args.to].filter((id): id is string => typeof id === "string" && id !== "");
  if (entry_ids.length > 0) {
    for (const row of drizzle_of(database).select({ sources: entries.sources }).from(entries).where(inArray(entries.id, entry_ids)).all()) for (const source of parse_sources(row.sources)) found.add(source);
  }
  return [...found];
}
