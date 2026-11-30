// The tree of contexts as callers read it: a view over the `context` entries and their attributes, each row shaped as
// a context, with Global at the root and any context with no parent read as under Global. Writes go through the
// contexts feature's calls, never to this view.

// ── Imports ──────────────────────────────────────────────────────────────────

import { integer, real, sqliteTable, text } from "@x-tech-laboratories/x-app/drizzle";

// ── View ─────────────────────────────────────────────────────────────────────

// The view `context_tree`, made by the contexts migration `context_entries`; kept out of `schema.ts` so drizzle-kit does
// not make it a table.
export const contexts = sqliteTable("context_tree", {
  id: text().primaryKey(),
  parent_id: text(),
  name: text().notNull(),
  // What the context is about, in Markdown, until guidance holds it.
  notes: text().notNull(),
  position: real().notNull(),
  is_archived: integer().notNull(),
  created_at: text().notNull(),
});

export type ContextRow = typeof contexts.$inferSelect;
