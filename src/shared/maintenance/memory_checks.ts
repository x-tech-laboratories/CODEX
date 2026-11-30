// The two checks that keep long term memory to pointers: the reference check, which marks each reference whose item is
// gone from its app, and the restatement check, which marks each reference whose entry's body repeats the item's state,
// a date its app holds or a run of its words, for the user to trim. Both compare only with items CODEX keeps a pointer
// to; a reference to any other item is left not checked. Neither calls a model or another app, and each writes a
// reference only when what it found changed, so History keeps a version only then.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, eq, inArray, ne } from "@x-tech-laboratories/x-app/drizzle";
import { in_transaction, type SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { items } from "../contexts/schema.ts";
import { entries, entry_references } from "../entries/schema.ts";
import { drizzle_of } from "../feature.ts";
import { type MaintenanceJob, count_words, done } from "./work.ts";

// ── Rows ─────────────────────────────────────────────────────────────────────

type ReferenceRow = typeof entry_references.$inferSelect;
type ItemRow = typeof items.$inferSelect;

// The references of entries in use and not rejected, each with its entry's body.
function references_in_use(database: SqlDatabase): { reference: ReferenceRow; body: string }[] {
  return drizzle_of(database)
    .select({ reference: entry_references, body: entries.body })
    .from(entry_references)
    .innerJoin(entries, eq(entries.id, entry_references.entry_id))
    .where(and(ne(entries.status, "rejected"), eq(entries.retired_at, "")))
    .all()
    .sort((first, second) => first.reference.id.localeCompare(second.reference.id));
}

// The items CODEX keeps a pointer to, of those the references name, by id.
function items_held(database: SqlDatabase, ids: string[]): Map<string, ItemRow> {
  const wanted = [...new Set(ids)];
  return new Map(wanted.length === 0 ? [] : drizzle_of(database).select().from(items).where(inArray(items.id, wanted)).all().map((row) => [row.id, row]));
}

// ── References ───────────────────────────────────────────────────────────────

// What the reference check finds of a reference: 1 when its item is kept and not missing, 0 when its app no longer
// has it, null when CODEX keeps no pointer to it, so it cannot be checked.
export function found_now(item: ItemRow | undefined): number | null {
  if (!item) return null;
  return item.status === "missing" ? 0 : 1;
}

interface ReferenceFinding {
  reference: ReferenceRow;
  found: number | null;
}

// The references whose found state differs from what the items say now, and how many cannot be checked.
export function reference_findings(database: SqlDatabase): { changed: ReferenceFinding[]; not_checked: number } {
  const rows = references_in_use(database);
  const held = items_held(database, rows.map((row) => row.reference.item_id));
  const changed: ReferenceFinding[] = [];
  let not_checked = 0;
  for (const { reference } of rows) {
    const found = found_now(held.get(reference.item_id));
    if (found === null) not_checked++;
    if (found !== reference.found) changed.push({ reference, found });
  }
  return { changed, not_checked };
}

export const reference_job: MaintenanceJob = {
  check: ({ database }) => ({ count: reference_findings(database).changed.length }),
  async run({ database, budget, signal }) {
    const { changed, not_checked } = reference_findings(database);
    const now = new Date().toISOString();
    const handled = changed.slice(0, signal.aborted ? 0 : budget.items_per_run);
    in_transaction(database, () => {
      for (const { reference, found } of handled) {
        drizzle_of(database)
          .update(entry_references)
          .set({ found, checked_at: found === null ? "" : now })
          .where(eq(entry_references.id, reference.id))
          .run();
      }
    });
    const gone = handled.filter((each) => each.found === 0);
    const entries_flagged = new Set(gone.map((each) => each.reference.entry_id)).size;
    const applied = gone.length > 0 ? [`Flagged ${count_words(entries_flagged, "entry", "entries")} referencing ${count_words(gone.length, "item", "items")} gone from ${gone.length === 1 ? "its app" : "their apps"}.`] : [];
    const notes = [changed.length > handled.length ? `${count_words(changed.length - handled.length, "reference waits", "references wait")} for the next run.` : "", not_checked > 0 ? `${count_words(not_checked, "reference was", "references were")} not checked: CODEX keeps no pointer to ${not_checked === 1 ? "its item" : "their items"}.` : ""];
    return { ...done(handled.length, applied, [], notes.filter(Boolean).join(" ")), changed_store: handled.length > 0 };
  },
};

// ── Restatements ─────────────────────────────────────────────────────────────

// How many words in a row an entry's body must share with an item's text to count as copying it.
export const copied_words = 8;

// The most characters kept of what a reference's entry repeats.
const longest_restates = 200;

// What of an item the restatement check compares with: its state, the facts its app gave with any dates in them, and
// its text, from the snippet and what the index read from its app.
export interface ItemFacts {
  // The item's title, when known, so a sentence naming it and its state counts as stating it.
  title?: string;
  status: string;
  detail: Record<string, unknown>;
  text: string;
}

function words_of(text: string): string[] {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function dates_in(text: string): string[] {
  return [...text.matchAll(/\b(\d{4}-\d{2}-\d{2})/g)].map((match) => match[1]!);
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// The words that, up to three words before a state, make it a statement of state ("is open", "status: done").
const state_cues = "is|are|was|were|be|been|status|state|marked|now|still|currently|already";

// Whether the body states the item's state: the word after one of the cues, or in a sentence that names the item. The
// word alone is not enough, since "open" and "done" are everyday words.
function states(body: string, status: string, title: string): boolean {
  const word = `(^|[^\\p{L}\\p{N}])${escaped(status)}($|[^\\p{L}\\p{N}])`;
  if (new RegExp(`(^|[^\\p{L}\\p{N}])(${state_cues})[^\\p{L}\\p{N}]+([\\p{L}\\p{N}]+[^\\p{L}\\p{N}.!?]+){0,2}${escaped(status)}($|[^\\p{L}\\p{N}])`, "iu").test(body)) return true;
  const named = title.trim().toLowerCase();
  if (named === "") return false;
  return body.split(/[.!?\n]+/).some((sentence) => sentence.toLowerCase().includes(named) && new RegExp(word, "iu").test(sentence));
}

// What of the item the body repeats, in a few words: its state, each date its app holds, and the first run of its words
// copied, whole; empty when it repeats none of them.
export function restated(body: string, item: ItemFacts): string {
  const parts: string[] = [];
  const status = item.status.trim();
  if (status.length >= 3 && status !== "missing" && states(body, status, item.title ?? "")) parts.push(`its state “${status}”`);
  const facts = [item.status, item.text, ...Object.values(item.detail).map((value) => (typeof value === "string" ? value : JSON.stringify(value)))].join(" ");
  const body_dates = new Set(dates_in(body));
  for (const date of new Set(dates_in(facts))) if (body_dates.has(date)) parts.push(`the date ${date}`);
  const item_words = words_of(item.text);
  if (item_words.length >= copied_words) {
    const runs = new Set<string>();
    for (let at = 0; at + copied_words <= item_words.length; at++) runs.add(item_words.slice(at, at + copied_words).join(" "));
    const body_words = words_of(body);
    for (let at = 0; at + copied_words <= body_words.length; at++) {
      if (!runs.has(body_words.slice(at, at + copied_words).join(" "))) continue;
      // The run goes on while each next stretch of words is the item's too.
      let end = at + copied_words;
      while (end < body_words.length && runs.has(body_words.slice(end + 1 - copied_words, end + 1).join(" "))) end++;
      parts.push(`its words “${body_words.slice(at, end).join(" ")}”`);
      break;
    }
  }
  const said = parts.join("; ");
  return said.length > longest_restates ? `${said.slice(0, longest_restates - 1)}…` : said;
}

function detail_of(json: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

// What the index read of each item from its app, by item id; none where this device has no index.
function indexed_text(index: SqlDatabase | null, ids: string[]): Map<string, string> {
  if (!index || ids.length === 0) return new Map();
  const keys = ids.map((id) => `item:${id}`);
  const rows = index.prepare(`SELECT ref_id, content FROM docs WHERE key IN (${keys.map(() => "?").join(", ")})`).all(...keys) as { ref_id: string; content: string }[];
  return new Map(rows.map((row) => [row.ref_id, row.content]));
}

interface RestatementFinding {
  reference: ReferenceRow;
  restates: string;
}

// The references whose stored restatement differs from what comparing the body with the item finds now, and how many
// cannot be compared; a reference to an item CODEX keeps no pointer to is left as it is.
export function restatement_findings(database: SqlDatabase, index: SqlDatabase | null): { changed: RestatementFinding[]; not_checked: number } {
  const rows = references_in_use(database);
  const held = items_held(database, rows.map((row) => row.reference.item_id));
  const texts = indexed_text(index, [...held.keys()]);
  const changed: RestatementFinding[] = [];
  let not_checked = 0;
  for (const { reference, body } of rows) {
    const item = held.get(reference.item_id);
    if (!item) {
      not_checked++;
      continue;
    }
    const restates = restated(body, { title: item.title, status: item.status, detail: detail_of(item.detail), text: [item.snippet, texts.get(item.id) ?? ""].filter(Boolean).join("\n") });
    if (restates !== reference.restates) changed.push({ reference, restates });
  }
  return { changed, not_checked };
}

export const restatement_job: MaintenanceJob = {
  check: ({ database, index }) => ({ count: restatement_findings(database, index).changed.length }),
  async run({ database, index, budget, signal }) {
    const { changed, not_checked } = restatement_findings(database, index);
    const handled = changed.slice(0, signal.aborted ? 0 : budget.items_per_run);
    in_transaction(database, () => {
      for (const { reference, restates } of handled) drizzle_of(database).update(entry_references).set({ restates }).where(eq(entry_references.id, reference.id)).run();
    });
    const flagged = handled.filter((each) => each.restates !== "");
    const entries_flagged = new Set(flagged.map((each) => each.reference.entry_id)).size;
    const applied = flagged.length > 0 ? [`Flagged ${count_words(entries_flagged, "entry", "entries")} repeating what ${flagged.length === 1 ? "an item it references holds" : "items they reference hold"}, for you to trim.`] : [];
    const notes = [changed.length > handled.length ? `${count_words(changed.length - handled.length, "reference waits", "references wait")} for the next run.` : "", not_checked > 0 ? `${count_words(not_checked, "reference was", "references were")} not compared: CODEX keeps no pointer to ${not_checked === 1 ? "its item" : "their items"}.` : ""];
    return { ...done(handled.length, applied, [], notes.filter(Boolean).join(" ")), changed_store: handled.length > 0 };
  },
};
