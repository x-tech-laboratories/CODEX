// Tag groups and tags as entities, whose tables and calls X-App makes, and the table of tag assignments beside them.

// ── Imports ──────────────────────────────────────────────────────────────────

import { index, primaryKey, sqliteTable, text } from "@x-tech-laboratories/x-app/drizzle";
import { define_entity } from "@x-tech-laboratories/x-app/entity";
import { drizzle_table } from "@x-tech-laboratories/x-app/entity_drizzle";

// ── Tables ───────────────────────────────────────────────────────────────────

// A named section of tags in the sidebar, kept in the order of its place.
export const tag_group = define_entity({
  name: "tag_group",
  plural: "tag_groups",
  label: "Tag group",
  table: "tag_groups",
  fields: {
    name: { type: "text", required: true, not_blank: true, title: true, hint: "The group's display name." },
    created_at: { type: "text", required: true, created: true, hint: "When the group was created." },
    position: { type: "number", writable: false, hint: "Its place in the sidebar." },
    is_single_choice: { type: "boolean", parsed: true, hint: "Whether a node or item may hold at most one tag from this group." },
    is_rule: { type: "boolean", parsed: true, hint: "Whether every tag in the group is a rule tag." },
  },
  add_with: ["name", "is_rule", "is_single_choice"],
  order: "position",
  must_exist: true,
});

// A custom tag or rule tag inside a group, optionally nested beneath a parent tag.
export const tag = define_entity({
  name: "tag",
  plural: "tags",
  label: "Tag",
  table: "tags",
  fields: {
    name: { type: "text", required: true, not_blank: true, title: true, hint: "The tag's display name." },
    created_at: { type: "text", required: true, created: true, hint: "When the tag was created." },
    group_id: { type: "link", to: "tag_groups", on_delete: "cascade", must_exist: true, label: "Tag group", hint: "The tag group this tag belongs to." },
    parent_id: { type: "link", to: "tags", nullable: true, tree: true, label: "Parent tag", hint: "The tag it is nested under, in the same group." },
    position: { type: "number", writable: false, hint: "Its place among the tags beside it." },
    rule: { type: "json", nullable: true, parsed: true, hint: "The TagRule of a rule tag; null for a manual tag." },
    color: { type: "text", nullable: true, hint: "A #rrggbb colour, or null for none." },
    icon: { type: "text", nullable: true, hint: "An emoji or icon token, or null for none." },
    shows_on_rows: { type: "boolean", default: 1, parsed: true, hint: "Whether the tag shows on list, table and card rows." },
  },
  add_with: ["name", "group_id", "parent_id", "rule", "color", "icon", "shows_on_rows"],
  order: "position",
  must_exist: true,
});

export const tag_groups = drizzle_table(tag_group);

export const tags = drizzle_table(tag, {
  references: { group_id: () => tag_groups.id },
  extra: (table) => [index("tags_by_group").on(table.group_id), index("tags_by_parent").on(table.parent_id)],
});

// Manual tag assignments on nodes (contexts/entries, including external items).
export const tag_assignments = sqliteTable(
  "tag_assignments",
  {
    target_id: text().notNull(),
    tag_id: text()
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.target_id, table.tag_id] }),
    index("tag_assignments_by_tag").on(table.tag_id),
    index("tag_assignments_by_target").on(table.target_id),
  ],
);

// Parents first, as sync applies them.
export const tag_tables = [tag_groups, tags, tag_assignments];
