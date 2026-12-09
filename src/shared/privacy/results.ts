// How each offered call that can answer with other apps' text is screened before its engine reads it: which source
// each part came from, what a hosted engine may not be sent, and so whether reading it counts as outside content.

// ── Imports ──────────────────────────────────────────────────────────────────

import { inArray } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { feed_key, item_id_of, type Feed, type FoundItem } from "../collectors/collector.ts";
import type { Blueprint, BlueprintSummary } from "../blueprints/model.ts";
import type { Interest } from "../interests/model.ts";
import type { Binding, BindingTarget, ContextDetail, ContextSummary, KeptItem, MissingItem, RefreshReport, TreeShapeIssue, UnfiledTray } from "../contexts/model.ts";
import { contexts_feature } from "../contexts/store.ts";
import type { NodeItemsPage, NodePage } from "../contexts/nodes.ts";
import { items as items_table } from "../contexts/schema.ts";
import { parse_sources } from "../entries/records.ts";
import { entries as entries_table } from "../entries/schema.ts";
import { drizzle_of } from "../feature.ts";
import type { Entry, EntryDetail, EntryProposals } from "../entries/model.ts";
import type { GuidanceEntry, GuidanceOverview } from "../guidance/model.ts";
import type { SearchHit } from "../search/model.ts";
import { conversation_collector } from "../conversations/model.ts";
import { item_sources, merge_withheld, may_send, screen_entries, screen_sourced, type Screen, type Screened } from "./screen.ts";

// ── Screeners ────────────────────────────────────────────────────────────────

// A conversation item as a run may see it: its title, the user's words, without its latest exchange, which may carry
// what another run read.
function own_view<Entry extends { collector: string; snippet: string; detail: Record<string, string> }>(item: Entry): Entry {
  return item.collector === conversation_collector ? { ...item, snippet: "", detail: {} } : item;
}

type Screener = (database: SqlDatabase, screen: Screen, args: unknown[], value: unknown) => Screened<unknown>;

function feed_entry_key(collector: string, feed_id: string): string {
  return `feed:${feed_key(collector, feed_id)}`;
}

// The sources each entry id carries, by id.
function entry_sources_map(database: SqlDatabase, ids: string[]): Map<string, string[]> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  return new Map(
    drizzle_of(database)
      .select({ id: entries_table.id, sources: entries_table.sources })
      .from(entries_table)
      .where(inArray(entries_table.id, unique))
      .all()
      .map((row) => [row.id, parse_sources(row.sources)]),
  );
}

// A context's items, followed feeds, source group and any sources the node itself carries are screened by source.
function screen_context(database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  const detail = value as ContextDetail;
  const own_sources = entry_sources_map(database, [detail.id]);
  const own = screen_sourced(screen, [detail], (each) => own_sources.get(each.id) ?? [], (each) => `entry:${each.id}`, () => "node");
  if (own.value.length === 0) return { ...own, value: { id: detail.id, withheld: true } };
  const items = screen_sourced(screen, detail.items.map(own_view), item_sources, (item) => item.id);
  const feeds = screen_entries(screen, detail.feeds, (feed) => feed.collector, (feed) => feed_entry_key(feed.collector, feed.feed_id), () => "followed feed");
  const seed = detail.seeded_from ? screen_entries(screen, [detail.seeded_from], (each) => each.collector, (each) => `group:${each.collector}:${each.group_id}`, () => "group") : null;
  const kept_ids = new Set(items.value.map((item) => item.id));
  const sources = new Set([...own.sources, ...items.sources, ...feeds.sources, ...(seed?.sources ?? [])]);
  return {
    value: { ...detail, items: items.value, feeds: feeds.value, seeded_from: seed?.value[0] ?? null, card_places: detail.card_places.filter((place) => kept_ids.has(place.id)) },
    sources,
    ...merge_withheld([own, items, feeds, ...(seed ? [seed] : [])]),
  };
}

// A page of child nodes: nodes carrying a source not marked for a hosted engine are withheld.
function screen_nodes_page(database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  const page = value as NodePage;
  const sources_by_id = entry_sources_map(database, [page.parent.id, ...page.nodes.map((node) => node.id)]);
  const parent_screened = screen_sourced(screen, [page.parent], (each) => sources_by_id.get(each.id) ?? [], (each) => `entry:${each.id}`, () => "node");
  const nodes = screen_sourced(screen, page.nodes, (node) => sources_by_id.get(node.id) ?? [], (node) => `entry:${node.id}`, () => "node");
  const parent = parent_screened.value.length > 0 ? page.parent : { id: page.parent.id, name: "(withheld)" };
  return { value: { ...page, parent, nodes: nodes.value }, sources: new Set([...parent_screened.sources, ...nodes.sources]), ...merge_withheld([parent_screened, nodes]) };
}

// The full context tree list: nodes carrying a non-sendable source are withheld from a hosted engine.
function screen_context_list(database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  const list = value as ContextSummary[];
  const sources_by_id = entry_sources_map(database, list.map((node) => node.id));
  return screen_sourced(screen, list, (node) => sources_by_id.get(node.id) ?? [], (node) => `entry:${node.id}`, () => "node");
}

// A node's path up to Global: any step carrying a non-sendable source has its name withheld.
function screen_node_path(database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  const path = value as { id: string; name: string; type: string }[];
  const sources_by_id = entry_sources_map(database, path.map((step) => step.id));
  const screened = screen_sourced(screen, path, (step) => sources_by_id.get(step.id) ?? [], (step) => `entry:${step.id}`, () => "node");
  const kept = new Set(screened.value.map((step) => step.id));
  return { ...screened, value: path.map((step) => (kept.has(step.id) ? step : { ...step, name: "(withheld)" })) };
}

// Screens one guidance entry by the sources of the underlying guidance entries holding its text.
function screen_one_guidance(sources_by_id: Map<string, string[]>, screen: Screen, entry: GuidanceEntry): Screened<GuidanceEntry> {
  const combined = [...new Set(entry.entry_ids.flatMap((id) => sources_by_id.get(id) ?? []))];
  const screened = screen_sourced(screen, [entry], () => combined, () => `guidance:${entry.target}:${entry.guidance_kind}`, () => "entry");
  return { ...screened, value: screened.value[0] ?? { ...entry, text: "", entry_ids: [] } };
}

function screen_guidance_entry(database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  const entry = value as GuidanceEntry;
  return screen_one_guidance(entry_sources_map(database, entry.entry_ids), screen, entry);
}

function screen_guidance_overview(database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  const overview = value as GuidanceOverview;
  const all_entries = [overview.global, ...overview.contexts, overview.linking, ...overview.plugins, ...overview.conventions];
  const sources_by_id = entry_sources_map(database, all_entries.flatMap((each) => each.entry_ids));
  const parts: Screened<GuidanceEntry>[] = [];
  const one = (entry: GuidanceEntry): GuidanceEntry => {
    const res = screen_one_guidance(sources_by_id, screen, entry);
    parts.push(res);
    return res.value;
  };
  const next: GuidanceOverview = {
    global: one(overview.global),
    contexts: overview.contexts.map(one),
    linking: one(overview.linking),
    plugins: overview.plugins.map(one),
    conventions: overview.conventions.map(one),
    workflows: overview.workflows,
  };
  const sources = new Set(parts.flatMap((part) => [...part.sources]));
  return { value: next, sources, ...merge_withheld(parts) };
}

// A page of a node's items: each item comes from its app, and a hosted engine is not sent those it may not see; the
// total stays, so the pages still add up.
function screen_node_items(database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  const page = value as NodeItemsPage;
  // A finding or a blueprint carries what it was written from in its detail, as get_context's items do.
  const kept = new Map(page.items.length > 0 ? drizzle_of(database).select({ id: items_table.id, collector: items_table.collector, detail: items_table.detail }).from(items_table).where(inArray(items_table.id, page.items.map((item) => item.id))).all().map((row) => [row.id, row]) : []);
  const sources_of = (item: NodeItemsPage["items"][number]): string[] => {
    const row = kept.get(item.id);
    if (!row) return [item.collector];
    let detail: Record<string, string> = {};
    try {
      detail = JSON.parse(row.detail) as Record<string, string>;
    } catch {
      detail = {};
    }
    return item_sources({ collector: row.collector, detail });
  };
  const items = screen_sourced(screen, page.items, sources_of, (item) => item.id);
  return { ...items, value: { ...page, items: items.value } };
}

// A conversation is found only by its title here, since its latest exchange is not the run's to see.
function screen_kept_items(_database: SqlDatabase, screen: Screen, args: unknown[], value: unknown): Screened<unknown> {
  const query = String(args[0] ?? "").trim().toLowerCase();
  const found = (value as KeptItem[]).filter((item) => item.collector !== conversation_collector || item.title.toLowerCase().includes(query));
  return screen_sourced(screen, found.map(own_view), item_sources, (item) => item.id);
}

// One item, or a note in its place saying it was withheld.
function screen_kept_item(_database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  const item = value as KeptItem;
  const screened = screen_sourced(screen, [own_view(item)], item_sources, (each) => each.id);
  return { ...screened, value: screened.value[0] ?? { id: item.id, withheld: true } };
}

// What one collector answered, all from the collector named in the call's first argument.
function from_collector<Entry>(kind: string, key_of: (collector: string, entry: Entry) => string): Screener {
  return (_database, screen, args, value) => {
    const collector = String(args[0] ?? "");
    return screen_entries(screen, value as Entry[], () => collector, (entry) => key_of(collector, entry), () => kind);
  };
}

// One item a collector read, or read whole, or a note in its place saying it was withheld.
function screen_source_item(database: SqlDatabase, screen: Screen, args: unknown[], value: unknown): Screened<unknown> {
  const item = value as FoundItem;
  const screened = from_collector<FoundItem>("item", (collector, each) => item_id_of(collector, each.source_id))(database, screen, args, [item]);
  return { ...screened, value: (screened.value as FoundItem[])[0] ?? { source_id: item.source_id, withheld: true } };
}

// The feeds of the group a context was made from, which come from that group's collector.
function screen_group_news(database: SqlDatabase, screen: Screen, args: unknown[], value: unknown): Screened<unknown> {
  const collector = contexts_feature.methods.get_context(database, String(args[0] ?? "")).seeded_from?.collector ?? "";
  return screen_entries(screen, value as Feed[], () => collector, (feed) => feed_entry_key(collector, feed.id), () => "feed");
}

// Each binding carries the label and sync problems its collector's app gave; one or a list, as the call answers.
function screen_bindings(_database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  const single = !Array.isArray(value);
  const list = (single ? [value] : value) as Binding[];
  const screened = screen_entries(screen, list, (binding) => binding.collector, (binding) => feed_entry_key(binding.collector, binding.external_id), () => "binding");
  if (!single) return screened;
  const binding = list[0]!;
  return { ...screened, value: screened.value[0] ?? { id: binding.id, withheld: true } };
}

// A refresh answers with counts, which are CODEX's own, and a line from each collector that could not answer, whose
// words may come from its app; a hosted engine is not sent the line of a source not marked for it.
function screen_report(_database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  const report = value as RefreshReport;
  const collector_of = (line: string): string => screen.collectors.find((collector) => line.startsWith(`${screen.label_of(collector)}:`)) ?? `problem:${line.split(":")[0]}`;
  const problems = screen_entries(screen, report.problems, collector_of, (line) => `problem:${line}`, () => "problem line");
  return { ...problems, value: { ...report, problems: problems.value } };
}

// Each hit carries its sources: an item its collector, an answer what its run had read, the user's own words none.
function screen_hits(_database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  return screen_sourced(screen, value as SearchHit[], (hit) => hit.sources, (hit) => (hit.kind === "item" ? hit.id : `${hit.kind}:${hit.id}`), (hit) => hit.kind);
}

// A blueprint written during a run carries what that run had read until the user makes it theirs; an active one is
// the user's own and carries nothing.
function screen_blueprints(_database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  return screen_sourced(screen, value as BlueprintSummary[], (each) => each.sources, (each) => `blueprint:${each.id}`, () => "blueprint");
}

// One blueprint, or a note in its place, and each change proposed to it on its own sources.
function screen_blueprint(_database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  const blueprint = value as Blueprint;
  const own = screen_sourced(screen, [blueprint], (each) => each.sources, (each) => `blueprint:${each.id}`, () => "blueprint");
  if (own.value.length === 0) return { ...own, value: { id: blueprint.id, withheld: true } };
  const changes = screen_sourced(screen, blueprint.changes, (each) => each.sources, (each) => `blueprint_change:${each.id}`, () => "blueprint change");
  return { value: { ...blueprint, changes: changes.value }, sources: new Set([...own.sources, ...changes.sources]), ...merge_withheld([own, changes]) };
}

// The interests, each on the sources the run that proposed it had read; one the user added carries nothing.
function screen_interests(_database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  return screen_sourced(screen, value as Interest[], (each) => each.sources, (each) => `interest:${each.id}`, () => "interest");
}

// Entries, each withheld whole when a source it carries may not be sent; one with none is the user's own.
function screen_entry_list(_database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  return screen_sourced(screen, value as Entry[], (entry) => entry.sources, (entry) => `entry:${entry.id}`, () => "entry");
}

// One entry, or a note in its place, and each link when it or the entry at its other end carries a source that may not
// be sent; its references are part of it.
function screen_entry(_database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  const { entry, links, references } = value as EntryDetail;
  const own = screen_sourced(screen, [entry], (each) => each.sources, (each) => `entry:${each.id}`, () => "entry");
  if (own.value.length === 0) return { value: { entry: { id: entry.id, withheld: true }, links: [], references: [] }, sources: own.sources, ...merge_withheld([own]) };
  const kept = screen_sourced(screen, links, (link) => [...link.sources, ...link.other.sources], (link) => `entry_link:${link.id}`, () => "link");
  return { value: { entry, links: kept.value, references }, sources: new Set([...own.sources, ...kept.sources]), ...merge_withheld([own, kept]) };
}

// What waits among the entries: each entry on its own sources, each link on its own and its two ends'.
function screen_entry_proposals(_database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  const { entries, links, left } = value as EntryProposals;
  const kept_entries = screen_sourced(screen, entries, (entry) => entry.sources, (entry) => `entry:${entry.id}`, () => "entry");
  const kept_links = screen_sourced(screen, links, (link) => [...link.sources, ...link.from_entry.sources, ...link.to_entry.sources], (link) => `entry_link:${link.id}`, () => "link");
  return { value: { entries: kept_entries.value, links: kept_links.value, left }, sources: new Set([...kept_entries.sources, ...kept_links.sources]), ...merge_withheld([kept_entries, kept_links]) };
}

function screen_unfiled_tray(database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  const tray = value as UnfiledTray;
  const kept_items = screen_entries(screen, tray.items, (item) => item.collector, (item) => item.id, () => "item");
  const sources = entry_sources_map(database, tray.entries.map((entry) => entry.id));
  const kept_entries = screen_sourced(screen, tray.entries, (entry) => sources.get(entry.id) ?? [], (entry) => `entry:${entry.id}`, () => "entry");
  return {
    value: { items: kept_items.value, entries: kept_entries.value },
    sources: new Set([...kept_items.sources, ...kept_entries.sources]),
    ...merge_withheld([kept_items, kept_entries]),
  };
}

// Items gone from their apps, each on its own app as the tray's are.
function screen_missing_items(_database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  return screen_entries(screen, value as MissingItem[], (item) => item.collector, (item) => item.id, () => "item");
}

function screen_tree_shape(database: SqlDatabase, screen: Screen, _args: unknown[], value: unknown): Screened<unknown> {
  const issues = value as TreeShapeIssue[];
  const ids = issues.flatMap((issue) => [issue.node_id, issue.clone_parent_id ?? "", issue.home_parent_id ?? ""]);
  const sources = entry_sources_map(database, ids);
  return screen_sourced(
    screen,
    issues,
    (issue) => [...(sources.get(issue.node_id) ?? []), ...(issue.clone_parent_id ? sources.get(issue.clone_parent_id) ?? [] : []), ...(issue.home_parent_id ? sources.get(issue.home_parent_id) ?? [] : [])],
    (issue) => `node:${issue.node_id}`,
    () => "node",
  );
}

// Every offered call that can answer with other apps' text; a test holds this to the calls the policy says bring it.
export const result_screeners: Record<string, Screener> = {
  list_nodes: screen_nodes_page,
  get_node_path: screen_node_path,
  list_unfiled: screen_unfiled_tray,
  list_missing_items: screen_missing_items,
  get_tree_shape: screen_tree_shape,
  list_contexts: screen_context_list,
  get_context: screen_context,
  list_node_items: screen_node_items,
  list_guidance: screen_guidance_overview,
  get_guidance: screen_guidance_entry,
  search_kept_items: screen_kept_items,
  get_item: screen_kept_item,
  search_collector: from_collector<FoundItem>("item", (collector, item) => item_id_of(collector, item.source_id)),
  get_source_item: screen_source_item,
  get_source_content: screen_source_item,
  list_bindings: screen_bindings,
  list_binding_targets: from_collector<BindingTarget>("binding target", (collector, target) => feed_entry_key(collector, target.id)),
  list_feed_group_news: screen_group_news,
  refresh_items: screen_report,
  add_binding: screen_bindings,
  update_bindings: screen_bindings,
  search_index: screen_hits,
  list_blueprints: screen_blueprints,
  get_blueprint: screen_blueprint,
  list_interests: screen_interests,
  list_entries: screen_entry_list,
  search_entries: screen_entry_list,
  get_entry: screen_entry,
  list_entry_proposals: screen_entry_proposals,
};

// The answer as the engine may read it. A call with no screener is held back whole from a hosted engine unless every
// source may be sent to it, and always counts as outside content.
export function screen_result(database: SqlDatabase, screen: Screen, method: string, args: unknown[], value: unknown): Screened<unknown> {
  const screener = result_screeners[method];
  if (screener) return screener(database, screen, args, value);
  const unknown_source = `call:${method}`;
  if (!may_send(screen, unknown_source)) return { value: `${method} answered, but its answer was withheld from this hosted engine.`, sources: new Set(), withheld: new Map() };
  return { value, sources: new Set([unknown_source]), withheld: new Map() };
}
