// Reading the entries as the graph draws them: which entities are joined into one, each entry as a node, each link with
// what its evidence is called, and the items an entry references with what CODEX keeps of them.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, eq, inArray } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { items } from "../contexts/schema.ts";
import { conversation_messages } from "../conversations/schema.ts";
import type { EntryStatus } from "../entries/model.ts";
import { type EntryLinkRow, type EntryRow, type FiledItemRow, as_link as as_entry_link, as_reference, carries, is_open, with_checks, parse_attributes, parse_sources } from "../entries/records.ts";
import { entries, entry_links } from "../entries/schema.ts";
import { drizzle_of } from "../feature.ts";
import { entity_type, type GraphLink, type GraphNode, type NodeReference } from "./model.ts";
import { entity_names } from "./entity.ts";
import { group_of } from "../entries/model.ts";

// ── Joined entities ──────────────────────────────────────────────────────────

export interface Joins {
  // The entity each one is read as: the earliest made of those joined to it, itself when joined to none.
  rep_of: (entry_id: string) => string;
  // The entities read as each one, the representative first.
  members_of: (entry_id: string) => string[];
  // The accepted, open same_as links joining entities, by link id.
  join_links: Set<string>;
}

// Entities joined by accepted, open same_as links read as one: the one made first.
export function read_joins(database: SqlDatabase): Joins {
  const db = drizzle_of(database);
  const candidates = db
    .select()
    .from(entry_links)
    .where(and(eq(entry_links.type, "same_as"), eq(entry_links.status, "accepted")))
    .all()
    .filter((row) => is_open(row));
  const involved = [...new Set(candidates.flatMap((row) => [row.from_id, row.to_id]))];
  const made = new Map(
    involved.length > 0
      ? db
          .select({ id: entries.id, created_at: entries.created_at })
          .from(entries)
          .where(and(inArray(entries.id, involved), carries(entity_type)))
          .all()
          .map((row) => [row.id, row.created_at])
      : [],
  );
  // Only a link between two entities joins them.
  const rows = candidates.filter((row) => made.has(row.from_id) && made.has(row.to_id));
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let at = id;
    while (parent.has(at) && parent.get(at) !== at) at = parent.get(at)!;
    return at;
  };
  for (const row of rows) {
    const [first, second] = [find(row.from_id), find(row.to_id)];
    if (first !== second) parent.set(second, first);
  }
  const groups = new Map<string, string[]>();
  for (const id of new Set(rows.flatMap((row) => [row.from_id, row.to_id]))) groups.set(find(id), [...(groups.get(find(id)) ?? []), id]);
  const rep = new Map<string, string>();
  const members = new Map<string, string[]>();
  for (const group of groups.values()) {
    const ordered = group.sort((first, second) => made.get(first)!.localeCompare(made.get(second)!) || first.localeCompare(second));
    for (const id of ordered) rep.set(id, ordered[0]!);
    members.set(ordered[0]!, ordered);
  }
  return {
    rep_of: (id) => rep.get(id) ?? id,
    members_of: (id) => members.get(rep.get(id) ?? id) ?? [id],
    join_links: new Set(rows.map((row) => row.id)),
  };
}

// ── Nodes ────────────────────────────────────────────────────────────────────

// For each joined entity other than its representative, an accepted same_as link that joins it, to undo.
function join_links_by_entity(database: SqlDatabase, joins: Joins): Map<string, string> {
  const by_entity = new Map<string, string>();
  if (joins.join_links.size === 0) return by_entity;
  for (const row of drizzle_of(database).select().from(entry_links).where(inArray(entry_links.id, [...joins.join_links])).all()) {
    for (const id of [row.from_id, row.to_id]) if (joins.rep_of(id) !== id && !by_entity.has(id)) by_entity.set(id, row.id);
  }
  return by_entity;
}

function others_of(row: EntryRow): string[] {
  return entity_names({ title: row.title, attributes: parse_attributes(row.attributes) }).slice(1);
}

// The entries the ids name that exist, as nodes by id; an entity carries the names and sources of those joined to it.
export function read_nodes(database: SqlDatabase, ids: Iterable<string>, joins: Joins = read_joins(database)): Map<string, GraphNode> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return new Map();
  const all_ids = [...new Set(wanted.flatMap((id) => joins.members_of(id)))];
  const rows = new Map(drizzle_of(database).select().from(entries).where(inArray(entries.id, all_ids)).all().map((row) => [row.id, row]));
  const join_link_of = join_links_by_entity(database, joins);
  const found = new Map<string, GraphNode>();
  for (const id of wanted) {
    const row = rows.get(id);
    if (!row) continue;
    const is_entity = group_of(parse_attributes(row.attributes), entity_type).kind !== undefined;
    const members = is_entity ? joins.members_of(id).filter((member) => member !== id && rows.has(member)) : [];
    const names = is_entity ? [...others_of(row), ...members.flatMap((member) => [rows.get(member)!.title, ...others_of(rows.get(member)!)])] : [];
    const fold = (name: string) => name.replace(/\s+/g, " ").trim().toLowerCase();
    const other_names = [...new Map(names.filter((name) => fold(name) !== fold(row.title)).map((name) => [fold(name), name])).values()];
    found.set(id, {
      id,
      type: row.type,
      kind: is_entity ? String(group_of(parse_attributes(row.attributes), "entity").kind ?? "other") : "",
      label: row.title,
      body: row.body,
      other_names,
      own_other_names: is_entity ? others_of(row) : [],
      status: row.status as EntryStatus,
      sources: [...new Set([row, ...members.map((member) => rows.get(member)!)].flatMap((each) => parse_sources(each.sources)))].sort(),
      joined: is_entity && joins.rep_of(id) === id ? members.map((member) => ({ id: member, name: rows.get(member)!.title, link_id: join_link_of.get(member) ?? "" })) : [],
      link_count: 0,
    });
  }
  return found;
}

// ── Evidence ─────────────────────────────────────────────────────────────────

// What each evidence reference is called, by reference: an item's title, or who wrote a message.
export function evidence_labels(database: SqlDatabase, refs: Iterable<string>): Map<string, string> {
  const labels = new Map<string, string>();
  const item_ids: string[] = [];
  const message_ids: string[] = [];
  for (const ref of new Set(refs)) {
    if (ref.startsWith("item:")) item_ids.push(ref.slice(5));
    else if (ref.startsWith("message:")) message_ids.push(ref.slice(8));
  }
  const db = drizzle_of(database);
  if (item_ids.length > 0) for (const row of db.select({ id: items.id, title: items.title }).from(items).where(inArray(items.id, item_ids)).all()) labels.set(`item:${row.id}`, row.title);
  if (message_ids.length > 0) {
    for (const row of db.select({ id: conversation_messages.id, role: conversation_messages.role }).from(conversation_messages).where(inArray(conversation_messages.id, message_ids)).all()) {
      labels.set(`message:${row.id}`, row.role === "user" ? "Your message" : "An answer of the assistant");
    }
  }
  return labels;
}

// A link as the graph reads it: each end the entity it is joined to, and its evidence named.
export function as_link(row: EntryLinkRow, joins: Joins, labels: Map<string, string>): GraphLink {
  const link = as_entry_link(row);
  return { ...link, from: joins.rep_of(link.from), to: joins.rep_of(link.to), evidence: { ...link.evidence, label: labels.get(link.evidence.ref) ?? "" } };
}

// ── References ───────────────────────────────────────────────────────────────

// An entry's references, each with what CODEX keeps of its item when it keeps it and what the checks found under its node.
export function references_of(database: SqlDatabase, rows: FiledItemRow[]): NodeReference[] {
  const ids = [...new Set(rows.map((row) => row.item_id))];
  const kept = new Map(ids.length > 0 ? drizzle_of(database).select().from(items).where(inArray(items.id, ids)).all().map((row) => [row.id, row]) : []);
  return with_checks(database, rows).map((row) => {
    const item = kept.get(row.item_id);
    return { ...as_reference(row), title: item?.title ?? "", kind: item?.kind ?? "", collector: item?.collector ?? "", source_id: item?.source_id ?? "", uri: item?.uri ?? "" };
  });
}
