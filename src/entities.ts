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
