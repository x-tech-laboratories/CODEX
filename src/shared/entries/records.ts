// Reading and checking the entries' rows: entries, links and references as the calls hand them out, what each call
// is given checked in plain words, and the evidence an engine or a program names.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, eq, inArray, or, sql } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { items } from "../contexts/schema.ts";
import { conversation_collector } from "../conversations/model.ts";
import { drizzle_of } from "../feature.ts";
import {
  entry_link_types,
  entry_statuses,
  longest_entry_body,
  longest_entry_title,
  longest_reference_note,
  type Entry,
  type EntryEnd,
  type EntryEvidenceInput,
  type EntryLink,
  type EntryLinkType,
  type EntryMaker,
  type EntryReference,
  type EntryStatus,
  field_kinds,
  field_type,
  item_type,
  group_of,
  type FieldDefinition,
  type FieldKind,
} from "./model.ts";
import { entries, entry_links, entry_parents } from "./schema.ts";

export type EntryRow = typeof entries.$inferSelect;
export type EntryLinkRow = typeof entry_links.$inferSelect;
// An item node's place under a node, as the item calls read it: the node, the item, its note, the feed that brought it
// and what the checks last found of it there.
export interface FiledItemRow {
  node_id: string;
  item_id: string;
  note: string;
  position: number;
  added_at: string;
  via: string;
  found: number | null;
  checked_at: string;
  restates: string;
}

// Every item node's places, as a subquery read like a table: `const filed_items = item_places(database)`.
export function item_places(database: SqlDatabase) {
  const db = drizzle_of(database);
  return db
    .select({
      node_id: sql<string>`${entry_parents.parent_id}`.as("node_id"),
      item_id: sql<string>`${entry_parents.child_id}`.as("item_id"),
      note: entry_parents.note,
      position: entry_parents.position,
      added_at: entry_parents.added_at,
      via: entry_parents.via,
      found: entry_parents.found,
      checked_at: entry_parents.checked_at,
      restates: entry_parents.restates,
    })
    .from(entry_parents)
    .where(inArray(entry_parents.child_id, db.select({ id: entries.id }).from(entries).where(eq(entries.type, item_type))))
    .as("filed_items");
}

// The same places for a query written as SQL text, used as a table: `FROM ${item_places_sql} AS f`.
export const item_places_sql = `(SELECT parent_id AS node_id, child_id AS item_id, note, position, added_at, via, found, checked_at, restates FROM entry_parents WHERE child_id IN (SELECT id FROM entries WHERE type = '${item_type}'))`;

// ── Values ───────────────────────────────────────────────────────────────────

export function now(): string {
  return new Date().toISOString();
}

// The collector ids in a stored JSON list; anything unreadable counts as not recorded ("*"), never sent to a hosted engine.
export function parse_sources(json: string): string[] {
  try {
    const value: unknown = JSON.parse(json);
    if (Array.isArray(value) && value.every((each) => typeof each === "string")) return value as string[];
  } catch {
    // Read below as not recorded.
  }
  return ["*"];
}

export function sources_json(...lists: string[][]): string {
  return JSON.stringify([...new Set(lists.flat())].sort());
}

// The custom fields the field nodes in use define, by key.
export function field_definitions(database: SqlDatabase): Map<string, FieldDefinition> {
  const rows = drizzle_of(database)
    .select({ id: entries.id, title: entries.title, attributes: entries.attributes })
    .from(entries)
    .where(and(carries(field_type), eq(entries.status, "accepted"), eq(entries.retired_at, "")))
    .all();
  const found = new Map<string, FieldDefinition>();
  for (const row of rows) {
    const field = group_of(parse_attributes(row.attributes), field_type);
    const key = typeof field.key === "string" ? field.key : "";
    if (!key) continue;
    const kind = (field_kinds as readonly string[]).includes(String(field.kind)) ? (field.kind as FieldKind) : "text";
    found.set(key, { id: row.id, label: row.title, key, kind, choices: Array.isArray(field.choices) ? field.choices.map(String) : [], column: field.column === true });
  }
  return found;
}

// The nodes carrying the attribute group named, such as every entity, whatever else they are.
export function carries(group: string): ReturnType<typeof sql> {
  return sql`json_type(${entries.attributes}, ${`$.${group}`}) IS NOT NULL`;
}

// An entry's attributes as kept in its JSON column, keys in order; anything unreadable counts as none.
export function parse_attributes(json: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json);
    if (value && typeof value === "object" && !Array.isArray(value)) return sorted_keys(value as Record<string, unknown>);
  } catch {
    // Read below as none.
  }
  return {};
}

// Attributes as their column keeps them, keys in order so every device writes the same text.
export function attributes_json(attributes: Record<string, unknown>): string {
  return JSON.stringify(sorted_keys(attributes));
}

function sorted_keys(attributes: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(attributes).sort(([first], [second]) => first.localeCompare(second)));
}

// A link is open while it has no end, or its end is still to come.
export function is_open(row: Pick<EntryLinkRow, "valid_until">, at: string = now()): boolean {
  return row.valid_until === "" || row.valid_until > at;
}

// A title as it is compared: its spaces folded, and in lower case.
export function title_key(title: string): string {
  return title.replace(/\s+/g, " ").trim().toLowerCase();
}

// ── Checks ───────────────────────────────────────────────────────────────────

export function checked_title(title: unknown): string {
  const trimmed = String(title ?? "").replace(/\s+/g, " ").trim();
  if (!trimmed) throw new Error("Give the entry a title.");
  if (trimmed.length > longest_entry_title) throw new Error(`An entry's title is at most ${longest_entry_title} characters; this one is ${trimmed.length}.`);
  return trimmed;
}

// The body as kept, refused past the cap so an entry says what items are for rather than copying them.
export function checked_body(body: unknown): string {
  const trimmed = String(body ?? "").trim();
  if (trimmed.length > longest_entry_body) {
    throw new Error(`An entry's body is at most ${longest_entry_body} characters; this one is ${trimmed.length}. Keep it to what the items are for and reference them instead of copying them.`);
  }
  return trimmed;
}

export function checked_note(note: unknown): string {
  const trimmed = String(note ?? "").replace(/\s+/g, " ").trim();
  if (trimmed.length > longest_reference_note) throw new Error(`What an item is to its entry is said in at most ${longest_reference_note} characters.`);
  return trimmed;
}

export function checked_link_type(type: unknown): EntryLinkType {
  if (!(entry_link_types as readonly unknown[]).includes(type)) throw new Error(`A link between entries is one of ${entry_link_types.join(", ")}.`);
  return type as EntryLinkType;
}

export function checked_status(status: unknown): EntryStatus {
  if (!(entry_statuses as readonly unknown[]).includes(status)) throw new Error(`An entry's status is one of ${entry_statuses.join(", ")}.`);
  return status as EntryStatus;
}

// A moment given as text, kept as an ISO timestamp; empty stays empty.
export function checked_moment(value: unknown, what: string): string {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const time = Date.parse(text);
  if (Number.isNaN(time)) throw new Error(`${what} is a date or moment, such as 2026-11-10 or 2026-11-10T18:30:00Z.`);
  return new Date(time).toISOString();
}

// ── Rows ─────────────────────────────────────────────────────────────────────

export function entry_row(database: SqlDatabase, id: unknown): EntryRow {
  const row = drizzle_of(database).select().from(entries).where(eq(entries.id, String(id ?? ""))).get();
  if (!row) throw new Error(`There is no entry ${String(id)}.`);
  return row;
}

export function link_row(database: SqlDatabase, id: unknown): EntryLinkRow {
  const row = drizzle_of(database).select().from(entry_links).where(eq(entry_links.id, String(id ?? ""))).get();
  if (!row) throw new Error(`There is no link ${String(id)} between entries.`);
  return row;
}

// A filed item's id as the entry calls give it: the node's id and the item's joined by a slash.
export function filed_id(node_id: string, item_id: string): string {
  return `${node_id}/${item_id}`;
}

// The item filed under a node that an id from filed_id names.
export function filed_row(database: SqlDatabase, id: unknown): FiledItemRow {
  const text = String(id ?? "");
  const at = text.indexOf("/");
  const filed_items = item_places(database);
  const row = at > 0 ? drizzle_of(database).select().from(filed_items).where(and(eq(filed_items.node_id, text.slice(0, at)), eq(filed_items.item_id, text.slice(at + 1)))).get() : undefined;
  if (!row) throw new Error(`There is no reference ${text}.`);
  return row;
}

// Every link with an end at one of the entries given, of any status.
export function links_touching(database: SqlDatabase, ids: string[]): EntryLinkRow[] {
  if (ids.length === 0) return [];
  return drizzle_of(database)
    .select()
    .from(entry_links)
    .where(or(inArray(entry_links.from_id, ids), inArray(entry_links.to_id, ids)))
    .all();
}

// Each entry's attributes as one object, by entry id, from its column.
export function attributes_of(database: SqlDatabase, ids: string[]): Map<string, Record<string, unknown>> {
  if (ids.length === 0) return new Map();
  const rows = drizzle_of(database).select({ id: entries.id, attributes: entries.attributes }).from(entries).where(inArray(entries.id, [...new Set(ids)])).all();
  return new Map(rows.map((row) => [row.id, parse_attributes(row.attributes)]));
}

// ── As read ──────────────────────────────────────────────────────────────────

// The entries as read, each with its attributes.
export function as_entries(rows: EntryRow[]): Entry[] {
  return rows.map(as_entry);
}

export function as_entry(row: EntryRow): Entry {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    attributes: parse_attributes(row.attributes),
    status: row.status as EntryStatus,
    made_by: row.made_by as EntryMaker,
    rule: row.rule,
    engine: row.engine,
    model: row.model,
    evidence: { ref: row.evidence_ref, excerpt: row.evidence_excerpt },
    sources: parse_sources(row.sources),
    created_at: row.created_at,
    changed_at: row.changed_at,
    decided_at: row.decided_at,
    retired_at: row.retired_at,
    is_fixed: row.is_fixed === 1,
  };
}

export function as_end(row: EntryRow): EntryEnd {
  return { id: row.id, type: row.type, title: row.title, status: row.status as EntryStatus, sources: parse_sources(row.sources) };
}

export function as_link(row: EntryLinkRow): EntryLink {
  return {
    id: row.id,
    from: row.from_id,
    to: row.to_id,
    type: row.type as EntryLinkType,
    label: row.label,
    status: row.status as EntryStatus,
    made_by: row.made_by as EntryMaker,
    rule: row.rule,
    engine: row.engine,
    model: row.model,
    evidence: { ref: row.evidence_ref, excerpt: row.evidence_excerpt },
    sources: parse_sources(row.sources),
    valid_from: row.valid_from,
    valid_until: row.valid_until,
    recorded_at: row.recorded_at,
    decided_at: row.decided_at,
  };
}

export function as_reference(row: FiledItemRow): EntryReference {
  return { id: filed_id(row.node_id, row.item_id), entry_id: row.node_id, item_id: row.item_id, note: row.note, found: row.found === null ? null : row.found === 1, checked_at: row.checked_at, restates: row.restates, created_at: row.added_at };
}

// The entries the ids name that exist, by id.
export function ends_of(database: SqlDatabase, ids: Iterable<string>): Map<string, EntryEnd> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return new Map();
  return new Map(
    drizzle_of(database)
      .select()
      .from(entries)
      .where(inArray(entries.id, wanted))
      .all()
      .map((row) => [row.id, as_end(row)]),
  );
}

// ── Evidence ─────────────────────────────────────────────────────────────────

export interface MessageEvidenceRow {
  id: string;
  role: string;
  sources: string;
}

type MessageEvidenceReader = (database: SqlDatabase, message_id: string) => MessageEvidenceRow | undefined;

let read_message_evidence: MessageEvidenceReader = () => undefined;

// Lets the conversations feature answer message-id evidence lookups without this folder importing its table.
export function set_message_evidence_reader(reader: MessageEvidenceReader): void {
  read_message_evidence = reader;
}

const longest_excerpt = 280;

export function clip_excerpt(text: unknown): string {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > longest_excerpt ? `${flat.slice(0, longest_excerpt - 1)}…` : flat;
}

// What evidence names: its reference, a short excerpt, and the sources whose content it carries.
export function resolve_evidence(database: SqlDatabase, evidence: EntryEvidenceInput | null | undefined): { ref: string; excerpt: string; sources: string[] } {
  if (!evidence || typeof evidence !== "object") return { ref: "", excerpt: "", sources: [] };
  const db = drizzle_of(database);
  if (typeof evidence.item_id === "string" && evidence.item_id) {
    const row = db.select({ id: items.id, collector: items.collector }).from(items).where(eq(items.id, evidence.item_id)).get();
    if (!row) throw new Error(`There is no item ${evidence.item_id} to give as evidence.`);
    return { ref: `item:${row.id}`, excerpt: clip_excerpt(evidence.excerpt), sources: row.collector === conversation_collector ? [] : [row.collector] };
  }
  if (typeof evidence.message_id === "string" && evidence.message_id) {
    const row = read_message_evidence(database, evidence.message_id);
    if (!row) throw new Error(`There is no message ${evidence.message_id} to give as evidence.`);
    return { ref: `message:${row.id}`, excerpt: clip_excerpt(evidence.excerpt), sources: row.role === "user" ? [] : parse_sources(row.sources) };
  }
  return { ref: "", excerpt: "", sources: [] };
}
