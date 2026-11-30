// The entry types: each feature registers its own with a name, what it is for and the shape of its attributes, so a
// new type never needs this feature edited. The action policy keeps a level per type for each change, every one
// starting at its default.

// ── Imports ──────────────────────────────────────────────────────────────────

import { z } from "zod";

import { memory_type, type EntryTypeInfo } from "./model.ts";

// ── Types ────────────────────────────────────────────────────────────────────

export interface EntryType {
  // Lower-case words joined by underscores, such as "memory" or "blueprint".
  name: string;
  description: string;
  // The shape of the type's attributes; an entry's attributes are checked against it when added and changed.
  attributes: z.ZodType<Record<string, unknown>>;
}

const registered = new Map<string, EntryType>();

// Adds a type; registering the same name again replaces it, so a feature's module loaded twice stays one type.
export function register_entry_type(type: EntryType): void {
  if (!/^[a-z][a-z_]*$/.test(type.name)) throw new Error(`An entry type's name is lower-case words joined by underscores, not ${JSON.stringify(type.name)}.`);
  registered.set(type.name, type);
}

export function entry_types(): EntryType[] {
  return [...registered.values()];
}

// The type a name gives, refusing one never registered.
export function entry_type(name: unknown): EntryType {
  const type = typeof name === "string" ? registered.get(name) : undefined;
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

export function type_info(type: EntryType): EntryTypeInfo {
  return { name: type.name, description: type.description, attributes: z.toJSONSchema(type.attributes, { unrepresentable: "any" }) as Record<string, unknown> };
}

// ── Memory ───────────────────────────────────────────────────────────────────

// The general type: what a group of items is for, where each is found and what CODEX should do about them.
register_entry_type({
  name: memory_type,
  description: "What CODEX knows about a group of items: what they are for, where each is found, how they relate and what to do about them; never what an item says or whether a task is done.",
  attributes: z.strictObject({}),
});
