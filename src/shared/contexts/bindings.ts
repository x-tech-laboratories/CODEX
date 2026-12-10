// Bindings: a node tied to a group or container in another app, pulling its items in, pushing the node's out, or both,
// with how each last synced on this device. Pushing is the containers feature's, which places items in other apps.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, asc, eq, inArray, sql } from "@x-tech-laboratories/x-app/drizzle";
import { in_transaction, type SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { feed_key, type Feed } from "../collectors/collector.ts";
import { drizzle_of } from "../feature.ts";
import { collector_of, empty_report, running_collectors, sync_feeds } from "./feeds.ts";
import {
  as_direction,
  binding_directions,
  binding_id,
  parse_binding_id,
  pulls,
  pushes,
  type Binding,
  type BindingDirection,
  type BindingPatch,
  type BindingReport,
  type BindingStatus,
  type BindingTarget,
} from "./model.ts";
import { add_context, context_row, now, seed_of, set_seed, subtree_of } from "./records.ts";
import { set_place, unfile_item_node } from "../entries/writing.ts";
import { binding_runs, context_feeds } from "./schema.ts";
import { tree_nodes } from "./tree.ts";
import { item_places } from "../entries/records.ts";

// ── Reading ──────────────────────────────────────────────────────────────────

function parsed_report(raw: string | null): BindingReport {
  try {
    const value = JSON.parse(raw ?? "{}") as Partial<BindingReport>;
    return {
      joined: Number(value.joined ?? 0),
      left: Number(value.left ?? 0),
      placed: Number(value.placed ?? 0),
      problems: Array.isArray(value.problems) ? value.problems.map(String) : [],
    };
  } catch {
    return { joined: 0, left: 0, placed: 0, problems: [] };
  }
}

// Every binding, or those of one node or one collector, with its node, how many items it brought and its last sync.
export function list_bindings(database: SqlDatabase, node_id: string | null = null, collector: string | null = null): Binding[] {
  const filed_items = item_places(database);
  const db = drizzle_of(database);
  const filters = [node_id ? eq(context_feeds.context_id, node_id) : undefined, collector ? eq(context_feeds.collector, collector) : undefined].filter((each) => each !== undefined);
  const rows = db
    .select({ feed: context_feeds, run: binding_runs, node_name: tree_nodes.name, node_type: tree_nodes.type })
    .from(context_feeds)
    .leftJoin(
      binding_runs,
      and(eq(binding_runs.context_id, context_feeds.context_id), eq(binding_runs.collector, context_feeds.collector), eq(binding_runs.feed_id, context_feeds.feed_id)),
    )
    .leftJoin(tree_nodes, eq(tree_nodes.id, context_feeds.context_id))
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(asc(tree_nodes.name), asc(context_feeds.collector), asc(context_feeds.label))
    .all();
  const counts = new Map(
    db
      .select({ node_id: filed_items.node_id, via: filed_items.via, count: sql<number>`count(*)` })
      .from(filed_items)
      .where(sql`${filed_items.via} <> ''`)
      .groupBy(filed_items.node_id, filed_items.via)
      .all()
      .map((row) => [`${row.node_id}\n${row.via}`, Number(row.count)]),
  );
  return rows.map(({ feed, run, node_name, node_type }) => ({
    id: binding_id(feed.context_id, feed.collector, feed.feed_id),
    node_id: feed.context_id,
    node_name: node_name ?? feed.context_id,
    node_type: node_type ?? "",
    collector: feed.collector,
    external_id: feed.feed_id,
    label: feed.label,
    direction: as_direction(feed.direction),
    added_at: feed.added_at,
    last_sync_at: run?.synced_at ?? "",
    last_status: (run?.status ?? "") as BindingStatus,
    last_error: run?.error ?? "",
    last_report: parsed_report(run?.report ?? null),
    items: counts.get(`${feed.context_id}\n${feed_key(feed.collector, feed.feed_id)}`) ?? 0,
  }));
}

export function get_binding(database: SqlDatabase, id: string): Binding {
  const { node_id, collector, external_id } = parse_binding_id(id);
  const found = list_bindings(database, node_id, collector).find((binding) => binding.external_id === external_id);
  if (!found) throw new Error(`There is no binding ${id}; list_bindings gives the ones there are.`);
  return found;
}

// What a node can bind to in one collector's app: the groups it can pull from and the containers it can place in, as one list.
export async function list_binding_targets(database: SqlDatabase, collector: string): Promise<BindingTarget[]> {
  const source = await collector_of(database, collector);
  if (!source.feeds && !source.containers) throw new Error(`The ${source.label} collector has nothing to bind to.`);
  const targets = new Map<string, BindingTarget>();
  for (const feed of (await source.feeds?.list()) ?? []) {
    targets.set(feed.id, { id: feed.id, label: feed.label, kind: feed.kind, ...(feed.group ? { group: feed.group } : {}), can_pull: true, can_push: source.containers !== undefined });
  }
  for (const container of (await source.containers?.list?.()) ?? []) {
    const known = targets.get(container.id);
    targets.set(container.id, known ? { ...known, can_push: true } : { id: container.id, label: container.label, kind: container.kind, can_pull: source.feeds !== undefined, can_push: true });
  }
  return [...targets.values()];
}

// ── Writing ──────────────────────────────────────────────────────────────────

function checked_direction(direction: string): BindingDirection {
  if (!(binding_directions as readonly string[]).includes(direction)) throw new Error(`A binding's direction is "pull", "push" or "both", not "${direction}".`);
  return direction as BindingDirection;
}

async function check_collector_can(database: SqlDatabase, collector: string, direction: BindingDirection): Promise<void> {
  const source = await collector_of(database, collector);
  if (pulls(direction) && !source.feeds) throw new Error(`${source.label} has nothing to pull from; bind it with direction "push".`);
  if (pushes(direction) && !source.containers) throw new Error(`${source.label} cannot place items; bind it with direction "pull".`);
}

// What a binding brought leaves the node, or, with keep, stays as filed by hand.
function release_items(database: SqlDatabase, node_id: string, via: string, keep: boolean): void {
  const filed_items = item_places(database);
  const db = drizzle_of(database);
  const leaving = db.select({ item_id: filed_items.item_id }).from(filed_items).where(and(eq(filed_items.node_id, node_id), eq(filed_items.via, via))).all();
  for (const row of leaving) {
    if (keep) set_place(database, row.item_id, node_id, { via: "" });
    else unfile_item_node(database, row.item_id, node_id);
  }
}

function clear_run(database: SqlDatabase, node_id: string, collector: string, external_id: string): void {
  drizzle_of(database)
    .delete(binding_runs)
    .where(and(eq(binding_runs.context_id, node_id), eq(binding_runs.collector, collector), eq(binding_runs.feed_id, external_id)))
    .run();
}

// Pulls what the bindings named bring into their nodes now, and keeps how each went.
export async function pull_bindings(database: SqlDatabase, ids: string[]): Promise<Map<string, BindingReport>> {
  const collectors = await running_collectors(database);
  const by_node = new Map<string, Map<string, string>>();
  for (const id of ids) {
    const { node_id, collector, external_id } = parse_binding_id(id);
    by_node.set(node_id, (by_node.get(node_id) ?? new Map()).set(feed_key(collector, external_id), id));
  }
  const reports = new Map<string, BindingReport>();
  for (const [node_id, keys] of by_node) {
    for (const [key, report] of await sync_feeds(database, node_id, collectors, empty_report(), new Set(keys.keys()))) reports.set(keys.get(key)!, report);
  }
  return reports;
}

// Binds a node to a group or container in another app; one that pulls brings its items in straight away.
export async function add_binding(database: SqlDatabase, node_id: string, collector: string, external_id: string, label: string, direction: BindingDirection = "pull"): Promise<Binding> {
  context_row(database, node_id);
  const way = checked_direction(direction);
  const clean_collector = String(collector ?? "").trim();
  const clean_external = String(external_id ?? "").trim();
  if (!clean_collector || !clean_external) throw new Error("A binding needs a collector and the id of what it binds to.");
  await check_collector_can(database, clean_collector, way);
  const name = String(label ?? "").trim() || clean_external;
  drizzle_of(database)
    .insert(context_feeds)
    .values({ context_id: node_id, collector: clean_collector, feed_id: clean_external, label: name, added_at: now(), direction: way })
    .onConflictDoUpdate({ target: [context_feeds.context_id, context_feeds.collector, context_feeds.feed_id], set: { label: name, direction: way } })
    .run();
  const id = binding_id(node_id, clean_collector, clean_external);
  if (pulls(way)) await pull_bindings(database, [id]);
  return get_binding(database, id);
}

// Renames, turns or moves bindings. One that stops pulling, or moves to another node, lets what it brought leave,
// unless keep_items; one that moves and pulls brings its items into the new node straight away.
export async function update_bindings(database: SqlDatabase, ids: string[], patch: BindingPatch): Promise<Binding[]> {
  if (!Array.isArray(ids) || ids.length === 0) throw new Error("Name at least one binding to change.");
  const way = patch.direction === undefined ? undefined : checked_direction(patch.direction);
  if (patch.node_id !== undefined) context_row(database, patch.node_id);
  const current = ids.map((id) => get_binding(database, id));
  if (way) for (const collector of new Set(current.map((binding) => binding.collector))) await check_collector_can(database, collector, way);
  const to_pull: string[] = [];
  const result_ids: string[] = [];
  in_transaction(database, () => {
    const db = drizzle_of(database);
    for (const binding of current) {
      const direction = way ?? binding.direction;
      const label = patch.label !== undefined && patch.label.trim() ? patch.label.trim() : binding.label;
      const node_id = patch.node_id ?? binding.node_id;
      const via = feed_key(binding.collector, binding.external_id);
      const moving = node_id !== binding.node_id;
      if (pulls(binding.direction) && (moving || !pulls(direction))) release_items(database, binding.node_id, via, patch.keep_items === true);
      const match = and(eq(context_feeds.context_id, binding.node_id), eq(context_feeds.collector, binding.collector), eq(context_feeds.feed_id, binding.external_id));
      if (moving) {
        db.delete(context_feeds).where(match).run();
        clear_run(database, binding.node_id, binding.collector, binding.external_id);
        db.insert(context_feeds)
          .values({ context_id: node_id, collector: binding.collector, feed_id: binding.external_id, label, added_at: binding.added_at, direction })
          .onConflictDoUpdate({ target: [context_feeds.context_id, context_feeds.collector, context_feeds.feed_id], set: { label, direction } })
          .run();
      } else {
        db.update(context_feeds).set({ label, direction }).where(match).run();
      }
      const id = binding_id(node_id, binding.collector, binding.external_id);
      result_ids.push(id);
      if (pulls(direction) && (moving || !pulls(binding.direction))) to_pull.push(id);
    }
  });
  if (to_pull.length > 0) await pull_bindings(database, to_pull);
  return result_ids.map((id) => get_binding(database, id));
}

// Removes bindings; what each brought leaves its node, unless keep_items, when it stays as filed by hand.
export function remove_bindings(database: SqlDatabase, ids: string[], keep_items = false): void {
  if (!Array.isArray(ids) || ids.length === 0) throw new Error("Name at least one binding to remove.");
  const current = ids.map((id) => get_binding(database, id));
  in_transaction(database, () => {
    const db = drizzle_of(database);
    for (const binding of current) {
      release_items(database, binding.node_id, feed_key(binding.collector, binding.external_id), keep_items === true);
      db.delete(context_feeds)
        .where(and(eq(context_feeds.context_id, binding.node_id), eq(context_feeds.collector, binding.collector), eq(context_feeds.feed_id, binding.external_id)))
        .run();
      clear_run(database, binding.node_id, binding.collector, binding.external_id);
    }
  });
}

// ── Groups ───────────────────────────────────────────────────────────────────

async function feeds_in(database: SqlDatabase, collector: string): Promise<Feed[]> {
  const source = await collector_of(database, collector);
  if (!source.feeds) throw new Error(`The ${source.label} collector has nothing to pull from.`);
  return source.feeds.list();
}

// Makes a note for each feed, named for it and bound to pull it, under the parent given; gives back their ids.
export async function add_contexts_from_feeds(database: SqlDatabase, collector: string, feeds: { id: string; label: string }[], parent_id: string | null = null): Promise<string[]> {
  if (feeds.length === 0) throw new Error("Pick at least one to pull from.");
  const ids: string[] = [];
  for (const feed of feeds) {
    const id = add_context(database, feed.label, parent_id);
    await add_binding(database, id, collector, feed.id, feed.label, "pull");
    ids.push(id);
  }
  return ids;
}

// The feeds of a group worth a note each: a feed inside another of the group, such as a tag under another, is left
// out, since the outer one's note already holds what it does.
function outer_feeds_of(feeds: Feed[], group_id: string): Feed[] {
  const in_group = feeds.filter((feed) => feed.group?.id === group_id);
  return in_group.filter((feed) => !in_group.some((other) => other !== feed && feed.label.startsWith(`${other.label}/`)));
}

// Makes a note named for a group in another app, such as an X-Tasks filter group, with a note inside it for each of
// the group's feeds, bound to pull it; remembers the group so feeds added to it later are offered. Gives back the new
// note's id.
export async function add_contexts_from_feed_group(database: SqlDatabase, collector: string, group_id: string, parent_id: string | null = null): Promise<string> {
  const feeds = outer_feeds_of(await feeds_in(database, collector), group_id);
  const group = feeds[0]?.group;
  if (!group) throw new Error("That group has nothing to pull from.");
  const id = add_context(database, group.label, parent_id);
  set_seed(database, id, { collector, group_id, label: group.label, added_at: now() });
  await add_contexts_from_feeds(database, collector, feeds.map((feed) => ({ id: feed.id, label: feed.label })), id);
  return id;
}

// The feeds of the group a node was made from that no node inside it is bound to yet, such as a tag added later.
export async function list_feed_group_news(database: SqlDatabase, context_id: string): Promise<Feed[]> {
  context_row(database, context_id);
  const seed = seed_of(database, context_id);
  if (!seed) return [];
  const inside = subtree_of(database, context_id);
  const bound = new Set(
    drizzle_of(database)
      .select({ feed_id: context_feeds.feed_id })
      .from(context_feeds)
      .where(and(inArray(context_feeds.context_id, inside), eq(context_feeds.collector, seed.collector)))
      .all()
      .map((row) => row.feed_id),
  );
  return outer_feeds_of(await feeds_in(database, seed.collector), seed.group_id).filter((feed) => !bound.has(feed.id));
}
