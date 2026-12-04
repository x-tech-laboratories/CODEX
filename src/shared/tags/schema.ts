// The tag tables, from which drizzle-kit writes the migrations and the store reads its row types.

// ── Imports ──────────────────────────────────────────────────────────────────

import { index, integer, primaryKey, real, sqliteTable, text } from "@x-tech-laboratories/x-app/drizzle";

// ── Tables ───────────────────────────────────────────────────────────────────

// A named section of tags in the sidebar.
export const tag_groups = sqliteTable("tag_groups", {
  id: text().primaryKey(),
  name: text().notNull(),
  created_at: text().notNull(),
  position: real().notNull().default(0),
  // 1 when a target may hold at most one tag from this group.
  is_single_choice: integer().notNull().default(0),
  // 1 when every tag in the group is a rule tag.
  is_rule: integer().notNull().default(0),
});

// A custom tag or rule tag inside a group, optionally nested beneath a parent tag.
export const tags = sqliteTable(
  "tags",
  {
    id: text().primaryKey(),
    name: text().notNull(),
    created_at: text().notNull(),
    group_id: text()
      .notNull()
      .references(() => tag_groups.id, { onDelete: "cascade" }),
    parent_id: text(),
    position: real().notNull().default(0),
    // JSON-encoded TagRule for rule tags; null for manual tags.
    rule: text(),
    color: text(),
    icon: text(),
    // 1 to show on list/table/card rows, 0 to hide from rows while keeping in sidebar and details.
    shows_on_rows: integer().notNull().default(1),
  },
  (table) => [index("tags_by_group").on(table.group_id), index("tags_by_parent").on(table.parent_id)],
);

// Manual tag assignments on nodes (contexts/entries) and items.
export const tag_assignments = sqliteTable(
  "tag_assignments",
  {
    // "node" or "item".
    target_kind: text().notNull(),
    target_id: text().notNull(),
    tag_id: text()
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.target_kind, table.target_id, table.tag_id] }),
    index("tag_assignments_by_tag").on(table.tag_id),
    index("tag_assignments_by_target").on(table.target_kind, table.target_id),
  ],
);

// Parents first, as sync applies them.
export const tag_tables = [tag_groups, tags, tag_assignments];
