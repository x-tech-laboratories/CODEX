// The tree of nodes as callers read it: a view over the entries and their home rows in `entry_parents`, each node
// with its home parent and place, Global at the root and any node whose home row is missing read as under Global.
// Writes go through the tree's calls, never to this view.

// ── Imports ──────────────────────────────────────────────────────────────────

import { integer, real, sqliteTable, text } from "@x-tech-laboratories/x-app/drizzle";

// ── View ─────────────────────────────────────────────────────────────────────

// The view `node_tree`, made by the entries' migration `nodes`; kept out of `schema.ts` so drizzle-kit does not make it
// a table. Rejected entries are left out; a retired one reads as archived.
export const tree_nodes = sqliteTable("node_tree", {
  id: text().primaryKey(),
  parent_id: text(),
  name: text().notNull(),
  position: real().notNull(),
  is_archived: integer().notNull(),
  type: text().notNull(),
  status: text().notNull(),
  created_at: text().notNull(),
});

export type TreeNodeRow = typeof tree_nodes.$inferSelect;
