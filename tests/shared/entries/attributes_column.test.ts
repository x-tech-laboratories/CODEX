import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { migrate } from "@x-tech-laboratories/x-app/sql";

import { register_entry_type } from "../../../src/shared/entries/types.ts";
import { bind_methods, features, open_store } from "../../fixtures/store.ts";

register_entry_type({
  name: "upgrade_place",
  description: "A place, for these tests.",
  attributes: z.strictObject({ city: z.string().min(1), floors: z.number().int().optional() }),
});

// The steps each feature had run in the release that kept attributes as rows of `entry_attributes`.
const steps_with_attribute_rows: Record<string, number> = { contexts: 7, entries: 1 };

// A database as that release kept it.
function old_database(): DatabaseSync {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  for (const feature of features) migrate(database, feature.migrations.slice(0, steps_with_attribute_rows[feature.id] ?? feature.migrations.length), { owner: feature.id });
  return database;
}

const at = "2026-11-29T10:00:00.000Z";

function add_old_entry(database: DatabaseSync, id: string, type: string, title: string, attributes: Record<string, unknown>): void {
  database.prepare("INSERT INTO entries (id, type, title, status, made_by, created_at, changed_at) VALUES (?, ?, ?, 'accepted', 'user', ?, ?)").run(id, type, title, at, at);
  for (const [key, value] of Object.entries(attributes)) database.prepare("INSERT INTO entry_attributes (id, entry_id, key, value) VALUES (?, ?, ?, ?)").run(`${id}:${key}`, id, key, JSON.stringify(value));
}

function table_exists(database: DatabaseSync, name: string): boolean {
  return database.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(name) !== undefined;
}

function view_sql(database: DatabaseSync): string {
  return (database.prepare("SELECT sql FROM sqlite_master WHERE type = 'view' AND name = 'node_tree'").get() as { sql: string }).sql;
}

// A version as History kept it while attributes were rows: the entry's row without its column, and the rows beside it.
function add_old_version(database: DatabaseSync, kind: string, uid: string, id: string, snapshot: Record<string, unknown>): void {
  database
    .prepare(`INSERT INTO ${kind}_history_versions (uid, item_id, changed_at, kind, site, restored_from, snapshot) VALUES (?, ?, ?, 'edited', '', NULL, ?)`)
    .run(uid, id, "2026-11-29T11:00:00.000Z", JSON.stringify(snapshot));
}

function old_entry_row(database: DatabaseSync, id: string): Record<string, unknown> {
  const { attributes: _attributes, ...row } = database.prepare("SELECT * FROM entries WHERE id = ?").get(id) as Record<string, unknown>;
  return row;
}

function attribute_rows(id: string, attributes: Record<string, unknown>): Record<string, unknown>[] {
  return Object.entries(attributes).map(([key, value]) => ({ id: `${id}:${key}`, entry_id: id, key, value: JSON.stringify(value) }));
}

describe("the attributes column", () => {
  it("starts a new store with the column on entries, no attribute rows table, and the tree read from the column", () => {
    const database = new DatabaseSync(":memory:");
    open_store(database);
    const calls = bind_methods(() => database, () => undefined);
    expect(table_exists(database, "entry_attributes")).toBe(false);
    expect(view_sql(database)).toContain("json_extract(`entry`.`attributes`, '$.archived')");
    const shed = calls.add_context("Shed");
    calls.set_context_archived(shed, true);
    expect(JSON.parse((database.prepare("SELECT attributes FROM entries WHERE id = ?").get(shed) as { attributes: string }).attributes)).toEqual({ archived: true });
    expect(database.prepare("SELECT * FROM node_tree WHERE id IN ('global', ?) ORDER BY name").all(shed).map((row) => ({ ...row }))).toEqual([
      { id: "global", parent_id: null, name: "Global", position: 0, is_archived: 0, type: "note", status: "accepted", created_at: expect.any(String) },
      { id: shed, parent_id: "global", name: "Shed", position: 0, is_archived: 1, type: "note", status: "accepted", created_at: expect.any(String) },
    ]);
  });

  it("takes a store from the release with attribute rows, moving each entry's rows into its column and dropping the table", () => {
    const database = old_database();
    add_old_entry(database, "global", "context", "Global", { position: 0, archived: false, notes: "" });
    add_old_entry(database, "garden", "context", "Garden", { parent_id: "global", position: 2, archived: true, notes: "Beds", view: "cards" });
    add_old_entry(database, "beds", "context", "Beds", { parent_id: "garden", position: 1, notes: "" });
    add_old_entry(database, "office", "upgrade_place", "Office", { city: "Oslo", floors: 3 });
    add_old_entry(database, "home", "memory", "Home", {});
    const tree_before = database.prepare("SELECT id, parent_id, name, position, is_archived FROM context_tree ORDER BY id").all().map((row) => ({ ...row }));
    expect(tree_before).toHaveLength(3);

    open_store(database);
    const calls = bind_methods(() => database, () => undefined);
    expect(table_exists(database, "entry_attributes")).toBe(false);
    // The attributes moved into the column; the place in the tree then moved on into the parent rows.
    expect(database.prepare("SELECT id, attributes FROM entries ORDER BY id").all().map((row) => ({ ...row }))).toEqual([
      { id: "beds", attributes: '{"notes":""}' },
      { id: "garden", attributes: '{"archived":true,"notes":"Beds","view":"cards"}' },
      { id: "global", attributes: '{"archived":false,"notes":""}' },
      { id: "home", attributes: "{}" },
      { id: "office", attributes: '{"city":"Oslo","floors":3}' },
    ]);
    // The tree reads as it did from the rows, and the view is the one a new store makes.
    expect(database.prepare("SELECT id, parent_id, name, position, is_archived FROM node_tree WHERE id IN (SELECT id FROM entries WHERE id IN ('beds', 'garden', 'global')) ORDER BY id").all().map((row) => ({ ...row }))).toEqual(tree_before);
    const fresh = new DatabaseSync(":memory:");
    open_store(fresh);
    expect(view_sql(database)).toBe(view_sql(fresh));

    expect(calls.get_entry("office").entry.attributes).toEqual({ city: "Oslo", floors: 3 });
    expect(calls.get_context("garden")).toMatchObject({ parent_id: "global", is_archived: true, view: "cards" });
    // Notes kept before guidance was entries stay in the attribute, unused, for the owner's one-off copy.
    expect(calls.get_entry("garden").entry.attributes).toMatchObject({ notes: "Beds" });
    calls.change_entry("office", { attributes: { floors: null, city: "Bergen" } });
    expect(calls.get_entry("office").entry.attributes).toEqual({ city: "Bergen" });
  });

  it("restores versions History kept with attribute rows, a context keeping its view as it is now", () => {
    const database = new DatabaseSync(":memory:");
    open_store(database);
    const calls = bind_methods(() => database, () => undefined);
    const office = calls.add_entry("upgrade_place", "Office", "", { city: "Oslo", floors: 3 });
    add_old_version(database, "entry", "old-office", office, { entries: [old_entry_row(database, office)], entry_attributes: attribute_rows(office, { city: "Tromsø", floors: 9 }), entry_links: [], entry_references: [] });
    calls.change_entry(office, { attributes: { city: "Bergen", floors: null } });
    calls.restore_item_version("entry", "old-office");
    expect(calls.get_entry(office).entry.attributes).toEqual({ city: "Tromsø", floors: 9 });

    const shed = calls.add_context("Shed");
    calls.set_context_view(shed, "cards");
    const entry = old_entry_row(database, shed);
    add_old_version(database, "context", "old-shed", shed, {
      contexts: [{ id: shed, parent_id: "global", name: "Shed", notes: "Old notes", position: 4, is_archived: 1, created_at: entry.created_at }],
      entries: [entry],
      entry_attributes: attribute_rows(shed, { parent_id: "global", position: 4, archived: true, notes: "Old notes" }),
      context_items: [],
      context_feeds: [],
      entry_links: [],
      graph_links: [],
    });
    calls.set_context_archived(shed, false);
    calls.restore_item_version("context", "old-shed");
    expect(calls.get_context(shed)).toMatchObject({ position: 4, is_archived: true, view: "cards" });
  });
});
