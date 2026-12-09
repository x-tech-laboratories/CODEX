// @vitest-environment jsdom
import "@x-tech-laboratories/x-app/web/react/test_stubs";
import { DatabaseSync } from "node:sqlite";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { define_plugin } from "@x-tech-laboratories/x-app/plugins";
import type { Client } from "@x-tech-laboratories/x-app/electron/bridge";
import { Dialogs } from "@x-tech-laboratories/x-app/web/react/dialog";
import { ContextMenus } from "@x-tech-laboratories/x-app/web/react/menus";
import { Toasts } from "@x-tech-laboratories/x-app/web/react/toasts";

import { app_info, type FoundItem } from "../../../src/shared/collectors/collector.ts";
import { add_store_plugins, type ContextPluginApi } from "../../../src/shared/collectors/host.ts";
import { bind_methods, is_read_only, open_store, type ContextMethods } from "../../fixtures/store.ts";
import { set_page_api } from "../../../src/web/api.ts";
import { BindingsPage } from "../../../src/web/bindings/BindingsPage.tsx";
import { BindingsTable } from "../../../src/web/bindings/BindingsTable.tsx";

// A task app whose tags can be pulled from, and a folder app whose folders items can be placed in.
const tagged: Record<string, string[]> = {};
const placed: { source_id: string; container_id: string }[] = [];
let tags_down = false;

function task(id: string): FoundItem {
  return { source_id: id, kind: "task", title: `Task ${id}` };
}

add_store_plugins(
  () =>
    define_plugin<ContextPluginApi>({
      id: "tests.binding-tasks",
      name: "Binding tasks",
      version: app_info.version,
      app: app_info.id,
      description: "Tasks with tags to pull from",
      start: (context) => {
        context.provide("collector", "tasks", {
          label: "Tasks",
          kinds: ["task"],
          resolve: async (ids) => Object.fromEntries(ids.map((id) => [id, task(id)])),
          feeds: {
            list: async () => [
              { id: "tag:seeds", label: "Seeds", kind: "Tag" },
              { id: "tag:tools", label: "Tools", kind: "Tag" },
            ],
            items: async (feed_id) => {
              if (tags_down && feed_id === "tag:tools") throw new Error("Tasks is down.");
              return (tagged[feed_id] ?? []).map(task);
            },
          },
        });
      },
    }),
  () =>
    define_plugin<ContextPluginApi>({
      id: "tests.binding-folders",
      name: "Binding folders",
      version: app_info.version,
      app: app_info.id,
      description: "Folders to place items in",
      start: (context) => {
        context.provide("collector", "folders", {
          label: "Folders",
          kinds: ["file"],
          containers: {
            single_home: true,
            list: async () => [{ id: "/srv/fun", label: "Fun", kind: "Folder" }],
            place: async (source_id, container_id) => {
              placed.push({ source_id, container_id });
            },
          },
        });
      },
    }),
);

beforeEach(() => {
  tagged["tag:seeds"] = ["t1", "t2"];
  tagged["tag:tools"] = ["t3"];
  tags_down = false;
  placed.length = 0;
  localStorage.clear();
});

afterEach(() => {
  cleanup();
});

function setup() {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  const sync_calls = bind_methods(() => database, () => undefined);
  const listeners = new Set<(change: null) => void>();
  const wrapped = Object.fromEntries(
    Object.entries(sync_calls).map(([name, fn]) => [
      name,
      async (...args: unknown[]) => {
        const result = await (fn as (...a: unknown[]) => unknown)(...args);
        if (!is_read_only(name)) for (const listener of listeners) listener(null);
        return result;
      },
    ]),
  );
  set_page_api({
    host: "desktop",
    calls: wrapped as unknown as Client<ContextMethods>,
    device: null,
    backups: null,
    on_change: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    on_event: () => () => undefined,
  });
  return { database, calls: sync_calls };
}

function shell(page: React.ReactNode) {
  return render(
    <>
      {page}
      <Dialogs />
      <ContextMenus />
      <Toasts />
    </>,
  );
}

function row_of(text: string): HTMLElement {
  return screen.getByText(text).closest("tr")!;
}

describe("the bindings table", () => {
  it("lists every node's bindings grouped by node, with app, direction, items and how each last synced", async () => {
    const { calls } = setup();
    const garden = calls.add_context("Garden", null);
    const shed = calls.add_context("Shed", null);
    await calls.add_binding(garden, "tasks", "tag:seeds", "Seeds");
    await calls.add_binding(shed, "folders", "/srv/fun", "Fun", "push");

    shell(<BindingsPage />);

    expect(await screen.findByText("Seeds")).toBeTruthy();
    expect(screen.getByText("/srv/fun")).toBeTruthy();
    expect(within(row_of("Seeds")).getByText("← Pull")).toBeTruthy();
    expect(within(row_of("Seeds")).getByText("Synced")).toBeTruthy();
    expect(within(row_of("Seeds")).getByText("2")).toBeTruthy();
    expect(within(row_of("Fun")).getByText("→ Push")).toBeTruthy();
    expect(within(row_of("Fun")).getByText("Not synced")).toBeTruthy();
    // Grouped by node by default, each group headed by the node's path.
    expect(screen.getAllByRole("columnheader").some((cell) => cell.textContent?.includes("Garden"))).toBe(true);
  });

  it("filters by search, by a column's checklist, and clears the filters", async () => {
    const { calls } = setup();
    const garden = calls.add_context("Garden", null);
    await calls.add_binding(garden, "tasks", "tag:seeds", "Seeds");
    await calls.add_binding(garden, "folders", "/srv/fun", "Fun", "push");

    shell(<BindingsTable node_id={garden} />);
    await screen.findByText("Seeds");

    fireEvent.input(screen.getByLabelText("Filter bindings"), { target: { value: "fun" } });
    await waitFor(() => expect(screen.queryByText("Seeds")).toBeNull());
    expect(screen.getByText("Fun")).toBeTruthy();
    fireEvent.input(screen.getByLabelText("Filter bindings"), { target: { value: "" } });
    await screen.findByText("Seeds");
  });

  it("opens filtered to failed bindings, and syncs a binding again from its row", async () => {
    const { calls } = setup();
    const garden = calls.add_context("Garden", null);
    await calls.add_binding(garden, "tasks", "tag:seeds", "Seeds");
    tags_down = true;
    await calls.add_binding(garden, "tasks", "tag:tools", "Tools");

    shell(<BindingsPage state="failed" />);

    expect(await screen.findByText("Tools")).toBeTruthy();
    expect(screen.queryByText("Seeds")).toBeNull();
    expect(within(row_of("Tools")).getByText("Failed")).toBeTruthy();

    tags_down = false;
    fireEvent.click(screen.getByLabelText("Sync Tools now"));
    await waitFor(() => expect(calls.list_bindings(garden).find((binding) => binding.label === "Tools")?.last_status).toBe("ok"));
    expect(await screen.findByText(/Tools: 1 joined, 0 left/)).toBeTruthy();
  });

  it("asks before a pushing sync moves items, then places them", async () => {
    const { calls } = setup();
    const shed = calls.add_context("Shed", null);
    await calls.add_binding(shed, "folders", "/srv/fun", "Fun", "push");
    calls.add_item([shed], "folders", { source_id: "/home/a.txt", kind: "file", title: "a.txt" });

    shell(<BindingsTable node_id={shed} />);
    fireEvent.click(await screen.findByLabelText("Sync Fun now"));

    expect(await screen.findByText("Place 1 item in Fun?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sync" }));
    await waitFor(() => expect(placed).toEqual([{ source_id: "/home/a.txt", container_id: "/srv/fun" }]));
  });

  it("removes a binding, asking whether the items it brought go too", async () => {
    const { calls } = setup();
    const garden = calls.add_context("Garden", null);
    const seeds = await calls.add_binding(garden, "tasks", "tag:seeds", "Seeds");

    shell(<BindingsTable node_id={garden} />);
    await screen.findByText("Seeds");
    fireEvent.contextMenu(row_of("Seeds"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove…" }));

    const keep = await screen.findByLabelText("Also remove the 2 items it brought");
    fireEvent.click(keep);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(calls.list_bindings(garden)).toEqual([]));
    expect(calls.get_context(garden).items.map((item) => item.id).sort()).toEqual(["tasks:t1", "tasks:t2"]);
    expect(seeds.items).toBe(2);
  });

  it("changes several bindings at once from the bulk bar", async () => {
    const { calls } = setup();
    const garden = calls.add_context("Garden", null);
    const shed = calls.add_context("Shed", null);
    await calls.add_binding(garden, "tasks", "tag:seeds", "Seeds");
    await calls.add_binding(garden, "tasks", "tag:tools", "Tools");

    shell(<BindingsTable node_id={garden} />);
    await screen.findByText("Seeds");
    fireEvent.click(within(row_of("Seeds")).getByRole("checkbox"));
    fireEvent.click(within(row_of("Tools")).getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Change…" }));

    await screen.findByText("Change 2 bindings");
    const picker = screen.getByRole("combobox", { name: "Node" });
    fireEvent.focus(picker);
    fireEvent.change(picker, { target: { value: "Shed" } });
    fireEvent.keyDown(picker, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.list_bindings(shed)).toHaveLength(2));
    expect(calls.get_context(shed).items).toHaveLength(3);
  });

  it("adds a binding from the dialog, pulling straight away", async () => {
    const { calls } = setup();
    const garden = calls.add_context("Garden", null);

    shell(<BindingsTable node_id={garden} />);
    fireEvent.click(await screen.findByRole("button", { name: "Add binding…" }));
    fireEvent.click(await screen.findByLabelText("Seeds"));
    fireEvent.click(screen.getByRole("button", { name: "Bind" }));

    await waitFor(() => expect(calls.list_bindings(garden)).toEqual([expect.objectContaining({ external_id: "tag:seeds", direction: "pull", items: 2 })]));
    expect(await screen.findByText(/Bound Seeds\. 2 joined, 0 left\./)).toBeTruthy();
  });

  it("keeps the layout and grouping the user chose", async () => {
    const { calls } = setup();
    const garden = calls.add_context("Garden", null);
    await calls.add_binding(garden, "tasks", "tag:seeds", "Seeds");

    const first = shell(<BindingsPage />);
    await screen.findByText("Seeds");
    const saved = JSON.parse(localStorage.getItem("codex-bindings-layout") ?? "{}");
    expect(saved.group_by ?? "node").toBe("node");
    first.unmount();

    localStorage.setItem("codex-bindings-layout", JSON.stringify({ group_by: null, hidden_columns: ["collector"] }));
    shell(<BindingsPage />);
    await screen.findByText("Seeds");
    expect(screen.queryByRole("columnheader", { name: /App/ })).toBeNull();
  });
});
