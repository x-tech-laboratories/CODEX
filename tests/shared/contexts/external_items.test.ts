import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import { global_context_id } from "../../../src/shared/contexts/model.ts";
import { item_type, longest_entry_title } from "../../../src/shared/entries/model.ts";
import { entity_type } from "../../../src/shared/graph/model.ts";
import { bind_methods, open_store } from "../../fixtures/store.ts";

function new_store() {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  return { database, calls: bind_methods(() => database, () => undefined) };
}

describe("external items as unified nodes", () => {
  it("mirrors kept and filed external items into entries and entry_parents, preserving user body across collector refreshes", () => {
    const { calls } = new_store();
    const work = calls.add_context("Work");
    const home = calls.add_context("Home");

    const item_id = calls.add_item([work], "links", {
      source_id: "https://example.org/spec",
      kind: "link",
      title: "API Spec",
      snippet: "Version 1",
      uri: "https://example.org/spec",
      status: "open",
      detail: { Owner: "Ada" },
    });

    // Entry row is created with type "item", attributes.external, and collector source.
    const entry_detail = calls.get_entry(item_id);
    expect(entry_detail.entry).toMatchObject({
      id: item_id,
      type: item_type,
      title: "API Spec",
      body: "",
      sources: ["links"],
      attributes: {
        external: {
          collector: "links",
          source_id: "https://example.org/spec",
          kind: "link",
          uri: "https://example.org/spec",
        },
      },
    });

    // Context detail exposes external snapshot and home parent.
    const node = calls.get_context(item_id);
    expect(node.parent_id).toBe(work);
    expect(node.external).toMatchObject({
      id: item_id,
      collector: "links",
      kind: "link",
      title: "API Spec",
      snippet: "Version 1",
      uri: "https://example.org/spec",
      status: "open",
      detail: { Owner: "Ada" },
    });

    // list_contexts hides external items by default and includes them when asked.
    expect(calls.list_contexts(false).some((c) => c.id === item_id)).toBe(false);
    expect(calls.list_contexts(false, true).some((c) => c.id === item_id)).toBe(true);

    // User-owned body survives a collector refresh even when the external title changes.
    calls.change_entry(item_id, { body: "My persistent review notes." });
    calls.add_item([work], "links", {
      source_id: "https://example.org/spec",
      kind: "link",
      title: "API Spec v2",
      snippet: "Version 2",
      uri: "https://example.org/spec",
    });
    expect(calls.get_context(item_id)).toMatchObject({
      name: "API Spec v2",
      body: "My persistent review notes.",
      external: { title: "API Spec v2", snippet: "Version 2" },
    });

    // Filing under a second context adds a clone parent; moving and removing keep parents in lockstep.
    calls.add_item_to_contexts(item_id, [home]);
    expect(calls.get_context(item_id)).toMatchObject({ parent_id: work, also_under: [home] });

    calls.remove_item(work, item_id);
    expect(calls.get_context(item_id)).toMatchObject({ parent_id: home, also_under: [] });

    calls.move_item(home, item_id, work);
    expect(calls.get_context(item_id)).toMatchObject({ parent_id: work, also_under: [] });

    calls.remove_item(work, item_id);
    expect(calls.get_context(item_id).parent_id).toBe(global_context_id);
  });

  it("supports linking external items to entities and filtering them in the graph via include_items", () => {
    const { calls } = new_store();
    const project = calls.add_context("Project");
    const ada = calls.add_entry(entity_type, "Ada", "", { kind: "person" });
    const item_id = calls.add_item([project], "x-tasks", {
      source_id: "t1",
      kind: "task",
      title: "Review PR",
      uri: "x-tasks://t1",
    });

    calls.link_entries(item_id, ada, "about");
    const links = calls.get_node_links(item_id);
    expect(links.links).toHaveLength(1);
    expect(links.links[0]!.other.id).toBe(ada);

    // Excluded from graph by default, included when include_items is true or entry_types asks for "item".
    const default_graph = calls.get_graph(project);
    expect(default_graph.nodes.some((n) => n.id === item_id)).toBe(false);

    const with_items = calls.get_graph(project, { include_items: true });
    expect(with_items.nodes.some((n) => n.id === item_id)).toBe(true);
    expect(with_items.links.some((l) => l.from === item_id && l.to === ada)).toBe(true);

    const only_items = calls.get_graph(project, { entry_types: [item_type] });
    expect(only_items.nodes.map((n) => n.id)).toEqual([item_id]);
  });

  it("truncates overly long external item titles gracefully and falls back to attributes.external on native nodes", () => {
    const { calls } = new_store();
    const project = calls.add_context("Project");
    const long_title = "A".repeat(longest_entry_title + 40);
    const item_id = calls.add_item([project], "links", {
      source_id: "long",
      kind: "link",
      title: long_title,
    });
    expect(calls.get_context(item_id).name.length).toBe(longest_entry_title);

    // Any node (e.g. an entity) can carry an external attribute even without an items snapshot row.
    const ext_entity = calls.add_entry(entity_type, "External Org", "", {
      kind: "organisation",
      external: { collector: "trilium", source_id: "n42", kind: "note", uri: "trilium://n42" },
    });
    expect(calls.get_context(ext_entity).external).toMatchObject({
      id: ext_entity,
      collector: "trilium",
      source_id: "n42",
      kind: "note",
      uri: "trilium://n42",
    });
  });

  it("mirrors per-parent note and feed via onto entry_parents", () => {
    const { database, calls } = new_store();
    const project = calls.add_context("Project");
    const item_id = calls.add_item([project], "links", { source_id: "https://example.org/doc", kind: "link", title: "Doc" }, "Primary spec");

    const row = database.prepare("SELECT note, via FROM entry_parents WHERE child_id = ? AND parent_id = ?").get(item_id, project) as { note: string; via: string };
    expect(row).toEqual({ note: "Primary spec", via: "" });

    calls.set_item_note(project, item_id, "Updated spec");
    const updated = database.prepare("SELECT note, via FROM entry_parents WHERE child_id = ? AND parent_id = ?").get(item_id, project) as { note: string; via: string };
    expect(updated).toEqual({ note: "Updated spec", via: "" });
  });
});
