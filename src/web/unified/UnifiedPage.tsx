// Unified X-Tasks-style main view for #/all and #/tag/<ids>: one hierarchical list of all contexts and filed items
// (without task checkboxes), tag chips, quick search, and a per-view layout switcher (List, Table, Kanban, Cards, Graph).

// ── Imports ──────────────────────────────────────────────────────────────────

import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Chip, Chips, ColorDot } from "@x-tech-laboratories/x-app/web/react/badges";
import { Segmented } from "@x-tech-laboratories/x-app/web/react/controls";
import { confirm_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { PageHeading } from "@x-tech-laboratories/x-app/web/react/layout";
import { MenuList, open_context_menu, Popover } from "@x-tech-laboratories/x-app/web/react/menus";
import { use_pref } from "@x-tech-laboratories/x-app/web/react/prefs";
import { Empty, Loaded } from "@x-tech-laboratories/x-app/web/react/states";
import type { DropPlacement } from "@x-tech-laboratories/x-app/web/react/table";
import { Tree } from "@x-tech-laboratories/x-app/web/react/tree";
import { TreeFoldButtons } from "@x-tech-laboratories/x-app/web/react/view_controls";
import { use_watch } from "@x-tech-laboratories/x-app/web/react/watch";
import { ChevronDown, ExternalLink, Plus, Tag as TagIcon } from "lucide-react";

import { global_context_id, type ContextSummary } from "../../shared/contexts/model.ts";
import { default_view_layout, type Tag, type TagGroup, type ViewLayout, type ViewLayoutMode } from "../../shared/tags/model.ts";
import { calls, set_setting, succeeds, use_data, use_settings } from "../api.ts";
import { bulk_tag_dialog, context_href, context_menu, move_destination_dialog, move_filed_item_raw, move_tree_node_raw, new_context, remove_tree_node_raw } from "../contexts/actions.tsx";
import { add_item_dialog } from "../contexts/AddItemDialog.tsx";
import { look_of } from "../contexts/kinds.tsx";
import { TypeDot } from "../contexts/NodeTree.tsx";
import { GraphPanel, open_new_entity_dialog } from "../graph/GraphPanel.tsx";
import { open_tag_picker_dialog } from "../tags/TagDialogs.tsx";
import { CardsView } from "./CardsView.tsx";
import { KanbanView } from "./KanbanView.tsx";
import {
  build_unified_entries,
  context_path_names,
  filter_unified_entries,
  get_unified_query,
  group_unified_entries,
  grouping_options,
  item_href,
  remember_list_hash,
  tag_view_href,
  unified_query_watch,
  visible_tags_for_entry,
  type UnifiedEntry,
} from "./model.ts";
import { build_table_rows, TableView, type TableTreeRow } from "./TableView.tsx";

// ── Hierarchy rows ───────────────────────────────────────────────────────────

interface UnifiedTreeRow {
  id: string;
  parent_id: string | null;
  position: number;
  entry: UnifiedEntry;
  clone_under: string | null;
}

const collapsed_pref = "codex-unified-list-collapsed";
const table_expanded_pref = "codex-unified-table-expanded";

function is_string_list(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

// Builds a unified collapsible tree of all non-global context nodes and every filed item nested beneath its contexts.
function build_hierarchy_rows(entries: readonly UnifiedEntry[]): UnifiedTreeRow[] {
  const node_ids = new Set(entries.filter((entry) => entry.target_kind === "node").map((entry) => entry.id));
  const rows: UnifiedTreeRow[] = [];

  for (const entry of entries) {
    if (entry.target_kind === "node" && entry.node) {
      const home_parent = entry.node.parent_id && entry.node.parent_id !== global_context_id && node_ids.has(entry.node.parent_id) ? entry.node.parent_id : null;
      rows.push({
        id: entry.key,
        parent_id: home_parent ? `node:${home_parent}` : null,
        position: entry.node.position,
        entry,
        clone_under: null,
      });
      for (const extra_parent of entry.node.also_under) {
        if (extra_parent !== global_context_id && node_ids.has(extra_parent)) {
          rows.push({
            id: `${entry.key}@${extra_parent}`,
            parent_id: `node:${extra_parent}`,
            position: Number.MAX_SAFE_INTEGER,
            entry,
            clone_under: extra_parent,
          });
        }
      }
      continue;
    }

    if (entry.target_kind === "item" && entry.item) {
      const valid_parents = entry.item.node_ids.filter((id) => id !== global_context_id && node_ids.has(id));
      if (valid_parents.length === 0) {
        rows.push({ id: entry.key, parent_id: null, position: 100000, entry, clone_under: null });
      } else {
        valid_parents.forEach((parent_id, index) => {
          rows.push({
            id: index === 0 ? entry.key : `${entry.key}@${parent_id}`,
            parent_id: `node:${parent_id}`,
            position: 100000 + index,
            entry,
            clone_under: index === 0 ? null : parent_id,
          });
        });
      }
    }
  }

  return rows;
}

function open_entry_detail(entry: UnifiedEntry): void {
  remember_list_hash(window.location.hash || "#/all");
  if (entry.collector === "conversation" && entry.item?.source_id) {
    window.location.hash = `/conversation/${encodeURIComponent(entry.item.source_id)}`;
    return;
  }
  if (entry.collector === "blueprint" && entry.item?.source_id) {
    window.location.hash = `/blueprint/${encodeURIComponent(entry.item.source_id)}`;
    return;
  }
  window.location.hash = entry.target_kind === "node" ? context_href(entry.id).slice(1) : item_href(entry.id).slice(1);
}

// ── Row rendering ────────────────────────────────────────────────────────────

function EntryRowContent({
  entry,
  tags,
  groups,
  contexts,
  show_path,
  is_clone,
  selected = false,
  on_toggle_select,
}: {
  entry: UnifiedEntry;
  tags: Tag[];
  groups: TagGroup[];
  contexts: ContextSummary[];
  show_path: boolean;
  is_clone: boolean;
  selected?: boolean;
  on_toggle_select?: (shift: boolean) => void;
}) {
  const row_tags = visible_tags_for_entry(entry, tags);
  const path = show_path && entry.subject.parent_ids[0] ? context_path_names(entry.subject.parent_ids[0], contexts) : [];

  return (
    <div className={is_clone ? "unified-row is-clone" : "unified-row"}>
      <span className="unified-row-main">
        {on_toggle_select && (
          <input
            type="checkbox"
            className="unified-row-check"
            checked={selected}
            onChange={() => on_toggle_select(false)}
            onClick={(event) => event.stopPropagation()}
            aria-label={`Select ${entry.title}`}
          />
        )}
        {entry.target_kind === "node" ? <TypeDot type={entry.kind} /> : <Icon icon={look_of(entry.kind).icon} />}
        <span className="unified-row-title">{entry.title}</span>
        {is_clone && <span className="muted small">also here</span>}
        {entry.target_kind === "item" && <Badge>{look_of(entry.kind).singular}</Badge>}
        {entry.collector && <span className="muted small">{entry.collector}</span>}
        {path.length > 0 && <span className="muted small">{path.join(" / ")}</span>}
      </span>
      <span className="unified-row-meta">
        {row_tags.length > 0 && (
          <Chips inline>
            {row_tags.map((tag) => (
              <Chip key={tag.id}>
                {tag.color && <ColorDot color={tag.color} />}
                {tag.icon ? `${tag.icon} ` : ""}
                {tag.name}
              </Chip>
            ))}
          </Chips>
        )}
        {entry.uri && (
          <a
            href={entry.uri}
            target="_blank"
            rel="noreferrer"
            className="icon unified-row-action"
            title="Open link"
            aria-label={`Open ${entry.title}`}
            onClick={(event) => event.stopPropagation()}
          >
            <ExternalLink size={13} />
          </a>
        )}
        <button
          type="button"
          className="icon unified-row-action"
          title="Tags"
          aria-label={`Tag ${entry.title}`}
          onClick={(event) => {
            event.stopPropagation();
            open_tag_picker_dialog({
              target_id: entry.id,
              title: entry.title,
              groups,
              tags,
              current_tag_ids: entry.subject.tag_ids,
            });
          }}
        >
          <TagIcon size={13} />
        </button>
      </span>
    </div>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

const view_modes: { value: ViewLayoutMode; label: string }[] = [
  { value: "list", label: "List" },
  { value: "table", label: "Table" },
  { value: "kanban", label: "Kanban" },
  { value: "cards", label: "Cards" },
  { value: "graph", label: "Graph" },
];

export function UnifiedPage({ selected_tag_ids }: { selected_tag_ids: readonly string[] }) {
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

  const settings = use_settings();
  use_watch(unified_query_watch);
  const query = get_unified_query();
  const [collapsed, set_collapsed] = use_pref<string[]>(collapsed_pref, [], is_string_list);
  const [saved_table_expanded, set_saved_table_expanded] = use_pref<string[] | null>(
    table_expanded_pref,
    null,
    (value): value is string[] | null => value === null || is_string_list(value),
  );

  const view_key = selected_tag_ids.length === 0 ? "all" : `tag:${[...selected_tag_ids].sort().join(",")}`;

  useEffect(() => {
    remember_list_hash(tag_view_href(selected_tag_ids));
  }, [selected_tag_ids]);

  const saved_layouts = (settings.data?.view_layouts as Record<string, ViewLayout> | undefined) ?? {};
  const fallback_layout = (settings.data?.default_view_layout as ViewLayout | undefined) ?? default_view_layout;
  const active_layout: ViewLayout = saved_layouts[view_key] ?? fallback_layout;

  const save_layout = (next_layout: ViewLayout) => {
    void succeeds(() => set_setting("view_layouts", { ...saved_layouts, [view_key]: next_layout }));
  };

  const set_mode = (mode: ViewLayoutMode) => {
    save_layout({ ...active_layout, layout: mode });
  };

  const data = loaded.data;
  const tag_groups = data?.tag_groups ?? [];
  const tags = data?.tags ?? [];
  const contexts = data?.contexts ?? [];

  const all_entries = useMemo(() => (data ? build_unified_entries(data) : []), [data]);
  const filtered_entries = useMemo(() => filter_unified_entries(all_entries, selected_tag_ids, tags, query), [all_entries, selected_tag_ids, tags, query]);
  const active_tags = useMemo(() => selected_tag_ids.map((id) => tags.find((tag) => tag.id === id)).filter((tag): tag is Tag => tag !== undefined), [selected_tag_ids, tags]);

  const is_filtered = selected_tag_ids.length > 0 || query.trim().length > 0;
  const group_by = active_layout.group_by && active_layout.group_by !== "none" ? active_layout.group_by : null;
  const tree_rows = useMemo(() => (is_filtered || group_by ? [] : build_hierarchy_rows(filtered_entries)), [filtered_entries, is_filtered, group_by]);
  const list_groups = useMemo(
    () => (group_by && active_layout.layout === "list" ? group_unified_entries(filtered_entries, group_by, tags, tag_groups, contexts, false) : []),
    [filtered_entries, group_by, active_layout.layout, tags, tag_groups, contexts],
  );
  const table_tree = useMemo(
    () => build_table_rows(filtered_entries, is_filtered, group_by, tags, tag_groups, contexts),
    [filtered_entries, is_filtered, group_by, tags, tag_groups, contexts],
  );

  // Parent ids that can be collapsed/expanded in the current List or Table view.
  const list_parent_ids = useMemo(() => {
    const parents = new Set<string>();
    for (const row of tree_rows) if (row.parent_id) parents.add(row.parent_id);
    return [...parents];
  }, [tree_rows]);

  const collapsed_set = useMemo(() => new Set(collapsed), [collapsed]);
  const table_expanded = saved_table_expanded === null ? table_tree.all_parent_ids : saved_table_expanded;
  const table_expanded_set = useMemo(() => new Set(table_expanded), [table_expanded]);

  const active_parent_ids =
    active_layout.layout === "list" && !is_filtered && !group_by
      ? list_parent_ids
      : active_layout.layout === "table"
        ? table_tree.all_parent_ids
        : [];
  const has_expanded_parent =
    active_layout.layout === "table"
      ? active_parent_ids.some((id) => table_expanded_set.has(id))
      : active_parent_ids.some((id) => !collapsed_set.has(id));
  const has_collapsed_parent =
    active_layout.layout === "table"
      ? active_parent_ids.some((id) => !table_expanded_set.has(id))
      : active_parent_ids.some((id) => collapsed_set.has(id));

  const collapse_all = () => {
    if (active_layout.layout === "table") set_saved_table_expanded([]);
    else set_collapsed([...new Set([...collapsed, ...active_parent_ids])]);
  };

  const expand_all = () => {
    if (active_layout.layout === "table") set_saved_table_expanded([...table_tree.all_parent_ids]);
    else {
      const to_open = new Set(active_parent_ids);
      set_collapsed(collapsed.filter((id) => !to_open.has(id)));
    }
  };

  const is_kanban = active_layout.layout === "kanban";
  const group_choices = useMemo(() => grouping_options(tag_groups, !is_kanban), [tag_groups, is_kanban]);
  const default_kanban_group = tag_groups.find((group) => !group.is_rule) ? `group:${tag_groups.find((group) => !group.is_rule)!.id}` : "kind";
  const current_group_value = is_kanban ? (group_by && group_choices.some(([val]) => val === group_by) ? group_by : default_kanban_group) : (group_by ?? "none");

  const title = active_tags.length === 0 ? "All" : active_tags.map((tag) => (tag.icon ? `${tag.icon} ${tag.name}` : tag.name)).join(" + ");

  const open_entry_menu = (event: React.MouseEvent<HTMLElement>, entry: UnifiedEntry) => {
    if (entry.target_kind === "node" && entry.node) {
      open_context_menu(event, [
        { label: "Open details", run: () => open_entry_detail(entry) },
        {
          label: "Tags…",
          run: () =>
            open_tag_picker_dialog({
              target_id: entry.id,
              title: entry.title,
              groups: tag_groups,
              tags,
              current_tag_ids: entry.subject.tag_ids,
            }),
        },
        ...context_menu(entry.node),
      ]);
      return;
    }
    open_context_menu(event, [
      { label: "Open details", run: () => open_entry_detail(entry) },
      ...(entry.uri ? [{ label: "Open link", run: () => window.open(entry.uri, "_blank", "noreferrer") }] : []),
      {
        label: "Tags…",
        run: () =>
          open_tag_picker_dialog({
            target_id: entry.id,
            title: entry.title,
            groups: tag_groups,
            tags,
            current_tag_ids: entry.subject.tag_ids,
          }),
      },
    ]);
  };

  const [new_menu_open, set_new_menu_open] = useState(false);
  const new_button_ref = useRef<HTMLButtonElement>(null);
  const [selected_keys, set_selected_keys] = useState<Set<string>>(new Set());
  const anchor_key = useRef<string | null>(null);

  const visible_key_order = useMemo(() => filtered_entries.map((entry) => entry.key), [filtered_entries]);
  const selected_entries = useMemo(() => filtered_entries.filter((entry) => selected_keys.has(entry.key)), [filtered_entries, selected_keys]);
  const selected_nodes = useMemo(() => selected_entries.filter((entry) => entry.target_kind === "node"), [selected_entries]);

  const toggle_select = (key: string, shift: boolean) => {
    set_selected_keys((prev) => {
      const next = new Set(prev);
      if (shift && anchor_key.current) {
        const start = visible_key_order.indexOf(anchor_key.current);
        const end = visible_key_order.indexOf(key);
        if (start >= 0 && end >= 0) {
          const [low, high] = start <= end ? [start, end] : [end, start];
          for (let i = low; i <= high; i++) next.add(visible_key_order[i]!);
          return next;
        }
      }
      if (next.has(key)) next.delete(key);
      else next.add(key);
      anchor_key.current = key;
      return next;
    });
  };

  const toggle_all_selected = () => {
    if (selected_entries.length === filtered_entries.length && filtered_entries.length > 0) set_selected_keys(new Set());
    else set_selected_keys(new Set(visible_key_order));
  };

  const move_one_entry_raw = async (entry: UnifiedEntry, from_parent: string | null, to_parent: string | null, position: number | null) => {
    if (entry.target_kind === "node") {
      if (entry.id === to_parent) return;
      await move_tree_node_raw({ id: entry.id, type: entry.kind }, to_parent, position);
      return;
    }
    if (entry.target_kind === "item" && entry.item) {
      await move_filed_item_raw(entry.item, from_parent, to_parent);
    }
  };

  const bulk_move_selected = () => {
    const excluded = new Set(selected_nodes.map((entry) => entry.id));
    move_destination_dialog({
      title: `Move ${selected_entries.length} selected`,
      contexts,
      excluded_ids: excluded,
      on_move: async (parent_id) => {
        const ok = await succeeds(async () => {
          for (const entry of selected_entries) await move_one_entry_raw(entry, null, parent_id, null);
        }, `Moved ${selected_entries.length} selected.`);
        if (ok) set_selected_keys(new Set());
      },
    });
  };

  const bulk_tag_selected = () => {
    bulk_tag_dialog({
      targets: selected_entries.map((entry) => ({ id: entry.id, tag_ids: entry.subject.tag_ids })),
      groups: tag_groups,
      tags,
    });
  };

  const bulk_archive_selected = () => {
    if (selected_nodes.length === 0) return;
    void succeeds(async () => {
      for (const entry of selected_nodes) await calls().set_context_archived(entry.id, true);
    }, `Archived ${selected_nodes.length} ${selected_nodes.length === 1 ? "node" : "nodes"}.`).then((ok) => {
      if (ok) set_selected_keys(new Set());
    });
  };

  const bulk_delete_selected = () => {
    const item_count = selected_entries.length - selected_nodes.length;
    const parts = [
      ...(selected_nodes.length > 0 ? [`delete ${selected_nodes.length} ${selected_nodes.length === 1 ? "node" : "nodes"}`] : []),
      ...(item_count > 0 ? [`unfile ${item_count} ${item_count === 1 ? "item" : "items"}`] : []),
    ];
    confirm_dialog({
      title: `Remove ${selected_entries.length} selected?`,
      message: `This will ${parts.join(" and ")}. External items stay in their own apps.`,
      confirm_label: "Remove",
      danger: true,
      run: async () => {
        const ok = await succeeds(async () => {
          for (const entry of selected_entries) {
            if (entry.target_kind === "node") {
              await remove_tree_node_raw({ id: entry.id, type: entry.kind });
            } else if (entry.item) {
              for (const node_id of entry.item.node_ids) await calls().remove_item(node_id, entry.id);
            }
          }
        }, `Removed ${selected_entries.length} selected.`);
        if (ok) set_selected_keys(new Set());
      },
    });
  };

  const handle_table_drop = (dragged: TableTreeRow, target: TableTreeRow, placement: DropPlacement) => {
    if (!dragged.entry) return;
    const to_parent = target.group ? (target.group.id === "__unfiled__" ? null : target.group.id) : placement === "inside" ? target.entry!.id : target.parent_id;
    if (selected_keys.has(dragged.entry.key) && selected_entries.length > 1) {
      void succeeds(async () => {
        for (const entry of selected_entries) await move_one_entry_raw(entry, null, to_parent, null);
      }, `Moved ${selected_entries.length} selected.`).then((ok) => {
        if (ok) set_selected_keys(new Set());
      });
      return;
    }
    void succeeds(() => move_one_entry_raw(dragged.entry!, dragged.parent_id, to_parent, null));
  };

  return (
    <div className="unified-page">
      <PageHeading
        class_name="inline"
        title={title}
        subtitle={
          <span className="unified-count">
            {filtered_entries.length} {filtered_entries.length === 1 ? "entry" : "entries"}
          </span>
        }
        actions={
          <>
            <button
              ref={new_button_ref}
              type="button"
              aria-haspopup="menu"
              aria-expanded={new_menu_open}
              onClick={() => set_new_menu_open((open) => !open)}
            >
              <Plus size={14} /> New <ChevronDown size={13} />
            </button>
            {new_menu_open && (
              <Popover anchor={new_button_ref.current} label="New" on_close={() => set_new_menu_open(false)}>
                <MenuList
                  items={[
                    { label: "New node", run: () => new_context(null) },
                    { label: "New entity", run: () => open_new_entity_dialog() },
                    { label: "File item", run: () => add_item_dialog(global_context_id, "Global") },
                  ]}
                  on_close={() => set_new_menu_open(false)}
                />
              </Popover>
            )}
            {active_parent_ids.length > 0 && (
              <TreeFoldButtons
                has_expanded={has_expanded_parent}
                has_collapsed={has_collapsed_parent}
                on_collapse_all={collapse_all}
                on_expand_all={expand_all}
              />
            )}
            {active_layout.layout !== "graph" && (
              <select
                className={group_by ? "active" : undefined}
                aria-label="Group by"
                value={current_group_value}
                onChange={(event) => {
                  const next = event.currentTarget.value;
                  save_layout({ ...active_layout, group_by: next === "none" ? null : next });
                }}
              >
                {group_choices.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            )}
            <Segmented<ViewLayoutMode> label="View" choices={view_modes} value={active_layout.layout} on_change={set_mode} />
          </>
        }
      >
        {active_tags.length > 0 && (
          <div className="unified-heading-meta">
            <Chips inline>
              {active_tags.map((tag) => (
                <Chip
                  key={tag.id}
                  on_remove={() => {
                    const next = selected_tag_ids.filter((id) => id !== tag.id);
                    window.location.hash = tag_view_href(next).slice(1);
                  }}
                  remove_label={`Remove ${tag.name} filter`}
                >
                  {tag.color && <ColorDot color={tag.color} />}
                  {tag.icon ? `${tag.icon} ` : ""}
                  {tag.name}
                </Chip>
              ))}
            </Chips>
          </div>
        )}
      </PageHeading>

      {selected_entries.length > 0 && (
        <div className="bulk-action-bar" role="region" aria-label="Bulk actions">
          <span className="bulk-action-count">{selected_entries.length} selected</span>
          <span className="row-actions">
            <button type="button" onClick={bulk_move_selected}>
              Move under…
            </button>
            <button type="button" onClick={bulk_tag_selected}>
              Tags…
            </button>
            {selected_nodes.length > 0 && (
              <button type="button" onClick={bulk_archive_selected}>
                Archive
              </button>
            )}
            <button type="button" className="danger" onClick={bulk_delete_selected}>
              Delete…
            </button>
            <button type="button" className="quiet" onClick={toggle_all_selected}>
              {selected_entries.length === filtered_entries.length ? "Clear" : "Select all"}
            </button>
            {selected_entries.length < filtered_entries.length && (
              <button type="button" className="quiet" onClick={() => set_selected_keys(new Set())}>
                Clear
              </button>
            )}
          </span>
        </div>
      )}

      <Loaded resource={loaded}>
        {() => {
          if (active_layout.layout === "graph") {
            const filter_ids = is_filtered ? new Set(filtered_entries.map((entry) => entry.id)) : null;
            return <GraphPanel context_id={null} filter_ids={filter_ids} label="Graph" />;
          }

          if (filtered_entries.length === 0) {
            return <Empty title={is_filtered ? "Nothing matches this filter." : "No contexts or items yet."} hint={is_filtered ? undefined : "Add a node or file an item to get started."} />;
          }

          if (active_layout.layout === "cards") {
            return (
              <CardsView
                view_key={view_key}
                group_by={group_by}
                entries={filtered_entries}
                tags={tags}
                groups={tag_groups}
                contexts={contexts}
                on_open={open_entry_detail}
                on_menu={open_entry_menu}
              />
            );
          }

          if (active_layout.layout === "table") {
            return (
              <TableView
                roots={table_tree.roots}
                expanded={table_expanded}
                on_expanded_change={set_saved_table_expanded}
                has_tree={!is_filtered || Boolean(group_by)}
                group_by={group_by}
                tags={tags}
                groups={tag_groups}
                contexts={contexts}
                layout={active_layout}
                on_layout_change={save_layout}
                on_open={open_entry_detail}
                on_menu={open_entry_menu}
                selected_keys={selected_keys}
                total_selectable={filtered_entries.length}
                on_toggle_select={toggle_select}
                on_toggle_all={toggle_all_selected}
                on_drop_row={handle_table_drop}
              />
            );
          }

          if (active_layout.layout === "kanban") {
            return (
              <KanbanView
                entries={filtered_entries}
                tags={tags}
                groups={tag_groups}
                contexts={contexts}
                group_by={group_by}
                on_open={open_entry_detail}
                on_menu={open_entry_menu}
              />
            );
          }

          // Grouped List view: collapsible sections per bucket, matching X-Tasks.
          if (group_by) {
            return (
              <div className="unified-grouped-list">
                {list_groups.map((bucket) => (
                  <section key={bucket.id} className="unified-group">
                    <header className="unified-group-header">
                      {bucket.color && <ColorDot color={bucket.color} />}
                      <span className="unified-group-title">{bucket.label}</span>
                      <span className="muted small">{bucket.entries.length}</span>
                    </header>
                    <ul className="unified-flat-list">
                      {bucket.entries.map((entry) => (
                        <li
                          key={`${bucket.id}:${entry.key}`}
                          className={selected_keys.has(entry.key) ? "unified-flat-item is-selected" : "unified-flat-item"}
                          onClick={(event) => {
                            if (event.ctrlKey || event.metaKey || event.shiftKey || selected_entries.length > 0) {
                              toggle_select(entry.key, event.shiftKey);
                              return;
                            }
                            open_entry_detail(entry);
                          }}
                          onContextMenu={(event) => open_entry_menu(event, entry)}
                        >
                          <EntryRowContent
                            entry={entry}
                            tags={tags}
                            groups={tag_groups}
                            contexts={contexts}
                            show_path
                            is_clone={false}
                            selected={selected_keys.has(entry.key)}
                            on_toggle_select={(shift) => toggle_select(entry.key, shift)}
                          />
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            );
          }

          // Default: List view (hierarchical tree when unfiltered, flat with context paths when filtered).
          if (is_filtered) {
            return (
              <ul className="unified-flat-list">
                {filtered_entries.map((entry) => (
                  <li
                    key={entry.key}
                    className={selected_keys.has(entry.key) ? "unified-flat-item is-selected" : "unified-flat-item"}
                    onClick={(event) => {
                      if (event.ctrlKey || event.metaKey || event.shiftKey || selected_entries.length > 0) {
                        toggle_select(entry.key, event.shiftKey);
                        return;
                      }
                      open_entry_detail(entry);
                    }}
                    onContextMenu={(event) => open_entry_menu(event, entry)}
                  >
                    <EntryRowContent
                      entry={entry}
                      tags={tags}
                      groups={tag_groups}
                      contexts={contexts}
                      show_path
                      is_clone={false}
                      selected={selected_keys.has(entry.key)}
                      on_toggle_select={(shift) => toggle_select(entry.key, shift)}
                    />
                  </li>
                ))}
              </ul>
            );
          }

          return (
            <div className="unified-list-card">
              <Tree<UnifiedTreeRow>
                items={tree_rows}
                label="All items"
                render_item={(row) => (
                  <EntryRowContent
                    entry={row.entry}
                    tags={tags}
                    groups={tag_groups}
                    contexts={contexts}
                    show_path={false}
                    is_clone={row.clone_under !== null}
                    selected={selected_keys.has(row.entry.key)}
                    on_toggle_select={row.clone_under === null ? (shift) => toggle_select(row.entry.key, shift) : undefined}
                  />
                )}
                name_of={(row) => row.entry.title}
                collapsed={new Set(collapsed)}
                on_collapsed_change={(next) => set_collapsed([...next])}
                selected_ids={selected_keys}
                on_select={(row) => {
                  if (selected_entries.length > 0) {
                    toggle_select(row.entry.key, false);
                    return;
                  }
                  open_entry_detail(row.entry);
                }}
                allow_inside
                can_drop={(dragged, target, placement) => {
                  if (dragged.clone_under !== null) return false;
                  if (placement === "inside" && (target.entry.target_kind !== "node" || target.clone_under !== null)) return false;
                  return true;
                }}
                on_move={(row, move) => {
                  const to_parent = move.parent_id?.startsWith("node:") ? move.parent_id.slice(5) : null;
                  if (selected_keys.has(row.entry.key) && selected_entries.length > 1) {
                    void succeeds(async () => {
                      for (const entry of selected_entries) await move_one_entry_raw(entry, null, to_parent, null);
                    }, `Moved ${selected_entries.length} selected.`).then((ok) => {
                      if (ok) set_selected_keys(new Set());
                    });
                    return;
                  }
                  const from_parent = row.parent_id?.startsWith("node:") ? row.parent_id.slice(5) : null;
                  void succeeds(() => move_one_entry_raw(row.entry, from_parent, to_parent, move.position));
                }}
                on_context_menu={(event, row) => open_entry_menu(event, row.entry)}
              />
            </div>
          );
        }}
      </Loaded>
    </div>
  );
}
