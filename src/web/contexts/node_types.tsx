// What a type adds to the one generic node page, and later to the one table of nodes: a type registers its own widget,
// such as a guidance node's kind and target, and the columns it adds, so the page itself never names a type.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { ReactNode } from "react";

import type { Entry } from "../../shared/entries/model.ts";

// ── Registry ─────────────────────────────────────────────────────────────────

// A column a type adds to a table of nodes: its heading and what it shows for one node.
export interface NodeColumn {
  id: string;
  label: string;
  value: (entry: Entry) => ReactNode;
}

export interface NodeTypeParts {
  // What the node page shows of a node of the type below its body, such as an entity's kind and other names.
  widget?: (props: { entry: Entry }) => ReactNode;
  // What a table of nodes shows of the type beside the columns every node has.
  columns?: NodeColumn[];
  // The fields the New dialog asks for a node of the type beside its title, such as an entity's kind.
  form?: (props: { attributes: Record<string, unknown>; on_change: (attributes: Record<string, unknown>) => void }) => ReactNode;
  // The attributes a new node of the type starts with in the New dialog.
  initial?: () => Record<string, unknown>;
  // Whether the attributes given are enough for the New dialog to make the node.
  ready?: (attributes: Record<string, unknown>) => boolean;
}

const registered = new Map<string, NodeTypeParts>();

// Adds what a type shows on the node page and in a table of nodes; registering a type again replaces it.
export function register_node_type(type: string, parts: NodeTypeParts): void {
  registered.set(type, parts);
}

// What a type registered, nothing for one that registered nothing, such as a note.
export function node_type_parts(type: string): NodeTypeParts {
  return registered.get(type) ?? {};
}
