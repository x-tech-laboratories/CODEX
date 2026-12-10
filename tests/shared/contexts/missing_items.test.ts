import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import { add_conversation_record, delete_conversation_records } from "../../../src/shared/conversations/records.ts";
import { global_context_id } from "../../../src/shared/contexts/model.ts";
import { bind_methods, open_store } from "../../fixtures/store.ts";

function new_store() {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  return { database, calls: bind_methods(() => database, () => undefined) };
}

function mark_missing(database: DatabaseSync, id: string): void {
  database.prepare("UPDATE items SET status = 'missing', seen_at = ? WHERE id = ?").run(new Date().toISOString(), id);
}

function count(database: DatabaseSync, sql: string, ...args: string[]): number {
  return (database.prepare(sql).get(...args) as { total: number }).total;
}

describe("missing items", () => {
  it("are listed with the nodes still filing them, deleted conversations among them", () => {
    const { database, calls } = new_store();
    const work = calls.add_context("Work");
    const task = calls.add_item([work], "x-tasks", { source_id: "t1", kind: "task", title: "Old task" });
    calls.add_item([work], "x-tasks", { source_id: "t2", kind: "task", title: "Live task" });
    const conversation = add_conversation_record(database, work);
    delete_conversation_records(database, conversation);
    mark_missing(database, task);

    const listed = calls.list_missing_items();
    expect(listed.map((each) => each.id).sort()).toEqual([`conversation:${conversation}`, task].sort());
    expect(listed.find((each) => each.id === task)).toMatchObject({ collector: "x-tasks", title: "Old task", is_conversation: false, contexts: [{ id: work, name: "Work" }] });
    expect(listed.find((each) => each.is_conversation)?.contexts).toEqual([]);
  });

  it("are cleared with their filings and item nodes, what sits beneath moving up, and live items untouched", () => {
    const { database, calls } = new_store();
    const work = calls.add_context("Work");
    const home = calls.add_context("Home");
    const gone = calls.add_item([work, home], "links", { source_id: "https://gone.example", kind: "link", title: "Gone" });
    const kept = calls.add_item([work], "links", { source_id: "https://kept.example", kind: "link", title: "Kept" });
    const beneath = calls.add_context("Notes on Gone", gone);
    const conversation = add_conversation_record(database, null);
    delete_conversation_records(database, conversation);
    mark_missing(database, gone);

    expect(calls.remove_missing_items()).toBe(2);

    expect(calls.list_missing_items()).toEqual([]);
    expect(count(database, "SELECT COUNT(*) AS total FROM items WHERE id IN (?, ?)", gone, `conversation:${conversation}`)).toBe(0);
    expect(count(database, "SELECT COUNT(*) AS total FROM (SELECT parent_id AS node_id, child_id AS item_id, note, position, added_at, via, found, checked_at, restates FROM entry_parents WHERE child_id IN (SELECT id FROM entries WHERE type = 'item')) WHERE item_id = ?", gone)).toBe(0);
    expect(count(database, "SELECT COUNT(*) AS total FROM entries WHERE id = ?", gone)).toBe(0);
    expect(count(database, "SELECT COUNT(*) AS total FROM entry_parents WHERE child_id = ? OR parent_id = ?", gone, gone)).toBe(0);
    expect(calls.get_context(beneath).parent_id).toBe(work);
    expect(calls.get_context(work).items.map((item) => item.id)).toEqual([kept]);
    expect(calls.get_context(global_context_id).items.some((item) => item.id === `conversation:${conversation}`)).toBe(false);
  });

  it("are cleared only as given, and an id that is not missing stays", () => {
    const { database, calls } = new_store();
    const work = calls.add_context("Work");
    const first = calls.add_item([work], "x-tasks", { source_id: "a", kind: "task", title: "A" });
    const second = calls.add_item([work], "x-tasks", { source_id: "b", kind: "task", title: "B" });
    const live = calls.add_item([work], "x-tasks", { source_id: "c", kind: "task", title: "C" });
    mark_missing(database, first);
    mark_missing(database, second);

    expect(calls.remove_missing_items([first, live])).toBe(1);
    expect(calls.remove_missing_items([])).toBe(0);

    expect(calls.list_missing_items().map((each) => each.id)).toEqual([second]);
    expect(calls.get_item(live).title).toBe("C");
  });
});
