// Entry types renamed since a release, such as the general type `memory` that became `note`: the migration step that
// renames the entries kept and the versions History kept of them, and the tidying that renames any a device not yet
// updated syncs in afterwards.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { renamed_entry_types } from "./model.ts";

// ── Renames ──────────────────────────────────────────────────────────────────

// Where History keeps an entry's versions, each a snapshot holding its row first under "entries".
const entry_versions = "entry_history_versions";

function has_table(database: SqlDatabase, name: string): boolean {
  return database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
}

// The migration step: each entry of a renamed type, and each version History kept of one, takes the new name. It runs
// while sync's triggers are off, so each device renames its own rows when it updates and none sends the rename on.
export function rename_entry_types(database: SqlDatabase): void {
  const has_history = has_table(database, entry_versions);
  for (const [old_name, new_name] of Object.entries(renamed_entry_types)) {
    database.prepare("UPDATE entries SET type = ? WHERE type = ?").run(new_name, old_name);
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
  for (const [old_name, new_name] of Object.entries(renamed_entry_types)) database.prepare("UPDATE entries SET type = ? WHERE type = ?").run(new_name, old_name);
}
