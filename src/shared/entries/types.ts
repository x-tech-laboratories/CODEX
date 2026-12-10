// The entry types: each feature registers its own with a name, what it is for and the shape of its attributes, so a
// new type never needs this feature edited. The action policy keeps a level per type for each change, every one
// starting at its default.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";
import { z } from "zod";

import { attribute_groups, current_type_name, field_key, field_kinds, field_type, group_of, item_type, note_type, type EntryTypeInfo } from "./model.ts";

// ── Types ────────────────────────────────────────────────────────────────────

// A node as a generic call is about to write it.
export interface NodeDraft {
  title: string;
  body: string;
  attributes: Record<string, unknown>;
}

export interface EntryType {
  // Lower-case words joined by underscores, such as "note" or "blueprint".
  name: string;
  description: string;
  // The shape of the type's attributes; an entry's attributes are checked against it when added and changed.
  attributes: z.ZodType<Record<string, unknown>>;
  // Checks and shapes a node of the type after its attributes are checked and before a generic call writes it, given
  // the node it replaces when changed, such as a job's instruction kept as its body.
  prepare?: (database: SqlDatabase, draft: NodeDraft, before: { id: string } | null) => NodeDraft;
  // Clears what the type keeps beside the node, such as a job's queued events, as the node is removed.
  removed?: (database: SqlDatabase, id: string) => void;
  // For a type whose entries are known by more than their title, such as an entity by its kind and other names: the
  // group an entry is compared within and the names it goes by. Two entries of one group sharing a name are the same
  // thing, so adding a second gives back the first to an engine or a program. Without it, the group is the type and
  // the only name the title.
  identity?: (entry: { title: string; attributes: Record<string, unknown> }) => { group: string; names: string[] };
}

// The group an entry is compared within and its names, folded as titles are compared.
export function identity_of(type: EntryType, entry: { title: string; attributes: Record<string, unknown> }): { group: string; names: string[] } {
  const found = type.identity?.(entry) ?? { group: "", names: [entry.title] };
  return { group: found.group, names: [...new Set(found.names.map((name) => name.replace(/\s+/g, " ").trim().toLowerCase()).filter(Boolean))] };
}

const registered = new Map<string, EntryType>();

// The types without a group of their own: a note carries none, a container its bindings and an item its app pointer.
const marked_types: readonly string[] = ["note", "container", "item"];

// Adds a type; registering the same name again replaces it, so a feature's module loaded twice stays one type.
export function register_entry_type(type: EntryType): void {
  if (!/^[a-z][a-z_]*$/.test(type.name)) throw new Error(`An entry type's name is lower-case words joined by underscores, not ${JSON.stringify(type.name)}.`);
  // SQLite works a node's type out from its attributes, so a type is an attribute group or one it knows by a mark.
  if (!attribute_groups.includes(type.name) && !marked_types.includes(type.name)) throw new Error(`An entry type is an attribute group (${attribute_groups.join(", ")}) or one of ${marked_types.join(", ")}, not ${JSON.stringify(type.name)}.`);
  registered.set(type.name, type);
}

export function entry_types(): EntryType[] {
  return [...registered.values()];
}

// The type a name gives, a renamed type's old name included, refusing one never registered.
export function entry_type(name: unknown): EntryType {
  const type = typeof name === "string" ? registered.get(current_type_name(name)) : undefined;
  if (!type) throw new Error(`There is no entry type ${JSON.stringify(name)}; the types are ${[...registered.keys()].join(", ")}.`);
  return type;
}

// ── Node attributes ──────────────────────────────────────────────────────────

const node_views = ["list", "cards", "grouped", "graph"] as const;
const cells = (least: number) => z.number().int().min(least).max(1000);

export const external_ref_schema = z.strictObject({
  collector: z.string(),
  source_id: z.string(),
  kind: z.string(),
  uri: z.string().optional(),
});

// What every node may carry whatever its type, written by the tree's calls: whether it is archived, how its page shows
// the items filed under it, the group in another app its children were made from, and an optional external source pointer.
// `notes` is what contexts kept as their guidance before it became guidance nodes, left unused where kept. Every one may
// be missing and reads as its default.
export const node_attributes = z.strictObject({
  archived: z.boolean().optional(),
  view: z.enum(node_views).optional(),
  card_places: z.array(z.strictObject({ id: z.string(), x: cells(0), y: cells(0), w: cells(1), h: cells(1) })).optional(),
  seeded_from: z.strictObject({ collector: z.string(), group_id: z.string(), label: z.string(), added_at: z.string() }).optional(),
  external: external_ref_schema.optional(),
  research_enabled: z.boolean().optional(),
  research_query: z.string().optional(),
  researched_at: z.string().optional(),
  finding: z
    .strictObject({
      target_id: z.string(),
      topic: z.string(),
      addresses: z.array(z.string()),
      found_at: z.string(),
      run_id: z.string(),
    })
    .optional(),
  notes: z.string().optional(),
  // The node's custom fields by key, each checked against the field node that defines it.
  custom: z.record(z.string(), z.union([z.string().max(2000), z.number(), z.boolean()])).optional(),
});

const node_keys = new Set(Object.keys(node_attributes.shape));

function problems_of(error: z.ZodError): string[] {
  return error.issues.map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message));
}

// The attributes as a caller may give them, a grouped type's own keys given flat moved into its group, so
// {kind: "person"} for an entity is kept as {entity: {kind: "person"}}.
export function folded_attributes(type_name: string, given: Record<string, unknown>): Record<string, unknown> {
  if (!attribute_groups.includes(type_name)) return given;
  const kept: Record<string, unknown> = {};
  const flat: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(given)) (node_keys.has(key) || attribute_groups.includes(key) ? kept : flat)[key] = value;
  if (Object.keys(flat).length === 0) return kept;
  return { ...kept, [type_name]: { ...group_of(kept, type_name), ...flat } };
}

// The order a node's attribute groups decide its type in when it carries several: what runs or applies before what
// it is about.
const deciding_order = ["job", "blueprint", "guidance", "entity", "field"];

// The attributes a node of the type starts from, its own group there even when given empty.
export function with_own_group(type_name: string, attributes: Record<string, unknown>): Record<string, unknown> {
  const folded = folded_attributes(type_name, attributes);
  return attribute_groups.includes(type_name) && !(type_name in folded) ? { ...folded, [type_name]: {} } : folded;
}

// The type a node's attributes make it: its first attribute group in deciding order, or else the type it had, unless
// that type's group is gone, which leaves a note.
export function type_from_attributes(type_name: string, attributes: Record<string, unknown>): string {
  const deciding = deciding_order.find((name) => registered.has(name) && attributes[name] !== undefined && attributes[name] !== null);
  if (deciding) return deciding;
  return attribute_groups.includes(type_name) ? note_type : type_name;
}

// The attributes given, the node's checked against the shape every node shares, each group against its type's and,
// for a type with no group, the rest against the type's; refused in plain words when they do not fit.
export function checked_attributes(type: EntryType, given: unknown): Record<string, unknown> {
  const all = given && typeof given === "object" && !Array.isArray(given) ? (given as Record<string, unknown>) : given === undefined || given === null ? {} : given;
  if (typeof all !== "object" || Array.isArray(all)) throw new Error(`The attributes do not fit a ${type.name} entry: give them as an object.`);
  const folded = folded_attributes(type.name, all as Record<string, unknown>);
  const grouped = attribute_groups.includes(type.name);
  const node: Record<string, unknown> = {};
  const own: Record<string, unknown> = {};
  const groups: Record<string, unknown> = grouped ? { [type.name]: {} } : {};
  for (const [key, value] of Object.entries(folded)) (node_keys.has(key) ? node : attribute_groups.includes(key) ? groups : own)[key] = value;
  const problems: string[] = [];
  const node_result = node_attributes.safeParse(node);
  if (!node_result.success) problems.push(...problems_of(node_result.error));
  const own_result = type.attributes.safeParse(grouped ? groups[type.name] : own);
  if (!own_result.success) problems.push(...problems_of(own_result.error));
  const checked_groups: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(groups)) {
    if (name === type.name) continue;
    const group_type = registered.get(name);
    const result = group_type ? group_type.attributes.safeParse(value) : null;
    if (result?.success) checked_groups[name] = result.data;
    else if (result) problems.push(...problems_of(result.error).map((problem) => `${name}: ${problem}`));
  }
  if (problems.length > 0) throw new Error(`The attributes do not fit a ${type.name} entry: ${problems.join("; ")}.`);
  const own_data = own_result.success ? own_result.data : {};
  return grouped ? { ...checked_groups, [type.name]: own_data, ...node_result.data } : { ...own_data, ...checked_groups, ...node_result.data };
}

// The shape as a caller gives it, so an attribute with a default is not required.
export function type_info(type: EntryType): EntryTypeInfo {
  return { name: type.name, description: type.description, attributes: z.toJSONSchema(type.attributes, { unrepresentable: "any", io: "input" }) as Record<string, unknown> };
}

// ── Note ─────────────────────────────────────────────────────────────────────

// The general type: what a group of items is for, where each is found and what CODEX should do about them.
register_entry_type({
  name: note_type,
  description: "What CODEX knows about a group of items: what they are for, where each is found, how they relate and what to do about them; never what an item says or whether a task is done.",
  attributes: z.strictObject({}),
});

// ── Field ────────────────────────────────────────────────────────────────────

// A custom field any node may carry: its title is its name, and the key its values are kept under is made from that
// name once and kept when it is renamed.
register_entry_type({
  name: field_type,
  description:
    "A custom field any node may carry, defined by the user: its title is its name; kind is text, number, date (YYYY-MM-DD), choice (one of choices), yes_no or node (a node's id); column shows it in tables. A node keeps its value under attributes.custom.<key>.",
  attributes: z.strictObject({
    key: z.string().regex(/^[a-z][a-z0-9_]*$/).max(60).optional(),
    kind: z.enum(field_kinds).default("text"),
    choices: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
    column: z.boolean().default(false),
  }),
  prepare: (_database, draft) => {
    const field = group_of(draft.attributes, field_type);
    const key = typeof field.key === "string" && field.key ? field.key : field_key(draft.title);
    if (field.kind === "choice" && (!Array.isArray(field.choices) || field.choices.length === 0)) throw new Error("A choice field needs its choices.");
    return { ...draft, attributes: { ...draft.attributes, [field_type]: { ...field, key } } };
  },
});

// An external item from another app, represented as a unified node with an external source pointer.
register_entry_type({
  name: item_type,
  description: "An external item from another app (task, email, file, bookmark, etc.), linked by its collector and source id, with optional CODEX notes, tags, and graph links.",
  attributes: z.strictObject({}),
});
