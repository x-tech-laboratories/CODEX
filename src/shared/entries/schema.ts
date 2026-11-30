// The entries' tables, from which drizzle-kit writes the migrations and the store reads its row types.

// ── Imports ──────────────────────────────────────────────────────────────────

import { index, integer, sqliteTable, text } from "@x-tech-laboratories/x-app/drizzle";

// ── Tables ───────────────────────────────────────────────────────────────────

// Something CODEX itself knows or does, of a registered type, with its type's attributes in one JSON object.
export const entries = sqliteTable(
  "entries",
  {
    id: text().primaryKey(),
    // A registered type, such as "memory".
    type: text().notNull(),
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
    // "about", "related_to", "part_of", "depends_on" or "same_as", with an optional free label.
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

// An item an entry is about, by its id in CODEX, which need not be kept in any context.
export const entry_references = sqliteTable(
  "entry_references",
  {
    id: text().primaryKey(),
    entry_id: text().notNull(),
    item_id: text().notNull(),
    // A few words on what the item is to the entry.
    note: text().notNull().default(""),
    // 1 when the item was found when last checked, 0 when it was not; null until it is checked.
    found: integer(),
    checked_at: text().notNull().default(""),
    // What of the item the entry's body repeats, such as its state or a date its app holds, as the restatement check
    // last found it; empty when it repeats nothing or has not been compared.
    restates: text().notNull().default(""),
    created_at: text().notNull(),
  },
  (table) => [index("entry_references_by_entry").on(table.entry_id), index("entry_references_by_item").on(table.item_id)],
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

export const entries_tables = [entries, entry_links, entry_references, entry_decisions];

// The columns sync merges key by key rather than as one value.
export const entries_map_columns = { entries: ["attributes"] };
