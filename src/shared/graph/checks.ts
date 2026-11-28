// The checks every graph call makes on what it is given: an entity's kind and names, and a link's ends.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { entity_kinds, parse_node_key, type EntityKind, type LinkType } from "./model.ts";
import { canonical, entity_row, name_key, read_joins, resolve_node } from "./records.ts";
import { record_decision, set_entity_status } from "./writing.ts";

// ── Checks ───────────────────────────────────────────────────────────────────

export function checked_kind(kind: unknown): EntityKind {
  if (!(entity_kinds as readonly unknown[]).includes(kind)) throw new Error(`An entity is one of ${entity_kinds.join(", ")}.`);
  return kind as EntityKind;
}

export function checked_name(name: unknown): string {
  const trimmed = String(name ?? "").replace(/\s+/g, " ").trim();
  if (!trimmed) throw new Error("Give the entity a name.");
  return trimmed;
}

export function checked_names(names: unknown, name: string): string[] {
  const list = Array.isArray(names) ? names : [];
  const kept = new Map<string, string>();
  for (const each of list) {
    const trimmed = String(each ?? "").replace(/\s+/g, " ").trim();
    if (trimmed && name_key(trimmed) !== name_key(name)) kept.set(name_key(trimmed), trimmed);
  }
  return [...kept.values()];
}

// The two ends of a new link, which must both exist and differ, and for same_as both be entities.
export function checked_ends(database: SqlDatabase, from: string, to: string, type: LinkType): { from: string; to: string } {
  const [first, second] = [resolve_node(database, from), resolve_node(database, to)];
  const joins = read_joins(database);
  if (canonical(joins, first) === canonical(joins, second)) throw new Error("A link joins two different nodes.");
  if (type === "same_as" && (!first.startsWith("entity:") || !second.startsWith("entity:"))) throw new Error("same_as joins two entities found to be one.");
  return { from: first, to: second };
}

// Entities at the ends of what the user accepts or links are the user's too.
export function accept_end_entities(database: SqlDatabase, keys: string[]): void {
  for (const key of keys) {
    const parsed = parse_node_key(key);
    if (parsed?.kind !== "entity") continue;
    const row = entity_row(database, parsed.id);
    if (row.status === "proposed") {
      set_entity_status(database, row.id, "accepted");
      record_decision(database, "entity", row, "accepted");
    }
  }
}
