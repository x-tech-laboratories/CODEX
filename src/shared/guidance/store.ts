// Guidance: what the user wants the assistant to follow, kept as entries of type `guidance` and read here in one place.
// Each place is a target (Global, one node of the tree, linking, or one source app or tool plugin) and a kind
// (instruction or convention); its guidance is the bodies of the accepted guidance nodes in use for that target
// directly under that node, or for every other target directly under Global. set_guidance writes one place whole through the
// entries' own calls, so the user's edits are theirs and the assistant's are its own under the action policy at the
// entries' levels for guidance. Blueprints stay blueprints; the Guidance page lists them as the workflows.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, asc, eq, inArray } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { text } from "../api_schemas.ts";
import { blueprint_collector } from "../blueprints/model.ts";
import { blueprints_feature } from "../blueprints/store.ts";
import type { OpenedTool } from "../collectors/tool_plugins.ts";
import { open_tool_plugins } from "../collectors/tool_plugins.ts";
import { context_or_global, global_context_id } from "../contexts/model.ts";
import { tree_nodes } from "../contexts/tree.ts";
import { contexts_feature } from "../contexts/store.ts";
import { conversation_collector } from "../conversations/model.ts";
import { note_type, type EntryMakerInput, type EntryWriteCall } from "../entries/model.ts";
import { above } from "../entries/parents.ts";
import { as_entries } from "../entries/records.ts";
import { entries, entry_parents } from "../entries/schema.ts";
import { add_entry, change_entry, remove_entry } from "../entries/writing.ts";
import { define_feature, drizzle_of } from "../feature.ts";
import { finding_collector } from "../interests/model.ts";
import { fill, prompts } from "../prompts/prompts.ts";
import { screen_sourced, type Screen } from "../privacy/screen.ts";
import { tool_source_of, tool_source_prefix } from "../tools/model.ts";
import "./entry.ts";
import {
  checked_guidance_kind,
  general_target,
  guidance_kinds,
  guidance_parts,
  guidance_type,
  linking_target,
  longest_guidance,
  notes_target,
  parse_target,
  plugin_target,
  source_of_attribute,
  target_attribute,
  target_text,
  type GuidanceChange,
  type GuidanceEntry,
  type GuidanceEntryKind,
  type GuidanceOverview,
  type GuidanceTarget,
} from "./model.ts";

// ── Reading ──────────────────────────────────────────────────────────────────

// A guidance node in use with what it is, the parents it sits under (home and clones), and the sources it carries.
interface GuidanceRow {
  id: string;
  body: string;
  kind: GuidanceEntryKind;
  target: string;
  contexts: string[];
  sources: string[];
}

// Every accepted guidance node in use, oldest first, with the parents it sits under.
function guidance_rows(database: SqlDatabase): GuidanceRow[] {
  const db = drizzle_of(database);
  const found = as_entries(
    db
      .select()
      .from(entries)
      .where(and(eq(entries.type, guidance_type), eq(entries.status, "accepted"), eq(entries.retired_at, "")))
      .orderBy(asc(entries.created_at), asc(entries.id))
      .all(),
  );
  if (found.length === 0) return [];
  const parts = new Map<string, string[]>();
  for (const row of db
    .select()
    .from(entry_parents)
    .where(inArray(entry_parents.child_id, found.map((entry) => entry.id)))
    .all()) {
    parts.set(row.child_id, [...(parts.get(row.child_id) ?? []), row.parent_id]);
  }
  return found.map((entry) => ({
    id: entry.id,
    body: entry.body.trim(),
    kind: entry.attributes.kind === "convention" ? "convention" : "instruction",
    target: typeof entry.attributes.target === "string" ? entry.attributes.target : general_target,
    contexts: parts.get(entry.id) ?? [],
    sources: entry.sources,
  }));
}

// Whether a guidance node is given everywhere: directly under Global, or, as one not yet placed, under nothing.
function is_everywhere(row: GuidanceRow): boolean {
  return row.contexts.length === 0 || row.contexts.includes(global_context_id);
}

// The guidance nodes of one place and kind: a node's are directly under it, every other target's directly under Global.
function place_rows(rows: GuidanceRow[], target: GuidanceTarget, kind: GuidanceEntryKind): GuidanceRow[] {
  const attribute = target_attribute(target);
  return rows.filter((row) => row.kind === kind && row.target === attribute && (target.kind === "context" ? row.contexts.includes(target.id) : is_everywhere(row)));
}

function joined(rows: GuidanceRow[]): string {
  return rows
    .map((row) => row.body)
    .filter(Boolean)
    .join("\n\n");
}

// The node and every node above it by home rows up to Global, nearest last.
function contexts_up(database: SqlDatabase, context_id: string): string[] {
  const parent_of = new Map(drizzle_of(database).select({ id: tree_nodes.id, parent_id: tree_nodes.parent_id }).from(tree_nodes).all().map((row) => [row.id, row.parent_id]));
  const path: string[] = [];
  for (let at: string | null | undefined = context_id; at && parent_of.has(at) && !path.includes(at); at = parent_of.get(at)) path.unshift(at);
  return path;
}

// The guidance nodes that apply at a node: those directly under it or under any node above it, through home rows and
// clones alike, Global's included.
function applying_rows(database: SqlDatabase, context_id: string | null): GuidanceRow[] {
  const open = context_or_global(context_id);
  const up = new Set([open, ...above(database, open)]);
  return guidance_rows(database).filter((row) => row.contexts.length === 0 || row.contexts.some((id) => up.has(id)));
}

// The ids of the guidance entries that apply in a context, which its runs are given and so never recall.
export function applying_guidance_ids(database: SqlDatabase, context_id: string | null): Set<string> {
  return new Set(applying_rows(database, context_id).map((row) => row.id));
}

// Instructions and conventions of one target that apply in a context, each joined; empty for none.
export interface GuidanceTexts {
  instruction: string;
  convention: string;
}

function texts_of(rows: GuidanceRow[]): GuidanceTexts {
  return { instruction: joined(rows.filter((row) => row.kind === "instruction")), convention: joined(rows.filter((row) => row.kind === "convention")) };
}

// Screens guidance rows for a hosted engine when a screen is given, noting included/withheld sources.
function screened_rows(rows: GuidanceRow[], screen?: Screen, sources?: Set<string>): GuidanceRow[] {
  if (!screen) return rows;
  const screened = screen_sourced(screen, rows, (row) => row.sources, (row) => `entry:${row.id}`, () => "entry");
  if (sources) for (const source of screened.sources) sources.add(source);
  return screened.value;
}

// The general guidance a run in a context is given: what is given everywhere, and what the open context and those above
// it under Global add, the furthest first. Global open has only the first.
export function general_guidance_in(database: SqlDatabase, context_id: string | null, screen?: Screen, sources?: Set<string>): { everywhere: GuidanceTexts; context: GuidanceTexts } {
  const open = context_or_global(context_id);
  const rows = screened_rows(applying_rows(database, open).filter((row) => row.target === general_target), screen, sources);
  const up = contexts_up(database, open).filter((id) => id !== global_context_id);
  const rank = (row: GuidanceRow) => Math.max(...row.contexts.map((id) => up.indexOf(id)));
  const in_contexts = rows.filter((row) => !is_everywhere(row)).sort((first, second) => rank(first) - rank(second));
  return { everywhere: texts_of(rows.filter(is_everywhere)), context: texts_of(in_contexts) };
}

// Instructions, then the conventions under a line saying what they are, as one text; empty for none.
export function guidance_said(texts: GuidanceTexts): string {
  return [texts.instruction, texts.convention ? fill(prompts.guidance.conventions, { conventions: texts.convention }) : ""].filter(Boolean).join("\n\n");
}

// How the user wants information linked together and used where a run is, conventions after; empty for none.
export function linking_guidance_of(database: SqlDatabase, context_id: string | null = null, screen?: Screen, sources?: Set<string>): string {
  const rows = screened_rows(applying_rows(database, context_id).filter((row) => row.target === linking_target), screen, sources);
  return guidance_said(texts_of(rows));
}

// Each source's guidance where a run is, conventions after, by the source it is given under, leaving out those with none.
export function plugin_guidance_by_source(database: SqlDatabase, context_id: string | null = null, screen?: Screen, sources?: Set<string>): Record<string, string> {
  const by_source = new Map<string, GuidanceRow[]>();
  for (const row of screened_rows(applying_rows(database, context_id), screen, sources)) {
    const source = source_of_attribute(row.target);
    if (source) by_source.set(source, [...(by_source.get(source) ?? []), row]);
  }
  return Object.fromEntries([...by_source].map(([source, rows]) => [source, guidance_said(texts_of(rows))]).filter(([, said]) => said !== ""));
}

// The tools given, each with the user's guidance for its plugin where a run is.
export function with_user_guidance(database: SqlDatabase, tools: OpenedTool[], context_id: string | null = null, screen?: Screen, sources?: Set<string>): OpenedTool[] {
  const by_source = plugin_guidance_by_source(database, context_id, screen, sources);
  return tools.map((tool) => {
    const said = by_source[tool_source_of(tool.key)];
    return said ? { ...tool, user_guidance: said } : tool;
  });
}

function context_name(database: SqlDatabase, id: string): { name: string; type: string } | undefined {
  return drizzle_of(database).select({ name: tree_nodes.name, type: tree_nodes.type }).from(tree_nodes).where(eq(tree_nodes.id, id)).get();
}

// The place's name in words, as the page and a proposal show it.
function label_of(database: SqlDatabase, target: GuidanceTarget, kind: GuidanceEntryKind): string {
  const what = kind === "convention" ? "Conventions" : "Guidance";
  if (target.kind === "global") return `${what} everywhere`;
  if (target.kind === "context") {
    const node = context_name(database, target.id);
    if (node === undefined) throw new Error(`There is no node ${target.id} in the tree; list_guidance lists the notes guidance is given at.`);
    return `${what} in the ${node.type} “${node.name}”`;
  }
  if (target.kind === "linking") return kind === "convention" ? "Conventions for linking information together" : "How information is linked together and used";
  return `${what} for ${target.id}`;
}

// The place's label, its text as kept now and the entries holding it; throws for a context that does not exist.
export function current_guidance(database: SqlDatabase, target: GuidanceTarget, kind: GuidanceEntryKind = "instruction", rows: GuidanceRow[] = guidance_rows(database)): { label: string; text: string; entry_ids: string[] } {
  const label = label_of(database, target, kind);
  const held = place_rows(rows, target, kind);
  return { label, text: joined(held), entry_ids: held.map((row) => row.id) };
}

function piece(database: SqlDatabase, target: GuidanceTarget, kind: GuidanceEntryKind, rows: GuidanceRow[], extra: Partial<GuidanceEntry> = {}): GuidanceEntry {
  const now = current_guidance(database, target, kind, rows);
  return { target: target_text(target), kind: target.kind, guidance_kind: kind, label: extra.label ?? now.label, text: now.text, entry_ids: now.entry_ids, ...extra };
}

// The notes of the tree, the places guidance is given at as contexts were, in tree order, each under its parent, with
// how deep it sits; Global left out.
function contexts_in_tree(database: SqlDatabase): { id: string; parent_id: string | null; name: string; depth: number; is_archived: boolean }[] {
  const rows = drizzle_of(database)
    .select({ id: tree_nodes.id, parent_id: tree_nodes.parent_id, name: tree_nodes.name, is_archived: tree_nodes.is_archived })
    .from(tree_nodes)
    .where(eq(tree_nodes.type, note_type))
    .orderBy(asc(tree_nodes.position), asc(tree_nodes.name))
    .all();
  const children = new Map<string, typeof rows>();
  for (const row of rows) {
    if (row.id === global_context_id) continue;
    const parent = row.parent_id ?? global_context_id;
    children.set(parent, [...(children.get(parent) ?? []), row]);
  }
  const ordered: { id: string; parent_id: string | null; name: string; depth: number; is_archived: boolean }[] = [];
  const seen = new Set<string>();
  const walk = (parent: string, depth: number) => {
    for (const row of children.get(parent) ?? []) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      ordered.push({ id: row.id, parent_id: row.parent_id, name: row.name, depth, is_archived: row.is_archived === 1 });
      walk(row.id, depth + 1);
    }
  };
  walk(global_context_id, 0);
  // A context whose parent is gone still shows, at the top.
  for (const row of rows) if (row.id !== global_context_id && !seen.has(row.id)) ordered.push({ id: row.id, parent_id: row.parent_id, name: row.name, depth: 0, is_archived: row.is_archived === 1 });
  return ordered;
}

// CODEX's own collectors, which are not source apps and take no guidance.
const own_collectors: ReadonlySet<string> = new Set([conversation_collector, blueprint_collector, finding_collector]);

// Every source app that can be read and every tool plugin running, by the source their guidance is given under, then
// any source no longer running that still has guidance; each with its label and whether it is a tool plugin.
async function sources_of(database: SqlDatabase, rows: GuidanceRow[]): Promise<{ source: string; label: string; is_tool_plugin: boolean }[]> {
  const collectors = (await contexts_feature.methods.list_collectors(database)).filter((each) => !own_collectors.has(each.id) && (each.can_search || each.can_refresh || each.can_follow));
  const plugins = await open_tool_plugins(database);
  const listed = [
    ...collectors.map((each) => ({ source: each.id, label: each.label, is_tool_plugin: false })),
    ...plugins.map((each) => ({ source: tool_source_of(each.key), label: each.label, is_tool_plugin: true })),
  ];
  const known = new Set(listed.map((each) => each.source));
  for (const row of rows) {
    const source = source_of_attribute(row.target);
    if (source && is_everywhere(row) && !known.has(source)) {
      known.add(source);
      listed.push({ source, label: source, is_tool_plugin: source.startsWith(tool_source_prefix) });
    }
  }
  return listed;
}

// Every place's guidance in one place, each by the target set_guidance takes.
async function list_guidance(database: SqlDatabase): Promise<GuidanceOverview> {
  const rows = guidance_rows(database);
  const of = (target: GuidanceTarget, kind: GuidanceEntryKind, extra: Partial<GuidanceEntry> = {}) => piece(database, target, kind, rows, extra);
  const tree = contexts_in_tree(database);
  const sources = await sources_of(database, rows);
  const context_extra = (each: (typeof tree)[number]) => ({ parent_id: each.parent_id, depth: each.depth, is_archived: each.is_archived });
  const conventions = [
    of({ kind: "global", id: "" }, "convention"),
    ...tree.map((each) => of({ kind: "context", id: each.id }, "convention", { ...context_extra(each), label: each.name })),
    of({ kind: "linking", id: "" }, "convention"),
    ...sources.map((each) => of({ kind: "plugin", id: each.source }, "convention", { label: each.label, is_tool_plugin: each.is_tool_plugin })),
  ].filter((each, at) => at === 0 || each.text !== "");
  const workflows = blueprints_feature.methods
    .list_blueprints(database)
    .filter((each) => each.status !== "proposed")
    .map((each) => ({ id: each.id, title: each.title, applies_when: each.applies_when, status: each.status }));
  return {
    global: of({ kind: "global", id: "" }, "instruction"),
    contexts: tree.map((each) => of({ kind: "context", id: each.id }, "instruction", { ...context_extra(each), label: each.name })),
    linking: of({ kind: "linking", id: "" }, "instruction"),
    plugins: sources.map((each) => of({ kind: "plugin", id: each.source }, "instruction", { label: each.label, is_tool_plugin: each.is_tool_plugin })),
    conventions,
    workflows,
  };
}

function checked_target(target: unknown): GuidanceTarget {
  const parsed = parse_target(target);
  if (!parsed) throw new Error("Name the guidance as global, linking, context:<id> or plugin:<source>, from list_guidance.");
  return parsed;
}

// One place's guidance whole.
async function get_guidance(database: SqlDatabase, target: string, kind?: string | null): Promise<GuidanceEntry> {
  const parsed = checked_target(target);
  const guidance_kind = checked_guidance_kind(kind);
  const rows = guidance_rows(database);
  if (parsed.kind === "plugin") {
    const found = (await sources_of(database, rows)).find((each) => each.source === parsed.id);
    if (!found) throw new Error(`There is no source app or tool plugin ${parsed.id}; list_guidance lists them.`);
    return piece(database, parsed, guidance_kind, rows, { label: guidance_kind === "convention" ? `Conventions for ${found.label}` : `Guidance for ${found.label}`, is_tool_plugin: found.is_tool_plugin });
  }
  return piece(database, parsed, guidance_kind, rows);
}

// ── Writing ──────────────────────────────────────────────────────────────────

function checked_text(guidance: unknown): string {
  if (typeof guidance !== "string") throw new Error("Give the guidance as text.");
  const trimmed = guidance.trim();
  if (trimmed.length > longest_guidance) throw new Error(`Guidance may be at most ${longest_guidance.toLocaleString("en")} characters.`);
  return trimmed;
}

// The title a new entry of the place takes: its label, numbered after the first, and never one a guidance entry of any
// status already has.
function free_title(database: SqlDatabase, label: string, part: number): string {
  const taken = new Set(drizzle_of(database).select({ title: entries.title }).from(entries).where(eq(entries.type, guidance_type)).all().map((row) => row.title.trim().toLowerCase()));
  for (let number = part; ; number++) {
    const title = number === 1 ? label : `${label} (${number})`;
    if (!taken.has(title.toLowerCase())) return title;
  }
}

// What writing the text to the place takes: each part changing an entry it holds, the parts left over added, and the
// entries left over removed.
function plan_of(database: SqlDatabase, target: GuidanceTarget, kind: GuidanceEntryKind, text: string): { held: GuidanceRow[]; parts: string[] } {
  return { held: place_rows(guidance_rows(database), target, kind), parts: text ? guidance_parts(text) : [] };
}

// Writes the place whole through the entries' calls, as the caller in hand: its entries take the parts in order, new
// ones are added under the place's node, and those left over are removed, which History keeps.
function write_place(database: SqlDatabase, target: GuidanceTarget, kind: GuidanceEntryKind, text: string, maker?: EntryMakerInput): void {
  const { held, parts } = plan_of(database, target, kind, text);
  const label = label_of(database, target, kind);
  const context = target.kind === "context" ? target.id : global_context_id;
  parts.forEach((part, at) => {
    const row = held[at];
    if (row) {
      if (row.body !== part) change_entry(database, row.id, { body: part }, maker);
      return;
    }
    add_entry(database, guidance_type, free_title(database, label, at + 1), part, { kind, target: target_attribute(target) }, null, context, maker);
  });
  for (const row of held.slice(parts.length)) remove_entry(database, row.id);
}

// The entries' changes writing a place would make, so the action policy gives the call the levels of those changes for
// guidance; every change it could make when the place cannot be read.
export function guidance_writes(database: SqlDatabase, method: string, args: Record<string, unknown>): EntryWriteCall[] {
  const all: EntryWriteCall[] = ["add_entry", "change_entry", "remove_entry"];
  try {
    const target = method === "set_context_notes" ? checked_target(notes_target(String(args.id ?? ""))) : method === "set_plugin_guidance" ? checked_target(plugin_target(String(args.source ?? ""))) : checked_target(args.target);
    const kind = checked_guidance_kind(args.kind);
    const said = checked_text(method === "set_context_notes" ? args.notes : args.guidance);
    label_of(database, target, kind);
    const { held, parts } = plan_of(database, target, kind, said);
    const calls: EntryWriteCall[] = [];
    if (parts.length > held.length) calls.push("add_entry");
    if (parts.some((part, at) => held[at] && held[at].body !== part)) calls.push("change_entry");
    if (held.length > parts.length) calls.push("remove_entry");
    return calls.length > 0 ? calls : ["change_entry"];
  } catch {
    return all;
  }
}

// Replaces one place's guidance of a kind; empty text takes it away. A source must be one running now or one that has
// guidance already.
async function set_guidance(database: SqlDatabase, target: string, guidance: string, _reason?: string, kind?: string | null, maker?: EntryMakerInput): Promise<GuidanceChange> {
  const parsed = checked_target(target);
  const guidance_kind = checked_guidance_kind(kind);
  const after = checked_text(guidance);
  if (parsed.kind === "plugin") await get_guidance(database, target_text(parsed));
  const { label, text: before } = current_guidance(database, parsed, guidance_kind);
  if (before === after) throw new Error("That is the guidance as it already reads; nothing would change.");
  write_place(database, parsed, guidance_kind, after, maker);
  return { target: target_text(parsed), guidance_kind, label, before, after, message: after ? `Saved: ${label}.` : `Cleared: ${label}.` };
}

// A context's guidance, as a context's page and the assistant wrote its notes before guidance was entries.
function set_context_notes(database: SqlDatabase, id: string, notes: string, maker?: EntryMakerInput): void {
  const target = checked_target(notes_target(String(id ?? "")));
  const said = checked_text(String(notes ?? ""));
  if (current_guidance(database, target).text !== said) write_place(database, target, "instruction", said, maker);
}

// One source's guidance, whether or not it is running.
function set_plugin_guidance(database: SqlDatabase, source: string, guidance: string): void {
  if (typeof source !== "string" || !source.trim()) throw new Error("Name the source by a collector's id, such as x-tasks, or a tool plugin's, such as tool:codex.web/web.");
  const target: GuidanceTarget = { kind: "plugin", id: source.trim() };
  const said = checked_text(guidance);
  if (current_guidance(database, target).text !== said) write_place(database, target, "instruction", said);
}

// ── Feature ──────────────────────────────────────────────────────────────────

const target_schema = text(
  "Where the guidance is given: global (in every conversation), context:<id> (in that context's conversations and those beneath it), linking (how information is linked together and used, given to the graph's specialist) or plugin:<source> (how one source app or tool plugin works and is to be used, given to its specialist), from list_guidance.",
);

const kind_schema = {
  type: ["string", "null"],
  enum: [...guidance_kinds, null],
  description: "instruction (how the assistant should work; the default) or convention (how things are named, formatted and organised, which the user follows too).",
} as const;

export const guidance_feature = define_feature({
  id: "guidance",
  migrations: [],
  tables: [],
  methods: { list_guidance, get_guidance, set_guidance, set_context_notes, set_plugin_guidance },
  api: {
    list_guidance: {
      description:
        "Lists every place the user's guidance for the assistant is given, each by the target set_guidance takes, with its text: everywhere (global); each context, in tree order; how information is linked together and used; each source app and tool plugin, those with none yet included; the conventions the user keeps, everywhere and wherever there are some; and the blueprints, workflows step by step, by title and when each applies. Guidance is kept as entries of type guidance.",
      params: [],
    },
    get_guidance: {
      description: "Gets one place's guidance whole, by its target (global, linking, context:<id> or plugin:<source>) and kind, with the guidance entries holding it.",
      params: [
        { name: "target", schema: target_schema },
        { name: "kind", schema: kind_schema, optional: true },
      ],
    },
    set_guidance: {
      page_only: true,
      description:
        "Replaces one place's guidance of a kind with new text in Markdown, kept as entries of type guidance part_of the place's context; empty text takes it away. The assistant's change waits for the user's approval unless the levels for adding, changing and removing guidance entries allow it. Only the user at CODEX's own page or the assistant under the action policy can call this; tokens and MCP clients are refused.",
      params: [
        { name: "target", schema: target_schema },
        { name: "guidance", schema: text(`The whole new guidance in Markdown, at most ${longest_guidance} characters; empty to take it away.`) },
        { name: "reason", schema: text("Why it should change, in a sentence, such as what the user said; shown to the user deciding."), optional: true },
        { name: "kind", schema: kind_schema, optional: true },
      ],
    },
    set_context_notes: {
      page_only: true,
      description:
        "Replaces a context's guidance (its instructions, once called its notes) with new text in Markdown, as set_guidance does with target context:<id>; empty text takes it away. get_guidance reads it. Only the user at CODEX's own page or the assistant under the action policy can call this; tokens and MCP clients are refused.",
      params: [
        { name: "id", schema: text('The context\'s id, from list_contexts; "global" for guidance given everywhere.') },
        { name: "notes", schema: text(`The guidance in Markdown, at most ${longest_guidance} characters.`) },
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
});
