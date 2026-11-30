// The migration step for entry types renamed since a release, such as the general type `memory` that became `note`:
// the levels kept under the old name and the proposals naming it take the new name.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { entry_write_calls, renamed_entry_types } from "../entries/model.ts";
import { read_setting, write_setting } from "../settings.ts";
import { current_key, policy_setting } from "./policy.ts";

// ── Renames ──────────────────────────────────────────────────────────────────

function has_table(database: SqlDatabase, name: string): boolean {
  return database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
}

// Each level kept under a renamed type's old name moves to the new name, unless that has one of its own, and each
// proposed entries change naming the old type, waiting or settled, names the new one. It runs while sync's triggers
// are off, so each device renames its own when it updates.
export function rename_entry_type_keys(database: SqlDatabase): void {
  if (has_table(database, "settings")) {
    const saved = read_setting(database, policy_setting);
    if (saved && typeof saved === "object" && !Array.isArray(saved)) {
      const levels = Object.entries(saved as Record<string, unknown>);
      if (levels.some(([key]) => current_key(key) !== key)) {
        const renamed = Object.fromEntries(levels.map(([key, level]) => [current_key(key), level]));
        for (const [key, level] of levels) if (current_key(key) === key) renamed[key] = level;
        write_setting(database, policy_setting, renamed);
      }
    }
  }
  const calls = entry_write_calls.map(() => "?").join(", ");
  for (const [old_name, new_name] of Object.entries(renamed_entry_types)) {
    database
      .prepare(`UPDATE proposals SET arguments = json_set(arguments, '$.type', ?) WHERE method IN (${calls}) AND json_valid(arguments) AND json_extract(arguments, '$.type') = ?`)
      .run(new_name, ...entry_write_calls, old_name);
  }
}
