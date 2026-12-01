// How the graph's nodes and links are named and drawn: each entry type's shape and colour role, each link type in
// words, and who made an entry or link in plain words.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { GraphKind, GraphLinkData, GraphNodeData, GraphTone } from "@x-tech-laboratories/x-app/web/react/graph";

import { symmetric_entry_link_types, type EntryLinkType, type EntryMaker } from "../../shared/entries/model.ts";
import { entity_type, type GraphLink, type GraphNode, type GraphView } from "../../shared/graph/model.ts";

// ── Kinds ────────────────────────────────────────────────────────────────────

// Contexts take the accent; entities the statuses and chart series by kind, drawn as hexagons; the other types the
// chart series, drawn as circles.
const tones: Record<string, GraphTone> = {
  person: "success",
  organisation: "series-2",
  topic: "series-4",
  place: "series-5",
  other: "neutral",
  note: "series-3",
  guidance: "series-6",
  blueprint: "series-1",
  interest: "series-4",
  job: "series-5",
  summary: "neutral",
};

const entity_names: Record<string, string> = { person: "Person", organisation: "Organisation", topic: "Topic", place: "Place", other: "Other entity" };

// The colour role a node of the type takes, an entity's by its kind.
export function type_tone(type: string, kind = ""): GraphTone {
  return tones[type === entity_type ? kind || "other" : type] ?? "neutral";
}

// What a node's type is called, such as "Note", "Guidance" or "Person".
export function type_name(node: Pick<GraphNode, "type" | "kind">): string {
  if (node.type === entity_type) return entity_names[node.kind] ?? "Entity";
  const words = node.type.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function kind_id(node: Pick<GraphNode, "type" | "kind">): string {
  return node.type === entity_type ? `entity:${node.kind}` : node.type;
}

// The legend's kinds, one for each kind of node drawn: contexts, then the other types, then entities by kind.
export function kinds_of(nodes: GraphNode[]): GraphKind[] {
  const seen = new Map<string, GraphKind>();
  for (const node of nodes) {
    const id = kind_id(node);
    if (seen.has(id)) continue;
    const shape = node.type === "context" ? "square" : node.type === entity_type ? "hexagon" : "circle";
    seen.set(id, { id, label: type_name(node), tone: node.type === "context" ? "accent" : (tones[node.type === entity_type ? node.kind : node.type] ?? "neutral"), shape });
  }
  const rank = (id: string) => (id === "context" ? 0 : id.startsWith("entity:") ? 2 : 1);
  return [...seen.values()].sort((first, second) => rank(first.id) - rank(second.id) || first.label.localeCompare(second.label));
}

// ── Links ────────────────────────────────────────────────────────────────────

const type_words: Record<EntryLinkType, string> = { about: "about", related_to: "related to", part_of: "part of", depends_on: "depends on", same_as: "same as" };

export function type_text(type: EntryLinkType): string {
  return type_words[type] ?? type;
}

const rule_words: Record<string, string> = { same_name: "a rule: they share a name", fixed: "CODEX itself" };

// Who made an entry or link, in plain words.
export function maker_text(row: { made_by: EntryMaker; rule: string; engine: string; model: string }): string {
  if (row.made_by === "user") return "you";
  if (row.made_by === "rule") return rule_words[row.rule] ?? `a rule (${row.rule})`;
  if (row.made_by === "program") return "a program, through a token or MCP";
  return `${row.engine || "the assistant"}${row.model ? ` (${row.model})` : ""}`;
}

// A structure line's id, kept apart from any link's.
export function structure_id(from: string, to: string): string {
  return `structure:${from}>${to}`;
}

// The graph as the widget draws it: each node by its entry id, each link in the accent, dashed while proposed, and
// where the contexts sit as grey lines.
export function drawn(view: GraphView): { nodes: GraphNodeData[]; links: GraphLinkData[]; kinds: GraphKind[] } {
  const nodes = view.nodes.map((node): GraphNodeData => ({ id: node.id, label: node.label, kind: kind_id(node), faded: node.status === "proposed", detail: node.other_names.join(", ") || undefined }));
  const links = [
    ...view.links.map((link: GraphLink): GraphLinkData => ({
      id: link.id,
      from: link.from,
      to: link.to,
      label: link.label || type_text(link.type),
      style: link.status === "accepted" ? "solid" : "dashed",
      tone: link.status === "rejected" ? "danger" : link.status === "proposed" ? "warning" : "accent",
      directed: !symmetric_entry_link_types.has(link.type),
    })),
    ...view.structure.map((edge): GraphLinkData => ({ id: structure_id(edge.from, edge.to), from: edge.from, to: edge.to, label: "holds", tone: "neutral", directed: true })),
  ];
  return { nodes, links, kinds: kinds_of(view.nodes) };
}
