import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import { migrate } from "@x-tech-laboratories/x-app/sql";

import { bind_methods, features, open_store, sync_engine } from "../../fixtures/store.ts";

// The contexts steps before contexts became entries, as the release before it ran them, and the entries' before the
// tree of nodes, whose step needs the contexts' later ones.
const steps_before_entries: Record<string, number> = { contexts: 6, entries: 5 };

// A database as the release before contexts became entries kept it, with its contexts in their own table.
function old_database(): DatabaseSync {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  for (const feature of features) migrate(database, feature.migrations.slice(0, steps_before_entries[feature.id] ?? feature.migrations.length), { owner: feature.id });
  return database;
}

function add_old_context(database: DatabaseSync, id: string, name: string, parent_id: string | null = "global"): void {
  database.prepare("INSERT INTO contexts (id, parent_id, name, notes, created_at) VALUES (?, ?, ?, ?, ?)").run(id, parent_id, name, `About ${name}`, "2026-11-20T00:00:00.000Z");
}

function add_old_conversation(database: DatabaseSync, id: string, context_id: string): void {
  database.prepare("INSERT INTO conversations (id, title, created_at) VALUES (?, ?, ?)").run(id, `Talk ${id}`, "2026-11-21T00:00:00.000Z");
  database.prepare("INSERT INTO items (id, collector, source_id, kind, title, created_at) VALUES (?, 'conversation', ?, 'conversation', ?, ?)").run(`conversation:${id}`, id, `Talk ${id}`, "2026-11-21T00:00:00.000Z");
  database.prepare("INSERT INTO context_items (context_id, item_id, added_at) VALUES (?, ?, ?)").run(context_id, `conversation:${id}`, "2026-11-21T00:00:00.000Z");
}

function new_device() {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  return { database, calls: bind_methods(() => database, () => undefined) };
}

// How far each device's changes were sent, as a paired device keeps for each of its peers.
const pushed = new WeakMap<object, number>();

// Sends one device's changes not yet sent to another, as a paired device does.
function push(from: DatabaseSync, to: DatabaseSync): void {
  const outgoing = sync_engine.collect_changes_since(from, pushed.get(from) ?? 0, "");
  pushed.set(from, outgoing.up_to_seq);
  sync_engine.apply_changes(to, outgoing.changes);
}

function rows(database: DatabaseSync, sql: string): unknown[] {
  return database.prepare(sql).all().map((row) => ({ ...row }));
}

// Each node's way up to the root by its home, which must end at Global without going round.
function paths_to_root(database: DatabaseSync): string[] {
  const parent_of = new Map((database.prepare("SELECT id, parent_id FROM node_tree").all() as { id: string; parent_id: string | null }[]).map((row) => [row.id, row.parent_id]));
  return [...parent_of.keys()].sort().map((id) => {
    const path = [id];
    for (let at = parent_of.get(id); at; at = parent_of.get(at)) {
      if (path.includes(at)) return `${path.join(" › ")} › cycle`;
      path.push(at);
    }
    return path.join(" › ");
  });
}

// The attributes by key, as sync may leave their keys in another order on each device.
const tree_tables = [
  "SELECT id, type, title, body, status, made_by, created_at, changed_at, retired_at, is_fixed FROM entries ORDER BY id",
  "SELECT entry.id, attribute.key, attribute.value FROM entries AS entry, json_each(entry.attributes) AS attribute ORDER BY entry.id, attribute.key",
  "SELECT * FROM entry_parents ORDER BY child_id, parent_id",
  "SELECT * FROM (SELECT parent_id AS node_id, child_id AS item_id, note, position, added_at, via, found, checked_at, restates FROM entry_parents WHERE child_id IN (SELECT id FROM entries WHERE type = 'item')) ORDER BY node_id, item_id",
];

describe("Global", () => {
  it("starts a new store with Global alone, a fixed note, where conversations, blueprints and items go when no node is named", () => {
    const { database, calls } = new_device();
    expect(calls.list_contexts().map((context) => context.id)).toEqual(["global"]);
    expect(calls.get_entry("global").entry).toMatchObject({ type: "note", title: "Global", status: "accepted", is_fixed: true, made_by: "rule" });
    expect(calls.list_item_history("entry", "global")).toMatchObject([{ id: "first_seen:global", change: "first_seen", origin: "here" }]);
    const blueprint = calls.add_blueprint("Sort the mail", "When sorting mail", "File it.", null);
    expect(calls.get_blueprint(blueprint).contexts).toEqual([{ id: "global", name: "Global" }]);
    const garden = calls.add_context("Garden");
    expect(calls.list_blueprints(garden).map((each) => each.id)).toEqual([blueprint]);
    expect(calls.list_jobs(null)).toEqual([]);
    expect(paths_to_root(database)).toEqual([`${blueprint} › global`, `${garden} › global`, "global"].sort());
  });

  it("is put back at the root, unarchived and in use, whatever sync brings", () => {
    const { database, calls } = new_device();
    const garden = calls.add_context("Garden");
    database.prepare("UPDATE entries SET attributes = json_set(attributes, '$.archived', json('true')) WHERE id = 'global'").run();
    database.prepare("INSERT INTO entry_parents (child_id, parent_id, position, is_home, added_at) VALUES ('global', ?, 0, 1, '')").run(garden);
    database.prepare("UPDATE entries SET retired_at = '2026-11-30T00:00:00.000Z' WHERE id = 'global'").run();
    open_store(database);
    expect(calls.get_entry("global").entry).toMatchObject({ retired_at: "", attributes: {} });
    expect(paths_to_root(database)).toEqual([`${garden} › global`, "global"]);
  });
});

describe("a store from before contexts were entries", () => {
  it("leaves the old contexts table as it was and starts the tree with Global alone, a conversation held by a context not yet a node in Global", () => {
    const database = old_database();
    add_old_context(database, "kitchen", "Kitchen");
    add_old_context(database, "tiles", "Tiles", "kitchen");
    add_old_conversation(database, "held", "kitchen");
    const old_rows = rows(database, "SELECT * FROM contexts ORDER BY id");
    open_store(database);
    const calls = bind_methods(() => database, () => undefined);

    expect(rows(database, "SELECT * FROM contexts ORDER BY id")).toEqual(old_rows);
    expect(calls.list_contexts().map((context) => context.id)).toEqual(["global"]);
    expect(rows(database, "SELECT node_id, item_id FROM (SELECT parent_id AS node_id, child_id AS item_id, note, position, added_at, via, found, checked_at, restates FROM entry_parents WHERE child_id IN (SELECT id FROM entries WHERE type = 'item'))")).toEqual([{ node_id: "global", item_id: "conversation:held" }]);

    // Carried over by an import of its rows under the same ids, the contexts come back in their places.
    const old = database.prepare("SELECT * FROM contexts WHERE id <> 'global'").all() as Record<string, unknown>[];
    calls.import_contexts(JSON.stringify({ app: "codex", kind: "contexts", version: 1, tables: { contexts: old, items: [], context_items: [] } }));
    expect(calls.list_contexts().map((context) => [context.id, context.parent_id, context.item_count])).toEqual([
      ["global", null, 1],
      ["kitchen", "global", 0],
      ["tiles", "kitchen", 0],
    ]);
    expect(calls.get_context("kitchen")).toMatchObject({ name: "Kitchen", created_at: "2026-11-20T00:00:00.000Z" });
    // Its notes are kept in the unused attribute, for the owner's one-off copy into guidance entries.
    expect(calls.get_entry("kitchen").entry.attributes).toMatchObject({ notes: "About Kitchen" });
    expect(calls.list_item_history("entry", "kitchen").map((change) => change.change)).toEqual(["created"]);
    expect(rows(database, "SELECT * FROM contexts ORDER BY id")).toEqual(old_rows);
  });
});

describe("Global under sync", () => {
  it("comes out as one Global with the same tree on two devices that each made it", async () => {
    const laptop = new_device();
    const phone = new_device();
    laptop.calls.add_context("Kitchen");
    phone.calls.set_context_notes("global", "Keep answers short.");
    push(laptop.database, phone.database);
    push(phone.database, laptop.database);
    open_store(laptop.database);
    open_store(phone.database);

    for (const sql of tree_tables) expect(rows(laptop.database, sql)).toEqual(rows(phone.database, sql));
    expect(laptop.database.prepare("SELECT COUNT(*) AS total FROM node_tree WHERE parent_id IS NULL").get()).toEqual({ total: 1 });
    expect((await laptop.calls.get_guidance("global")).text).toBe("Keep answers short.");
    expect(paths_to_root(laptop.database)).toEqual(paths_to_root(phone.database));
  });

  it("lists a context synced in with no parent under Global at once, and writes it there at the next write", () => {
    const laptop = new_device();
    const phone = new_device();
    const shed = phone.calls.add_context("Shed");
    phone.database.prepare("DELETE FROM entry_parents WHERE child_id = ?").run(shed);
    push(phone.database, laptop.database);

    expect(laptop.calls.list_contexts().find((context) => context.id === shed)?.parent_id).toBe("global");
    laptop.calls.set_context_archived(shed, true);
    expect(rows(laptop.database, `SELECT parent_id, is_home FROM entry_parents WHERE child_id = '${shed}'`)).toEqual([{ parent_id: "global", is_home: 1 }]);
  });

  it("breaks a cycle two devices' moves made the same way on both, so every context still reaches Global", () => {
    const laptop = new_device();
    const phone = new_device();
    const house = laptop.calls.add_context("House");
    const shed = laptop.calls.add_context("Shed");
    push(laptop.database, phone.database);
    laptop.calls.move_context(house, shed);
    phone.calls.move_context(shed, house);
    push(laptop.database, phone.database);
    push(phone.database, laptop.database);
    expect(paths_to_root(laptop.database).some((path) => path.endsWith("cycle"))).toBe(true);

    open_store(laptop.database);
    open_store(phone.database);
    push(laptop.database, phone.database);
    push(phone.database, laptop.database);
    for (const sql of tree_tables) expect(rows(laptop.database, sql)).toEqual(rows(phone.database, sql));
    expect(paths_to_root(laptop.database)).toEqual(["global", `${house} › global`, `${shed} › global`].sort());
  });

  it("keeps both devices' changes to different attributes of one context: its name on one and its archived flag on the other", () => {
    const laptop = new_device();
    const phone = new_device();
    const garden = laptop.calls.add_context("Garden");
    push(laptop.database, phone.database);
    laptop.calls.rename_context(garden, "Allotment");
    phone.calls.set_context_archived(garden, true);
    push(laptop.database, phone.database);
    push(phone.database, laptop.database);

    for (const device of [laptop, phone]) expect(device.calls.list_contexts(true).find((context) => context.id === garden)).toMatchObject({ name: "Allotment", is_archived: true });
  });
});
