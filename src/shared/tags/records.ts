// What CODEX adds to the generated calls of tag groups and tags: preset seeds, rule tags, single choice, a tag changing its group, and manual tag assignments.

// ── Imports ──────────────────────────────────────────────────────────────────

import { in_transaction, type SqlDatabase } from "@x-tech-laboratories/x-app/sql";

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
import { tag, tag_group } from "./schema.ts";

// ── Helpers ──────────────────────────────────────────────────────────────────

const groups = tag_group.methods;
const tags = tag.methods;

function now_iso(): string {
  return new Date().toISOString();
}

// A colour or icon with the spaces around it dropped, null when nothing is left, and left out when not given.
// Workaround: X-App's blank_as_null is on its branch entity-tree-gaps, unreleased.
function clean_optional_text(raw: string | null | undefined): string | null | undefined {
  return typeof raw === "string" ? raw.trim() || null : raw;
}

// A tag as read, a stored rule that is not a valid rule taken as the empty rule, so a damaged row breaks no reader.
// Workaround: X-App's checked json is on its branch entity-tree-gaps, unreleased.
function with_rule(row: ReturnType<typeof tags.get_tag>): Tag {
  if (row.rule === null) return { ...row, rule: null };
  try {
    return { ...row, rule: validate_tag_rule(row.rule) };
  } catch {
    return { ...row, rule: empty_tag_rule };
  }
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

// A rule group is never single choice, since its tags are not held by hand.
export function add_tag_group(database: SqlDatabase, name: string, is_rule = false, is_single_choice = false): TagGroup {
  // Workaround: the generated add_ gives only the id (X-App #949).
  return groups.get_tag_group(database, groups.add_tag_group(database, name, is_rule, is_single_choice && !is_rule));
}

// A group turned to rules gives each plain tag an empty rule and clears manual assignments; one turned plain drops rules.
// A flag left out stays as it is, and so do the group's tags when is_rule is left out.
export function update_tag_group(database: SqlDatabase, id: string, name: string, is_rule?: boolean, is_single_choice?: boolean): void {
  in_transaction(database, () => {
    const holds_rules = is_rule ?? groups.get_tag_group(database, id).is_rule;
    groups.update_tag_group(database, id, { name, is_rule, is_single_choice: holds_rules ? false : is_single_choice });
    if (is_rule === undefined) return;
    if (is_rule) {
      database.prepare("UPDATE tags SET rule = ? WHERE group_id = ? AND rule IS NULL").run(JSON.stringify(empty_tag_rule), id);
      database.prepare("DELETE FROM tag_assignments WHERE tag_id IN (SELECT id FROM tags WHERE group_id = ?)").run(id);
    } else {
      database.prepare("UPDATE tags SET rule = NULL WHERE group_id = ?").run(id);
    }
  });
}

// ── Tags ─────────────────────────────────────────────────────────────────────

// Every tag in the order of its place, its rule as the rule itself.
export function list_tags(database: SqlDatabase, where?: Partial<Tag>): Tag[] {
  return tags.list_tags(database, where).map(with_rule);
}

export function get_tag(database: SqlDatabase, id: string): Tag {
  return with_rule(tags.get_tag(database, id));
}

// A tag added to a rule group with no rule of its own starts with the empty rule.
export function add_tag(database: SqlDatabase, input: AddTagInput): Tag {
  const group = groups.get_tag_group(database, input.group_id);
  const rule = input.rule !== undefined && input.rule !== null ? validate_tag_rule(input.rule) : group.is_rule ? empty_tag_rule : null;
  const id = tags.add_tag(database, input.name, input.group_id, input.parent_id ?? null, rule, clean_optional_text(input.color) ?? null, clean_optional_text(input.icon) ?? null, input.shows_on_rows ?? true);
  // Workaround: the generated add_ gives only the id (X-App #949).
  return get_tag(database, id);
}

// A rule tag is never held by hand, so giving a tag a rule clears any existing manual assignments for it.
export function update_tag(database: SqlDatabase, id: string, input: UpdateTagInput): void {
  in_transaction(database, () => {
    const rule = input.rule ? validate_tag_rule(input.rule) : input.rule;
    tags.update_tag(database, id, { name: input.name, rule, color: clean_optional_text(input.color), icon: clean_optional_text(input.icon), shows_on_rows: input.shows_on_rows });
    if (tags.get_tag(database, id).rule !== null) database.prepare("DELETE FROM tag_assignments WHERE tag_id = ?").run(id);
  });
}

// Puts a tag in the group given, or its new parent's, with its sub-tags, then at the place given under that parent.
export function move_tag(database: SqlDatabase, id: string, parent_id: string | null, position: number, group_id?: string): void {
  in_transaction(database, () => {
    const group = group_id ?? (parent_id === null ? undefined : tags.get_tag(database, parent_id).group_id);
    if (group !== undefined) tags.update_tag(database, id, { group_id: group, parent_id });
    tags.move_tag(database, id, position, parent_id);
  });
}

// Removes a tag together with all of its descendant sub-tags; their assignments go with them.
// Workaround: X-App's tree remove is on its branch entity-tree-gaps, unreleased.
export function remove_tag(database: SqlDatabase, id: string): void {
  in_transaction(database, () => {
    for (const each of tag_subtree_ids(id, list_tags(database))) tags.remove_tag(database, each);
  });
}

// ── Tag assignments ──────────────────────────────────────────────────────────

export function list_tag_assignments(database: SqlDatabase, target_id?: string): TagAssignment[] {
  const rows =
    target_id === undefined
      ? database.prepare("SELECT target_id, tag_id FROM tag_assignments ORDER BY target_id, tag_id").all()
      : database.prepare("SELECT target_id, tag_id FROM tag_assignments WHERE target_id = ? ORDER BY tag_id").all(target_id);
  return rows.map((row) => ({ ...(row as unknown as TagAssignment) }));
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
