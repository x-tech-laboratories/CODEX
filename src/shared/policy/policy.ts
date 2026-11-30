// Which of CODEX's calls an engine is offered, which of them change something, the level each change has, and when a
// run that read other apps' text has to ask first whatever the level.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { MethodSpec } from "@x-tech-laboratories/x-app/api_spec";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { blueprints_feature } from "../blueprints/store.ts";
import { contexts_feature } from "../contexts/store.ts";
import { entry_write_calls, renamed_entry_types } from "../entries/model.ts";
import { entries_feature } from "../entries/store.ts";
import { entry_types, takes_type } from "../entries/types.ts";
import { type_of_write } from "../entries/writing.ts";
import { jobs_feature } from "../jobs/store.ts";
import { guidance_feature, guidance_writes } from "../guidance/store.ts";
import { guidance_type } from "../guidance/model.ts";
import { interests_feature } from "../interests/store.ts";
import { search_feature } from "../search/store.ts";
import { is_read_only } from "../page_api.ts";
import { read_setting } from "../settings.ts";
import { default_level, is_policy_level, policy_levels, type PolicyLevel } from "./model.ts";

// ── Calls offered ────────────────────────────────────────────────────────────

// The setting holding each changing call's level, by call name.
export const policy_setting = "action_policy";

// Contexts calls left out: moving data in or out whole, and how a page lays its cards out.
const not_offered = new Set(["export_contexts", "import_contexts", "set_context_view", "set_card_places"]);

// The blueprints' and the interests' calls that only propose: what they make waits for the user, so they run without
// approval and are not changes under the policy.
export const proposing_calls: ReadonlySet<string> = new Set(["propose_blueprint", "propose_blueprint_change", "propose_interest"]);

// Entries calls never offered to an engine: deciding proposals and removing a link, which only the user and programs do,
// and the log of decisions.
const entries_not_offered = new Set(["accept_entry_proposals", "reject_entry_proposals", "remove_entry_link", "list_entry_decision_counts"]);

// Only the contexts, items, collectors and feeds calls, the search, the blueprints' reads, the three proposing calls,
// listing the interests, listing, adding, changing and removing the assistant's own jobs, reading and changing the
// user's guidance, and reading and writing the entries, entities and their links among them, under this policy; never
// accounts, settings, plugins, sync, backups, History, the conversations, this policy, any other change to a blueprint,
// or deciding the entries' proposals.
export const offered_api: Record<string, MethodSpec> = {
  ...Object.fromEntries(Object.entries(contexts_feature.api as Record<string, MethodSpec>).filter(([name]) => !not_offered.has(name))),
  search_index: search_feature.api.search_index as MethodSpec,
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
  set_context_notes: guidance_feature.api.set_context_notes as MethodSpec,
  ...Object.fromEntries(Object.entries(entries_feature.api as Record<string, MethodSpec>).filter(([name]) => !entries_not_offered.has(name))),
};

// The spec of a call a proposal may be for: one an engine is offered.
export function proposable_spec(method: string): MethodSpec | undefined {
  return offered_api[method];
}

// The core set offered to a model with a small window, each briefly described: the reads, searching and reading the
// source apps and adding what is found to a context, the most-used changes, finding, reading, adding and linking entries,
// reading one blueprint whole and the two blueprint proposing calls, so a small model can save and amend what the user
// teaches it, and saving guidance; recall lists the rest.
export const core_tools: Record<string, string> = {
  list_contexts: "Lists the contexts as a tree, with their ids.",
  get_context: "Gets one context and the items it holds.",
  get_item: "Gets one item and the contexts holding it.",
  search_index: "Searches items, contexts and messages by their words and meaning.",
  search_collector: "Searches a source app, such as Trilium, for items not yet kept.",
  get_source_item: "Reads one item from a source app by its id there.",
  add_item: "Puts an item found in a source app into contexts.",
  add_context: "Adds a context; parent_id null puts it directly under Global.",
  rename_context: "Renames a context.",
  set_context_notes: "Sets a context's guidance, in Markdown; get_guidance reads it.",
  set_item_note: "Sets the note on why an item is in a context.",
  move_item: "Moves an item from one context to another.",
  add_item_to_contexts: "Puts a kept item in more contexts.",
  remove_item: "Takes an item out of a context; it stays in its own app.",
  search_entries: "Finds what you remember, entities among it, by words in its title or body.",
  get_entry: "Gets one entry with its links and the items it references.",
  add_entry: "Adds an entry, such as a note or an entity; one already known is given back.",
  link_entries: "Links two entries, such as a note to the entity it is about.",
  unlink_entries: "Ends a link between entries that stopped being true.",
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
  return Object.keys(offered_api).filter((method) => !is_read_only(method) && !proposing_calls.has(method));
}

// The entries' changes, each with a level per entry type rather than one of its own.
export const typed_calls: ReadonlySet<string> = new Set(entry_write_calls);

// Calls that write guidance entries through the guidance feature, which have no level of their own: each takes the
// strictest of the entries' levels for guidance over the changes it would make.
export const guidance_calls: ReadonlySet<string> = new Set(["set_guidance", "set_context_notes"]);

// Changes an engine's run passes its maker to, as the proposing calls get theirs: the engine, the model and the sources
// the run had read, which what it writes carries.
export const sourced_calls: ReadonlySet<string> = new Set(["add_entry", "change_entry", "link_entries", "add_entry_reference", ...guidance_calls]);

// The key a level is kept under: the call's name, or for an entries change the call and the entry type, such as
// "add_entry:note".
export function typed_key(method: string, type: string): string {
  return `${method}:${type}`;
}

// Every call with a level: those an engine is offered, an entries change once per registered type that the call takes;
// the guidance calls have the entries' levels instead.
export function leveled_calls(): string[] {
  const types = entry_types().map((type) => type.name);
  return changing_calls().filter((method) => !guidance_calls.has(method)).flatMap((method) => (typed_calls.has(method) ? types.filter((type) => takes_type(method, type)).map((type) => typed_key(method, type)) : [method]));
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

// The levels the user set, by key; a level kept under a renamed entry type's old name, such as one a device not yet
// updated wrote, is read under the name the type became unless that name has a level of its own.
export function stored_levels(database: SqlDatabase): Record<string, PolicyLevel> {
  const saved = read_setting(database, policy_setting);
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
  const levels = Object.entries(saved as Record<string, unknown>).filter((entry): entry is [string, PolicyLevel] => is_policy_level(entry[1]));
  const current = new Map(levels.map(([key, level]) => [current_key(key), level] as const));
  for (const [key, level] of levels) if (current_key(key) === key) current.set(key, level);
  return Object.fromEntries(current);
}

// A level's key with a renamed entry type's old name given as the name it became, such as "add_entry:memory" as
// "add_entry:note".
export function current_key(key: string): string {
  const { method, type } = split_key(key);
  return type !== null && Object.hasOwn(renamed_entry_types, type) ? typed_key(method, renamed_entry_types[type]!) : key;
}

// The level kept under a key, the default until the user sets one.
export function level_of_key(database: SqlDatabase, key: string): PolicyLevel {
  return stored_levels(database)[key] ?? default_level;
}

// The level of a call made with these arguments by name: an entries change at the level of the entry's type, or the
// default when the entry it names is not found.
export function level_of(database: SqlDatabase, method: string, args: Record<string, unknown> = {}): PolicyLevel {
  if (guidance_calls.has(method)) {
    const levels = guidance_writes(database, method, args ?? {}).map((call) => level_of_key(database, typed_key(call, guidance_type)));
    return policy_levels.find((level) => levels.includes(level)) ?? default_level;
  }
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
