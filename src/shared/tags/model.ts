// The shapes of custom tag groups, hierarchical tags, rule tags, tag assignments and per-view layouts. The page imports
// only these types and constants.

// ── Targets ──────────────────────────────────────────────────────────────────

// What a tag can be attached to: a node of the tree (context/entry) or a pointer item from a collector.
export const tag_target_kinds = ["node", "item"] as const;
export type TagTargetKind = (typeof tag_target_kinds)[number];

// ── Tag groups and tags ──────────────────────────────────────────────────────

// The preset groups seeded into a database: Area (manual single-choice), Types (rule), and Filters (rule).
export const preset_area_group_id = "area";
export const preset_filters_group_id = "filters";
export const preset_untagged_tag_id = "filter_untagged";
export const preset_unfiled_tag_id = "filter_unfiled";
export const preset_types_group_id = "types";
export const preset_notes_tag_id = "type_note";
export const preset_blueprints_tag_id = "type_blueprint";
export const preset_guidance_tag_id = "type_guidance";
export const preset_jobs_tag_id = "type_job";
export const preset_containers_tag_id = "type_container";

// A named section of tags in the sidebar, such as Area, Status, or Filters.
export interface TagGroup {
  id: string;
  name: string;
  created_at: string;
  position: number;
  // When set, a target holds at most one tag from this group.
  is_single_choice: boolean;
  // When set, every tag in the group is a rule tag that matches dynamically instead of being applied by hand.
  is_rule: boolean;
}

// A custom tag or rule tag inside a group, optionally nested under a parent tag.
export interface Tag {
  id: string;
  name: string;
  created_at: string;
  group_id: string;
  parent_id: string | null;
  position: number;
  // When set, the tag is never applied by hand: it matches every node or item this rule accepts.
  rule: TagRule | null;
  // A colour as #rrggbb that marks the tag wherever it shows, or null for none.
  color: string | null;
  // An emoji or short icon token shown before the tag's name, or null for none.
  icon: string | null;
  // When cleared, the tag is left off list/table/card rows while still filtering and showing in the sidebar and details.
  shows_on_rows: boolean;
}

// A manual tag assignment on a node or external item.
export interface TagAssignment {
  target_id: string;
  tag_id: string;
}

export interface AddTagInput {
  name: string;
  group_id: string;
  parent_id?: string | null;
  rule?: TagRule | null;
  color?: string | null;
  icon?: string | null;
  shows_on_rows?: boolean;
}

export interface UpdateTagInput {
  name: string;
  rule?: TagRule | null;
  color?: string | null;
  icon?: string | null;
  shows_on_rows?: boolean;
}

// ── Tag rules ────────────────────────────────────────────────────────────────

// A rule matches a node or item when all, or any, of its conditions hold; with no conditions it matches everything.
// A nested condition is itself a TagRule, so groups of all/any conditions nest to any depth.
export interface TagRule {
  match: "all" | "any";
  conditions: TagRuleCondition[];
}

export const empty_tag_rule: TagRule = { match: "all", conditions: [] };

// Whose tags a tag, group or tagged condition reads: the subject's own and its ancestor contexts', only its own, or
// only its ancestors'. A condition without one reads self_or_above.
export const tag_holders = ["self_or_above", "self", "above"] as const;
export type TagHolder = (typeof tag_holders)[number];

export type TagRuleCondition =
  | { kind: "target"; target_kind: TagTargetKind }
  | { kind: "kind"; value: string; matches: boolean }
  | { kind: "collector"; value: string; matches: boolean }
  | { kind: "context"; context_id: string; include_beneath: boolean; in_context: boolean }
  | { kind: "unfiled"; is_unfiled: boolean }
  | { kind: "status"; value: string; matches: boolean }
  | { kind: "uri"; text: string; matches: boolean }
  | { kind: "detail"; key: string; text: string; matches: boolean }
  | { kind: "title"; text: string; matches: boolean }
  | { kind: "has_children"; has_children: boolean }
  | { kind: "tag"; tag_id: string; has_tag: boolean; held_by?: TagHolder }
  | { kind: "group"; group_id: string; has_tag: boolean; held_by?: TagHolder }
  | { kind: "tagged"; is_tagged: boolean; held_by?: TagHolder }
  | ({ kind: "nested" } & TagRule);

// ── Per-view layouts ─────────────────────────────────────────────────────────

export const view_layout_modes = ["list", "table", "kanban", "cards", "graph"] as const;
export type ViewLayoutMode = (typeof view_layout_modes)[number];

export interface ViewLayout {
  layout: ViewLayoutMode;
  // Field used to group rows or Kanban columns, such as "kind", "collector", "context", or "group:<id>".
  group_by: string | null;
  sort_by: string | null;
  sort_dir: "asc" | "desc";
  columns: string[];
  hidden_columns?: string[];
  column_widths?: Record<string, number>;
  column_order?: string[];
}

export const default_view_layout: ViewLayout = {
  layout: "list",
  group_by: null,
  sort_by: null,
  sort_dir: "asc",
  columns: [],
};
