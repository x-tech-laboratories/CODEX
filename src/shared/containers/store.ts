// Container nodes, cross-app container bindings, central ordered routing rules, preview/auto execution, and pending
// move approvals.

// ── Imports ──────────────────────────────────────────────────────────────────

import { synced_tables } from "@x-tech-laboratories/x-app/drizzle";
import { settings_of } from "@x-tech-laboratories/x-app/settings";

import { id_of, text } from "../api_schemas.ts";
import { list_collector_containers } from "../contexts/feeds.ts";
import { define_feature } from "../feature.ts";
import "./entry.ts";
import { approve_pending_move, preview_routing, register_routing_event_hook, run_routing } from "./engine.ts";
import { migrations } from "./migrations/index.ts";
import {
  container_roles,
  container_sync_directions,
  pending_move_statuses,
  routing_conflict_policies,
  type RoutingConflictPolicy,
} from "./model.ts";
import {
  add_container,
  add_container_binding,
  add_routing_rule,
  dismiss_pending_move,
  get_container,
  list_containers,
  list_pending_moves,
  list_routing_rules,
  move_routing_rule,
  remove_container_binding,
  remove_routing_rule,
  set_container_role,
  update_routing_rule,
} from "./records.ts";
import { container_tables } from "./schema.ts";

// ── Settings & Event Hook ────────────────────────────────────────────────────

register_routing_event_hook();

const routing_settings = settings_of({
  // How competing rules for a single-home collector are resolved: "priority" or "pause_for_review".
  routing_conflict_policy: "pause_for_review" as RoutingConflictPolicy,
  // Whether routing automatically evaluates items when collectors report new or changed items.
  routing_auto_on_refresh: true,
});

// ── Feature ──────────────────────────────────────────────────────────────────

export const containers_feature = define_feature({
  id: "containers",
  migrations: migrations.map((migration) => migration.statements),
  tables: synced_tables(container_tables),
  settings: routing_settings,
  methods: {
    list_containers,
    get_container,
    add_container,
    set_container_role,
    add_container_binding,
    remove_container_binding,
    list_collector_containers,
    list_routing_rules,
    add_routing_rule,
    update_routing_rule,
    move_routing_rule,
    remove_routing_rule,
    preview_routing,
    run_routing,
    list_pending_moves,
    approve_pending_move,
    dismiss_pending_move,
  },
  api: {
    list_containers: {
      description: "Lists all live container nodes with their PARA role and cross-app container bindings.",
      params: [],
    },
    get_container: {
      description: "Reads one container node's role and cross-app container bindings.",
      params: [{ name: "id", schema: id_of("container node") }],
    },
    add_container: {
      description: "Creates a new container node in the tree under an optional parent node.",
      params: [
        { name: "name", schema: text("The container's display name.") },
        { name: "parent_id", schema: { type: ["string", "null"], description: "Parent node id, or null for Global." }, optional: true },
        { name: "role", schema: { type: "string", enum: [...container_roles], description: "Optional PARA role." }, optional: true },
      ],
    },
    set_container_role: {
      description: "Updates a container node's PARA role.",
      params: [
        { name: "id", schema: id_of("container node") },
        { name: "role", schema: { type: "string", enum: [...container_roles], description: "The container's PARA role." } },
      ],
    },
    add_container_binding: {
      description: "Correlates a CODEX container node with an external app container (folder, tag, or group).",
      params: [
        { name: "node_id", schema: id_of("container node") },
        { name: "collector", schema: text("The collector id, such as files, bookmarks, or x-tasks.") },
        { name: "container_id", schema: text("The external container's stable id in that collector.") },
        { name: "label", schema: text("Human-readable label for the external container.") },
        { name: "direction", schema: { type: "string", enum: [...container_sync_directions], description: "Sync direction: pull, push, or both." }, optional: true },
      ],
    },
    remove_container_binding: {
      description: "Removes an external container binding from a CODEX container node.",
      params: [
        { name: "node_id", schema: id_of("container node") },
        { name: "binding_id", schema: id_of("container binding") },
      ],
    },
    list_collector_containers: {
      description: "Lists available external containers for a collector so they can be bound to a container node.",
      params: [{ name: "collector", schema: text("The collector id.") }],
    },
    list_routing_rules: {
      description: "Lists all central routing rules in priority order.",
      params: [],
    },
    add_routing_rule: {
      description: "Adds a routing rule to the end of the central routing list.",
      params: [
        {
          name: "input",
          schema: {
            type: "object",
            description: "Rule name, TagRule condition, target container node id, optional enabled/mode/sync_external.",
            required: ["name", "condition", "target_node_id"],
          },
        },
      ],
    },
    update_routing_rule: {
      description: "Updates a routing rule's name, condition, target container, mode (preview/auto), enabled flag, or external sync.",
      params: [
        { name: "id", schema: id_of("routing rule") },
        { name: "patch", schema: { type: "object", description: "Fields to update on the routing rule." } },
      ],
    },
    move_routing_rule: {
      description: "Moves a routing rule to a new zero-based priority index in the central routing list.",
      params: [
        { name: "id", schema: id_of("routing rule") },
        { name: "target_index", schema: { type: "number", description: "Zero-based destination index." } },
      ],
    },
    remove_routing_rule: {
      description: "Deletes a routing rule and any pending moves it queued.",
      params: [{ name: "id", schema: id_of("routing rule") }],
    },
    preview_routing: {
      description: `Dry-run evaluates routing rules without applying changes (respects routing_conflict_policy: ${routing_conflict_policies.join(" | ")}).`,
      params: [{ name: "options", schema: { type: "object", description: "Optional { rule_id?, item_ids? } filter." }, optional: true }],
    },
    run_routing: {
      description: "Evaluates routing rules, applying auto-mode rules and queueing preview-mode or conflicting moves for review.",
      params: [{ name: "options", schema: { type: "object", description: "Optional { rule_id?, item_ids? } filter." }, optional: true }],
    },
    list_pending_moves: {
      description: "Lists queued preview or conflict moves.",
      params: [{ name: "status", schema: { type: "string", enum: [...pending_move_statuses, "all"], description: "Filter by status (default pending)." }, optional: true }],
    },
    approve_pending_move: {
      description: "Approves and executes one pending move (filing in CODEX and optionally moving in the external app).",
      params: [{ name: "id", schema: id_of("pending move") }],
    },
    dismiss_pending_move: {
      description: "Dismisses one pending move without applying it.",
      params: [{ name: "id", schema: id_of("pending move") }],
    },
  },
});
