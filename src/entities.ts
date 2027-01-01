// The hub tables that fit entities today, declared once as plain data for X-App's manifest.

// ── Imports ──────────────────────────────────────────────────────────────────

import { define_entities } from "@x-tech-laboratories/x-app";

// ── Entities ─────────────────────────────────────────────────────────────────

export const entities = define_entities({
  entry_decision: {
    label: "Entry decision",
    table: "entry_decisions",
    fields: {
      target: { type: "text", required: true, hint: "\"entry\" or \"link\"." },
      target_id: { type: "text", required: true, hint: "The id of the entry or link." },
      made_by: { type: "text", required: true, hint: "Who made the decision." },
      rule: { type: "text", hint: "The rule that caused the proposal, or empty." },
      engine: { type: "text", hint: "The engine that ran, or empty." },
      model: { type: "text", hint: "The model used, or empty." },
      decision: { type: "text", required: true, hint: "\"accepted\" or \"rejected\"." },
      decided_at: { type: "text", required: true, hint: "When it was decided, as an ISO timestamp." },
    },
    calls: [],
    add_with: ["target", "target_id", "made_by", "decision", "decided_at"],
    order: "id",
    history: false,
    item: false,
  },

  routing_rule: {
    label: "Routing rule",
    table: "routing_rules",
    fields: {
      name: { type: "text", required: true, hint: "The rule's name." },
      position: { type: "integer", hint: "Its place in the list of rules." },
      enabled: { type: "boolean", default: 1, hint: "Whether the rule is active." },
      condition_json: { type: "text", required: true, hint: "The rule's condition as a JSON string." },
      target_node_id: { type: "text", required: true, hint: "The node items are filed into." },
      mode: { type: "text", default: "preview", hint: "\"preview\" or \"auto\"." },
      sync_external: { type: "boolean", default: 1, hint: "Whether to sync the external container." },
      created_at: { type: "text", required: true, hint: "When the rule was created." },
      updated_at: { type: "text", required: true, hint: "When the rule was last changed." },
    },
    calls: [],
    add_with: ["name", "condition_json", "target_node_id", "created_at", "updated_at"],
    order: "position",
    history: false,
    item: false,
  },

  routing_pending_move: {
    label: "Pending move",
    table: "routing_pending_moves",
    fields: {
      item_id: { type: "text", required: true, hint: "The item to move." },
      rule_id: { type: "text", required: true, hint: "The rule that queued the move." },
      target_node_id: { type: "text", required: true, hint: "Where the item would go." },
      collector: { type: "text", required: true, hint: "The collector that holds the item." },
      external_container_id: { type: "text", hint: "The external container's id, or empty." },
      external_label: { type: "text", hint: "The external container's label, or empty." },
      reason: { type: "text", default: "preview", hint: "\"preview\" or \"conflict\"." },
      competing_rule_ids: { type: "json", hint: "Competing rule ids when the reason is \"conflict\"." },
      status: { type: "text", default: "pending", hint: "\"pending\", \"applied\", \"dismissed\" or \"failed\"." },
      error: { type: "text", hint: "An error message, or empty." },
      created_at: { type: "text", required: true, hint: "When the move was queued." },
      decided_at: { type: "text", hint: "When the move was decided, or empty." },
    },
    calls: [],
    add_with: ["item_id", "rule_id", "target_node_id", "collector", "created_at"],
    order: "id",
    history: false,
    item: false,
  },

  entry_link: {
    label: "Entry link",
    table: "entry_links",
    fields: {
      from_id: { type: "text", required: true, hint: "The entry the link starts at." },
      to_id: { type: "text", required: true, hint: "The entry the link points to." },
      type: { type: "text", required: true, hint: "The kind of link, such as \"about\" or \"depends_on\"." },
      label: { type: "text", hint: "A free label, or empty." },
      status: { type: "text", required: true, hint: "The link's status." },
      made_by: { type: "text", required: true, hint: "Who created the link." },
      rule: { type: "text", hint: "The rule that created it, or empty." },
      engine: { type: "text", hint: "The engine that ran, or empty." },
      model: { type: "text", hint: "The model used, or empty." },
      evidence_ref: { type: "text", hint: "A reference to the evidence, or empty." },
      evidence_excerpt: { type: "text", hint: "An excerpt of the evidence, or empty." },
      sources: { type: "json", hint: "Sources as a JSON list." },
      valid_from: { type: "text", hint: "When the link became true, or empty for always." },
      valid_until: { type: "text", hint: "When the link stopped being true, or empty for still true." },
      recorded_at: { type: "text", required: true, hint: "When the link was recorded." },
      decided_at: { type: "text", hint: "When the link was decided, or empty." },
    },
    calls: [],
    add_with: ["from_id", "to_id", "type", "status", "made_by", "recorded_at"],
    order: "id",
    history: false,
    item: false,
  },

  item: {
    label: "Item",
    table: "items",
    fields: {
      collector: { type: "text", required: true, hint: "The collector's provider id, such as \"x-tasks\"." },
      source_id: { type: "text", required: true, hint: "The item's id in its own app." },
      kind: { type: "text", required: true, hint: "What it is, such as \"task\" or \"email\"." },
      title: { type: "text", required: true, hint: "The item's title." },
      snippet: { type: "text", hint: "A short text from the item, or empty." },
      uri: { type: "text", hint: "Where it opens, or empty." },
      status: { type: "text", hint: "A short state from the source, or empty." },
      detail: { type: "json", default: "{}", hint: "Other facts from the source as a JSON object." },
      seen_at: { type: "text", hint: "When the collector last answered for it, or empty." },
      created_at: { type: "text", required: true, hint: "When the item was first seen." },
    },
    calls: [],
    add_with: ["collector", "source_id", "kind", "title", "created_at"],
    order: "id",
    history: false,
    item: false,
  },
});
