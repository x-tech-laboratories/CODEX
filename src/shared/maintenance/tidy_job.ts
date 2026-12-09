// The maintenance job that keeps the graph tidy: it proposes joining two entities of one kind that share a name, such
// as two devices made apart, for the user to accept or reject. Nothing is joined on a name alone.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, eq, inArray } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { parse_attributes, parse_sources, sources_json, title_key } from "../entries/records.ts";
import { entries, entry_links } from "../entries/schema.ts";
import { drizzle_of } from "../feature.ts";
import { entity_type } from "../graph/model.ts";
import { read_joins } from "../graph/records.ts";
import { type MaintenanceJob, count_words, done } from "./work.ts";
import { group_of } from "../entries/model.ts";

// ── Likely duplicates ────────────────────────────────────────────────────────

export const rule_same_name = "same_name";

type EntryRow = typeof entries.$inferSelect;

// The id every device gives the proposal to join two entities, so two devices make one.
export function same_name_link_id(first: string, second: string): string {
  const [low, high] = [first, second].sort();
  return `rule:${rule_same_name}:${low}>${high}`;
}

// Pairs of accepted entities of one kind sharing a name, not read as one already and with no same_as link between
// them in any state.
export function likely_duplicates(database: SqlDatabase): [EntryRow, EntryRow][] {
  const db = drizzle_of(database);
  const rows = db
    .select()
    .from(entries)
    .where(and(eq(entries.type, entity_type), eq(entries.status, "accepted"), eq(entries.retired_at, "")))
    .all();
  if (rows.length < 2) return [];
  const ids = rows.map((row) => row.id);
  const linked = new Set(
    db
      .select()
      .from(entry_links)
      .where(and(eq(entry_links.type, "same_as"), inArray(entry_links.from_id, ids), inArray(entry_links.to_id, ids)))
      .all()
      .flatMap((row) => [`${row.from_id}|${row.to_id}`, `${row.to_id}|${row.from_id}`]),
  );
  const joins = read_joins(database);
  const by_name = new Map<string, EntryRow[]>();
  for (const row of rows) {
    const attributes = group_of(parse_attributes(row.attributes), "entity");
    const others = Array.isArray(attributes.other_names) ? attributes.other_names.map(String) : [];
    for (const name of new Set([row.title, ...others].map(title_key).filter(Boolean))) {
      const key = `${String(attributes.kind ?? "")}|${name}`;
      by_name.set(key, [...(by_name.get(key) ?? []), row]);
    }
  }
  const pairs = new Map<string, [EntryRow, EntryRow]>();
  for (const group of by_name.values()) {
    for (let first = 0; first < group.length; first++) {
      for (let second = first + 1; second < group.length; second++) {
        const [a, b] = [group[first]!, group[second]!].sort((x, y) => x.id.localeCompare(y.id)) as [EntryRow, EntryRow];
        if (a.id === b.id || joins.rep_of(a.id) === joins.rep_of(b.id) || linked.has(`${a.id}|${b.id}`)) continue;
        pairs.set(`${a.id}|${b.id}`, [a, b]);
      }
    }
  }
  return [...pairs.values()];
}

// ── Job ──────────────────────────────────────────────────────────────────────

export const tidy_job: MaintenanceJob = {
  check: ({ database }) => ({ count: likely_duplicates(database).length }),
  async run({ database, budget, signal }) {
    let joined = 0;
    for (const [first, second] of likely_duplicates(database)) {
      if (joined >= budget.items_per_run || signal.aborted) break;
      drizzle_of(database)
        .insert(entry_links)
        .values({
          id: same_name_link_id(first.id, second.id),
          from_id: first.id,
          to_id: second.id,
          type: "same_as",
          label: "same name",
          status: "proposed",
          made_by: "rule",
          rule: rule_same_name,
          sources: sources_json(parse_sources(first.sources), parse_sources(second.sources)),
          recorded_at: new Date().toISOString(),
        })
        .onConflictDoNothing()
        .run();
      joined++;
    }
    const proposed = joined > 0 ? [`Proposed joining ${count_words(joined, "pair", "pairs")} of entities that share a name.`] : [];
    return { ...done(joined, [], proposed), changed_store: joined > 0 };
  },
};
