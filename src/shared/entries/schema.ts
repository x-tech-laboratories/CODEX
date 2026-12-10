// The entries' tables, from which drizzle-kit writes the migrations and the store reads its row types.

// ── Imports ──────────────────────────────────────────────────────────────────

import { index, integer, primaryKey, real, sql, sqliteTable, text } from "@x-tech-laboratories/x-app/drizzle";

// The type a node's attributes make it, as SQL over its own row, in the order types_from_attributes decides it.
export const type_from_attributes_sql = sql.raw(
  "CASE WHEN json_type(attributes, '$.job') IS NOT NULL AND json_type(attributes, '$.job') <> 'null' THEN 'job' " +
    "WHEN json_type(attributes, '$.blueprint') IS NOT NULL AND json_type(attributes, '$.blueprint') <> 'null' THEN 'blueprint' " +
    "WHEN json_type(attributes, '$.guidance') IS NOT NULL AND json_type(attributes, '$.guidance') <> 'null' THEN 'guidance' " +
    "WHEN json_type(attributes, '$.entity') IS NOT NULL AND json_type(attributes, '$.entity') <> 'null' THEN 'entity' " +
    "WHEN json_type(attributes, '$.field') IS NOT NULL AND json_type(attributes, '$.field') <> 'null' THEN 'field' " +
    "WHEN json_type(attributes, '$.bindings') = 'array' THEN 'container' " +
    "WHEN json_type(attributes, '$.external') = 'object' THEN 'item' ELSE 'note' END",
);

// ── Tables ───────────────────────────────────────────────────────────────────

// Something CODEX itself knows or does, of a registered type, with its type's attributes in one JSON object.
export const entries = sqliteTable(
  "entries",
  {
    id: text().primaryKey(),
    // What the node's attributes make it, worked out by SQLite and never written: its first attribute group in deciding
    // order, a container by its bindings, an item by its app pointer, or else a note. Kept as an index for queries.
    type: text().generatedAlwaysAs(type_from_attributes_sql, { mode: "virtual" }).notNull(),
    title: text().notNull(),
    // Short Markdown, capped on write.
    body: text().notNull().default(""),
    // The type's attributes as one JSON object, checked against the shape the type registered; a sync map column, so
    // two devices changing different attributes of one entry both keep theirs.
    attributes: text().notNull().default("{}"),
    // "proposed", "accepted" or "rejected".
    status: text().notNull(),
    // Who made it: "user", "rule", "engine" or "program"; with the rule's name, or the engine and model.
    made_by: text().notNull(),
    rule: text().notNull().default(""),
    engine: text().notNull().default(""),
    model: text().notNull().default(""),
    // The item or message it came from, as "item:<id>" or "message:<id>", and a short excerpt; both empty when none was given.
    evidence_ref: text().notNull().default(""),
    evidence_excerpt: text().notNull().default(""),
    // The sources whose content it carries, as a JSON list of collector ids, so hosted engines are screened from it.
    sources: text().notNull().default("[]"),
    created_at: text().notNull(),
    changed_at: text().notNull(),
    // When the user accepted or rejected it; empty for one made accepted or still waiting.
    decided_at: text().notNull().default(""),
    // When it was retired; empty while in use.
    retired_at: text().notNull().default(""),
    // 1 for one CODEX made with a fixed id, which cannot be removed or rejected.
    is_fixed: integer().notNull().default(0),
  },
  (table) => [index("entries_by_type").on(table.type), index("entries_by_status").on(table.status)],
);

// A typed link between two entries.
export const entry_links = sqliteTable(
  "entry_links",
  {
    id: text().primaryKey(),
    from_id: text().notNull(),
    to_id: text().notNull(),
    // "about", "related_to", "depends_on" or "same_as", with an optional free label; "part_of" only on a link kept from
    // before the tree, which no code reads.
    type: text().notNull(),
    label: text().notNull().default(""),
    status: text().notNull(),
    made_by: text().notNull(),
    rule: text().notNull().default(""),
    engine: text().notNull().default(""),
    model: text().notNull().default(""),
    evidence_ref: text().notNull().default(""),
    evidence_excerpt: text().notNull().default(""),
    sources: text().notNull().default("[]"),
    // When it was true, as ISO timestamps; empty from for always, empty until for still true. A link that stops being
    // true is closed by setting until, never deleted.
    valid_from: text().notNull().default(""),
    valid_until: text().notNull().default(""),
    recorded_at: text().notNull(),
    decided_at: text().notNull().default(""),
  },
  (table) => [index("entry_links_by_from").on(table.from_id), index("entry_links_by_to").on(table.to_id), index("entry_links_by_status").on(table.status)],
);

// Where a node sits in the tree: each row puts the child under a parent at a place among its siblings. Every node but
// Global has exactly one home row, which its breadcrumb follows, and may have more rows as clones under other parents.
export const entry_parents = sqliteTable(
  "entry_parents",
  {
    child_id: text().notNull(),
    parent_id: text().notNull(),
    // Its place among the parent's children, lowest first.
    position: real().notNull().default(0),
    // 1 for the home parent, 0 for a clone.
    is_home: integer().notNull().default(0),
    added_at: text().notNull(),
    // Optional words on what this child is to this parent.
    note: text().notNull().default(""),
    // Optional feed id (such as "x-tasks:tag:<id>") when placed by a followed feed; empty when placed by hand.
    via: text().notNull().default(""),
    // For an item node: 1 when its app still had it when last checked, 0 when not; null until checked.
    found: integer(),
    checked_at: text().notNull().default(""),
    // For an item node: what the parent's body restates of what its app last said; empty when nothing.
    restates: text().notNull().default(""),
  },
  (table) => [primaryKey({ columns: [table.child_id, table.parent_id] }), index("entry_parents_by_parent").on(table.parent_id)],
);

// Each accept or reject the user made of a proposed entry or link, by who made it, kept when the entry or link goes:
// a log outside memory, the signal later work learns from.
export const entry_decisions = sqliteTable("entry_decisions", {
  id: text().primaryKey(),
  // "entry" or "link", and its id.
  target: text().notNull(),
  target_id: text().notNull(),
  made_by: text().notNull(),
  rule: text().notNull().default(""),
  engine: text().notNull().default(""),
  model: text().notNull().default(""),
  // "accepted" or "rejected".
  decision: text().notNull(),
  decided_at: text().notNull(),
});

export const entries_tables = [entries, entry_links, entry_parents, entry_decisions];

// The columns sync merges key by key rather than as one value.
export const entries_map_columns = { entries: ["attributes"] };
