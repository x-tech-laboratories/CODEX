// The shapes container nodes and cross-app routing hand the page and other programs. The page imports only these types
// and constants.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { EntityRecord } from "@x-tech-laboratories/x-app/entity";

import type { TagRule } from "../tags/model.ts";
import type { pending_move, routing_rule } from "./schema.ts";

// ── Containers ───────────────────────────────────────────────────────────────

// The entry type a container node is kept under in the tree.
export const container_type = "container";

// How a container node synchronises with a bound external app container.
export const container_sync_directions = ["pull", "push", "both"] as const;
export type ContainerSyncDirection = (typeof container_sync_directions)[number];

// One external app container correlated with a CODEX container node, such as a Firefox bookmark folder or disk directory.
export interface ContainerBinding {
  id: string;
  collector: string;
  container_id: string;
  label: string;
  direction: ContainerSyncDirection;
}

export interface ContainerAttributes {
  bindings: ContainerBinding[];
}

export interface ContainerSummary {
  id: string;
  name: string;
  parent_id: string | null;
  bindings: ContainerBinding[];
}

// ── Routing ──────────────────────────────────────────────────────────────────

// Whether a routing rule queues moves for preview/approval or applies them automatically.
export const routing_rule_modes = ["preview", "auto"] as const;
export type RoutingRuleMode = (typeof routing_rule_modes)[number];

// How competing rules for a single-home collector (such as Files or Bookmarks) are resolved.
export const routing_conflict_policies = ["priority", "pause_for_review"] as const;
export type RoutingConflictPolicy = (typeof routing_conflict_policies)[number];

// Workaround: X-App reads a choice as plain text, so the mode is narrowed here.
export type RoutingRule = Omit<EntityRecord<typeof routing_rule.fields>, "condition" | "mode"> & { condition: TagRule; mode: RoutingRuleMode };

export type RoutingRuleUpdate = Partial<Pick<RoutingRule, "name" | "condition" | "target_node_id" | "enabled" | "mode" | "sync_external">>;
export type RoutingRuleInput = RoutingRuleUpdate & Pick<RoutingRule, "name" | "condition" | "target_node_id">;

// ── Preview & pending moves ──────────────────────────────────────────────────

export const pending_move_reasons = ["preview", "conflict"] as const;
export type PendingMoveReason = (typeof pending_move_reasons)[number];

export const pending_move_statuses = ["pending", "applied", "dismissed", "failed"] as const;
export type PendingMoveStatus = (typeof pending_move_statuses)[number];

export interface ExternalTarget {
  collector: string;
  container_id: string;
  label: string;
}

export interface RoutingActionPreview {
  item_id: string;
  item_title: string;
  collector: string;
  rule_id: string;
  rule_name: string;
  target_node_id: string;
  target_node_name: string;
  external_target: ExternalTarget | null;
  action: "auto" | "preview" | "conflict";
  competing_rule_ids: string[];
}

// A queued move with the names of its item, rule and target node beside their ids.
export type PendingMove = Omit<EntityRecord<typeof pending_move.fields>, "reason" | "status" | "competing_rule_ids"> & {
  reason: PendingMoveReason;
  status: PendingMoveStatus;
  competing_rule_ids: string[];
  item_title: string;
  rule_name: string;
  target_node_name: string;
};

export interface RoutingRunReport {
  evaluated: number;
  applied: number;
  queued: number;
  conflicts: number;
  errors: string[];
}
