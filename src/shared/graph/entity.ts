// The entity type: a person, organisation, topic, place or other thing the user's items are about, registered with the
// entries. Two entities of one kind sharing a name are the same, so adding a second gives back the first; nothing else
// is joined on a name alone.

// ── Imports ──────────────────────────────────────────────────────────────────

import { z } from "zod";

import { group_of } from "../entries/model.ts";
import { register_entry_type } from "../entries/types.ts";
import { entity_kinds, entity_type } from "./model.ts";

// ── Type ─────────────────────────────────────────────────────────────────────

// An entity's kind and other names; attributes a later version adds, such as the moods it carries, are kept as given.
export const entity_attributes = z.looseObject({
  kind: z.enum(entity_kinds),
  other_names: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
});

// The names an entity goes by: its title and its other names.
export function entity_names(entry: { title: string; attributes: Record<string, unknown> }): string[] {
  const own = group_of(entry.attributes, entity_type);
  const others = Array.isArray(own.other_names) ? own.other_names.map(String) : [];
  return [entry.title, ...others];
}

register_entry_type({
  name: entity_type,
  description:
    "A person, organisation, topic, place or other thing the user's items are about: its kind and the other names it goes by. Link it to the notes, contexts and other entities it belongs with; never put in its body what an item says, whether a task is done or a date its app holds.",
  attributes: entity_attributes,
  identity: (entry) => ({ group: String(group_of(entry.attributes, entity_type).kind ?? ""), names: entity_names(entry) }),
});
