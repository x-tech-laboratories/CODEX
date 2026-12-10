// Connections that answer the standard item calls: one MCP server per app gives both its tools and its items, read
// through one generic collector over those calls as MCP tools, against a fake X-app serving them at /api/mcp.

import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { hidden_secret } from "@x-tech-laboratories/x-app/plugins";

import { node_mcp_connector } from "../../../src/server/tools/mcp_client.ts";
import { open_collector_sources } from "../../../src/shared/conversations/tools.ts";
import { open_plugin_host } from "../../../src/shared/collectors/host.ts";
import { use_host } from "../../../src/shared/host.ts";
import { open_screen } from "../../../src/shared/privacy/screen.ts";
import { open_index } from "../../../src/shared/search/index_tables.ts";
import { sync_documents } from "../../../src/shared/search/indexer.ts";
import { read_cursor } from "../../../src/shared/sources/collector.ts";
import { answers_item_calls, is_no_such_call, mcp_item_client } from "../../../src/shared/sources/mcp_items.ts";
import { bind_methods, open_store } from "../../fixtures/store.ts";
import { start_fake_item_app, type FakeItemApp } from "../../fixtures/fake_item_app.ts";

const token = "read-only-test-token";
let apps: FakeItemApp[] = [];

async function fake(options: Parameters<typeof start_fake_item_app>[0] = {}): Promise<FakeItemApp> {
  const app = await start_fake_item_app(options);
  apps.push(app);
  return app;
}

function store() {
  const database = new DatabaseSync(":memory:");
  open_store(database);
  return { database, calls: bind_methods(() => database, () => undefined) };
}

function connect(calls: ReturnType<typeof store>["calls"], name: string, app: FakeItemApp, given = token) {
  return calls.add_mcp_server({ name, transport: "http", address: app.mcp_address, token: given });
}

beforeEach(() => {
  use_host({ plugins: [], mcp: node_mcp_connector });
});

afterEach(async () => {
  await node_mcp_connector.forget();
  use_host({ mcp: null });
  await Promise.all(apps.map((app) => app.close()));
  apps = [];
});

const notes = [
  { id: "n1", title: "Boiler service", notes: "Call the plumber about the boiler" },
  { id: "n2", title: "Garden tiles", notes: "Porcelain lasts" },
];

describe("the item calls as MCP tools", () => {
  it("make a source of items only when all four are listed, and name a missing one plainly", async () => {
    expect(answers_item_calls([{ name: "list_item_kinds" }, { name: "search_items" }, { name: "get_items" }, { name: "list_item_changes" }])).toBe(true);
    expect(answers_item_calls([{ name: "list_item_kinds" }, { name: "get_items" }])).toBe(false);
    const client = mcp_item_client({ name: "Notes", tools: ["get_items"], call: async (_, args) => JSON.stringify((args.ids as string[]).map((id) => ({ id, kind: "note" }))) }, { page_size: 2 });
    expect((await client.get_items(["a", "b", "c", "a"])).map((item) => item.id)).toEqual(["a", "b", "c"]);
    await expect(client.search_items("x", 5)).rejects.toThrow("Notes does not answer the item calls: search_items is missing.");
    expect(await client.get_item_texts(["a"])).toBeNull();
    const broken = mcp_item_client({ name: "Notes", tools: ["list_item_kinds"], call: async () => "not json" });
    await expect(broken.list_item_kinds()).rejects.toThrow("list_item_kinds gave no JSON");
  });

  it("run through run_read_tool for an app listing its calls behind search_tools, and fall back to it for one that moved them there", async () => {
    const asked: string[] = [];
    const behind = mcp_item_client({
      name: "Notes",
      tools: ["search_tools", "run_read_tool", "run_tool"],
      call: async (tool, args) => {
        asked.push(`${tool}:${String(args.name)}`);
        if (args.name === "get_item_texts") throw new Error("There is no tool get_item_texts; search_tools finds the tools.");
        if (args.name === "list_item_changes") throw new Error("Notes is down.");
        return JSON.stringify(((args.arguments as { ids?: string[] }).ids ?? []).map((id) => ({ id, kind: "note" })));
      },
    });
    expect((await behind.get_items(["a"])).map((item) => item.id)).toEqual(["a"]);
    expect(await behind.get_item_texts(["a"])).toBeNull();
    await expect(behind.list_item_changes("", 5)).rejects.toThrow("Notes is down.");
    expect(asked).toEqual(["run_read_tool:get_items", "run_read_tool:get_item_texts", "run_read_tool:list_item_changes"]);

    const texts = mcp_item_client({ name: "Notes", tools: ["search_tools", "run_read_tool"], call: async () => JSON.stringify([{ id: "a", text: "Boiler", changed_at: "2026-12-01" }]) });
    expect(await texts.get_item_texts(["a"])).toEqual([{ id: "a", text: "Boiler", changed_at: "2026-12-01" }]);
    const failing = mcp_item_client({ name: "Notes", tools: ["search_tools", "run_read_tool"], call: async () => Promise.reject(new Error("Notes is down.")) });
    await expect(failing.get_item_texts(["a"])).rejects.toThrow("Notes is down.");

    const moved = mcp_item_client({
      name: "Notes",
      tools: ["get_items"],
      call: async (tool, args) => {
        if (tool === "get_items") throw new Error("Tool get_items not found");
        return JSON.stringify(((args.arguments as { ids: string[] }).ids).map((id) => ({ id, kind: "note" })));
      },
    });
    expect((await moved.get_items(["b"])).map((item) => item.id)).toEqual(["b"]);
    const down = mcp_item_client({ name: "Notes", tools: ["get_items"], call: async () => Promise.reject(new Error("Notes is down.")) });
    await expect(down.get_items(["b"])).rejects.toThrow("Notes is down.");
    expect(is_no_such_call("nothing")).toBe(false);
  });
});

describe("a connection that answers the item calls", () => {
  it("is added once, bringing its kinds of item and offering only its other tools, its token hidden", async () => {
    const app = await fake({ notes });
    const { calls } = store();
    const id = await connect(calls, "Notes app", app);
    const [server] = calls.list_mcp_servers();
    expect(server).toMatchObject({ id, address: app.mcp_address, has_token: true, items: { kinds: [{ kind: "note", label: "Note" }], collector: "app.notes-app", mark_key: "codex.items/app.notes-app" } });
    const [entry] = await calls.list_plugin_tools();
    // An X-app lists its calls behind search_tools, which are offered as they are; the item calls run behind them too.
    expect(entry!.tools.map((tool) => [tool.name, tool.changes])).toEqual([
      ["mcp_notes-app__search_tools", false],
      ["mcp_notes-app__run_read_tool", false],
      ["mcp_notes-app__run_tool", true],
    ]);
    expect(JSON.stringify(calls.get_settings())).not.toContain(token);
    expect((calls.get_settings().mcp_servers as { token: string }[])[0]!.token).toBe(hidden_secret);
  });

  it("brings no items when its tools lack an item call, and is refused with a wrong token", async () => {
    const partial = await fake({ notes, without: ["search_items"] });
    const { calls } = store();
    await connect(calls, "Partial", partial);
    expect(calls.list_mcp_servers()[0]!.items).toBeNull();
    expect((await calls.list_collectors()).map((each) => each.id)).not.toContain("app.partial");
    // Without the collector, the item calls it holds stay behind its search_tools.
    expect((await calls.list_plugin_tools())[0]!.tools.map((tool) => tool.name)).toContain("mcp_partial__search_tools");
    await expect(connect(calls, "Refused", partial, "wrong")).rejects.toThrow();
  });

  it("is a collector of its own, whose items cannot collide with another app's", async () => {
    const first = await fake({ notes });
    const second = await fake({ notes: [{ id: "n1", title: "Boiler manual", notes: "" }] });
    const { calls } = store();
    await connect(calls, "Notes", first);
    await connect(calls, "Manuals", second);
    const collectors = await calls.list_collectors();
    expect(collectors.filter((each) => each.id.startsWith("app.")).map((each) => [each.id, each.plugin_id, each.label, each.kinds, each.can_search, each.can_refresh])).toEqual([
      ["app.notes", "codex.items", "Notes", ["note"], true, true],
      ["app.manuals", "codex.items", "Manuals", ["note"], true, true],
    ]);
    const found = await calls.search_collector("app.notes", "boiler");
    expect(found).toEqual([
      { source_id: "n1", kind: "note", title: "Boiler service", snippet: "Call the plumber about the boiler", uri: "x-notes://note/n1", status: "", detail: { words: "6" }, kept_in: [] },
    ]);
    const home = calls.add_context("Home");
    const one = calls.add_item([home], "app.notes", found[0]!);
    const other = calls.add_item([home], "app.manuals", (await calls.search_collector("app.manuals", "boiler"))[0]!);
    expect([one, other]).toEqual(["app.notes:n1", "app.manuals:n1"]);
  });

  it("gives its tools to its own source app's specialist", async () => {
    const app = await fake({ notes });
    const { database, calls } = store();
    await connect(calls, "Notes", app);
    const source = (await open_collector_sources(database)).find((each) => each.id === "app.notes");
    expect(source).toMatchObject({ can_search: true, can_resolve: true, can_read: true, can_follow: false, tools_key: "codex.mcp/mcp_notes" });
  });

  it("refreshes by the changes since the last refresh, a deleted item marked missing", async () => {
    const app = await fake({ notes });
    const { database, calls } = store();
    const id = await connect(calls, "Notes", app);
    const home = calls.add_context("Home");
    for (const found of await calls.search_collector("app.notes", "o")) calls.add_item([home], "app.notes", found);

    app.calls.length = 0;
    await calls.refresh_items();
    expect(app.calls).toEqual(["get_items"]);
    expect(read_cursor(database, id)).toBe("2026-11-20T09:00:02.000Z");

    app.put({ id: "n1", title: "Boiler serviced", notes: "Done", done: true });
    app.remove("n2");
    app.calls.length = 0;
    const report = await calls.refresh_items();
    expect(app.calls).toEqual(["list_item_changes"]);
    expect(report).toMatchObject({ checked: 2, missing: 1, problems: [] });
    expect(calls.get_item("app.notes:n1")).toMatchObject({ title: "Boiler serviced", status: "done", snippet: "Done" });
    expect(calls.get_item("app.notes:n2").status).toBe("missing");
  });

  it("reads one item whole, its full text where its kind has text, and gives the index the same", async () => {
    const long = `# Boiler\n\n${"Call the plumber about the boiler. ".repeat(20)}`;
    const app = await fake({ with_text: true, notes: [{ id: "n1", title: "Boiler service", notes: long }, { id: "n3", title: "Empty", notes: "" }] });
    const { database, calls } = store();
    await connect(calls, "Notes", app);
    expect(calls.list_mcp_servers()[0]!.items!.kinds).toEqual([{ kind: "note", label: "Note", has_text: true }]);
    const collector = (await open_plugin_host(database)).providers("collector").find((each) => each.id === "app.notes")!.value;
    expect(await collector.content!(["n1", "n3", "gone"])).toEqual({ n1: long });
    expect(await collector.read!("n1")).toMatchObject({ source_id: "n1", title: "Boiler service", content: long, attributes: [] });
    expect(await collector.read!("gone")).toBeNull();
  });

  it("reads an item's text into the index alone, and again only once its changed_at moved", async () => {
    const long = `${"Porcelain lasts longer than stone. ".repeat(10)}The grout is grey.`;
    const app = await fake({ with_text: true, notes: [{ id: "n1", title: "Garden tiles", notes: long }, { id: "n2", title: "Boiler", notes: "Short" }] });
    const { database, calls } = store();
    await connect(calls, "Notes", app);
    const home = calls.add_context("Home");
    for (const found of await calls.search_collector("app.notes", "e")) calls.add_item([home], "app.notes", found);
    await calls.refresh_items();
    const index = new DatabaseSync(":memory:");
    open_index(index);
    const text_reads = () => app.calls.filter((name) => name === "get_item_texts").length;
    await sync_documents(database, index);
    expect(JSON.stringify(database.prepare("SELECT * FROM items").all())).not.toContain("grout");
    const after_first = text_reads();
    expect(after_first).toBe(1);
    await calls.refresh_items();
    await sync_documents(database, index);
    expect(text_reads()).toBe(after_first);
    app.put({ id: "n1", title: "Garden tiles", notes: long.replace("grey", "white") });
    await calls.refresh_items();
    await sync_documents(database, index);
    expect(text_reads()).toBe(after_first + 1);
  });

  it("marks its items on their own, and loses those marks, cursor and tools when removed", async () => {
    const app = await fake({ notes });
    const { database, calls } = store();
    await connect(calls, "Notes", app);
    await connect(calls, "Mail", app);
    calls.set_source_mark("codex.items/app.notes", "send_to_hosted", true);
    expect((await calls.list_source_marks()).map((each) => [each.plugin_id, each.send_to_hosted])).toEqual([
      ["codex.items/app.notes", true],
      ["codex.items/app.mail", false],
    ]);
    const screen = await open_screen(database, true);
    expect([screen.mark_of("app.notes"), screen.mark_of("app.mail")]).toEqual([
      { send_to_hosted: true, trusted: false },
      { send_to_hosted: false, trusted: false },
    ]);
    await calls.remove_mcp_server("notes");
    expect(Object.keys(calls.get_settings().source_marks as object)).toEqual([]);
    expect(calls.list_mcp_servers().map((each) => each.id)).toEqual(["mail"]);
  });
});

describe("the apps of the older item_sources setting", () => {
  it("read as connections at their MCP address under the same ids, marks and items, until the connections are written", async () => {
    const app = await fake({ notes });
    const { calls } = store();
    calls.set_setting("item_sources", [{ id: "notes", name: "Notes", address: `${app.address}/`, token, kinds: [{ kind: "note", label: "Note" }] }]);
    calls.set_source_mark("codex.items/app.notes", "trusted", true);
    const home = calls.add_context("Home");
    calls.add_item([home], "app.notes", { source_id: "n1", kind: "note", title: "Boiler" });

    expect(calls.list_mcp_servers()).toEqual([
      expect.objectContaining({ id: "notes", transport: "http", address: app.mcp_address, has_token: true, items: { kinds: [{ kind: "note", label: "Note" }], collector: "app.notes", mark_key: "codex.items/app.notes" } }),
    ]);
    // Its items are read over MCP at once, before its tools are listed again.
    expect((await calls.search_collector("app.notes", "boiler")).map((each) => each.source_id)).toEqual(["n1"]);
    expect(await calls.refresh_items()).toMatchObject({ checked: 1, missing: 0 });
    expect((await calls.list_source_marks()).find((each) => each.plugin_id === "codex.items/app.notes")).toMatchObject({ trusted: true });

    // Listing its tools again writes it in as a connection, and empties the older setting.
    await calls.refresh_mcp_server("notes");
    expect(calls.get_settings().item_sources).toEqual([]);
    expect(calls.list_mcp_servers()).toEqual([expect.objectContaining({ id: "notes", tools: expect.arrayContaining([expect.objectContaining({ name: "search_tools" })]), items: expect.objectContaining({ collector: "app.notes" }) })]);
    expect(calls.get_item("app.notes:n1").title).toBe("Boiler service");
  });
});
