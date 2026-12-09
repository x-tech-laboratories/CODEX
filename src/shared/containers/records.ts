// Reads and writes for container nodes, cross-app container bindings, central ordered routing rules, and pending moves.

// ── Imports ──────────────────────────────────────────────────────────────────

import { and, asc, desc, eq } from "@x-tech-laboratories/x-app/drizzle";
import { in_transaction, type SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { context_or_global } from "../contexts/model.ts";
import { context_row } from "../contexts/records.ts";
import { list_bindings } from "../contexts/bindings.ts";
import { context_feeds, items } from "../contexts/schema.ts";
import { tree_nodes } from "../contexts/tree.ts";
import { set_home } from "../entries/parents.ts";
import { checked_title, parse_attributes } from "../entries/records.ts";
import { insert_entry, set_entry_attributes } from "../entries/writing.ts";
import { drizzle_of, new_id } from "../feature.ts";
import { empty_tag_rule, type TagRule } from "../tags/model.ts";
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
import { routing_pending_moves, routing_rules } from "./schema.ts";

// ── Helpers ──────────────────────────────────────────────────────────────────

export function now_iso(): string {
  return new Date().toISOString();
}

export function parse_container_attributes(raw: string): ContainerAttributes {
  const parsed = container_attributes.safeParse(parse_attributes(raw));
  return parsed.success ? parsed.data : { bindings: [] };
}

function parse_rule_json(raw: string): TagRule {
  try {
    return validate_tag_rule(JSON.parse(raw));
  } catch {
    return empty_tag_rule;
  }
}

function parse_string_list(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((each): each is string => typeof each === "string") : [];
  } catch {
    return [];
  }
}

function to_routing_rule(row: typeof routing_rules.$inferSelect): RoutingRule {
  return {
    id: row.id,
    name: row.name,
    position: row.position,
    enabled: row.enabled !== 0,
    condition: parse_rule_json(row.condition_json),
    target_node_id: row.target_node_id,
    mode: (routing_rule_modes as readonly string[]).includes(row.mode) ? (row.mode as RoutingRuleMode) : "preview",
    sync_external: row.sync_external !== 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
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
  return drizzle_of(database)
    .select()
    .from(routing_rules)
    .orderBy(asc(routing_rules.position), asc(routing_rules.created_at), asc(routing_rules.id))
    .all()
    .map(to_routing_rule);
}

function next_rule_position(database: SqlDatabase): number {
  const row = database.prepare("SELECT COALESCE(MAX(position), 0) AS max_pos FROM routing_rules").get() as { max_pos: number } | undefined;
  return (row?.max_pos ?? 0) + 1;
}

function checked_mode(mode: string | undefined): RoutingRuleMode {
  const value = mode ?? "preview";
  if (!(routing_rule_modes as readonly string[]).includes(value)) throw new Error(`Invalid routing mode "${String(value)}".`);
  return value as RoutingRuleMode;
}

export function add_routing_rule(database: SqlDatabase, input: RoutingRuleInput): RoutingRule {
  const name = input.name.trim();
  if (!name) throw new Error("Routing rule name cannot be empty.");
  get_container(database, input.target_node_id);
  const condition = validate_tag_rule(input.condition);
  const mode = checked_mode(input.mode);
  const id = new_id();
  const ts = now_iso();
  const position = next_rule_position(database);
  const enabled = input.enabled !== false;
  const sync_external = input.sync_external !== false;
  drizzle_of(database)
    .insert(routing_rules)
    .values({
      id,
      name,
      position,
      enabled: enabled ? 1 : 0,
      condition_json: JSON.stringify(condition),
      target_node_id: input.target_node_id,
      mode,
      sync_external: sync_external ? 1 : 0,
      created_at: ts,
      updated_at: ts,
    })
    .run();
  return { id, name, position, enabled, condition, target_node_id: input.target_node_id, mode, sync_external, created_at: ts, updated_at: ts };
}

export function update_routing_rule(database: SqlDatabase, id: string, patch: RoutingRuleUpdate): RoutingRule {
  const db = drizzle_of(database);
  const existing = db.select().from(routing_rules).where(eq(routing_rules.id, id)).get();
  if (!existing) throw new Error(`Routing rule ${id} not found.`);
  const name = patch.name !== undefined ? patch.name.trim() : existing.name;
  if (!name) throw new Error("Routing rule name cannot be empty.");
  const target_node_id = patch.target_node_id !== undefined ? patch.target_node_id : existing.target_node_id;
  get_container(database, target_node_id);
  const condition = patch.condition !== undefined ? validate_tag_rule(patch.condition) : parse_rule_json(existing.condition_json);
  const mode = patch.mode !== undefined ? checked_mode(patch.mode) : (existing.mode as RoutingRuleMode);
  const enabled = patch.enabled !== undefined ? patch.enabled : existing.enabled !== 0;
  const sync_external = patch.sync_external !== undefined ? patch.sync_external : existing.sync_external !== 0;
  const updated_at = now_iso();
  db.update(routing_rules)
    .set({
      name,
      target_node_id,
      condition_json: JSON.stringify(condition),
      mode,
      enabled: enabled ? 1 : 0,
      sync_external: sync_external ? 1 : 0,
      updated_at,
    })
    .where(eq(routing_rules.id, id))
    .run();
  return {
    id,
    name,
    position: existing.position,
    enabled,
    condition,
    target_node_id,
    mode,
    sync_external,
    created_at: existing.created_at,
    updated_at,
  };
}

export function move_routing_rule(database: SqlDatabase, id: string, target_index: number): void {
  const rules = list_routing_rules(database);
  const from = rules.findIndex((rule) => rule.id === id);
  if (from === -1) throw new Error(`Routing rule ${id} not found.`);
  const clamped = Math.max(0, Math.min(rules.length - 1, Math.floor(target_index)));
  if (from === clamped) return;
  const [moved] = rules.splice(from, 1);
  rules.splice(clamped, 0, moved!);
  const db = drizzle_of(database);
  in_transaction(database, () => {
    rules.forEach((rule, index) => {
      db.update(routing_rules).set({ position: index + 1 }).where(eq(routing_rules.id, rule.id)).run();
    });
  });
}

export function remove_routing_rule(database: SqlDatabase, id: string): void {
  const db = drizzle_of(database);
  const existing = db.select({ id: routing_rules.id }).from(routing_rules).where(eq(routing_rules.id, id)).get();
  if (!existing) throw new Error(`Routing rule ${id} not found.`);
  in_transaction(database, () => {
    db.delete(routing_rules).where(eq(routing_rules.id, id)).run();
    db.delete(routing_pending_moves).where(and(eq(routing_pending_moves.rule_id, id), eq(routing_pending_moves.status, "pending"))).run();
  });
}

// ── Pending moves ────────────────────────────────────────────────────────────

export function list_pending_moves(database: SqlDatabase, status: PendingMoveStatus | "all" = "pending"): PendingMove[] {
  const db = drizzle_of(database);
  const rows = status === "all"
    ? db.select().from(routing_pending_moves).orderBy(desc(routing_pending_moves.created_at), asc(routing_pending_moves.id)).all()
    : db.select().from(routing_pending_moves).where(eq(routing_pending_moves.status, status)).orderBy(desc(routing_pending_moves.created_at), asc(routing_pending_moves.id)).all();
  const rules_by_id = new Map(db.select({ id: routing_rules.id, name: routing_rules.name }).from(routing_rules).all().map((row) => [row.id, row.name]));
  const nodes_by_id = new Map(db.select({ id: tree_nodes.id, name: tree_nodes.name }).from(tree_nodes).all().map((row) => [row.id, row.name]));
  const items_by_id = new Map(db.select({ id: items.id, title: items.title }).from(items).all().map((row) => [row.id, row.title]));
  return rows.map((row) => ({
    id: row.id,
    item_id: row.item_id,
    item_title: items_by_id.get(row.item_id) ?? row.item_id,
    rule_id: row.rule_id,
    rule_name: rules_by_id.get(row.rule_id) ?? row.rule_id,
    target_node_id: row.target_node_id,
    target_node_name: nodes_by_id.get(row.target_node_id) ?? row.target_node_id,
    collector: row.collector,
    external_container_id: row.external_container_id,
    external_label: row.external_label,
    reason: (row.reason === "conflict" ? "conflict" : "preview") as PendingMoveReason,
    competing_rule_ids: parse_string_list(row.competing_rule_ids),
    status: row.status as PendingMoveStatus,
    error: row.error,
    created_at: row.created_at,
    decided_at: row.decided_at,
  }));
}

export function upsert_pending_move(
  database: SqlDatabase,
  input: {
    item_id: string;
    rule_id: string;
    target_node_id: string;
    collector: string;
    external_container_id: string;
    external_label: string;
    reason: PendingMoveReason;
    competing_rule_ids: string[];
  },
): string {
  const db = drizzle_of(database);
  const existing = db
    .select({ id: routing_pending_moves.id })
    .from(routing_pending_moves)
    .where(
      and(
        eq(routing_pending_moves.item_id, input.item_id),
        eq(routing_pending_moves.rule_id, input.rule_id),
        eq(routing_pending_moves.target_node_id, input.target_node_id),
        eq(routing_pending_moves.status, "pending"),
      ),
    )
    .get();
  if (existing) {
    db.update(routing_pending_moves)
      .set({
        external_container_id: input.external_container_id,
        external_label: input.external_label,
        reason: input.reason,
        competing_rule_ids: JSON.stringify(input.competing_rule_ids),
      })
      .where(eq(routing_pending_moves.id, existing.id))
      .run();
    return existing.id;
  }
  const id = new_id();
  db.insert(routing_pending_moves)
    .values({
      id,
      item_id: input.item_id,
      rule_id: input.rule_id,
      target_node_id: input.target_node_id,
      collector: input.collector,
      external_container_id: input.external_container_id,
      external_label: input.external_label,
      reason: input.reason,
      competing_rule_ids: JSON.stringify(input.competing_rule_ids),
      status: "pending",
      error: "",
      created_at: now_iso(),
      decided_at: "",
    })
    .run();
  return id;
}

export function dismiss_pending_move(database: SqlDatabase, id: string): void {
  const db = drizzle_of(database);
  const existing = db.select({ id: routing_pending_moves.id, status: routing_pending_moves.status }).from(routing_pending_moves).where(eq(routing_pending_moves.id, id)).get();
  if (!existing) throw new Error(`Pending move ${id} not found.`);
  db.update(routing_pending_moves).set({ status: "dismissed", decided_at: now_iso() }).where(eq(routing_pending_moves.id, id)).run();
}
