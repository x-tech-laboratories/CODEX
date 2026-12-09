import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import { migrate } from "@x-tech-laboratories/x-app/sql";

import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { entity_type } from "../../../src/shared/graph/model.ts";
import { core_tools, level_of, leveled_calls, offered_api, proposing_calls } from "../../../src/shared/policy/policy.ts";
import { screen_result } from "../../../src/shared/privacy/results.ts";
import { open_screen } from "../../../src/shared/privacy/screen.ts";
import { open_index } from "../../../src/shared/search/index_tables.ts";
import { sync_documents } from "../../../src/shared/search/indexer.ts";
import { search } from "../../../src/shared/search/search.ts";
import { use_host } from "../../../src/shared/host.ts";
import { bind_methods, features, open_store, sync_engine } from "../../fixtures/store.ts";
import { start_fixture, type Fixture } from "../../fixtures/assistant_fixture.ts";

afterEach(async () => {
  await wait_for_runs();
  use_host({ assistant: null });
  use_host({ index: null });
});

function program_of(fixture: Fixture) {
  return bind_methods(() => fixture.database, () => undefined, "program");
}

function entity(fixture: Fixture, title: string, kind = "person", other_names: string[] = []): string {
  return fixture.calls.add_entry(entity_type, title, "", { kind, other_names });
}

// What the engine changes in a conversation, as its script calls it, with what each call answered.
async function by_engine(fixture: Fixture, steps: { name: string; arguments: Record<string, unknown> }[]): Promise<{ conversation_id: string; results: string[] }> {
  const results: string[] = [];
  fixture.set_script(async function* (request) {
    for (const [at, step] of steps.entries()) {
      yield { type: "tool_call", id: `t${at + 1}`, name: step.name, arguments: step.arguments };
      const outcome = await request.tools.call(step.name, step.arguments);
      results.push(outcome.result);
      yield { type: "tool_result", id: `t${at + 1}`, ...outcome };
    }
    yield { type: "done", text: "Done." };
  });
  const { conversation_id } = await fixture.calls.send_message(null, "Remember this.");
  await wait_for_runs();
  return { conversation_id, results };
}

describe("the entity type", () => {
  it("is registered with its kind and other names, and keeps attributes a later version adds", () => {
    const fixture = start_fixture();
    const type = fixture.calls.list_entry_types().find((each) => each.name === entity_type)!;
    expect(type.attributes).toMatchObject({ type: "object", properties: { kind: { enum: ["person", "organisation", "topic", "place", "other"] }, other_names: { type: "array" } }, required: ["kind"] });
    const ada = entity(fixture, "Ada Lovelace", "person", ["Countess"]);
    expect(fixture.calls.get_entry(ada).entry).toMatchObject({ type: entity_type, attributes: { entity: { kind: "person", other_names: ["Countess"] } } });
    expect(() => fixture.calls.add_entry(entity_type, "Nobody")).toThrow("The attributes do not fit a entity entry: kind:");
    expect(() => fixture.calls.add_entry(entity_type, "Mars", "", { kind: "planet" })).toThrow("The attributes do not fit a entity entry");
    // An attribute a newer device writes, such as the moods it carries, is kept as given.
    fixture.calls.change_entry(ada, { attributes: { moods: [{ mood: "calm", strength: 0.5 }] } });
    expect(fixture.calls.get_entry(ada).entry.attributes).toMatchObject({ entity: { kind: "person", moods: [{ mood: "calm", strength: 0.5 }] } });
  });

  it("gives back one already known by its name or another name, of the same kind, and refuses one the user rejected", () => {
    const fixture = start_fixture();
    const program = program_of(fixture);
    const ada = entity(fixture, "Ada Lovelace", "person", ["Countess of Lovelace"]);
    // The user is told of the one already there; a program and an engine are given it back.
    expect(() => entity(fixture, "ada  lovelace")).toThrow(`There is already a entity entry titled “Ada Lovelace” (${ada})`);
    expect(program.add_entry(entity_type, "Countess of Lovelace", "", { kind: "person" })).toBe(ada);
    expect(program.add_entry(entity_type, "Someone", "", { kind: "person", other_names: ["Ada Lovelace"] })).toBe(ada);
    // Nothing is joined on a name alone: one of another kind is another entity.
    const topic = program.add_entry(entity_type, "Ada Lovelace", "", { kind: "topic" });
    expect(topic).not.toBe(ada);
    expect(fixture.calls.get_entry(topic).entry).toMatchObject({ status: "proposed", made_by: "program" });
    // One waiting is given back; once rejected it is not proposed again, and the user making it accepts it.
    expect(program.add_entry(entity_type, "Ada Lovelace", "", { kind: "topic" })).toBe(topic);
    fixture.calls.reject_entry_proposals([topic]);
    expect(() => program.add_entry(entity_type, "ada lovelace", "", { kind: "topic" })).toThrow("rejected the entity entry “Ada Lovelace” before");
    expect(entity(fixture, "Ada Lovelace", "topic")).toBe(topic);
    expect(fixture.calls.get_entry(topic).entry.status).toBe("accepted");
    // A rename may not take a name in use within the kind.
    const bob = entity(fixture, "Bob");
    expect(() => fixture.calls.change_entry(bob, { title: "Ada Lovelace" })).toThrow("There is already a entity entry titled “Ada Lovelace”");
    fixture.calls.change_entry(bob, { title: "Bob Smith", attributes: { other_names: ["Robert"] } });
    expect(fixture.calls.get_entry(bob).entry).toMatchObject({ title: "Bob Smith", attributes: { entity: { kind: "person", other_names: ["Robert"] } } });
    expect(() => fixture.calls.change_entry(bob, { attributes: { kind: "topic" }, title: "Ada Lovelace" })).toThrow("There is already a entity entry titled");
  });

  it("starts each write at proposal under the action policy, and an engine's add gives back the one known", async () => {
    const fixture = start_fixture();
    expect(leveled_calls()).toEqual(expect.arrayContaining(["add_entry:entity", "change_entry:entity", "link_entries:entity", "unlink_entries:entity", "remove_entry:entity"]));
    expect(level_of(fixture.database, "add_entry", { type: entity_type })).toBe("proposal");
    const ada = entity(fixture, "Ada");
    const first = await by_engine(fixture, [{ name: "add_entry", arguments: { type: entity_type, title: "Grace Hopper", attributes: { kind: "person" } } }]);
    expect(first.results[0]).toContain("approval");
    const [waiting] = fixture.calls.list_proposals(first.conversation_id, "waiting");
    expect(waiting).toMatchObject({ method: "add_entry", summary: "Add the entity entry “Grace Hopper”." });

    fixture.calls.set_action_level("add_entry:entity", "auto");
    fixture.calls.set_action_level("link_entries:entity", "auto");
    const second = await by_engine(fixture, [
      { name: "add_entry", arguments: { type: entity_type, title: "ada", attributes: { kind: "person" } } },
      { name: "add_entry", arguments: { type: entity_type, title: "Analytical Engine", attributes: { kind: "topic" } } },
    ]);
    expect(second.results[0]).toContain(ada);
    const engine = fixture.calls.list_entries({ type: entity_type }).find((each) => each.title === "Analytical Engine")!;
    expect(engine).toMatchObject({ status: "accepted", made_by: "engine", engine: "fake", model: "fake-model" });
    await by_engine(fixture, [{ name: "link_entries", arguments: { from: ada, to: engine.id, type: "related_to" } }]);
    expect(fixture.calls.get_node_links(ada).links).toMatchObject([{ made_by: "engine", other: { id: engine.id } }]);
  });

  it("is written only through the entries' calls: the old graph's proposing calls are gone", () => {
    for (const gone of ["propose_entity", "propose_link", "propose_link_drop", "reject_graph_proposals", "list_graph_proposals", "get_node_links", "suggest_links"]) {
      expect(offered_api[gone]).toBeUndefined();
      expect(core_tools[gone]).toBeUndefined();
      expect(proposing_calls.has(gone)).toBe(false);
    }
    expect(Object.keys(core_tools)).toEqual(expect.arrayContaining(["search_entries", "get_entry", "add_entry", "link_entries", "unlink_entries"]));
    for (const kept of ["accept_entry_proposals", "reject_entry_proposals", "remove_entry_link", "join_entities", "get_graph"]) expect(offered_api[kept]).toBeUndefined();
  });
});

describe("joining entities", () => {
  it("reads a joined group as its earliest entity with every name, until the join is undone", () => {
    const fixture = start_fixture();
    const garden = fixture.calls.add_context("Garden");
    const ada = entity(fixture, "Ada Lovelace", "person", ["Countess"]);
    const king = entity(fixture, "Ada King");
    const note = fixture.calls.add_entry("note", "Letters", "The letters Ada wrote.");
    fixture.calls.move_context(note, garden);
    fixture.calls.link_entries(note, king, "about");
    const join = fixture.calls.join_entities(king, ada);
    expect(() => fixture.calls.join_entities(ada, note)).toThrow("Only two entities are joined as one.");

    const view = fixture.calls.get_graph(garden);
    const node = view.nodes.find((each) => each.type === entity_type)!;
    expect(node).toMatchObject({ id: ada, label: "Ada Lovelace", other_names: ["Countess", "Ada King"], own_other_names: ["Countess"], joined: [{ id: king, name: "Ada King", link_id: join }] });
    expect(view.links.find((link) => link.type === "about")).toMatchObject({ from: note, to: ada });
    expect(view.links.some((link) => link.type === "same_as")).toBe(false);
    expect(fixture.calls.get_node_links(king).node.id).toBe(ada);

    fixture.calls.remove_entry_link(join);
    expect(fixture.calls.get_node_links(king).node).toMatchObject({ id: king, joined: [] });
    expect(fixture.calls.get_graph(garden).nodes.map((each) => each.label)).toEqual(expect.arrayContaining(["Ada King", "Letters"]));
  });

  it("from a program is only proposed, and an engine's join removed is kept as rejected", () => {
    const fixture = start_fixture();
    const ada = entity(fixture, "Ada");
    const king = entity(fixture, "Ada King");
    const proposed = program_of(fixture).join_entities(ada, king);
    expect(fixture.calls.get_node_links(ada)).toMatchObject({ node: { joined: [] }, links: [{ id: proposed, status: "proposed", made_by: "program" }] });
    fixture.database.prepare("UPDATE entry_links SET made_by = 'engine', status = 'accepted' WHERE id = ?").run(proposed);
    fixture.calls.remove_entry_link(proposed);
    expect(fixture.calls.get_node_links(ada).links).toMatchObject([{ id: proposed, status: "rejected" }]);
    expect(fixture.calls.list_entry_decision_counts()).toEqual([{ made_by: "engine", rule: "", engine: "", model: "", accepted: 0, rejected: 1 }]);
  });
});

describe("links and decisions", () => {
  it("close, go or stay rejected, and each decision is logged by its maker", () => {
    const fixture = start_fixture();
    const program = program_of(fixture);
    const ada = entity(fixture, "Ada");
    const note = fixture.calls.add_entry("note", "Letters");
    const mine = fixture.calls.link_entries(note, ada, "about");
    fixture.calls.unlink_entries(mine);
    expect(fixture.calls.get_node_links(ada).links[0]!.valid_until).not.toBe("");
    fixture.calls.remove_entry_link(mine);
    expect(fixture.calls.get_node_links(ada).links).toEqual([]);

    const proposed = program.add_entry("note", "Garden plans");
    const link = program.link_entries(proposed, ada, "about");
    expect(() => program.remove_entry_link(mine)).toThrow("There is no link");
    fixture.calls.accept_entry_proposals([link]);
    expect(fixture.calls.get_entry(proposed).entry.status).toBe("accepted");
    expect(() => program.remove_entry_link(link)).toThrow("A program only proposes");
    const other = program.link_entries(note, ada, "related_to");
    program.remove_entry_link(other);
    expect(fixture.calls.get_node_links(ada).links.map((each) => each.id)).toEqual([link]);
    expect(fixture.calls.list_entry_decision_counts()).toEqual([{ made_by: "program", rule: "", engine: "", model: "", accepted: 2, rejected: 0 }]);
  });
});

describe("the graph as drawn", () => {
  function garden_of(fixture: Fixture) {
    const garden = fixture.calls.add_context("Garden");
    const beds = fixture.calls.add_context("Beds", garden);
    const shed = fixture.calls.add_context("Shed");
    const seeds = fixture.calls.add_entry("note", "Seed orders", "Where the seed orders are kept.");
    fixture.calls.move_context(seeds, beds);
    const ada = entity(fixture, "Ada");
    fixture.calls.link_entries(seeds, ada, "about");
    const tools = fixture.calls.add_entry("note", "Tools");
    fixture.calls.move_context(tools, shed);
    return { garden, beds, shed, seeds, ada, tools };
  }

  it("holds a node, every node beneath it and the entries linked to those, with the tree beside them", () => {
    const fixture = start_fixture();
    const { garden, beds, shed, seeds, ada, tools } = garden_of(fixture);
    const view = fixture.calls.get_graph(garden);
    expect(view.nodes.map((node) => node.id)).toEqual([garden, beds, seeds, ada]);
    expect(view.nodes[0]).toMatchObject({ type: "note", label: "Garden" });
    expect(view.nodes.find((node) => node.id === ada)).toMatchObject({ type: entity_type, kind: "person", link_count: 1 });
    expect(view.structure).toEqual([
      { from: garden, to: beds },
      { from: beds, to: seeds },
    ]);
    expect(view.links.map((link) => [link.from, link.type, link.to])).toEqual([[seeds, "about", ada]]);
    expect(view.nodes.map((node) => node.id)).not.toContain(tools);

    // The whole graph is every node in use, but archived and retired ones.
    fixture.calls.set_context_archived(shed, true);
    fixture.calls.retire_entry(tools);
    const whole = fixture.calls.get_graph(null);
    expect(whole.nodes.map((node) => node.id)).toEqual(expect.arrayContaining(["global", garden, beds, seeds, ada]));
    expect(whole.nodes.map((node) => node.id)).not.toContain(shed);
    expect(whole.nodes.map((node) => node.id)).not.toContain(tools);
    expect(whole.structure).toEqual(expect.arrayContaining([{ from: "global", to: garden }, { from: garden, to: beds }]));
    expect(fixture.calls.get_graph("global").nodes).toHaveLength(whole.nodes.length);
    expect(() => fixture.calls.get_graph("nowhere")).toThrow("There is no node nowhere in the tree.");
  });

  it("filters by entry type, link type and status, and caps the entries with how many more there are", () => {
    const fixture = start_fixture();
    const program = program_of(fixture);
    const { garden, beds, seeds, ada } = garden_of(fixture);
    const bob = program.add_entry(entity_type, "Bob", "", { kind: "person" });
    const proposed = program.link_entries(seeds, bob, "about");

    expect(fixture.calls.get_graph(garden, { entry_types: [entity_type] }).nodes.map((node) => node.id)).toEqual([ada, bob]);
    expect(fixture.calls.get_graph(garden, { link_types: ["related_to"] }).links).toEqual([]);
    const accepted = fixture.calls.get_graph(garden, { statuses: ["accepted"] });
    expect(accepted.nodes.map((node) => node.id)).not.toContain(bob);
    expect(accepted.links.map((link) => link.id)).not.toContain(proposed);
    expect(fixture.calls.get_graph(garden, { statuses: ["proposed"] }).links.map((link) => link.id)).toEqual([proposed]);
    fixture.calls.reject_entry_proposals([bob]);
    expect(fixture.calls.get_graph(garden).nodes.map((node) => node.id)).not.toContain(bob);
    expect(fixture.calls.get_graph(garden, { statuses: ["rejected"] }).links.map((link) => link.id)).toEqual([proposed]);

    fixture.calls.unlink_entries(fixture.calls.get_node_links(ada).links[0]!.id);
    expect(fixture.calls.get_graph(garden).nodes.map((node) => node.id)).not.toContain(ada);
    expect(fixture.calls.get_graph(garden, { include_closed: true }).nodes.map((node) => node.id)).toContain(ada);

    const capped = fixture.calls.get_graph(garden, { limit: 2, include_closed: true });
    expect(capped.nodes.map((node) => node.id)).toEqual([garden, beds]);
    expect(capped).toMatchObject({ hidden_nodes: 2, hidden_links: 1 });
  });

  it("gives an entry's links and the items it references, each with what CODEX keeps of it", () => {
    const fixture = start_fixture();
    const { garden, seeds } = garden_of(fixture);
    const task = fixture.calls.add_item([garden], "x-tasks", { source_id: "t1", kind: "task", title: "Order seeds", uri: "x-tasks://task/t1" });
    fixture.calls.add_entry_reference(seeds, task, "the order");
    fixture.calls.add_entry_reference(seeds, "trilium:n9", "notes on suppliers");
    const { node, links, references } = fixture.calls.get_node_links(seeds);
    expect(node).toMatchObject({ id: seeds, type: "note", body: "Where the seed orders are kept.", link_count: 1 });
    expect(links.map((link) => [link.direction, link.type, link.other.label])).toEqual([["out", "about", "Ada"]]);
    expect(references).toMatchObject([
      { item_id: task, note: "the order", title: "Order seeds", kind: "task", collector: "x-tasks", uri: "x-tasks://task/t1" },
      { item_id: "trilium:n9", note: "notes on suppliers", title: "", uri: "" },
    ]);
    expect(() => fixture.calls.get_node_links("nothing")).toThrow("There is no entry nothing.");
  });
});

describe("the search index", () => {
  function index_of(fixture: Fixture): DatabaseSync {
    const index = new DatabaseSync(":memory:");
    open_index(index);
    use_host({ index: { database: () => fixture.database, index: () => index } });
    return index;
  }

  it("holds every node by its title, type and body, placed under its parents, screened by its sources", async () => {
    const fixture = start_fixture();
    const garden = fixture.calls.add_context("Garden");
    const ada = entity(fixture, "Ada Lovelace", "person", ["Countess"]);
    fixture.calls.move_context(ada, garden);
    const letters = fixture.calls.add_entry("note", "Letters", "The countess wrote about engines.");
    const retired = fixture.calls.add_entry("note", "Old countess notes");
    fixture.calls.retire_entry(retired);
    fixture.database.prepare("UPDATE entries SET sources = ? WHERE id = ?").run(JSON.stringify(["links"]), letters);
    const index = index_of(fixture);
    await sync_documents(fixture.database, index);

    const hits = await search(fixture.database, index, "countess");
    expect(hits.map((hit) => [hit.kind, hit.id]).sort()).toEqual([["entry", ada], ["entry", letters]].sort());
    expect(hits.find((hit) => hit.id === ada)).toMatchObject({ title: "Ada Lovelace", item_kind: entity_type, where: [{ id: garden, name: "Garden" }], sources: [] });
    expect(await search(fixture.database, index, "countess", garden)).toMatchObject([{ id: ada }]);
    // A node that was a context is an entry like any other.
    expect((await search(fixture.database, index, "garden")).map((hit) => [hit.kind, hit.id])).toEqual([["entry", garden]]);

    const screen = await open_screen(fixture.database, true);
    const screened = screen_result(fixture.database, screen, "search_index", ["countess"], hits);
    expect((screened.value as { id: string }[]).map((hit) => hit.id)).toEqual([ada]);
    expect(screened.withheld.get("links")).toBe(1);
  });
});

describe("sync between devices", () => {
  const pushed = new WeakMap<object, number>();
  function push(from: Fixture, to: Fixture): void {
    const outgoing = sync_engine.collect_changes_since(from.database, pushed.get(from.database) ?? 0, "");
    pushed.set(from.database, outgoing.up_to_seq);
    sync_engine.apply_changes(to.database, outgoing.changes);
  }

  it("carries entities, their links and the log of decisions", () => {
    const laptop = start_fixture();
    const garden = laptop.calls.add_context("Garden");
    const ada = entity(laptop, "Ada");
    laptop.calls.move_context(ada, garden);
    const bob = program_of(laptop).add_entry(entity_type, "Bob", "", { kind: "person" });
    laptop.calls.accept_entry_proposals([bob]);
    const server = start_fixture();
    push(laptop, server);
    expect(server.calls.get_graph(garden).nodes.map((node) => node.label)).toEqual(["Garden", "Ada"]);
    expect(server.calls.list_entry_decision_counts()).toEqual([{ made_by: "program", rule: "", engine: "", model: "", accepted: 1, rejected: 0 }]);
  });
});

describe("History", () => {
  it("keeps an entity as an entry, so a removed one comes back with its links", () => {
    const fixture = start_fixture();
    const ada = entity(fixture, "Ada");
    const note = fixture.calls.add_entry("note", "Letters");
    fixture.calls.link_entries(note, ada, "about");
    fixture.calls.change_entry(ada, { title: "Ada L" });
    expect(fixture.calls.list_item_history("entry", ada)[0]).toMatchObject({ change: "edited", item_name: "Ada L", summary: "entity, 1 link, 0 items" });
    fixture.calls.remove_entry(ada);
    const deleted = fixture.calls.list_item_history("entry", ada).find((version) => version.change === "deleted")!;
    fixture.calls.restore_item_version("entry", deleted.id);
    expect(fixture.calls.get_node_links(ada).links.map((link) => link.other.label)).toEqual(["Letters"]);
  });
});

describe("upgrading from the old graph", () => {
  // The steps each feature had run in the release before the graph moved onto the entries.
  const steps_before: Record<string, number> = { graph: 1, maintenance: 1 };

  function old_database(): DatabaseSync {
    const database = new DatabaseSync(":memory:");
    database.exec("PRAGMA foreign_keys = ON");
    for (const feature of features) migrate(database, feature.migrations.slice(0, steps_before[feature.id] ?? feature.migrations.length), { owner: feature.id });
    return database;
  }

  const at = "2026-11-29T10:00:00.000Z";
  const version_table = (kind: string) => `CREATE TABLE ${kind}_history_versions (id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE, item_id TEXT NOT NULL, changed_at TEXT NOT NULL, kind TEXT NOT NULL, site TEXT NOT NULL, restored_from TEXT, snapshot TEXT NOT NULL)`;

  it("drops the old tables and their History, and opens with old context versions that hold the old links", () => {
    const database = old_database();
    database.prepare("INSERT INTO graph_entities (id, kind, name, status, made_by, created_at) VALUES ('e1', 'person', 'Ada', 'accepted', 'user', ?)").run(at);
    database.prepare("INSERT INTO graph_links (id, from_kind, from_id, to_kind, to_id, type, status, made_by, recorded_at) VALUES ('l1', 'context', 'global', 'entity', 'e1', 'about', 'accepted', 'user', ?)").run(at);
    database.prepare("INSERT INTO graph_decisions (id, target, target_id, made_by, decision, decided_at) VALUES ('d1', 'entity', 'e1', 'engine', 'accepted', ?)").run(at);
    for (const kind of ["entity", "link"]) {
      database.exec(version_table(kind));
      database.exec(`CREATE TABLE ${kind}_history_versions_pending (item_id TEXT PRIMARY KEY) WITHOUT ROWID`);
    }
    database.prepare("INSERT INTO entity_history_versions (uid, item_id, changed_at, kind, site, snapshot) VALUES ('v1', 'e1', ?, 'created', '', ?)").run(at, JSON.stringify({ graph_entities: [{ id: "e1", name: "Ada" }], graph_links: [] }));

    open_store(database);
    const calls = bind_methods(() => database, () => undefined);
    const tables = (database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((row) => row.name);
    for (const gone of ["graph_entities", "graph_links", "graph_decisions", "entity_history_versions", "link_history_versions", "maintenance_contexts"]) expect(tables).not.toContain(gone);
    expect(tables).toContain("entry_decisions");
    expect(calls.list_recent_changes(50).every((change) => change.kind !== "entity" && change.kind !== "link")).toBe(true);

    // A context's version kept with the old graph's links is put back without them, as the note it is now.
    const shed = calls.add_context("Big shed");
    const entry = { ...(database.prepare("SELECT * FROM entries WHERE id = ?").get(shed) as Record<string, unknown>), type: "context", title: "Shed", attributes: JSON.stringify({ parent_id: "global", position: 0 }) };
    const snapshot = { contexts: [{ id: shed, parent_id: "global", name: "Shed", position: 0, is_archived: 0, created_at: at }], entries: [entry], context_items: [], context_feeds: [], entry_links: [], graph_links: [{ id: "l2", from_kind: "context", from_id: shed, to_kind: "entity", to_id: "e1", type: "about" }] };
    database.prepare("INSERT INTO context_history_versions (uid, item_id, changed_at, kind, site, snapshot) VALUES ('old-shed', ?, ?, 'edited', '', ?)").run(shed, at, JSON.stringify(snapshot));
    calls.restore_item_version("context", "old-shed");
    expect(calls.get_entry(shed).entry.type).toBe("note");
    expect(calls.get_context(shed).name).toBe("Shed");
    expect(calls.get_graph(null).nodes.map((node) => node.label)).toContain("Shed");
  });
});
