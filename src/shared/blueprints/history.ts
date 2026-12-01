// How History keeps a blueprint: its row and the nodes it is filed under, which it applies in, so a deleted blueprint
// comes back where it was.
// Its uses and the changes proposed to it leave no version.

// ── Imports ──────────────────────────────────────────────────────────────────

import { eq } from "@x-tech-laboratories/x-app/drizzle";
import type { HistoryWatch } from "@x-tech-laboratories/x-app/history";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { global_context_id } from "../contexts/model.ts";
import { filed_items } from "../contexts/schema.ts";
import { tree_nodes } from "../contexts/tree.ts";
import { drizzle_of } from "../feature.ts";
import { insert_row } from "../rows.ts";
import { blueprint_item_id } from "./model.ts";
import { refresh_blueprint_items } from "./records.ts";
import { blueprints } from "./schema.ts";

// ── Kind ─────────────────────────────────────────────────────────────────────

type Row = Record<string, unknown>;
type Snapshot = Record<string, Row[]>;

// Where a version has the blueprint filed, a version kept before items were filed under nodes giving its memberships.
function places_of(snapshot: Snapshot): Row[] {
  if (snapshot.filed_items) return snapshot.filed_items;
  return (snapshot.context_items ?? []).map(({ context_id, ...rest }) => ({ ...rest, node_id: context_id }));
}

export const blueprint_history = {
  kind: "blueprint",
  label: "Blueprint",
  item_table: "blueprints",
  watches: [{ table: "blueprints", item_columns: ["id"] }] as HistoryWatch[],
  read: (database: SqlDatabase, id: string): Snapshot | null => {
    const row = database.prepare("SELECT * FROM blueprints WHERE id = ?").get(id) as Row | undefined;
    if (!row) return null;
    const places = database.prepare("SELECT * FROM filed_items WHERE item_id = ? ORDER BY node_id").all(blueprint_item_id(id)) as Row[];
    return { blueprints: [{ ...row }], filed_items: places.map((place) => ({ ...place })) };
  },
  // A place under a node that is gone is left out.
  apply: (database: SqlDatabase, id: string, snapshot: Snapshot): void => {
    const db = drizzle_of(database);
    db.delete(blueprints).where(eq(blueprints.id, id)).run();
    db.delete(filed_items).where(eq(filed_items.item_id, blueprint_item_id(id))).run();
    const context_exists = (context_id: string) => db.select({ id: tree_nodes.id }).from(tree_nodes).where(eq(tree_nodes.id, context_id)).get() !== undefined;
    for (const row of snapshot.blueprints ?? []) insert_row(database, "blueprints", row);
    for (const place of places_of(snapshot)) if (context_exists(String(place.node_id))) insert_row(database, "filed_items", place);
    refresh_blueprint_items(database, [id]);
  },
  name_of: (snapshot: Snapshot): string => String(snapshot.blueprints?.[0]?.title ?? "Blueprint"),
  summary: (snapshot: Snapshot): string => {
    const held = places_of(snapshot);
    const places = held.length;
    const everywhere = places === 0 || (places === 1 && held[0]!.node_id === global_context_id);
    return `${String(snapshot.blueprints?.[0]?.status ?? "")}, ${everywhere ? "applies everywhere" : `under ${places} node${places === 1 ? "" : "s"}`}`;
  },
};
