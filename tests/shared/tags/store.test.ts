import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import {
  default_view_layout,
  empty_tag_rule,
  preset_area_group_id,
  preset_blueprints_tag_id,
  preset_containers_tag_id,
  preset_filters_group_id,
  preset_guidance_tag_id,
  preset_jobs_tag_id,
  preset_notes_tag_id,
  preset_types_group_id,
  preset_unfiled_tag_id,
  preset_untagged_tag_id,
} from "../../../src/shared/tags/model.ts";
import { migrations } from "../../../src/shared/tags/migrations/index.ts";
import { tag, tag_group } from "../../../src/shared/tags/schema.ts";
import { tags_feature } from "../../../src/shared/tags/store.ts";
import { bind_methods, open_store, sync_engine } from "../../fixtures/store.ts";

function make_store() {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  const api = bind_methods(() => database, () => undefined);
  return { database, api };
}

describe("tags feature", () => {
  it("seeds the preset Area, Types and Filters groups with their default tags", () => {
    const { api } = make_store();
    const groups = api.list_tag_groups();
    const tags = api.list_tags();

    expect(groups.map((g) => ({ id: g.id, name: g.name, is_rule: g.is_rule, is_single_choice: g.is_single_choice }))).toEqual([
      { id: preset_area_group_id, name: "Area", is_rule: false, is_single_choice: true },
      { id: preset_types_group_id, name: "Types", is_rule: true, is_single_choice: false },
      { id: preset_filters_group_id, name: "Filters", is_rule: true, is_single_choice: false },
    ]);
    const rule_tags = tags.filter((tag) => tag.rule !== null);
    expect(rule_tags.map((tag) => ({ id: tag.id, name: tag.name, shows_on_rows: tag.shows_on_rows }))).toEqual([
      { id: preset_untagged_tag_id, name: "Untagged", shows_on_rows: false },
      { id: preset_notes_tag_id, name: "Notes", shows_on_rows: false },
      { id: preset_unfiled_tag_id, name: "Unfiled", shows_on_rows: false },
      { id: preset_blueprints_tag_id, name: "Blueprints", shows_on_rows: false },
      { id: preset_guidance_tag_id, name: "Guidance", shows_on_rows: false },
      { id: preset_jobs_tag_id, name: "Jobs", shows_on_rows: false },
      { id: preset_containers_tag_id, name: "Containers", shows_on_rows: false },
    ]);
    expect(tags.filter((tag) => tag.group_id === preset_area_group_id)).toHaveLength(13);
  });

  it("manages tag groups, hierarchical tags, single-choice enforcement and rule-group conversion", () => {
    const { api } = make_store();

    const area = api.add_tag_group("Area", false, true);
    expect(area).toMatchObject({ name: "Area", is_rule: false, is_single_choice: true });

    const work = api.add_tag({ name: "Work", group_id: area.id, color: "#3b82f6", icon: "💼" });
    const xtech = api.add_tag({ name: "X-Tech", group_id: area.id, parent_id: work.id });
    const personal = api.add_tag({ name: "Personal", group_id: area.id });

    // Single-choice group replaces previous tag on the same target.
    api.tag_target("node-1", work.id);
    api.tag_target("node-1", personal.id);
    expect(api.list_tag_assignments("node-1").map((row) => row.tag_id)).toEqual([personal.id]);

    // Tagging an external item uses the same unified target_id.
    api.tag_target("email:42", xtech.id);
    expect(api.list_tag_assignments("email:42")).toEqual([{ target_id: "email:42", tag_id: xtech.id }]);
    expect(api.list_tag_assignments()).toHaveLength(2);

    // Untagging removes the assignment.
    api.untag_target("email:42", xtech.id);
    expect(api.list_tag_assignments("email:42")).toEqual([]);

    // Converting a plain group to a rule group assigns empty rules and clears manual assignments.
    api.update_tag_group(area.id, "Smart Areas", true, true);
    const updated_group = api.list_tag_groups().find((g) => g.id === area.id)!;
    expect(updated_group).toMatchObject({ name: "Smart Areas", is_rule: true, is_single_choice: false });
    expect(api.list_tag_assignments("node-1")).toEqual([]);
    expect(api.list_tags().find((tag) => tag.id === work.id)?.rule).toEqual(empty_tag_rule);

    // Manual assignment of a rule tag is refused.
    expect(() => api.tag_target("node-1", work.id)).toThrow(/rule tags/i);

    // Converting back to plain clears rules.
    api.update_tag_group(area.id, "Area", false, false);
    expect(api.list_tags().find((tag) => tag.id === work.id)?.rule).toBeNull();

    // Reordering and removing groups.
    api.move_tag_group(area.id, 0);
    expect(api.list_tag_groups()[0]!.id).toBe(area.id);
    api.remove_tag_group(area.id);
    expect(api.list_tag_groups().find((g) => g.id === area.id)).toBeUndefined();
    expect(api.list_tags().find((tag) => tag.id === work.id)).toBeUndefined();
  });

  it("updates, moves across parents/groups, prevents cycles and cascades sub-tag deletion", () => {
    const { api } = make_store();
    const g1 = api.add_tag_group("Topics", false, false);
    const g2 = api.add_tag_group("Archive", false, false);

    const parent = api.add_tag({ name: "Tech", group_id: g1.id });
    const child = api.add_tag({ name: "Linux", group_id: g1.id, parent_id: parent.id });
    const grand = api.add_tag({ name: "NixOS", group_id: g1.id, parent_id: child.id });

    // Cycle prevention.
    expect(() => api.move_tag(parent.id, parent.id, 1)).toThrow(/cannot go under itself/i);
    expect(() => api.move_tag(parent.id, grand.id, 1)).toThrow(/cannot go under itself/i);

    // Moving a parent tag to another group brings its descendants along.
    api.move_tag(parent.id, null, 0, g2.id);
    const after_move = api.list_tags();
    expect(after_move.find((t) => t.id === parent.id)?.group_id).toBe(g2.id);
    expect(after_move.find((t) => t.id === child.id)?.group_id).toBe(g2.id);
    expect(after_move.find((t) => t.id === grand.id)?.group_id).toBe(g2.id);

    // Moving under another tag in the same group works.
    const sibling = api.add_tag({ name: "Systems", group_id: g2.id });
    api.move_tag(parent.id, sibling.id, 2);
    expect(api.list_tags().find((t) => t.id === parent.id)?.parent_id).toBe(sibling.id);

    // Updating a tag with a rule clears its manual assignments.
    api.tag_target("n1", grand.id);
    api.update_tag(grand.id, { name: "NixOS Rule", rule: { match: "all", conditions: [{ kind: "title", text: "nix", matches: true }] }, shows_on_rows: false });
    expect(api.list_tag_assignments("n1")).toEqual([]);
    expect(api.list_tags().find((t) => t.id === grand.id)).toMatchObject({ name: "NixOS Rule", shows_on_rows: false });

    // Deleting a tag deletes its descendants and assignments.
    api.tag_target("n2", child.id);
    api.remove_tag(parent.id);
    const remaining_ids = api.list_tags().map((t) => t.id);
    expect(remaining_ids).not.toContain(parent.id);
    expect(remaining_ids).not.toContain(child.id);
    expect(remaining_ids).not.toContain(grand.id);
    expect(api.list_tag_assignments("n2")).toEqual([]);
  });

  it("validates error cases cleanly", () => {
    const { api } = make_store();
    const g1 = api.add_tag_group("G1", false, false);
    const g2 = api.add_tag_group("G2", false, false);
    const t1 = api.add_tag({ name: "T1", group_id: g1.id });

    expect(() => api.add_tag_group("   ")).toThrow(/empty/i);
    expect(() => api.update_tag_group("missing", "X", false, false)).toThrow(/^No (parent )?tag/);
    expect(() => api.move_tag_group("missing", 1)).toThrow(/^No (parent )?tag/);
    expect(() => api.add_tag({ name: "X", group_id: "missing" })).toThrow(/^No (parent )?tag/);
    expect(() => api.add_tag({ name: "X", group_id: g1.id, parent_id: "missing" })).toThrow(/^No (parent )?tag/);
    expect(() => api.add_tag({ name: "X", group_id: g2.id, parent_id: t1.id })).toThrow(/same tag group/i);
    expect(() => api.update_tag("missing", { name: "X" })).toThrow(/^No (parent )?tag/);
    expect(() => api.move_tag("missing", null, 1)).toThrow(/^No (parent )?tag/);
    expect(() => api.move_tag(t1.id, "missing", 1)).toThrow(/^No (parent )?tag/);
    expect(() => api.move_tag(t1.id, null, 1, "missing")).toThrow(/^No (parent )?tag/);
    expect(() => api.tag_target("   ", t1.id)).toThrow(/empty/i);
    expect(() => api.tag_target("n1", "missing")).toThrow(/not found/i);
  });

  it("exposes default_view_layout and view_layouts settings and syncs tags across devices", () => {
    const laptop = make_store();
    const server = make_store();

    expect(laptop.api.get_settings().default_view_layout).toEqual(default_view_layout);
    expect(laptop.api.get_settings().view_layouts).toEqual({});

    laptop.api.set_setting("view_layouts", { all: { ...default_view_layout, layout: "cards" } });
    expect(laptop.api.get_settings().view_layouts).toEqual({ all: { ...default_view_layout, layout: "cards" } });

    const group = laptop.api.add_tag_group("Media", false, false);
    const movies = laptop.api.add_tag({ name: "Movies", group_id: group.id, icon: "🎬" });
    laptop.api.tag_target("tmdb:123", movies.id);

    const outgoing = sync_engine.collect_changes_since(laptop.database, 0, "");
    sync_engine.apply_changes(server.database, outgoing.changes);

    expect(server.api.list_tag_groups().some((g) => g.id === group.id && g.name === "Media")).toBe(true);
    expect(server.api.list_tags().some((t) => t.id === movies.id && t.icon === "🎬")).toBe(true);
    expect(server.api.list_tag_assignments("tmdb:123")).toEqual([{ target_id: "tmdb:123", tag_id: movies.id }]);
  });

  it("rebuilds legacy tag_assignments tables that still carry target_kind at schema version 4", () => {
    const database = new DatabaseSync(":memory:");
    database.exec(`
      CREATE TABLE schema_versions (owner TEXT PRIMARY KEY, version INTEGER NOT NULL);
      CREATE TABLE tag_groups (id text PRIMARY KEY, name text NOT NULL, created_at text NOT NULL, position real DEFAULT 0 NOT NULL, is_single_choice integer DEFAULT 0 NOT NULL, is_rule integer DEFAULT 0 NOT NULL);
      CREATE TABLE tags (id text PRIMARY KEY, name text NOT NULL, created_at text NOT NULL, group_id text NOT NULL, parent_id text, position real DEFAULT 0 NOT NULL, rule text, color text, icon text, shows_on_rows integer DEFAULT 1 NOT NULL, CONSTRAINT fk_tags_group_id_tag_groups_id_fk FOREIGN KEY (group_id) REFERENCES tag_groups(id) ON DELETE CASCADE);
      CREATE TABLE tag_assignments (target_kind text NOT NULL, target_id text NOT NULL, tag_id text NOT NULL, CONSTRAINT tag_assignments_pk PRIMARY KEY(target_kind, target_id, tag_id), CONSTRAINT fk_tag_assignments_tag_id_tags_id_fk FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE);
      INSERT INTO tag_groups (id, name, created_at, position, is_single_choice, is_rule) VALUES ('preset_area', 'Area', '2026-01-01T00:00:00Z', 0, 1, 0);
      INSERT INTO tags (id, name, created_at, group_id, parent_id, position, rule, color, icon, shows_on_rows) VALUES ('area_work', 'Work', '2026-01-01T00:00:00Z', 'preset_area', NULL, 1, NULL, NULL, NULL, 1);
      INSERT INTO tags (id, name, created_at, group_id, parent_id, position, rule, color, icon, shows_on_rows) VALUES ('area_home', 'Home', '2026-01-01T00:00:00Z', 'preset_area', NULL, 2, NULL, NULL, NULL, 1);
      INSERT INTO tag_assignments (target_kind, target_id, tag_id) VALUES ('node', 'node-1', 'area_work');
      INSERT INTO schema_versions (owner, version) VALUES ('tags', 4);
    `);

    open_store(database);
    const api = bind_methods(() => database, () => undefined);

    expect(api.list_tag_assignments("node-1")).toEqual([{ target_id: "node-1", tag_id: "area_work" }]);
    api.tag_target("node-2", "area_home");
    expect(api.list_tag_assignments("node-2")).toEqual([{ target_id: "node-2", tag_id: "area_home" }]);
  });

  it("keeps a group's flags and its tags' rules when update_tag_group leaves the flags out", () => {
    const { api } = make_store();
    const smart = api.add_tag_group("Smart", true);
    const links = api.add_tag({ name: "Links", group_id: smart.id, rule: { match: "all", conditions: [{ kind: "target", target_kind: "item" }] } });
    const status = api.add_tag_group("Status", false, true);

    api.update_tag_group(smart.id, "Clever");
    expect(api.get_tag_group(smart.id)).toMatchObject({ name: "Clever", is_rule: true, is_single_choice: false });
    expect(api.get_tag(links.id).rule).toEqual({ match: "all", conditions: [{ kind: "target", target_kind: "item" }] });

    api.update_tag_group(status.id, "State");
    expect(api.get_tag_group(status.id)).toMatchObject({ name: "State", is_rule: false, is_single_choice: true });
    api.update_tag_group(status.id, "State", undefined, false);
    expect(api.get_tag_group(status.id)).toMatchObject({ is_rule: false, is_single_choice: false });
    // A rule group is never single choice, whichever flag is the one given.
    api.update_tag_group(smart.id, "Clever", undefined, true);
    expect(api.get_tag_group(smart.id)).toMatchObject({ is_rule: true, is_single_choice: false });
  });

  it("reads a damaged stored rule as the empty rule", () => {
    const { database, api } = make_store();
    const group = api.add_tag_group("Smart", true);
    const damaged = ["{}", "[]", "not json", '"text"', '{"match":"all"}'].map((stored) => {
      const made = api.add_tag({ name: stored, group_id: group.id });
      database.prepare("UPDATE tags SET rule = ? WHERE id = ?").run(stored, made.id);
      return made.id;
    });
    for (const id of damaged) {
      expect(api.get_tag(id).rule).toEqual(empty_tag_rule);
      expect(api.list_tags().find((each) => each.id === id)?.rule).toEqual(empty_tag_rule);
    }
    // One stays a rule tag, so it is still refused by hand, and can be given a sound rule again.
    expect(() => api.tag_target("node-1", damaged[0]!)).toThrow(/rule tags/i);
    api.update_tag(damaged[0]!, { name: "Mended", rule: { match: "any", conditions: [] } });
    expect(api.get_tag(damaged[0]!).rule).toEqual({ match: "any", conditions: [] });
  });

  it("warns in remove_tag_group's description that the group's tags and their assignments go too", () => {
    expect(tags_feature.api.remove_tag_group.description).toMatch(/every tag in it and their assignments/);
    expect(tags_feature.api.remove_tag_group.params).toEqual(tag_group.api.remove_tag_group.params);
  });

  it("keeps old tags that share a place in one order, and gives each its own place at the first move", () => {
    const database = new DatabaseSync(":memory:");
    database.exec("CREATE TABLE schema_versions (owner TEXT PRIMARY KEY, version INTEGER NOT NULL); INSERT INTO schema_versions (owner, version) VALUES ('tags', 6);");
    for (const statement of migrations.flatMap((migration) => migration.statements)) database.exec(statement);
    database.exec(`
      INSERT INTO tag_groups (id, name, created_at, position, is_single_choice, is_rule) VALUES ('status', 'Status', '2026-01-01T00:00:00Z', 2, 0, 0);
      INSERT INTO tags (id, name, created_at, group_id, parent_id, position, rule, color, icon, shows_on_rows) VALUES
        ('d', 'D', '2026-01-03T00:00:00Z', 'status', NULL, 2, NULL, NULL, NULL, 1),
        ('c', 'C', '2026-01-03T00:00:00Z', 'status', NULL, 1, NULL, NULL, NULL, 1),
        ('a', 'A', '2026-01-03T00:00:00Z', 'status', NULL, 1, NULL, NULL, NULL, 1),
        ('b', 'B', '2026-01-03T00:00:00Z', 'status', NULL, 1, NULL, NULL, NULL, 1);
    `);
    open_store(database);
    const api = bind_methods(() => database, () => undefined);
    const beside = () => api.list_tags({ group_id: "status" }).map((each) => [each.id, each.position]);

    // Those sharing a place come in the order of their ids, every time.
    expect(beside()).toEqual([["a", 1], ["b", 1], ["c", 1], ["d", 2]]);
    expect(beside()).toEqual(beside());
    // The sidebar's drop of D after A is place 1, and the move gives every tag beside it a place of its own.
    api.move_tag("d", null, 1);
    expect(beside()).toEqual([["a", 0], ["d", 1], ["b", 2], ["c", 3]]);
  });

  it("adopts the tables a database made before the entities already has, reading and changing them with nothing lost", () => {
    const database = new DatabaseSync(":memory:");
    database.exec("CREATE TABLE schema_versions (owner TEXT PRIMARY KEY, version INTEGER NOT NULL); INSERT INTO schema_versions (owner, version) VALUES ('tags', 6);");
    for (const statement of migrations.flatMap((migration) => migration.statements)) database.exec(statement);
    // Rows as the hand-written calls stored them: 1 or 0, a rule as JSON text, and places counted across every group.
    database.exec(`
      INSERT INTO tag_groups (id, name, created_at, position, is_single_choice, is_rule) VALUES
        ('status', 'Status', '2026-01-01T00:00:00Z', 2, 1, 0), ('smart', 'Smart', '2026-01-02T00:00:00Z', 0.5, 0, 1);
      INSERT INTO tags (id, name, created_at, group_id, parent_id, position, rule, color, icon, shows_on_rows) VALUES
        ('open', 'Open', '2026-01-03T00:00:00Z', 'status', NULL, 3, NULL, '#336699', NULL, 1),
        ('waiting', 'Waiting', '2026-01-04T00:00:00Z', 'status', 'open', 7, NULL, NULL, '⏳', 0),
        ('done', 'Done', '2026-01-05T00:00:00Z', 'status', NULL, 4.5, NULL, NULL, NULL, 1),
        ('links', 'Links', '2026-01-06T00:00:00Z', 'smart', NULL, 1, '{"match":"all","conditions":[{"kind":"target","target_kind":"item"}]}', NULL, NULL, 0);
      INSERT INTO tag_assignments (target_id, tag_id) VALUES ('node-1', 'waiting'), ('node-2', 'done');
    `);
    const before = { groups: database.prepare("SELECT * FROM tag_groups ORDER BY id").all(), tags: database.prepare("SELECT * FROM tags ORDER BY id").all() };

    open_store(database);
    const api = bind_methods(() => database, () => undefined);

    // The tables are adopted as they are: no column differs, and opening rewrote no row.
    expect([...tag_group.schema_problems(database), ...tag.schema_problems(database)]).toEqual([]);
    expect(database.prepare("SELECT version FROM schema_versions WHERE owner = 'tags'").get()).toEqual({ version: 6 });
    expect({ groups: database.prepare("SELECT * FROM tag_groups ORDER BY id").all(), tags: database.prepare("SELECT * FROM tags ORDER BY id").all() }).toEqual(before);

    expect(api.list_tag_groups()).toEqual([
      { id: "smart", name: "Smart", created_at: "2026-01-02T00:00:00Z", position: 0.5, is_single_choice: false, is_rule: true },
      { id: "status", name: "Status", created_at: "2026-01-01T00:00:00Z", position: 2, is_single_choice: true, is_rule: false },
    ]);
    expect(api.list_tags().map((each) => each.id)).toEqual(["links", "open", "done", "waiting"]);
    expect(api.list_tags().find((each) => each.id === "links")).toMatchObject({ rule: { match: "all", conditions: [{ kind: "target", target_kind: "item" }] }, shows_on_rows: false });
    expect(api.list_tags().find((each) => each.id === "waiting")).toEqual({ id: "waiting", name: "Waiting", created_at: "2026-01-04T00:00:00Z", group_id: "status", parent_id: "open", position: 7, rule: null, color: null, icon: "⏳", shows_on_rows: false });

    // A new tag goes last beside the old ones, a move renumbers only its own siblings, and a rename keeps the rest.
    const late = api.add_tag({ name: " Late ", group_id: "status" });
    expect(late).toMatchObject({ name: "Late", position: 5.5, parent_id: null });
    api.move_tag(late.id, null, 0);
    expect(api.list_tags({ group_id: "status", parent_id: null }).map((each) => [each.id, each.position])).toEqual([[late.id, 0], ["open", 1], ["done", 2]]);
    api.update_tag("waiting", { name: "On hold" });
    expect(api.list_tags().find((each) => each.id === "waiting")).toMatchObject({ name: "On hold", parent_id: "open", position: 7, icon: "⏳", shows_on_rows: false });
    api.move_tag_group("status", 0);
    expect(api.list_tag_groups().map((each) => [each.id, each.position])).toEqual([["status", 0], ["smart", 1]]);

    // The old assignments are still held, and go with their tags when the tag above or the group is removed.
    expect(api.list_tag_assignments()).toEqual([{ target_id: "node-1", tag_id: "waiting" }, { target_id: "node-2", tag_id: "done" }]);
    api.remove_tag("open");
    expect(api.list_tag_assignments()).toEqual([{ target_id: "node-2", tag_id: "done" }]);
    api.remove_tag_group("status");
    expect(api.list_tag_assignments()).toEqual([]);
    expect(api.list_tags().map((each) => each.id)).toEqual(["links"]);
  });
});
