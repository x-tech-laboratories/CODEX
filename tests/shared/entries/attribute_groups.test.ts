import { describe, expect, it } from "vitest";

import { group_flat_attributes } from "../../../src/shared/entries/renames.ts";
import { start_fixture } from "../../fixtures/assistant_fixture.ts";

describe("attribute groups", () => {
  it("keep a type's own attributes under its name, taken flat or grouped, and changed key by key", () => {
    const fixture = start_fixture();
    const ada = fixture.calls.add_entry("entity", "Ada Lovelace", "", { kind: "person" });
    expect(fixture.calls.get_entry(ada).entry.attributes).toEqual({ entity: { kind: "person", other_names: [] } });
    fixture.calls.change_entry(ada, { attributes: { other_names: ["Countess"] } });
    fixture.calls.change_entry(ada, { attributes: { entity: { kind: "topic" } } });
    expect(fixture.calls.get_entry(ada).entry.attributes).toEqual({ entity: { kind: "topic", other_names: ["Countess"] } });
    fixture.calls.change_entry(ada, { attributes: { entity: { other_names: null } } });
    expect(fixture.calls.get_entry(ada).entry.attributes).toEqual({ entity: { kind: "topic", other_names: [] } });
  });

  it("decide what a node is: a group added or removed changes its type, and a node may carry several", () => {
    const fixture = start_fixture();
    const office = fixture.calls.add_entry("note", "Course office", "", { entity: { kind: "organisation" } });
    expect(fixture.calls.get_entry(office).entry).toMatchObject({ type: "entity", attributes: { entity: { kind: "organisation", other_names: [] } } });
    expect(() => fixture.calls.add_entry("note", "Mars", "", { entity: { kind: "planet" } })).toThrow("kind");

    // Guidance decides before an entity, and the entity's group stays.
    fixture.calls.change_entry(office, { attributes: { guidance: { kind: "convention" } } });
    expect(fixture.calls.get_entry(office).entry).toMatchObject({ type: "guidance", attributes: { guidance: { kind: "convention", target: "general" }, entity: { kind: "organisation" } } });

    // A job needs what it does even when added to a node that is something else.
    expect(() => fixture.calls.change_entry(office, { attributes: { job: {} } })).toThrow("needs an instruction");

    fixture.calls.change_entry(office, { attributes: { guidance: null } });
    expect(fixture.calls.get_entry(office).entry.type).toBe("entity");
    fixture.calls.change_entry(office, { attributes: { entity: null } });
    expect(fixture.calls.get_entry(office).entry).toMatchObject({ type: "note", attributes: {} });
  });

  it("move flat attributes kept before groups, or synced in from a device not yet updated, into their group", () => {
    const fixture = start_fixture();
    const ada = fixture.calls.add_entry("entity", "Ada Lovelace", "", { kind: "person" });
    fixture.database.prepare("UPDATE entries SET attributes = ? WHERE id = ?").run(JSON.stringify({ archived: false, kind: "place", other_names: ["Countess"] }), ada);
    group_flat_attributes(fixture.database);
    expect(fixture.calls.get_entry(ada).entry.attributes).toEqual({ archived: false, entity: { kind: "place", other_names: ["Countess"] } });
  });
});

describe("nodes found by what they carry", () => {
  it("count a guidance node that is also an entity as an entity, and a job that is also a blueprint as a blueprint", () => {
    const fixture = start_fixture();
    const office = fixture.calls.add_entry("guidance", "Course office", "Ask the office first.", { guidance: { kind: "instruction" }, entity: { kind: "organisation" } });
    expect(fixture.calls.get_entry(office).entry.type).toBe("guidance");
    const node = fixture.calls.get_graph(null).nodes.find((each) => each.id === office);
    expect(node).toMatchObject({ kind: "organisation" });
    const both = fixture.calls.add_entry("job", "Sort the post", "", { job: { instruction: "Sort the post." }, blueprint: { applies_when: "When sorting the post.", steps: "1. Open it." } });
    expect(fixture.calls.get_entry(both).entry.type).toBe("job");
    expect(fixture.calls.list_blueprints().map((each) => each.id)).toContain(both);
    expect(fixture.calls.list_jobs().map((each) => each.id)).toContain(both);
  });
});

describe("custom fields", () => {
  it("are defined by field nodes, kept under custom by key, checked against their kind, and changed key by key", () => {
    const fixture = start_fixture();
    const due = fixture.calls.add_entry("field", "Due date", "", { kind: "date" });
    expect(fixture.calls.get_entry(due).entry.attributes).toEqual({ field: { key: "due_date", kind: "date", choices: [], column: false } });
    expect(() => fixture.calls.add_entry("field", "Stage", "", { kind: "choice" })).toThrow("needs its choices");
    fixture.calls.add_entry("field", "Stage", "", { kind: "choice", choices: ["Idea", "Doing", "Done"], column: true });
    fixture.calls.add_entry("field", "Paid", "", { kind: "yes_no" });

    const trip = fixture.calls.add_context("Trip to Lisbon");
    fixture.calls.change_entry(trip, { attributes: { custom: { due_date: "2027-03-01", stage: "Idea" } } });
    fixture.calls.change_entry(trip, { attributes: { custom: { paid: true } } });
    expect(fixture.calls.get_entry(trip).entry.attributes.custom).toEqual({ due_date: "2027-03-01", stage: "Idea", paid: true });
    fixture.calls.change_entry(trip, { attributes: { custom: { paid: null } } });
    expect(fixture.calls.get_entry(trip).entry.attributes.custom).toEqual({ due_date: "2027-03-01", stage: "Idea" });

    expect(() => fixture.calls.change_entry(trip, { attributes: { custom: { stage: "Maybe" } } })).toThrow("one of Idea, Doing, Done");
    expect(() => fixture.calls.change_entry(trip, { attributes: { custom: { due_date: "soon" } } })).toThrow("a date");
    expect(() => fixture.calls.change_entry(trip, { attributes: { custom: { budget: 10 } } })).toThrow('no custom field "budget"');

    // Renaming a field keeps the key its values are under.
    fixture.calls.change_entry(due, { title: "Deadline" });
    expect(fixture.calls.get_entry(due).entry.attributes).toMatchObject({ field: { key: "due_date" } });
  });
});
