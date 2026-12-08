// @vitest-environment jsdom
import "@x-tech-laboratories/x-app/web/react/test_stubs";
import { DatabaseSync } from "node:sqlite";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { Client } from "@x-tech-laboratories/x-app/electron/bridge";

import { global_context_id } from "../../../src/shared/contexts/model.ts";
import { run_tree_pass } from "../../../src/shared/maintenance/tree_pass.ts";
import { set_page_api } from "../../../src/web/api.ts";
import { PassReview } from "../../../src/web/inbox/PassReview.tsx";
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

describe("PassReview", () => {
  it("shows Made changes with Undo and Waiting proposals with Approve/Reject and branch diffs", async () => {
    const { database, methods } = fake_store();
    const home = methods.add_context("Home");
    const kitchen = methods.add_context("Kitchen remodel", home);
    methods.add_item([global_context_id], "x-tasks", { source_id: "t1", kind: "task", title: "Kitchen remodel tile quote" });
    methods.add_entry("note", "Kitchen remodel budget", "Cabinet and countertop estimates for kitchen remodel.");

    // Allow move_item in background (Made), keep move_context at proposal (Waiting for you).
    methods.set_action_level("move_item", "background");
    run_tree_pass(database);

    render(<PassReview />);

    expect(await screen.findByText("Background pass")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Made" })).toBeTruthy();
    expect(screen.getByText("Waiting for you")).toBeTruthy();
    expect(screen.getByText(/Global → Global › Home › Kitchen remodel/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(methods.list_background_pass().made).toEqual([]));

    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    await waitFor(() => expect(methods.list_background_pass().waiting).toEqual([]));
    expect(methods.get_context(kitchen).items).toEqual([]);
  });

  it("returns null when nothing was made or waits", () => {
    fake_store();
    const { container } = render(<PassReview />);
    expect(container.textContent).toBe("");
  });
});
