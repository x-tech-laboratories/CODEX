// CODEX adapter over X-App's shared TagSidebar: binds CODEX's tag groups, tags, live counts, rule-tag dialogs,
// and tag-route navigation while leaving tree rendering, separators, drag-and-drop, and context menus to X-App.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useMemo } from "react";
import { TagSidebar as SharedTagSidebar, type SidebarTag } from "@x-tech-laboratories/x-app/web/react/tag_sidebar";

import type { Tag } from "../../shared/tags/model.ts";
import { calls, succeeds, use_data } from "../api.ts";
import { build_unified_entries, count_entries_for_tag, tag_view_href } from "../unified/model.ts";
import { open_tag_dialog, open_tag_group_dialog } from "./TagDialogs.tsx";

// ── Sidebar ──────────────────────────────────────────────────────────────────

interface CodexSidebarTag extends SidebarTag {
  raw: Tag;
}

// The place a sort key of X-App's tree falls at among the others it is moved between, which the move calls take. A key
// equal to a place some of them share was dropped between two of those, so it goes after the first of them.
// Workaround: X-App's sidebar giving the place itself is on its branch entity-tree-gaps, unreleased.
export function place_among(others: readonly { position: number }[], position: number): number {
  const before = others.filter((each) => each.position < position).length;
  return others.some((each) => each.position === position) ? before + 1 : before;
}

export function TagSidebar({ selected_tag_ids }: { selected_tag_ids: readonly string[] }) {
  const loaded = use_data(async (api) => {
    const [tag_groups, tags, assignments, contexts, items] = await Promise.all([
      api.list_tag_groups(),
      api.list_tags(),
      api.list_tag_assignments(),
      api.list_contexts(false),
      api.list_filed_items(),
    ]);
    return { tag_groups, tags, assignments, contexts, items };
  });

  const data = loaded.data;
  const tag_groups = data?.tag_groups ?? [];
  const tags = data?.tags ?? [];
  const contexts = data?.contexts ?? [];

  const entries = useMemo(() => (data ? build_unified_entries(data) : []), [data]);
  const counts = useMemo(() => new Map(tags.map((tag) => [tag.id, count_entries_for_tag(entries, tag, tags)])), [entries, tags]);
  const sidebar_tags: CodexSidebarTag[] = useMemo(
    () =>
      tags.map((tag) => ({
        id: tag.id,
        group_id: tag.group_id,
        parent_id: tag.parent_id,
        name: tag.name,
        color: tag.color,
        icon: tag.icon,
        position: tag.position,
        is_rule: tag.rule !== null,
        raw: tag,
      })),
    [tags],
  );

  const selected_set = useMemo(() => new Set(selected_tag_ids), [selected_tag_ids]);

  return (
    <SharedTagSidebar
      groups={tag_groups}
      tags={sidebar_tags}
      selected_ids={selected_set}
      counts={counts}
      collapsed_pref="codex-tag-sidebar-collapsed"
      on_select_tag={(tag, multi) => {
        if (!multi) {
          window.location.hash = tag_view_href([tag.id]).slice(1);
          return;
        }
        const next = selected_set.has(tag.id) ? selected_tag_ids.filter((id) => id !== tag.id) : [...selected_tag_ids, tag.id];
        window.location.hash = tag_view_href(next).slice(1);
      }}
      on_add_group={() => open_tag_group_dialog()}
      on_edit_group={(group) => open_tag_group_dialog(group)}
      on_delete_group={(group) => void succeeds(() => calls().remove_tag_group(group.id), `Deleted ${group.name}.`)}
      on_move_group={(group, position) => void succeeds(() => calls().move_tag_group(group.id, place_among(tag_groups.filter((each) => each.id !== group.id), position)))}
      on_quick_add_tag={(spot, name) => void succeeds(() => calls().add_tag({ name, group_id: spot.group_id, parent_id: spot.parent_id }))}
      on_add_rule_tag={(spot) =>
        open_tag_dialog({ group_id: spot.group_id, parent_id: spot.parent_id, is_rule_group: true, tags, groups: tag_groups, contexts })
      }
      on_edit_tag={(tag) => {
        const group = tag_groups.find((each) => each.id === tag.group_id);
        open_tag_dialog({
          tag: tag.raw,
          group_id: tag.group_id,
          parent_id: tag.parent_id,
          is_rule_group: Boolean(group?.is_rule),
          tags,
          groups: tag_groups,
          contexts,
        });
      }}
      on_delete_tag={(tag) => void succeeds(() => calls().remove_tag(tag.id), `Deleted ${tag.name}.`)}
      on_move_tag={(tag, parent_id, position, group_id) => {
        const beside = tags.filter((each) => each.id !== tag.id && each.group_id === group_id && each.parent_id === parent_id);
        void succeeds(() => calls().move_tag(tag.id, parent_id, place_among(beside, position), group_id));
      }}
    />
  );
}
