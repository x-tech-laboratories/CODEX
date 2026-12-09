// Reading the entries: by type and status, one with its links and references, by words, and what waits for the user.

// ── Imports ──────────────────────────────────────────────────────────────────

import { conversation_collector } from "../conversations/model.ts";
import { and, asc, eq, inArray, ne, sql } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { global_context_id } from "../contexts/model.ts";
import { filed_items } from "../contexts/schema.ts";
import { drizzle_of } from "../feature.ts";
import { attribute_groups, type Entry, type EntryDecisionCount, type EntryDetail, type EntryFilter, type EntryMaker, type EntryProposals, type EntryTypeInfo, type ProposedEntryLink } from "./model.ts";
import { as_entries, as_link, as_reference, carries, checked_status, ends_of, entry_row, links_touching, with_checks } from "./records.ts";
import { all_parent_rows, with_beneath } from "./parents.ts";
import { entries, entry_decisions, entry_links } from "./schema.ts";
import { entry_type, entry_types, type_info } from "./types.ts";

// ── Types ────────────────────────────────────────────────────────────────────

export function list_entry_types(): EntryTypeInfo[] {
  return entry_types().map(type_info);
}

// ── Entries ──────────────────────────────────────────────────────────────────

export const default_entry_limit = 100;
export const most_entries = 1000;

function checked_limit(limit: unknown): number {
  const given = Number(limit ?? default_entry_limit);
  return Number.isInteger(given) && given > 0 ? Math.min(given, most_entries) : default_entry_limit;
}

// The nodes under the one given: its children, or with include_beneath every node beneath it; refusing an id that is
// no node.
function nodes_under(database: SqlDatabase, id: string, include_beneath: boolean): string[] {
  entry_row(database, id);
  const rows = all_parent_rows(database);
  if (include_beneath) return with_beneath(database, [id], rows).filter((each) => each !== id);
  return rows.filter((row) => row.parent_id === id).map((row) => row.child_id);
}

// The conditions a filter names: a type, one status or every status but rejected, in use unless retired ones are
// asked for, and under a node, directly or at any depth. Global, the root every node sits beneath, is never listed.
function filter_conditions(database: SqlDatabase, filter: EntryFilter) {
  const conditions = [ne(entries.id, global_context_id)];
  if (typeof filter.context_id === "string" && filter.context_id !== "") conditions.push(inArray(entries.id, nodes_under(database, filter.context_id, filter.include_beneath === true)));
  // A type with an attribute group lists every node carrying that group, such as a guidance node that is also an entity.
  if (filter.type !== undefined && filter.type !== null && filter.type !== "") {
    const name = entry_type(filter.type).name;
    conditions.push(attribute_groups.includes(name) ? carries(name) : eq(entries.type, name));
  }
  if (filter.status !== undefined && filter.status !== null) conditions.push(eq(entries.status, checked_status(filter.status)));
  else conditions.push(ne(entries.status, "rejected"));
  if (filter.include_retired !== true) conditions.push(eq(entries.retired_at, ""));
  return conditions;
}

// Entries newest changed first.
export function list_entries(database: SqlDatabase, filter: EntryFilter = {}, limit: number = default_entry_limit): Entry[] {
  const rows = drizzle_of(database)
    .select()
    .from(entries)
    .where(and(...filter_conditions(database, filter ?? {})))
    .orderBy(sql`${entries.changed_at} DESC`, asc(entries.id))
    .limit(checked_limit(limit))
    .all();
  return as_entries(rows);
}

export function get_entry(database: SqlDatabase, id: string): EntryDetail {
  const [entry] = as_entries([entry_row(database, id)]) as [Entry];
  const links = links_touching(database, [entry.id]);
  const others = ends_of(database, links.map((row) => (row.from_id === entry.id ? row.to_id : row.from_id)));
  return {
    entry,
    links: links
      .sort((first, second) => first.recorded_at.localeCompare(second.recorded_at) || first.id.localeCompare(second.id))
      .flatMap((row) => {
        const other = others.get(row.from_id === entry.id ? row.to_id : row.from_id);
        if (!other) return [];
        const direction = row.from_id === row.to_id ? "both" : row.from_id === entry.id ? "out" : "in";
        return [{ ...as_link(row), direction, other } as const];
      }),
    references: with_checks(database, drizzle_of(database).select().from(filed_items).where(eq(filed_items.node_id, entry.id)).orderBy(asc(filed_items.added_at), asc(filed_items.item_id)).all()).map(as_reference),
  };
}

// Entries holding every word given in their title or body, in any case; rejected and retired ones left out.
export function search_entries(database: SqlDatabase, query: string, type: string | null = null, limit: number = default_entry_limit): Entry[] {
  const words = String(query ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) throw new Error("Give some words to search for.");
  const text = sql`lower(${entries.title} || ' ' || ${entries.body})`;
  const rows = drizzle_of(database)
    .select()
    .from(entries)
    // Conversations have their own search, so their nodes are left out.
    .where(and(...filter_conditions(database, { type: type ?? undefined }), sql`${entries.id} NOT LIKE ${`${conversation_collector}:%`}`, ...words.map((word) => sql`instr(${text}, ${word}) > 0`)))
    .orderBy(sql`${entries.changed_at} DESC`, asc(entries.id))
    .limit(checked_limit(limit))
    .all();
  return as_entries(rows);
}

// ── Proposals ────────────────────────────────────────────────────────────────

// What waits for the user, entries then links, each oldest first; a page at a time when a limit or the id of the last
// one seen is given, with how many are left after it.
export function list_entry_proposals(database: SqlDatabase, type: string | null = null, limit: number | null = null, after: string | null = null): EntryProposals {
  const db = drizzle_of(database);
  const waiting_entries = db
    .select()
    .from(entries)
    .where(and(eq(entries.status, "proposed"), ...(type ? [eq(entries.type, entry_type(type).name)] : [])))
    .orderBy(asc(entries.created_at), asc(entries.id))
    .all();
  const link_rows = db.select().from(entry_links).where(eq(entry_links.status, "proposed")).orderBy(asc(entry_links.recorded_at), asc(entry_links.id)).all();
  const ends = ends_of(database, link_rows.flatMap((row) => [row.from_id, row.to_id]));
  const waiting_links: ProposedEntryLink[] = link_rows.flatMap((row) => {
    const [from_entry, to_entry] = [ends.get(row.from_id), ends.get(row.to_id)];
    if (!from_entry || !to_entry) return [];
    if (type && from_entry.type !== type && to_entry.type !== type) return [];
    return [{ ...as_link(row), from_entry, to_entry }];
  });
  const all: ({ kind: "entry"; id: string } | { kind: "link"; id: string })[] = [...waiting_entries.map((row) => ({ kind: "entry" as const, id: row.id })), ...waiting_links.map((link) => ({ kind: "link" as const, id: link.id }))];
  const start = after ? all.findIndex((each) => each.id === after) + 1 : 0;
  const size = limit === null || limit === undefined ? all.length : Math.max(1, Math.floor(Number(limit)) || 1);
  const page = new Set(all.slice(start, start + size).map((each) => each.id));
  return {
    entries: as_entries(waiting_entries.filter((row) => page.has(row.id))),
    links: waiting_links.filter((link) => page.has(link.id)),
    left: Math.max(0, all.length - start - size),
  };
}

// ── Decisions ────────────────────────────────────────────────────────────────

// How many proposals the user accepted and rejected, by who made them: the rule, or the engine and model.
export function list_entry_decision_counts(database: SqlDatabase): EntryDecisionCount[] {
  const counts = new Map<string, EntryDecisionCount>();
  for (const row of drizzle_of(database).select().from(entry_decisions).all()) {
    const key = JSON.stringify([row.made_by, row.rule, row.engine, row.model]);
    const count = counts.get(key) ?? { made_by: row.made_by as EntryMaker, rule: row.rule, engine: row.engine, model: row.model, accepted: 0, rejected: 0 };
    if (row.decision === "accepted") count.accepted += 1;
    else if (row.decision === "rejected") count.rejected += 1;
    counts.set(key, count);
  }
  return [...counts.values()].sort((first, second) => first.made_by.localeCompare(second.made_by) || first.engine.localeCompare(second.engine) || first.model.localeCompare(second.model) || first.rule.localeCompare(second.rule));
}
