// The container type: a category node in the tree (such as a PARA bucket) that correlates containers across external
// apps and serves as a target for rule-based automatic sorting.

// ── Imports ──────────────────────────────────────────────────────────────────

import { z } from "zod";

import { register_entry_type } from "../entries/types.ts";
import { container_roles, container_sync_directions, container_type } from "./model.ts";

// ── Type ─────────────────────────────────────────────────────────────────────

export const container_binding_schema = z.strictObject({
  id: z.string().min(1),
  collector: z.string().min(1),
  container_id: z.string().min(1),
  label: z.string().default(""),
  direction: z.enum(container_sync_directions).default("both"),
});

export const container_attributes = z.strictObject({
  role: z.enum(container_roles).default("custom"),
  bindings: z.array(container_binding_schema).default([]),
});

register_entry_type({
  name: container_type,
  description:
    "A category container node (such as a PARA Project, Area, Resource, or Archive) that correlates containers across external apps (bookmark folders, disk directories, task groups, email folders) for cross-app organization and rule-based sorting.",
  attributes: container_attributes,
});
