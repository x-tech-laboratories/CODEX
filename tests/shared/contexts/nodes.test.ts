import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import { note_type } from "../../../src/shared/entries/model.ts";
import { leveled_calls } from "../../../src/shared/policy/policy.ts";
import { summarize_call } from "../../../src/shared/policy/summaries.ts";
import { bind_methods, open_store } from "../../fixtures/store.ts";

function open_methods() {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  return { database, store: bind_methods(() => database, () => undefined), program: bind_methods(() => database, () => undefined, "program") };
}

describe("the tree of nodes", () => {
  it("makes a note with add_context, its guidance a guidance node beneath it, and lets any type sit under any other", async () => {
    const { store } = open_methods();
    const kitchen = store.add_context("Kitchen");
    const tiles = store.add_context("Tiles", kitchen);
    store.set_context_notes(tiles, "Blue ones");
    store.set_context_archived(tiles, true);

    expect(store.get_entry(tiles).entry).toMatchObject({ type: note_type, title: "Tiles", body: "", status: "accepted", made_by: "user", attributes: { archived: true } });
    const guidance = await store.get_guidance(`context:${tiles}`);
    expect(guidance.text).toBe("Blue ones");
    expect(store.list_contexts(true).find((node) => node.id === guidance.entry_ids[0])).toMatchObject({ type: "guidance", parent_id: tiles });
    expect(store.list_entry_types().find((type) => type.name === "context")).toBeUndefined();
    // The same name may stand in two places in the tree.
    expect(store.get_context(store.add_context("Tiles", null)).name).toBe("Tiles");
    // A note made with the entries' own call goes under the node given, or Global.
    const grout = store.add_entry(note_type, "Grout", "", {}, null, kitchen);
    const loose = store.add_entry(note_type, "Loose");
    expect(store.get_context(grout).parent_id).toBe(kitchen);
    expect(store.get_context(loose).parent_id).toBe("global");
    // Any type sits under any other: a note under guidance.
    store.move_context(loose, guidance.entry_ids[0]!);
    expect(store.get_context(loose).parent_id).toBe(guidance.entry_ids[0]);
  });

  it("is written by the generic entry calls like any entry, a link of type part_of refused, and Global kept", () => {
    const { store } = open_methods();
    const kitchen = store.add_context("Kitchen");
    store.change_entry(kitchen, { body: "Where food is made." });
    expect(store.get_context(kitchen).body).toBe("Where food is made.");
    store.add_entry_reference(kitchen, "x-tasks:t1", "the dishes");
    expect(store.get_context(kitchen).items.map((item) => [item.id, item.note, item.is_kept])).toEqual([["x-tasks:t1", "the dishes", false]]);
    expect(() => store.remove_entry("global")).toThrow("one CODEX keeps");
    expect(() => store.remove_context("global")).toThrow("Global is the root");

    const tidying = store.add_entry(note_type, "Tidying");
    expect(() => store.link_entries(tidying, kitchen, "part_of")).toThrow("rather than by a part_of link");
    store.link_entries(tidying, kitchen, "related_to");
    expect(store.get_entry(kitchen).links.map((link) => [link.other.id, link.direction])).toEqual([[tidying, "in"]]);
    expect(leveled_calls()).toContain("add_entry:note");
    expect(leveled_calls()).toContain("add_node_parent");
  });

  it("lists the nodes directly under a node, home and clones alike, and every one beneath it when asked", () => {
    const { store, program } = open_methods();
    const kitchen = store.add_context("Kitchen");
    const tiles = store.add_context("Tiles", kitchen);
    const garden = store.add_context("Garden");
    const [cleaning, grout, watering] = ["Cleaning", "Grout", "Watering"].map((title) => store.add_entry(note_type, title));
    store.move_context(cleaning!, kitchen);
    store.move_context(grout!, tiles);
    store.move_context(watering!, garden);
    store.add_node_parent(watering!, kitchen);
    program.add_entry(note_type, "Proposed", "", {}, null, kitchen);

    const titles = (filter: Parameters<typeof store.list_entries>[0]) =>
      store
        .list_entries(filter)
        .map((entry) => entry.title)
        .sort();
    expect(titles({ context_id: kitchen, status: "accepted" })).toEqual(["Cleaning", "Tiles", "Watering"]);
    expect(titles({ context_id: kitchen, include_beneath: true })).toEqual(["Cleaning", "Grout", "Proposed", "Tiles", "Watering"]);
    expect(titles({ context_id: kitchen, status: "proposed" })).toEqual(["Proposed"]);
    expect(titles({ context_id: garden })).toEqual(["Watering"]);
    expect(titles({ context_id: "global" })).toEqual(["Garden", "Kitchen"]);
    expect(() => store.list_entries({ context_id: "nowhere" })).toThrow("There is no entry nowhere.");
  });

  it("moves a node's home, clones it under a second parent, and refuses a cycle either way", () => {
    const { store } = open_methods();
    const career = store.add_context("Career");
    const skills = store.add_context("Skills");
    const course = store.add_context("JavaScript class", career);
    const test = store.add_context("Test on Monday", course);

    expect(() => store.move_context(career, test)).toThrow("cannot go under itself or anything beneath it");
    expect(() => store.add_node_parent(career, course)).toThrow("cannot go under itself or anything beneath it");
    expect(() => store.add_node_parent(course, career)).toThrow("already under that node");
    store.add_node_parent(course, skills);
    expect(store.get_context(course)).toMatchObject({ parent_id: career, also_under: [skills], parents: [{ id: career, is_home: true }, { id: skills, name: "Skills", is_home: false }] });
    // What is beneath a clone shows in both places.
    expect(store.list_entries({ context_id: skills, include_beneath: true }).map((entry) => entry.title).sort()).toEqual(["JavaScript class", "Test on Monday"]);
    expect(() => store.add_node_parent(skills, test)).toThrow("cannot go under itself");
    expect(() => store.remove_node_parent(course, career)).toThrow("That is its home parent");
    // Moving it to the parent it is cloned under makes that its home.
    store.move_context(course, skills);
    expect(store.get_context(course)).toMatchObject({ parent_id: skills, also_under: [] });
    store.add_node_parent(course, career);
    store.remove_node_parent(course, career);
    expect(store.get_context(course).also_under).toEqual([]);
    expect(() => store.remove_node_parent(course, career)).toThrow("It is not under that node.");
  });

  it("says a change to the tree and a filing in plain words", () => {
    const { database, store } = open_methods();
    const career = store.add_context("Career");
    const course = store.add_context("JavaScript class", career);
    const filing = store.add_entry_reference(course, "x-tasks:t1", "the test");
    expect(filing).toBe(`${course}/x-tasks:t1`);
    const said = (method: string, args: Record<string, unknown>) => summarize_call(database, method, args);
    expect(said("add_node_parent", { id: course, parent_id: "global" })).toBe("Put the note “JavaScript class” under the note “Global” too, keeping its home.");
    expect(said("remove_node_parent", { id: course, parent_id: career })).toBe("Take the note “JavaScript class” out from under the note “Career”; it stays under its home.");
    expect(said("add_entry", { type: "note", title: "Notes", parent_id: course })).toBe("Add the note entry “Notes” under the note “JavaScript class”.");
    expect(said("remove_entry_reference", { id: filing })).toBe("Take the item x-tasks:t1 off the note entry “JavaScript class”.");
    store.remove_entry_reference(filing);
    expect(() => store.remove_entry_reference(filing)).toThrow(`There is no reference ${filing}.`);
    expect(() => store.remove_entry_reference("nothing")).toThrow("There is no reference nothing.");
  });

  it("removes a node with those whose home is beneath it, keeps one also under a parent outside, and History brings them back", () => {
    const { store } = open_methods();
    const kitchen = store.add_context("Kitchen");
    const tiles = store.add_context("Tiles", kitchen);
    const shared = store.add_context("Shared", kitchen);
    const garden = store.add_context("Garden");
    store.add_node_parent(shared, garden);
    store.add_item([tiles], "links", { source_id: "https://example.org/tiles", kind: "link", title: "Tile shop", uri: "https://example.org/tiles" }, "where to buy");
    const before = store.list_item_history("entry", kitchen).length;
    store.set_context_view(kitchen, "cards");
    store.set_card_places(kitchen, [{ id: "x", x: 0, y: 0, w: 3, h: 2 }]);
    expect(store.list_item_history("entry", kitchen)).toHaveLength(before);

    store.remove_context(kitchen);
    expect(store.list_contexts().map((node) => node.id).sort()).toEqual([garden, "global", shared].sort());
    expect(store.get_context(shared)).toMatchObject({ parent_id: garden, also_under: [] });
    const deleted = store.list_item_history("entry", kitchen).find((version) => version.change === "deleted")!;
    store.restore_item_version("entry", deleted.id);
    // How its page showed its items is not kept in History.
    expect(store.get_context(kitchen)).toMatchObject({ name: "Kitchen", view: "list" });
    // Tiles went with it and comes back with it, its items too.
    expect(store.get_context(tiles)).toMatchObject({ parent_id: kitchen, items: [{ title: "Tile shop", note: "where to buy" }] });
  });

  it("carries its view, card places and its place in the tree through an export", () => {
    const { store } = open_methods();
    const kitchen = store.add_context("Kitchen");
    const tiles = store.add_context("Tiles", kitchen);
    store.set_context_view(kitchen, "grouped");
    store.set_card_places(kitchen, [{ id: "x", x: 1, y: 2, w: 3, h: 4 }]);
    const exported = store.export_contexts();
    expect(exported.tables.contexts.find((row) => row.id === kitchen)).toMatchObject({ name: "Kitchen", parent_id: "global", is_archived: 0 });

    const other = open_methods().store;
    other.import_contexts(JSON.stringify(exported));
    expect(other.get_context(kitchen)).toMatchObject({ name: "Kitchen", view: "grouped", card_places: [{ id: "x", x: 1, y: 2, w: 3, h: 4 }] });
    expect(other.get_context(tiles).parent_id).toBe(kitchen);
    // Importing the same file again changes nothing.
    const versions = other.list_item_history("entry", kitchen).length;
    other.import_contexts(JSON.stringify(exported));
    expect(other.list_item_history("entry", kitchen)).toHaveLength(versions);
  });

  it("enforces program proposal rules on tree mutations and scopes note title uniqueness to siblings", () => {
    const { store, program } = open_methods();
    const course_a = store.add_context("Course A");
    const course_b = store.add_context("Course B");
    const hw_a = store.add_node("Homework", course_a);
    const hw_b = store.add_node("Homework", course_b);
    // Notes with the same title under different parents can each be changed via change_entry without clashing.
    store.change_entry(hw_a, { body: "First course work." });
    store.change_entry(hw_b, { title: "Homework", body: "Second course work." });
    expect(store.get_entry(hw_b).entry.body).toBe("Second course work.");

    // A program adding a node proposes it and cannot mutate or delete accepted nodes.
    const proposed = program.add_node("Suggested", course_a);
    expect(store.get_entry(proposed).entry).toMatchObject({ status: "proposed", made_by: "program" });
    program.rename_node(proposed, "Suggested v2");
    expect(() => program.rename_node(course_a, "Hacked")).toThrow("A program only proposes");
    expect(() => program.move_node(course_a, course_b)).toThrow("A program only proposes");
    expect(() => program.archive_node(course_a, true)).toThrow("A program only proposes");
    expect(() => program.remove_node(course_a)).toThrow("A program only proposes");
    expect(() => program.add_node_parent(course_a, course_b)).toThrow("A program only proposes");
    expect(() => program.merge_nodes(course_a, course_b)).toThrow("A program only proposes");
  });
});
