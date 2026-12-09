// @vitest-environment jsdom
import "@x-tech-laboratories/x-app/web/react/test_stubs";
import { DatabaseSync } from "node:sqlite";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { define_plugin } from "@x-tech-laboratories/x-app/plugins";
import type { Client } from "@x-tech-laboratories/x-app/electron/bridge";
import { Dialogs } from "@x-tech-laboratories/x-app/web/react/dialog";
import { Toasts } from "@x-tech-laboratories/x-app/web/react/toasts";

import { app_info } from "../../../src/shared/collectors/collector.ts";
import { add_store_plugins, type ContextPluginApi } from "../../../src/shared/collectors/host.ts";
import { bind_methods, is_read_only, open_store, type ContextMethods } from "../../fixtures/store.ts";
import { set_page_api } from "../../../src/web/api.ts";
import "../../../src/web/containers/node_widget.tsx";
import { RoutingPage } from "../../../src/web/containers/RoutingPage.tsx";
import { NodePage } from "../../../src/web/contexts/NodePage.tsx";
import { node_type_parts } from "../../../src/web/contexts/node_types.tsx";

add_store_plugins(
  () =>
    define_plugin<ContextPluginApi>({
      id: "codex.web-test-listed",
      name: "Web Test Listed",
      version: app_info.version,
      app: app_info.id,
      description: "Test collector with listed containers",
      start: (context) => {
        context.provide("collector", "web_listed", {
          label: "Web Listed",
          kinds: ["link"],
          containers: {
            single_home: true,
            list: async () => [
              { id: "folder:fun", label: "Fun Folder", kind: "Folder" },
              { id: "folder:work", label: "Work Folder", kind: "Folder" },
            ],
            place: async (source_id) => ({ source_id }),
          },
        });
      },
    }),
  () =>
    define_plugin<ContextPluginApi>({
      id: "codex.web-test-manual",
      name: "Web Test Manual",
      version: app_info.version,
      app: app_info.id,
      description: "Test collector without container listing",
      start: (context) => {
        context.provide("collector", "web_manual", {
          label: "Web Manual",
          kinds: ["link"],
          containers: {
            single_home: true,
            place: async (source_id) => ({ source_id }),
          },
        });
      },
    }),
);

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

describe("Container RoutingPage and Container node widget", () => {
  it("renders RoutingPage, creates a container, previews rules, and approves pending moves", async () => {
    const { calls } = setup();
    const inbox = calls.add_context("Inbox");
    const fun_id = calls.add_container("Fun", null);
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

  it("renders Container node widget on NodePage with bindings", async () => {
    const { calls } = setup();
    const fun_id = calls.add_container("Fun", null);
    calls.add_container_binding(fun_id, "bookmarks", "folder:fun", "Bookmarks/Fun", "both");

    render(
      <>
        <NodePage id={fun_id} />
        <Dialogs />
        <Toasts />
      </>,
    );

    await screen.findByLabelText("Remove binding Bookmarks/Fun");
    fireEvent.click(screen.getByLabelText("Remove binding Bookmarks/Fun"));
    await waitFor(() => expect(calls.get_container(fun_id).bindings).toHaveLength(0));
    await screen.findByText("No external app containers bound yet.");

    // Open AddBindingDialog and bind a listed container.
    fireEvent.click(screen.getByRole("button", { name: "Bind app container" }));
    const collector_select = await screen.findByLabelText("App / collector");
    fireEvent.change(collector_select, { target: { value: "web_listed" } });
    const ext_select = await screen.findByLabelText("External container");
    fireEvent.change(ext_select, { target: { value: "folder:work" } });
    fireEvent.change(screen.getByLabelText("Sync direction"), { target: { value: "push" } });
    fireEvent.click(screen.getByRole("button", { name: "Bind" }));
    await waitFor(() => expect(calls.get_container(fun_id).bindings).toHaveLength(1));

    // Open AddBindingDialog again and bind a manual container ID (collector without list).
    fireEvent.click(screen.getByRole("button", { name: "Bind app container" }));
    const collector_select2 = await screen.findByLabelText("App / collector");
    fireEvent.change(collector_select2, { target: { value: "web_manual" } });
    const id_input = await screen.findByLabelText("Container ID");
    fireEvent.change(id_input, { target: { value: "tag:custom" } });
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Custom Tag" } });
    fireEvent.change(screen.getByLabelText("Sync direction"), { target: { value: "pull" } });
    fireEvent.click(screen.getByRole("button", { name: "Bind" }));
    await waitFor(() => expect(calls.get_container(fun_id).bindings).toHaveLength(2));

    // Verify registered container column reports the binding count.
    const spec = node_type_parts("container");
    expect(spec.columns?.[0]?.value(calls.get_entry(fun_id).entry)).toBe("2");
  });

  it("creates containers and rules via dialogs, reorders, toggles, edits, deletes, and dismisses conflicts", async () => {
    const { calls } = setup();
    const inbox = calls.add_context("Inbox");

    render(
      <>
        <RoutingPage />
        <Dialogs />
        <Toasts />
      </>,
    );

    // Empty state guidance appears when there are no containers yet.
    await screen.findByText(/Create a container node first/);

    // Create a container via NewContainerDialog.
    fireEvent.click(screen.getByRole("button", { name: /New container/i }));
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Fun" } });
    fireEvent.change(screen.getByLabelText("Parent node"), { target: { value: inbox } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(calls.list_containers()).toHaveLength(1));
    const fun_id = calls.list_containers()[0]!.id;
    const work_id = calls.add_container("Work", null);
    calls.add_container_binding(fun_id, "web_listed", "folder:fun", "Fun Folder", "push");
    calls.add_container_binding(work_id, "web_listed", "folder:work", "Work Folder", "push");

    // Preview all with no rules shows the empty preview message and can be closed.
    fireEvent.click(screen.getByRole("button", { name: /Preview all/i }));
    await screen.findByText("No items would be moved.");
    fireEvent.click(screen.getByLabelText("Close preview"));
    await waitFor(() => expect(screen.queryByText("No items would be moved.")).toBeNull());

    // Create a rule via RuleDialog.
    fireEvent.click(screen.getByRole("button", { name: /Add rule/i }));
    fireEvent.change(await screen.findByLabelText("Rule name"), { target: { value: "Rule A" } });
    fireEvent.change(screen.getByLabelText("Target container"), { target: { value: fun_id } });
    fireEvent.change(screen.getByLabelText("Apply mode"), { target: { value: "auto" } });
    fireEvent.click(screen.getByLabelText("Also move item in bound external app container"));
    fireEvent.click(screen.getByLabelText("Also move item in bound external app container"));
    fireEvent.click(screen.getByLabelText("Enabled"));
    fireEvent.click(screen.getByLabelText("Enabled"));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await screen.findByText("Rule A");

    // Add a second rule so reorder and conflict paths can be tested.
    calls.add_routing_rule({
      name: "Rule B",
      target_node_id: work_id,
      mode: "preview",
      condition: { match: "all", conditions: [{ kind: "uri", text: "example.com", matches: true }] },
    });
    // Trigger reload by updating Rule A via UI: move down, then move up.
    fireEvent.click(screen.getByRole("button", { name: "Switch to Preview" }));
    await screen.findByText("Rule B");
    fireEvent.click(screen.getByLabelText("Move Rule A down"));
    await waitFor(() => expect(calls.list_routing_rules()[0]!.name).toBe("Rule B"));
    fireEvent.click(screen.getByLabelText("Move Rule A up"));
    await waitFor(() => expect(calls.list_routing_rules()[0]!.name).toBe("Rule A"));

    // Toggle enable checkbox on Rule A.
    fireEvent.click(screen.getByLabelText("Enable Rule A"));
    await waitFor(() => expect(calls.list_routing_rules()[0]!.enabled).toBe(false));
    fireEvent.click(screen.getByLabelText("Enable Rule A"));
    await waitFor(() => expect(calls.list_routing_rules()[0]!.enabled).toBe(true));

    // Edit Rule A via RuleDialog.
    fireEvent.click(screen.getByLabelText("Edit Rule A"));
    const name_input = await screen.findByLabelText("Rule name");
    fireEvent.change(name_input, { target: { value: "Rule A Edited" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Rule A Edited");

    // Create a conflict (both Rule A Edited and Rule B match the same single-home item) and dismiss it.
    calls.update_routing_rule(calls.list_routing_rules()[0]!.id, {
      condition: { match: "all", conditions: [{ kind: "uri", text: "example.com", matches: true }] },
    });
    calls.add_item([inbox], "web_listed", {
      source_id: "item-conflict",
      kind: "link",
      title: "Conflict Link",
      uri: "https://example.com/page",
    });
    fireEvent.click(screen.getByRole("button", { name: /Run now/i }));
    await screen.findAllByText("Conflict");
    expect(screen.getAllByText(/competing:/).length).toBeGreaterThan(0);
    for (const btn of screen.getAllByRole("button", { name: /Dismiss/i })) fireEvent.click(btn);
    await waitFor(() => expect(calls.list_pending_moves("pending")).toHaveLength(0));

    // Delete Rule B.
    fireEvent.click(screen.getByLabelText("Delete Rule B"));
    await waitFor(() => expect(calls.list_routing_rules()).toHaveLength(1));
  });
});
