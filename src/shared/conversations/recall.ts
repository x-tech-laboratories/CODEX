// Recall from long term memory: at the start of each run CODEX itself walks the tree from the open node up toward
// Global and down level by level (plus direct children of Global wherever the run is), skipping the open node itself
// and the guidance its instructions already hold. A node matches by words on itself or along its branch path, and by
// meaning when the index's vectors set it apart, ranked by branch overlap and tree proximity. Each recalled entry names
// its branch path and the items it references by id and last title, within caps and screened for a hosted engine.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, eq, inArray, ne } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";
import { fuse_ranks } from "@x-tech-laboratories/x-app/text_index";
import { untrusted_block } from "@x-tech-laboratories/x-app/untrusted_text";

import { content_words, matches_by_words, shared_words } from "../blueprints/recall.ts";
import { context_or_global, global_context_id } from "../contexts/model.ts";
import { items } from "../contexts/schema.ts";
import { all_parent_rows, children_by_parent, type ParentRow } from "../entries/parents.ts";
import { as_entries, item_places } from "../entries/records.ts";
import { entries } from "../entries/schema.ts";
import { item_type, type Entry } from "../entries/model.ts";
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

// ── Tree walk ────────────────────────────────────────────────────────────────

export type RecallDirection = "up" | "down" | "global";

interface WalkedCandidate {
  entry: Entry;
  walk: RecallDirection;
  distance: number;
  // Titles of home ancestors from Global down to the node's parent, excluding Global.
  path: string[];
  // Content words gathered from ancestor titles along the walked branch.
  ancestor_words: Set<string>;
}

// Home parent id of each child, plus all parent ids (home first) for walking upward.
function parent_maps(rows: ParentRow[]): { home: Map<string, string>; all_parents: Map<string, string[]> } {
  const sorted = [...rows].sort((first, second) => second.is_home - first.is_home || first.parent_id.localeCompare(second.parent_id));
  const home = new Map<string, string>();
  const all_parents = new Map<string, string[]>();
  for (const row of sorted) {
    if (row.is_home === 1 && !home.has(row.child_id)) home.set(row.child_id, row.parent_id);
    all_parents.set(row.child_id, [...(all_parents.get(row.child_id) ?? []), row.parent_id]);
  }
  return { home, all_parents };
}

// Ancestor titles from Global down to the node's home parent, excluding Global itself.
function path_titles(id: string, by_id: Map<string, Entry>, home: Map<string, string>): string[] {
  const titles: string[] = [];
  const seen = new Set<string>([id, global_context_id]);
  let parent = home.get(id);
  while (parent && !seen.has(parent)) {
    seen.add(parent);
    const entry = by_id.get(parent);
    if (entry) titles.unshift(entry.title);
    parent = home.get(parent);
  }
  return titles;
}

// Walks the tree from the open node up toward Global and down level by level (through home and clone edges), plus
// direct children of Global wherever the run is; skips the open node, Global, and guidance already in instructions.
function walk_candidates(database: SqlDatabase, open_id: string): WalkedCandidate[] {
  const all = as_entries(
    drizzle_of(database)
      .select()
      .from(entries)
      .where(and(eq(entries.status, "accepted"), eq(entries.retired_at, ""), ne(entries.type, item_type)))
      .all(),
  );
  const by_id = new Map(all.map((entry) => [entry.id, entry]));
  const given = applying_guidance_ids(database, open_id);
  const rows = all_parent_rows(database);
  const { home, all_parents } = parent_maps(rows);
  const children = children_by_parent(rows);
  // Entries with no entry_parents row sit directly under Global by default.
  const global_direct = new Set(children.get(global_context_id) ?? []);
  for (const entry of all) {
    if (entry.id !== global_context_id && !all_parents.has(entry.id)) global_direct.add(entry.id);
  }
  children.set(global_context_id, [...global_direct]);

  const walked = new Map<string, WalkedCandidate>();
  const skip = (id: string) => id === open_id || id === global_context_id || given.has(id);

  // 1. Walk up from the open node toward Global.
  if (open_id !== global_context_id) {
    const up_seen = new Set<string>([open_id, global_context_id]);
    const up_queue: { id: string; distance: number }[] = [];
    for (const parent of all_parents.get(open_id) ?? []) {
      if (!up_seen.has(parent)) {
        up_seen.add(parent);
        up_queue.push({ id: parent, distance: 1 });
      }
    }
    while (up_queue.length > 0) {
      const { id, distance } = up_queue.shift()!;
      const entry = by_id.get(id);
      if (entry && !skip(id)) {
        walked.set(id, { entry, walk: "up", distance, path: path_titles(id, by_id, home), ancestor_words: new Set() });
      }
      for (const parent of all_parents.get(id) ?? []) {
        if (!up_seen.has(parent)) {
          up_seen.add(parent);
          up_queue.push({ id: parent, distance: distance + 1 });
        }
      }
    }
  }

  // 2. Walk down from the open node level by level, carrying ancestor title words along each branch.
  const down_seen = new Set<string>([open_id]);
  const open_entry = by_id.get(open_id);
  const start_words = new Set(open_id !== global_context_id && open_entry ? content_words(open_entry.title) : []);
  const down_queue: { id: string; distance: number; branch_words: Set<string> }[] = [{ id: open_id, distance: 0, branch_words: start_words }];
  while (down_queue.length > 0) {
    const { id, distance, branch_words } = down_queue.shift()!;
    for (const child_id of children.get(id) ?? []) {
      if (down_seen.has(child_id)) continue;
      down_seen.add(child_id);
      const entry = by_id.get(child_id);
      const next_words = new Set(branch_words);
      if (entry && child_id !== global_context_id) {
        for (const word of content_words(entry.title)) next_words.add(word);
        if (!skip(child_id) && !walked.has(child_id)) {
          walked.set(child_id, {
            entry,
            walk: "down",
            distance: distance + 1,
            path: path_titles(child_id, by_id, home),
            ancestor_words: new Set(branch_words),
          });
        }
      }
      down_queue.push({ id: child_id, distance: distance + 1, branch_words: next_words });
    }
  }

  // 3. Direct children of Global are reachable from any open node.
  if (open_id !== global_context_id) {
    for (const child_id of global_direct) {
      if (walked.has(child_id) || skip(child_id)) continue;
      const entry = by_id.get(child_id);
      if (entry) walked.set(child_id, { entry, walk: "global", distance: 1, path: [], ancestor_words: new Set() });
    }
  }

  return [...walked.values()];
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
  const filed_items = item_places(database);
  if (ids.length === 0) return new Map();
  const rows = drizzle_of(database).select().from(filed_items).where(inArray(filed_items.node_id, ids)).all();
  rows.sort((first, second) => first.added_at.localeCompare(second.added_at) || first.item_id.localeCompare(second.item_id));
  const item_ids = [...new Set(rows.map((row) => row.item_id))];
  const kept = new Map(item_ids.length === 0 ? [] : drizzle_of(database).select({ id: items.id, title: items.title, collector: items.collector }).from(items).where(inArray(items.id, item_ids)).all().map((row) => [row.id, row]));
  const by_entry = new Map<string, RecalledReference[]>();
  for (const row of rows) {
    const item = kept.get(row.item_id);
    by_entry.set(row.node_id, [...(by_entry.get(row.node_id) ?? []), { item_id: row.item_id, title: item?.title ?? "", collector: item?.collector ?? "" }]);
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
  // Home ancestor titles from Global down to the node's parent, excluding Global.
  path: string[];
  // How the tree walk reached this node from the open node.
  walk: RecallDirection;
  // Hops from the open node along the walked branch.
  distance: number;
}

export interface EntryRecall {
  recalled: RecalledEntry[];
  // The sources the recalled entries and the item titles named carry, so the run knows what it starts having read.
  sources: Set<string>;
}

const direction_rank: Record<RecallDirection, number> = { up: 0, down: 1, global: 2 };

// The entries reached by walking the tree from the open node that match the message, best first, within the caps,
// screened for the engine.
export async function recall_entries(database: SqlDatabase, given_context: string | null, message: string, screen: Screen): Promise<EntryRecall> {
  const none: EntryRecall = { recalled: [], sources: new Set() };
  if (!message.trim()) return none;
  const all = walk_candidates(database, context_or_global(given_context));
  // Only what may be sent is matched; what is recalled is noted as sent once chosen.
  const rows = all.filter((candidate) => candidate.entry.sources.every((source) => may_send(screen, source)));
  if (rows.length === 0) return none;
  const asked = content_words(message);
  const by_words = rows
    .map((candidate) => {
      const own = content_words(`${candidate.entry.title} ${candidate.entry.type} ${candidate.entry.body}`);
      const branch = [...new Set([...own, ...candidate.ancestor_words])];
      const own_shared = shared_words(asked, own);
      const branch_shared = shared_words(asked, branch);
      const matched = matches_by_words(asked, own) || (own_shared > 0 && matches_by_words(asked, branch));
      return { candidate, own_shared, branch_shared, matched };
    })
    .filter((each) => each.matched)
    .sort(
      (first, second) =>
        second.branch_shared - first.branch_shared ||
        second.own_shared - first.own_shared ||
        first.candidate.distance - second.candidate.distance ||
        direction_rank[first.candidate.walk] - direction_rank[second.candidate.walk],
    )
    .map((each) => `entry:${each.candidate.entry.id}`);
  let by_meaning: string[] = [];
  try {
    by_meaning = (await meaning_matches(database, index_host().index(), message, new Set(rows.map((candidate) => `entry:${candidate.entry.id}`)))).map((match) => match.key);
  } catch {
    // No index here, or the embedder could not read the message: words alone answer.
  }
  const fused = [...fuse_ranks([by_words, by_meaning])].sort((first, second) => second[1] - first[1]).map(([key]) => key);
  const by_key = new Map(rows.map((candidate) => [`entry:${candidate.entry.id}`, candidate]));
  const chosen = fused.slice(0, entry_recall_caps.most).map((key) => by_key.get(key)!);
  const references = references_of(database, chosen.map((candidate) => candidate.entry.id));
  const recalled: RecalledEntry[] = [];
  const sources = new Set<string>();
  let room = entry_recall_caps.chars;
  for (const candidate of chosen) {
    const { entry, path, walk, distance } = candidate;
    const key = `entry:${entry.id}`;
    // An item's title goes only where its source may be sent; otherwise the item is named by its id alone.
    const named = (references.get(entry.id) ?? []).slice(0, entry_recall_caps.references).map((reference) => (reference.collector && !may_send(screen, reference.collector) ? { ...reference, title: "" } : reference));
    const path_len = path.length > 0 ? path.join(" › ").length + 8 : 0;
    const fixed = entry.title.length + path_len + named.reduce((sum, reference) => sum + reference.item_id.length + reference.title.length + 6, 0) + 160;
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
    recalled.push({
      entry,
      body,
      references: named,
      matched_by: [...(by_words.includes(key) ? ["words" as const] : []), ...(by_meaning.includes(key) ? ["meaning" as const] : [])],
      path,
      walk,
      distance,
    });
  }
  return { recalled, sources };
}

// The part of the message's notes holding the entries recalled. An entry carrying sources was written from what a run
// read, so its body is fenced, as the item titles always are.
export function recalled_entries_part(recalled: RecalledEntry[]): string {
  if (recalled.length === 0) return "";
  const each = recalled.map(({ entry, body, references, path }) => {
    const text = body.trim();
    const head = fill(prompts.memory.recalled_one, { type: entry.type, title: entry.title, id: entry.id, body: entry.sources.length > 0 && text ? untrusted_block(text) : text }).trimEnd();
    const where = path.length > 0 ? fill(prompts.memory.path, { path: path.join(" › ") }) : "";
    const refs = references.length > 0 ? `${prompts.memory.references}\n${untrusted_block(references.map((reference) => `- ${reference.item_id}${reference.title ? `: ${reference.title}` : ""}`).join("\n"))}` : "";
    return [head, where, refs].filter(Boolean).join("\n");
  });
  return [...fill_each(prompts.memory.recalled, { boundary: prompts.memory.boundary }), ...each].join("\n\n");
}
