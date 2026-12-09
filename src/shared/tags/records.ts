// Reads and writes for tag groups, hierarchical tags, rule tags and manual tag assignments.

// ── Imports ──────────────────────────────────────────────────────────────────

import { in_transaction, type SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { new_id } from "../feature.ts";
import {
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
  type AddTagInput,
  type Tag,
  type TagAssignment,
  type TagGroup,
  type TagRule,
  type UpdateTagInput,
} from "./model.ts";
import { tag_subtree_ids, validate_tag_rule } from "./rules.ts";

// ── Row shapes ───────────────────────────────────────────────────────────────

interface TagGroupRow {
  id: string;
  name: string;
  created_at: string;
  position: number;
  is_single_choice: number;
  is_rule: number;
}

interface TagRow {
  id: string;
  name: string;
  created_at: string;
  group_id: string;
  parent_id: string | null;
  position: number;
  rule: string | null;
  color: string | null;
  icon: string | null;
  shows_on_rows: number;
}

interface TagAssignmentRow {
  target_id: string;
  tag_id: string;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function now_iso(): string {
  return new Date().toISOString();
}

function next_position(database: SqlDatabase, table: "tag_groups" | "tags"): number {
  const row = database.prepare(`SELECT COALESCE(MAX(position), 0) AS max_pos FROM ${table}`).get() as { max_pos: number } | undefined;
  return (row?.max_pos ?? 0) + 1;
}

function clean_name(raw: string, label: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error(`${label} name cannot be empty.`);
  return trimmed;
}

function clean_optional_text(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parse_rule(raw: string | null): TagRule | null {
  if (raw === null) return null;
  try {
    return validate_tag_rule(JSON.parse(raw));
  } catch {
    return empty_tag_rule;
  }
}

function to_group(row: TagGroupRow): TagGroup {
  return {
    id: row.id,
    name: row.name,
    created_at: row.created_at,
    position: row.position,
    is_single_choice: row.is_single_choice === 1,
    is_rule: row.is_rule === 1,
  };
}

function to_tag(row: TagRow): Tag {
  return {
    id: row.id,
    name: row.name,
    created_at: row.created_at,
    group_id: row.group_id,
    parent_id: row.parent_id,
    position: row.position,
    rule: parse_rule(row.rule),
    color: row.color,
    icon: row.icon,
    shows_on_rows: row.shows_on_rows !== 0,
  };
}

// ── Preset seed ──────────────────────────────────────────────────────────────

// Seeds the default Filters rule group (Untagged and Unfiled) once when the tags tables are first migrated.
export function seed_preset_filters(database: SqlDatabase): void {
  const created_at = now_iso();
  database
    .prepare("INSERT OR IGNORE INTO tag_groups (id, name, created_at, position, is_single_choice, is_rule) VALUES (?, ?, ?, ?, 0, 1)")
    .run(preset_filters_group_id, "Filters", created_at, 1);
  const untagged_rule: TagRule = { match: "all", conditions: [{ kind: "tagged", is_tagged: false }] };
  const unfiled_rule: TagRule = { match: "all", conditions: [{ kind: "unfiled", is_unfiled: true }] };
  database
    .prepare("INSERT OR IGNORE INTO tags (id, name, created_at, group_id, parent_id, position, rule, color, icon, shows_on_rows) VALUES (?, ?, ?, ?, NULL, ?, ?, NULL, NULL, 0)")
    .run(preset_untagged_tag_id, "Untagged", created_at, preset_filters_group_id, 1, JSON.stringify(untagged_rule));
  database
    .prepare("INSERT OR IGNORE INTO tags (id, name, created_at, group_id, parent_id, position, rule, color, icon, shows_on_rows) VALUES (?, ?, ?, ?, NULL, ?, ?, NULL, NULL, 0)")
    .run(preset_unfiled_tag_id, "Unfiled", created_at, preset_filters_group_id, 2, JSON.stringify(unfiled_rule));
}

// Seeds the default Area single-choice group (matching X-Tasks) and Types rule group (Notes, Blueprints, Guidance, Jobs).
export function seed_preset_types(database: SqlDatabase): void {
  const created_at = now_iso();
  database
    .prepare("INSERT OR IGNORE INTO tag_groups (id, name, created_at, position, is_single_choice, is_rule) VALUES (?, ?, ?, ?, 1, 0)")
    .run(preset_area_group_id, "Area", created_at, 0);
  const areas = ["Career", "Finances", "Home", "Car", "Tech", "Fitness", "Grooming", "Sexual", "Social", "Health", "Mental", "Productivity", "Fun"];
  const area_stmt = database.prepare(
    "INSERT OR IGNORE INTO tags (id, name, created_at, group_id, parent_id, position, rule, color, icon, shows_on_rows) VALUES (?, ?, ?, ?, NULL, ?, NULL, NULL, NULL, 1)",
  );
  areas.forEach((name, index) => {
    area_stmt.run(`area_${name.toLowerCase()}`, name, created_at, preset_area_group_id, index + 1);
  });

  database
    .prepare("INSERT OR IGNORE INTO tag_groups (id, name, created_at, position, is_single_choice, is_rule) VALUES (?, ?, ?, ?, 0, 1)")
    .run(preset_types_group_id, "Types", created_at, 0.5);
  const presets: [string, string, number, string][] = [
    [preset_notes_tag_id, "Notes", 1, "note"],
    [preset_blueprints_tag_id, "Blueprints", 2, "blueprint"],
    [preset_guidance_tag_id, "Guidance", 3, "guidance"],
    [preset_jobs_tag_id, "Jobs", 4, "job"],
    [preset_containers_tag_id, "Containers", 5, "container"],
  ];
  const stmt = database.prepare(
    "INSERT OR IGNORE INTO tags (id, name, created_at, group_id, parent_id, position, rule, color, icon, shows_on_rows) VALUES (?, ?, ?, ?, NULL, ?, ?, NULL, NULL, 0)",
  );
  for (const [id, name, position, kind] of presets) {
    const rule: TagRule = {
      match: "all",
      conditions: [
        { kind: "target", target_kind: "node" },
        { kind: "kind", value: kind, matches: true },
      ],
    };
    stmt.run(id, name, created_at, preset_types_group_id, position, JSON.stringify(rule));
  }
}

// Seeds the Containers preset type tag on existing databases upgraded from before container nodes existed.
export function seed_preset_container_type(database: SqlDatabase): void {
  const group = database.prepare("SELECT id FROM tag_groups WHERE id = ?").get(preset_types_group_id);
  if (!group) return;
  const rule: TagRule = {
    match: "all",
    conditions: [
      { kind: "target", target_kind: "node" },
      { kind: "kind", value: "container", matches: true },
    ],
  };
  database
    .prepare("INSERT OR IGNORE INTO tags (id, name, created_at, group_id, parent_id, position, rule, color, icon, shows_on_rows) VALUES (?, ?, ?, ?, NULL, ?, ?, NULL, NULL, 0)")
    .run(preset_containers_tag_id, "Containers", now_iso(), preset_types_group_id, 5, JSON.stringify(rule));
}

// ── Tag groups ───────────────────────────────────────────────────────────────

export function list_tag_groups(database: SqlDatabase): TagGroup[] {
  const rows = database.prepare("SELECT id, name, created_at, position, is_single_choice, is_rule FROM tag_groups ORDER BY position, created_at").all() as unknown as TagGroupRow[];
  return rows.map(to_group);
}

export function add_tag_group(database: SqlDatabase, name: string, is_rule = false, is_single_choice = false): TagGroup {
  const clean = clean_name(name, "Tag group");
  const single = is_single_choice && !is_rule;
  const group: TagGroup = {
    id: new_id(),
    name: clean,
    created_at: now_iso(),
    position: next_position(database, "tag_groups"),
    is_single_choice: single,
    is_rule,
  };
  database
    .prepare("INSERT INTO tag_groups (id, name, created_at, position, is_single_choice, is_rule) VALUES (?, ?, ?, ?, ?, ?)")
    .run(group.id, group.name, group.created_at, group.position, single ? 1 : 0, is_rule ? 1 : 0);
  return group;
}

// A group turned to rules gives each plain tag an empty rule and clears manual assignments; one turned plain drops rules.
export function update_tag_group(database: SqlDatabase, id: string, name: string, is_rule: boolean, is_single_choice: boolean): void {
  const clean = clean_name(name, "Tag group");
  const single = is_single_choice && !is_rule;
  in_transaction(database, () => {
    const result = database.prepare("UPDATE tag_groups SET name = ?, is_rule = ?, is_single_choice = ? WHERE id = ?").run(clean, is_rule ? 1 : 0, single ? 1 : 0, id);
    if (result.changes === 0) throw new Error(`Tag group "${id}" was not found.`);
    if (is_rule) {
      database.prepare("UPDATE tags SET rule = ? WHERE group_id = ? AND rule IS NULL").run(JSON.stringify(empty_tag_rule), id);
      database.prepare("DELETE FROM tag_assignments WHERE tag_id IN (SELECT id FROM tags WHERE group_id = ?)").run(id);
    } else {
      database.prepare("UPDATE tags SET rule = NULL WHERE group_id = ?").run(id);
    }
  });
}

export function move_tag_group(database: SqlDatabase, id: string, position: number): void {
  const result = database.prepare("UPDATE tag_groups SET position = ? WHERE id = ?").run(position, id);
  if (result.changes === 0) throw new Error(`Tag group "${id}" was not found.`);
}

// Removes the group together with its tags and their assignments.
export function remove_tag_group(database: SqlDatabase, id: string): void {
  in_transaction(database, () => {
    database.prepare("DELETE FROM tag_assignments WHERE tag_id IN (SELECT id FROM tags WHERE group_id = ?)").run(id);
    database.prepare("DELETE FROM tags WHERE group_id = ?").run(id);
    database.prepare("DELETE FROM tag_groups WHERE id = ?").run(id);
  });
}

// ── Tags ─────────────────────────────────────────────────────────────────────

export function list_tags(database: SqlDatabase): Tag[] {
  const rows = database
    .prepare("SELECT id, name, created_at, group_id, parent_id, position, rule, color, icon, shows_on_rows FROM tags ORDER BY position, created_at")
    .all() as unknown as TagRow[];
  return rows.map(to_tag);
}

export function add_tag(database: SqlDatabase, input: AddTagInput): Tag {
  const name = clean_name(input.name, "Tag");
  const group = database.prepare("SELECT id, is_rule FROM tag_groups WHERE id = ?").get(input.group_id) as { id: string; is_rule: number } | undefined;
  if (!group) throw new Error(`Tag group "${input.group_id}" was not found.`);
  const parent_id = input.parent_id ?? null;
  if (parent_id !== null) {
    const parent = database.prepare("SELECT id, group_id FROM tags WHERE id = ?").get(parent_id) as { id: string; group_id: string } | undefined;
    if (!parent) throw new Error(`Parent tag "${parent_id}" was not found.`);
    if (parent.group_id !== input.group_id) throw new Error("A child tag must belong to the same tag group as its parent.");
  }
  const rule = input.rule !== undefined && input.rule !== null ? validate_tag_rule(input.rule) : group.is_rule === 1 ? empty_tag_rule : null;
  const color = clean_optional_text(input.color);
  const icon = clean_optional_text(input.icon);
  const shows_on_rows = input.shows_on_rows ?? true;
  const tag: Tag = {
    id: new_id(),
    name,
    created_at: now_iso(),
    group_id: input.group_id,
    parent_id,
    position: next_position(database, "tags"),
    rule,
    color,
    icon,
    shows_on_rows,
  };
  database
    .prepare("INSERT INTO tags (id, name, created_at, group_id, parent_id, position, rule, color, icon, shows_on_rows) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(tag.id, tag.name, tag.created_at, tag.group_id, tag.parent_id, tag.position, rule === null ? null : JSON.stringify(rule), color, icon, shows_on_rows ? 1 : 0);
  return tag;
}

// A rule tag is never held by hand, so giving a tag a rule clears any existing manual assignments for it.
export function update_tag(database: SqlDatabase, id: string, input: UpdateTagInput): void {
  const name = clean_name(input.name, "Tag");
  const existing = database.prepare("SELECT id, rule, color, icon, shows_on_rows FROM tags WHERE id = ?").get(id) as
    | { id: string; rule: string | null; color: string | null; icon: string | null; shows_on_rows: number }
    | undefined;
  if (!existing) throw new Error(`Tag "${id}" was not found.`);
  const next_rule = input.rule === undefined ? parse_rule(existing.rule) : input.rule === null ? null : validate_tag_rule(input.rule);
  const color = input.color === undefined ? existing.color : clean_optional_text(input.color);
  const icon = input.icon === undefined ? existing.icon : clean_optional_text(input.icon);
  const shows_on_rows = input.shows_on_rows === undefined ? existing.shows_on_rows !== 0 : input.shows_on_rows;
  in_transaction(database, () => {
    database
      .prepare("UPDATE tags SET name = ?, rule = ?, color = ?, icon = ?, shows_on_rows = ? WHERE id = ?")
      .run(name, next_rule === null ? null : JSON.stringify(next_rule), color, icon, shows_on_rows ? 1 : 0, id);
    if (next_rule !== null) database.prepare("DELETE FROM tag_assignments WHERE tag_id = ?").run(id);
  });
}

// Moves a tag within its group (or into another group when given), rejecting moves into itself or its own descendants.
export function move_tag(database: SqlDatabase, id: string, parent_id: string | null, position: number, group_id?: string): void {
  const all = list_tags(database);
  const target = all.find((tag) => tag.id === id);
  if (!target) throw new Error(`Tag "${id}" was not found.`);
  const subtree = tag_subtree_ids(id, all);
  if (parent_id !== null) {
    if (subtree.has(parent_id)) throw new Error("A tag cannot be moved under itself or one of its sub-tags.");
    const parent = all.find((tag) => tag.id === parent_id);
    if (!parent) throw new Error(`Parent tag "${parent_id}" was not found.`);
    const resolved_group = group_id ?? parent.group_id;
    if (parent.group_id !== resolved_group) throw new Error("A child tag must belong to the same tag group as its parent.");
    in_transaction(database, () => {
      database.prepare("UPDATE tags SET parent_id = ?, position = ?, group_id = ? WHERE id = ?").run(parent_id, position, resolved_group, id);
      if (resolved_group !== target.group_id) {
        for (const child_id of subtree) {
          if (child_id !== id) database.prepare("UPDATE tags SET group_id = ? WHERE id = ?").run(resolved_group, child_id);
        }
      }
    });
    return;
  }
  const resolved_group = group_id ?? target.group_id;
  if (resolved_group !== target.group_id) {
    const group = database.prepare("SELECT id FROM tag_groups WHERE id = ?").get(resolved_group);
    if (!group) throw new Error(`Tag group "${resolved_group}" was not found.`);
  }
  in_transaction(database, () => {
    database.prepare("UPDATE tags SET parent_id = NULL, position = ?, group_id = ? WHERE id = ?").run(position, resolved_group, id);
    if (resolved_group !== target.group_id) {
      for (const child_id of subtree) {
        if (child_id !== id) database.prepare("UPDATE tags SET group_id = ? WHERE id = ?").run(resolved_group, child_id);
      }
    }
  });
}

// Removes a tag together with all of its descendant sub-tags and their assignments.
export function remove_tag(database: SqlDatabase, id: string): void {
  const subtree = [...tag_subtree_ids(id, list_tags(database))];
  in_transaction(database, () => {
    for (const tag_id of subtree) {
      database.prepare("DELETE FROM tag_assignments WHERE tag_id = ?").run(tag_id);
      database.prepare("DELETE FROM tags WHERE id = ?").run(tag_id);
    }
  });
}

// ── Tag assignments ──────────────────────────────────────────────────────────

export function list_tag_assignments(database: SqlDatabase, target_id?: string): TagAssignment[] {
  if (target_id !== undefined) {
    const rows = database
      .prepare("SELECT target_id, tag_id FROM tag_assignments WHERE target_id = ? ORDER BY tag_id")
      .all(target_id) as unknown as TagAssignmentRow[];
    return rows.map((row) => ({ target_id: row.target_id, tag_id: row.tag_id }));
  }
  const rows = database.prepare("SELECT target_id, tag_id FROM tag_assignments ORDER BY target_id, tag_id").all() as unknown as TagAssignmentRow[];
  return rows.map((row) => ({ target_id: row.target_id, tag_id: row.tag_id }));
}

// Applies a manual tag to a node or external item; in a single-choice group it replaces any other tag from that group.
export function tag_target(database: SqlDatabase, target_id: string, tag_id: string): void {
  const clean_target = target_id.trim();
  if (!clean_target) throw new Error("Target id cannot be empty.");
  const tag = database
    .prepare("SELECT tags.id, tags.group_id, tags.rule, tag_groups.is_single_choice, tag_groups.is_rule FROM tags JOIN tag_groups ON tag_groups.id = tags.group_id WHERE tags.id = ?")
    .get(tag_id) as { id: string; group_id: string; rule: string | null; is_single_choice: number; is_rule: number } | undefined;
  if (!tag) throw new Error(`Tag "${tag_id}" was not found.`);
  if (tag.rule !== null || tag.is_rule === 1) throw new Error("Rule tags are computed automatically and cannot be assigned by hand.");
  in_transaction(database, () => {
    if (tag.is_single_choice === 1) {
      database
        .prepare("DELETE FROM tag_assignments WHERE target_id = ? AND tag_id IN (SELECT id FROM tags WHERE group_id = ?)")
        .run(clean_target, tag.group_id);
    }
    database.prepare("INSERT OR IGNORE INTO tag_assignments (target_id, tag_id) VALUES (?, ?)").run(clean_target, tag_id);
  });
}

export function untag_target(database: SqlDatabase, target_id: string, tag_id: string): void {
  database.prepare("DELETE FROM tag_assignments WHERE target_id = ? AND tag_id = ?").run(target_id, tag_id);
}

// Rebuilds legacy tag_assignments tables that still carry target_kind because earlier databases reached version 3 or 4
// before migration 20261207191458_sudden_wind_dancer was appended after the preset seed steps.
export function ensure_tag_assignments_unified(database: SqlDatabase): void {
  const columns = database.prepare("PRAGMA table_info(tag_assignments)").all() as { name: string }[];
  if (!columns.some((column) => column.name === "target_kind")) return;
  database.exec(`
    CREATE TABLE __new_tag_assignments (
      target_id text NOT NULL,
      tag_id text NOT NULL,
      CONSTRAINT tag_assignments_pk PRIMARY KEY(target_id, tag_id),
      CONSTRAINT fk_tag_assignments_tag_id_tags_id_fk FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
    );
    INSERT OR IGNORE INTO __new_tag_assignments(target_id, tag_id) SELECT target_id, tag_id FROM tag_assignments;
    DROP TABLE tag_assignments;
    ALTER TABLE __new_tag_assignments RENAME TO tag_assignments;
    CREATE INDEX tag_assignments_by_tag ON tag_assignments (tag_id);
    CREATE INDEX tag_assignments_by_target ON tag_assignments (target_id);
  `);
}
