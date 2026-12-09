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

  it("let one node carry another type's group, checked against that type", () => {
    const fixture = start_fixture();
    const office = fixture.calls.add_entry("note", "Course office", "", { entity: { kind: "organisation" } });
    expect(fixture.calls.get_entry(office).entry.attributes).toEqual({ entity: { kind: "organisation", other_names: [] } });
    expect(() => fixture.calls.add_entry("note", "Mars", "", { entity: { kind: "planet" } })).toThrow("entity: kind");
    fixture.calls.change_entry(office, { attributes: { guidance: { kind: "convention" } } });
    expect(fixture.calls.get_entry(office).entry.attributes).toMatchObject({ guidance: { kind: "convention", target: "general" } });
  });

  it("move flat attributes kept before groups, or synced in from a device not yet updated, into their group", () => {
    const fixture = start_fixture();
    const ada = fixture.calls.add_entry("entity", "Ada Lovelace", "", { kind: "person" });
    fixture.database.prepare("UPDATE entries SET attributes = ? WHERE id = ?").run(JSON.stringify({ archived: false, kind: "place", other_names: ["Countess"] }), ada);
    group_flat_attributes(fixture.database);
    expect(fixture.calls.get_entry(ada).entry.attributes).toEqual({ archived: false, entity: { kind: "place", other_names: ["Countess"] } });
  });
});
