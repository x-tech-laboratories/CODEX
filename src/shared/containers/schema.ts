// Routing rules and pending moves as entities, whose tables and calls X-App makes.

// ── Imports ──────────────────────────────────────────────────────────────────

import { index } from "@x-tech-laboratories/x-app/drizzle";
import { define_entity } from "@x-tech-laboratories/x-app/entity";
import { drizzle_table } from "@x-tech-laboratories/x-app/entity_drizzle";

import { pending_move_reasons, pending_move_statuses, routing_rule_modes } from "./model.ts";

// ── Tables ───────────────────────────────────────────────────────────────────

// A central routing rule, which matches items with a TagRule and files them into a target container node; kept in the order of its place.
export const routing_rule = define_entity({
  name: "routing_rule",
  plural: "routing_rules",
  label: "Routing rule",
  table: "routing_rules",
  fields: {
    name: { type: "text", required: true, not_blank: true, title: true, hint: "The rule's name." },
    position: { type: "integer", writable: false, hint: "Its place in the list of rules." },
    enabled: { type: "boolean", default: 1, parsed: true, hint: "Whether the rule is active." },
    condition: { type: "json", column: "condition_json", required: true, parsed: true, hint: "The TagRule an item must match." },
    target_node_id: { type: "link", to: "entries", label: "Target container", hint: "The container node matching items are filed into." },
    mode: { type: "choice", options: routing_rule_modes, hint: "Whether its moves wait for approval (preview) or are applied at once (auto)." },
    sync_external: { type: "boolean", default: 1, parsed: true, hint: "Whether the item is also moved in its own app." },
    created_at: { type: "text", required: true, created: true, hint: "When the rule was created." },
    updated_at: { type: "text", required: true, hint: "When the rule was last changed." },
  },
  add_with: ["name", "condition", "target_node_id", "updated_at", "enabled", "mode", "sync_external"],
  order: "position",
  must_exist: true,
});

// A move queued by a preview-mode rule or a single-home routing conflict, waiting for the user's approval; newest first.
export const pending_move = define_entity({
  name: "pending_move",
  plural: "pending_moves",
  label: "Pending move",
  table: "routing_pending_moves",
  fields: {
    item_id: { type: "text", required: true, hint: "The item to move." },
    rule_id: { type: "text", required: true, hint: "The rule that queued the move." },
    target_node_id: { type: "text", required: true, hint: "The container node the item would go to." },
    collector: { type: "text", required: true, hint: "The collector that holds the item." },
    external_container_id: { type: "text", hint: "The container's id in the item's own app, or empty." },
    external_label: { type: "text", hint: "That container's label, or empty." },
    reason: { type: "choice", options: pending_move_reasons, hint: "Why the move waits." },
    competing_rule_ids: { type: "json", parsed: true, hint: "The ids of the competing rules when the reason is conflict." },
    status: { type: "choice", options: pending_move_statuses, hint: "Where the move stands." },
    error: { type: "text", hint: "Why the move failed, or empty." },
    created_at: { type: "text", required: true, created: true, hint: "When the move was queued." },
    decided_at: { type: "text", hint: "When the move was decided, or empty." },
  },
  add_with: ["item_id", "rule_id", "target_node_id", "collector", "external_container_id", "external_label", "reason", "competing_rule_ids"],
  order: "created_at DESC, id",
  must_exist: true,
});

export const routing_rules = drizzle_table(routing_rule, {
  extra: (table) => [index("routing_rules_by_position").on(table.position, table.id), index("routing_rules_by_target").on(table.target_node_id)],
});

export const routing_pending_moves = drizzle_table(pending_move, {
  extra: (table) => [index("routing_pending_moves_by_status").on(table.status, table.created_at), index("routing_pending_moves_by_item").on(table.item_id, table.status)],
});

export const container_tables = [routing_rules, routing_pending_moves];
