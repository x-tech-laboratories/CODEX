// X-Tasks-style sidebar: each Tag Group is a first-class tree heading with horizontal separators, nested Tags and
// dynamic Rule Tags with live counts, inline tag creation, and drag-and-drop reordering.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useMemo, useState, type FormEvent } from "react";
import { ColorDot } from "@x-tech-laboratories/x-app/web/react/badges";
import { open_context_menu } from "@x-tech-laboratories/x-app/web/react/menus";
import { use_pref } from "@x-tech-laboratories/x-app/web/react/prefs";
import { Tree, type DropPlacement, type TreeMove } from "@x-tech-laboratories/x-app/web/react/tree";
import { Plus } from "lucide-react";

import type { Tag, TagGroup } from "../../shared/tags/model.ts";
import { calls, succeeds, use_data } from "../api.ts";
import { build_unified_entries, count_entries_for_tag, tag_view_href } from "../unified/model.ts";
import { open_tag_dialog, open_tag_group_dialog } from "./TagDialogs.tsx";

// ── Rows ─────────────────────────────────────────────────────────────────────

type SidebarRow =
  | { id: string; parent_id: null; position: number; kind: "group"; group: TagGroup }
  | { id: string; parent_id: string; position: number; kind: "tag"; tag: Tag };

interface NewTagSpot {
  group_id: string;
  parent_id: string | null;
}

const collapsed_pref = "codex-tag-sidebar-collapsed";

function is_string_list(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

// ── Sidebar ──────────────────────────────────────────────────────────────────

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

  const [collapsed, set_collapsed] = use_pref<string[]>(collapsed_pref, [], is_string_list);
  const [new_spot, set_new_spot] = useState<NewTagSpot | null>(null);
  const [new_name, set_new_name] = useState("");

  const data = loaded.data;
  const tag_groups = data?.tag_groups ?? [];
  const tags = data?.tags ?? [];
  const contexts = data?.contexts ?? [];

  const entries = useMemo(() => (data ? build_unified_entries(data) : []), [data]);
  const counts = useMemo(() => new Map(tags.map((tag) => [tag.id, count_entries_for_tag(entries, tag, tags)])), [entries, tags]);

  const rows: SidebarRow[] = [
    ...tag_groups.map((group): SidebarRow => ({ id: group.id, parent_id: null, position: group.position, kind: "group", group })),
    ...tags.map((tag): SidebarRow => ({ id: tag.id, parent_id: tag.parent_id ?? tag.group_id, position: tag.position, kind: "tag", tag })),
  ];

  const selected_set = new Set(selected_tag_ids);

  const open_group_or_tag = (id: string) => {
    if (collapsed.includes(id)) set_collapsed(collapsed.filter((each) => each !== id));
  };

  const add_tag_at = (spot: NewTagSpot) => {
    const group = tag_groups.find((each) => each.id === spot.group_id);
    open_group_or_tag(spot.parent_id ?? spot.group_id);
    if (group?.is_rule) {
      open_tag_dialog({ group_id: spot.group_id, parent_id: spot.parent_id, is_rule_group: true, tags, groups: tag_groups, contexts });
      return;
    }
    set_new_spot(spot);
    set_new_name("");
  };

  const stop_new = () => {
    set_new_spot(null);
    set_new_name("");
  };

  const submit_new = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = new_name.trim();
    if (trimmed && new_spot) {
      void succeeds(() => calls().add_tag({ name: trimmed, group_id: new_spot.group_id, parent_id: new_spot.parent_id }));
    }
    stop_new();
  };

  const new_item = new_spot
    ? {
        parent_id: new_spot.parent_id ?? new_spot.group_id,
        form: (
          <form onSubmit={submit_new}>
            <input
              value={new_name}
              onChange={(event) => set_new_name(event.target.value)}
              onKeyDown={(event) => event.key === "Escape" && stop_new()}
              onBlur={stop_new}
              placeholder="New tag"
              aria-label="New tag"
              autoFocus
            />
          </form>
        ),
      }
    : undefined;

  const can_drop = (dragged: SidebarRow, target: SidebarRow, placement: DropPlacement): boolean => {
    if (dragged.kind === "group") return target.kind === "group" && placement !== "inside";
    if (target.kind === "group") return placement === "inside";
    return true;
  };

  const on_move = (row: SidebarRow, move: TreeMove) => {
    if (row.kind === "group") {
      void succeeds(() => calls().move_tag_group(row.group.id, move.position));
      return;
    }
    const target_group_id = move.parent_id;
    if (target_group_id && tag_groups.some((group) => group.id === target_group_id)) {
      void succeeds(() => calls().move_tag(row.tag.id, null, move.position, target_group_id));
      return;
    }
    const parent_tag = tags.find((tag) => tag.id === move.parent_id);
    void succeeds(() => calls().move_tag(row.tag.id, parent_tag ? parent_tag.id : null, move.position, parent_tag?.group_id ?? row.tag.group_id));
  };

  const select_tag = (tag: Tag, multi: boolean) => {
    if (!multi) {
      window.location.hash = tag_view_href([tag.id]).slice(1);
      return;
    }
    const next = selected_set.has(tag.id) ? selected_tag_ids.filter((id) => id !== tag.id) : [...selected_tag_ids, tag.id];
    window.location.hash = tag_view_href(next).slice(1);
  };

  // Clicking a group heading folds or unfolds its tags; clicking a tag filters by it.
  const select_row = (row: SidebarRow) => {
    if (row.kind === "tag") {
      select_tag(row.tag, false);
      return;
    }
    const next = new Set(collapsed);
    if (next.has(row.id)) next.delete(row.id);
    else next.add(row.id);
    set_collapsed([...next]);
  };

  return (
    <nav className="tag-sidebar" aria-label="Filters and tags">
      <Tree<SidebarRow>
        items={rows}
        label="Tags"
        row_class={(row) => (row.kind === "group" ? "tree-heading" : undefined)}
        render_item={(row) =>
          row.kind === "group" ? (
            row.group.name
          ) : (
            <span
              className="tag-sidebar-tag"
              onClick={(event) => {
                if (event.ctrlKey || event.metaKey) {
                  event.stopPropagation();
                  select_tag(row.tag, true);
                }
              }}
            >
              {row.tag.color && <ColorDot color={row.tag.color} />}
              {row.tag.icon && <span>{row.tag.icon}</span>}
              <span>{row.tag.name}</span>
            </span>
          )
        }
        render_extra={(row) => {
          const spot = row.kind === "group" ? { group_id: row.group.id, parent_id: null } : { group_id: row.tag.group_id, parent_id: row.tag.id };
          const count = row.kind === "tag" ? (counts.get(row.tag.id) ?? 0) : 0;
          const name = row.kind === "group" ? row.group.name : row.tag.name;
          return (
            <>
              {row.kind === "tag" && row.tag.rule && (
                <span className="muted" title="Rule tag: matches automatically">
                  ƒ
                </span>
              )}
              {count > 0 && <span>{count}</span>}
              <button
                type="button"
                className="icon hover-reveal no-room"
                aria-label={row.kind === "group" ? `Add a tag to ${name}` : `Add a tag inside ${name}`}
                onClick={(event) => {
                  event.stopPropagation();
                  add_tag_at(spot);
                }}
              >
                +
              </button>
            </>
          );
        }}
        name_of={(row) => (row.kind === "group" ? row.group.name : row.tag.name)}
        collapsed={new Set(collapsed)}
        on_collapsed_change={(next) => set_collapsed([...next])}
        selected_ids={selected_set}
        on_select={select_row}
        on_activate={(row) => {
          if (row.kind === "group") open_tag_group_dialog(row.group);
          else {
            const group = tag_groups.find((each) => each.id === row.tag.group_id);
            open_tag_dialog({ tag: row.tag, group_id: row.tag.group_id, parent_id: row.tag.parent_id, is_rule_group: Boolean(group?.is_rule), tags, groups: tag_groups, contexts });
          }
        }}
        allow_inside
        can_drop={can_drop}
        on_move={on_move}
        new_item={new_item}
        on_context_menu={(event, row) => {
          if (row.kind === "tag") {
            const tag = row.tag;
            const group = tag_groups.find((each) => each.id === tag.group_id);
            open_context_menu(event, [
              { label: "Edit tag…", run: () => open_tag_dialog({ tag, group_id: tag.group_id, parent_id: tag.parent_id, is_rule_group: Boolean(group?.is_rule), tags, groups: tag_groups, contexts }) },
              { label: "Add sub-tag", run: () => add_tag_at({ group_id: tag.group_id, parent_id: tag.id }) },
              { label: "Delete tag", run: () => void succeeds(() => calls().remove_tag(tag.id), `Deleted ${tag.name}.`), danger: true, separator_before: true },
            ]);
            return;
          }
          const group = row.group;
          const index = tag_groups.findIndex((each) => each.id === group.id);
          const above = tag_groups[index - 1];
          const below = tag_groups[index + 1];
          const above_two = tag_groups[index - 2];
          const below_two = tag_groups[index + 2];
          open_context_menu(event, [
            { label: "Edit group…", run: () => open_tag_group_dialog(group) },
            { label: group.is_rule ? "Add rule tag…" : "Add tag", run: () => add_tag_at({ group_id: group.id, parent_id: null }) },
            ...(above ? [{ label: "Move up", run: () => void succeeds(() => calls().move_tag_group(group.id, above_two ? (above.position + above_two.position) / 2 : above.position - 1)) }] : []),
            ...(below ? [{ label: "Move down", run: () => void succeeds(() => calls().move_tag_group(group.id, below_two ? (below.position + below_two.position) / 2 : below.position + 1)) }] : []),
            { label: "Delete group", run: () => void succeeds(() => calls().remove_tag_group(group.id), `Deleted ${group.name}.`), danger: true, separator_before: true },
          ]);
        }}
      />

      <div className="sidebar-add-group">
        <button type="button" className="sidebar-add-group-button" onClick={() => open_tag_group_dialog()}>
          <Plus size={14} /> New group
        </button>
      </div>
    </nav>
  );
}
