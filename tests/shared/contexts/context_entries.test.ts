import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import { memory_type } from "../../../src/shared/entries/model.ts";
import { leveled_calls } from "../../../src/shared/policy/policy.ts";
import { bind_methods, open_store } from "../../fixtures/store.ts";

function open_methods() {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  return { database, store: bind_methods(() => database, () => undefined), program: bind_methods(() => database, () => undefined, "program") };
}

describe("a context as an entry", () => {
  it("keeps its name as the entry's title and its place in the tree and archived flag as attributes, its guidance as entries part_of it", async () => {
    const { store } = open_methods();
    const kitchen = store.add_context("Kitchen");
    const tiles = store.add_context("Tiles", kitchen);
    store.set_context_notes(tiles, "Blue ones");
    store.set_context_archived(tiles, true);

    expect(store.get_entry(tiles).entry).toMatchObject({ type: "context", title: "Tiles", body: "", status: "accepted", made_by: "user", attributes: { parent_id: kitchen, position: 0, archived: true } });
    expect(store.get_entry(tiles).entry.attributes).not.toHaveProperty("notes");
    const guidance = await store.get_guidance(`context:${tiles}`);
    expect(guidance.text).toBe("Blue ones");
    expect(store.get_entry(guidance.entry_ids[0]!).links.map((link) => [link.type, link.other.id])).toEqual([["part_of", tiles]]);
    expect(store.list_entry_types().find((type) => type.name === "context")).toBeDefined();
    // The same name may stand in two places in the tree.
    expect(store.get_context(store.add_context("Tiles", null)).name).toBe("Tiles");
  });

  it("is refused by the generic entry calls, which name the context calls instead, while links to it are made as to any entry", () => {
    const { store, program } = open_methods();
    const kitchen = store.add_context("Kitchen");
    const refusal = "A context entry is written only with the context calls";
    expect(() => store.add_entry("context", "Shed")).toThrow(refusal);
    expect(() => program.add_entry("context", "Shed")).toThrow(refusal);
    expect(() => store.change_entry(kitchen, { attributes: { parent_id: kitchen } })).toThrow(refusal);
    expect(() => store.retire_entry(kitchen)).toThrow(refusal);
    expect(() => store.restore_entry(kitchen)).toThrow(refusal);
    expect(() => store.remove_entry(kitchen)).toThrow(refusal);
    expect(() => store.add_entry_reference(kitchen, "x-tasks:t1")).toThrow(refusal);
    expect(() => store.remove_entry("global")).toThrow("one CODEX keeps");
    expect(store.list_contexts().map((context) => context.id)).toEqual(["global", kitchen]);

    const tidying = store.add_entry(memory_type, "Tidying");
    store.link_entries(tidying, kitchen, "part_of");
    expect(store.get_entry(kitchen).links.map((link) => [link.other.id, link.direction])).toEqual([[tidying, "in"]]);

    // The action policy offers no level for a call that refuses contexts, and keeps the one for linking.
    expect(leveled_calls()).not.toContain("add_entry:context");
    expect(leveled_calls()).not.toContain("change_entry:context");
    expect(leveled_calls()).toContain("link_entries:context");
  });

  it("lists the entries that belong to a context by an accepted, open part_of link, and those of the contexts beneath it when asked", () => {
    const { store, program } = open_methods();
    const kitchen = store.add_context("Kitchen");
    const tiles = store.add_context("Tiles", kitchen);
    const garden = store.add_context("Garden");
    const [cleaning, grout, watering, waiting, ended] = ["Cleaning", "Grout", "Watering", "Waiting", "Ended"].map((title) => store.add_entry(memory_type, title));
    store.link_entries(cleaning!, kitchen, "part_of");
    store.link_entries(grout!, tiles, "part_of");
    store.link_entries(watering!, garden, "part_of");
    store.link_entries(cleaning!, garden, "related_to");
    const proposed = program.add_entry(memory_type, "Proposed");
    program.link_entries(proposed, kitchen, "part_of");
    store.unlink_entries(store.link_entries(ended!, kitchen, "part_of"));
    void waiting;

    const titles = (filter: Parameters<typeof store.list_entries>[0]) =>
      store
        .list_entries(filter)
        .map((entry) => entry.title)
        .sort();
    expect(titles({ context_id: kitchen })).toEqual(["Cleaning"]);
    expect(titles({ context_id: kitchen, include_beneath: true })).toEqual(["Cleaning", "Grout"]);
    expect(titles({ context_id: "global", include_beneath: true })).toEqual(["Cleaning", "Grout", "Watering"]);
    expect(titles({ context_id: "global" })).toEqual([]);
    expect(titles({ context_id: kitchen, type: "context" })).toEqual([]);
    expect(() => store.list_entries({ context_id: "nowhere" })).toThrow("There is no context nowhere.");
  });

  it("keeps a version in History for a change to the tree, none for moving a card, and comes back with its items and links once removed", () => {
    const { store } = open_methods();
    const kitchen = store.add_context("Kitchen");
    const tiles = store.add_context("Tiles", kitchen);
    store.add_item([kitchen], "links", { source_id: "https://example.org/tiles", kind: "link", title: "Tile shop", uri: "https://example.org/tiles" }, "where to buy");
    const tidying = store.add_entry(memory_type, "Tidying");
    store.link_entries(tidying, kitchen, "part_of");
    const before = store.list_item_history("context", kitchen).length;

    store.set_context_view(kitchen, "cards");
    store.set_card_places(kitchen, [{ id: "links:https://example.org/tiles", x: 0, y: 0, w: 3, h: 2 }]);
    expect(store.list_item_history("context", kitchen)).toHaveLength(before);
    expect(store.list_item_history("entry", kitchen)).toEqual([]);
    store.rename_context(kitchen, "Kitchen");
    expect(store.list_item_history("context", kitchen)).toHaveLength(before);

    store.remove_context(kitchen);
    expect(store.list_contexts().map((context) => context.id)).toEqual(["global"]);
    expect(store.get_entry(tidying).links).toEqual([]);
    const deleted = store.list_item_history("context", kitchen)[0]!;
    expect(deleted).toMatchObject({ change: "deleted", item_name: "Kitchen", summary: "1 item" });
    store.restore_item_version("context", deleted.id);
    store.restore_item_version("context", store.list_item_history("context", tiles)[0]!.id);

    expect(store.get_context(kitchen)).toMatchObject({ name: "Kitchen", view: "list", items: [{ title: "Tile shop", note: "where to buy" }] });
    expect(store.get_entry(tidying).links.map((link) => link.other.id)).toEqual([kitchen]);
    expect(store.list_contexts().map((context) => [context.id, context.parent_id])).toEqual([
      ["global", null],
      [kitchen, "global"],
      [tiles, kitchen],
    ]);
  });

  it("carries its view, card places and the group its children were made from through an export", () => {
    const { store } = open_methods();
    const kitchen = store.add_context("Kitchen");
    store.set_context_view(kitchen, "grouped");
    store.set_card_places(kitchen, [{ id: "x", x: 1, y: 2, w: 3, h: 4 }]);
    const exported = store.export_contexts();
    expect(exported.tables.contexts.find((row) => row.id === kitchen)).toMatchObject({ name: "Kitchen", parent_id: "global", is_archived: 0 });

    const other = open_methods().store;
    other.import_contexts(JSON.stringify(exported));
    expect(other.get_context(kitchen)).toMatchObject({ name: "Kitchen", view: "grouped", card_places: [{ id: "x", x: 1, y: 2, w: 3, h: 4 }] });
    // Importing the same file again changes nothing.
    const versions = other.list_item_history("context", kitchen).length;
    other.import_contexts(JSON.stringify(exported));
    expect(other.list_item_history("context", kitchen)).toHaveLength(versions);
  });
});
