// Every binding in one table, or one node's: sorted, filtered, grouped and laid out as the user leaves it, rows picked
// for bulk changes, dragged onto another node's group to move them, and each synced, changed or removed from its row.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { Badge, StateBadge, StatusPill } from "@x-tech-laboratories/x-app/web/react/badges";
import { SearchBox, TreePicker } from "@x-tech-laboratories/x-app/web/react/controls";
import { confirm_dialog } from "@x-tech-laboratories/x-app/web/react/dialog";
import { PathText } from "@x-tech-laboratories/x-app/web/react/layout";
import { MenuButton } from "@x-tech-laboratories/x-app/web/react/menu_button";
import { open_context_menu, type MenuItem } from "@x-tech-laboratories/x-app/web/react/menus";
import { use_pref } from "@x-tech-laboratories/x-app/web/react/prefs";
import { row_actions_column } from "@x-tech-laboratories/x-app/web/react/row_actions";
import { Empty, Loaded } from "@x-tech-laboratories/x-app/web/react/states";
import { DataTable, use_table_layout, type RowGroup, type TableColumn, type TableLayoutValue } from "@x-tech-laboratories/x-app/web/react/table";
import { Age } from "@x-tech-laboratories/x-app/web/react/time";
import { toast } from "@x-tech-laboratories/x-app/web/react/toasts";
import { BulkActionBar, use_selection } from "@x-tech-laboratories/x-app/web/react/view_controls";
import { RefreshCw } from "lucide-react";

import { binding_directions, global_context_id, pushes, type Binding, type BindingDirection, type ContextSummary } from "../../shared/contexts/model.ts";
import { attempt, calls, use_data } from "../api.ts";
import { context_href } from "../contexts/actions.tsx";
import { add_binding_dialog, edit_bindings_dialog, remove_bindings_dialog } from "./BindingDialog.tsx";
import { binding_report_text, direction_short, direction_tones, epoch_of, state_labels, state_of, sync_states, type SyncState } from "./words.ts";

// ── Layout ───────────────────────────────────────────────────────────────────

// What the table keeps between visits: its columns' layout, its grouping and which groups are folded.
export interface BindingsTableLayout extends TableLayoutValue {
  group_by?: string | null;
  collapsed_groups?: string[];
}

function is_layout(value: unknown): value is BindingsTableLayout {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

const all_columns = ["node", "collector", "external", "direction", "items", "last_sync", "state", "added", "actions"] as const;

// Past this many rows the table draws only those in view.
const virtual_from = 200;

// When a binding last synced, as the Last sync column's filter picks.
type SyncAge = "any" | "never" | "day" | "older";

const day_seconds = 24 * 60 * 60;

function age_of(binding: Binding, now: number): Exclude<SyncAge, "any"> {
  const epoch = epoch_of(binding.last_sync_at);
  if (epoch === null) return "never";
  return now - epoch <= day_seconds ? "day" : "older";
}

// Each node's path under Global, such as ["Projects", "Garden"].
function paths_by_id(contexts: ContextSummary[]): Map<string, string[]> {
  const by_id = new Map(contexts.map((each) => [each.id, each]));
  const paths = new Map<string, string[]>();
  for (const node of contexts) {
    const parts = [node.name];
    const seen = new Set([node.id]);
    let at = node.parent_id;
    while (at && at !== global_context_id && !seen.has(at)) {
      seen.add(at);
      const parent = by_id.get(at);
      if (!parent) break;
      parts.unshift(parent.name);
      at = parent.parent_id;
    }
    paths.set(node.id, parts);
  }
  return paths;
}

// An external id short enough for its cell, keeping its end, where a path's own name is; the whole id shows on hover.
export function short_id(id: string, longest = 28): string {
  return id.length <= longest ? id : `…${id.slice(id.length - longest + 1)}`;
}

// ── Filters ──────────────────────────────────────────────────────────────────

// A column's filter that ticks the values to show; none ticked shows every row.
function ChecklistFilter<Value extends string>({ label, options, value, on_change }: { label: string; options: [Value, ReactNode][]; value: ReadonlySet<Value>; on_change: (next: Set<Value>) => void }) {
  return (
    <fieldset className="stack gap-xs">
      <legend className="muted small">{label}</legend>
      {options.map(([option, text]) => (
        <label key={option}>
          <input
            type="checkbox"
            checked={value.has(option)}
            onChange={(event) => {
              const next = new Set(value);
              if (event.target.checked) next.add(option);
              else next.delete(option);
              on_change(next);
            }}
          />{" "}
          {text}
        </label>
      ))}
    </fieldset>
  );
}

// ── Table ────────────────────────────────────────────────────────────────────

export interface BindingsTableProps {
  // Only this node's bindings, with the Node column hidden until shown.
  node_id?: string;
  // The state the table opens filtered to, such as "failed" from the Bindings badge.
  initial_state?: SyncState | null;
}

export function BindingsTable({ node_id, initial_state = null }: BindingsTableProps) {
  const one_node = node_id !== undefined;
  const data = use_data(
    async (api) => {
      const [bindings, contexts, collectors] = await Promise.all([api.list_bindings(node_id ?? null, null), api.list_contexts(true), api.list_collectors()]);
      return { bindings, contexts, collectors };
    },
    [node_id ?? ""],
  );
  const [saved, set_saved] = use_pref<BindingsTableLayout>(one_node ? "codex-node-bindings-layout" : "codex-bindings-layout", one_node ? {} : { group_by: "node" }, is_layout);
  const table_layout = use_table_layout({
    all_columns,
    default_visible: one_node ? all_columns.filter((id) => id !== "node" && id !== "added") : all_columns.filter((id) => id !== "added"),
    pinned_end: ["actions"],
    value: saved,
    on_change: (next) => set_saved({ ...saved, ...next }),
  });

  const [query, set_query] = useState("");
  const [collector_filter, set_collector_filter] = useState<Set<string>>(new Set());
  const [direction_filter, set_direction_filter] = useState<Set<BindingDirection>>(new Set());
  const [state_filter, set_state_filter] = useState<Set<SyncState>>(new Set(initial_state ? [initial_state] : []));
  const [age_filter, set_age_filter] = useState<SyncAge>("any");
  const [node_filter, set_node_filter] = useState("");
  const [syncing, set_syncing] = useState<Set<string>>(new Set());
  const [reports_open, set_reports_open] = useState<Set<string>>(new Set());
  const [active, set_active] = useState<string | undefined>(undefined);
  const dragged = useRef<Binding[]>([]);

  const now = Math.floor(Date.now() / 1000);
  const rows = data.data?.bindings ?? [];
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const paths = useMemo(() => paths_by_id(data.data?.contexts ?? []), [data.data]);
  const path_of = (binding: Binding): string[] => paths.get(binding.node_id) ?? [binding.node_name];
  const collector_label = useMemo(() => new Map((data.data?.collectors ?? []).map((collector) => [collector.id, collector.label])), [data.data]);
  const label_of = (collector: string) => collector_label.get(collector) ?? collector;
  const passes = (binding: Binding): boolean =>
    (collector_filter.size === 0 || collector_filter.has(binding.collector)) &&
    (direction_filter.size === 0 || direction_filter.has(binding.direction)) &&
    (state_filter.size === 0 || state_filter.has(state_of(binding))) &&
    (age_filter === "any" || age_of(binding, now) === age_filter) &&
    (!node_filter || binding.node_id === node_filter) &&
    words.every((word) => `${path_of(binding).join(" ")} ${binding.label} ${binding.external_id} ${label_of(binding.collector)}`.toLowerCase().includes(word));
  const visible = rows.filter(passes);
  const selection = use_selection(visible.map((binding) => binding.id));
  const picked = visible.filter((binding) => selection.selected.has(binding.id));

  // ── Actions ──

  const run_sync = async (list: Binding[]) => {
    const ids = list.map((binding) => binding.id);
    set_syncing((before) => new Set([...before, ...ids]));
    const synced = await attempt(() => calls().sync_bindings(ids));
    set_syncing((before) => new Set([...before].filter((id) => !ids.includes(id))));
    if (!synced) return;
    const failed = synced.filter((binding) => binding.last_status === "failed").length;
    const said = synced.length === 1 ? `${synced[0]!.label}: ${binding_report_text(synced[0]!)}` : `Synced ${synced.length} bindings${failed ? `; ${failed} failed` : ""}.`;
    toast(said, { tone: failed ? "bad" : synced.some((binding) => binding.last_status === "partial") ? "warn" : "good" });
  };

  // Syncs, asking first when pushing would move items in other apps.
  const sync = async (list: Binding[]) => {
    const pushing = list.filter((binding) => pushes(binding.direction));
    const moves = (await Promise.all(pushing.map((binding) => attempt(() => calls().preview_binding_sync(binding.id))))).reduce((sum, found) => sum + (found?.length ?? 0), 0);
    if (moves === 0) return run_sync(list);
    confirm_dialog({
      title: `Place ${moves} ${moves === 1 ? "item" : "items"} in ${pushing.length === 1 ? pushing[0]!.label : "their containers"}?`,
      message: "Pushing moves them there in their own apps, such as a file into the bound folder.",
      confirm_label: "Sync",
      run: () => run_sync(list),
    });
  };

  const toggle_report = (binding: Binding) =>
    set_reports_open((before) => {
      const next = new Set(before);
      if (next.has(binding.id)) next.delete(binding.id);
      else next.add(binding.id);
      return next;
    });

  const menu_items = (binding: Binding): MenuItem[] => [
    { label: "Sync now", run: () => void sync([binding]) },
    { label: "Change…", run: () => edit_bindings_dialog([binding]) },
    { label: reports_open.has(binding.id) ? "Hide last report" : "Show last report", run: () => toggle_report(binding), disabled: binding.last_status === "" },
    ...(one_node ? [] : [{ label: "Open the node", run: () => (window.location.hash = context_href(binding.node_id).slice(1)) }]),
    { label: "Remove…", danger: true, separator_before: true, run: () => remove_bindings_dialog([binding]) },
  ];

  const on_key = (binding: Binding, event: KeyboardEvent<HTMLTableRowElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter") edit_bindings_dialog([binding]);
    else if (event.key === "Delete") remove_bindings_dialog(selection.selected.has(binding.id) ? picked : [binding], selection.clear);
    else if (event.key === "s") void sync(selection.selected.has(binding.id) ? picked : [binding]);
    else if (event.key === " ") selection.toggle(binding.id, event.shiftKey);
    else return;
    event.preventDefault();
  };

  // ── Columns ──

  const columns: TableColumn<Binding>[] = [
    {
      id: "node",
      label: "Node",
      width: 150,
      min_width: 100,
      max_width: 480,
      sort: (binding) => path_of(binding).join(" › ").toLowerCase(),
      text: (binding) => path_of(binding).join(" › "),
      filter: (close) => (
        <TreePicker
          label="Only this node"
          items={data.data?.contexts ?? []}
          name_of={(each) => each.name}
          value={node_filter}
          placeholder="Find a node…"
          auto_focus
          on_change={(id) => {
            set_node_filter(id);
            close();
          }}
        />
      ),
      filter_active: node_filter !== "",
      cell: (binding) => (
        <a href={context_href(binding.node_id)} onClick={(event) => event.stopPropagation()}>
          <PathText names={path_of(binding)} />
        </a>
      ),
    },
    {
      id: "collector",
      label: "App",
      width: 130,
      min_width: 70,
      max_width: 240,
      sort: (binding) => label_of(binding.collector).toLowerCase(),
      text: (binding) => label_of(binding.collector),
      filter: () => (
        <ChecklistFilter
          label="Only these apps"
          options={[...new Set(rows.map((binding) => binding.collector))].map((collector): [string, string] => [collector, label_of(collector)])}
          value={collector_filter}
          on_change={set_collector_filter}
        />
      ),
      filter_active: collector_filter.size > 0,
      cell: (binding) => <Badge>{label_of(binding.collector)}</Badge>,
    },
    {
      id: "external",
      label: "Bound to",
      width: 190,
      min_width: 120,
      max_width: 640,
      sort: (binding) => binding.label.toLowerCase(),
      text: (binding) => `${binding.label} ${binding.external_id}`,
      groupable: false,
      cell: (binding) => (
        <div>
          <div title={binding.label}>{short_id(binding.label)}</div>
          {binding.external_id !== binding.label && (
            <code className="muted small" title={binding.external_id}>
              {short_id(binding.external_id)}
            </code>
          )}
        </div>
      ),
    },
    {
      id: "direction",
      label: "Direction",
      width: 95,
      min_width: 70,
      max_width: 200,
      sort: (binding) => binding_directions.indexOf(binding.direction),
      text: (binding) => direction_short[binding.direction],
      filter: () => (
        <ChecklistFilter
          label="Only these directions"
          options={binding_directions.map((way): [BindingDirection, string] => [way, direction_short[way]])}
          value={direction_filter}
          on_change={set_direction_filter}
        />
      ),
      filter_active: direction_filter.size > 0,
      cell: (binding) => <Badge tone={direction_tones[binding.direction]}>{direction_short[binding.direction]}</Badge>,
    },
    {
      id: "items",
      label: "Items",
      width: 64,
      min_width: 50,
      max_width: 140,
      sort: (binding) => binding.items,
      text: (binding) => String(binding.items),
      filterable: false,
      groupable: false,
      cell: (binding) => binding.items,
    },
    {
      id: "last_sync",
      label: "Last sync",
      width: 96,
      min_width: 70,
      max_width: 220,
      sort: (binding) => epoch_of(binding.last_sync_at) ?? 0,
      text: (binding) => ({ never: "Never", day: "In the last day", older: "Over a day ago" })[age_of(binding, now)],
      filter: (close) => (
        <ChecklistFilter<Exclude<SyncAge, "any">>
          label="Last synced"
          options={[
            ["never", "Never"],
            ["day", "In the last day"],
            ["older", "Over a day ago"],
          ]}
          value={new Set(age_filter === "any" ? [] : [age_filter])}
          on_change={(next) => {
            const [last] = [...next].filter((each) => each !== age_filter);
            set_age_filter(last ?? "any");
            close();
          }}
        />
      ),
      filter_active: age_filter !== "any",
      cell: (binding) => <Age epoch={epoch_of(binding.last_sync_at)} missing="Never" />,
    },
    {
      id: "state",
      label: "Status",
      width: 120,
      min_width: 90,
      max_width: 300,
      sort: (binding) => sync_states.indexOf(state_of(binding)),
      text: (binding) => state_labels[state_of(binding)][0],
      filter: () => (
        <ChecklistFilter
          label="Only these states"
          options={sync_states.map((state): [SyncState, string] => [state, state_labels[state][0]])}
          value={state_filter}
          on_change={set_state_filter}
        />
      ),
      filter_active: state_filter.size > 0,
      cell: (binding) =>
        syncing.has(binding.id) ? (
          <StatusPill busy label="Syncing…" />
        ) : (
          <StatusPill tone={state_labels[state_of(binding)][1]} label={state_labels[state_of(binding)][0]} title={binding.last_status ? binding_report_text(binding) : undefined} />
        ),
    },
    {
      id: "added",
      label: "Added",
      width: 110,
      min_width: 80,
      max_width: 200,
      sort: (binding) => epoch_of(binding.added_at) ?? 0,
      filterable: false,
      groupable: false,
      cell: (binding) => <Age epoch={epoch_of(binding.added_at)} />,
    },
    {
      ...row_actions_column<Binding>({
        name: (binding) => binding.label,
        edit: (binding) => edit_bindings_dialog([binding]),
        buttons: (binding) => (
          <button type="button" className="icon" aria-label={`Sync ${binding.label} now`} title="Sync now" disabled={syncing.has(binding.id)} onClick={() => void sync([binding])}>
            <RefreshCw size={14} />
          </button>
        ),
        trailing: (binding) => <MenuButton label={`More for ${binding.label}`} items={menu_items(binding)} />,
        remove: (binding) => remove_bindings_dialog([binding]),
        remove_text: "Remove",
        width: 205,
        hideable: false,
      }),
      id: "actions",
    },
  ];

  // ── Grouping ──

  const group_by = saved.group_by === undefined ? (one_node ? null : "node") : saved.group_by;
  // A binding dragged onto another node's group moves to that node.
  const node_of_group = (group: RowGroup<Binding>): string | null => (group_by === "node" ? (group.rows[0]?.node_id ?? null) : null);

  const clear_filters = () => {
    set_collector_filter(new Set());
    set_direction_filter(new Set());
    set_state_filter(new Set());
    set_age_filter("any");
    set_node_filter("");
  };

  return (
    <div className="stack gap-sm">
      <div className="row-actions" style={{ flexWrap: "wrap" }}>
        <SearchBox label="Filter bindings" value={query} on_input={set_query} />
        <button type="button" onClick={() => add_binding_dialog(node_id ?? null)}>
          Add binding…
        </button>
        {visible.length > 0 && (
          <button type="button" onClick={() => void sync(visible)}>
            Sync all shown
          </button>
        )}
      </div>
      <Loaded resource={data}>
        {() =>
          rows.length === 0 ? (
            <Empty title="No bindings" hint={one_node ? "Bind this node to a tag, folder or container in another app to pull its items in or push this node's items there." : "Bind a node to a tag, folder or container in another app from here or from the node's page."} />
          ) : (
            <>
              <BulkActionBar count={selection.count} total={visible.length} on_select_all={selection.select_all} on_clear={selection.clear} label="bindings">
                <button type="button" onClick={() => void sync(picked)}>
                  Sync now
                </button>
                <button type="button" onClick={() => edit_bindings_dialog(picked)}>
                  Change…
                </button>
                <button type="button" className="danger" onClick={() => remove_bindings_dialog(picked, selection.clear)}>
                  Remove…
                </button>
              </BulkActionBar>
              <DataTable<Binding>
                caption={one_node ? "This node's bindings" : "Bindings"}
                columns={columns}
                rows={rows}
                row_key={(binding) => binding.id}
                row_label={(binding) => `${binding.label} on ${binding.node_name}`}
                row_passes={passes}
                on_clear_filters={clear_filters}
                column_hiding
                fill_last_column
                {...table_layout}
                group_by={group_by}
                on_group_by_change={(next) => set_saved({ ...saved, group_by: next, collapsed_groups: [] })}
                collapsed_groups={saved.collapsed_groups ?? []}
                on_collapsed_groups_change={(next) => set_saved({ ...saved, collapsed_groups: next })}
                selected_keys={selection.selected}
                on_selected_keys_change={selection.set_selected}
                active_row={active}
                on_row_click={(binding) => set_active(binding.id)}
                on_row_double_click={(binding) => edit_bindings_dialog([binding])}
                on_row_context_menu={(binding, event: MouseEvent<HTMLTableRowElement>) => open_context_menu(event, menu_items(binding))}
                on_row_key_down={on_key}
                row_title={(binding) => (binding.last_status === "failed" || binding.last_status === "partial" ? binding_report_text(binding) : undefined)}
                render_after_row={(binding) =>
                  reports_open.has(binding.id) ? (
                    <div className="muted small">
                      <StateBadge labels={state_labels} state={state_of(binding)} /> {binding_report_text(binding)}
                    </div>
                  ) : null
                }
                on_row_drag_start={(binding, event) => {
                  dragged.current = selection.selected.has(binding.id) ? picked : [binding];
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", dragged.current.map((each) => each.label).join("\n"));
                }}
                on_row_drag_end={() => (dragged.current = [])}
                can_drop_on_row={() => false}
                can_drop_on_group={(group) => {
                  const target = node_of_group(group);
                  return target !== null && dragged.current.some((binding) => binding.node_id !== target);
                }}
                on_group_drop={(group) => {
                  const target = node_of_group(group);
                  const moving = dragged.current.filter((binding) => binding.node_id !== target);
                  if (target && moving.length > 0) edit_bindings_dialog_to(moving, target);
                }}
                {...(rows.length > virtual_from ? { virtual: {} } : {})}
              />
            </>
          )
        }
      </Loaded>
    </div>
  );
}

// Moves bindings dropped on another node's group, asking first whether what they brought moves with them.
function edit_bindings_dialog_to(bindings: Binding[], node_id: string): void {
  const brought = bindings.reduce((sum, binding) => sum + binding.items, 0);
  const move = (keep_items: boolean) => attempt(() => calls().update_bindings(bindings.map((binding) => binding.id), { node_id, keep_items }), `Moved ${bindings.length === 1 ? "the binding" : `${bindings.length} bindings`}.`);
  if (brought === 0) {
    void move(false);
    return;
  }
  confirm_dialog({
    title: `Move ${bindings.length === 1 ? `the binding to ${bindings[0]!.label}` : `${bindings.length} bindings`}?`,
    message: `The ${brought} ${brought === 1 ? "item" : "items"} ${bindings.length === 1 ? "it" : "they"} brought leave their old node and are pulled into the new one.`,
    confirm_label: "Move",
    run: async () => {
      await move(false);
    },
  });
}
