// Guidance: what the user writes about how the assistant should work, kept where it takes effect and read here in one
// place. Global's notes and each context's notes stay on their contexts; each tool plugin's or source app's guidance,
// which its specialist is given whole and the run asking it shortened, stays in the plugin_guidance setting; how
// information is linked together and used is the linking_guidance setting, which the graph's specialist and Suggest
// links are given whole and the run shortened; blueprints stay blueprints. set_guidance writes the same fields, so the
// Guidance page, a context's page and Plugins are portals into one store, and the assistant changes any of them as a
// change under the action policy.

// ── Imports ──────────────────────────────────────────────────────────────────

import { asc, eq } from "@x-tech-laboratories/x-app/drizzle";
import { settings_of } from "@x-tech-laboratories/x-app/settings";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { text } from "../api_schemas.ts";
import { blueprint_collector } from "../blueprints/model.ts";
import { blueprints_feature } from "../blueprints/store.ts";
import { open_tool_plugins } from "../collectors/tool_plugins.ts";
import { global_context_id } from "../contexts/model.ts";
import { contexts } from "../contexts/schema.ts";
import { contexts_feature } from "../contexts/store.ts";
import { conversation_collector } from "../conversations/model.ts";
import { define_feature, drizzle_of } from "../feature.ts";
import { finding_collector } from "../interests/model.ts";
import { read_setting, write_setting } from "../settings.ts";
import { tool_source_of, tool_source_prefix } from "../tools/model.ts";
import {
  guidance_by_source,
  guidance_setting,
  linking_in,
  linking_setting,
  longest_guidance,
  parse_target,
  target_text,
  type GuidanceChange,
  type GuidanceEntry,
  type GuidanceOverview,
  type GuidanceTarget,
} from "./model.ts";

// ── Reading ──────────────────────────────────────────────────────────────────

export function stored_guidance(database: SqlDatabase): Record<string, string> {
  return guidance_by_source(read_setting(database, guidance_setting));
}

export function user_guidance_of(database: SqlDatabase, source: string): string {
  return stored_guidance(database)[source] ?? "";
}

// How the user wants information linked together and used; empty for none.
export function linking_guidance_of(database: SqlDatabase): string {
  return linking_in(read_setting(database, linking_setting));
}

function context_notes(database: SqlDatabase, id: string): { name: string; notes: string } | undefined {
  return drizzle_of(database).select({ name: contexts.name, notes: contexts.notes }).from(contexts).where(eq(contexts.id, id)).get();
}

// The target's label and text as kept now; throws for a context that does not exist.
export function current_guidance(database: SqlDatabase, target: GuidanceTarget): { label: string; text: string } {
  if (target.kind === "global" || target.kind === "context") {
    const id = target.kind === "global" ? global_context_id : target.id;
    const found = context_notes(database, id);
    if (!found) throw new Error(`There is no context ${id}; list_guidance lists them.`);
    return { label: target.kind === "global" ? `${found.name}'s notes (everywhere)` : `The notes of the context “${found.name}”`, text: found.notes.trim() };
  }
  if (target.kind === "linking") return { label: "How information is linked together and used", text: linking_guidance_of(database) };
  return { label: `Guidance for ${target.id}`, text: user_guidance_of(database, target.id) };
}

// The contexts in tree order, each under its parent, with how deep it sits; Global left out.
function contexts_in_tree(database: SqlDatabase): GuidanceEntry[] {
  const rows = drizzle_of(database)
    .select({ id: contexts.id, parent_id: contexts.parent_id, name: contexts.name, notes: contexts.notes, is_archived: contexts.is_archived })
    .from(contexts)
    .orderBy(asc(contexts.position), asc(contexts.name))
    .all();
  const children = new Map<string, typeof rows>();
  for (const row of rows) {
    const parent = row.parent_id ?? global_context_id;
    if (row.id === global_context_id) continue;
    children.set(parent, [...(children.get(parent) ?? []), row]);
  }
  const ordered: GuidanceEntry[] = [];
  const seen = new Set<string>();
  const walk = (parent: string, depth: number) => {
    for (const row of children.get(parent) ?? []) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      ordered.push({ target: `context:${row.id}`, kind: "context", label: row.name, text: row.notes.trim(), parent_id: row.parent_id, depth, is_archived: row.is_archived === 1 });
      walk(row.id, depth + 1);
    }
  };
  walk(global_context_id, 0);
  // A context whose parent is gone still shows, at the top.
  for (const row of rows) if (row.id !== global_context_id && !seen.has(row.id)) ordered.push({ target: `context:${row.id}`, kind: "context", label: row.name, text: row.notes.trim(), parent_id: row.parent_id, depth: 0, is_archived: row.is_archived === 1 });
  return ordered;
}

// CODEX's own collectors, which are not source apps and take no guidance.
const own_collectors: ReadonlySet<string> = new Set([conversation_collector, blueprint_collector, finding_collector]);

// Every source app that can be read and every tool plugin running, by the source their guidance is kept under, then
// any source no longer running that still has guidance.
async function plugin_entries(database: SqlDatabase): Promise<GuidanceEntry[]> {
  const stored = stored_guidance(database);
  const collectors = (await contexts_feature.methods.list_collectors(database)).filter((each) => !own_collectors.has(each.id) && (each.can_search || each.can_refresh || each.can_follow));
  const plugins = await open_tool_plugins(database);
  const entries: GuidanceEntry[] = [
    ...collectors.map((each): GuidanceEntry => ({ target: `plugin:${each.id}`, kind: "plugin", label: each.label, text: stored[each.id] ?? "", is_tool_plugin: false })),
    ...plugins.map((each): GuidanceEntry => ({ target: `plugin:${tool_source_of(each.key)}`, kind: "plugin", label: each.label, text: stored[tool_source_of(each.key)] ?? "", is_tool_plugin: true })),
  ];
  const known = new Set(entries.map((entry) => entry.target));
  for (const [source, said] of Object.entries(stored)) {
    if (!known.has(`plugin:${source}`)) entries.push({ target: `plugin:${source}`, kind: "plugin", label: source, text: said, is_tool_plugin: source.startsWith(tool_source_prefix) });
  }
  return entries;
}

// Every piece of guidance in one place, each by the target set_guidance takes.
async function list_guidance(database: SqlDatabase): Promise<GuidanceOverview> {
  const global = current_guidance(database, { kind: "global", id: "" });
  const linking = current_guidance(database, { kind: "linking", id: "" });
  const workflows = blueprints_feature.methods
    .list_blueprints(database)
    .filter((each) => each.status !== "proposed")
    .map((each) => ({ id: each.id, title: each.title, applies_when: each.applies_when, status: each.status }));
  return {
    global: { target: "global", kind: "global", label: global.label, text: global.text },
    contexts: contexts_in_tree(database),
    linking: { target: "linking", kind: "linking", label: linking.label, text: linking.text },
    plugins: await plugin_entries(database),
    workflows,
  };
}

function checked_target(target: unknown): GuidanceTarget {
  const parsed = parse_target(target);
  if (!parsed) throw new Error("Name the guidance as global, linking, context:<id> or plugin:<source>, from list_guidance.");
  return parsed;
}

// One piece of guidance whole.
async function get_guidance(database: SqlDatabase, target: string): Promise<GuidanceEntry> {
  const parsed = checked_target(target);
  if (parsed.kind === "plugin") {
    const found = (await plugin_entries(database)).find((entry) => entry.target === target_text(parsed));
    if (!found) throw new Error(`There is no source app or tool plugin ${parsed.id}; list_guidance lists them.`);
    return found;
  }
  const current = current_guidance(database, parsed);
  return { target: target_text(parsed), kind: parsed.kind, label: current.label, text: current.text };
}

// ── Writing ──────────────────────────────────────────────────────────────────

function checked_text(guidance: unknown): string {
  if (typeof guidance !== "string") throw new Error("Give the guidance as text.");
  const trimmed = guidance.trim();
  if (trimmed.length > longest_guidance) throw new Error(`Guidance may be at most ${longest_guidance.toLocaleString("en")} characters.`);
  return trimmed;
}

// Keeps the user's guidance for one source; empty text takes it away.
function write_plugin_guidance(database: SqlDatabase, source: string, trimmed: string): void {
  const kept = stored_guidance(database);
  if (trimmed) kept[source] = trimmed;
  else delete kept[source];
  write_setting(database, guidance_setting, kept);
}

function set_plugin_guidance(database: SqlDatabase, source: string, guidance: string): void {
  if (typeof source !== "string" || !source.trim()) throw new Error("Name the source by a collector's id, such as x-tasks, or a tool plugin's, such as tool:codex.web/web.");
  write_plugin_guidance(database, source, checked_text(guidance));
}

// Replaces one piece of guidance, writing the field it is kept in; empty text takes it away. A source must be one
// running now or one that has guidance already.
async function set_guidance(database: SqlDatabase, target: string, guidance: string, _reason?: string): Promise<GuidanceChange> {
  const parsed = checked_target(target);
  const after = checked_text(guidance);
  if (parsed.kind === "plugin") await get_guidance(database, target_text(parsed));
  const { label, text: before } = current_guidance(database, parsed);
  if (before === after) throw new Error("That is the guidance as it already reads; nothing would change.");
  if (parsed.kind === "global" || parsed.kind === "context") contexts_feature.methods.set_context_notes(database, parsed.kind === "global" ? global_context_id : parsed.id, after);
  else if (parsed.kind === "linking") write_setting(database, linking_setting, after);
  else write_plugin_guidance(database, parsed.id, after);
  return { target: target_text(parsed), label, before, after, message: after ? `Saved: ${label}.` : `Cleared: ${label}.` };
}

// ── Feature ──────────────────────────────────────────────────────────────────

const target_schema = text(
  "Where the guidance is kept: global (Global's notes, given in every conversation), context:<id> (a context's notes, given in its conversations), linking (how information is linked together and used, given to the graph and Suggest links) or plugin:<source> (how one source app or tool plugin works and is to be used, given to its specialist), from list_guidance.",
);

export const guidance_feature = define_feature({
  id: "guidance",
  migrations: [],
  tables: [],
  methods: { list_guidance, get_guidance, set_guidance, set_plugin_guidance },
  api: {
    list_guidance: {
      description:
        "Lists every piece of the user's guidance for the assistant in one place, each by the target set_guidance takes: Global's notes, given in every conversation; each context's notes, in tree order; how information is linked together and used; each source app's and tool plugin's guidance, those with none yet included; and the blueprints, workflows step by step, by title and when each applies.",
      params: [],
    },
    get_guidance: {
      description: "Gets one piece of the user's guidance whole, by its target: global, linking, context:<id> or plugin:<source>.",
      params: [{ name: "target", schema: target_schema }],
    },
    set_guidance: {
      page_only: true,
      description:
        "Replaces one piece of the user's guidance with new text in Markdown, writing the same field a context's page or Plugins edits; empty text takes it away. The assistant's change waits for the user's approval unless its level allows it. Only the user at CODEX's own page or the assistant under the action policy can call this; tokens and MCP clients are refused.",
      params: [
        { name: "target", schema: target_schema },
        { name: "guidance", schema: text(`The whole new guidance in Markdown, at most ${longest_guidance} characters; empty to take it away.`) },
        { name: "reason", schema: text("Why it should change, in a sentence, such as what the user said; shown to the user deciding."), optional: true },
      ],
    },
    set_plugin_guidance: {
      page_only: true,
      description:
        "Keeps the user's guidance, in Markdown, on how one tool plugin or source app works, which the assistant's specialist for it is given whole and the conversation shortened; empty text takes it away. Only the user at CODEX's own page can call this; tokens and MCP clients are refused.",
      params: [
        { name: "source", schema: text("A collector's id, such as x-tasks from list_collectors, or tool: and a tool plugin's key, such as tool:codex.web/web from list_plugin_tools.") },
        { name: "guidance", schema: text(`The guidance in Markdown, at most ${longest_guidance} characters; empty to take it away.`) },
      ],
    },
  },
  settings: settings_of({ [guidance_setting]: {}, [linking_setting]: "" }, { user_only: true }),
});
