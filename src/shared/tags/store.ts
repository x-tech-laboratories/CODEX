// Custom hierarchical tags, tag groups, rule tags, manual tag assignments and per-view layout preferences.

// ── Imports ──────────────────────────────────────────────────────────────────

import { synced_tables } from "@x-tech-laboratories/x-app/drizzle";
import { settings_of } from "@x-tech-laboratories/x-app/settings";
import type { MigrationStep } from "@x-tech-laboratories/x-app/sql";

import { id_of, text } from "../api_schemas.ts";
import { define_feature } from "../feature.ts";
import { migrations } from "./migrations/index.ts";
import { default_view_layout, type ViewLayout } from "./model.ts";
import {
  add_tag,
  add_tag_group,
  ensure_tag_assignments_unified,
  list_tag_assignments,
  list_tag_groups,
  list_tags,
  move_tag,
  move_tag_group,
  remove_tag,
  remove_tag_group,
  seed_preset_container_type,
  seed_preset_filters,
  seed_preset_types,
  tag_target,
  untag_target,
  update_tag,
  update_tag_group,
} from "./records.ts";
import { tag_tables } from "./schema.ts";

// ── Feature ──────────────────────────────────────────────────────────────────

// Preset seeds ran after the initial migrations; slice here so future generated migrations append after them rather
// than shifting existing schema_versions numbers.
const seeded_after = 2;
const tags_steps: MigrationStep[] = [
  ...migrations.slice(0, seeded_after).map((migration) => migration.statements),
  seed_preset_filters,
  seed_preset_types,
  ensure_tag_assignments_unified,
  ...migrations.slice(seeded_after).map((migration) => migration.statements),
  seed_preset_container_type,
];

const rule_schema = {
  type: ["object", "null"],
  description: 'A TagRule object ({ match: "all" | "any", conditions: [...] }) for a rule tag, or null for a manual tag.',
} as const;

const view_layout_settings = settings_of({
  // The default view layout used when a sidebar view has no saved layout of its own.
  default_view_layout,
  // Per-view layout overrides keyed by sidebar view id (such as "all", "inbox", "tag:<id>").
  view_layouts: {} as Record<string, ViewLayout>,
});

export const tags_feature = define_feature({
  id: "tags",
  migrations: tags_steps,
  tables: synced_tables(tag_tables),
  settings: view_layout_settings,
  methods: {
    list_tag_groups,
    add_tag_group,
    update_tag_group,
    move_tag_group,
    remove_tag_group,
    list_tags,
    add_tag,
    update_tag,
    move_tag,
    remove_tag,
    list_tag_assignments,
    tag_target,
    untag_target,
  },
  api: {
    list_tag_groups: {
      description: "Lists all custom tag groups and rule-filter groups in sidebar order.",
      params: [],
    },
    add_tag_group: {
      description: "Creates a new tag group (either manual tags or rule tags).",
      params: [
        { name: "name", schema: text("The group's display name.") },
        { name: "is_rule", schema: { type: "boolean", description: "True when every tag in this group is a dynamic rule tag." }, optional: true },
        { name: "is_single_choice", schema: { type: "boolean", description: "True when a node or item may hold at most one tag from this group." }, optional: true },
      ],
    },
    update_tag_group: {
      description: "Renames a tag group or changes whether it is a rule group or single-choice group.",
      params: [
        { name: "id", schema: id_of("tag group") },
        { name: "name", schema: text("The group's new display name.") },
        { name: "is_rule", schema: { type: "boolean", description: "Whether this group holds rule tags." } },
        { name: "is_single_choice", schema: { type: "boolean", description: "Whether a target holds at most one tag from this group." } },
      ],
    },
    move_tag_group: {
      description: "Reorders a tag group in the sidebar.",
      params: [
        { name: "id", schema: id_of("tag group") },
        { name: "position", schema: { type: "number", description: "The group's new sort position." } },
      ],
    },
    remove_tag_group: {
      description: "Deletes a tag group together with its tags and their assignments.",
      params: [{ name: "id", schema: id_of("tag group") }],
    },
    list_tags: {
      description: "Lists all custom tags and rule tags across every group, including parent_id for nested tags.",
      params: [],
    },
    add_tag: {
      description: "Creates a new custom tag or rule tag inside a tag group, optionally nested under a parent tag.",
      params: [
        {
          name: "input",
          schema: {
            type: "object",
            required: ["name", "group_id"],
            properties: {
              name: text("The tag's display name."),
              group_id: id_of("tag group"),
              parent_id: { type: ["string", "null"], description: "Optional parent tag id inside the same group." },
              rule: rule_schema,
              color: { type: ["string", "null"], description: "Optional #rrggbb colour." },
              icon: { type: ["string", "null"], description: "Optional emoji or icon token." },
              shows_on_rows: { type: "boolean", description: "Whether to display the tag chip on rows (defaults to true)." },
            },
          },
        },
      ],
    },
    update_tag: {
      description: "Updates a tag's name, rule, colour, icon or row visibility.",
      params: [
        { name: "id", schema: id_of("tag") },
        {
          name: "input",
          schema: {
            type: "object",
            required: ["name"],
            properties: {
              name: text("The tag's new display name."),
              rule: rule_schema,
              color: { type: ["string", "null"], description: "Optional #rrggbb colour." },
              icon: { type: ["string", "null"], description: "Optional emoji or icon token." },
              shows_on_rows: { type: "boolean", description: "Whether to display the tag chip on rows." },
            },
          },
        },
      ],
    },
    move_tag: {
      description: "Moves a tag to a new parent, position, or group.",
      params: [
        { name: "id", schema: id_of("tag") },
        { name: "parent_id", schema: { type: ["string", "null"], description: "New parent tag id, or null for top-level in the group." } },
        { name: "position", schema: { type: "number", description: "New sort position." } },
        { name: "group_id", schema: id_of("tag group"), optional: true },
      ],
    },
    remove_tag: {
      description: "Deletes a tag together with its descendant sub-tags and their assignments.",
      params: [{ name: "id", schema: id_of("tag") }],
    },
    list_tag_assignments: {
      description: "Lists manual tag assignments, optionally filtered to a target id.",
      params: [{ name: "target_id", schema: text("The node or external item id."), optional: true }],
    },
    tag_target: {
      description: "Applies a manual tag to a node or external item; replaces any previous tag from the same single-choice group.",
      params: [
        { name: "target_id", schema: text("The node or external item id.") },
        { name: "tag_id", schema: id_of("tag") },
      ],
    },
    untag_target: {
      description: "Removes a manual tag from a node or external item.",
      params: [
        { name: "target_id", schema: text("The node or external item id.") },
        { name: "tag_id", schema: id_of("tag") },
      ],
    },
  },
});
