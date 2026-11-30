// The maintenance jobs that keep the graph: links from rules, similar items and tidying.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, eq, inArray, ne } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { items } from "../contexts/schema.ts";
import { contexts } from "../contexts/tree.ts";
import { add_conversation_record, has_conversation, rename_conversation_record } from "../conversations/records.ts";
import { maintenance_conversation_id } from "../jobs/model.ts";
import { drizzle_of } from "../feature.ts";
import { node_key, parse_node_key } from "../graph/model.ts";
import { from_key, is_open, name_key, now as graph_now, parse_names, read_joins, to_key, type LinkRow } from "../graph/records.ts";
import { rule_link_id, run_rules } from "../graph/rules.ts";
import { graph_entities, graph_links } from "../graph/schema.ts";
import { propose_similar } from "../graph/similarity.ts";
import { insert_link } from "../graph/writing.ts";
import { decide, level_of } from "../policy/policy.ts";
import { add_proposal, list_proposals_of } from "../policy/proposals.ts";
import { count_changed, drop_changed, peek_changed } from "../search/index_tables.ts";
import { find_embedder } from "../search/embedding.ts";
import { type MaintenanceJob, count_words, done } from "./work.ts";

// ── 3. Rules ─────────────────────────────────────────────────────────────────

function open_rule_links(database: SqlDatabase): Set<string> {
  const at = graph_now();
  return new Set(
    drizzle_of(database)
      .select({ id: graph_links.id, valid_until: graph_links.valid_until })
      .from(graph_links)
      .where(and(eq(graph_links.made_by, "rule"), ne(graph_links.status, "rejected")))
      .all()
      .filter((row) => is_open(row, at))
      .map((row) => row.id),
  );
}

export const rules_job: MaintenanceJob = {
  check: ({ index }) => ({ count: count_changed(index, "rules") }),
  async run({ database, index, budget }) {
    const keys = peek_changed(index, "rules", budget.items_per_run);
    const before = open_rule_links(database);
    const wrote = run_rules(database, index, { written: keys, all: false, embedded: [], embedder: null });
    drop_changed(index, "rules", keys);
    const after = open_rule_links(database);
    const made = [...after].filter((id) => !before.has(id)).length;
    const ended = [...before].filter((id) => !after.has(id)).length;
    const applied = [made > 0 ? `The rules made ${count_words(made, "link", "links")}.` : "", ended > 0 ? `The rules ended ${count_words(ended, "link", "links")} no longer found.` : ""].filter(Boolean);
    const left = count_changed(index, "rules");
    return { ...done(keys.length, applied, [], left > 0 ? `${count_words(left, "document waits", "documents wait")} for the next run.` : ""), changed_store: wrote };
  },
};

// ── 4. Similarity ────────────────────────────────────────────────────────────

function proposed_similar_count(database: SqlDatabase): number {
  return drizzle_of(database).select({ id: graph_links.id }).from(graph_links).where(and(eq(graph_links.made_by, "similarity"), eq(graph_links.status, "proposed"))).all().length;
}

export const similarity_job: MaintenanceJob = {
  async check({ database, index }) {
    const waiting = count_changed(index, "similarity");
    if (waiting === 0) return { count: 0 };
    const { found } = await find_embedder(database);
    if (!found) return { count: 0, reason: "No embedder is chosen under Settings → Index, so there are no meanings to compare." };
    return { count: waiting };
  },
  async run({ database, index, budget }) {
    const { found } = await find_embedder(database);
    const keys = peek_changed(index, "similarity", budget.items_per_run);
    const before = proposed_similar_count(database);
    const wrote = found ? propose_similar(database, index, { written: [], all: false, embedded: keys, embedder: { id: found.id, model: found.embedder.model() } }) : false;
    drop_changed(index, "similarity", keys);
    const made = Math.max(0, proposed_similar_count(database) - before);
    const left = count_changed(index, "similarity");
    return { ...done(keys.length, [], made > 0 ? [`Proposed ${count_words(made, "link", "links")} between similar items.`] : [], left > 0 ? `${count_words(left, "item waits", "items wait")} for the next run.` : ""), changed_store: wrote };
  },
};

// ── 5. Tidy ──────────────────────────────────────────────────────────────────

export const rule_same_name = "same_name";

// What a node is called, for a plain summary.
export function label_of(database: SqlDatabase, key: string): string {
  const parsed = parse_node_key(key);
  if (!parsed) return key;
  const db = drizzle_of(database);
  if (parsed.kind === "item") return db.select({ title: items.title }).from(items).where(eq(items.id, parsed.id)).get()?.title ?? key;
  if (parsed.kind === "context") return db.select({ name: contexts.name }).from(contexts).where(eq(contexts.id, parsed.id)).get()?.name ?? key;
  return db.select({ name: graph_entities.name }).from(graph_entities).where(eq(graph_entities.id, parsed.id)).get()?.name ?? key;
}

// The open links, not rejected, that touch an item its app no longer has.
function links_to_missing(database: SqlDatabase): { link: LinkRow; missing: string }[] {
  const db = drizzle_of(database);
  const missing = new Set(db.select({ id: items.id }).from(items).where(eq(items.status, "missing")).all().map((row) => row.id));
  if (missing.size === 0) return [];
  const at = graph_now();
  const found: { link: LinkRow; missing: string }[] = [];
  for (const link of db.select().from(graph_links).where(ne(graph_links.status, "rejected")).all()) {
    if (!is_open(link, at)) continue;
    const gone = [from_key(link), to_key(link)].find((key) => key.startsWith("item:") && missing.has(key.slice(5)));
    if (gone) found.push({ link, missing: gone });
  }
  return found;
}

// The links a proposal to end them already waits for, or that the user said no to, so neither is proposed again.
function ending_asked(database: SqlDatabase): Set<string> {
  return new Set(
    list_proposals_of(database, null)
      .filter((proposal) => proposal.method === "close_graph_link" && (proposal.status === "waiting" || proposal.status === "rejected"))
      .map((proposal) => String(proposal.arguments.id ?? "")),
  );
}

// Pairs of entities of one kind sharing a name, not read as one already and with no same_as link between them in any state.
function likely_duplicates(database: SqlDatabase): [typeof graph_entities.$inferSelect, typeof graph_entities.$inferSelect][] {
  const rows = drizzle_of(database).select().from(graph_entities).where(eq(graph_entities.status, "accepted")).all();
  const joins = read_joins(database);
  const linked = new Set(
    drizzle_of(database)
      .select()
      .from(graph_links)
      .where(and(eq(graph_links.type, "same_as"), eq(graph_links.from_kind, "entity"), eq(graph_links.to_kind, "entity")))
      .all()
      .flatMap((row) => [`${row.from_id}|${row.to_id}`, `${row.to_id}|${row.from_id}`]),
  );
  const by_name = new Map<string, (typeof rows)[number][]>();
  for (const row of rows) {
    for (const name of new Set([row.name, ...parse_names(row.alt_names)].map(name_key).filter(Boolean))) {
      const key = `${row.kind}|${name}`;
      by_name.set(key, [...(by_name.get(key) ?? []), row]);
    }
  }
  const pairs = new Map<string, [(typeof rows)[number], (typeof rows)[number]]>();
  for (const group of by_name.values()) {
    for (let first = 0; first < group.length; first++) {
      for (let second = first + 1; second < group.length; second++) {
        const [a, b] = [group[first]!, group[second]!].sort((x, y) => x.id.localeCompare(y.id)) as [(typeof rows)[number], (typeof rows)[number]];
        if (a.id === b.id || joins.rep_of(a.id) === joins.rep_of(b.id) || linked.has(`${a.id}|${b.id}`)) continue;
        pairs.set(`${a.id}|${b.id}`, [a, b]);
      }
    }
  }
  return [...pairs.values()];
}

function link_words(database: SqlDatabase, link: LinkRow): string {
  return `${label_of(database, from_key(link))} ${link.type.replace("_", " ")}${link.label ? ` (${link.label})` : ""} ${label_of(database, to_key(link))}`;
}

function sources_of_ends(database: SqlDatabase, link: LinkRow): string[] {
  const ids = [from_key(link), to_key(link)].filter((key) => key.startsWith("item:")).map((key) => key.slice(5));
  if (ids.length === 0) return [];
  return [...new Set(drizzle_of(database).select({ collector: items.collector }).from(items).where(inArray(items.id, ids)).all().map((row) => row.collector))].sort();
}

// The conversation background maintenance's proposals are kept in, in Global, made the first time one is needed;
// approving or rejecting one is recorded there.
export function maintenance_conversation(database: SqlDatabase): string {
  if (!has_conversation(database, maintenance_conversation_id)) {
    add_conversation_record(database, null, maintenance_conversation_id);
    rename_conversation_record(database, maintenance_conversation_id, "Background maintenance");
  }
  return maintenance_conversation_id;
}

export const tidy_job: MaintenanceJob = {
  check({ database }) {
    const asked = ending_asked(database);
    const to_end = links_to_missing(database).filter(({ link }) => !asked.has(link.id));
    return { count: to_end.length + likely_duplicates(database).length };
  },
  async run({ database, budget, signal }) {
    const asked = ending_asked(database);
    let left = budget.items_per_run;
    let ended = 0;
    let asking = 0;
    let handled = 0;
    const applied: string[] = [];
    const proposed: string[] = [];
    const notes: string[] = [];
    const at = graph_now();
    const level = level_of(database, "close_graph_link");
    const decision = decide(level, "background", false);
    for (const { link, missing } of links_to_missing(database)) {
      if (left <= 0 || signal.aborted) break;
      if (asked.has(link.id)) continue;
      left--;
      handled++;
      const words = link_words(database, link);
      // A link a rule or similarity made is CODEX's own, rebuilt from the items, so it ends like a rule's link no longer found.
      if (link.made_by === "rule" || link.made_by === "similarity" || decision.action === "run") {
        drizzle_of(database).update(graph_links).set({ valid_until: at }).where(eq(graph_links.id, link.id)).run();
        ended++;
        if (link.made_by !== "rule" && link.made_by !== "similarity") applied.push(`Ended the link “${words}”, since ${label_of(database, missing)} is gone from its app.`);
        continue;
      }
      if (decision.action === "refuse") {
        notes.push(`Left ${count_words(1, "link", "links")} to an item gone from its app, since ending links is restricted.`);
        continue;
      }
      const summary = `End the link “${words}”, since ${label_of(database, missing)} is gone from its app.`;
      add_proposal(database, { conversation_id: maintenance_conversation(database), method: "close_graph_link", arguments: { id: link.id }, summary, reason: "level", sources: sources_of_ends(database, link) });
      proposed.push(summary);
      asking++;
    }
    if (ended > applied.length) applied.unshift(`Ended ${count_words(ended - applied.length, "link", "links")} CODEX had made to items gone from their apps.`);
    let joined = 0;
    for (const [first, second] of likely_duplicates(database)) {
      if (left <= 0 || signal.aborted) break;
      left--;
      handled++;
      insert_link(database, {
        id: rule_link_id(rule_same_name, node_key("entity", first.id), node_key("entity", second.id)),
        from: node_key("entity", first.id),
        to: node_key("entity", second.id),
        type: "same_as",
        label: "same name",
        status: "proposed",
        made_by: "rule",
        rule: rule_same_name,
        sources: [...parse_names(first.sources), ...parse_names(second.sources)],
      });
      joined++;
    }
    if (joined > 0) proposed.push(`Proposed joining ${count_words(joined, "pair", "pairs")} of entities that share a name.`);
    // A run that proposed in the maintenance conversation names it, which marks it as a background job's, not one the user talks in.
    const proposed_in = asking > 0 ? { conversation_id: maintenance_conversation_id } : {};
    return { ...done(handled, applied, proposed, [...new Set(notes)].join(" ")), changed_store: handled > 0, ...proposed_in };
  },
};
