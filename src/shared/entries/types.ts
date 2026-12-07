// The entry types: each feature registers its own with a name, what it is for and the shape of its attributes, so a
// new type never needs this feature edited. The action policy keeps a level per type for each change, every one
// starting at its default.

// ── Imports ──────────────────────────────────────────────────────────────────

import { z } from "zod";

import { current_type_name, entry_calls_kept_by_type, item_type, note_type, type EntryTypeInfo } from "./model.ts";

// ── Types ────────────────────────────────────────────────────────────────────

export interface EntryType {
  // Lower-case words joined by underscores, such as "note" or "blueprint".
  name: string;
  description: string;
  // The shape of the type's attributes; an entry's attributes are checked against it when added and changed.
  attributes: z.ZodType<Record<string, unknown>>;
  // For a type whose feature keeps rules of its own: the calls that write it, named in
  // the refusal the generic calls give (entry_calls_kept_by_type); links to and from it are still made generically.
  own_calls?: string;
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

// Adds a type; registering the same name again replaces it, so a feature's module loaded twice stays one type.
export function register_entry_type(type: EntryType): void {
  if (!/^[a-z][a-z_]*$/.test(type.name)) throw new Error(`An entry type's name is lower-case words joined by underscores, not ${JSON.stringify(type.name)}.`);
  registered.set(type.name, type);
}

// Refuses a generic call on an entry of a type that keeps its own calls, naming those instead.
export function guard_own_calls(type_name: string, call: string): void {
  const own = registered.get(type_name)?.own_calls;
  if (own && (entry_calls_kept_by_type as readonly string[]).includes(call)) throw new Error(`A ${type_name} entry is written only with ${own}, which keep its rules; ${call} does not take one.`);
}

// Whether a generic call takes entries of the type, as the action policy lists a level for each call and type.
export function takes_type(call: string, type_name: string): boolean {
  return !(registered.get(type_name)?.own_calls && (entry_calls_kept_by_type as readonly string[]).includes(call));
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
});

const node_keys = new Set(Object.keys(node_attributes.shape));

function problems_of(error: z.ZodError): string[] {
  return error.issues.map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message));
}

// The attributes given, the node's checked against the shape every node shares and the rest against the type's,
// refused in plain words when they do not fit.
export function checked_attributes(type: EntryType, given: unknown): Record<string, unknown> {
  const all = given && typeof given === "object" && !Array.isArray(given) ? (given as Record<string, unknown>) : given === undefined || given === null ? {} : given;
  if (typeof all !== "object" || Array.isArray(all)) throw new Error(`The attributes do not fit a ${type.name} entry: give them as an object.`);
  const node: Record<string, unknown> = {};
  const own: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(all as Record<string, unknown>)) (node_keys.has(key) ? node : own)[key] = value;
  const node_result = node_attributes.safeParse(node);
  const own_result = type.attributes.safeParse(own);
  const problems = [...(node_result.success ? [] : problems_of(node_result.error)), ...(own_result.success ? [] : problems_of(own_result.error))];
  if (problems.length > 0) throw new Error(`The attributes do not fit a ${type.name} entry: ${problems.join("; ")}.`);
  return { ...own_result.data, ...node_result.data };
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

// An external item from another app, represented as a unified node with an external source pointer.
register_entry_type({
  name: item_type,
  description: "An external item from another app (task, email, file, bookmark, etc.), linked by its collector and source id, with optional CODEX notes, tags, and graph links.",
  attributes: z.strictObject({}),
});
