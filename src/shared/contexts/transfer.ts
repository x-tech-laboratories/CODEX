// The tree of nodes and the items filed under them as one JSON file, written out and read back in. The file keeps the
// shape it had before contexts became nodes: each node a row of the columns contexts had, its home parent and place
// among them, with its view and the group its children were made from as rows of their own, and each item filed under a
// node as a membership, so files made before read in alike. A node the file names that is not here comes in as a note.

// ── Imports ──────────────────────────────────────────────────────────────────

import { ne } from "@x-tech-laboratories/x-app/drizzle";
import { in_transaction, type SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { item_type } from "../entries/model.ts";
import { attributes_of, item_places } from "../entries/records.ts";
import { file_item_node, set_place } from "../entries/writing.ts";
import { drizzle_of } from "../feature.ts";
import type { CardPlace, ContextView, SeededFrom } from "./model.ts";
import { context_feeds, items } from "./schema.ts";
import { now, put_context, type ContextExportRow } from "./records.ts";
import { tree_nodes } from "./tree.ts";

// ── Import and export ────────────────────────────────────────────────────────

export interface ContextsExport {
  app: "codex";
  kind: "contexts";
  version: 1;
  exported_at: string;
  tables: {
    contexts: Record<string, unknown>[];
    items: Record<string, unknown>[];
    context_items: Record<string, unknown>[];
    context_feeds?: Record<string, unknown>[];
    context_views?: Record<string, unknown>[];
    context_seeds?: Record<string, unknown>[];
  };
}

function parsed_places(json: unknown): CardPlace[] | undefined {
  try {
    const places: unknown = typeof json === "string" ? JSON.parse(json) : json;
    return Array.isArray(places) ? (places as CardPlace[]) : undefined;
  } catch {
    return undefined;
  }
}

export function export_contexts(database: SqlDatabase): ContextsExport {
  const filed_items = item_places(database);
  const db = drizzle_of(database);
  const rows = db
    .select({ id: tree_nodes.id, parent_id: tree_nodes.parent_id, name: tree_nodes.name, position: tree_nodes.position, is_archived: tree_nodes.is_archived, created_at: tree_nodes.created_at })
    .from(tree_nodes)
    .where(ne(tree_nodes.type, item_type))
    .all();
  const attributes = attributes_of(database, rows.map((row) => row.id));
  const context_views: Record<string, unknown>[] = [];
  const context_seeds: Record<string, unknown>[] = [];
  for (const row of rows) {
    const own = attributes.get(row.id) ?? {};
    if (own.view !== undefined || own.card_places !== undefined) context_views.push({ context_id: row.id, view: own.view ?? "list", card_places: JSON.stringify(own.card_places ?? []) });
    if (own.seeded_from && typeof own.seeded_from === "object") context_seeds.push({ context_id: row.id, ...(own.seeded_from as Record<string, unknown>) });
  }
  return {
    app: "codex",
    kind: "contexts",
    version: 1,
    exported_at: now(),
    tables: {
      contexts: rows,
      items: db.select().from(items).all(),
      context_items: db
        .select()
        .from(filed_items)
        .all()
        .map(({ node_id, item_id, note, position, added_at, via }) => ({ context_id: node_id, item_id, note, position, added_at, via })),
      context_feeds: db.select().from(context_feeds).all(),
      context_views,
      context_seeds,
    },
  };
}

// The apps whose exports of contexts this one reads: its own, and X-Context's, which CODEX grew from.
const importable_apps: readonly string[] = ["codex", "x-context"];

// Adds every row of an export; a row already kept with the same id is replaced by the file's.
export function import_contexts(database: SqlDatabase, json: string): { contexts: number; items: number } {
  const file = JSON.parse(json) as Partial<Omit<ContextsExport, "app">> & { app?: string };
  if (!importable_apps.includes(file.app ?? "") || file.kind !== "contexts") throw new Error("This file is not a CODEX export of contexts.");
  if ((file.version ?? 0) > 1) throw new Error("This file was made by a newer CODEX; update the app first.");
  const tables = file.tables ?? { contexts: [], items: [], context_items: [] };
  in_transaction(database, () => {
    const db = drizzle_of(database);
    const views = new Map((tables.context_views ?? []).map((row) => [String(row.context_id), row]));
    const seeds = new Map((tables.context_seeds ?? []).map((row) => [String(row.context_id), row]));
    for (const row of tables.contexts) {
      const view = views.get(String(row.id));
      const seed = seeds.get(String(row.id));
      put_context(database, row as unknown as ContextExportRow, {
        ...(view ? { view: String(view.view ?? "list") as ContextView, card_places: parsed_places(view.card_places) ?? [] } : {}),
        ...(seed ? { seeded_from: { collector: String(seed.collector ?? ""), group_id: String(seed.group_id ?? ""), label: String(seed.label ?? ""), added_at: String(seed.added_at ?? now()) } satisfies SeededFrom & { added_at: string } } : {}),
      });
    }
    for (const row of tables.items) db.insert(items).values(row as typeof items.$inferInsert).onConflictDoUpdate({ target: items.id, set: row }).run();
    for (const row of tables.context_items) {
      const filed = { node_id: String(row.context_id), item_id: String(row.item_id), note: String(row.note ?? ""), position: Number(row.position ?? 0) || 0, added_at: String(row.added_at ?? now()), via: String(row.via ?? "") };
      if (!file_item_node(database, filed.item_id, filed.node_id, filed.note, filed.via, filed.added_at)) set_place(database, filed.item_id, filed.node_id, { note: filed.note, via: filed.via });
    }
    for (const row of tables.context_feeds ?? []) {
      db.insert(context_feeds)
        .values(row as typeof context_feeds.$inferInsert)
        .onConflictDoUpdate({ target: [context_feeds.context_id, context_feeds.collector, context_feeds.feed_id], set: row })
        .run();
    }
  });
  return { contexts: tables.contexts.length, items: tables.items.length };
}
