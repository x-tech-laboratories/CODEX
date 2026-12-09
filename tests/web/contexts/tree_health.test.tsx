// @vitest-environment jsdom
import "@x-tech-laboratories/x-app/web/react/test_stubs";
import { DatabaseSync } from "node:sqlite";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { Client } from "@x-tech-laboratories/x-app/electron/bridge";
import { Dialogs } from "@x-tech-laboratories/x-app/web/react/dialog";

import { global_context_id } from "../../../src/shared/contexts/model.ts";
import { set_page_api } from "../../../src/web/api.ts";
import { MissingItemsSection, TreeShapeSection, UnfiledTraySection } from "../../../src/web/contexts/TreeHealth.tsx";
import { bind_methods, open_store, type ContextMethods } from "../../fixtures/store.ts";

function fake_store(): ContextMethods & { database: DatabaseSync } {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  const methods = bind_methods(() => database, () => undefined);
  const calls = Object.fromEntries(Object.entries(methods).map(([name, call]) => [name, async (...args: unknown[]) => (call as (...args: unknown[]) => unknown)(...args)]));
  set_page_api({ host: "desktop", calls: calls as unknown as Client<ContextMethods>, device: null, backups: null, on_change: () => () => undefined, on_event: () => () => undefined });
  return Object.assign(methods, { database });
}

afterEach(() => {
  cleanup();
});

describe("TreeHealth", () => {
  it("renders unfiled items and leaf entries and files them into a destination node", async () => {
    const store = fake_store();
    const home = store.add_context("Home");
    const kitchen = store.add_context("Kitchen", home);
    const loose = store.add_entry("note", "Loose note", "Floating at root.");
    const item = store.add_item([global_context_id], "x-tasks", { source_id: "t1", kind: "task", title: "Buy milk" });
    store.set_item_note(global_context_id, item, "grocery run");

    render(<UnfiledTraySection all={store.list_contexts(true)} />);

    expect(await screen.findByText("Buy milk")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Loose note" })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("File Buy milk"), { target: { value: kitchen } });
    await waitFor(() => expect(store.list_unfiled().items).toEqual([]));

    fireEvent.change(screen.getByLabelText("Move Loose note"), { target: { value: home } });
    await waitFor(() => expect(store.list_unfiled().entries.map((entry) => entry.id)).not.toContain(loose));
  });

  it("renders tree shape issues and removes redundant clones on click", async () => {
    const store = fake_store();
    const work = store.add_context("Work");
    const project = store.add_context("Project A", work);
    store.add_item([project], "x-tasks", { source_id: "t1", kind: "task", title: "Ship it" });
    store.add_context("Empty folder");
    store.add_node_parent(project, global_context_id);

    render(<TreeShapeSection />);

    expect(await screen.findByText("Redundant clone")).toBeTruthy();
    expect(screen.getByText("Empty branch")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove clone" }));
    await waitFor(() => expect(store.get_tree_shape().filter((issue) => issue.kind === "redundant_clone")).toEqual([]));
  });

  it("lists missing items and clears them, one or all, once agreed", async () => {
    const store = fake_store();
    const work = store.add_context("Work");
    const gone = store.add_item([work], "x-tasks", { source_id: "t1", kind: "task", title: "Old task" });
    const also = store.add_item([work], "links", { source_id: "https://gone.example", kind: "link", title: "Dead link" });
    store.add_item([work], "x-tasks", { source_id: "t2", kind: "task", title: "Live task" });
    store.database.prepare("UPDATE items SET status = 'missing' WHERE id IN (?, ?)").run(gone, also);

    render(
      <>
        <MissingItemsSection />
        <Dialogs />
      </>,
    );

    expect(await screen.findByText("Old task")).toBeTruthy();
    expect(screen.getByText("x-tasks — under Work")).toBeTruthy();
    const agree = async () => {
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Clear" }));
    };
    fireEvent.click(screen.getAllByRole("button", { name: "Clear" })[0]!);
    await agree();
    await waitFor(() => expect(store.list_missing_items()).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    await agree();
    await waitFor(() => expect(store.list_missing_items()).toEqual([]));
    expect(store.list_filed_items().map((item) => item.title)).toEqual(["Live task"]);
  });
});
