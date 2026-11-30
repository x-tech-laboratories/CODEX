import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { longest_entry_body, longest_entry_title, memory_type } from "../../../src/shared/entries/model.ts";
import { checked_attributes, entry_type, register_entry_type } from "../../../src/shared/entries/types.ts";
import { ensure_fixed_entry } from "../../../src/shared/entries/writing.ts";
import { brings_outside_content, level_of, leveled_calls, offered_api, split_key } from "../../../src/shared/policy/policy.ts";
import { sources_named, summarize_call } from "../../../src/shared/policy/summaries.ts";
import { screen_result } from "../../../src/shared/privacy/results.ts";
import { open_screen } from "../../../src/shared/privacy/screen.ts";
import { use_host } from "../../../src/shared/host.ts";
import { bind_methods, sync_engine } from "../../fixtures/store.ts";
import { start_fixture, type Fixture } from "../../fixtures/assistant_fixture.ts";

afterEach(async () => {
  await wait_for_runs();
  use_host({ assistant: null });
});

// A type with attributes of its own, as a later feature registers one, starting every change at the default level.
register_entry_type({
  name: "test_place",
  description: "A place, for these tests.",
  attributes: z.strictObject({ city: z.string().min(1), floors: z.number().int().optional() }),
});

function program_of(fixture: Fixture) {
  return bind_methods(() => fixture.database, () => undefined, "program");
}

// What the engine changes in a conversation, as its script calls it, with the conversation and the reply's message.
async function by_engine(fixture: Fixture, steps: { name: string; arguments: Record<string, unknown> }[], context_id: string | null = null): Promise<{ conversation_id: string; message_id: string; results: string[] }> {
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
  const { conversation_id } = await fixture.calls.send_message(context_id, "Remember this.");
  await wait_for_runs();
  const replies = fixture.calls.get_conversation(conversation_id).messages.filter((message) => message.role === "assistant");
  return { conversation_id, message_id: replies.at(-1)!.id, results };
}

describe("the type registry", () => {
  it("lists memory and a registered type with the shape of their attributes, refusing unknown types and bad attributes", () => {
    const fixture = start_fixture();
    const types = fixture.calls.list_entry_types();
    expect(types.map((type) => type.name)).toEqual(expect.arrayContaining([memory_type, "test_place"]));
    expect(types.find((type) => type.name === "test_place")!.attributes).toMatchObject({ type: "object", properties: { city: { type: "string" } }, required: ["city"] });

    const place = fixture.calls.add_entry("test_place", "Office", "Where the user works.", { city: "Oslo", floors: 3 });
    expect(fixture.calls.get_entry(place).entry).toMatchObject({ type: "test_place", attributes: { city: "Oslo", floors: 3 } });
    expect(() => fixture.calls.add_entry("planet", "Mars")).toThrow('There is no entry type "planet"; the types are');
    expect(() => fixture.calls.add_entry("test_place", "Home")).toThrow("The attributes do not fit a test_place entry: city:");
    expect(() => fixture.calls.add_entry("test_place", "Home", "", { city: "Oslo", colour: "red" })).toThrow("The attributes do not fit a test_place entry");
    expect(() => fixture.calls.add_entry(memory_type, "Plants", "", { anything: 1 })).toThrow("The attributes do not fit a memory entry");
    expect(() => fixture.calls.change_entry(place, { attributes: { city: "" } })).toThrow("The attributes do not fit a test_place entry: city:");
    // Attributes change key by key, a key given as null removed.
    fixture.calls.change_entry(place, { attributes: { city: "Bergen" } });
    expect(fixture.calls.get_entry(place).entry.attributes).toEqual({ city: "Bergen", floors: 3 });
    fixture.calls.change_entry(place, { attributes: { floors: null } });
    expect(fixture.calls.get_entry(place).entry.attributes).toEqual({ city: "Bergen" });
    expect(() => fixture.calls.change_entry(place, { attributes: { city: null } })).toThrow("The attributes do not fit a test_place entry: city:");
    expect(() => fixture.calls.change_entry(place, { attributes: [] as never })).toThrow("Give the attributes as an object");

    expect(() => register_entry_type({ name: "Bad Name", description: "", attributes: z.strictObject({}) })).toThrow("lower-case words joined by underscores");
    expect(checked_attributes(entry_type(memory_type), undefined)).toEqual({});
  });
});

describe("entries the user writes", () => {
  it("are accepted at once, capped in title and body, changed, retired, restored and removed", () => {
    const fixture = start_fixture();
    const id = fixture.calls.add_entry(memory_type, "  Apartment   cleaning ", "The user tidies daily.");
    expect(fixture.calls.get_entry(id).entry).toMatchObject({ title: "Apartment cleaning", body: "The user tidies daily.", status: "accepted", made_by: "user", sources: [], retired_at: "", is_fixed: false });
    expect(() => fixture.calls.add_entry(memory_type, "apartment cleaning")).toThrow(`There is already a memory entry titled “Apartment cleaning” (${id})`);
    expect(() => fixture.calls.add_entry(memory_type, " ")).toThrow("Give the entry a title.");

    expect(fixture.calls.add_entry(memory_type, "Full", "x".repeat(longest_entry_body))).toBeTruthy();
    expect(() => fixture.calls.add_entry(memory_type, "Too long", "x".repeat(longest_entry_body + 1))).toThrow(`An entry's body is at most ${longest_entry_body} characters; this one is ${longest_entry_body + 1}.`);
    expect(() => fixture.calls.add_entry(memory_type, "y".repeat(longest_entry_title + 1))).toThrow(`An entry's title is at most ${longest_entry_title} characters`);
    expect(() => fixture.calls.change_entry(id, { body: "x".repeat(longest_entry_body + 1) })).toThrow("An entry's body is at most");
    expect(() => fixture.calls.change_entry(id, { title: "Full" })).toThrow("There is already a memory entry titled “Full”");

    fixture.calls.change_entry(id, { title: "Tidying", body: "Daily at 08:00." });
    fixture.calls.change_entry(id, {});
    expect(fixture.calls.get_entry(id).entry).toMatchObject({ title: "Tidying", body: "Daily at 08:00." });

    fixture.calls.retire_entry(id);
    expect(() => fixture.calls.retire_entry(id)).toThrow("already retired");
    expect(fixture.calls.list_entries({ type: memory_type }).map((entry) => entry.title)).toEqual(["Full"]);
    expect(fixture.calls.list_entries({ type: memory_type, include_retired: true }).map((entry) => entry.title).sort()).toEqual(["Full", "Tidying"]);
    expect(fixture.calls.search_entries("08:00")).toEqual([]);
    fixture.calls.restore_entry(id);
    expect(() => fixture.calls.restore_entry(id)).toThrow("not retired");
    expect(fixture.calls.search_entries("DAILY tidying").map((entry) => entry.id)).toEqual([id]);
    expect(fixture.calls.search_entries("daily", "test_place")).toEqual([]);
    expect(() => fixture.calls.search_entries("  ")).toThrow("Give some words");
    expect(fixture.calls.list_entries({}, 1)).toHaveLength(1);
    expect(() => fixture.calls.list_entries({ status: "lost" as never })).toThrow("An entry's status is one of");

    fixture.calls.remove_entry(id);
    expect(() => fixture.calls.get_entry(id)).toThrow(`There is no entry ${id}.`);
  });

  it("keep an entry CODEX made under a fixed id once, which cannot be removed", () => {
    const fixture = start_fixture();
    ensure_fixed_entry(fixture.database, { id: "user", type: memory_type, title: "The user" });
    ensure_fixed_entry(fixture.database, { id: "user", type: memory_type, title: "Someone else" });
    expect(fixture.calls.get_entry("user").entry).toMatchObject({ id: "user", title: "The user", status: "accepted", made_by: "rule", rule: "fixed", is_fixed: true });
    expect(() => fixture.calls.remove_entry("user")).toThrow("is one CODEX keeps, so it cannot be removed");
    expect(fixture.calls.reject_entry_proposals(["user"])).toEqual({ accepted: 0, rejected: 0, skipped: ["user"] });
  });
});

describe("who decides", () => {
  it("a program only proposes, given back while it waits and refused once rejected, and changes only what it proposed", () => {
    const fixture = start_fixture();
    const program = program_of(fixture);
    const mine = fixture.calls.add_entry(memory_type, "Garden");
    const proposed = program.add_entry(memory_type, "Seeds", "Ordered in spring.");
    expect(fixture.calls.get_entry(proposed).entry).toMatchObject({ status: "proposed", made_by: "program" });
    expect(program.add_entry(memory_type, "seeds")).toBe(proposed);
    program.change_entry(proposed, { body: "Ordered each spring." });
    const reference = program.add_entry_reference(proposed, "x-tasks:t1", "the order");
    program.remove_entry_reference(reference);
    expect(() => program.change_entry(mine, { body: "Mine." })).toThrow("A program only proposes");
    expect(() => program.retire_entry(mine)).toThrow("A program only proposes");
    expect(() => program.remove_entry(mine)).toThrow("A program only proposes");
    expect(() => program.add_entry_reference(mine, "x-tasks:t2")).toThrow("A program only proposes");

    const waiting = fixture.calls.list_entry_proposals();
    expect(waiting.entries.map((entry) => entry.id)).toEqual([proposed]);
    expect(fixture.calls.reject_entry_proposals([proposed, mine, "nothing"])).toEqual({ accepted: 0, rejected: 1, skipped: [mine, "nothing"] });
    // A rejected proposal stays, kept out of lists, and is never proposed again.
    expect(fixture.calls.list_entries({ type: memory_type }).map((entry) => entry.id)).toEqual([mine]);
    expect(fixture.calls.list_entries({ status: "rejected" }).map((entry) => entry.id)).toEqual([proposed]);
    expect(() => program.add_entry(memory_type, "Seeds")).toThrow("The user rejected the memory entry “Seeds” before");
    expect(() => fixture.calls.change_entry(proposed, { body: "x" })).toThrow("was rejected");
    expect(() => fixture.calls.reject_entry_proposals([])).toThrow("Pick at least one proposal.");

    // The user writing it at the page makes the rejected one theirs.
    expect(fixture.calls.add_entry(memory_type, "Seeds", "Mine now.")).toBe(proposed);
    expect(fixture.calls.get_entry(proposed).entry).toMatchObject({ status: "accepted", body: "Mine now." });
  });

  it("an engine's change runs under the action policy as the engine's, carrying what its run had read", async () => {
    const fixture = start_fixture();
    fixture.calls.set_action_level("add_entry:memory", "auto");
    fixture.calls.set_source_mark("codex.links", "trusted", true);
    const garden = fixture.calls.add_context("Garden");
    const shop = fixture.calls.add_item([garden], "links", { source_id: "https://example.org/seeds", kind: "link", title: "Seed shop", uri: "https://example.org/seeds" });
    await by_engine(fixture, [
      { name: "get_item", arguments: { id: shop } },
      { name: "add_entry", arguments: { type: memory_type, title: "Seed orders", body: "Seeds come from the seed shop." } },
    ]);
    const [entry] = fixture.calls.list_entries({ type: memory_type });
    expect(entry).toMatchObject({ title: "Seed orders", status: "accepted", made_by: "engine", engine: "fake", model: "fake-model", sources: ["links"] });

    // A hosted engine is not sent an entry carrying a source not marked for one; the user's own carries none.
    const own = fixture.calls.add_entry(memory_type, "Watering");
    const screen = await open_screen(fixture.database, true);
    const screened = screen_result(fixture.database, screen, "list_entries", [], fixture.calls.list_entries({ type: memory_type }));
    expect((screened.value as { id: string }[]).map((each) => each.id)).toEqual([own]);
    expect(screened.withheld.get("links")).toBe(1);
    const one = screen_result(fixture.database, screen, "get_entry", [entry!.id], fixture.calls.get_entry(entry!.id));
    expect(one.value).toEqual({ entry: { id: entry!.id, withheld: true }, links: [], references: [] });
    expect(sources_named(fixture.database, { id: entry!.id })).toEqual(["links"]);
  });
});

describe("links", () => {
  it("join two entries, close rather than go, and a program's are proposed and decided by the user", () => {
    const fixture = start_fixture();
    const program = program_of(fixture);
    const home = fixture.calls.add_entry(memory_type, "Home");
    const cleaning = fixture.calls.add_entry(memory_type, "Apartment cleaning");
    const link = fixture.calls.link_entries(cleaning, home, "part_of", " daily ", "2026-11-01");
    expect(() => fixture.calls.link_entries(cleaning, home, "part_of")).toThrow("already linked that way");
    expect(() => fixture.calls.link_entries(home, home, "related_to")).toThrow("two different entries");
    expect(() => fixture.calls.link_entries(home, cleaning, "likes" as never)).toThrow("A link between entries is one of");
    expect(() => fixture.calls.link_entries(home, "nowhere", "about")).toThrow("There is no entry nowhere.");
    const related = fixture.calls.link_entries(home, cleaning, "related_to");
    expect(() => fixture.calls.link_entries(cleaning, home, "related_to")).toThrow("already linked that way");
    expect(fixture.calls.get_entry(cleaning).links.map((each) => [each.id, each.direction, each.other.title, each.label])).toEqual([
      [link, "out", "Home", "daily"],
      [related, "in", "Home", ""],
    ]);

    expect(() => fixture.calls.unlink_entries(link, "2026-10-01")).toThrow("before it became true");
    expect(() => fixture.calls.unlink_entries(link, "soon")).toThrow("is a date or moment");
    fixture.calls.unlink_entries(link);
    expect(fixture.calls.get_entry(home).links.find((each) => each.id === link)!.valid_until).not.toBe("");
    expect(() => fixture.calls.unlink_entries(link)).toThrow("already closed");
    // A closed link is what was once so, and a new one may open in its place.
    expect(fixture.calls.link_entries(cleaning, home, "part_of")).not.toBe(link);

    const shed = program.add_entry(memory_type, "Shed");
    const proposed = program.link_entries(shed, home, "part_of");
    expect(program.link_entries(shed, home, "part_of")).toBe(proposed);
    expect(() => program.unlink_entries(related)).toThrow("A program only proposes");
    expect(fixture.calls.list_entry_proposals(null, 1)).toMatchObject({ entries: [{ id: shed }], links: [], left: 1 });
    expect(fixture.calls.list_entry_proposals(null, 1, shed)).toMatchObject({ entries: [], links: [{ id: proposed, from_entry: { title: "Shed" }, to_entry: { title: "Home" } }], left: 0 });
    // Accepting the link accepts the entry proposed at its end.
    expect(fixture.calls.accept_entry_proposals([proposed])).toEqual({ accepted: 1, rejected: 0, skipped: [] });
    expect(fixture.calls.get_entry(shed).entry.status).toBe("accepted");

    // Rejecting an entry rejects the links proposed to it, and a rejected link is not proposed again.
    const barn = program.add_entry(memory_type, "Barn");
    const to_barn = program.link_entries(barn, home, "related_to");
    expect(fixture.calls.reject_entry_proposals([barn])).toEqual({ accepted: 0, rejected: 2, skipped: [] });
    expect(fixture.calls.get_entry(home).links.find((each) => each.id === to_barn)!.status).toBe("rejected");
    expect(() => fixture.calls.link_entries(barn, home, "about")).toThrow("was rejected");
    const shed_home = program.add_entry(memory_type, "Loft");
    const loft_link = program.link_entries(shed_home, home, "about");
    fixture.calls.reject_entry_proposals([loft_link]);
    expect(() => program.link_entries(shed_home, home, "about")).toThrow("rejected this link before");
    // The user at the page accepts it instead.
    expect(fixture.calls.link_entries(shed_home, home, "about", "attic")).toBe(loft_link);
    expect(fixture.calls.get_entry(home).links.find((each) => each.id === loft_link)).toMatchObject({ status: "accepted", label: "attic" });
  });
});

describe("references", () => {
  it("point an entry at items by id with a few words, whether or not the item is kept, changed by adding again", () => {
    const fixture = start_fixture();
    const id = fixture.calls.add_entry(memory_type, "Apartment cleaning");
    const task = fixture.calls.add_entry_reference(id, "x-tasks:t1", "the daily task");
    expect(fixture.calls.add_entry_reference(id, "x-tasks:t1", "the task and its subtasks")).toBe(task);
    const note = fixture.calls.add_entry_reference(id, "trilium:n1");
    expect(fixture.calls.get_entry(id).references).toMatchObject([
      { id: task, item_id: "x-tasks:t1", note: "the task and its subtasks", found: null, checked_at: "" },
      { id: note, item_id: "trilium:n1", note: "" },
    ]);
    expect(() => fixture.calls.add_entry_reference(id, "")).toThrow("Name the item by its id");
    expect(() => fixture.calls.add_entry_reference(id, "x-tasks:t2", "w".repeat(201))).toThrow("at most 200 characters");
    expect(() => fixture.calls.add_entry_reference("nothing", "x-tasks:t2")).toThrow("There is no entry nothing.");
    fixture.calls.remove_entry_reference(note);
    expect(() => fixture.calls.remove_entry_reference(note)).toThrow(`There is no reference ${note}.`);
    expect(fixture.calls.get_entry(id).references.map((each) => each.id)).toEqual([task]);
  });
});

describe("History", () => {
  it("keeps an entry with its links and references, so a removed one comes back with them", () => {
    const fixture = start_fixture();
    const home = fixture.calls.add_entry(memory_type, "Home");
    const cleaning = fixture.calls.add_entry(memory_type, "Apartment cleaning");
    fixture.calls.link_entries(cleaning, home, "part_of");
    fixture.calls.add_entry_reference(cleaning, "x-tasks:t1", "the task");
    fixture.calls.change_entry(cleaning, { body: "Daily." });
    const versions = fixture.calls.list_item_history("entry", cleaning);
    expect(versions[0]).toMatchObject({ change: "edited", item_name: "Apartment cleaning", kind_label: "Entry", summary: "memory, 1 link, 1 reference" });

    fixture.calls.remove_entry(cleaning);
    expect(fixture.calls.get_entry(home).links).toEqual([]);
    const deleted = fixture.calls.list_item_history("entry", cleaning).find((version) => version.change === "deleted")!;
    fixture.calls.restore_item_version("entry", deleted.id);
    const back = fixture.calls.get_entry(cleaning);
    expect(back.entry.body).toBe("Daily.");
    expect(back.links.map((link) => link.other.title)).toEqual(["Home"]);
    expect(back.references.map((reference) => reference.item_id)).toEqual(["x-tasks:t1"]);

    const office = fixture.calls.add_entry("test_place", "Office", "", { city: "Oslo", floors: 2 });
    fixture.calls.remove_entry(office);
    const gone = fixture.calls.list_item_history("entry", office).find((version) => version.change === "deleted")!;
    fixture.calls.restore_item_version("entry", gone.id);
    expect(fixture.calls.get_entry(office).entry.attributes).toEqual({ city: "Oslo", floors: 2 });
  });
});

describe("sync between devices", () => {
  const pushed = new WeakMap<object, number>();
  function push(from: Fixture, to: Fixture): void {
    const outgoing = sync_engine.collect_changes_since(from.database, pushed.get(from.database) ?? 0, "");
    pushed.set(from.database, outgoing.up_to_seq);
    sync_engine.apply_changes(to.database, outgoing.changes);
  }

  it("keeps both devices' changes to different attributes of one entry, each attribute merged on its own by the map column", () => {
    const laptop = start_fixture();
    const server = start_fixture();
    const office = laptop.calls.add_entry("test_place", "Office", "", { city: "Oslo", floors: 2 });
    push(laptop, server);
    // The attributes column keeps a version per key, not one for the whole object.
    const cells = (fixture: Fixture) =>
      (fixture.database.prepare("SELECT column_name FROM sync_cells WHERE table_name = 'entries' AND row_key = ? AND column_name LIKE 'attributes%' ORDER BY column_name").all(office) as { column_name: string }[]).map((cell) => cell.column_name);
    for (const device of [laptop, server]) expect(cells(device)).toEqual(["attributes:city", "attributes:floors"]);

    laptop.calls.change_entry(office, { attributes: { city: "Bergen" } });
    server.calls.change_entry(office, { attributes: { floors: 5 } });
    push(laptop, server);
    push(server, laptop);
    for (const device of [laptop, server]) expect(device.calls.get_entry(office).entry.attributes).toEqual({ city: "Bergen", floors: 5 });

    // A key one device removes goes on the other while the other's change to another key stays.
    laptop.calls.change_entry(office, { attributes: { floors: null } });
    server.calls.change_entry(office, { attributes: { city: "Trondheim" } });
    push(laptop, server);
    push(server, laptop);
    for (const device of [laptop, server]) expect(device.calls.get_entry(office).entry.attributes).toEqual({ city: "Trondheim" });
  });

  it("carries entries, their links and references, and a removal takes them along on the other device", () => {
    const laptop = start_fixture();
    const server = start_fixture();
    const home = laptop.calls.add_entry(memory_type, "Home");
    const cleaning = laptop.calls.add_entry(memory_type, "Apartment cleaning", "Daily.");
    laptop.calls.link_entries(cleaning, home, "part_of");
    laptop.calls.add_entry_reference(cleaning, "x-tasks:t1", "the task");
    push(laptop, server);
    expect(server.calls.get_entry(cleaning)).toMatchObject({ entry: { title: "Apartment cleaning", body: "Daily." }, links: [{ other: { title: "Home" } }], references: [{ item_id: "x-tasks:t1" }] });

    server.calls.change_entry(cleaning, { body: "Every morning." });
    server.calls.remove_entry(home);
    push(server, laptop);
    expect(laptop.calls.get_entry(cleaning)).toMatchObject({ entry: { body: "Every morning." }, links: [] });
  });
});

describe("the action policy", () => {
  it("offers every entries call but deciding proposals, with a level per type, each starting at proposal", () => {
    const fixture = start_fixture();
    expect(Object.keys(offered_api)).toEqual(expect.arrayContaining(["list_entries", "get_entry", "search_entries", "add_entry", "link_entries", "add_entry_reference"]));
    expect(Object.keys(offered_api)).not.toContain("accept_entry_proposals");
    expect(Object.keys(offered_api)).not.toContain("reject_entry_proposals");
    expect(brings_outside_content("list_entry_types")).toBe(false);
    expect(brings_outside_content("get_entry")).toBe(true);

    const levels = Object.fromEntries(fixture.calls.get_action_policy().map((entry) => [entry.method, entry.level]));
    expect(levels).toMatchObject({ "add_entry:memory": "proposal", "change_entry:memory": "proposal", "link_entries:memory": "proposal", "remove_entry:memory": "proposal", "add_entry:test_place": "proposal" });
    expect(new Set(Object.values(levels))).toEqual(new Set(["proposal"]));
    expect(levels).not.toHaveProperty("add_entry");
    expect(fixture.calls.get_action_policy().find((entry) => entry.method === "remove_entry:memory")).toMatchObject({ destructive: true, description: expect.stringMatching(/^For memory entries: Removes an entry/) });
    expect(leveled_calls().filter((key) => split_key(key).method === "add_entry")).toEqual(expect.arrayContaining(["add_entry:memory", "add_entry:test_place"]));

    fixture.calls.set_action_level("add_entry:test_place", "auto");
    fixture.calls.set_action_level("change_entry:memory", "restricted");
    expect(level_of(fixture.database, "add_entry", { type: "test_place" })).toBe("auto");
    expect(level_of(fixture.database, "add_entry", { type: memory_type })).toBe("proposal");
    const id = fixture.calls.add_entry(memory_type, "Home");
    expect(level_of(fixture.database, "change_entry", { id })).toBe("restricted");
    expect(level_of(fixture.database, "change_entry", { id: "nothing" })).toBe("proposal");
    expect(level_of(fixture.database, "add_entry", { type: "planet" })).toBe("proposal");
    expect(() => fixture.calls.set_action_level("add_entry", "auto")).toThrow("not a change an engine is offered");
  });

  it("applies an entry at the auto level at once with an undo, and leaves a type at proposal waiting for the user", async () => {
    const fixture = start_fixture();
    for (const method of ["add_entry", "link_entries", "add_entry_reference"]) fixture.calls.set_action_level(`${method}:memory`, "auto");
    const home = fixture.calls.add_entry(memory_type, "Home");
    const { conversation_id, message_id, results } = await by_engine(fixture, [
      { name: "add_entry", arguments: { type: memory_type, title: "Apartment cleaning", body: "Daily." } },
      { name: "add_entry", arguments: { type: "test_place", title: "Office", attributes: { city: "Oslo" } } },
    ]);
    const cleaning = fixture.calls.list_entries({ type: memory_type }).find((entry) => entry.title === "Apartment cleaning")!;
    expect(cleaning).toMatchObject({ status: "accepted", made_by: "engine" });
    expect(fixture.calls.list_entries({ type: "test_place" })).toEqual([]);
    expect(results[1]).toContain("approval");
    const [waiting] = fixture.calls.list_proposals(conversation_id, "waiting");
    expect(waiting!.summary).toBe("Add the test_place entry “Office”.");

    const undos = fixture.calls.list_change_undos(conversation_id);
    expect(undos).toEqual([{ message_id, call_id: "t1", state: "possible", reason: "" }]);
    fixture.calls.undo_change(message_id, "t1");
    expect(fixture.calls.list_entries({ type: memory_type }).map((entry) => entry.id)).toEqual([home]);

    // A link and a reference are undone by putting both entries back as they were.
    const second = await by_engine(fixture, [
      { name: "add_entry", arguments: { type: memory_type, title: "Shed" } },
      { name: "add_entry_reference", arguments: { entry_id: home, item_id: "x-tasks:t1", note: "the keys" } },
    ]);
    const shed = fixture.calls.list_entries().find((entry) => entry.title === "Shed")!;
    const third = await by_engine(fixture, [{ name: "link_entries", arguments: { from: shed.id, to: home, type: "part_of" } }]);
    expect(fixture.calls.get_entry(home).links).toHaveLength(1);
    fixture.calls.undo_change(third.message_id, "t1");
    expect(fixture.calls.get_entry(home).links).toEqual([]);
    expect(fixture.calls.get_entry(shed.id).links).toEqual([]);
    fixture.calls.undo_change(second.message_id, "t2");
    expect(fixture.calls.get_entry(home).references).toEqual([]);
    // Undone once something else changed the entry since, it says why.
    fixture.calls.change_entry(shed.id, { body: "Tools." });
    expect(fixture.calls.list_change_undos(second.conversation_id).find((each) => each.message_id === second.message_id && each.call_id === "t1")).toMatchObject({ state: "impossible", reason: "Shed has changed since, so undoing this would undo that too." });
  });

  it("says each change in plain words, naming the entries", () => {
    const fixture = start_fixture();
    const home = fixture.calls.add_entry(memory_type, "Home");
    const shed = fixture.calls.add_entry(memory_type, "Shed");
    const link = fixture.calls.link_entries(shed, home, "part_of");
    const reference = fixture.calls.add_entry_reference(home, "x-tasks:t1");
    const words = (method: string, args: Record<string, unknown>) => summarize_call(fixture.database, method, args);
    expect(words("add_entry", { type: memory_type, title: "Garden", body: "Beds." })).toBe("Add the memory entry “Garden”: “Beds.”.");
    expect(words("change_entry", { id: home, changes: { title: "House", body: "Mine.", attributes: {} } })).toBe("Change the memory entry “Home”: its title to “House”, its body to “Mine.”, its attributes to {}.");
    expect(words("change_entry", { id: "nothing", changes: {} })).toBe("Change an entry that does not exist (nothing): nothing.");
    expect(words("retire_entry", { id: home })).toBe("Retire the memory entry “Home”, keeping it out of use.");
    expect(words("restore_entry", { id: home })).toBe("Bring the memory entry “Home” back into use.");
    expect(words("remove_entry", { id: home })).toBe("Remove the memory entry “Home” with its links and references.");
    expect(words("link_entries", { from: shed, to: home, type: "part_of", label: "behind" })).toBe("Link the memory entry “Shed” to the memory entry “Home” as part of (“behind”).");
    expect(words("unlink_entries", { id: link })).toBe("End the link from the memory entry “Shed” to the memory entry “Home” (part of), keeping it as what was once so.");
    expect(words("unlink_entries", { id: "nothing" })).toBe("End the link that does not exist (nothing), keeping it as what was once so.");
    expect(words("add_entry_reference", { entry_id: home, item_id: "x-tasks:t1", note: "keys" })).toBe("Note on the memory entry “Home” the item x-tasks:t1 as “keys”.");
    expect(words("remove_entry_reference", { id: reference })).toBe("Take the item x-tasks:t1 off the memory entry “Home”.");
    expect(words("remove_entry_reference", { id: "nothing" })).toBe("Remove a reference that does not exist (nothing).");
  });
});
