// Recall from long term memory: at the start of each run CODEX itself, not the engine, matches the user's message
// against the accepted entries of every registered type in the open context and those beneath it, with Global's own
// wherever the run is (every entry when Global is open), contexts and the guidance its instructions hold aside, and puts the best few with the message. An entry matches by its words when the
// message shares enough of its title's, type's and body's words, and by meaning when the index's vectors for its search
// document set it clearly apart. Each recalled entry names the items it references by id and the title their app last
// gave, never more, so the engine reads an item through its app when it acts on it. The count and the characters are
// capped, and a hosted engine is sent no entry or item title from a source not marked for one.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, eq, inArray, ne } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";
import { fuse_ranks } from "@x-tech-laboratories/x-app/text_index";
import { untrusted_block } from "@x-tech-laboratories/x-app/untrusted_text";

import { content_words, matches_by_words, shared_words } from "../blueprints/recall.ts";
import { context_or_global, context_type, global_context_id } from "../contexts/model.ts";
import { items } from "../contexts/schema.ts";
import { list_entries } from "../entries/reading.ts";
import { as_entries } from "../entries/records.ts";
import { entries, entry_links, entry_references } from "../entries/schema.ts";
import type { Entry } from "../entries/model.ts";
import { drizzle_of } from "../feature.ts";
import { applying_guidance_ids } from "../guidance/store.ts";
import { fill, fill_each, prompts } from "../prompts/prompts.ts";
import { may_send, note_source, screen_sourced, type Screen } from "../privacy/screen.ts";
import { index_host } from "../search/index_tables.ts";
import { meaning_matches } from "../search/search.ts";

// ── Caps ─────────────────────────────────────────────────────────────────────

// The most entries recalled for one message, the most characters they take together, and the most references named
// for each.
export const entry_recall_caps = { most: 5, chars: 3000, references: 8 };

// ── Candidates ───────────────────────────────────────────────────────────────

// The accepted entries in use that a run in the context may recall: those part of it or of a context beneath it, with
// Global's own (part of Global, or of no context) wherever the run is, or every one when Global is open; contexts, and
// the guidance that applies there, are in the instructions already.
function candidates(database: SqlDatabase, context_id: string): Entry[] {
  const given = applying_guidance_ids(database, context_id);
  return in_context(database, context_id).filter((entry) => !given.has(entry.id));
}

function in_context(database: SqlDatabase, context_id: string): Entry[] {
  const rows = drizzle_of(database)
    .select()
    .from(entries)
    .where(and(eq(entries.status, "accepted"), eq(entries.retired_at, ""), ne(entries.type, context_type)))
    .all();
  const all = as_entries(rows);
  if (context_id === global_context_id) return all;
  const here = list_entries(database, { status: "accepted", context_id, include_beneath: true }, 1000).filter((entry) => entry.type !== context_type);
  const of_global = new Set(list_entries(database, { status: "accepted", context_id: global_context_id }, 1000).map((entry) => entry.id));
  const filed = new Set(
    drizzle_of(database)
      .select({ id: entry_links.from_id })
      .from(entry_links)
      .where(and(eq(entry_links.type, "part_of"), eq(entry_links.status, "accepted")))
      .all()
      .map((row) => row.id),
  );
  const seen = new Set(here.map((entry) => entry.id));
  return [...here, ...all.filter((entry) => !seen.has(entry.id) && (of_global.has(entry.id) || !filed.has(entry.id)))];
}

// ── References ───────────────────────────────────────────────────────────────

export interface RecalledReference {
  item_id: string;
  // The title the item's app last gave; empty when CODEX keeps no pointer to it, or its source may not be sent.
  title: string;
  // The item's collector, empty when CODEX keeps no pointer to it.
  collector: string;
}

// Each entry's references in the order they were made, at most the cap, with their items' titles where kept.
function references_of(database: SqlDatabase, ids: string[]): Map<string, RecalledReference[]> {
  if (ids.length === 0) return new Map();
  const rows = drizzle_of(database).select().from(entry_references).where(inArray(entry_references.entry_id, ids)).all();
  rows.sort((first, second) => first.created_at.localeCompare(second.created_at) || first.id.localeCompare(second.id));
  const item_ids = [...new Set(rows.map((row) => row.item_id))];
  const kept = new Map(item_ids.length === 0 ? [] : drizzle_of(database).select({ id: items.id, title: items.title, collector: items.collector }).from(items).where(inArray(items.id, item_ids)).all().map((row) => [row.id, row]));
  const by_entry = new Map<string, RecalledReference[]>();
  for (const row of rows) {
    const item = kept.get(row.item_id);
    by_entry.set(row.entry_id, [...(by_entry.get(row.entry_id) ?? []), { item_id: row.item_id, title: item?.title ?? "", collector: item?.collector ?? "" }]);
  }
  return by_entry;
}

// ── Recall ───────────────────────────────────────────────────────────────────

export interface RecalledEntry {
  entry: Entry;
  // Its body as given, cut short when the caps left too little room.
  body: string;
  references: RecalledReference[];
  matched_by: ("words" | "meaning")[];
}

export interface EntryRecall {
  recalled: RecalledEntry[];
  // The sources the recalled entries and the item titles named carry, so the run knows what it starts having read.
  sources: Set<string>;
}

// The entries in the open context that match the message, best first, within the caps, screened for the engine.
export async function recall_entries(database: SqlDatabase, given_context: string | null, message: string, screen: Screen): Promise<EntryRecall> {
  const none: EntryRecall = { recalled: [], sources: new Set() };
  if (!message.trim()) return none;
  const all = candidates(database, context_or_global(given_context));
  // Only what may be sent is matched; what is recalled is noted as sent once chosen.
  const rows = all.filter((entry) => entry.sources.every((source) => may_send(screen, source)));
  if (rows.length === 0) return none;
  const asked = content_words(message);
  const by_words = rows
    .map((entry) => ({ entry, words: content_words(`${entry.title} ${entry.type} ${entry.body}`) }))
    .map((each) => ({ ...each, shared: shared_words(asked, each.words) }))
    .filter((each) => matches_by_words(asked, each.words))
    .sort((first, second) => second.shared - first.shared)
    .map((each) => `entry:${each.entry.id}`);
  let by_meaning: string[] = [];
  try {
    by_meaning = (await meaning_matches(database, index_host().index(), message, new Set(rows.map((entry) => `entry:${entry.id}`)))).map((match) => match.key);
  } catch {
    // No index here, or the embedder could not read the message: words alone answer.
  }
  const fused = [...fuse_ranks([by_words, by_meaning])].sort((first, second) => second[1] - first[1]).map(([key]) => key);
  const by_key = new Map(rows.map((entry) => [`entry:${entry.id}`, entry]));
  const chosen = fused.slice(0, entry_recall_caps.most).map((key) => by_key.get(key)!);
  const references = references_of(database, chosen.map((entry) => entry.id));
  const recalled: RecalledEntry[] = [];
  const sources = new Set<string>();
  let room = entry_recall_caps.chars;
  for (const entry of chosen) {
    const key = `entry:${entry.id}`;
    // An item's title goes only where its source may be sent; otherwise the item is named by its id alone.
    const named = (references.get(entry.id) ?? []).slice(0, entry_recall_caps.references).map((reference) => (reference.collector && !may_send(screen, reference.collector) ? { ...reference, title: "" } : reference));
    const fixed = entry.title.length + named.reduce((sum, reference) => sum + reference.item_id.length + reference.title.length + 6, 0) + 160;
    if (room - fixed < 200 && recalled.length > 0) break;
    const fits = Math.max(200, room - fixed);
    const body = entry.body.length > fits ? `${entry.body.slice(0, fits).trimEnd()}\n${prompts.memory.cut_short}` : entry.body;
    room -= fixed + body.length;
    for (const source of screen_sourced(screen, [entry], (each) => each.sources, () => key, () => "entry").sources) sources.add(source);
    for (const reference of named) {
      if (!reference.title) continue;
      sources.add(reference.collector);
      note_source(screen.included, reference.collector, `item:${reference.item_id}`);
    }
    recalled.push({ entry, body, references: named, matched_by: [...(by_words.includes(key) ? ["words" as const] : []), ...(by_meaning.includes(key) ? ["meaning" as const] : [])] });
  }
  return { recalled, sources };
}

// The part of the message's notes holding the entries recalled. An entry carrying sources was written from what a run
// read, so its body is fenced, as the item titles always are.
export function recalled_entries_part(recalled: RecalledEntry[]): string {
  if (recalled.length === 0) return "";
  const each = recalled.map(({ entry, body, references }) => {
    const text = body.trim();
    const head = fill(prompts.memory.recalled_one, { type: entry.type, title: entry.title, id: entry.id, body: entry.sources.length > 0 && text ? untrusted_block(text) : text }).trimEnd();
    if (references.length === 0) return head;
    const listed = references.map((reference) => `- ${reference.item_id}${reference.title ? `: ${reference.title}` : ""}`).join("\n");
    return `${head}\n${prompts.memory.references}\n${untrusted_block(listed)}`;
  });
  return [...fill_each(prompts.memory.recalled, { boundary: prompts.memory.boundary }), ...each].join("\n\n");
}
