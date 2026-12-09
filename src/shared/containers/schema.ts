// The containers and routing tables, from which drizzle-kit writes the migrations and the store reads its row types.

// ── Imports ──────────────────────────────────────────────────────────────────

import { index, integer, sqliteTable, text } from "@x-tech-laboratories/x-app/drizzle";

// ── Tables ───────────────────────────────────────────────────────────────────

// Central ordered routing rules that match items with a TagRule and file them into a target container node.
export const routing_rules = sqliteTable(
  "routing_rules",
  {
    id: text().primaryKey(),
    name: text().notNull(),
    position: integer().notNull().default(0),
    enabled: integer().notNull().default(1),
    condition_json: text().notNull(),
    target_node_id: text().notNull(),
    // "preview" or "auto".
    mode: text().notNull().default("preview"),
    sync_external: integer().notNull().default(1),
    created_at: text().notNull(),
    updated_at: text().notNull(),
  },
  (table) => [index("routing_rules_by_position").on(table.position, table.id), index("routing_rules_by_target").on(table.target_node_id)],
);

// Moves queued by preview-mode rules or single-home routing conflicts waiting for user approval.
export const routing_pending_moves = sqliteTable(
  "routing_pending_moves",
  {
    id: text().primaryKey(),
    item_id: text().notNull(),
    rule_id: text().notNull(),
    target_node_id: text().notNull(),
    collector: text().notNull(),
    external_container_id: text().notNull().default(""),
    external_label: text().notNull().default(""),
    // "preview" or "conflict".
    reason: text().notNull().default("preview"),
    // JSON array of competing rule ids when reason is "conflict".
    competing_rule_ids: text().notNull().default("[]"),
    // "pending", "applied", "dismissed", or "failed".
    status: text().notNull().default("pending"),
    error: text().notNull().default(""),
    created_at: text().notNull(),
    decided_at: text().notNull().default(""),
  },
  (table) => [index("routing_pending_moves_by_status").on(table.status, table.created_at), index("routing_pending_moves_by_item").on(table.item_id, table.status)],
);

export const container_tables = [routing_rules, routing_pending_moves];
