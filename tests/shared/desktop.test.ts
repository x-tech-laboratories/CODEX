import { DatabaseSync } from "node:sqlite";

import fastify from "fastify";
import { describe, expect, it, vi } from "vitest";

import { calls_under, register_accounts } from "@x-tech-laboratories/x-app/server/account_sign_in";
import { AccountStore } from "@x-tech-laboratories/x-app/server/account_store";
import { EventStream } from "@x-tech-laboratories/x-app/server/events";
import { hash_password } from "@x-tech-laboratories/x-app/server/passwords";

import { register_app_calls } from "@x-tech-laboratories/x-app/app/server";
import { read_desktop_settings } from "@x-tech-laboratories/x-app/app/protocol";

import { app } from "../../src/app.ts";
import { open_store, page_only } from "../../src/shared/store.ts";
import { first_window_size } from "../../src/main/window_size.ts";
import { tray_rows, tray_view, type TrayState } from "../../src/main/tray_menu.ts";
import type { ContextSummary } from "../../src/shared/contexts/model.ts";

// ============================================================================
// Desktop settings
// ============================================================================

describe("the desktop settings", () => {
  it("are all on when none were saved, CODEX's notifications beside the base app's", () => {
    expect(read_desktop_settings(null, app.desktop_settings)).toEqual({ show_tray_icon: true, keep_running_in_background: true, start_at_login: true, notify_missing: true, notify_inbox: true });
  });

  it("keep what was saved and default anything damaged", () => {
    expect(read_desktop_settings({ show_tray_icon: false, start_at_login: "yes", notify_inbox: false }, app.desktop_settings)).toEqual({ show_tray_icon: false, keep_running_in_background: true, start_at_login: true, notify_missing: true, notify_inbox: false });
  });
});

// ============================================================================
// Tray menu
// ============================================================================

const context = (id: string, name: string, parent_id: string | null = null): ContextSummary => ({ id, name, parent_id, position: 0, is_archived: false, item_count: 0 });

describe("the tray menu", () => {
  const labels = (state: TrayState) => tray_view(state, vi.fn()).rows.map((row) => (row.kind === "item" ? row.label : "—"));

  it("lists the Inbox with what waits, then the top-level contexts, above the base app's own rows", () => {
    const state: TrayState = { contexts: [context("a", "Garden"), context("b", "Beds", "a"), context("c", "Taxes")], waiting: 0 };

    expect(labels(state)).toEqual(["Inbox", "—", "Garden", "Taxes"]);
    expect(tray_view(state, vi.fn()).tooltip).toBe("CODEX");
    expect(labels({ ...state, waiting: 3 })[0]).toBe("Inbox (3 waiting)");
    expect(tray_view({ ...state, waiting: 3 }, vi.fn()).tooltip).toBe("CODEX · 3 waiting in the Inbox");
  });

  it("opens the window on the context a row names", () => {
    const open = vi.fn();
    const rows = tray_view({ contexts: [context("a", "Garden")], waiting: 1 }, open).rows.filter((row) => row.kind === "item");

    for (const row of rows) row.run();

    expect(open).toHaveBeenCalledWith("#/context/a");
    expect(open).toHaveBeenCalledWith("#/inbox");
  });

  it("shows only the Inbox when there are no contexts", () => {
    expect(labels({ contexts: [], waiting: 0 })).toEqual(["Inbox"]);
  });

  it("reads the contexts and the Inbox's count through the window's calls", async () => {
    const call = vi.fn(async (method: string) => (method === "list_contexts" ? [context("a", "Garden")] : 2));

    const view = await tray_rows({ call, open: vi.fn() });

    expect(call.mock.calls.map(([method]) => method)).toEqual(["list_contexts", "get_inbox_count"]);
    expect(view.tooltip).toBe("CODEX · 2 waiting in the Inbox");
  });
});

// ============================================================================
// Data calls over HTTP
// ============================================================================

describe("the data calls over HTTP", () => {
  it("send a call's text answer as JSON, so the window can read it", async () => {
    const server = fastify();
    const database = new DatabaseSync(":memory:");
    open_store(database);
    register_app_calls(server, app, () => database, new EventStream());

    const started = await server.inject({ method: "POST", url: "/call/add_context", payload: ["Garden", null] });

    expect(started.headers["content-type"]).toContain("application/json");
    expect(typeof JSON.parse(started.body)).toBe("string");
    await server.close();
  });

  it("let the desktop window set a level, and refuse it to anything not the page", async () => {
    const database = new DatabaseSync(":memory:");
    open_store(database);
    const window = fastify();
    register_app_calls(window, app, () => database, new EventStream());
    // A program reaches the calls through the server, whose sign-in refuses a token what only the page may do.
    const program = fastify();
    const accounts = new AccountStore({ database: new DatabaseSync(":memory:"), app_name: "CODEX", declared: new Map([["root", hash_password("a long enough password")]]) });
    await register_accounts(program, { accounts, cookie_name: "codex_session", call_of: calls_under("/api/call"), page_only });
    await program.register(async (api) => register_app_calls(api, app, () => database, new EventStream()), { prefix: "/api" });
    const headers = { authorization: `Bearer ${accounts.create_token("root", { name: "script", read_only: false }).token}` };

    const set = await window.inject({ method: "POST", url: "/call/set_action_level", payload: ["rename_context", "auto"] });
    const refused = await program.inject({ method: "POST", url: "/api/call/set_action_level", headers, payload: ["rename_context", "background"] });

    expect(set.statusCode).toBe(204);
    expect(refused.statusCode).toBe(403);
    expect(refused.body).toContain("Only you can do this");
    const policy = await program.inject({ method: "POST", url: "/api/call/get_action_policy", headers, payload: [] });
    expect((policy.json() as { method: string; level: string }[]).find((entry) => entry.method === "rename_context")!.level).toBe("auto");
    await window.close();
    await program.close();
  });
});

describe("the first window's size", () => {
  it("takes most of the screen, keeps a sensible least and most, and never passes the screen", () => {
    expect(first_window_size({ width: 1600, height: 1000 })).toEqual({ width: 1360, height: 880 });
    expect(first_window_size({ width: 3840, height: 2160 })).toEqual({ width: 1800, height: 1200 });
    expect(first_window_size({ width: 800, height: 600 })).toEqual({ width: 800, height: 600 });
  });
});
