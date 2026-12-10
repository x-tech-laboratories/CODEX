// Entry types renamed since a release, such as the general type `memory` that became `note`: the migration step that
// renames the entries kept and the versions History kept of them, and the tidying that renames any a device not yet
// updated syncs in afterwards.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { group_of, renamed_entry_types } from "./model.ts";
import { attributes_json, parse_attributes } from "./records.ts";

// ── Renames ──────────────────────────────────────────────────────────────────

// Where History keeps an entry's versions, each a snapshot holding its row first under "entries".
const entry_versions = "entry_history_versions";

function has_table(database: SqlDatabase, name: string): boolean {
  return database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
}

// Whether entries keep a type of their own, as before SQLite worked it out from the attributes.
function type_is_written(database: SqlDatabase): boolean {
  const column = database.prepare("SELECT hidden FROM pragma_table_xinfo('entries') WHERE name = 'type'").get() as { hidden: number } | undefined;
  return column !== undefined && Number(column.hidden) === 0;
}

// The migration step: each entry of a renamed type, and each version History kept of one, takes the new name. It runs
// while sync's triggers are off, so each device renames its own rows when it updates and none sends the rename on.
export function rename_entry_types(database: SqlDatabase): void {
  const has_history = has_table(database, entry_versions);
  const writable = type_is_written(database);
  for (const [old_name, new_name] of Object.entries(renamed_entry_types)) {
    if (writable) database.prepare("UPDATE entries SET type = ? WHERE type = ?").run(new_name, old_name);
    if (!has_history) continue;
    database
      .prepare(`UPDATE ${entry_versions} SET snapshot = json_set(snapshot, '$.entries[0].type', ?) WHERE json_valid(snapshot) AND json_extract(snapshot, '$.entries[0].type') = ?`)
      .run(new_name, old_name);
  }
}

// After the migrations: an entry of a renamed type that sync brought from a device not yet updated, or a version
// History put back, takes the new name. This is a change like any other, so sync sends it on; it writes only what
// still has an old name.
export function rename_stray_entry_types(database: SqlDatabase): void {
  if (!type_is_written(database)) return;
  for (const [old_name, new_name] of Object.entries(renamed_entry_types)) database.prepare("UPDATE entries SET type = ? WHERE type = ?").run(new_name, old_name);
}

// ── Attribute groups ─────────────────────────────────────────────────────────

// The own keys each grouped type kept flat before its attributes moved into a group under its name.
const flat_keys: Readonly<Record<string, readonly string[]>> = {
  entity: ["kind", "other_names"],
  guidance: ["kind", "target"],
  job: ["instruction", "schedule", "only_when_changed", "max_rounds", "max_tokens", "max_runs_per_day", "is_on", "conversation_id"],
  blueprint: ["applies_when", "steps", "conversation_id"],
};

// What only each grouped type's flat keys hold, checked in the order the loop goes: a schedule or instruction is a job's,
// the conditions or steps a blueprint's, a kind with a target guidance's, and a kind or other names an entity's.
const signatures: Readonly<Record<string, string>> = {
  job: "(json_type(attributes, '$.schedule') IS NOT NULL OR json_type(attributes, '$.instruction') IS NOT NULL)",
  blueprint: "(json_type(attributes, '$.applies_when') IS NOT NULL OR json_type(attributes, '$.steps') IS NOT NULL)",
  guidance: "(json_type(attributes, '$.kind') IS NOT NULL AND json_type(attributes, '$.target') IS NOT NULL)",
  entity: "(json_type(attributes, '$.kind') IS NOT NULL OR json_type(attributes, '$.other_names') IS NOT NULL)",
};

// The migration step, and the tidying after it: a grouped type's own attributes kept flat, as before attribute groups
// or as a device not yet updated sends them, move into the group under the type's name. It writes only rows that
// still hold a flat key or no group.
export function group_flat_attributes(database: SqlDatabase): void {
  for (const type of ["job", "blueprint", "guidance", "entity"]) {
    const keys = flat_keys[type]!;
    const flat = keys.map((key) => `json_type(attributes, '$.${key}') IS NOT NULL`).join(" OR ");
    // A row whose type SQLite works out from its groups reads as a note while all its keys are flat, so the keys that
    // only that type keeps say which it is.
    const rows = database.prepare(`SELECT id, attributes FROM entries WHERE (type = ? AND (json_type(attributes, '$.${type}') IS NULL OR ${flat})) OR (type = 'note' AND ${signatures[type]})`).all(type) as { id: string; attributes: string }[];
    for (const row of rows) {
      const parsed = parse_attributes(row.attributes);
      const kept: Record<string, unknown> = {};
      const moved: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(parsed)) (keys.includes(key) ? moved : kept)[key] = value;
      const next = { ...kept, [type]: { ...group_of(kept, type), ...moved } };
      database.prepare("UPDATE entries SET attributes = ? WHERE id = ?").run(attributes_json(next), row.id);
    }
  }
}
