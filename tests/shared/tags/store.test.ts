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
    api.move_tag_group(area.id, -1);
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
    expect(() => api.move_tag(parent.id, parent.id, 1)).toThrow(/cannot be moved under itself/i);
    expect(() => api.move_tag(parent.id, grand.id, 1)).toThrow(/cannot be moved under itself/i);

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
    expect(() => api.update_tag_group("missing", "X", false, false)).toThrow(/not found/i);
    expect(() => api.move_tag_group("missing", 1)).toThrow(/not found/i);
    expect(() => api.add_tag({ name: "X", group_id: "missing" })).toThrow(/not found/i);
    expect(() => api.add_tag({ name: "X", group_id: g1.id, parent_id: "missing" })).toThrow(/not found/i);
    expect(() => api.add_tag({ name: "X", group_id: g2.id, parent_id: t1.id })).toThrow(/same tag group/i);
    expect(() => api.update_tag("missing", { name: "X" })).toThrow(/not found/i);
    expect(() => api.move_tag("missing", null, 1)).toThrow(/not found/i);
    expect(() => api.move_tag(t1.id, "missing", 1)).toThrow(/not found/i);
    expect(() => api.move_tag(t1.id, null, 1, "missing")).toThrow(/not found/i);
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
});
