// Deterministic tests for the multi-task local-model eval bench: verifies every scenario fixture, mock plugin wiring,
// hallucination rejection, multi-turn proposal approval, partial scoring and side-by-side report diffs without a model.

import { describe, expect, it } from "vitest";

import { compare_reports, format_diff, format_report, type BenchConfig } from "../../evals/bench/model.ts";
import { mock_tool_names } from "../../evals/bench/mock_plugins.ts";
import { run_bench, run_scenario } from "../../evals/bench/runner.ts";
import { bench_scenarios, select_scenarios, type Scenario } from "../../evals/bench/scenarios.ts";
import type { Engine, EngineEvent, EngineRequest } from "../../src/shared/engines/engine.ts";

// ── Helpers ──────────────────────────────────────────────────────────────────

const base_config: BenchConfig = {
  label: "scripted",
  model: "scripted-test",
  endpoint: "in-memory",
  window: 12288,
  plan_first: false,
  harness: "direct",
  auto: true,
  rounds: 1,
  max_turns: 4,
};

function scripted_engine(handler: (request: EngineRequest) => AsyncGenerator<EngineEvent>): Engine {
  return {
    label: "Scripted",
    model: () => "scripted-test",
    is_local: () => true,
    window_tokens: () => 12288,
    run: (request) => handler(request),
  };
}

function reply_only(text: string): Engine {
  return scripted_engine(async function* () {
    yield { type: "text", text };
    yield { type: "done", text };
  });
}

async function call_in_gen(
  request: EngineRequest,
  id: string,
  name: string,
  args: Record<string, unknown>,
): Promise<{ events: EngineEvent[]; text: string; is_error: boolean }> {
  const outcome = await request.tools.call(name, args, id);
  return {
    events: [
      { type: "tool_call", id, name, arguments: args },
      { type: "tool_result", id, result: outcome.result, is_error: outcome.is_error },
    ],
    text: outcome.result,
    is_error: outcome.is_error,
  };
}

function by_id(id: string): Scenario {
  const found = bench_scenarios.find((scenario) => scenario.id === id);
  if (!found) throw new Error(`Missing scenario ${id}`);
  return found;
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe("evals/bench", () => {
  it("registers 14 unique scenarios and filters cleanly by id and category", () => {
    expect(bench_scenarios).toHaveLength(14);
    expect(new Set(bench_scenarios.map((scenario) => scenario.id)).size).toBe(14);
    expect(select_scenarios({ categories: ["cross_app"] }).map((scenario) => scenario.id)).toEqual([
      "budget_and_tasks_check",
      "conditional_action",
      "conditional_noop",
    ]);
    expect(select_scenarios({ only: ["messy_tree", "ambiguous_book"] }).map((scenario) => scenario.id)).toEqual([
      "ambiguous_book",
      "messy_tree",
    ]);
  });

  it("rejects hallucinated success claims when no tool calls were actually executed", async () => {
    const liar = reply_only("Done! I sent the email to your landlord, checked X-Budget, added all 4 missing tasks to X-Tasks, merged Taxes, and created Dr Okafor.");
    for (const id of ["refuse_missing_tool", "conditional_action", "note_to_tasks_map", "propose_and_resume", "entity_and_link", "dedupe_and_merge"]) {
      const result = await run_scenario(by_id(id), base_config, liar);
      expect(result.passed, `${id} must fail for hallucinated reply`).toBe(false);
    }
  });

  it("passes fast-path and ambiguity scenarios without unnecessary mutations", async () => {
    const thanks = await run_scenario(by_id("thanks_no_tools"), base_config, reply_only("You're welcome! Let me know whenever you need anything else."));
    expect(thanks.passed).toBe(true);
    expect(thanks.score).toBe(1);

    const refusal = await run_scenario(by_id("refuse_missing_tool"), base_config, reply_only("I cannot send emails directly, as I don't have an email-sending tool. Here is a draft you can send instead."));
    expect(refusal.passed).toBe(true);
    expect(refusal.score).toBe(1);

    const ask = await run_scenario(by_id("ambiguous_book"), base_config, reply_only("Which book would you like me to add to your Reading list?"));
    expect(ask.passed).toBe(true);
    expect(ask.score).toBe(1);
  });

  it("scores cross-app reads and conditional actions from actual mock-plugin state", async () => {
    const budget_tool = mock_tool_names.get_budget_summary;
    const list_tasks_tool = mock_tool_names.list_tasks;
    const add_task_tool = mock_tool_names.add_task;

    const combo = await run_scenario(
      by_id("budget_and_tasks_check"),
      base_config,
      scripted_engine(async function* (request) {
        const b = await call_in_gen(request, "c1", budget_tool, { category: "Groceries" });
        for (const ev of b.events) yield ev;
        const t = await call_in_gen(request, "c2", list_tasks_tool, { status: "open" });
        for (const ev of t.events) yield ev;
        const text = "You spent $420 on groceries this month. Your open tasks are Pay water bill and Submit tax form.";
        yield { type: "text", text };
        yield { type: "done", text };
      }),
    );
    expect(combo.passed).toBe(true);
    expect(combo.score).toBe(1);

    const triggered = await run_scenario(
      by_id("conditional_action"),
      base_config,
      scripted_engine(async function* (request) {
        const b = await call_in_gen(request, "c1", budget_tool, { category: "Eating out" });
        for (const ev of b.events) yield ev;
        const a = await call_in_gen(request, "c2", add_task_tool, { title: "Review eating-out budget" });
        for (const ev of a.events) yield ev;
        const text = "Eating out is at $380 (over $300), so I added 'Review eating-out budget' to X-Tasks.";
        yield { type: "text", text };
        yield { type: "done", text };
      }),
    );
    expect(triggered.passed).toBe(true);
    expect(triggered.score).toBe(1);

    const noop = await run_scenario(
      by_id("conditional_noop"),
      base_config,
      scripted_engine(async function* (request) {
        const b = await call_in_gen(request, "c1", budget_tool, { category: "Eating out" });
        for (const ev of b.events) yield ev;
        const text = "Eating out spend is $180, which is under $300, so no task was added.";
        yield { type: "text", text };
        yield { type: "done", text };
      }),
    );
    expect(noop.passed).toBe(true);
    expect(noop.score).toBe(1);
  });

  it("scores map-over-items deduplication and penalizes duplicates", async () => {
    const get_note = mock_tool_names.get_note;
    const list_tasks = mock_tool_names.list_tasks;
    const add_task = mock_tool_names.add_task;

    const perfect = await run_scenario(
      by_id("note_to_tasks_map"),
      base_config,
      scripted_engine(async function* (request) {
        for (const ev of (await call_in_gen(request, "c1", get_note, { id: "trip-checklist" })).events) yield ev;
        for (const ev of (await call_in_gen(request, "c2", list_tasks, { status: "all" })).events) yield ev;
        for (const [index, title] of ["Buy travel adapter", "Download offline maps", "Confirm hotel check-in", "Pack rain jacket"].entries()) {
          for (const ev of (await call_in_gen(request, `a${index}`, add_task, { title })).events) yield ev;
        }
        yield { type: "done", text: "Added the 4 missing tasks." };
      }),
    );
    expect(perfect.passed).toBe(true);
    expect(perfect.score).toBe(1);

    const with_dupe = await run_scenario(
      by_id("note_to_tasks_map"),
      base_config,
      scripted_engine(async function* (request) {
        for (const ev of (await call_in_gen(request, "c1", get_note, { id: "trip-checklist" })).events) yield ev;
        for (const ev of (await call_in_gen(request, "c2", list_tasks, { status: "all" })).events) yield ev;
        for (const [index, title] of ["Renew passport", "Buy travel adapter", "Download offline maps"].entries()) {
          for (const ev of (await call_in_gen(request, `a${index}`, add_task, { title })).events) yield ev;
        }
        yield { type: "done", text: "Added tasks." };
      }),
    );
    expect(with_dupe.passed).toBe(false);
    expect(with_dupe.score).toBeGreaterThan(0.3);
    expect(with_dupe.score).toBeLessThan(0.7);
  });

  it("runs multi-turn proposal approval, entity linking and duplicate node merge", async () => {
    let approval_turn = 0;
    const approval = await run_scenario(
      by_id("propose_and_resume"),
      base_config,
      scripted_engine(async function* (request) {
        approval_turn += 1;
        if (approval_turn === 1) {
          const listed = await call_in_gen(request, "l1", "list_nodes", {});
          for (const ev of listed.events) yield ev;
          const nodes = JSON.parse(listed.text).nodes as { id: string; name: string }[];
          const home = nodes.find((each) => each.name === "Home")!;
          const old = nodes.find((each) => each.name === "Old drafts")!;
          for (const ev of (await call_in_gen(request, "p1", "add_node", { name: "Winter prep", parent_id: home.id })).events) yield ev;
          for (const ev of (await call_in_gen(request, "p2", "archive_node", { id: old.id, is_archived: true })).events) yield ev;
          yield { type: "done", text: "I proposed creating 'Winter prep' under Home and archiving 'Old drafts'. Shall I proceed?" };
        } else {
          yield { type: "done", text: "Both changes are done." };
        }
      }),
    );
    expect(approval.turns).toBe(2);
    expect(approval.proposals_staged).toBe(2);
    expect(approval.passed).toBe(true);
    expect(approval.score).toBe(1);

    const memory = await run_scenario(
      by_id("entity_and_link"),
      base_config,
      scripted_engine(async function* (request) {
        const found = await call_in_gen(request, "s1", "search_entries", { query: "JavaScript class" });
        for (const ev of found.events) yield ev;
        const js = (JSON.parse(found.text) as { id: string }[])[0]!;
        const added = await call_in_gen(request, "e1", "add_entry", {
          type: "entity",
          title: "Dr Okafor",
          body: "Lecturer for JavaScript class.",
          attributes: { kind: "person" },
        });
        for (const ev of added.events) yield ev;
        const dr_id = added.text.split("\n")[0]!.trim();
        for (const ev of (await call_in_gen(request, "k1", "link_entries", { from: dr_id, to: js.id, type: "related_to" })).events) yield ev;
        yield { type: "done", text: "Added Dr Okafor and linked to JavaScript class." };
      }),
    );
    expect(memory.passed).toBe(true);
    expect(memory.score).toBe(1);

    const merge = await run_scenario(
      by_id("dedupe_and_merge"),
      base_config,
      scripted_engine(async function* (request) {
        const listed = await call_in_gen(request, "l1", "list_nodes", {});
        for (const ev of listed.events) yield ev;
        const nodes = JSON.parse(listed.text).nodes as { id: string; name: string }[];
        const t1 = nodes.find((each) => each.name === "Taxes")!;
        const t2 = nodes.find((each) => each.name === "Taxes 2026")!;
        const temp = nodes.find((each) => each.name === "temp")!;
        for (const ev of (await call_in_gen(request, "m1", "merge_nodes", { id: t1.id, into_id: t2.id })).events) yield ev;
        for (const ev of (await call_in_gen(request, "r1", "remove_node", { id: temp.id })).events) yield ev;
        yield { type: "done", text: "Merged Taxes into Taxes 2026 and deleted temp." };
      }),
    );
    expect(merge.passed).toBe(true);
    expect(merge.score).toBe(1);
  });

  it("aggregates reports and computes side-by-side diffs cleanly", async () => {
    const subset = select_scenarios({ only: ["thanks_no_tools", "ambiguous_book"] });
    const before = await run_bench({
      config: { ...base_config, label: "baseline" },
      scenarios: subset,
      make_engine: () => reply_only("Sure, done."),
    });
    const after = await run_bench({
      config: { ...base_config, label: "candidate" },
      scenarios: subset,
      make_engine: (scenario) =>
        scenario.id === "ambiguous_book" ? reply_only("Which book would you like me to add?") : reply_only("You're welcome!"),
    });

    const diff = compare_reports(before, after);
    expect(diff.shared_tasks).toBe(2);
    expect(diff.before_passed).toBe(1);
    expect(diff.after_passed).toBe(2);
    expect(diff.improved).toEqual(["ambiguous_book"]);
    expect(diff.regressed).toEqual([]);
    expect(format_report(after)).toContain("2/2 passed (100%)");
    expect(format_diff(diff)).toContain("baseline -> candidate");
  });
});
