// @vitest-environment jsdom
import "@x-tech-laboratories/x-app/web/react/test_stubs";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { Client } from "@x-tech-laboratories/x-app/electron/bridge";
import { Dialogs } from "@x-tech-laboratories/x-app/web/react/dialog";

import { drizzle_of } from "../../../src/shared/feature.ts";
import { background_devices } from "../../../src/shared/jobs/schema.ts";
import { type McpConnector } from "../../../src/shared/mcp/connector.ts";
import type { McpServerRecord, McpServerSummary } from "../../../src/shared/mcp/model.ts";
import type { ContextMethods } from "../../fixtures/store.ts";
import { data_watch, set_page_api } from "../../../src/web/api.ts";
import { device_words, fields_of } from "../../../src/web/mcp/McpServers.tsx";
import { forget_page_plugins } from "../../../src/web/plugins/plugins.tsx";
import { SettingsView } from "../../../src/web/settings/SettingsView.tsx";
import { start_fixture, type Fixture } from "../../fixtures/assistant_fixture.ts";
import { use_host } from "../../../src/shared/host.ts";

afterEach(() => {
  cleanup();
  forget_page_plugins();
  use_host({ mcp: null });
  use_host({ assistant: null });
});

const tool = (name: string, read_only = true) => ({ name, description: `Does ${name}.`, read_only, input_schema: { type: "object", properties: {} } });

// The item calls an X-app answers, as MCP tools.
const item_tools = ["list_item_kinds", "search_items", "get_items", "list_item_changes"].map((name) => tool(name));

// A stand-in for the servers, so the page's test starts nothing: a server at an address is an X-app answering the item
// calls with tasks, a local command a plain tool server.
function start(): { fixture: Fixture; listed: McpServerRecord[] } {
  const fixture = start_fixture();
  const listed: McpServerRecord[] = [];
  const connector: McpConnector = {
    list_tools: async (server) => (
      listed.push(server),
      {
        tools: server.transport === "http" ? [...item_tools, tool("add_task", false)] : [tool("read_file"), tool("write_file", false)],
        instructions: "",
      }
    ),
    call_tool: async (_, name) => (name === "list_item_kinds" ? JSON.stringify([{ kind: "task", label: "Task", has_text: true }]) : "ok"),
    forget: async () => undefined,
  };
  use_host({ mcp: connector });
  const calls = Object.fromEntries(Object.entries(fixture.calls).map(([name, call]) => [name, async (...args: unknown[]) => (call as (...args: unknown[]) => unknown)(...args)]));
  set_page_api({ host: "web", calls: calls as unknown as Client<ContextMethods>, device: null, backups: null, on_change: () => () => undefined, on_event: () => () => undefined });
  render(
    <>
      <SettingsView />
      <Dialogs />
    </>,
  );
  return { fixture, listed };
}

describe("the connections in Settings", () => {
  it("add an app at its address as one row giving both its items, with their own marks, and its other tools", async () => {
    const { fixture } = start();
    fireEvent.click(await screen.findByRole("button", { name: "Add a connection…" }, { timeout: 5000 }));
    const adding = await screen.findByRole("dialog");
    fireEvent.change(within(adding).getByLabelText("Name"), { target: { value: "Planner" } });
    fireEvent.change(within(adding).getByLabelText("Address"), { target: { value: "https://tasks.example.org/api/mcp" } });
    fireEvent.click(within(adding).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(fixture.calls.list_mcp_servers()).toHaveLength(1));
    expect(fixture.calls.list_mcp_servers()[0]!.items).toEqual({ kinds: [{ kind: "task", label: "Task", has_text: true }], collector: "app.planner", mark_key: "codex.items/app.planner" });
    expect(await screen.findByText("Task · 1 tool")).toBeTruthy();

    fireEvent.click(await screen.findByRole("button", { name: "Open Planner" }));
    const dialog = (await screen.findAllByRole("dialog")).at(-1)!;
    expect(await within(dialog).findByText("Task")).toBeTruthy();
    expect(await within(dialog).findByLabelText("Offer add_task")).toBeTruthy();
    expect(within(dialog).queryByLabelText("Offer get_items")).toBeNull();
    const marks = within(dialog).getAllByLabelText("May be sent to a hosted engine");
    fireEvent.click(marks.at(-1)!);
    await waitFor(() => expect(fixture.calls.get_settings().source_marks).toEqual({ "codex.items/app.planner": { send_to_hosted: true, trusted: false } }));
  });

  it("add a local server, show its tools with their marks and switches, turn it off and remove it", async () => {
    const { fixture, listed } = start();
    fireEvent.click(await screen.findByRole("button", { name: "Add a connection…" }, { timeout: 5000 }));
    const adding = await screen.findByRole("dialog");
    fireEvent.change(within(adding).getByLabelText("Reached as"), { target: { value: "stdio" } });
    fireEvent.change(within(adding).getByLabelText("Name"), { target: { value: "Notes" } });
    fireEvent.change(within(adding).getByLabelText("Program"), { target: { value: "/usr/bin/mcp-files" } });
    fireEvent.change(within(adding).getByLabelText("Arguments"), { target: { value: "--root\n/home/notes\n" } });
    fireEvent.change(within(adding).getByLabelText("Variables passed"), { target: { value: "NOTES_TOKEN, OTHER" } });
    fireEvent.click(within(adding).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(fixture.calls.list_mcp_servers()).toHaveLength(1));
    expect(listed[0]).toMatchObject({ name: "Notes", transport: "stdio", command: "/usr/bin/mcp-files", args: ["--root", "/home/notes"], variables: ["NOTES_TOKEN", "OTHER"] });

    fireEvent.click(await screen.findByRole("button", { name: "Open Notes" }));
    const dialog = (await screen.findAllByRole("dialog")).at(-1)!;
    expect(await within(dialog).findByText(/2 listed/)).toBeTruthy();
    expect(within(dialog).getByText(/They stay on this computer\./)).toBeTruthy();
    fireEvent.click(await within(dialog).findByLabelText("May be used after reading private sources"));
    await waitFor(() => expect(fixture.calls.get_settings().tool_plugins).toEqual({ "codex.mcp/mcp_notes": { after_private: true } }));
    fireEvent.click(within(dialog).getByLabelText("Offer write_file"));
    await waitFor(async () => expect((await fixture.calls.list_plugin_tools())[0]!.tools.find((tool) => tool.tool === "write_file")!.enabled).toBe(false));

    fireEvent.click(within(dialog).getByLabelText("Notes on"));
    await waitFor(() => expect(fixture.calls.list_mcp_servers()[0]!.enabled).toBe(false));
    expect(listed).toHaveLength(1);

    fireEvent.click(within(dialog).getByRole("button", { name: "Remove…" }));
    const confirm = (await screen.findAllByRole("dialog")).at(-1)!;
    fireEvent.click(within(confirm).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(fixture.calls.list_mcp_servers()).toEqual([]));
  });

  it("show a local server added on another device as running there, and move it here only once its command is confirmed", async () => {
    const { fixture, listed } = start();
    drizzle_of(fixture.database).insert(background_devices).values({ id: "laptop-id", name: "Laptop", kind: "desktop", started_at: new Date().toISOString() }).run();
    fixture.calls.set_setting("mcp_servers", [
      { id: "notes", name: "Notes", transport: "stdio", command: "/usr/bin/mcp-files", args: ["--root", "/home/notes"], variables: ["NOTES_TOKEN"], device: "laptop-id", enabled: true, tools: [{ name: "read_file", description: "", read_only: true, input_schema: {} }], listed_at: "" },
    ]);
    data_watch.bump();
    expect(await screen.findByText("Runs on Laptop")).toBeTruthy();

    fireEvent.click(await screen.findByRole("button", { name: "Open Notes" }));
    const dialog = (await screen.findAllByRole("dialog")).at(-1)!;
    expect(within(dialog).getByText(/Not offered on this device/)).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Refresh" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Move to this device…" }));
    const confirm = (await screen.findAllByRole("dialog")).at(-1)!;
    expect(within(confirm).getByText(/--root/).textContent).toBe("/usr/bin/mcp-files\n--root\n/home/notes");
    expect(within(confirm).getByText("Variables passed: NOTES_TOKEN")).toBeTruthy();
    expect(within(confirm).getByText("It stops running on Laptop.")).toBeTruthy();
    expect(listed).toEqual([]);
    fireEvent.click(within(confirm).getByRole("button", { name: "Run it here" }));
    await waitFor(() => expect(fixture.calls.list_mcp_servers()[0]).toMatchObject({ runs_here: true }));
    expect(listed).toHaveLength(1);
  });

  it("name where a server runs in plain words", () => {
    const words = (runs_here: boolean, device: string, device_name: string) => device_words({ runs_here, device, device_name } as McpServerSummary);
    expect(words(true, "here", "")).toBe("This device");
    expect(words(false, "laptop", "Laptop")).toBe("Runs on Laptop");
    expect(words(false, "laptop", "")).toBe("Runs on another device");
    expect(words(false, "", "")).toBe("Runs on no device yet");
  });

  it("send an address server's token only when one is typed, keeping the stored one otherwise", () => {
    const values = { name: "Far", transport: "http" as const, address: "https://mcp.example.org/mcp", token: "", command: "", args: "", variables: "" };
    expect(fields_of(values, true)).toEqual({ name: "Far", transport: "http", address: "https://mcp.example.org/mcp", token: null });
    expect(fields_of(values, false)).toMatchObject({ token: "" });
    expect(fields_of({ ...values, token: "new" }, true, false)).toMatchObject({ token: "new", enabled: false });
  });
});
