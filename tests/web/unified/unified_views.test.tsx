// @vitest-environment jsdom
import "@x-tech-laboratories/x-app/web/react/test_stubs";
import { DatabaseSync } from "node:sqlite";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Client } from "@x-tech-laboratories/x-app/electron/bridge";

import { links_plugin } from "../../../src/shared/collectors/bundled.ts";
import { use_host } from "../../../src/shared/host.ts";
import "../../../src/web/graph/node_widget.tsx";
import { set_page_api } from "../../../src/web/api.ts";
import { App } from "../../../src/web/App.tsx";
import { forget_page_plugins } from "../../../src/web/plugins/plugins.tsx";
import { move_filed_item_raw, move_tree_node_raw, remove_tree_node_raw } from "../../../src/web/contexts/actions.tsx";
import { move_kanban_entry } from "../../../src/web/unified/KanbanView.tsx";
import { build_table_rows } from "../../../src/web/unified/TableView.tsx";
import {
  build_unified_entries,
  group_tags_for_entry,
  group_unified_entries,
  grouping_options,
  parse_tag_route,
  remember_list_hash,
  return_list_hash,
} from "../../../src/web/unified/model.ts";
import { bind_methods, open_store, type ContextMethods } from "../../fixtures/store.ts";

function fake_page(database = new DatabaseSync(":memory:")): ContextMethods {
  open_store(database);
  const methods = bind_methods(() => database, () => undefined);
  const calls = Object.fromEntries(Object.entries(methods).map(([name, call]) => [name, async (...args: unknown[]) => (call as (...args: unknown[]) => unknown)(...args)]));
  set_page_api({ host: "desktop", calls: calls as unknown as Client<ContextMethods>, device: null, backups: null, on_change: () => () => undefined, on_event: () => () => undefined });
  return methods;
}

function go(hash: string) {
  act(() => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

beforeEach(() => {
  window.localStorage.clear();
  window.location.hash = "";
  use_host({ plugins: [links_plugin] });
  forget_page_plugins();
});

afterEach(() => {
  cleanup();
  use_host({ plugins: [] });
});

describe("unified model grouping and routing", () => {
  it("groups entries by tag group, collector, context, and kind", async () => {
    const store = fake_page();
    const work = store.add_context("Work", null);
    const sub = store.add_context("Sub", work);
    store.add_item([sub], "links", { source_id: "https://a.example", kind: "link", title: "Link A", uri: "https://a.example" });
    const status = store.add_tag_group("Status", false, true);
    const open = store.add_tag({ name: "Open", group_id: status.id });
    store.tag_target(work, open.id);

    const dataset = {
      contexts: store.list_contexts(false),
      items: store.list_filed_items(),
      tag_groups: store.list_tag_groups(),
      tags: store.list_tags(),
      assignments: store.list_tag_assignments(),
    };
    const entries = build_unified_entries(dataset);

    expect(grouping_options(dataset.tag_groups, true)[0]).toEqual(["none", "Ungrouped"]);
    expect(grouping_options(dataset.tag_groups, false).some(([val]) => val === "none")).toBe(false);

    const by_group = group_unified_entries(entries, `group:${status.id}`, dataset.tags, dataset.tag_groups, dataset.contexts, true);
    expect(by_group.find((b) => b.id === open.id)?.entries.length).toBeGreaterThanOrEqual(2);

    const by_collector = group_unified_entries(entries, "collector", dataset.tags, dataset.tag_groups, dataset.contexts);
    expect(by_collector.map((b) => b.label)).toEqual(["links", "Nodes"]);

    const by_context = group_unified_entries(entries, "context", dataset.tags, dataset.tag_groups, dataset.contexts);
    expect(by_context.some((b) => b.label === "Work")).toBe(true);

    const by_kind = group_unified_entries(entries, "kind", dataset.tags, dataset.tag_groups, dataset.contexts);
    expect(by_kind.some((b) => b.id === "link")).toBe(true);

    // Table tree building: hierarchical, filtered, and grouped.
    store.add_context("Sub 2", work);
    store.add_item(["global"], "links", { source_id: "https://unfiled.example", kind: "link", title: "Global Link", uri: "https://unfiled.example" });
    store.add_item([sub], "links", { source_id: "https://b.example", kind: "link", title: "Link B", uri: "https://b.example" });
    const all_entries = build_unified_entries({ ...dataset, contexts: store.list_contexts(false), items: store.list_filed_items() });
    const tree = build_table_rows(all_entries, false, null, dataset.tags, dataset.tag_groups, store.list_contexts(false));
    expect(tree.all_parent_ids.length).toBeGreaterThanOrEqual(2);
    const filtered = build_table_rows(all_entries, true, null, dataset.tags, dataset.tag_groups, store.list_contexts(false));
    expect(filtered.all_parent_ids).toEqual([]);
    const grouped = build_table_rows(all_entries, false, "kind", dataset.tags, dataset.tag_groups, store.list_contexts(false));
    expect((grouped.groups ?? []).length).toBeGreaterThan(0);

    expect(parse_tag_route(["a,b"])).toEqual(["a", "b"]);
    expect(parse_tag_route([])).toEqual([]);
    remember_list_hash("#/graph");
    expect(return_list_hash()).toBe("#/graph");

    // group_tags_for_entry matches both manual and rule tag groups.
    const rule_group = store.add_tag_group("Auto", true, true);
    const link_rule = store.add_tag({ name: "Is Link", group_id: rule_group.id, rule: { match: "all", conditions: [{ kind: "target", target_kind: "item" }] } });
    const with_rule_tags = store.list_tags();
    const link_entry = all_entries.find((e) => e.target_kind === "item")!;
    expect(group_tags_for_entry(link_entry, rule_group.id, with_rule_tags).map((t) => t.id)).toEqual([link_rule.id]);
    expect(group_tags_for_entry(all_entries.find((e) => e.id === work)!, status.id, with_rule_tags).map((t) => t.id)).toEqual([open.id]);

    // Universal move/remove helpers handle global no-ops, ordinary nodes, blueprints, jobs, and unfiled items.
    await move_tree_node_raw({ id: "global", type: "note" }, work, null);
    await remove_tree_node_raw({ id: "global", type: "note" });
    const note_id = store.add_context("Temp note", null);
    await move_tree_node_raw({ id: note_id, type: "note" }, work, 0);
    expect(store.list_contexts(false).find((c) => c.id === note_id)?.parent_id).toBe(work);
    await remove_tree_node_raw({ id: note_id, type: "note" });
    expect(store.list_contexts(false).some((c) => c.id === note_id)).toBe(false);

    const bp_id = store.add_blueprint("Temp bp", "When testing", "1. Run", null);
    await move_tree_node_raw({ id: bp_id, type: "blueprint" }, work, null);
    await remove_tree_node_raw({ id: bp_id, type: "blueprint" });
    expect(store.list_contexts(false).some((c) => c.id === bp_id)).toBe(false);

    const job_id = store.add_job({ title: "Temp job", instruction: "Run", schedule: { kind: "every", every: 1, unit: "hours" }, context_id: null, only_when_changed: false, limits: { max_rounds: 6, max_tokens: 4000, max_runs_per_day: 24 } });
    await move_tree_node_raw({ id: job_id, type: "job" }, work, null);
    await remove_tree_node_raw({ id: job_id, type: "job" });
    expect(store.list_contexts(false).some((c) => c.id === job_id)).toBe(false);

    const unfiled_item = store.add_item(["global"], "links", { source_id: "https://u.example", kind: "link", title: "Unfiled", uri: "https://u.example" });
    await move_filed_item_raw({ id: unfiled_item, node_ids: [] }, null, work);
    expect(store.list_filed_items().find((i) => i.id === unfiled_item)?.node_ids).toContain(work);
    await move_filed_item_raw({ id: unfiled_item, node_ids: [work] }, null, sub);
    expect(store.list_filed_items().find((i) => i.id === unfiled_item)?.node_ids).toContain(sub);
    await move_filed_item_raw({ id: unfiled_item, node_ids: [sub] }, sub, null);
    expect(store.list_filed_items().find((i) => i.id === unfiled_item)?.node_ids).toContain("global");
  });
});

describe("unified toolbar controls, grouped views, and item detail", () => {
  it("supports Collapse all / Expand all, Group by across List, Table, Cards, Kanban, and Escape on ItemDetailPage", async () => {
    const store = fake_page();
    const work = store.add_context("Work", null);
    const sub = store.add_context("Specs", work);
    store.add_item(
      [sub],
      "links",
      { source_id: "https://docs.example", kind: "link", title: "API Spec", uri: "https://docs.example", detail: { author: "Ada" } },
      "Primary spec",
    );

    go("#/all");
    render(<App />);
    const main = document.querySelector<HTMLElement>(".main-pane")!;

    // Collapse all / Expand all in List view.
    const collapse = await within(main).findByRole("button", { name: "Collapse all" });
    fireEvent.click(collapse);
    const expand = within(main).getByRole("button", { name: "Expand all" });
    expect(expand.hasAttribute("disabled")).toBe(false);
    fireEvent.click(expand);

    // Group by Kind in List view.
    const group_select = within(main).getByLabelText("Group by");
    fireEvent.change(group_select, { target: { value: "kind" } });
    expect(await within(main).findByText("API Spec")).toBeTruthy();

    // Grouped Table view + Collapse all / Expand all.
    fireEvent.click(within(main).getByRole("radio", { name: "Table" }));
    expect(await within(main).findByRole("table")).toBeTruthy();
    fireEvent.click(within(main).getByRole("button", { name: "Collapse all" }));
    fireEvent.click(within(main).getByRole("button", { name: "Expand all" }));

    // Grouped Cards view (CardGrid with group cards).
    fireEvent.click(within(main).getByRole("radio", { name: "Cards" }));
    expect(await within(main).findByRole("list", { name: "Grouped cards" })).toBeTruthy();

    // Kanban grouped by collector and context.
    fireEvent.click(within(main).getByRole("radio", { name: "Kanban" }));
    fireEvent.change(within(main).getByLabelText("Group by"), { target: { value: "collector" } });
    expect(await within(main).findByText("Nodes")).toBeTruthy();
    fireEvent.change(within(main).getByLabelText("Group by"), { target: { value: "context" } });
    expect(await within(main).findByText("Work")).toBeTruthy();

    // New menu works from UnifiedPage (New entity).
    fireEvent.click(within(main).getByRole("button", { name: "New" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "New entity" }));
    const entity_dialog = await screen.findByRole("dialog", { name: "New entity" });
    fireEvent.change(within(entity_dialog).getByLabelText("Title"), { target: { value: "Grace" } });
    fireEvent.click(within(entity_dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(store.list_entries({ type: "entity" }).some((e) => e.title === "Grace")).toBe(true));

    // ItemDetailPage shows detail attributes, lets you open the tag picker, and Escape returns to #/all.
    go("#/item/links%3Ahttps%3A%2F%2Fdocs.example");
    expect(await screen.findByRole("heading", { level: 1, name: "API Spec" })).toBeTruthy();
    expect(screen.getByText("Ada")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tag" }));
    const item_picker = await screen.findByRole("dialog", { name: "Tags" });
    fireEvent.click(within(item_picker).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.keyDown(window, { key: "Escape" });
    expect(window.location.hash).toBe("#/all");
  });

  it("supports inline quick-add and Ctrl+click multi-select in TagSidebar", async () => {
    const store = fake_page();
    const group = store.add_tag_group("Tags", false, false);
    const t1 = store.add_tag({ name: "One", group_id: group.id });
    const t2 = store.add_tag({ name: "Two", group_id: group.id });

    go("#/all");
    render(<App />);
    const sidebar_tree = await screen.findByRole("tree", { name: "Tags" });

    // Inline quick-add tag under group.
    fireEvent.click(within(sidebar_tree).getByRole("button", { name: "Add a tag to Tags" }));
    const input = await within(sidebar_tree).findByLabelText("New tag");
    fireEvent.change(input, { target: { value: "Three" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(store.list_tags().some((t) => t.name === "Three")).toBe(true));

    // Select t1 then Ctrl+click t2 for multi-select.
    fireEvent.click(within(sidebar_tree).getByText("One"));
    await waitFor(() => expect(window.location.hash).toBe(`#/tag/${t1.id}`));
    fireEvent.click(within(sidebar_tree).getByText("Two"), { ctrlKey: true });
    await waitFor(() => expect(window.location.hash).toBe(`#/tag/${t1.id},${t2.id}`));

    // Double-click group and tag open edit dialogs; context menus offer Delete/Move.
    fireEvent.doubleClick(within(sidebar_tree).getByText("Tags"));
    const edit_group = await screen.findByRole("dialog", { name: "Edit tag group" });
    fireEvent.click(within(edit_group).getByRole("button", { name: "Cancel" }));

    fireEvent.doubleClick(within(sidebar_tree).getByText("One"));
    const edit_tag = await screen.findByRole("dialog", { name: "Edit tag" });
    fireEvent.click(within(edit_tag).getByRole("button", { name: "Cancel" }));

    fireEvent.contextMenu(within(sidebar_tree).getByText("Two"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete tag" }));
    await waitFor(() => expect(store.list_tags().some((t) => t.id === t2.id)).toBe(false));

    // Kanban move helper re-tags and moves contexts/items cleanly.
    const work = store.add_context("Work", null);
    const home = store.add_context("Home", null);
    const item_id = store.add_item([work], "links", { source_id: "https://move.example", kind: "link", title: "Movable", uri: "https://move.example" });
    const entries = build_unified_entries({
      contexts: store.list_contexts(false),
      items: store.list_filed_items(),
      tag_groups: store.list_tag_groups(),
      tags: store.list_tags(),
      assignments: store.list_tag_assignments(),
    });
    const node_entry = entries.find((e) => e.id === work)!;
    const item_entry = entries.find((e) => e.id === item_id)!;
    await move_kanban_entry(node_entry, `group:${group.id}`, "__none__", "__none__", store.list_tags(), store.list_tag_groups());
    await move_kanban_entry(node_entry, `group:${group.id}`, "__none__", t1.id, store.list_tags(), store.list_tag_groups());
    expect(store.list_tag_assignments(work).map((a) => a.tag_id)).toContain(t1.id);
    const t_extra = store.add_tag({ name: "Extra", group_id: group.id });
    await move_kanban_entry(node_entry, `group:${group.id}`, t1.id, t_extra.id, store.list_tags(), store.list_tag_groups());
    expect(store.list_tag_assignments(work).map((a) => a.tag_id)).toContain(t_extra.id);
    await move_kanban_entry(node_entry, `group:${group.id}`, t_extra.id, "__none__", store.list_tags(), store.list_tag_groups());
    await move_kanban_entry(node_entry, "context", "__unfiled__", home, store.list_tags(), store.list_tag_groups());
    await move_kanban_entry(item_entry, "context", work, home, store.list_tags(), store.list_tag_groups());
    await move_kanban_entry(item_entry, "context", "__unfiled__", work, store.list_tags(), store.list_tag_groups());
    expect(store.list_filed_items().find((i) => i.id === item_id)?.node_ids).toContain(home);
  });

  it("exercises row/card/table/kanban quick actions, sorting, context menus, and tag removal", async () => {
    const store = fake_page();
    const work = store.add_context("Work", null);
    const item_id = store.add_item(
      [work],
      "links",
      {
        source_id: "https://act.example",
        kind: "link",
        title: "Action Link",
        uri: "https://act.example",
        snippet: "Snippet",
        detail: { cover: "https://img.example/cover.png", author: "Ada", year: "2026" },
      },
      "",
    );
    const group = store.add_tag_group("Area2", false, false);
    const t1 = store.add_tag({ name: "Focus", group_id: group.id, color: "#22c55e", icon: "★" });
    store.tag_target(item_id, t1.id);

    go("#/all");
    render(<App />);
    const main = document.querySelector<HTMLElement>(".main-pane")!;

    // Row tag button & context menu in List view.
    fireEvent.click(await within(main).findByRole("button", { name: "Tag Action Link" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Tags" })).getByRole("button", { name: "Done" }));
    fireEvent.contextMenu(within(main).getByText("Work"));
    expect(await screen.findByRole("menuitem", { name: "Open details" })).toBeTruthy();
    fireEvent.contextMenu(within(main).getByText("Action Link"));
    expect(await screen.findByRole("menuitem", { name: "Open link" })).toBeTruthy();

    // Table view: row tag button, column sorting, and row context menu.
    fireEvent.click(within(main).getByRole("radio", { name: "Table" }));
    const table = await within(main).findByRole("table");
    fireEvent.click(within(table).getByRole("button", { name: "Tag Action Link" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Tags" })).getByRole("button", { name: "Done" }));
    for (const heading of ["Title", "Kind", "Source", "Context", "Updated"]) {
      const sort_btn = within(table).queryByRole("button", { name: heading });
      if (sort_btn) {
        fireEvent.click(sort_btn);
        fireEvent.click(sort_btn);
      }
    }
    fireEvent.contextMenu(within(table).getByText("Action Link"));
    expect(await screen.findByRole("menuitem", { name: "Open details" })).toBeTruthy();
    fireEvent.click(within(table).getByText("Action Link"));
    expect(await screen.findByRole("heading", { level: 1, name: "Action Link" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(await within(main).findByRole("table")).toBeTruthy();

    // Cards view: cover image, card tag button, card context menu, and grouped card click.
    fireEvent.click(within(main).getByRole("radio", { name: "Cards" }));
    const cards = await within(main).findByRole("list", { name: "Cards" });
    expect(cards.querySelector("img")?.getAttribute("src")).toBe("https://img.example/cover.png");
    fireEvent.click(within(cards).getByRole("button", { name: "Tag Action Link" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Tags" })).getByRole("button", { name: "Done" }));
    fireEvent.contextMenu(within(cards).getByText("Action Link"));
    expect(await screen.findByRole("menuitem", { name: "Open details" })).toBeTruthy();
    fireEvent.change(within(main).getByLabelText("Group by"), { target: { value: "kind" } });
    const grouped_cards = await within(main).findByRole("list", { name: "Grouped cards" });
    fireEvent.contextMenu(await within(grouped_cards).findByText("Action Link"));
    expect(await screen.findByRole("menuitem", { name: "Open details" })).toBeTruthy();

    // Kanban view: card tag button and context menu.
    fireEvent.click(within(main).getByRole("radio", { name: "Kanban" }));
    const board = await within(main).findByLabelText("Kanban board");
    fireEvent.click(within(board).getByRole("button", { name: "Tag Action Link" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Tags" })).getByRole("button", { name: "Done" }));
    fireEvent.contextMenu(within(board).getByText("Action Link"));
    expect(await screen.findByRole("menuitem", { name: "Open details" })).toBeTruthy();

    // Clicking a card in Cards view opens ItemDetailPage; remove tag chip.
    fireEvent.click(within(main).getByRole("radio", { name: "Cards" }));
    const grouped_again = await within(main).findByRole("list", { name: "Grouped cards" });
    fireEvent.click(await within(grouped_again).findByText("Action Link"));
    expect(await screen.findByRole("heading", { level: 1, name: "Action Link" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Remove Focus" }));
    await waitFor(() => expect(store.list_tag_assignments(item_id)).toHaveLength(0));

    // TagSidebar: delete custom group via context menu.
    const sidebar_tree = screen.getByRole("tree", { name: "Tags" });
    fireEvent.contextMenu(within(sidebar_tree).getByText("Area2"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete group" }));
    await waitFor(() => expect(store.list_tag_groups().some((g) => g.id === group.id)).toBe(false));
  });

  it("renders one resizable column per tag group, supports universal drag-and-drop, and runs bulk actions", async () => {
    const store = fake_page();
    const work = store.add_context("Work", null);
    const home = store.add_context("Home", null);
    const bp = store.add_blueprint("Release checklist", "Before shipping", "1. Tag release", null);
    const job = store.add_job({ title: "Nightly check", instruction: "Inspect status", schedule: { kind: "every", every: 1, unit: "hours" }, context_id: null, only_when_changed: false, limits: { max_rounds: 6, max_tokens: 4000, max_runs_per_day: 24 } });
    const item_id = store.add_item([work], "links", { source_id: "https://spec.example", kind: "link", title: "Spec Doc", uri: "https://spec.example" });
    const priority = store.add_tag_group("Priority", false, true);
    const team = store.add_tag_group("Team", false, true);
    const high = store.add_tag({ name: "High", group_id: priority.id });
    const eng = store.add_tag({ name: "Eng", group_id: team.id });
    store.tag_target(work, high.id);
    store.tag_target(work, eng.id);

    go("#/all");
    render(<App />);
    const main = document.querySelector<HTMLElement>(".main-pane")!;

    // Switch to Table view: each tag group is its own column with resize handles.
    fireEvent.click(await within(main).findByRole("radio", { name: "Table" }));
    const table = await within(main).findByRole("table");
    expect(within(table).getByRole("columnheader", { name: /^Priority/ })).toBeTruthy();
    expect(within(table).getByRole("columnheader", { name: /^Team/ })).toBeTruthy();
    expect(within(table).getByRole("separator", { name: "Resize the Priority column" })).toBeTruthy();
    expect(within(table).getByRole("separator", { name: "Resize the Team column" })).toBeTruthy();
    expect(within(table).getByText("High")).toBeTruthy();
    expect(within(table).getByText("Eng")).toBeTruthy();

    // Sort and resize a tag-group column, and select all / clear in Table view.
    fireEvent.click(within(table).getByRole("button", { name: "Priority" }));
    fireEvent.keyDown(within(table).getByRole("separator", { name: "Resize the Priority column" }), { key: "ArrowRight" });
    fireEvent.click(within(table).getByRole("checkbox", { name: "Select Home" }));
    const table_bar = await within(main).findByRole("region", { name: "Bulk actions" });
    fireEvent.click(within(table_bar).getByRole("button", { name: "Select all" }));
    fireEvent.click(within(table_bar).getByRole("button", { name: "Clear" }));

    // Drag-and-drop in Table view: move blueprint, job, and external item onto Home.
    const row_for = (label: string) => within(table).getAllByText(label).find((el) => el.classList.contains("unified-row-title"))!.closest("tr")!;
    const drop_inside = (source_label: string, target_label: string) => {
      const src = row_for(source_label);
      const dst = row_for(target_label);
      dst.getBoundingClientRect = () => ({ top: 0, bottom: 40, left: 0, right: 200, width: 200, height: 40, x: 0, y: 0, toJSON: () => ({}) });
      fireEvent.dragStart(src);
      fireEvent.dragOver(dst, { clientY: 20 });
      fireEvent.drop(dst, { clientY: 20 });
      fireEvent.dragEnd(src);
    };

    drop_inside("Release checklist", "Home");
    await waitFor(() => expect(store.list_contexts(false).find((c) => c.id === bp)?.parent_id).toBe(home));

    drop_inside("Nightly check", "Home");
    await waitFor(() => expect(store.list_contexts(false).find((c) => c.id === job)?.parent_id).toBe(home));

    drop_inside("Spec Doc", "Home");
    await waitFor(() => expect(store.list_filed_items().find((i) => i.id === item_id)?.node_ids).toContain(home));

    // Cycle check: dragging Home onto its own child Release checklist is refused.
    drop_inside("Home", "Release checklist");
    expect(store.list_contexts(false).find((c) => c.id === home)?.parent_id).toBe("global");

    // Ctrl+click and Shift+click range selection + multi-row drag in Table view.
    fireEvent.click(row_for("Release checklist"), { ctrlKey: true });
    fireEvent.click(row_for("Nightly check"), { shiftKey: true });
    drop_inside("Release checklist", "Work");
    await waitFor(() => expect(store.list_contexts(false).find((c) => c.id === bp)?.parent_id).toBe(work));

    // Context-grouped Table view: clicking group header is a no-op; sorting exercises group rows; dropping onto a context group row moves into that context.
    fireEvent.change(within(main).getByLabelText("Group by"), { target: { value: "context" } });
    const grouped_table = await within(main).findByRole("table");
    const bp_grouped_row = within(grouped_table).getAllByText("Release checklist").find((el) => el.classList.contains("unified-row-title"))!.closest("tr")!;
    const home_group_row = within(grouped_table).getAllByText("Home").find((el) => el.tagName === "STRONG")!.closest("tr")!;
    fireEvent.click(home_group_row);
    for (const col_name of ["Kind", "Source", "Context", "Status", "Updated", "Priority"]) {
      const header_el = within(grouped_table).queryByText(col_name, { selector: "th *" });
      if (header_el) fireEvent.click(header_el);
    }
    home_group_row.getBoundingClientRect = () => ({ top: 0, bottom: 40, left: 0, right: 200, width: 200, height: 40, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.dragStart(bp_grouped_row);
    fireEvent.dragOver(bp_grouped_row, { clientY: 20 });
    fireEvent.dragOver(home_group_row, { clientY: 20 });
    fireEvent.drop(home_group_row, { clientY: 20 });
    fireEvent.dragEnd(bp_grouped_row);
    await waitFor(() => expect(store.list_contexts(false).find((c) => c.id === bp)?.parent_id).toBe(home));
    fireEvent.change(within(main).getByLabelText("Group by"), { target: { value: "none" } });
    await waitFor(() => expect((within(main).getByLabelText("Group by") as HTMLSelectElement).value).toBe("none"));
    // Ungrouped Table view: sort by each remaining column and verify dropping onto an item inside is ignored.
    const ungrouped_table = await within(main).findByRole("table");
    for (const col_name of ["Kind", "Source", "Context", "Status", "Updated"]) {
      const header_el = within(ungrouped_table).queryByText(col_name, { selector: "th *" });
      if (header_el) fireEvent.click(header_el);
    }
    drop_inside("Home", "Spec Doc");

    // Multi-select + bulk tag (add + remove), bulk move, bulk archive, and bulk delete in List view.
    fireEvent.click(within(main).getByRole("radio", { name: "List" }));
    const tree = await within(main).findByRole("tree", { name: "All items" });

    // Drag-and-drop in List view: move Home under Work.
    const list_row_for = (label: string) => within(tree).getAllByText(label).find((el) => el.classList.contains("unified-row-title"))!.closest(".tree-row")!;
    const src_tree = list_row_for("Home");
    const dst_tree = list_row_for("Work");
    dst_tree.getBoundingClientRect = () => ({ top: 0, bottom: 40, left: 0, right: 200, width: 200, height: 40, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.dragStart(src_tree);
    fireEvent.dragOver(dst_tree, { clientY: 20 });
    fireEvent.drop(dst_tree, { clientY: 20 });
    fireEvent.dragEnd(src_tree);
    await waitFor(() => expect(store.list_contexts(false).find((c) => c.id === home)?.parent_id).toBe(work));

    fireEvent.click(within(tree).getByRole("checkbox", { name: "Select Home" }));
    const bar = await within(main).findByRole("region", { name: "Bulk actions" });
    expect(bar.textContent).toContain("1 selected");

    // Bulk add and remove a tag.
    fireEvent.click(within(bar).getByRole("button", { name: "Tags…" }));
    const tag_dialog = await screen.findByRole("dialog", { name: "Tags for 1 selected" });
    const add_buttons = within(tag_dialog).getAllByRole("button", { name: "Add" });
    fireEvent.click(add_buttons[0]!);
    await waitFor(() => expect(store.list_tag_assignments(home).length).toBeGreaterThan(0));

    fireEvent.click(within(bar).getByRole("button", { name: "Tags…" }));
    const tag_dialog_remove = await screen.findByRole("dialog", { name: "Tags for 1 selected" });
    fireEvent.click(within(tag_dialog_remove).getAllByRole("button", { name: "Remove" })[0]!);
    await waitFor(() => expect(store.list_tag_assignments(home).length).toBe(0));

    // Bulk move Home back to Global.
    fireEvent.click(within(bar).getByRole("button", { name: "Move under…" }));
    const move_dialog = await screen.findByRole("dialog", { name: "Move 1 selected" });
    fireEvent.click(within(move_dialog).getByRole("button", { name: "Move" }));
    await waitFor(() => expect(store.list_contexts(false).find((c) => c.id === home)?.parent_id).toBe("global"));

    // Bulk delete a job and an item together.
    fireEvent.click(within(tree).getByRole("checkbox", { name: "Select Nightly check" }));
    fireEvent.click(within(tree).getByRole("checkbox", { name: "Select Spec Doc" }));
    const bar2 = await within(main).findByRole("region", { name: "Bulk actions" });
    fireEvent.click(within(bar2).getByRole("button", { name: "Delete…" }));
    const del_dialog = await screen.findByRole("dialog", { name: "Remove 2 selected?" });
    fireEvent.click(within(del_dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(store.list_contexts(false).some((c) => c.id === job)).toBe(false));

    // Bulk archive Home.
    fireEvent.click(within(tree).getByRole("checkbox", { name: "Select Home" }));
    const bar3 = await within(main).findByRole("region", { name: "Bulk actions" });
    fireEvent.click(within(bar3).getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(store.list_contexts(false).some((c) => c.id === home)).toBe(false));

    // Toggle column visibility in Table view and click a row while selecting in grouped/filtered List views.
    fireEvent.click(within(main).getByRole("radio", { name: "Table" }));
    const col_btn = await within(main).findByRole("button", { name: "Show or hide columns" });
    fireEvent.click(col_btn);
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Source" }));
    fireEvent.click(within(main).getByRole("radio", { name: "List" }));
    fireEvent.change(within(main).getByLabelText("Group by"), { target: { value: "kind" } });
    fireEvent.click(await within(main).findByRole("checkbox", { name: "Select Work" }));
    fireEvent.click(within(main).getByText("Work"));
    fireEvent.change(within(main).getByLabelText("Group by"), { target: { value: "none" } });
  });
});
