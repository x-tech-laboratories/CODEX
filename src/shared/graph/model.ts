// The shapes the graph hands the page and other programs: the entries of every type as nodes and their links, the
// entity type it registers, and the context tree drawn beside them. The page imports only these types and constants.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { EntryLink, EntryLinkType, EntryReference, EntryStatus } from "../entries/model.ts";

// ── Entities ─────────────────────────────────────────────────────────────────

// The entry type for a person, organisation, topic, place or other thing the user's items are about.
export const entity_type = "entity";

export const entity_kinds = ["person", "organisation", "topic", "place", "other"] as const;
export type EntityKind = (typeof entity_kinds)[number];

// An entity's own attributes: its kind and the other names it goes by. Others a later version adds are kept as given.
export interface EntityAttributes {
  kind: EntityKind;
  other_names: string[];
}

// ── Nodes ────────────────────────────────────────────────────────────────────

export interface GraphNode {
  // The entry's id.
  id: string;
  // Its entry type, such as "context", "note" or "entity".
  type: string;
  // An entity's kind, such as "person"; empty for any other type.
  kind: string;
  label: string;
  body: string;
  // An entity's other names, those of the entities joined to it included.
  other_names: string[];
  // An entity's own other names, as its attributes keep them.
  own_other_names: string[];
  status: EntryStatus;
  // The sources whose content it carries, those of the entities joined to it included.
  sources: string[];
  // The entities joined to this one by an accepted same_as link, each with the link that joins it, so it can be undone.
  joined: { id: string; name: string; link_id: string }[];
  // How many links it has that are shown, of any status asked for.
  link_count: number;
}

// ── Links ────────────────────────────────────────────────────────────────────

export interface GraphEvidence {
  // The item or message it came from, as "item:<id>" or "message:<id>"; empty for none.
  ref: string;
  excerpt: string;
  // What the reference is called, such as the item's title; empty when it no longer exists.
  label: string;
}

// A link between two entries, its ends read as the entities they are joined to.
export interface GraphLink extends Omit<EntryLink, "evidence"> {
  evidence: GraphEvidence;
}

// What a graph read shows: its nodes and the links among them, with how many more there are than were shown.
export interface GraphView {
  nodes: GraphNode[];
  links: GraphLink[];
  // Where the contexts sit: each context to the contexts inside it, by entry id; drawn, but not links.
  structure: { from: string; to: string }[];
  hidden_nodes: number;
  hidden_links: number;
}

export interface GraphFilter {
  // Only entries of these types, such as "context", "note" or "entity"; every type when empty.
  entry_types?: string[];
  // Only links of these types; all when empty.
  link_types?: EntryLinkType[];
  // Only links, and entries, of these statuses; accepted and proposed unless given.
  statuses?: EntryStatus[];
  // Links that stopped being true too.
  include_closed?: boolean;
  // External item nodes too; excluded by default so the graph stays focused on notes and entities.
  include_items?: boolean;
  // The most nodes shown; 300 unless given, at most 5000.
  limit?: number;
}

// One link as seen from a node: the other end and which way it points.
export interface NodeLink extends GraphLink {
  direction: "out" | "in" | "both";
  other: GraphNode;
}

// An item an entry references, with what CODEX keeps of it when it keeps it, so the page can open it in its app.
export interface NodeReference extends EntryReference {
  // Empty when CODEX keeps no pointer to it.
  title: string;
  kind: string;
  collector: string;
  source_id: string;
  uri: string;
}

export interface NodeLinks {
  node: GraphNode;
  links: NodeLink[];
  references: NodeReference[];
}
