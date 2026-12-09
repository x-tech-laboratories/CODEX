// Routing evaluation, dry-run preview, execution, external collector write-back, and event-bus auto-routing.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, eq } from "@x-tech-laboratories/x-app/drizzle";
import { in_transaction, type SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { feed_key, item_id_of, type FoundItem } from "../collectors/collector.ts";
import { get_binding, pull_bindings } from "../contexts/bindings.ts";
import { collector_of, empty_binding_report, list_collectors, record_binding_run } from "../contexts/feeds.ts";
import { pulls, pushes, type Binding, type FiledItemEntry } from "../contexts/model.ts";
import { add_item_to_contexts, keep_item, list_contexts, list_filed_items } from "../contexts/records.ts";
import { filed_items, items } from "../contexts/schema.ts";
import { entry_parents, entries } from "../entries/schema.ts";
import { on_app_event } from "../events.ts";
import { drizzle_of } from "../feature.ts";
import { read_setting } from "../settings.ts";
import { list_tag_assignments, list_tags } from "../tags/records.ts";
import { rule_matches, type RuleSubject } from "../tags/rules.ts";
import {
  type ContainerBinding,
  type ContainerSummary,
  type ExternalTarget,
  type RoutingActionPreview,
  type RoutingConflictPolicy,
  type RoutingRule,
  type RoutingRunReport,
} from "./model.ts";
import { list_containers, list_routing_rules, now_iso, upsert_pending_move } from "./records.ts";
import { routing_pending_moves } from "./schema.ts";

// ── Settings helpers ─────────────────────────────────────────────────────────

export function read_conflict_policy(database: SqlDatabase): RoutingConflictPolicy {
  const value = read_setting(database, "routing_conflict_policy");
  return value === "priority" ? "priority" : "pause_for_review";
}

export function read_auto_on_refresh(database: SqlDatabase): boolean {
  const value = read_setting(database, "routing_auto_on_refresh");
  return value !== false;
}

// ── Subject building ─────────────────────────────────────────────────────────

function build_item_subjects(database: SqlDatabase, item_ids?: string[]): { subjects: Map<string, RuleSubject>; items_by_id: Map<string, FiledItemEntry> } {
  const all_items = list_filed_items(database);
  const filter = item_ids ? new Set(item_ids) : null;
  const selected = filter ? all_items.filter((item) => filter.has(item.id)) : all_items;
  const contexts = list_contexts(database);
  const parent_by_node = new Map(contexts.map((ctx) => [ctx.id, ctx.parent_id]));
  const assignments = list_tag_assignments(database);
  const tags_by_target = new Map<string, string[]>();
  for (const row of assignments) {
    const list = tags_by_target.get(row.target_id);
    if (list) list.push(row.tag_id);
    else tags_by_target.set(row.target_id, [row.tag_id]);
  }

  const ancestors_of = (node_ids: string[]): string[] => {
    const seen = new Set<string>();
    const stack = [...node_ids];
    while (stack.length > 0) {
      const current = stack.pop()!;
      const parent = parent_by_node.get(current);
      if (parent && !seen.has(parent)) {
        seen.add(parent);
        stack.push(parent);
      }
    }
    return [...seen];
  };

  const subjects = new Map<string, RuleSubject>();
  const items_by_id = new Map<string, FiledItemEntry>();
  for (const item of selected) {
    items_by_id.set(item.id, item);
    const ancestor_ids = ancestors_of(item.node_ids);
    const inherited = new Set<string>();
    for (const node_id of [...item.node_ids, ...ancestor_ids]) {
      for (const tag_id of tags_by_target.get(node_id) ?? []) inherited.add(tag_id);
    }
    subjects.set(item.id, {
      target_kind: "item",
      id: item.id,
      title: item.title,
      kind: item.kind,
      collector: item.collector,
      status: item.status,
      uri: item.uri,
      detail: item.detail,
      parent_ids: item.node_ids,
      ancestor_ids,
      tag_ids: tags_by_target.get(item.id) ?? [],
      inherited_tag_ids: [...inherited],
      has_children: false,
    });
  }
  return { subjects, items_by_id };
}

function push_binding_for(container: ContainerSummary, collector: string): ContainerBinding | null {
  return container.bindings.find((binding) => binding.collector === collector && (binding.direction === "push" || binding.direction === "both")) ?? null;
}

function is_already_externally_placed(item: FiledItemEntry, binding: Pick<ContainerBinding, "container_id" | "label">): boolean {
  if (item.collector === "files") {
    return item.snippet === binding.container_id;
  }
  if (item.detail.container_id && item.detail.container_id === binding.container_id) return true;
  if (item.detail.folder && (item.detail.folder === binding.label || item.detail.folder === binding.container_id)) return true;
  return false;
}

// ── Re-key moved item ────────────────────────────────────────────────────────

function rekey_moved_item(database: SqlDatabase, old_item_id: string, collector: string, found: FoundItem): string {
  const new_item_id = item_id_of(collector, found.source_id);
  in_transaction(database, () => {
    const db = drizzle_of(database);
    keep_item(database, collector, found);
    if (new_item_id === old_item_id) return;
    for (const filed of db.select().from(filed_items).where(eq(filed_items.item_id, old_item_id)).all()) {
      db.insert(filed_items).values({ ...filed, item_id: new_item_id }).onConflictDoNothing().run();
      db.delete(filed_items).where(and(eq(filed_items.node_id, filed.node_id), eq(filed_items.item_id, old_item_id))).run();
    }
    for (const parent of db.select().from(entry_parents).where(eq(entry_parents.child_id, old_item_id)).all()) {
      db.insert(entry_parents).values({ ...parent, child_id: new_item_id }).onConflictDoNothing().run();
      db.delete(entry_parents).where(and(eq(entry_parents.child_id, old_item_id), eq(entry_parents.parent_id, parent.parent_id))).run();
    }
    db.update(routing_pending_moves).set({ item_id: new_item_id }).where(eq(routing_pending_moves.item_id, old_item_id)).run();
    db.delete(items).where(eq(items.id, old_item_id)).run();
    db.delete(entries).where(eq(entries.id, old_item_id)).run();
  });
  return new_item_id;
}

// ── Preview ──────────────────────────────────────────────────────────────────

export async function preview_routing(
  database: SqlDatabase,
  options: { rule_id?: string; item_ids?: string[] } = {},
): Promise<RoutingActionPreview[]> {
  const all_rules = list_routing_rules(database);
  const rules: RoutingRule[] = options.rule_id
    ? all_rules.filter((rule) => rule.id === options.rule_id)
    : all_rules.filter((rule) => rule.enabled);
  if (rules.length === 0) return [];

  const containers = new Map(list_containers(database).map((container) => [container.id, container]));
  const tags = list_tags(database);
  const collectors = new Map((await list_collectors(database)).map((summary) => [summary.id, summary]));
  const conflict_policy = read_conflict_policy(database);
  const { subjects, items_by_id } = build_item_subjects(database, options.item_ids);

  const previews: RoutingActionPreview[] = [];

  for (const [item_id, subject] of subjects) {
    const item = items_by_id.get(item_id)!;
    const matched = rules.filter((rule) => containers.has(rule.target_node_id) && rule_matches(rule.condition, subject, tags));
    if (matched.length === 0) continue;

    const collector_info = collectors.get(item.collector);
    const single_home = collector_info?.single_home ?? true;
    const distinct_targets = [...new Set(matched.map((rule) => rule.target_node_id))];

    const build_action = (rule: RoutingRule, action: "auto" | "preview" | "conflict", competing_rule_ids: string[]): RoutingActionPreview | null => {
      const container = containers.get(rule.target_node_id)!;
      const binding = rule.sync_external ? push_binding_for(container, item.collector) : null;
      const already_filed = item.node_ids.includes(rule.target_node_id);
      const needs_external = binding !== null && !is_already_externally_placed(item, binding);
      if (already_filed && !needs_external) return null;
      const external_target: ExternalTarget | null = needs_external && binding ? { collector: binding.collector, container_id: binding.container_id, label: binding.label } : null;
      return {
        item_id,
        item_title: item.title,
        collector: item.collector,
        rule_id: rule.id,
        rule_name: rule.name,
        target_node_id: container.id,
        target_node_name: container.name,
        external_target,
        action,
        competing_rule_ids,
      };
    };

    if (single_home && distinct_targets.length > 1) {
      if (conflict_policy === "priority") {
        const preview = build_action(matched[0]!, matched[0]!.mode, []);
        if (preview) previews.push(preview);
      } else {
        const competing = matched.map((rule) => rule.id);
        for (const rule of matched) {
          const preview = build_action(rule, "conflict", competing);
          if (preview) previews.push(preview);
        }
      }
      continue;
    }

    // Deduplicate by target container in rule order for multi-home or single-match cases.
    const seen_targets = new Set<string>();
    for (const rule of matched) {
      if (seen_targets.has(rule.target_node_id)) continue;
      seen_targets.add(rule.target_node_id);
      const preview = build_action(rule, rule.mode, []);
      if (preview) previews.push(preview);
    }
  }

  return previews;
}

// ── Execution ────────────────────────────────────────────────────────────────

async function apply_move(
  database: SqlDatabase,
  item_id: string,
  target_node_id: string,
  external_target: ExternalTarget | null,
): Promise<string> {
  const item_row = drizzle_of(database).select().from(items).where(eq(items.id, item_id)).get();
  if (!item_row) throw new Error(`Item ${item_id} not found.`);
  let current_item_id = item_id;
  if (external_target) {
    const collector = await collector_of(database, external_target.collector);
    if (collector.containers?.place) {
      const placed = await collector.containers.place(item_row.source_id, external_target.container_id);
      if (placed?.item) current_item_id = rekey_moved_item(database, item_id, external_target.collector, placed.item);
    }
  }
  add_item_to_contexts(database, current_item_id, [target_node_id]);
  return current_item_id;
}

const routing_active = new WeakSet<SqlDatabase>();

export async function run_routing(
  database: SqlDatabase,
  options: { rule_id?: string; item_ids?: string[] } = {},
): Promise<RoutingRunReport> {
  if (routing_active.has(database)) return { evaluated: 0, applied: 0, queued: 0, conflicts: 0, errors: [] };
  routing_active.add(database);
  try {
    const previews = await preview_routing(database, options);
    const report: RoutingRunReport = { evaluated: previews.length, applied: 0, queued: 0, conflicts: 0, errors: [] };
    for (const preview of previews) {
      if (preview.action === "auto") {
        try {
          await apply_move(database, preview.item_id, preview.target_node_id, preview.external_target);
          report.applied++;
        } catch (error) {
          report.errors.push(`${preview.item_title} → ${preview.target_node_name}: ${(error as Error).message}`);
        }
      } else {
        upsert_pending_move(database, {
          item_id: preview.item_id,
          rule_id: preview.rule_id,
          target_node_id: preview.target_node_id,
          collector: preview.collector,
          external_container_id: preview.external_target?.container_id ?? "",
          external_label: preview.external_target?.label ?? "",
          reason: preview.action === "conflict" ? "conflict" : "preview",
          competing_rule_ids: preview.competing_rule_ids,
        });
        report.queued++;
        if (preview.action === "conflict") report.conflicts++;
      }
    }
    return report;
  } finally {
    routing_active.delete(database);
  }
}

export async function approve_pending_move(database: SqlDatabase, id: string): Promise<void> {
  const db = drizzle_of(database);
  const move = db.select().from(routing_pending_moves).where(eq(routing_pending_moves.id, id)).get();
  if (!move) throw new Error(`Pending move ${id} not found.`);
  if (move.status !== "pending") throw new Error(`Pending move ${id} is already ${move.status}.`);
  const external_target: ExternalTarget | null = move.external_container_id
    ? { collector: move.collector, container_id: move.external_container_id, label: move.external_label }
    : null;
  const ts = now_iso();
  try {
    const final_item_id = await apply_move(database, move.item_id, move.target_node_id, external_target);
    in_transaction(database, () => {
      db.update(routing_pending_moves).set({ status: "applied", error: "", decided_at: ts }).where(eq(routing_pending_moves.id, id)).run();
      // If this resolved a single-home conflict, dismiss competing pending moves for the same item.
      if (move.reason === "conflict") {
        db.update(routing_pending_moves)
          .set({ status: "dismissed", decided_at: ts })
          .where(and(eq(routing_pending_moves.item_id, final_item_id), eq(routing_pending_moves.status, "pending")))
          .run();
      }
    });
  } catch (error) {
    db.update(routing_pending_moves)
      .set({ status: "failed", error: (error as Error).message, decided_at: ts })
      .where(eq(routing_pending_moves.id, id))
      .run();
    throw error;
  }
}

// ── Event bus hook ───────────────────────────────────────────────────────────

let event_hook_registered = false;

export function register_routing_event_hook(): void {
  if (event_hook_registered) return;
  event_hook_registered = true;
  on_app_event((database, event) => {
    if (event.source !== "source_app") return;
    if (event.event !== "item_appeared" && event.event !== "item_changed") return;
    if (!event.ref_id || !read_auto_on_refresh(database)) return;
    void run_routing(database, { item_ids: [event.ref_id] }).catch(() => {});
  });
}

// ── Binding sync ─────────────────────────────────────────────────────────────

// The items a binding that pushes would place in its container: those filed under its node from its collector that it
// did not bring and that are not there already.
export function preview_binding_sync(database: SqlDatabase, id: string): { item_id: string; title: string }[] {
  const binding = get_binding(database, id);
  if (!pushes(binding.direction)) return [];
  const brought = new Set(
    drizzle_of(database)
      .select({ item_id: filed_items.item_id })
      .from(filed_items)
      .where(and(eq(filed_items.node_id, binding.node_id), eq(filed_items.via, feed_key(binding.collector, binding.external_id))))
      .all()
      .map((row) => row.item_id),
  );
  const target = { container_id: binding.external_id, label: binding.label };
  return list_filed_items(database)
    .filter((item) => item.collector === binding.collector && item.node_ids.includes(binding.node_id) && !brought.has(item.id) && !is_already_externally_placed(item, target))
    .map((item) => ({ item_id: item.id, title: item.title }));
}

// Syncs bindings now: those that pull bring their group's items in, those that push place the node's items in their
// container. Keeps how each went and gives the bindings back as they are now.
export async function sync_bindings(database: SqlDatabase, ids: string[]): Promise<Binding[]> {
  if (!Array.isArray(ids) || ids.length === 0) throw new Error("Name at least one binding to sync.");
  const bindings = ids.map((id) => get_binding(database, id));
  const reports = await pull_bindings(database, bindings.filter((binding) => pulls(binding.direction)).map((binding) => binding.id));
  for (const binding of bindings.filter((each) => pushes(each.direction))) {
    const report = reports.get(binding.id) ?? empty_binding_report();
    let error = "";
    try {
      const source = await collector_of(database, binding.collector);
      if (!source.containers?.place) throw new Error(`${source.label} cannot place items.`);
      for (const candidate of preview_binding_sync(database, binding.id)) {
        try {
          await apply_move(database, candidate.item_id, binding.node_id, { collector: binding.collector, container_id: binding.external_id, label: binding.label });
          report.placed++;
        } catch (failure) {
          report.problems.push(`${candidate.title}: ${(failure as Error).message}`);
        }
      }
    } catch (failure) {
      error = (failure as Error).message;
    }
    record_binding_run(database, binding.node_id, binding.collector, binding.external_id, report, error);
  }
  return bindings.map((binding) => get_binding(database, binding.id));
}
