// What the index holds, read from the store: every item filed under a node (its title, snippet and the words on what
// it is to each node; a conversation's title and notes alone), every message of the user and the assistant, placed
// under the nodes holding its conversation, every node of the tree in use and not rejected (its title, type and body),
// placed under its parents, and every blueprint. An item's text from its
// app is read by the indexer, through its collector, and held only in the index; for an app read through the item
// calls, again once the item's changed_at in that app moved.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { and, eq, inArray, ne } from "@x-tech-laboratories/x-app/drizzle";
import { text_hash } from "@x-tech-laboratories/x-app/text_index";
import { global_context_id } from "../contexts/model.ts";
import { items } from "../contexts/schema.ts";
import { tree_nodes } from "../contexts/tree.ts";
import { conversation_collector, conversation_item_id } from "../conversations/model.ts";
import { drizzle_of } from "../feature.ts";
import { item_type } from "../entries/model.ts";
import { with_beneath } from "../entries/parents.ts";
import { entries, entry_parents } from "../entries/schema.ts";
import { parse_sources } from "../privacy/sources.ts";
import { item_source_stamps } from "../sources/schema.ts";
import type { HitKind } from "./model.ts";
import { group_of } from "../entries/model.ts";
import { item_places } from "../entries/records.ts";

// ── Documents ────────────────────────────────────────────────────────────────

export interface SourceDocument {
  // "item:<id>", "context:<id>", "message:<id>" or "entry:<id>".
  key: string;
  kind: HitKind;
  ref_id: string;
  // The item's collector; empty for what the user or the assistant wrote in CODEX.
  collector: string;
  source_id: string;
  title: string;
  // What the store says of it: an item's snippet and notes, a message's text; empty for a context.
  body: string;
  context_ids: string[];
  // The sources whose content it carries: an item's collector, or what an answer's run had read; none for what the
  // user wrote.
  sources: string[];
  // Changes when what the item's app said of it changes, which is when its text is read again.
  source_hash: string;
}

export interface IndexedMessage {
  id: string;
  conversation_id: string;
  role: string;
  text: string;
  sources: string;
}

export interface MessageIndexReader {
  list_messages(database: SqlDatabase): IndexedMessage[];
  message_ids_of(database: SqlDatabase, conversation_id: string): string[];
  conversations_of(database: SqlDatabase, message_ids: string[]): Map<string, string>;
}

let message_index_reader: MessageIndexReader = {
  list_messages: () => [],
  message_ids_of: () => [],
  conversations_of: () => new Map(),
};

// Lets the conversations feature supply messages to the search index without this folder importing its table.
export function set_message_index_reader(reader: MessageIndexReader): void {
  message_index_reader = reader;
}

export function message_reader(): MessageIndexReader {
  return message_index_reader;
}

// Every document the store holds now.
export function read_documents(database: SqlDatabase): SourceDocument[] {
  const filed_items = item_places(database);
  const db = drizzle_of(database);
  const documents: SourceDocument[] = [];
  const memberships = db.select({ item_id: filed_items.item_id, context_id: filed_items.node_id, note: filed_items.note }).from(filed_items).all();
  const held = new Map<string, { context_ids: string[]; notes: string[] }>();
  for (const membership of memberships) {
    const entry = held.get(membership.item_id) ?? { context_ids: [], notes: [] };
    entry.context_ids.push(membership.context_id);
    if (membership.note.trim()) entry.notes.push(membership.note.trim());
    held.set(membership.item_id, entry);
  }
  const kept = held.size > 0 ? db.select().from(items).where(inArray(items.id, [...held.keys()])).all() : [];
  // When an app read through the item calls last changed each item, so a change past its snippet is read again too.
  const stamps = new Map(db.select().from(item_source_stamps).all().map((row) => [row.item_id, row.changed_at]));
  for (const item of kept) {
    const entry = held.get(item.id)!;
    // A conversation's item is its title and the notes on it, the user's own; its messages are documents of their own.
    if (item.collector === conversation_collector) {
      documents.push({ key: `item:${item.id}`, kind: "item", ref_id: item.id, collector: item.collector, source_id: item.source_id, title: item.title, body: entry.notes.join("\n"), context_ids: entry.context_ids.sort(), sources: [], source_hash: "" });
      continue;
    }
    documents.push({
      key: `item:${item.id}`,
      kind: "item",
      ref_id: item.id,
      collector: item.collector,
      source_id: item.source_id,
      title: item.title,
      body: [item.snippet, ...entry.notes].filter((part) => part.trim()).join("\n"),
      context_ids: entry.context_ids.sort(),
      sources: [item.collector],
      source_hash: text_hash(JSON.stringify([item.collector, item.title, item.snippet, item.uri, item.status, item.detail, ...(stamps.has(item.id) ? [stamps.get(item.id)] : [])])),
    });
  }
  const messages = message_index_reader.list_messages(database);
  for (const message of messages) {
    if (!message.text.trim()) continue;
    const context_ids = [...(held.get(conversation_item_id(message.conversation_id))?.context_ids ?? [])].sort();
    documents.push({ key: `message:${message.id}`, kind: "message", ref_id: message.id, collector: "", source_id: "", title: message.role === "user" ? "You" : "Assistant", body: message.text, context_ids, sources: message.role === "user" ? [] : parse_sources(message.sources), source_hash: "" });
  }
  documents.push(...entry_documents(database));
  return documents;
}

// Each node in use and not rejected: its title, its body, its searchable attributes and its type, placed under its
// parents, home and clones, carrying its sources.
function entry_documents(database: SqlDatabase): SourceDocument[] {
  const db = drizzle_of(database);
  const rows = db
    .select()
    .from(entries)
    .where(and(ne(entries.status, "rejected"), eq(entries.retired_at, ""), ne(entries.type, item_type)))
    .all();
  if (rows.length === 0) return [];
  const places = new Map<string, Set<string>>();
  for (const row of db.select().from(entry_parents).all()) places.set(row.child_id, (places.get(row.child_id) ?? new Set<string>()).add(row.parent_id));
  return rows.map((row) => ({
    key: `entry:${row.id}`,
    kind: "entry",
    ref_id: row.id,
    collector: "",
    source_id: row.type,
    title: row.title,
    body: [row.type, ...attribute_text_of(row.attributes), row.body].filter((part) => part.trim()).join("\n"),
    context_ids: [...(places.get(row.id) ?? [])].sort(),
    sources: parse_sources(row.sources),
    source_hash: "",
  }));
}

// Searchable text kept in an entry's attributes: an entity's other names, a blueprint's applies_when and steps, and
// the text of its custom fields.
function attribute_text_of(json: string): string[] {
  try {
    const value: unknown = JSON.parse(json);
    if (!value || typeof value !== "object") return [];
    const entity = group_of(value as Record<string, unknown>, "entity");
    const blueprint = group_of(value as Record<string, unknown>, "blueprint");
    const parts: string[] = [];
    if (Array.isArray(entity.other_names)) parts.push(...entity.other_names.map(String));
    if (typeof blueprint.applies_when === "string" && blueprint.applies_when.trim()) parts.push(blueprint.applies_when);
    if (typeof blueprint.steps === "string" && blueprint.steps.trim()) parts.push(blueprint.steps);
    const custom = (value as Record<string, unknown>).custom;
    if (custom && typeof custom === "object") for (const each of Object.values(custom)) if (typeof each === "string" && each.trim()) parts.push(each);
    return parts;
  } catch {
    return [];
  }
}

// ── Places ───────────────────────────────────────────────────────────────────

// Every node's name and home parent, by id, to say where a hit is; one with no home row, as an older device may sync
// in, sits under Global.
export function context_tree(database: SqlDatabase): Map<string, { name: string; parent_id: string | null }> {
  return new Map(
    drizzle_of(database)
      .select({ id: tree_nodes.id, name: tree_nodes.name, parent_id: tree_nodes.parent_id })
      .from(tree_nodes)
      .all()
      .map((row) => [row.id, { name: row.name, parent_id: row.id === global_context_id ? null : (row.parent_id ?? global_context_id) }]),
  );
}

// The node and every node beneath it, through home rows and clones alike.
export function subtree(database: SqlDatabase, root: string): Set<string> {
  return new Set(with_beneath(database, [root]));
}
