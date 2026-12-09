// @vitest-environment jsdom
import "@x-tech-laboratories/x-app/web/react/test_stubs";
import { DatabaseSync } from "node:sqlite";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { Client } from "@x-tech-laboratories/x-app/electron/bridge";
import { Dialogs } from "@x-tech-laboratories/x-app/web/react/dialog";

import { global_context_id } from "../../../src/shared/contexts/model.ts";
import { set_page_api } from "../../../src/web/api.ts";
import { NodesTablePage } from "../../../src/web/contexts/NodesTablePage.tsx";
import "../../../src/web/graph/node_widget.tsx";
import "../../../src/web/guidance/node_widget.tsx";
import { bind_methods, open_store, type ContextMethods } from "../../fixtures/store.ts";

function fake_store(): { database: DatabaseSync; methods: ContextMethods } {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  const methods = bind_methods(() => database, () => undefined);
  const calls = Object.fromEntries(Object.entries(methods).map(([name, call]) => [name, async (...args: unknown[]) => (call as (...args: unknown[]) => unknown)(...args)]));
  set_page_api({ host: "desktop", calls: calls as unknown as Client<ContextMethods>, device: null, backups: null, on_change: () => () => undefined, on_event: () => () => undefined });
  return { database, methods };
}

afterEach(() => {
  cleanup();
});

describe("NodesTablePage", () => {
  it("lists all nodes, shows registered type columns when filtered by type, filters by flag/shape/query, and opens NodePanel", async () => {
    const { database, methods } = fake_store();
    const home = methods.add_context("Home");
    const kitchen = methods.add_context("Kitchen", home);
    methods.add_item([kitchen], "x-tasks", { source_id: "t1", kind: "task", title: "Clean counters" });
    const alex = methods.add_entry("entity", "Alex", "Neighbour", { kind: "person", other_names: ["Al"] }, null, home);
    methods.set_guidance("global", "Keep answers brief.", "", "convention");
    const retired = methods.add_entry("note", "Old lease", "Expired lease.");
    methods.retire_entry(retired);
    const archived = methods.add_context("Archived attic", home);
    methods.set_context_archived(archived, true);
    const research = methods.add_context("Solar roof", home);
    methods.set_node_research(research, true);
    const program = bind_methods(() => database, () => undefined, "program");
    program.add_entry("note", "Proposed note", "Waiting.");
    methods.add_node_parent(kitchen, global_context_id);

    render(
      <>
        <NodesTablePage />
        <Dialogs />
      </>,
    );

    expect(await screen.findByRole("button", { name: "Kitchen" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Alex" })).toBeTruthy();

    // Filter by type "entity": registered columns Kind and Other names appear with resize handles.
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "entity" } });
    expect(await screen.findByRole("columnheader", { name: /^Kind/ })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: /^Other names/ })).toBeTruthy();
    expect(screen.getByRole("separator", { name: "Resize the Path column" })).toBeTruthy();
    expect(screen.getByText("Al")).toBeTruthy();

    // Filter by type "guidance": registered column Kind appears.
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "guidance" } });
    expect(await screen.findByText("Convention")).toBeTruthy();

    // Reset to all types and exercise flag filters.
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Flag"), { target: { value: "retired" } });
    expect(await screen.findByRole("button", { name: "Old lease" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Flag"), { target: { value: "proposed" } });
    expect(await screen.findByRole("button", { name: "Proposed note" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Flag"), { target: { value: "archived" } });
    expect(await screen.findByRole("button", { name: "Archived attic" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Flag"), { target: { value: "research" } });
    expect(await screen.findByRole("button", { name: "Solar roof" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Flag"), { target: { value: "unfiled" } });
    fireEvent.change(screen.getByLabelText("Flag"), { target: { value: "all" } });

    // Exercise shape filters and text query.
    fireEvent.change(screen.getByLabelText("Shape"), { target: { value: "redundant_clone" } });
    expect(await screen.findByRole("button", { name: "Kitchen" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Shape"), { target: { value: "any_issue" } });
    fireEvent.change(screen.getByLabelText("Shape"), { target: { value: "all" } });
    fireEvent.change(screen.getByLabelText("Filter nodes"), { target: { value: "no-match-xyz" } });
    expect(await screen.findByText("No matching nodes")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Filter nodes"), { target: { value: "Alex" } });

    // Clicking a row opens NodePanel in place beside the table.
    fireEvent.click(await screen.findByRole("button", { name: "Alex" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Alex" }).getAttribute("aria-current")).toBe("true"));
    expect(alex).toBeTruthy();

    // Multi-select + bulk actions: select, clear, archive, bring back, move, delete, and column sort/resize.
    fireEvent.change(screen.getByLabelText("Filter nodes"), { target: { value: "" } });
    fireEvent.keyDown(screen.getByRole("separator", { name: "Resize the Path column" }), { key: "ArrowRight" });
    fireEvent.click(screen.getByRole("button", { name: "Path" }));

    const kitchen_cb = await screen.findByRole("checkbox", { name: "Select Kitchen" });
    fireEvent.click(kitchen_cb);
    const bar = await screen.findByRole("region", { name: "Bulk actions" });
    expect(bar.textContent).toContain("1 selected");
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("region", { name: "Bulk actions" })).toBeNull();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select Kitchen" }));
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(methods.list_contexts(true).find((c) => c.id === kitchen)?.is_archived).toBe(true));

    // Bring back archived node via bulk action.
    fireEvent.change(screen.getByLabelText("Flag"), { target: { value: "archived" } });
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select Kitchen" }));
    fireEvent.click(screen.getByRole("button", { name: "Bring back" }));
    await waitFor(() => expect(methods.list_contexts(true).find((c) => c.id === kitchen)?.is_archived).toBe(false));
    fireEvent.change(screen.getByLabelText("Flag"), { target: { value: "all" } });

    // Bulk move and bulk delete a blueprint.
    const bp = methods.add_blueprint("Deploy flow", "When shipping", "1. Push", null);
    fireEvent.change(screen.getAllByLabelText("Type")[0]!, { target: { value: "blueprint" } });
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select Deploy flow" }));
    fireEvent.click(screen.getByRole("button", { name: "Move under…" }));
    const move_dialog = await screen.findByRole("dialog", { name: "Move 1 node" });
    fireEvent.change(screen.getByLabelText("Move under"), { target: { value: home } });
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    await waitFor(() => expect(methods.list_contexts(true).find((c) => c.id === bp)?.parent_id).toBe(home));
    expect(move_dialog).toBeTruthy();

    fireEvent.click(await screen.findByRole("checkbox", { name: "Select Deploy flow" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete…" }));
    const del_dialog = await screen.findByRole("dialog", { name: "Delete 1 node?" });
    fireEvent.click(del_dialog.querySelector("button.danger")!);
    await waitFor(() => expect(methods.list_contexts(true).some((c) => c.id === bp)).toBe(false));
  });
});

describe("NodesTablePage custom columns", () => {
  it("shows a custom field marked as a column, with each node's value", async () => {
    const { methods } = fake_store();
    methods.add_entry("field", "Paid", "", { kind: "yes_no", column: true });
    methods.add_entry("field", "Notes on it", "", { kind: "text" });
    const trip = methods.add_context("Trip");
    methods.change_entry(trip, { attributes: { custom: { paid: true, notes_on_it: "Hidden" } } });
    render(
      <>
        <NodesTablePage />
        <Dialogs />
      </>,
    );
    expect(await screen.findByRole("columnheader", { name: /^Paid/ })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: /^Notes on it/ })).toBeNull();
    expect(await screen.findByText("Yes")).toBeTruthy();
  });
});
