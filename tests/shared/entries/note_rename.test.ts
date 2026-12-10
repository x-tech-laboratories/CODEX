import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import { plugin_records } from "../../../src/shared/collectors/host.ts";
import { plugins_setting } from "../../../src/shared/collectors/collector.ts";
import { read_declarations } from "../../../src/shared/declared/model.ts";
import { note_type } from "../../../src/shared/entries/model.ts";
import { with_renamed_settings } from "../../../src/shared/engines/manifests.ts";
import { level_of, policy_setting, stored_levels } from "../../../src/shared/policy/policy.ts";
import { read_setting, write_setting } from "../../../src/shared/settings.ts";
import { bind_methods, open_store } from "../../fixtures/store.ts";

const at = "2026-11-29T10:00:00.000Z";

// The steps each feature had run in the release that kept the general type as `memory`.
const steps_with_memory: Record<string, number> = { entries: 4, policy: 3 };

function new_store(): DatabaseSync {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  return database;
}

// The store taken back to the release that kept `memory`, so opening it runs the rename again: the tree's rows and
// view the later step `nodes` made go, and the references' and filed items' tables it took come back empty.
function as_before_rename(database: DatabaseSync): void {
  for (const [owner, version] of Object.entries(steps_with_memory)) database.prepare("UPDATE schema_versions SET version = ? WHERE owner = ?").run(version, owner);
  database.exec("DROP VIEW IF EXISTS node_tree; DROP TABLE entry_parents");
  database.exec("CREATE TABLE filed_items (node_id text NOT NULL, item_id text NOT NULL, note text DEFAULT '' NOT NULL, position real DEFAULT 0 NOT NULL, added_at text NOT NULL, via text DEFAULT '' NOT NULL, found integer, checked_at text DEFAULT '' NOT NULL, restates text DEFAULT '' NOT NULL, PRIMARY KEY(node_id, item_id))");
  database.exec("CREATE TABLE entry_references (id text PRIMARY KEY, entry_id text NOT NULL, item_id text NOT NULL, note text DEFAULT '' NOT NULL, found integer, checked_at text DEFAULT '' NOT NULL, created_at text NOT NULL, restates text DEFAULT '' NOT NULL)");
  database.exec("CREATE INDEX entry_references_by_entry ON entry_references (entry_id); CREATE INDEX entry_references_by_item ON entry_references (item_id)");
}

// Whether entries keep a type of their own, as before SQLite worked it out from the attributes.
function type_is_written(database: DatabaseSync): boolean {
  return database.prepare("SELECT 1 FROM pragma_table_info('entries') WHERE name = 'type'").get() !== undefined;
}

// An entry kept as memory; once SQLite works the type out, a device not yet updated sends the old name to no column.
function add_memory(database: DatabaseSync, id: string, title: string): void {
  if (type_is_written(database)) database.prepare("INSERT INTO entries (id, type, title, status, made_by, created_at, changed_at) VALUES (?, 'memory', ?, 'accepted', 'user', ?, ?)").run(id, title, at, at);
  else database.prepare("INSERT INTO entries (id, title, status, made_by, created_at, changed_at) VALUES (?, ?, 'accepted', 'user', ?, ?)").run(id, title, at, at);
}

// The entries' type as a column of its own, as the releases before SQLite worked it out kept it.
function with_written_type(database: DatabaseSync): void {
  database.exec(
    "DROP VIEW node_tree; DROP INDEX entries_by_type; CREATE TABLE kept_types AS SELECT id, type FROM entries; ALTER TABLE entries DROP COLUMN type; " +
      "ALTER TABLE entries ADD COLUMN type text NOT NULL DEFAULT 'note'; UPDATE entries SET type = (SELECT type FROM kept_types WHERE kept_types.id = entries.id); DROP TABLE kept_types; CREATE INDEX entries_by_type ON entries (type)",
  );
}

function type_of(database: DatabaseSync, id: string): string {
  return (database.prepare("SELECT type FROM entries WHERE id = ?").get(id) as { type: string }).type;
}

describe("the general entry type renamed from memory to note", () => {
  it("renames the entries, History's versions of them, the levels and the proposals a store kept as memory", () => {
    const database = new_store();
    const calls = bind_methods(() => database, () => undefined);
    const kept = calls.add_entry(note_type, "Apartment cleaning", "Daily.");
    calls.change_entry(kept, { body: "Tidied daily." });
    with_written_type(database);
    // As the release before kept them: the entry, its versions, the levels and a waiting proposal under the old name.
    database.prepare("UPDATE entries SET type = 'memory' WHERE id = ?").run(kept);
    database.prepare("UPDATE entry_history_versions SET snapshot = json_set(snapshot, '$.entries[0].type', 'memory') WHERE item_id = ?").run(kept);
    add_memory(database, "seeds", "Seed orders");
    write_setting(database, policy_setting, { "add_entry:memory": "auto", "change_entry:memory": "restricted", "change_entry:note": "proposal", rename_context: "auto" });
    database
      .prepare("INSERT INTO proposals (id, conversation_id, method, arguments, summary, created_at) VALUES ('p1', 'general', 'add_entry', ?, 'Add the memory entry “Keys”.', ?)")
      .run(JSON.stringify({ type: "memory", title: "Keys" }), at);
    as_before_rename(database);

    open_store(database);
    expect([type_of(database, kept), type_of(database, "seeds")]).toEqual(["note", "note"]);
    const snapshots = database.prepare("SELECT snapshot FROM entry_history_versions WHERE item_id = ?").all(kept) as { snapshot: string }[];
    expect(snapshots.length).toBeGreaterThan(0);
    for (const { snapshot } of snapshots) expect(JSON.parse(snapshot).entries[0].type).toBe("note");
    // A level under the new name wins over one under the old.
    expect(read_setting(database, policy_setting)).toEqual({ "add_entry:note": "auto", "change_entry:note": "proposal", rename_context: "auto" });
    expect(JSON.parse((database.prepare("SELECT arguments FROM proposals WHERE id = 'p1'").get() as { arguments: string }).arguments)).toEqual({ type: "note", title: "Keys" });
    expect(calls.list_entries({ type: note_type }).map((entry) => entry.title).sort()).toEqual(["Apartment cleaning", "Seed orders"]);
    // Opening again changes nothing more.
    open_store(database);
    expect(type_of(database, "seeds")).toBe("note");
  });

  it("reads an entry a device not yet updated syncs in as a note, and that device's levels and calls under the new name", () => {
    const database = new_store();
    const calls = bind_methods(() => database, () => undefined);
    // As sync applies another device's rows: without stamping them as this device's change.
    database.exec("UPDATE sync_state SET is_applying = 1");
    add_memory(database, "keys", "Keys");
    write_setting(database, policy_setting, { "add_entry:memory": "auto" });
    database.exec("UPDATE sync_state SET is_applying = 0");

    expect(stored_levels(database)).toEqual({ "add_entry:note": "auto" });
    expect(level_of(database, "add_entry", { type: "memory" })).toBe("auto");
    expect(level_of(database, "add_entry", { type: note_type })).toBe("auto");
    // SQLite works the type out from the attributes, so the old name reaches no column and nothing is sent on.
    const added = calls.add_entry("memory", "Shed");
    expect(type_of(database, added)).toBe("note");
    expect(type_of(database, "keys")).toBe("note");
    expect(database.prepare("SELECT seq FROM sync_cells WHERE table_name = 'entries' AND column_name = 'type'").get()).toBeUndefined();
    // Opening renames one too.
    database.exec("UPDATE sync_state SET is_applying = 1");
    add_memory(database, "loft", "Loft");
    database.exec("UPDATE sync_state SET is_applying = 0");
    open_store(database);
    expect(type_of(database, "loft")).toBe("note");
  });
});

describe("the engines' window size renamed to window size", () => {
  it("reads a stored or declared context_size as window_size, unless window_size has a value of its own", () => {
    expect(with_renamed_settings({ model: "m", context_size: 16384 })).toEqual({ model: "m", window_size: 16384 });
    expect(with_renamed_settings({ context_size: 16384, window_size: 4096 })).toEqual({ window_size: 4096 });
    const settings = { model: "m" };
    expect(with_renamed_settings(settings)).toBe(settings);

    const database = new_store();
    write_setting(database, plugins_setting, { "codex.openai": { enabled: true, settings: { model: "m", context_size: 16384 } }, "codex.anthropic": { enabled: false } });
    expect(plugin_records(database)).toEqual({ "codex.openai": { enabled: true, settings: { model: "m", window_size: 16384 } }, "codex.anthropic": { enabled: false } });

    const declared = read_declarations({ engines: { "codex.openai": { model: "m", context_size: 16384 } } });
    expect(declared.plugins.find((plugin) => plugin.plugin_id === "codex.openai")).toMatchObject({ settings: { model: "m", window_size: 16384 }, problems: [] });
  });
});
