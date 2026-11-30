// The graph: a drawing of long term memory, its nodes the entries of every type and its links the links between them,
// with the contexts' tree beside them. It registers the entity type, and joins two entities found to be one with a
// same_as link, which reads treat as one. Every write is an entries call, under the entries' rules and the action policy.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { id_of } from "../api_schemas.ts";
import { entry_link_types, entry_statuses } from "../entries/model.ts";
import { entry_row } from "../entries/records.ts";
import { link_entries } from "../entries/writing.ts";
import { define_feature } from "../feature.ts";
import { migrations } from "./migrations/index.ts";
import { entity_type } from "./model.ts";
import { default_graph_limit, get_graph, get_node_links, most_graph_nodes } from "./reading.ts";
import "./entity.ts";

// ── Joining ──────────────────────────────────────────────────────────────────

// Two entities found to be one, joined by a same_as link that removing undoes; nothing is merged.
function join_entities(database: SqlDatabase, first: string, second: string): string {
  for (const id of [first, second]) if (entry_row(database, id).type !== entity_type) throw new Error("Only two entities are joined as one.");
  return link_entries(database, first, second, "same_as");
}

// ── Feature ──────────────────────────────────────────────────────────────────

const filter_schema = {
  type: "object",
  properties: {
    entry_types: { type: "array", items: { type: "string" }, description: 'Only entries of these types, such as "context", "memory" or "entity"; every type when left out.' },
    link_types: { type: "array", items: { type: "string", enum: [...entry_link_types] }, description: "Only links of these types." },
    statuses: { type: "array", items: { type: "string", enum: [...entry_statuses] }, description: "Only links and entries in these states; accepted and proposed unless given. An accepted entry always shows." },
    include_closed: { type: "boolean", description: "Links that stopped being true too." },
    limit: { type: "integer", minimum: 1, maximum: most_graph_nodes, description: `The most entries given; ${default_graph_limit} unless given.` },
  },
  description: "What to show.",
} as const;

export const graph_feature = define_feature({
  id: "graph",
  migrations: migrations.map((migration) => migration.statements),
  tables: [],
  methods: { get_graph, get_node_links, join_entities },
  api: {
    get_graph: {
      description:
        "Gets long term memory as a graph for drawing: for a context, that context and every context inside it, the entries part of them and the entries linked to those; for Global, every entry in use. Each node is an entry with its type, title and link count, an entity with its kind and other names; with the links among them, where the contexts sit in their tree, and how many entries and links were not shown.",
      params: [
        { name: "context_id", schema: { type: ["string", "null"], description: "A context's id; Global, null or left out for every entry." }, optional: true },
        { name: "filter", schema: filter_schema, optional: true },
      ],
    },
    get_node_links: {
      description:
        "Gets what one entry is linked to: every link of any status, open or closed, each with its type, label, who made it, its evidence, when it was true and the entry at its other end; and the items it references, each with what CODEX keeps of it. Entities joined as one read as one.",
      params: [{ name: "id", schema: id_of("entry") }],
    },
    join_entities: {
      description:
        "Joins two entities found to be one with a same_as link, so reads treat them as one, the earlier made leading; nothing is merged, and remove_entry_link on that link undoes it. Gives back the link's id. From a token or an MCP client it is proposed.",
      params: [
        { name: "first", schema: id_of("entity") },
        { name: "second", schema: id_of("entity") },
      ],
    },
  },
});
