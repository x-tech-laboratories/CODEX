import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import { migrate } from "@x-tech-laboratories/x-app/sql";

import { general_guidance_in } from "../../../src/shared/guidance/store.ts";
import { bind_methods, features, open_store } from "../../fixtures/store.ts";

// The steps each feature had run in the release that kept contexts as entries of type `context`, items in
// `context_items` and references in `entry_references`.
const steps_with_contexts: Record<string, number> = { contexts: 8, entries: 5 };

// A database as that release kept it.
function old_database(): DatabaseSync {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  for (const feature of features) migrate(database, feature.migrations.slice(0, steps_with_contexts[feature.id] ?? feature.migrations.length), { owner: feature.id });
  return database;
}

const at = "2026-11-29T10:00:00.000Z";

// An entry row as an older release wrote it; once SQLite works the type out from the attributes, the type goes to no column.
function add_entry_row(database: DatabaseSync, id: string, type: string, title: string, attributes: Record<string, unknown> = {}, extra: { body?: string; is_fixed?: number; status?: string; created_at?: string } = {}): void {
  const written = database.prepare("SELECT 1 FROM pragma_table_info('entries') WHERE name = 'type'").get() !== undefined;
  const values = [id, title, extra.body ?? "", JSON.stringify(attributes), extra.status ?? "accepted", extra.created_at ?? at, at, extra.is_fixed ?? 0];
  if (written) database.prepare("INSERT INTO entries (type, id, title, body, attributes, status, made_by, created_at, changed_at, is_fixed) VALUES (?, ?, ?, ?, ?, ?, 'user', ?, ?, ?)").run(type, ...values);
  else database.prepare("INSERT INTO entries (id, title, body, attributes, status, made_by, created_at, changed_at, is_fixed) VALUES (?, ?, ?, ?, ?, 'user', ?, ?, ?)").run(...values);
}

function add_context(database: DatabaseSync, id: string, title: string, parent_id: string | null, position: number, more: Record<string, unknown> = {}): void {
  add_entry_row(database, id, "context", title, { ...(parent_id ? { parent_id } : {}), position, ...more }, { body: `What ${title} is for.` });
}

function add_item(database: DatabaseSync, id: string, title: string): void {
  const [collector, source_id] = id.split(":") as [string, string];
  database.prepare("INSERT INTO items (id, collector, source_id, kind, title, created_at) VALUES (?, ?, ?, 'task', ?, ?)").run(id, collector, source_id, title, at);
}

function add_link(database: DatabaseSync, id: string, from: string, to: string, type: string, extra: { status?: string; valid_until?: string; recorded_at?: string } = {}): void {
  database
    .prepare("INSERT INTO entry_links (id, from_id, to_id, type, status, made_by, valid_until, recorded_at) VALUES (?, ?, ?, ?, ?, 'user', ?, ?)")
    .run(id, from, to, type, extra.status ?? "accepted", extra.valid_until ?? "", extra.recorded_at ?? at);
}

function rows(database: DatabaseSync, sql: string, ...values: string[]): Record<string, unknown>[] {
  return database
    .prepare(sql)
    .all(...values)
    .map((row) => ({ ...row }));
}

function exists(database: DatabaseSync, type: string, name: string): boolean {
  return database.prepare("SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?").get(type, name) !== undefined;
}

// The owner's store as that release kept it, in small: Global, a branch of contexts with kept items and a feed, notes
// part_of contexts, guidance, references and links of every kind.
function store_with_contexts(): DatabaseSync {
  const database = old_database();
  add_entry_row(database, "global", "context", "Global", { position: 0, archived: false }, { is_fixed: 1 });
  add_context(database, "career", "Career", "global", 0);
  add_context(database, "qualifications", "Qualifications", "career", 2, { view: "cards", card_places: [{ id: "x-tasks:t1", x: 0, y: 0, w: 3, h: 2 }] });
  add_context(database, "semester", "Semester 4", "qualifications", 1, { archived: true, notes: "Old notes", seeded_from: { collector: "x-tasks", group_id: "g1", label: "Uni", added_at: at } });
  // A context whose parent never synced reads as under Global.
  add_context(database, "home", "Home", null, 1);
  add_item(database, "x-tasks:t1", "Revise closures");
  add_item(database, "x-tasks:t2", "Mop the floor");
  database.prepare("INSERT INTO context_items (context_id, item_id, note, position, added_at, via) VALUES ('qualifications', 'x-tasks:t1', 'For the test', 3, ?, 'x-tasks:tag:uni')").run(at);
  database.prepare("INSERT INTO context_items (context_id, item_id, note, position, added_at, via) VALUES ('home', 'x-tasks:t2', '', 0, ?, '')").run(at);
  database.prepare("INSERT INTO context_feeds (context_id, collector, feed_id, label, added_at) VALUES ('qualifications', 'x-tasks', 'tag:uni', 'Uni', ?)").run(at);
  // A note part_of two contexts: the older link its home, the other a clone.
  add_entry_row(database, "cleaning", "note", "Apartment cleaning", {}, { body: "Tidied daily." });
  add_link(database, "l-home", "cleaning", "home", "part_of", { recorded_at: "2026-11-01T00:00:00.000Z" });
  add_link(database, "l-career", "cleaning", "career", "part_of", { recorded_at: "2026-11-02T00:00:00.000Z" });
  // A note part_of no context, and links that are not the tree: a closed and a proposed part_of, and an about.
  add_entry_row(database, "loose", "note", "Loose ends");
  add_link(database, "l-closed", "loose", "home", "part_of", { valid_until: "2026-11-05T00:00:00.000Z" });
  add_link(database, "l-proposed", "loose", "career", "part_of", { status: "proposed" });
  add_link(database, "l-about", "cleaning", "loose", "about");
  // Guidance part_of a context applies there and beneath it.
  add_entry_row(database, "g-quals", "guidance", "Guidance in Qualifications", { kind: "instruction", target: "general" }, { body: "Answer with the course code." });
  add_link(database, "l-guidance", "g-quals", "qualifications", "part_of");
  // References: one to a kept item, checked and found restating, and one to an item CODEX keeps no pointer to.
  database
    .prepare("INSERT INTO entry_references (id, entry_id, item_id, note, found, checked_at, restates, created_at) VALUES ('r1', 'cleaning', 'x-tasks:t2', 'The daily task', 1, ?, 'its state', ?)")
    .run(at, at);
  database.prepare("INSERT INTO entry_references (id, entry_id, item_id, note, found, checked_at, created_at) VALUES ('r2', 'cleaning', 'trilium:n9', 'Supplies', NULL, '', ?)").run(at);
  return database;
}

describe("contexts and references carried into the tree of nodes", () => {
  it("makes every context a note under its id and place, its kept items and references filed items, and part_of links the parent rows", () => {
    const database = store_with_contexts();
    open_store(database);
    const calls = bind_methods(() => database, () => undefined);

    expect(rows(database, "SELECT id, type FROM entries WHERE id IN ('global', 'career', 'qualifications', 'semester', 'home') ORDER BY id")).toEqual([
      { id: "career", type: "note" },
      { id: "global", type: "note" },
      { id: "home", type: "note" },
      { id: "qualifications", type: "note" },
      { id: "semester", type: "note" },
    ]);
    expect(rows(database, "SELECT count(*) AS left FROM entries WHERE type = 'context'")).toEqual([{ left: 0 }]);
    // Each place in the tree is its home row; the attributes keep only what is not the tree.
    expect(rows(database, "SELECT child_id, parent_id, position, is_home FROM entry_parents ORDER BY child_id, parent_id")).toEqual([
      { child_id: "career", parent_id: "global", position: 0, is_home: 1 },
      { child_id: "cleaning", parent_id: "career", position: 0, is_home: 0 },
      { child_id: "cleaning", parent_id: "home", position: 0, is_home: 1 },
      { child_id: "g-quals", parent_id: "qualifications", position: 0, is_home: 1 },
      { child_id: "home", parent_id: "global", position: 1, is_home: 1 },
      { child_id: "loose", parent_id: "global", position: 0, is_home: 1 },
      { child_id: "qualifications", parent_id: "career", position: 2, is_home: 1 },
      { child_id: "semester", parent_id: "qualifications", position: 1, is_home: 1 },
      // A reference to an item CODEX keeps no pointer to is a node too, under the node it was filed under.
      { child_id: "trilium:n9", parent_id: "cleaning", position: 0, is_home: 1 },
      { child_id: "x-tasks:t1", parent_id: "qualifications", position: 0, is_home: 1 },
      { child_id: "x-tasks:t2", parent_id: "cleaning", position: 0, is_home: 1 },
      { child_id: "x-tasks:t2", parent_id: "home", position: 0, is_home: 0 },
    ]);
    expect(calls.get_entry("semester").entry).toMatchObject({ type: "note", body: "What Semester 4 is for.", attributes: { archived: true, notes: "Old notes", seeded_from: { collector: "x-tasks", group_id: "g1", label: "Uni", added_at: at } } });
    expect(calls.get_context("qualifications")).toMatchObject({ parent_id: "career", type: "note", view: "cards", card_places: [{ id: "x-tasks:t1", x: 0, y: 0, w: 3, h: 2 }], feeds: [{ collector: "x-tasks", feed_id: "tag:uni", label: "Uni" }] });
    expect(calls.list_contexts(true).find((node) => node.id === "cleaning")).toMatchObject({ parent_id: "home", also_under: ["career"] });

    // Kept items and references are one relation, each keeping what it carried.
    expect(rows(database, "SELECT node_id, item_id, note, position, via, found, checked_at, restates FROM (SELECT parent_id AS node_id, child_id AS item_id, note, position, added_at, via, found, checked_at, restates FROM entry_parents WHERE child_id IN (SELECT id FROM entries WHERE type = 'item')) ORDER BY node_id, item_id")).toEqual([
      { node_id: "cleaning", item_id: "trilium:n9", note: "Supplies", position: 0, via: "", found: null, checked_at: "", restates: "" },
      { node_id: "cleaning", item_id: "x-tasks:t2", note: "The daily task", position: 0, via: "", found: 1, checked_at: at, restates: "its state" },
      { node_id: "home", item_id: "x-tasks:t2", note: "", position: 0, via: "", found: null, checked_at: "", restates: "" },
      { node_id: "qualifications", item_id: "x-tasks:t1", note: "For the test", position: 0, via: "x-tasks:tag:uni", found: null, checked_at: "", restates: "" },
    ]);
    expect(calls.get_entry("cleaning").references.map((reference) => [reference.id, reference.found, reference.restates])).toEqual([
      ["cleaning/trilium:n9", null, ""],
      ["cleaning/x-tasks:t2", true, "its state"],
    ]);
    expect(calls.get_context("cleaning").items.map((item) => [item.id, item.is_kept, item.title])).toEqual([
      ["trilium:n9", false, "trilium:n9"],
      ["x-tasks:t2", true, "Mop the floor"],
    ]);

    // The part_of links that became parent rows are gone; the closed, the proposed and the other links stay as they were.
    expect(rows(database, "SELECT id FROM entry_links ORDER BY id")).toEqual([{ id: "l-about" }, { id: "l-closed" }, { id: "l-proposed" }]);
    // Guidance applies where it sits and beneath it, not above.
    expect(general_guidance_in(database, "semester").context.instruction).toBe("Answer with the course code.");
    expect(general_guidance_in(database, "career").context.instruction).toBe("");
    // Global is the fixed root note, under nothing.
    expect(calls.get_entry("global").entry).toMatchObject({ type: "note", is_fixed: true, status: "accepted" });
    expect(calls.get_context("global").parent_id).toBeNull();
  });

  it("drops the old tables and view, and puts sync's and History's triggers on the new tables", () => {
    const database = store_with_contexts();
    open_store(database);
    expect(exists(database, "table", "context_items")).toBe(false);
    expect(exists(database, "table", "entry_references")).toBe(false);
    expect(exists(database, "view", "context_tree")).toBe(false);
    expect(exists(database, "view", "node_tree")).toBe(true);
    expect(exists(database, "table", "filed_items")).toBe(false);
    for (const table of ["entry_parents", "context_feeds", "entries"]) {
      for (const event of ["insert", "update", "delete"]) expect(exists(database, "trigger", `sync_${table}_${event}`)).toBe(true);
      expect(exists(database, "trigger", `entry_history_versions_${table}_insert`)).toBe(true);
    }
    // A fresh store has the same view.
    const fresh = new DatabaseSync(":memory:");
    open_store(fresh);
    const view = (each: DatabaseSync) => (each.prepare("SELECT sql FROM sqlite_master WHERE name = 'node_tree'").get() as { sql: string }).sql;
    expect(view(database)).toBe(view(fresh));
  });

  it("carries a store the owner's size with nothing lost, and opening again changes nothing", () => {
    const database = old_database();
    add_entry_row(database, "global", "context", "Global", { position: 0 }, { is_fixed: 1 });
    for (let at_context = 0; at_context < 47; at_context++) add_context(database, `c${at_context}`, `Context ${at_context}`, at_context < 7 ? "global" : `c${at_context % 7}`, at_context);
    for (let at_item = 0; at_item < 2750; at_item++) {
      add_item(database, `x-tasks:i${at_item}`, `Item ${at_item}`);
      database.prepare("INSERT INTO context_items (context_id, item_id, note, added_at) VALUES (?, ?, ?, ?)").run(`c${at_item % 47}`, `x-tasks:i${at_item}`, at_item % 5 === 0 ? `Note ${at_item}` : "", at);
    }
    for (let at_guidance = 0; at_guidance < 30; at_guidance++) {
      add_entry_row(database, `g${at_guidance}`, "guidance", `Guidance ${at_guidance}`, { kind: "instruction", target: "general" }, { body: `Rule ${at_guidance}.` });
      add_link(database, `lg${at_guidance}`, `g${at_guidance}`, `c${at_guidance}`, "part_of");
    }
    const before = rows(database, "SELECT context_id AS node_id, item_id, note FROM context_items ORDER BY context_id, item_id");

    open_store(database);
    const calls = bind_methods(() => database, () => undefined);
    expect(rows(database, "SELECT node_id, item_id, note FROM (SELECT parent_id AS node_id, child_id AS item_id, note, position, added_at, via, found, checked_at, restates FROM entry_parents WHERE child_id IN (SELECT id FROM entries WHERE type = 'item')) ORDER BY node_id, item_id")).toEqual(before);
    const tree = calls.list_contexts(true);
    expect(tree.filter((node) => node.type === "note")).toHaveLength(48);
    expect(tree.find((node) => node.id === "c20")).toMatchObject({ parent_id: "c6", item_count: 59 });
    expect(tree.filter((node) => node.type === "guidance").every((node) => node.parent_id === `c${node.id.slice(1)}`)).toBe(true);
    const parents = rows(database, "SELECT * FROM entry_parents ORDER BY child_id, parent_id");
    open_store(database);
    expect(rows(database, "SELECT * FROM entry_parents ORDER BY child_id, parent_id")).toEqual(parents);
    expect(rows(database, "SELECT count(*) AS filed FROM (SELECT parent_id AS node_id, child_id AS item_id, note, position, added_at, via, found, checked_at, restates FROM entry_parents WHERE child_id IN (SELECT id FROM entries WHERE type = 'item'))")).toEqual([{ filed: 2750 }]);
    // A store this size takes seconds to carry over, longer while the whole suite runs.
  }, 20_000);

  it("takes in a context a device not yet updated syncs in as a note in its place, and its moves as the home row", () => {
    const database = new DatabaseSync(":memory:");
    open_store(database);
    const calls = bind_methods(() => database, () => undefined);
    const garden = calls.add_context("Garden");
    // As sync applies another device's rows: without stamping them as this device's change.
    database.exec("UPDATE sync_state SET is_applying = 1");
    add_entry_row(database, "shed", "context", "Shed", { parent_id: garden, position: 3, archived: false });
    database.prepare("UPDATE entries SET attributes = json_set(attributes, '$.parent_id', 'shed') WHERE id = ?").run(garden);
    database.exec("UPDATE sync_state SET is_applying = 0");

    calls.rename_context(garden, "Garden");
    calls.add_context("Next");
    const shed = calls.get_entry("shed").entry;
    expect(shed).toMatchObject({ type: "note", attributes: { archived: false } });
    expect(calls.get_entry(garden).entry.attributes).toEqual({});
    // Garden moved under Shed on the old device while Shed sat under Garden: the cycle goes under Global.
    const tree = new Map(calls.list_contexts(true).map((node) => [node.id, node.parent_id]));
    expect([tree.get("shed"), tree.get(garden)].sort()).toEqual(["global", "global"]);
  });
});
