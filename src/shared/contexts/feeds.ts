// What the collectors say: searching and reading their apps, the bindings that pull their groups into nodes, and the
// refresh that asks each collector what became of its items.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, eq, ne } from "@x-tech-laboratories/x-app/drizzle";
import { in_transaction, type SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { feed_key, item_id_of, type CollectorSummary, type FoundItem, type ReadItem } from "../collectors/collector.ts";
import { open_plugin_host } from "../collectors/host.ts";
import { drizzle_of } from "../feature.ts";
import { emit_app_event } from "../events.ts";
import { pulls, scope_of, type BindingReport, type RefreshReport } from "./model.ts";
import { binding_runs, context_feeds, filed_items, items } from "./schema.ts";
import { feeds_of, holders_of, keep_item, now, sync_item_parent, unsync_item_parent } from "./records.ts";

// ── Collectors ───────────────────────────────────────────────────────────────

export async function running_collectors(database: SqlDatabase) {
  return (await open_plugin_host(database)).providers("collector");
}

export async function collector_of(database: SqlDatabase, id: string) {
  const found = (await running_collectors(database)).find((provided) => provided.id === id);
  if (!found) throw new Error(`The ${id} collector is not running; turn its plugin on under Settings → Plugins.`);
  return found.value;
}

export async function list_collectors(database: SqlDatabase): Promise<CollectorSummary[]> {
  return (await running_collectors(database)).map(({ id, plugin_id, value }) => ({
    id,
    plugin_id,
    label: value.label,
    kinds: value.kinds,
    can_search: value.search !== undefined,
    can_refresh: value.resolve !== undefined,
    can_follow: value.feeds !== undefined,
    can_place: value.containers !== undefined,
    single_home: value.containers?.single_home ?? true,
    manual_fields: value.manual?.fields ?? [],
    pushed_from: value.pushed_from ?? "",
  }));
}

// What the collector finds for the text, each with the contexts that already hold it.
export async function search_collector(database: SqlDatabase, collector: string, query: string): Promise<(FoundItem & { kept_in: string[] })[]> {
  const source = await collector_of(database, collector);
  if (!source.search) throw new Error(`The ${source.label} collector cannot search; its items are sent to CODEX from elsewhere.`);
  const found = await source.search(query);
  const holders = holders_of(database, found.map((item) => item_id_of(collector, item.source_id)));
  return found.map((item) => ({ ...item, kept_in: (holders.get(item_id_of(collector, item.source_id)) ?? []).map((holder) => holder.id) }));
}

// What the collector says now of one item in its app, by its id there, with the contexts that already hold it.
export async function get_source_item(database: SqlDatabase, collector: string, source_id: string): Promise<FoundItem & { kept_in: string[] }> {
  const source = await collector_of(database, collector);
  if (!source.resolve) throw new Error(`The ${source.label} collector cannot read one item; search it with search_collector.`);
  const id = source_id.trim();
  const found = (await source.resolve([id]))[id];
  if (!found) throw new Error(`${source.label} has no item ${id}.`);
  const holders = holders_of(database, [item_id_of(collector, found.source_id)]);
  return { ...found, kept_in: (holders.get(item_id_of(collector, found.source_id)) ?? []).map((holder) => holder.id) };
}

// One item's whole current content and attributes, read live from its app and never kept, with the contexts holding it.
export async function get_source_content(database: SqlDatabase, collector: string, source_id: string): Promise<ReadItem & { kept_in: string[] }> {
  const source = await collector_of(database, collector);
  if (!source.read) throw new Error(`The ${source.label} collector cannot read an item's content; read what it says of one with get_source_item.`);
  const id = source_id.trim();
  const found = await source.read(id);
  if (!found) throw new Error(`${source.label} has no item ${id}.`);
  const holders = holders_of(database, [item_id_of(collector, found.source_id)]);
  return { ...found, kept_in: (holders.get(item_id_of(collector, found.source_id)) ?? []).map((holder) => holder.id) };
}

// ── Feeds ──────────────────────────────────────────────────────────────────

export type Collectors = Awaited<ReturnType<typeof running_collectors>>;

export function empty_binding_report(): BindingReport {
  return { joined: 0, left: 0, placed: 0, problems: [] };
}

// Keeps how a binding's sync went on this device: failed when it could not run, partial when it ran with problems.
export function record_binding_run(database: SqlDatabase, context_id: string, collector: string, feed_id: string, report: BindingReport, error = ""): void {
  const status = error ? "failed" : report.problems.length > 0 ? "partial" : "ok";
  const values = { context_id, collector, feed_id, synced_at: now(), status, error, report: JSON.stringify(report) };
  drizzle_of(database)
    .insert(binding_runs)
    .values(values)
    .onConflictDoUpdate({ target: [binding_runs.context_id, binding_runs.collector, binding_runs.feed_id], set: values })
    .run();
}

// Brings each binding that pulls into the node in step: items now in its group join, and items it brought that are in
// none of them now leave, unless the user has since made them their own. Only the bindings named in only, when given.
export async function sync_feeds(database: SqlDatabase, context_id: string, collectors: Collectors, report: RefreshReport, only?: ReadonlySet<string>): Promise<Map<string, BindingReport>> {
  const followed = feeds_of(database, context_id).filter((feed) => pulls(feed.direction) && (!only || only.has(feed_key(feed.collector, feed.feed_id))));
  const wanted = new Map<string, { collector: string; item: FoundItem; via: string }>();
  const answered = new Set<string>();
  const reports = new Map<string, BindingReport>();
  const failed = new Map<string, string>();
  for (const feed of followed) {
    const key = feed_key(feed.collector, feed.feed_id);
    reports.set(key, empty_binding_report());
    const source = collectors.find((provided) => provided.id === feed.collector)?.value;
    if (!source?.feeds) {
      const problem = `the ${feed.collector} collector is off or cannot pull.`;
      report.problems.push(`${feed.label}: ${problem}`);
      failed.set(key, problem);
      continue;
    }
    try {
      for (const item of await source.feeds.items(feed.feed_id)) {
        const id = item_id_of(feed.collector, item.source_id);
        if (!wanted.has(id)) wanted.set(id, { collector: feed.collector, item, via: key });
      }
      answered.add(key);
    } catch (error) {
      report.problems.push(`${feed.label}: ${(error as Error).message}`);
      failed.set(key, (error as Error).message);
    }
  }
  const appeared: { collector: string; item_id: string }[] = [];
  in_transaction(database, () => {
    const db = drizzle_of(database);
    const held = new Map(db.select().from(filed_items).where(eq(filed_items.node_id, context_id)).all().map((row) => [row.item_id, row]));
    for (const [id, { collector, item, via }] of wanted) {
      keep_item(database, collector, item);
      if (held.has(id)) continue;
      db.insert(filed_items).values({ node_id: context_id, item_id: id, note: "", added_at: now(), via }).run();
      sync_item_parent(database, id, context_id, "", via);
      report.joined++;
      reports.get(via)!.joined++;
      appeared.push({ collector, item_id: id });
    }
    // A binding that could not answer keeps what it brought until it can.
    for (const row of held.values()) {
      if (!row.via || !answered.has(row.via) || wanted.has(row.item_id)) continue;
      db.delete(filed_items).where(and(eq(filed_items.node_id, context_id), eq(filed_items.item_id, row.item_id))).run();
      unsync_item_parent(database, row.item_id, context_id);
      report.left++;
      reports.get(row.via)!.left++;
    }
    for (const feed of followed) {
      const key = feed_key(feed.collector, feed.feed_id);
      record_binding_run(database, context_id, feed.collector, feed.feed_id, reports.get(key)!, failed.get(key) ?? "");
    }
  });
  for (const { collector, item_id } of appeared) {
    emit_app_event(database, { source: "source_app", event: "item_appeared", collector, node_id: context_id, ref_id: item_id });
  }
  return reports;
}

export function empty_report(): RefreshReport {
  return { checked: 0, updated: 0, missing: 0, joined: 0, left: 0, problems: [] };
}

// Brings followed feeds in step, then asks each collector what became of its items, in one context or everywhere: new
// titles and states are kept, and an item its app no longer has is marked missing rather than dropped.
export async function refresh_items(database: SqlDatabase, given_context: string | null = null): Promise<RefreshReport> {
  const context_id = scope_of(given_context);
  const db = drizzle_of(database);
  const report = empty_report();
  const collectors = await running_collectors(database);
  const following = context_id === null ? [...new Set(db.select({ id: context_feeds.context_id }).from(context_feeds).where(ne(context_feeds.direction, "push")).all().map((row) => row.id))] : [context_id];
  for (const id of following) await sync_feeds(database, id, collectors, report);
  const rows =
    context_id === null
      ? db.select().from(items).all()
      : db.select({ item: items }).from(items).innerJoin(filed_items, eq(filed_items.item_id, items.id)).where(eq(filed_items.node_id, context_id)).all().map((row) => row.item);
  for (const { id, value } of collectors) {
    const resolve = value.resolve;
    const own = rows.filter((row) => row.collector === id);
    if (!resolve || own.length === 0) continue;
    let answers: Record<string, FoundItem>;
    try {
      answers = await resolve(own.map((row) => row.source_id));
    } catch (error) {
      report.problems.push(`${value.label}: ${(error as Error).message}`);
      continue;
    }
    const events: { event: "item_changed" | "item_missing"; item_id: string }[] = [];
    in_transaction(database, () => {
      for (const row of own) {
        report.checked++;
        const answer = answers[row.source_id];
        if (!answer) {
          if (row.status !== "missing") {
            report.missing++;
            events.push({ event: "item_missing", item_id: row.id });
          }
          db.update(items).set({ status: "missing", seen_at: now() }).where(eq(items.id, row.id)).run();
          continue;
        }
        const was = JSON.stringify([row.title, row.snippet, row.uri, row.status, row.kind]);
        keep_item(database, id, answer);
        if (was !== JSON.stringify([answer.title.trim(), answer.snippet ?? "", answer.uri ?? "", answer.status ?? "", answer.kind])) {
          report.updated++;
          events.push({ event: "item_changed", item_id: row.id });
        }
      }
    });
    for (const each of events) {
      const filing = db.select({ node_id: filed_items.node_id }).from(filed_items).where(eq(filed_items.item_id, each.item_id)).get();
      emit_app_event(database, { source: "source_app", event: each.event, collector: id, node_id: filing?.node_id ?? context_id ?? undefined, ref_id: each.item_id });
    }
  }
  return report;
}
