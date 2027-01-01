// Reads and writes for container nodes and their bindings, and what CODEX adds to the generated calls of routing rules and pending moves.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, asc, eq } from "@x-tech-laboratories/x-app/drizzle";
import { in_transaction, type SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { context_or_global } from "../contexts/model.ts";
import { context_row } from "../contexts/records.ts";
import { list_bindings } from "../contexts/bindings.ts";
import { context_feeds, items } from "../contexts/schema.ts";
import { tree_nodes } from "../contexts/tree.ts";
import { set_home } from "../entries/parents.ts";
import { checked_title, parse_attributes } from "../entries/records.ts";
import { insert_entry, set_entry_attributes } from "../entries/writing.ts";
import { drizzle_of } from "../feature.ts";
import { empty_tag_rule } from "../tags/model.ts";
import { validate_tag_rule } from "../tags/rules.ts";
import { container_attributes } from "./entry.ts";
import {
  container_type,
  routing_rule_modes,
  type ContainerAttributes,
  type ContainerBinding,
  type ContainerSummary,
  type PendingMove,
  type PendingMoveReason,
  type PendingMoveStatus,
  type RoutingRule,
  type RoutingRuleInput,
  type RoutingRuleMode,
  type RoutingRuleUpdate,
} from "./model.ts";
import { pending_move, routing_pending_moves, routing_rule } from "./schema.ts";

// ── Helpers ──────────────────────────────────────────────────────────────────

export function now_iso(): string {
  return new Date().toISOString();
}

export function parse_container_attributes(raw: string): ContainerAttributes {
  const parsed = container_attributes.safeParse(parse_attributes(raw));
  return parsed.success ? parsed.data : { bindings: [] };
}

const rules = routing_rule.methods;
const moves = pending_move.methods;

// A rule as read, a stored condition that is not a valid rule taken as the empty rule, so a damaged row breaks no reader.
// Workaround: X-App's checked json is not in 0.230.0, and its choice reads as plain text.
function as_rule(row: ReturnType<typeof rules.get_routing_rule>): RoutingRule {
  const mode = row.mode as RoutingRuleMode;
  try {
    return { ...row, mode, condition: validate_tag_rule(row.condition) };
  } catch {
    return { ...row, mode, condition: empty_tag_rule };
  }
}

// ── Container nodes ──────────────────────────────────────────────────────────

// A node's bindings in the shape a container hands the routing engine and the Firefox extension.
function container_bindings(database: SqlDatabase, node_id: string | null): Map<string, ContainerBinding[]> {
  const by_node = new Map<string, ContainerBinding[]>();
  for (const binding of list_bindings(database, node_id)) {
    const entry: ContainerBinding = { id: binding.id, collector: binding.collector, container_id: binding.external_id, label: binding.label, direction: binding.direction };
    by_node.set(binding.node_id, [...(by_node.get(binding.node_id) ?? []), entry]);
  }
  return by_node;
}

export function list_containers(database: SqlDatabase): ContainerSummary[] {
  const rows = drizzle_of(database)
    .select({ id: tree_nodes.id, name: tree_nodes.name, parent_id: tree_nodes.parent_id })
    .from(tree_nodes)
    .where(and(eq(tree_nodes.type, container_type), eq(tree_nodes.is_archived, 0)))
    .orderBy(asc(tree_nodes.position), asc(tree_nodes.name))
    .all();
  const bindings = container_bindings(database, null);
  return rows.map((row) => ({ id: row.id, name: row.name, parent_id: row.parent_id, bindings: bindings.get(row.id) ?? [] }));
}

export function get_container(database: SqlDatabase, id: string): ContainerSummary {
  const node = context_row(database, id);
  if (node.type !== container_type) throw new Error(`Node ${id} is not a container.`);
  return { id: node.id, name: node.name, parent_id: node.parent_id, bindings: container_bindings(database, id).get(id) ?? [] };
}

export function add_container(database: SqlDatabase, name: string, parent_id: string | null = null): string {
  if (!String(name ?? "").trim()) throw new Error("Give the container a name.");
  const title = checked_title(name);
  const home = context_or_global(parent_id);
  context_row(database, home);
  const id = insert_entry(database, {
    type: container_type,
    title,
    body: "",
    attributes: { bindings: [] },
    status: "accepted",
    made_by: "user",
  });
  set_home(database, id, home);
  return id;
}

// Moves bindings a container kept in its attributes, as containers did before bindings had their own table or as a
// device not yet updated sends them, into the bindings table, and empties the attribute.
export function adopt_attribute_bindings(database: SqlDatabase): void {
  const strays = database
    .prepare(`SELECT id, attributes FROM entries WHERE type = ? AND json_array_length(json_extract(attributes, '$.bindings')) > 0`)
    .all(container_type) as { id: string; attributes: string }[];
  if (strays.length === 0) return;
  const db = drizzle_of(database);
  in_transaction(database, () => {
    for (const stray of strays) {
      for (const binding of parse_container_attributes(stray.attributes).bindings) {
        const label = binding.label || binding.container_id;
        db.insert(context_feeds)
          .values({ context_id: stray.id, collector: binding.collector, feed_id: binding.container_id, label, added_at: now_iso(), direction: binding.direction })
          .onConflictDoUpdate({ target: [context_feeds.context_id, context_feeds.collector, context_feeds.feed_id], set: { label, direction: binding.direction } })
          .run();
      }
      set_entry_attributes(database, stray.id, { bindings: [] });
    }
  });
}

// ── Routing rules ────────────────────────────────────────────────────────────

export function list_routing_rules(database: SqlDatabase): RoutingRule[] {
  return rules.list_routing_rules(database).map(as_rule);
}

// Workaround: X-App's update_ ignores an option the choice does not have, so a wrong mode is refused here.
function checked_mode(mode: string | undefined): RoutingRuleMode {
  const value = mode ?? "preview";
  if (!(routing_rule_modes as readonly string[]).includes(value)) throw new Error(`Invalid routing mode "${String(value)}".`);
  return value as RoutingRuleMode;
}

// A rule files into a container only, and its condition is kept as a checked TagRule.
export function add_routing_rule(database: SqlDatabase, input: RoutingRuleInput): RoutingRule {
  get_container(database, input.target_node_id);
  // Workaround: X-App has no changed-at stamp, so updated_at is given on add and on update.
  const id = rules.add_routing_rule(database, input.name, validate_tag_rule(input.condition), input.target_node_id, now_iso(), input.enabled ?? true, checked_mode(input.mode), input.sync_external ?? true);
  // Workaround: the generated add_ gives only the id (X-App #949).
  return as_rule(rules.get_routing_rule(database, id));
}

// A new target must be a container; one left as it is is not checked, so a rule whose container is gone can still be switched off.
export function update_routing_rule(database: SqlDatabase, id: string, patch: RoutingRuleUpdate): RoutingRule {
  if (patch.target_node_id !== undefined) get_container(database, patch.target_node_id);
  const { name, target_node_id, enabled, sync_external } = patch;
  const condition = patch.condition === undefined ? undefined : validate_tag_rule(patch.condition);
  const mode = patch.mode === undefined ? undefined : checked_mode(patch.mode);
  rules.update_routing_rule(database, id, { name, target_node_id, enabled, sync_external, condition, mode, updated_at: now_iso() });
  return as_rule(rules.get_routing_rule(database, id));
}

export const move_routing_rule = rules.move_routing_rule;

// Removes a rule and the moves it queued that still wait.
export function remove_routing_rule(database: SqlDatabase, id: string): void {
  in_transaction(database, () => {
    rules.remove_routing_rule(database, id);
    drizzle_of(database).delete(routing_pending_moves).where(and(eq(routing_pending_moves.rule_id, id), eq(routing_pending_moves.status, "pending"))).run();
  });
}

// ── Pending moves ────────────────────────────────────────────────────────────

// The queued moves, newest first, each with the names of its item, rule and target node, or the id where one is gone.
export function list_pending_moves(database: SqlDatabase, status: PendingMoveStatus | "all" = "pending"): PendingMove[] {
  const db = drizzle_of(database);
  const rules_by_id = new Map(rules.list_routing_rules(database).map((rule) => [rule.id, rule.name]));
  const nodes_by_id = new Map(db.select({ id: tree_nodes.id, name: tree_nodes.name }).from(tree_nodes).all().map((row) => [row.id, row.name]));
  const items_by_id = new Map(db.select({ id: items.id, title: items.title }).from(items).all().map((row) => [row.id, row.title]));
  return moves.list_pending_moves(database, status === "all" ? {} : { status }).map((row) => ({
    ...row,
    reason: row.reason as PendingMoveReason,
    status: row.status as PendingMoveStatus,
    // Workaround: X-App's check on a parsed json field is not in 0.230.0, so what is not a list of strings is dropped here.
    competing_rule_ids: Array.isArray(row.competing_rule_ids) ? row.competing_rule_ids.filter((id) => typeof id === "string") : [],
    item_title: items_by_id.get(row.item_id) ?? row.item_id,
    rule_name: rules_by_id.get(row.rule_id) ?? row.rule_id,
    target_node_name: nodes_by_id.get(row.target_node_id) ?? row.target_node_id,
  }));
}

// Queues a move, or brings the one already waiting for the same item, rule and target up to date.
export function upsert_pending_move(
  database: SqlDatabase,
  input: Pick<PendingMove, "item_id" | "rule_id" | "target_node_id" | "collector" | "external_container_id" | "external_label" | "reason" | "competing_rule_ids">,
): string {
  const { item_id, rule_id, target_node_id, collector, external_container_id, external_label, reason, competing_rule_ids } = input;
  const [open] = moves.list_pending_moves(database, { item_id, rule_id, target_node_id, status: "pending" });
  if (!open) return moves.add_pending_move(database, item_id, rule_id, target_node_id, collector, external_container_id, external_label, reason, competing_rule_ids);
  moves.update_pending_move(database, open.id, { external_container_id, external_label, reason, competing_rule_ids });
  return open.id;
}

export function dismiss_pending_move(database: SqlDatabase, id: string): void {
  moves.update_pending_move(database, id, { status: "dismissed", decided_at: now_iso() });
}
