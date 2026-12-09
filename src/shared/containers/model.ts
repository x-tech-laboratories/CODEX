// The shapes container nodes and cross-app routing hand the page and other programs. The page imports only these types
// and constants.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { TagRule } from "../tags/model.ts";

// ── Containers ───────────────────────────────────────────────────────────────

// The entry type a container node is kept under in the tree.
export const container_type = "container";

// Optional PARA-style category role on a container node.
export const container_roles = ["project", "area", "resource", "archive", "custom"] as const;
export type ContainerRole = (typeof container_roles)[number];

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
  role: ContainerRole;
  bindings: ContainerBinding[];
}

export interface ContainerSummary {
  id: string;
  name: string;
  parent_id: string | null;
  role: ContainerRole;
  bindings: ContainerBinding[];
}

// ── Routing ──────────────────────────────────────────────────────────────────

// Whether a routing rule queues moves for preview/approval or applies them automatically.
export const routing_rule_modes = ["preview", "auto"] as const;
export type RoutingRuleMode = (typeof routing_rule_modes)[number];

// How competing rules for a single-home collector (such as Files or Bookmarks) are resolved.
export const routing_conflict_policies = ["priority", "pause_for_review"] as const;
export type RoutingConflictPolicy = (typeof routing_conflict_policies)[number];

export interface RoutingRule {
  id: string;
  name: string;
  position: number;
  enabled: boolean;
  condition: TagRule;
  target_node_id: string;
  mode: RoutingRuleMode;
  sync_external: boolean;
  created_at: string;
  updated_at: string;
}

export interface RoutingRuleInput {
  name: string;
  condition: TagRule;
  target_node_id: string;
  enabled?: boolean;
  mode?: RoutingRuleMode;
  sync_external?: boolean;
}

export interface RoutingRuleUpdate {
  name?: string;
  condition?: TagRule;
  target_node_id?: string;
  enabled?: boolean;
  mode?: RoutingRuleMode;
  sync_external?: boolean;
}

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

export interface PendingMove {
  id: string;
  item_id: string;
  item_title: string;
  rule_id: string;
  rule_name: string;
  target_node_id: string;
  target_node_name: string;
  collector: string;
  external_container_id: string;
  external_label: string;
  reason: PendingMoveReason;
  competing_rule_ids: string[];
  status: PendingMoveStatus;
  error: string;
  created_at: string;
  decided_at: string;
}

export interface RoutingRunReport {
  evaluated: number;
  applied: number;
  queued: number;
  conflicts: number;
  errors: string[];
}
