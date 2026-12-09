// The context tables, from which drizzle-kit writes the migrations and the store reads its row types.

// ── Imports ──────────────────────────────────────────────────────────────────

import { index, integer, primaryKey, real, sqliteTable, text } from "@x-tech-laboratories/x-app/drizzle";

// ── Tables ───────────────────────────────────────────────────────────────────

// The tree as kept before contexts became entries: left in the database, unsynced and unused by the code; the tree is
// read through `tree.ts` and written as entries and their parents.
export const old_contexts = sqliteTable(
  "contexts",
  {
    id: text().primaryKey(),
    parent_id: text(),
    name: text().notNull(),
    // What the context is about, in Markdown.
    notes: text().notNull().default(""),
    position: real().notNull().default(0),
    is_archived: integer().notNull().default(0),
    created_at: text().notNull(),
  },
  (table) => [index("contexts_by_parent").on(table.parent_id)],
);

// A pointer to something another app keeps, with what was last seen of it; the id is the collector and the source's own id.
export const items = sqliteTable(
  "items",
  {
    id: text().primaryKey(),
    // The collector plugin's provider id, such as "x-tasks" or "email".
    collector: text().notNull(),
    // The item's id in its own app, such as a task id or an email's Message-ID.
    source_id: text().notNull(),
    // What it is, such as "task", "note", "file", "email" or "link".
    kind: text().notNull(),
    title: text().notNull(),
    snippet: text().notNull().default(""),
    // Where it opens, such as x-tasks://task/<id>, a file:// path or a web address.
    uri: text().notNull().default(""),
    // A short state from the source, such as "done"; "missing" once the source no longer has it.
    status: text().notNull().default(""),
    // Other facts from the source as a JSON object of text, such as an email's sender.
    detail: text().notNull().default("{}"),
    // When the collector last answered for it, as an ISO timestamp; empty for never.
    seen_at: text().notNull().default(""),
    created_at: text().notNull(),
  },
  (table) => [index("items_by_collector").on(table.collector)],
);

// An item filed under a node of the tree, with a few words on what it is to that node, the feed that brought it, and
// what the checks last found of it. The item need not be kept in `items`: one CODEX keeps no pointer to stays not
// checked.
export const filed_items = sqliteTable(
  "filed_items",
  {
    // The node's entry id; removing a node removes what is filed under it.
    node_id: text().notNull(),
    // An item's id in CODEX, such as "x-tasks:<id>".
    item_id: text().notNull(),
    // A few words on what the item is to the node.
    note: text().notNull().default(""),
    position: real().notNull().default(0),
    added_at: text().notNull(),
    // The feed that brought it, as the collector and feed id such as "x-tasks:tag:<id>"; empty for one filed by hand.
    via: text().notNull().default(""),
    // 1 when the item was found when last checked, 0 when it was not; null until it is checked.
    found: integer(),
    checked_at: text().notNull().default(""),
    // What of the item the node's body repeats, such as its state or a date its app holds, as the restatement check
    // last found it; empty when it repeats nothing or has not been compared.
    restates: text().notNull().default(""),
  },
  (table) => [primaryKey({ columns: [table.node_id, table.item_id] }), index("filed_items_by_item").on(table.item_id)],
);

// A node's binding to a group or container in another app, such as an X-Tasks tag or a bookmark folder: pull brings its
// items in and lets them leave with it, push places the node's items there, both does each.
export const context_feeds = sqliteTable(
  "context_feeds",
  {
    // The node's entry id; removing a node removes its bindings.
    context_id: text().notNull(),
    collector: text().notNull(),
    // The group's or container's id in the collector's app, such as "tag:<id>", "folder:<guid>" or a path.
    feed_id: text().notNull(),
    label: text().notNull(),
    added_at: text().notNull(),
    // "pull", "push" or "both".
    direction: text().notNull().default("pull"),
  },
  (table) => [primaryKey({ columns: [table.context_id, table.collector, table.feed_id] })],
);

// How each binding's last sync went on this device; not synced and not in History, since every refresh rewrites it.
export const binding_runs = sqliteTable(
  "binding_runs",
  {
    context_id: text().notNull(),
    collector: text().notNull(),
    feed_id: text().notNull(),
    synced_at: text().notNull(),
    // "ok", "partial" or "failed".
    status: text().notNull(),
    error: text().notNull().default(""),
    // The sync's counts as JSON: { joined, left, placed, problems }.
    report: text().notNull().default("{}"),
  },
  (table) => [primaryKey({ columns: [table.context_id, table.collector, table.feed_id] })],
);

// How a context's page showed its items before they became the attributes view and card_places; left unused, as
// old_contexts is.
export const context_views = sqliteTable("context_views", {
  context_id: text()
    .primaryKey()
    .references(() => old_contexts.id, { onDelete: "cascade" }),
  // "list", "cards", "grouped" or "graph".
  view: text().notNull().default("list"),
  // Each card's place in the grid as a JSON list of { id, x, y, w, h }, by item id.
  card_places: text().notNull().default("[]"),
});

// The group in another app a context's children were made from, before it became the attribute seeded_from; left
// unused, as old_contexts is.
export const context_seeds = sqliteTable("context_seeds", {
  context_id: text()
    .primaryKey()
    .references(() => old_contexts.id, { onDelete: "cascade" }),
  collector: text().notNull(),
  group_id: text().notNull(),
  label: text().notNull(),
  added_at: text().notNull(),
});

// Parents first, as sync applies them; the nodes themselves sync as entries.
export const context_tables = [items, filed_items, context_feeds];
