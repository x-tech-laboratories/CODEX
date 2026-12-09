// @vitest-environment jsdom
import "@x-tech-laboratories/x-app/web/react/test_stubs";
import { DatabaseSync } from "node:sqlite";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { Client } from "@x-tech-laboratories/x-app/electron/bridge";
import { Dialogs } from "@x-tech-laboratories/x-app/web/react/dialog";
import { Toasts } from "@x-tech-laboratories/x-app/web/react/toasts";

import { bind_methods, is_read_only, open_store, type ContextMethods } from "../../fixtures/store.ts";
import { set_page_api } from "../../../src/web/api.ts";
import "../../../src/web/containers/node_widget.tsx";
import { RoutingPage } from "../../../src/web/containers/RoutingPage.tsx";
import { NodePage } from "../../../src/web/contexts/NodePage.tsx";

afterEach(() => {
  cleanup();
});

function setup() {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  const sync_calls = bind_methods(() => database, () => undefined);
  const listeners = new Set<() => void>();
  const wrapped = Object.fromEntries(
    Object.entries(sync_calls).map(([name, fn]) => [
      name,
      async (...args: unknown[]) => {
        const result = await (fn as (...a: unknown[]) => unknown)(...args);
        if (!is_read_only(name)) for (const listener of listeners) listener();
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

describe("Container RoutingPage and Container node widget", () => {
  it("renders RoutingPage, creates a container, previews rules, and approves pending moves", async () => {
    const { calls } = setup();
    const inbox = calls.add_context("Inbox");
    const fun_id = calls.add_container("Fun", null, "area");
    calls.add_item([inbox], "links", {
      source_id: "yt-1",
      kind: "link",
      title: "Cool Video",
      uri: "https://youtube.com/watch?v=abc",
    });
    calls.add_routing_rule({
      name: "YouTube to Fun",
      target_node_id: fun_id,
      mode: "preview",
      condition: { match: "all", conditions: [{ kind: "uri", text: "youtube.com", matches: true }] },
    });

    render(
      <>
        <RoutingPage />
        <Dialogs />
        <Toasts />
      </>,
    );

    await screen.findByText("YouTube to Fun");
    fireEvent.click(screen.getByRole("button", { name: /^Preview$/i }));
    await screen.findByText(/Preview: YouTube to Fun \(1\)/);
    expect(screen.getByText("Cool Video")).toBeTruthy();

    // Run routing queues the preview move, then Approve applies it.
    fireEvent.click(screen.getByRole("button", { name: /Run now/i }));
    await screen.findByText(/Pending Moves \(1\)/);
    fireEvent.click(screen.getByRole("button", { name: /Approve/i }));
    await waitFor(() => expect(calls.get_context(fun_id).items).toHaveLength(1));

    // Change conflict policy setting from the header dropdown.
    fireEvent.change(screen.getByLabelText("Conflict policy"), { target: { value: "priority" } });
    await waitFor(() => expect(calls.get_settings().routing_conflict_policy).toBe("priority"));
  });

  it("renders Container node widget on NodePage with role selector and bindings", async () => {
    const { calls } = setup();
    const fun_id = calls.add_container("Fun", null, "area");
    calls.add_container_binding(fun_id, "bookmarks", "folder:fun", "Bookmarks/Fun", "both");

    render(
      <>
        <NodePage id={fun_id} />
        <Dialogs />
        <Toasts />
      </>,
    );

    await screen.findByLabelText("Remove binding Bookmarks/Fun");
    const role_select = screen.getByLabelText("Container role") as HTMLSelectElement;
    expect(role_select.value).toBe("area");
    fireEvent.change(role_select, { target: { value: "project" } });
    await waitFor(() => expect(calls.get_container(fun_id).role).toBe("project"));

    fireEvent.click(screen.getByLabelText("Remove binding Bookmarks/Fun"));
    await waitFor(() => expect(calls.get_container(fun_id).bindings).toHaveLength(0));
  });
});
