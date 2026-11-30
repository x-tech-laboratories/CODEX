// Which of CODEX's calls an engine is offered, which of them change something, the level each change has, and when a
// run that read other apps' text has to ask first whatever the level.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { MethodSpec } from "@x-tech-laboratories/x-app/api_spec";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { blueprints_feature } from "../blueprints/store.ts";
import { contexts_feature } from "../contexts/store.ts";
import { entry_write_calls } from "../entries/model.ts";
import { entries_feature } from "../entries/store.ts";
import { entry_types, takes_type } from "../entries/types.ts";
import { type_of_write } from "../entries/writing.ts";
import { jobs_feature } from "../jobs/store.ts";
import { graph_feature } from "../graph/store.ts";
import { guidance_feature } from "../guidance/store.ts";
import { interests_feature } from "../interests/store.ts";
import { search_feature } from "../search/store.ts";
import { is_read_only } from "../page_api.ts";
import { read_setting } from "../settings.ts";
import { default_level, is_policy_level, type PolicyLevel } from "./model.ts";

// ── Calls offered ────────────────────────────────────────────────────────────

// The setting holding each changing call's level, by call name.
export const policy_setting = "action_policy";

// Contexts calls left out: moving data in or out whole, and how a page lays its cards out.
const not_offered = new Set(["export_contexts", "import_contexts", "set_context_view", "set_card_places"]);

// The graph's, the blueprints' and the interests' calls that only propose: what they make waits for the user, so they
// run without approval and are not changes under the policy.
export const proposing_calls: ReadonlySet<string> = new Set(["propose_entity", "propose_link", "propose_link_drop", "propose_blueprint", "propose_blueprint_change", "propose_interest"]);

// Calls only the user may make, at CODEX's own page, offered to an engine as proposals alone: each call it makes waits
// for the user's approval whatever any level says, and approving it runs it as the user's. They have no level.
export const approval_only_calls: ReadonlySet<string> = new Set(["reject_graph_proposals"]);

// Lists an engine reads a page at a time: the page it is given when it names no limit, one entry so it decides on each
// before reading the next.
export const engine_page_sizes: Readonly<Record<string, { param: string; size: number }>> = { list_graph_proposals: { param: "limit", size: 1 } };

// Only the contexts, items, collectors and feeds calls, the search, what a node is linked to and what waits in the graph,
// the blueprints' reads, the six proposing calls, rejecting the graph's proposals as a proposal, listing the interests, listing, adding, changing and removing the assistant's own jobs, reading and changing the user's guidance, and reading and writing the entries under this policy; never accounts, settings, plugins, sync, backups, History, the conversations, this policy,
// any other change to the graph or to a blueprint, or deciding the entries' proposals.
export const offered_api: Record<string, MethodSpec> = {
  ...Object.fromEntries(Object.entries(contexts_feature.api as Record<string, MethodSpec>).filter(([name]) => !not_offered.has(name))),
  search_index: search_feature.api.search_index as MethodSpec,
  get_node_links: graph_feature.api.get_node_links as MethodSpec,
  list_graph_proposals: graph_feature.api.list_graph_proposals as MethodSpec,
  propose_entity: graph_feature.api.propose_entity as MethodSpec,
  propose_link: graph_feature.api.propose_link as MethodSpec,
  propose_link_drop: graph_feature.api.propose_link_drop as MethodSpec,
  reject_graph_proposals: graph_feature.api.reject_graph_proposals as MethodSpec,
  list_blueprints: blueprints_feature.api.list_blueprints as MethodSpec,
  get_blueprint: blueprints_feature.api.get_blueprint as MethodSpec,
  propose_blueprint: blueprints_feature.api.propose_blueprint as MethodSpec,
  propose_blueprint_change: blueprints_feature.api.propose_blueprint_change as MethodSpec,
  list_interests: interests_feature.api.list_interests as MethodSpec,
  propose_interest: interests_feature.api.propose_interest as MethodSpec,
  list_jobs: jobs_feature.api.list_jobs as MethodSpec,
  add_job: jobs_feature.api.add_job as MethodSpec,
  change_job: jobs_feature.api.change_job as MethodSpec,
  remove_job: jobs_feature.api.remove_job as MethodSpec,
  list_guidance: guidance_feature.api.list_guidance as MethodSpec,
  get_guidance: guidance_feature.api.get_guidance as MethodSpec,
  set_guidance: guidance_feature.api.set_guidance as MethodSpec,
  // Every entries call but deciding proposals, which only the user at the page does.
  ...Object.fromEntries(Object.entries(entries_feature.api as Record<string, MethodSpec>).filter(([name]) => name !== "accept_entry_proposals" && name !== "reject_entry_proposals")),
};

// Changes background maintenance makes or proposes, never offered to an engine, under the same levels: ending a link
// the user, a program or an engine made, when the item at its end is gone from its app. Approving one runs it.
export const maintenance_api: Record<string, MethodSpec> = {
  close_graph_link: graph_feature.api.close_graph_link as MethodSpec,
};

// The spec of a call a proposal may be for: one an engine is offered, rejecting a proposed link among them, which a
// proposed drop of one asks for, or one background maintenance proposes.
export function proposable_spec(method: string): MethodSpec | undefined {
  return offered_api[method] ?? maintenance_api[method];
}

// The core set offered to a model with a small context, each briefly described: the reads, searching and reading the
// source apps and adding what is found to a context, the most-used changes, the graph's two reads and three proposing calls, so Suggest links works on a small model too, reading one blueprint whole and the
// two blueprint proposing calls, so a small model can save and amend what the user teaches it, and saving guidance; recall lists the rest.
export const core_tools: Record<string, string> = {
  list_contexts: "Lists the contexts as a tree, with their ids.",
  get_context: "Gets one context: its notes and the items it holds.",
  get_item: "Gets one item and the contexts holding it.",
  search_index: "Searches items, contexts and messages by their words and meaning.",
  search_collector: "Searches a source app, such as Trilium, for items not yet kept.",
  get_source_item: "Reads one item from a source app by its id there.",
  add_item: "Puts an item found in a source app into contexts.",
  add_context: "Adds a context; parent_id null puts it directly under Global.",
  rename_context: "Renames a context.",
  set_context_notes: "Sets a context's notes, in Markdown.",
  set_item_note: "Sets the note on why an item is in a context.",
  move_item: "Moves an item from one context to another.",
  add_item_to_contexts: "Puts a kept item in more contexts.",
  remove_item: "Takes an item out of a context; it stays in its own app.",
  propose_entity: "Proposes a person, organisation, topic or place found in the items.",
  propose_link: "Proposes a typed link between two contexts, items or entities.",
  propose_link_drop: "Proposes ending a wrong link, by id, with why.",
  get_node_links: "Gets a node's links, with their ids.",
  list_graph_proposals: "Gives the next waiting link or entity, one at a time (after).",
  reject_graph_proposals: "Proposes rejecting waiting links or entities by id; the user decides.",
  get_blueprint: "Gets one blueprint whole.",
  propose_blueprint: "Proposes a blueprint: the rules and steps of a task the user taught you.",
  propose_blueprint_change: "Proposes a new version of a blueprint, with why.",
  propose_interest: "Proposes a topic to research on the web; the user accepts it first.",
  set_guidance: "Saves a standing rule of the user's as guidance, by target, with why.",
};

export function is_offered(method: string): boolean {
  return Object.hasOwn(offered_api, method);
}

// The offered calls that change something, each of which has a level.
export function changing_calls(): string[] {
  return Object.keys(offered_api).filter((method) => !is_read_only(method) && !proposing_calls.has(method) && !approval_only_calls.has(method));
}

// The entries' changes, each with a level per entry type rather than one of its own.
export const typed_calls: ReadonlySet<string> = new Set(entry_write_calls);

// Changes an engine's run passes its maker to, as the proposing calls get theirs: the engine, the model and the sources
// the run had read, which what it writes carries.
export const sourced_calls: ReadonlySet<string> = new Set(["add_entry", "change_entry", "link_entries", "add_entry_reference"]);

// The key a level is kept under: the call's name, or for an entries change the call and the entry type, such as
// "add_entry:memory".
export function typed_key(method: string, type: string): string {
  return `${method}:${type}`;
}

// Every call with a level: those an engine is offered, an entries change once per registered type that the call takes,
// then those only background maintenance makes.
export function leveled_calls(): string[] {
  const types = entry_types().map((type) => type.name);
  return [...changing_calls().flatMap((method) => (typed_calls.has(method) ? types.filter((type) => takes_type(method, type)).map((type) => typed_key(method, type)) : [method])), ...Object.keys(maintenance_api)];
}

// The call a level's key is for, and the entry type for an entries change.
export function split_key(key: string): { method: string; type: string | null } {
  const at = key.indexOf(":");
  return at < 0 ? { method: key, type: null } : { method: key.slice(0, at), type: key.slice(at + 1) };
}

// Reads that give back only what the user wrote in CODEX, its jobs and guidance included; every other offered read carries text from
// other apps, such as a collector's search, an item's title or a feed.
const own_reads = new Set(["list_contexts", "list_collectors", "list_jobs", "list_guidance", "get_guidance", "list_entry_types"]);

// Changes whose answer carries text from other apps: what a refresh found, or the items a feed brought.
const changes_with_outside_content = new Set(["refresh_items", "follow_feed"]);

export function brings_outside_content(method: string): boolean {
  return is_read_only(method) ? !own_reads.has(method) : changes_with_outside_content.has(method);
}

// ── Levels ───────────────────────────────────────────────────────────────────

export function stored_levels(database: SqlDatabase): Record<string, PolicyLevel> {
  const saved = read_setting(database, policy_setting);
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
  return Object.fromEntries(Object.entries(saved as Record<string, unknown>).filter((entry): entry is [string, PolicyLevel] => is_policy_level(entry[1])));
}

// The level kept under a key, the default until the user sets one.
export function level_of_key(database: SqlDatabase, key: string): PolicyLevel {
  return stored_levels(database)[key] ?? default_level;
}

// The level of a call made with these arguments by name: an entries change at the level of the entry's type, or the
// default when the entry it names is not found.
export function level_of(database: SqlDatabase, method: string, args: Record<string, unknown> = {}): PolicyLevel {
  if (!typed_calls.has(method)) return level_of_key(database, method);
  const type = type_of_write(database, method, args ?? {});
  return type === null ? default_level : level_of_key(database, typed_key(method, type));
}

// Who is there when a change is asked for: a conversation has the user in it; a background job has nobody.
export type Presence = "conversation" | "background";

export type Decision = { action: "refuse" } | { action: "propose"; reason: "level" | "outside content" } | { action: "run"; level: PolicyLevel };

// What to do with a change: a run that read outside content asks first for anything it would otherwise make itself.
export function decide(level: PolicyLevel, presence: Presence, has_outside_content: boolean): Decision {
  if (level === "restricted") return { action: "refuse" };
  if (level === "proposal") return { action: "propose", reason: "level" };
  if (level === "auto" && presence === "background") return { action: "propose", reason: "level" };
  if (has_outside_content) return { action: "propose", reason: "outside content" };
  return { action: "run", level };
}
