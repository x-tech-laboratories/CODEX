// The tree read one level at a time in pages, the calls named for nodes, merging two nodes as one change, and the
// errors that say which call does what a model reached for.

import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { no_such_tool_text } from "../../../src/shared/conversations/tool_calls.ts";
import { engine_tools } from "../../../src/shared/conversations/tools.ts";
import { use_host } from "../../../src/shared/host.ts";
import { core_tools, hidden_from_engines, leveled_calls, level_of } from "../../../src/shared/policy/policy.ts";
import { summarize_call } from "../../../src/shared/policy/summaries.ts";
import { local_screen } from "../../../src/shared/privacy/screen.ts";
import { start_fixture } from "../../fixtures/assistant_fixture.ts";
import { bind_methods, open_store } from "../../fixtures/store.ts";

afterEach(async () => {
  await wait_for_runs();
  use_host({ assistant: null });
});

function open_methods() {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  return { database, store: bind_methods(() => database, () => undefined), engine: bind_methods(() => database, () => undefined, "engine") };
}

const link = (id: string, title = id) => ({ source_id: `https://example.org/${id}`, kind: "link", title, uri: `https://example.org/${id}` });

describe("walking the tree", () => {
  it("lists one level a page at a time, with counts, a short line of the user's own words and a mark on a clone", () => {
    const { store, engine } = open_methods();
    const home = store.add_context("Home");
    const kitchen = store.add_context("Kitchen", home);
    store.add_context("Tiles", kitchen);
    store.change_entry(kitchen, { body: "# Where food is made\n\nMore below." });
    store.add_item([kitchen], "links", link("a"));
    for (let at = 0; at < 24; at += 1) store.add_context(`Room ${String(at).padStart(2, "0")}`, home);
    // A body an engine wrote from what it read carries its sources, so no line of it is given.
    const garden = engine.add_entry("note", "Garden", "From what the run read.", {}, null, home, { engine: "fake", model: "m", sources: ["links"] });
    const taxes = store.add_context("Taxes");
    store.add_node_parent(kitchen, taxes);

    const top = store.list_nodes();
    expect(top.parent).toEqual({ id: "global", name: "Global" });
    expect(top.nodes.map((node) => node.name)).toEqual(["Home", "Taxes"]);
    expect(top.nodes[0]).toMatchObject({ type: "note", children: 26, items: 0 });
    expect(top.next_offset).toBeUndefined();

    const first = store.list_nodes(home);
    expect(first).toMatchObject({ total: 26, offset: 0, next_offset: 20 });
    expect(first.nodes).toHaveLength(20);
    expect(first.nodes[0]).toEqual({ id: kitchen, name: "Kitchen", type: "note", children: 1, items: 1, line: "Where food is made" });
    const rest = store.list_nodes(home, 20, 50);
    expect(rest.nodes).toHaveLength(6);
    expect(rest.next_offset).toBeUndefined();
    expect(rest.nodes.find((node) => node.id === garden)!.line).toBeUndefined();
    expect(store.list_nodes(taxes).nodes).toEqual([expect.objectContaining({ id: kitchen, clone: true })]);
    expect(store.list_nodes(home, 0, 500).nodes).toHaveLength(26);
    expect(store.list_nodes(home, 0, 1000).nodes.length).toBeLessThanOrEqual(50);

    expect(store.get_node_path(kitchen).map((step) => step.name)).toEqual(["Global", "Home", "Kitchen"]);
    expect(store.get_node_path("global")).toEqual([{ id: "global", name: "Global", type: "note" }]);
  });

  it("lists a node's items a page at a time with their total, and screens them like any item", () => {
    const { store } = open_methods();
    const kitchen = store.add_context("Kitchen");
    for (let at = 0; at < 25; at += 1) store.add_item([kitchen], "links", link(`l${at}`), at === 0 ? "the first" : "");
    const page = store.list_node_items(kitchen);
    expect(page).toMatchObject({ node: { id: kitchen, name: "Kitchen" }, total: 25, offset: 0, next_offset: 20 });
    expect(page.items[0]).toMatchObject({ collector: "links", kind: "link" });
    const last = store.list_node_items(kitchen, 20);
    expect(last.items).toHaveLength(5);
    expect(last.next_offset).toBeUndefined();
    expect(last.items.find((item) => item.title === "l0")).toMatchObject({ note: "the first" });
  });

  it("offers the walk calls and the calls named for nodes to an engine, and hides those named for contexts", () => {
    const fixture = start_fixture();
    const tools = engine_tools({ database: () => fixture.database, call: async () => null, conversation_id: "c", presence: "conversation", has_outside_content: false, screen: local_screen() });
    const names = tools.definitions.map((tool) => tool.name);
    for (const name of ["list_nodes", "list_node_items", "get_node_path", "add_node", "move_node", "merge_nodes", "rename_node", "archive_node", "remove_node"]) expect(names).toContain(name);
    for (const name of hidden_from_engines) expect(names).not.toContain(name);
    for (const name of ["list_nodes", "list_node_items", "get_node_path", "move_node", "merge_nodes"]) expect(Object.keys(core_tools)).toContain(name);
  });
});

describe("the calls named for nodes", () => {
  it("are the same changes as those named for contexts, at their levels, in the same words", () => {
    const { database, store } = open_methods();
    const home = store.add_context("Home");
    const kitchen = store.add_node("Kitchen", home);
    store.rename_node(kitchen, "Cooking");
    store.move_node(kitchen, null);
    expect(store.get_context(kitchen)).toMatchObject({ name: "Cooking", parent_id: "global" });
    store.archive_node(kitchen, true);
    expect(store.list_nodes().nodes.map((node) => node.name)).toEqual(["Home"]);
    store.set_action_level("move_context", "auto");
    expect(level_of(database, "move_node")).toBe("auto");
    expect(leveled_calls()).not.toContain("move_node");
    expect(leveled_calls()).toContain("merge_nodes");
    expect(summarize_call(database, "move_node", { id: kitchen, parent_id: home })).toBe(summarize_call(database, "move_context", { id: kitchen, parent_id: home }));
    store.remove_node(kitchen);
    expect(() => store.get_context(kitchen)).toThrow("There is no node");
  });

  it("merges one node into another as one change: its children, clones, items, feeds and words, then removes it", () => {
    const { database, store } = open_methods();
    const uni = store.add_context("Uni");
    const university = store.add_context("University");
    const semester = store.add_context("Semester 3", uni);
    const other = store.add_context("Other");
    const clone = store.add_context("Shared", other);
    store.add_node_parent(clone, uni);
    store.change_entry(uni, { body: "Fees and the timetable." });
    store.change_entry(university, { body: "The degree." });
    store.add_item([uni], "links", link("fees"), "the fees");
    store.add_item([uni, university], "links", link("both"));

    store.merge_nodes(uni, university);

    expect(() => store.get_context(uni)).toThrow("There is no node");
    expect(store.get_context(semester).parent_id).toBe(university);
    expect(store.get_context(clone).also_under).toEqual([university]);
    expect(store.get_context(university).body).toBe("The degree.\n\nFees and the timetable.");
    expect(store.list_node_items(university).items.map((item) => [item.title, item.note ?? ""]).sort()).toEqual([
      ["both", ""],
      ["fees", "the fees"],
    ]);
    expect(summarize_call(database, "merge_nodes", { id: semester, into_id: university })).toBe("Merge the note “Semester 3” into the note “University”: what is beneath it and filed under it goes there, then it is removed.");
    expect(() => store.merge_nodes(university, semester)).toThrow("sits beneath");
    expect(() => store.merge_nodes(semester, semester)).toThrow("into itself");
    expect(() => store.merge_nodes("global", university)).toThrow("Global is the root");
  });

  it("preserves entry links on merge, drops self-links/duplicates, caps merged body, and respects entry-type policy levels", () => {
    const { database, store } = open_methods();
    const a = store.add_context("Alpha");
    const b = store.add_context("Beta");
    const c = store.add_context("Gamma");
    store.link_entries(a, c, "related_to");
    store.link_entries(a, b, "depends_on");
    store.merge_nodes(a, b);
    expect(store.get_entry(b).links.map((link) => [link.other.id, link.type])).toEqual([[c, "related_to"]]);

    // Merging two nodes whose combined body exceeds the entry body cap is refused.
    const big1 = store.add_context("Big 1");
    const big2 = store.add_context("Big 2");
    store.change_entry(big1, { body: "a".repeat(1500) });
    store.change_entry(big2, { body: "b".repeat(1500) });
    expect(() => store.merge_nodes(big1, big2)).toThrow("An entry's body is at most");

    // Tree calls targeting non-note entries obey the strictest of their own level and the entry type's level.
    const person = store.add_entry("entity", "Ada", "", { kind: "person" });
    store.set_action_level("remove_context", "auto");
    store.set_action_level("rename_context", "auto");
    store.set_action_level("merge_nodes", "auto");
    store.set_action_level("remove_entry:entity", "restricted");
    store.set_action_level("change_entry:entity", "proposal");
    expect(level_of(database, "remove_node", { id: person })).toBe("restricted");
    expect(level_of(database, "rename_node", { id: person })).toBe("proposal");
    expect(level_of(database, "merge_nodes", { id: person, into_id: b })).toBe("restricted");
    expect(level_of(database, "merge_nodes", { id: b, into_id: person })).toBe("proposal");
    expect(level_of(database, "remove_node", { id: b })).toBe("auto");
  });

  it("is undone whole from the conversation that made it", async () => {
    const fixture = start_fixture();
    const uni = fixture.calls.add_context("Uni");
    const university = fixture.calls.add_context("University");
    const semester = fixture.calls.add_context("Semester 3", uni);
    fixture.calls.add_item([uni], "links", link("fees"));
    fixture.calls.set_action_level("merge_nodes", "auto");
    fixture.set_script(async function* (request) {
      yield { type: "tool_call", id: "m1", name: "merge_nodes", arguments: { id: uni, into_id: university } };
      yield { type: "tool_result", id: "m1", ...(await request.tools.call("merge_nodes", { id: uni, into_id: university }, "m1")) };
      yield { type: "done", text: "Merged." };
    });
    const { conversation_id } = await fixture.calls.send_message(null, "Merge Uni into University");
    await wait_for_runs();
    const answer = fixture.calls.get_conversation(conversation_id).messages[1]!;
    expect(answer.tool_calls[0]).toMatchObject({ name: "merge_nodes", outcome: "ran", applied_by: "engine_auto" });
    fixture.calls.undo_change(answer.id, "m1");
    expect(fixture.calls.get_context(uni).name).toBe("Uni");
    expect(fixture.calls.get_context(semester).parent_id).toBe(uni);
    expect(fixture.calls.list_node_items(uni).total).toBe(1);
  });
});

describe("errors that teach", () => {
  it("say which call moves or merges a node when a model reaches for an attribute, a link or a call that does not exist", () => {
    const { store } = open_methods();
    const home = store.add_context("Home");
    const kitchen = store.add_context("Kitchen");
    expect(() => store.change_entry(kitchen, { attributes: { parent_id: home } })).toThrow("A node's place is not an attribute, so parent_id cannot be set here: move_node moves it");
    expect(() => store.link_entries(home, kitchen, "same_as")).toThrow("To merge two nodes into one, use merge_nodes");
    const ada = store.add_entry("entity", "Ada", "", { kind: "person" });
    const lovelace = store.add_entry("entity", "Ada Lovelace", "", { kind: "person" });
    expect(store.link_entries(ada, lovelace, "same_as")).toBeTruthy();

    expect(no_such_tool_text("merge_contexts")).toContain("Merging two nodes into one is merge_nodes");
    expect(no_such_tool_text("set_parent")).toContain("Moving a node under another is move_node");
    expect(no_such_tool_text("list_tree")).toContain("The tree's calls are named for nodes");
    expect(no_such_tool_text("set_setting")).toBe("There is no tool named set_setting.");
  });
});
