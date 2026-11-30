// The entry types: each feature registers its own with a name, what it is for and the shape of its attributes, so a
// new type never needs this feature edited. The action policy keeps a level per type for each change, every one
// starting at its default.

// ── Imports ──────────────────────────────────────────────────────────────────

import { z } from "zod";

import { current_type_name, entry_calls_kept_by_type, note_type, type EntryTypeInfo } from "./model.ts";

// ── Types ────────────────────────────────────────────────────────────────────

export interface EntryType {
  // Lower-case words joined by underscores, such as "note" or "blueprint".
  name: string;
  description: string;
  // The shape of the type's attributes; an entry's attributes are checked against it when added and changed.
  attributes: z.ZodType<Record<string, unknown>>;
  // For a type whose feature keeps rules of its own, such as the context tree's: the calls that write it, named in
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

// The attributes given, checked against the type's shape, refused in plain words when they do not fit.
export function checked_attributes(type: EntryType, given: unknown): Record<string, unknown> {
  const result = type.attributes.safeParse(given ?? {});
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message));
  throw new Error(`The attributes do not fit a ${type.name} entry: ${problems.join("; ")}.`);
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
