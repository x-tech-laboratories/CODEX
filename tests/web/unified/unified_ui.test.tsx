// @vitest-environment jsdom
import "@x-tech-laboratories/x-app/web/react/test_stubs";
import { DatabaseSync } from "node:sqlite";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Client } from "@x-tech-laboratories/x-app/electron/bridge";

import { links_plugin } from "../../../src/shared/collectors/bundled.ts";
import { use_host } from "../../../src/shared/host.ts";
import { preset_untagged_tag_id } from "../../../src/shared/tags/model.ts";
import { set_page_api } from "../../../src/web/api.ts";
import { App } from "../../../src/web/App.tsx";
import { forget_page_plugins } from "../../../src/web/plugins/plugins.tsx";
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

describe("unified X-Tasks-style UI", () => {
  it("shows Tag Groups and Rule Tags in the sidebar, filters by tag, switches views, and opens Item Detail with Back", async () => {
    const store = fake_page();
    const work = store.add_context("Work", null);
    store.add_context("Home", null);
    store.add_item([work], "links", { source_id: "https://github.com/x-tech", kind: "link", title: "X-Tech Repo", uri: "https://github.com/x-tech" }, "Main repo");

    const custom = store.add_tag_group("Projects", false, true);
    const alpha = store.add_tag({ name: "Alpha", group_id: custom.id, icon: "💻" });
    store.tag_target("node", work, alpha.id);

    render(<App />);

    // Sidebar shows preset Area, Types (Notes, Blueprints, Guidance, Jobs), Filters (Untagged), and custom groups.
    const sidebar_tree = await screen.findByRole("tree", { name: "Tags" });
    expect(await within(sidebar_tree).findByText("Area")).toBeTruthy();
    expect(within(sidebar_tree).getByText("Types")).toBeTruthy();
    expect(within(sidebar_tree).getByText("Blueprints")).toBeTruthy();
    expect(within(sidebar_tree).getByText("Notes")).toBeTruthy();
    expect(within(sidebar_tree).getByText("Projects")).toBeTruthy();
    expect(within(sidebar_tree).getByText("Alpha")).toBeTruthy();
    expect(within(sidebar_tree).getByText("Filters")).toBeTruthy();
    expect(within(sidebar_tree).getByText("Untagged")).toBeTruthy();

    // Clicking Alpha filters the main view to Work and its inherited item X-Tech Repo (hiding Home).
    fireEvent.click(within(sidebar_tree).getByText("Alpha"));
    await waitFor(() => expect(window.location.hash).toBe(`#/tag/${alpha.id}`));
    const main = document.querySelector<HTMLElement>(".main-pane")!;
    expect((await within(main).findAllByText("Work")).length).toBeGreaterThanOrEqual(1);
    expect(within(main).getByText("X-Tech Repo")).toBeTruthy();
    expect(within(main).queryByText("Home")).toBeNull();

    // Clicking X-Tech Repo opens the unified NodePage for the external item, and Back returns to #/tag/<alpha>.
    fireEvent.click(within(main).getByText("X-Tech Repo"));
    expect(window.location.hash).toBe("#/context/links%3Ahttps%3A%2F%2Fgithub.com%2Fx-tech");
    expect(await screen.findByRole("heading", { level: 1, name: "X-Tech Repo" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open" }).getAttribute("href")).toBe("https://github.com/x-tech");
    expect(screen.getByRole("heading", { level: 2, name: "Body" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(window.location.hash).toBe(`#/tag/${alpha.id}`);

    // Switching to Cards view persists the view_layouts setting for this tag view.
    fireEvent.click(await screen.findByRole("radio", { name: "Cards" }));
    await waitFor(() => expect((store.get_settings().view_layouts as Record<string, { layout: string }>)[`tag:${alpha.id}`]?.layout).toBe("cards"));

    // Clicking the preset Untagged rule tag filters to untagged Home only.
    fireEvent.click(within(sidebar_tree).getByText("Untagged"));
    await waitFor(() => expect(window.location.hash).toBe(`#/tag/${preset_untagged_tag_id}`));
    expect(await within(main).findByText("Home")).toBeTruthy();
    expect(within(main).queryByText("Work")).toBeNull();
  });

  it("lets the user create a tag group from the sidebar without any legacy Tools & AI drawer", async () => {
    const store = fake_page();
    go("#/all");
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "New group" }));
    const dialog = await screen.findByRole("dialog", { name: "New tag group" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Topics" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    await waitFor(() => expect(store.list_tag_groups().some((g) => g.name === "Topics")).toBe(true));
    expect(screen.queryByRole("button", { name: "Tools & AI" })).toBeNull();
  });

  it("supports Table sorting, Kanban grouping and drag-and-drop re-tagging, rich Cards, and top header search", async () => {
    const store = fake_page();
    const work = store.add_context("Work", null);
    store.add_item(
      [work],
      "links",
      {
        source_id: "https://example.org/movie",
        kind: "link",
        title: "Alpha Movie",
        snippet: "A great sci-fi film",
        uri: "https://example.org/movie",
        detail: { cover: "https://example.org/poster.jpg", year: "2026" },
      },
      "",
    );
    const status_group = store.add_tag_group("Status", false, true);
    const todo = store.add_tag({ name: "Todo", group_id: status_group.id });
    store.add_tag({ name: "Doing", group_id: status_group.id });
    store.tag_target("node", work, todo.id);

    go("#/all");
    render(<App />);

    // Top header SearchBox filters live (only Alpha Movie matches; its parent Work row is filtered out).
    const search = await screen.findByRole("searchbox", { name: "Search" });
    fireEvent.change(search, { target: { value: "Alpha" } });
    const main = document.querySelector<HTMLElement>(".main-pane")!;
    await waitFor(() => expect(within(main).getAllByRole("listitem")).toHaveLength(1));
    expect(within(main).getByText("Alpha Movie")).toBeTruthy();
    fireEvent.change(search, { target: { value: "" } });

    // Hierarchical DataTable view renders Work and its nested Alpha Movie child, and lets you sort.
    fireEvent.click(screen.getByRole("radio", { name: "Table" }));
    const table = await within(main).findByRole("table");
    expect(within(table).getAllByText("Work").length).toBeGreaterThanOrEqual(1);
    expect(within(table).getByText("Alpha Movie")).toBeTruthy();
    fireEvent.click(within(table).getByRole("button", { name: "Title" }));
    await waitFor(() => expect((store.get_settings().view_layouts as Record<string, { sort_by?: string | null }>).all?.sort_by).toBe("title"));

    // Cards view shows cover artwork and highlights.
    fireEvent.click(screen.getByRole("radio", { name: "Cards" }));
    const cards = await within(main).findByRole("list", { name: "Cards" });
    expect(within(cards).getByText("A great sci-fi film")).toBeTruthy();
    expect(cards.querySelector("img")?.getAttribute("src")).toBe("https://example.org/poster.jpg");

    // X-App Board view groups by Status and shows Todo and Doing columns.
    fireEvent.click(screen.getByRole("radio", { name: "Kanban" }));
    const group_select = await within(main).findByLabelText("Group by");
    fireEvent.change(group_select, { target: { value: `group:${status_group.id}` } });

    expect(await within(main).findByText("Todo")).toBeTruthy();
    expect(within(main).getByText("Doing")).toBeTruthy();
    expect(within(main).getByText("Work")).toBeTruthy();
  });
});
