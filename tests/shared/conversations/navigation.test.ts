// Assistant-driven page navigation: explicit open_page tool, deterministic post-reply auto-follow resolver,
// step-harness page virtual specialist, live navigate event emission, and persisted opened_page chips.

import { afterEach, describe, expect, it } from "vitest";

import { choose_route_name, page_label, tree_read_label } from "../../../src/shared/conversations/harness.ts";
import { harness_mode_setting, type ToolCallRecord } from "../../../src/shared/conversations/model.ts";
import { engine_open_page, open_page_tool, resolve_reply_page } from "../../../src/shared/conversations/navigation.ts";
import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import type { EngineEvent, EngineRequest } from "../../../src/shared/engines/engine.ts";
import { use_host } from "../../../src/shared/host.ts";
import { next_run } from "../../../src/web/assistant/use_conversation.ts";
import { start_fixture } from "../../fixtures/assistant_fixture.ts";

afterEach(async () => {
  await wait_for_runs();
  use_host({ assistant: null });
});

async function* call_tool(request: EngineRequest, id: string, name: string, args: Record<string, unknown>): AsyncGenerator<EngineEvent> {
  yield { type: "tool_call", id, name, arguments: args };
  const outcome = await request.tools.call(name, args, id);
  yield { type: "tool_result", id, result: outcome.result, is_error: outcome.is_error };
}

function make_call(partial: Partial<ToolCallRecord> & Pick<ToolCallRecord, "name">): ToolCallRecord {
  return { id: "c1", arguments: {}, result: "", is_error: false, outcome: "ran", ...partial };
}

describe("engine_open_page", () => {
  it("resolves contexts by id or display name, static pages, focused pages, and rejects invalid targets", () => {
    const fixture = start_fixture({ plan_first: false });
    const home = fixture.calls.add_context("Home renovation");
    const kitchen = fixture.calls.add_context("Kitchen", home);

    expect(engine_open_page(fixture.database, { page: "context", id: kitchen }, "conv-1")).toMatchObject({
      ok: true,
      target: { route: `#/context/${kitchen}`, label: "Kitchen" },
    });
    expect(engine_open_page(fixture.database, { page: "context", id: "home renovation" }, "conv-1")).toMatchObject({
      ok: true,
      target: { route: `#/context/${home}`, label: "Home renovation" },
    });
    expect(engine_open_page(fixture.database, { page: "context" }, "conv-1")).toMatchObject({
      ok: true,
      target: { route: "#/context/global", label: "Global" },
    });
    expect(engine_open_page(fixture.database, { page: "context", id: "nonexistent" }, "conv-1").ok).toBe(false);
    expect(engine_open_page(fixture.database, { page: "invalid" }, "conv-1").ok).toBe(false);

    expect(engine_open_page(fixture.database, { page: "inbox" }, "conv-1")).toMatchObject({
      ok: true,
      target: { route: "#/inbox", label: "Inbox" },
    });
    expect(engine_open_page(fixture.database, { page: "graph", id: "Kitchen" }, "conv-1")).toMatchObject({
      ok: true,
      target: { route: `#/graph/${kitchen}`, label: "Graph: Kitchen" },
    });
    expect(engine_open_page(fixture.database, { page: "notes" }, "conv-1")).toMatchObject({
      ok: true,
      target: { route: "#/notes", label: "Notes" },
    });
    expect(engine_open_page(fixture.database, { page: "blueprint", id: "bp-1" }, "conv-1")).toMatchObject({
      ok: true,
      target: { route: "#/blueprint/bp-1", label: "Blueprint" },
    });
    expect(engine_open_page(fixture.database, { page: "blueprint" }, "conv-1")).toMatchObject({
      ok: true,
      target: { route: "#/blueprints", label: "Blueprints" },
    });
    expect(engine_open_page(fixture.database, { page: "working-memory" }, "conv-1")).toMatchObject({
      ok: true,
      target: { route: "#/working-memory/conv-1", label: "Working memory" },
    });
  });
});

describe("resolve_reply_page", () => {
  it("prefers explicit open_page, then staged proposals, then earliest-mentioned touched context, then fallbacks", () => {
    const fixture = start_fixture({ plan_first: false });
    const home = fixture.calls.add_context("Home renovation");
    const kitchen = fixture.calls.add_context("Kitchen", home);
    const taxes = fixture.calls.add_context("Taxes 2026");

    expect(resolve_reply_page(fixture.database, [], "No tools ran.")).toBeNull();

    // Explicit open_page wins over proposals and read contexts.
    expect(
      resolve_reply_page(
        fixture.database,
        [
          make_call({ name: "move_item", outcome: "proposed", arguments: { to_context_id: kitchen } }),
          make_call({ name: open_page_tool.name, arguments: { page: "graph", id: "Taxes 2026" } }),
        ],
        "Proposed moving item.",
      ),
    ).toEqual({ route: `#/graph/${taxes}`, label: "Graph: Taxes 2026" });

    // Staged proposal navigates to Inbox.
    expect(
      resolve_reply_page(
        fixture.database,
        [make_call({ name: "ask_tree", calls: [make_call({ name: "add_node", outcome: "proposed" })] })],
        "I proposed adding a node.",
      ),
    ).toEqual({ route: "#/inbox", label: "Inbox" });

    // Multiple touched contexts: earliest mention in reply wins.
    const list_result = JSON.stringify({ nodes: [{ id: home, name: "Home renovation" }, { id: taxes, name: "Taxes 2026" }] });
    expect(
      resolve_reply_page(
        fixture.database,
        [
          make_call({ name: "list_nodes", result: list_result }),
          make_call({ name: "list_node_items", arguments: { id: taxes } }),
          make_call({ name: "list_node_items", arguments: { id: kitchen } }),
        ],
        'Your top priority is "File the return" under Taxes 2026. Other items exist under Home renovation and Kitchen.',
      ),
    ).toEqual({ route: `#/context/${taxes}`, label: "Taxes 2026" });

    // Fallback when reply does not mention a node name: last mutated, else last read, else secondary page.
    expect(
      resolve_reply_page(
        fixture.database,
        [make_call({ name: "move_item", arguments: { context_id: home, to_context_id: kitchen } })],
        "Done, moved the item.",
      ),
    ).toEqual({ route: `#/context/${kitchen}`, label: "Kitchen" });

    expect(
      resolve_reply_page(fixture.database, [make_call({ name: "list_jobs" })], "You have no recurring jobs yet."),
    ).toEqual({ route: "#/jobs", label: "Jobs" });
    expect(
      resolve_reply_page(fixture.database, [make_call({ name: "list_blueprints" })], "No blueprints found."),
    ).toEqual({ route: "#/blueprints", label: "Blueprints" });
    expect(
      resolve_reply_page(fixture.database, [make_call({ name: "get_guidance" })], "No guidance set."),
    ).toEqual({ route: "#/guidance", label: "Guidance" });
    expect(
      resolve_reply_page(fixture.database, [make_call({ name: "list_entries" })], "No notes found."),
    ).toEqual({ route: "#/notes", label: "Notes" });
  });
});

describe("end-to-end navigation events", () => {
  it("emits navigate for explicit open_page via step-harness page specialist and for auto-follow after tree_read", async () => {
    const fixture = start_fixture({ plan_first: false });
    fixture.calls.set_setting(harness_mode_setting, "step");
    const home = fixture.calls.add_context("Home renovation");
    const kitchen = fixture.calls.add_context("Kitchen", home);

    // 1. Explicit "open Kitchen" routed to virtual page specialist.
    fixture.set_script(async function* (request) {
      const names = request.tools.definitions.map((d) => d.name);
      if (names.includes(choose_route_name)) {
        yield* call_tool(request, "r1", choose_route_name, { route: "single", agent: page_label, brief: "Open the Kitchen page." });
      } else if (names.includes(open_page_tool.name)) {
        yield* call_tool(request, "p1", open_page_tool.name, { page: "context", id: "Kitchen" });
      } else {
        yield { type: "text", text: "Opened Kitchen." };
        yield { type: "done", text: "Opened Kitchen." };
      }
    });

    const sent_1 = await fixture.calls.send_message(null, "Open the Kitchen page.");
    await wait_for_runs();
    const nav_1 = fixture.events.filter((e) => e.run_id === sent_1.run_id && e.type === "navigate");
    expect(nav_1).toHaveLength(1);
    expect(nav_1[0]).toMatchObject({ type: "navigate", target: { route: `#/context/${kitchen}`, label: "Kitchen" } });
    expect(fixture.calls.get_conversation(sent_1.conversation_id).messages.at(-1)?.opened_page).toEqual({
      route: `#/context/${kitchen}`,
      label: "Kitchen",
    });

    // 2. Auto-follow after tree_read without calling open_page.
    fixture.set_script(async function* (request) {
      const names = request.tools.definitions.map((d) => d.name);
      if (names.includes(choose_route_name)) {
        yield* call_tool(request, "r2", choose_route_name, { route: "single", agent: tree_read_label, brief: "Check Kitchen tasks." });
      } else if (request.instructions.startsWith("You are CODEX's read-only tree specialist.")) {
        yield* call_tool(request, "tr1", "list_node_items", { id: kitchen });
        yield { type: "done", text: "Kitchen has task: Pick worktop colour." };
      } else {
        yield { type: "text", text: "Under Kitchen, your next step is to pick the worktop colour." };
        yield { type: "done", text: "Under Kitchen, your next step is to pick the worktop colour." };
      }
    });

    const sent_2 = await fixture.calls.send_message(null, "What is next in Kitchen?");
    await wait_for_runs();
    const nav_2 = fixture.events.filter((e) => e.run_id === sent_2.run_id && e.type === "navigate");
    expect(nav_2).toHaveLength(1);
    expect(nav_2[0]).toMatchObject({ type: "navigate", target: { route: `#/context/${kitchen}`, label: "Kitchen" } });

    // 3. Web LiveRun reducer keeps opened_page from navigate events.
    const started = next_run(null, { conversation_id: "c1", run_id: "run-1", type: "started", engine: "openai", model: "bonsai-9b" });
    const navigated = next_run(started, {
      conversation_id: "c1",
      run_id: "run-1",
      type: "navigate",
      target: { route: `#/context/${kitchen}`, label: "Kitchen" },
    });
    expect(navigated?.opened_page).toEqual({ route: `#/context/${kitchen}`, label: "Kitchen" });
  });
});
