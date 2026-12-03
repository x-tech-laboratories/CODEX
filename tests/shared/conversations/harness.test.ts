// Step-at-a-time working-memory harness: deterministic top-level selector, fresh-context micro-calls, code-driven
// map_items over stored lists, deterministic post-step verification (hallucination catch, proposal pause, splitting),
// and live Working Memory updates.

import { afterEach, describe, expect, it } from "vitest";

import { choose_route_name, give_item_result_name, next_action_name, skip_item_name, tree_read_label } from "../../../src/shared/conversations/harness.ts";
import { match_template } from "../../../src/shared/conversations/harness_templates.ts";
import { compact_memory_view, extract_list_items, fast_route, grounding_problems, missing_listed_items, should_search_before_asking, should_use_work_loop, strip_harness_notes, uncited_urls, unsupported_values, verify_step_outcome } from "../../../src/shared/conversations/harness_verify.ts";
import { give_way, on_foreground_run, wait_for_background_yield, wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { add_note, add_task, empty_memory, parse_working_memory, set_dataset, set_dataset_cursor, set_fact, set_task_status, update_working_memory } from "../../../src/shared/conversations/working_memory.ts";
import type { EngineEvent, EngineRequest } from "../../../src/shared/engines/engine.ts";
import { use_host } from "../../../src/shared/host.ts";
import { start_fixture, type Fixture } from "../../fixtures/assistant_fixture.ts";

afterEach(async () => {
  await wait_for_runs();
  use_host({ assistant: null });
});

// ── Helpers ──────────────────────────────────────────────────────────────────

type HarnessRole = "router" | "decider" | "map_item" | "specialist" | "answer";

function role_of(request: EngineRequest): HarnessRole {
  const names = request.tools.definitions.map((definition) => definition.name);
  if (names.includes(choose_route_name)) return "router";
  if (names.includes(next_action_name)) return "decider";
  if (names.includes(give_item_result_name)) return "map_item";
  if (request.instructions.startsWith("You are the ") || request.instructions.startsWith("You are CODEX's ")) return "specialist";
  return "answer";
}

function step_fixture(): Fixture {
  return start_fixture({ step_harness: true });
}

async function send(fixture: Fixture, text: string, conversation_id?: string): Promise<string> {
  const sent = await fixture.calls.send_message(null, text, conversation_id);
  await wait_for_runs();
  return sent.conversation_id;
}

async function* call_tool(request: EngineRequest, id: string, name: string, args: Record<string, unknown>): AsyncGenerator<EngineEvent> {
  yield { type: "tool_call", id, name, arguments: args };
  const outcome = await request.tools.call(name, args, id);
  yield { type: "tool_result", id, result: outcome.result, is_error: outcome.is_error };
}

// ── Unit Tests: Selector, Verifier, Compact View ─────────────────────────────

describe("harness_verify", () => {
  it("routes trivial messages to fast_answer, open memory or proposals to resume, and others to classify", () => {
    const empty = empty_memory();
    expect(fast_route("Thanks, that's everything for now.", empty, false)).toBe("fast_answer");
    expect(fast_route("Hello!", empty, false)).toBe("fast_answer");
    expect(fast_route("What tasks are due today?", empty, false)).toBe("classify");
    expect(fast_route("Thanks", empty, true)).toBe("resume");
    expect(fast_route("carry on", empty, false)).toBe("resume");
    const open = add_task(empty, { text: "Check mail" });
    expect(fast_route("Thanks", open, false)).toBe("resume");
  });

  it("catches hallucinated writes, pauses on proposals, and checks map completeness", () => {
    const hallucinated = verify_step_outcome({
      kind: "run_agent",
      result: "I added all 4 tasks to X-Tasks for you.",
      is_error: false,
      had_mutation: false,
      had_proposal: false,
    });
    expect(hallucinated.ok).toBe(false);
    expect(hallucinated.reason).toContain("no mutating tool call ran");

    const real_write = verify_step_outcome({
      kind: "run_agent",
      result: "I added all 4 tasks to X-Tasks for you.",
      is_error: false,
      had_mutation: true,
      had_proposal: false,
    });
    expect(real_write.ok).toBe(true);

    const paused = verify_step_outcome({
      kind: "run_agent",
      result: "Not done yet: this change waits for the user's approval; it is proposal p1.",
      is_error: false,
      had_mutation: false,
      had_proposal: true,
    });
    expect(paused.ok).toBe(true);
    expect(paused.pause_for_approval).toBe(true);

    const partial_map = verify_step_outcome({
      kind: "map_items",
      result: "a\nb",
      is_error: false,
      had_mutation: false,
      had_proposal: false,
      expected_items: 4,
      handled_items: 2,
    });
    expect(partial_map.ok).toBe(false);
    expect(partial_map.should_split).toBe(true);
  });

  it("compacts large working memory while preserving open tasks, active path and recent notes", () => {
    let memory = empty_memory();
    for (let i = 1; i <= 15; i += 1) {
      memory = add_task(memory, { text: `Completed step number ${i} with plenty of descriptive detail` });
      memory = set_task_status(memory, `t${i}`, "done", "finished cleanly");
    }
    memory = add_task(memory, { text: "Parent work item" });
    memory = add_task(memory, { text: "Active child leaf", parent: "t16" });
    memory = add_note(memory, { text: "Important constraint", kind: "decision" });

    const view = compact_memory_view(memory, 400);
    expect(view).toContain("completed/skipped task(s) collapsed");
    expect(view).toContain("Parent work item");
    expect(view).toContain("Active child leaf");
    expect(view).toContain("<- current");
    expect(view).toContain("Important constraint");
  });

  it("extracts list items from JSON arrays, embedded JSON with reminders, wrapper objects and bullet lists", () => {
    expect(extract_list_items('["a", "b", "c"]')).toEqual(["a", "b", "c"]);
    expect(extract_list_items('["a", "b"]\n[Working memory: 0 of 2 tasks closed]')).toEqual(["a", "b"]);
    expect(extract_list_items('```json\n{"items": [1, 2]}\n```')).toEqual([1, 2]);
    expect(extract_list_items("- First task\n- Second task\n- Third task")).toEqual(["First task", "Second task", "Third task"]);
  });
});

// ── Integration Tests: harness_engine ────────────────────────────────────────

describe("step-at-a-time harness_engine", () => {
  it("fast-paths trivial acknowledgements with 1 no-tool answer call and 0 classifier calls", async () => {
    const fixture = step_fixture();
    const seen: HarnessRole[] = [];
    fixture.set_script(async function* (request) {
      seen.push(role_of(request));
      yield { type: "text", text: "You're welcome!" };
      yield { type: "done", text: "You're welcome!" };
    });

    const id = await send(fixture, "Thanks, that's everything for now.");
    const reply = fixture.calls.get_conversation(id).messages.at(-1)!;
    expect(seen).toEqual(["answer"]);
    expect(reply.text).toBe("You're welcome!");
    expect(reply.tool_calls).toEqual([]);
  });

  it("handles ask and single routes cleanly with fresh contexts", async () => {
    const fixture = step_fixture();
    const roles: HarnessRole[] = [];
    fixture.set_script(async function* (request) {
      const role = role_of(request);
      roles.push(role);
      if (role === "router") {
        yield* call_tool(request, "r1", choose_route_name, { route: "ask", question: "Which book title would you like me to add?" });
        yield { type: "done", text: "Routed." };
      } else {
        yield { type: "done", text: "Unexpected." };
      }
    });

    const ask_id = await send(fixture, "Add the book I told you about to my reading list.");
    expect(roles).toEqual(["router"]);
    expect(fixture.calls.get_conversation(ask_id).messages.at(-1)!.text).toBe("Which book title would you like me to add?");

    roles.length = 0;
    fixture.calls.add_context("Dentist");
    fixture.set_script(async function* (request) {
      const role = role_of(request);
      roles.push(role);
      if (role === "router") {
        yield* call_tool(request, "r1", choose_route_name, { route: "single", agent: "tree", brief: "List top-level nodes." });
        yield { type: "done", text: "Routed." };
      } else if (role === "specialist") {
        yield { type: "done", text: "Found node Dentist." };
      } else {
        yield { type: "text", text: "You have a Dentist node." };
        yield { type: "done", text: "You have a Dentist node." };
      }
    });

    const single_id = await send(fixture, "Do I have a Dentist node?");
    expect(roles).toEqual(["router", "specialist", "answer"]);
    expect(fixture.calls.get_conversation(single_id).messages.at(-1)!.text).toBe("You have a Dentist node.");
  });

  it("drives step-at-a-time working memory, catches hallucinated writes, and supports task splitting", async () => {
    const fixture = step_fixture();
    const seen_decider_prompts: string[] = [];
    let decider_step = 0;
    let specialist_calls = 0;

    fixture.set_script(async function* (request) {
      const role = role_of(request);
      if (role === "router") {
        yield* call_tool(request, "r1", choose_route_name, { route: "work" });
        yield { type: "done", text: "Routed." };
      } else if (role === "decider") {
        decider_step += 1;
        seen_decider_prompts.push(request.conversation.at(-1)!.text);
        if (decider_step === 1) {
          yield* call_tool(request, "d1", next_action_name, { kind: "add_tasks", tasks: ["Inspect tree and add Winter prep"] });
        } else if (decider_step === 2) {
          yield* call_tool(request, "d2", next_action_name, { kind: "run_agent", agent: "tree", brief: "Add Winter prep" });
        } else if (decider_step === 3) {
          // After t1 failed verification, split t1 into a concrete child task beneath it.
          yield* call_tool(request, "d3", next_action_name, { kind: "add_tasks", parent_id: "t1", tasks: ["Check nodes first"] });
        } else if (decider_step === 4) {
          yield* call_tool(request, "d4", next_action_name, { kind: "run_agent", agent: "tree", brief: "List top-level nodes" });
        } else {
          yield* call_tool(request, "d5", next_action_name, { kind: "finish", note: "Verified tree state." });
        }
        yield { type: "done", text: "Decided." };
      } else if (role === "specialist") {
        specialist_calls += 1;
        if (specialist_calls === 1) {
          // Hallucinated write with zero tool calls -> caught by deterministic verifier!
          yield { type: "done", text: "I created Winter prep under Global." };
        } else {
          yield { type: "done", text: "Listed top-level nodes: Global only." };
        }
      } else {
        yield { type: "text", text: "Checked the tree after catching an unverified step." };
        yield { type: "done", text: "Checked the tree after catching an unverified step." };
      }
    });

    const id = await send(fixture, "Check my tree and add Winter prep.");
    const conversation = fixture.calls.get_conversation(id);
    // Decider step 3 must receive the deterministic hallucination failure signal!
    expect(seen_decider_prompts[2]).toContain("failed verification");
    expect(seen_decider_prompts[2]).toContain("no mutating tool call ran");
    // Working memory holds t1 (failed parent) and t2 (done child beneath t1) plus decision note.
    expect(conversation.working_memory.tasks.map((t) => ({ id: t.id, parent: t.parent, status: t.status }))).toEqual([
      { id: "t1", parent: null, status: "failed" },
      { id: "t2", parent: "t1", status: "done" },
    ]);
    expect(conversation.working_memory.notes).toHaveLength(1);
    expect(conversation.messages.at(-1)!.text).toContain("Checked the tree");
  });

  it("maps over a stored list in code with a fresh context per item and verifies 100% coverage", async () => {
    const fixture = step_fixture();
    let decider_step = 0;
    const seen_map_items: string[] = [];
    let answer_prompt = "";

    fixture.set_script(async function* (request) {
      const role = role_of(request);
      if (role === "router") {
        yield* call_tool(request, "r1", choose_route_name, { route: "work" });
        yield { type: "done", text: "Routed." };
      } else if (role === "decider") {
        decider_step += 1;
        if (decider_step === 1) {
          yield* call_tool(request, "d1", next_action_name, { kind: "add_tasks", tasks: ["Fetch checklist", "Filter urgent items"] });
        } else if (decider_step === 2) {
          yield* call_tool(request, "d2", next_action_name, { kind: "run_agent", agent: "tree", brief: "Return checklist", save_as: "checklist" });
        } else if (decider_step === 3) {
          yield* call_tool(request, "d3", next_action_name, {
            kind: "map_items",
            source: "checklist",
            instruction: "Keep only items marked URGENT; skip others.",
            save_as: "urgent",
          });
        } else {
          yield* call_tool(request, "d4", next_action_name, { kind: "finish" });
        }
        yield { type: "done", text: "Decided." };
      } else if (role === "specialist") {
        yield { type: "done", text: '["URGENT: Pay rent", "Buy socks", "URGENT: Book dentist", "URGENT: File taxes"]' };
      } else if (role === "map_item") {
        const prompt = request.conversation.at(-1)!.text;
        seen_map_items.push(prompt);
        const keep = prompt.includes("URGENT:");
        const label = prompt.match(/URGENT: ([^\n<]+)/)?.[1]?.trim() ?? "";
        yield* call_tool(request, "m1", give_item_result_name, { output: label, skip: !keep });
        yield { type: "done", text: "Mapped." };
      } else {
        answer_prompt = request.conversation.at(-1)!.text;
        yield { type: "text", text: "Urgent items: Pay rent, Book dentist, File taxes." };
        yield { type: "done", text: "Urgent items: Pay rent, Book dentist, File taxes." };
      }
    });

    const id = await send(fixture, "Find all urgent items from my checklist.");
    const conversation = fixture.calls.get_conversation(id);
    // Code invoked exactly 4 fresh stateless micro-calls — one per item, zero dropped!
    expect(seen_map_items).toHaveLength(4);
    expect(seen_map_items[0]).toContain("Item 1 of 4");
    expect(seen_map_items[3]).toContain("Item 4 of 4");
    expect(conversation.working_memory.tasks.map((t) => t.status)).toEqual(["done", "done"]);
    expect(answer_prompt).toContain("[map_items checklist] Pay rent; Book dentist; File taxes");
    expect(answer_prompt).not.toContain("[Working memory:");
  });

  it("pauses immediately when a specialist stages a proposal and completes on user approval", async () => {
    const fixture = step_fixture();
    const home = fixture.calls.add_context("Home");
    let decider_calls = 0;

    fixture.set_script(async function* (request) {
      const role = role_of(request);
      if (role === "router") {
        yield* call_tool(request, "r1", choose_route_name, { route: "work" });
        yield { type: "done", text: "Routed." };
      } else if (role === "decider") {
        decider_calls += 1;
        if (decider_calls === 1) {
          yield* call_tool(request, "d1", next_action_name, { kind: "add_tasks", tasks: ["Create Winter prep under Home"] });
        } else if (decider_calls === 2) {
          yield* call_tool(request, "d2", next_action_name, { kind: "run_agent", agent: "tree", brief: `Add node Winter prep under ${home}` });
        } else {
          yield* call_tool(request, "d3", next_action_name, { kind: "finish" });
        }
        yield { type: "done", text: "Decided." };
      } else if (role === "specialist") {
        yield* call_tool(request, "s1", "add_node", { name: "Winter prep", parent_id: home });
        yield { type: "done", text: "Proposed creating Winter prep under Home." };
      } else {
        yield { type: "text", text: "I proposed creating 'Winter prep' under Home. Shall I proceed?" };
        yield { type: "done", text: "I proposed creating 'Winter prep' under Home. Shall I proceed?" };
      }
    });

    const id = await send(fixture, "Create Winter prep under Home.");
    const first = fixture.calls.get_conversation(id);
    // Stopped immediately on proposal without burning extra decider steps!
    expect(decider_calls).toBe(2);
    expect(first.proposals).toHaveLength(1);
    expect(first.proposals[0]!.status).toBe("waiting");
    expect(first.working_memory.tasks[0]!.status).toBe("waiting");

    // User approves with "yes" -> proposal runs, waiting task closes cleanly without re-running specialists, and Winter prep exists under Home!
    await send(fixture, "yes", id);
    const after_approve = fixture.calls.get_conversation(id);
    expect(after_approve.working_memory.tasks[0]!.status).toBe("done");
    expect(decider_calls).toBe(2);
    const all_nodes = fixture.calls.list_contexts(false);
    expect(all_nodes.some((node) => node.name === "Winter prep" && node.parent_id === home)).toBe(true);
  });

  it("stops single-tool micro-calls immediately after capture, redirects lookup asks, and nudges generic follow-ups", async () => {
    expect(should_search_before_asking("When is my dentist appointment?")).toBe(true);
    expect(should_search_before_asking("Add the book I told you about earlier to my Reading list.")).toBe(false);

    const fixture = step_fixture();
    let router_post_capture_ran = false;
    let decider_step = 0;

    fixture.set_script(async function* (request) {
      const role = role_of(request);
      if (role === "router") {
        yield* call_tool(request, "r1", choose_route_name, { route: "ask", question: "What is your dentist appointment ID?" });
        // Must never execute past tool_result once choose_route captured valid args!
        router_post_capture_ran = true;
        yield { type: "error", message: "The model kept repeating itself, so it was stopped." };
      } else if (role === "decider") {
        decider_step += 1;
        if (decider_step === 1) {
          yield* call_tool(request, "d1", next_action_name, { kind: "run_agent", agent: "tree", brief: "Find dentist appointment" });
        } else if (decider_step === 2) {
          // Generic ask_user should be nudged back to finish instead of stranding the user.
          yield* call_tool(request, "d2", next_action_name, { kind: "ask_user", question: "What would you like to do next?" });
        } else {
          yield* call_tool(request, "d3", next_action_name, { kind: "finish" });
        }
      } else if (role === "specialist") {
        yield { type: "done", text: "Dentist appointment: 14 December at 09:30." };
      } else {
        yield { type: "text", text: "Your dentist appointment is on 14 December at 09:30." };
        yield { type: "done", text: "Your dentist appointment is on 14 December at 09:30." };
      }
    });

    const id = await send(fixture, "When is my dentist appointment?");
    const conversation = fixture.calls.get_conversation(id);
    expect(router_post_capture_ran).toBe(false);
    expect(decider_step).toBe(3);
    expect(conversation.messages.at(-1)!.text).toContain("14 December");
    // Unscheduled run_agent step was auto-recorded as done in working memory.
    expect(conversation.working_memory.tasks).toHaveLength(1);
    expect(conversation.working_memory.tasks[0]!.status).toBe("done");
  });

  it("enforces write expectations, persists facts and dataset cursors, and seeds phased templates", () => {
    // 1. Typed write expectation rejects read-only / prose replies with zero mutations or proposals.
    const prose_only = verify_step_outcome({
      kind: "run_agent",
      result: "Proposal: Move 4 items to Car. Do you approve?",
      is_error: false,
      had_mutation: false,
      had_proposal: false,
      expect: "write",
    });
    expect(prose_only.ok).toBe(false);
    expect(prose_only.reason).toContain("expected a write");

    // 2. Working memory persists expect, facts, and dataset cursors cleanly through JSON round-trip.
    let memory = add_task(empty_memory(), { text: "Move items", expect: "write" });
    memory = set_fact(memory, "car_node_id", "ctx-car");
    memory = set_dataset(memory, "inbox", ["a", "b", "c"], 0);
    memory = set_dataset_cursor(memory, "inbox", 2);
    const round_trip = parse_working_memory(JSON.stringify(memory));
    expect(round_trip.tasks[0]!.expect).toBe("write");
    expect(round_trip.facts).toEqual({ car_node_id: "ctx-car" });
    expect(round_trip.datasets).toEqual({ inbox: { items: ["a", "b", "c"], cursor: 2 } });
    const view = compact_memory_view(round_trip);
    expect(view).toContain("(write)");
    expect(view).toContain("car_node_id: ctx-car");

    // 3. Phased templates match tree reorganization and inbox triage requests.
    expect(match_template("Please organize my messy tree and merge duplicate nodes")?.id).toBe("tree_reorganization");
    expect(match_template("Move every item inside To sort into Car or Garden")?.id).toBe("inbox_triage");
    expect(match_template("What is my groceries spend?")?.id).toBeUndefined();

    // 4. should_use_work_loop promotes multi-specialist and conditional actions while ignoring wrapped CODEX harness notes.
    expect(should_use_work_loop("Check X-Budget and X-Tasks for me.", ["tree_read", "x_budget", "x_tasks"])).toBe(true);
    expect(should_use_work_loop("If Groceries is over budget, add a task to review receipts.", ["x_budget", "x_tasks"])).toBe(true);
    const wrapped = "[CODEX harness notes for this message. Never answer them as if the user had said them.]\nYour last reply asked to add a book.\n[End of CODEX's notes.]\n\nThe user wrote:\nDo I have a Dentist node?";
    expect(strip_harness_notes(wrapped)).toBe("Do I have a Dentist node?");
    expect(should_use_work_loop(wrapped, ["tree_read", "x_budget", "x_tasks"])).toBe(false);
  });

  it("runs narrow 4-tool tree_read lookups and two-phase direct-tool map_items with cursor persistence", async () => {
    const fixture = step_fixture();
    fixture.calls.set_source_mark("codex.x-tasks", "trusted", true);
    fixture.calls.set_action_level("move_item", "auto");
    const sort_id = fixture.calls.add_context("To sort");
    const car_id = fixture.calls.add_context("Car");
    const garden_id = fixture.calls.add_context("Garden");
    const item_car = fixture.calls.add_item([sort_id], "x-tasks", { source_id: "t-mot", kind: "task", title: "Book MOT inspection" });
    const item_garden = fixture.calls.add_item([sort_id], "x-tasks", { source_id: "t-seeds", kind: "task", title: "Order tomato seeds" });

    let decider_step = 0;
    const seen_tree_read_tools: string[][] = [];
    const seen_map_tool_sets: string[][] = [];

    fixture.set_script(async function* (request) {
      const names = request.tools.definitions.map((d) => d.name);
      if (names.includes(choose_route_name)) {
        yield* call_tool(request, "r1", choose_route_name, { route: "work" });
      } else if (names.includes(next_action_name)) {
        decider_step += 1;
        if (decider_step === 1) {
          yield* call_tool(request, "d1", next_action_name, {
            kind: "run_agent",
            agent: tree_read_label,
            brief: "List nodes and items in To sort.",
            save_as: "inbox",
          });
        } else if (decider_step === 2) {
          yield* call_tool(request, "d2", next_action_name, {
            kind: "map_items",
            source: "inbox",
            apply_tool: "move_item",
            instruction: "Move car items to Car and garden items to Garden.",
          });
        } else {
          yield* call_tool(request, "d3", next_action_name, { kind: "finish" });
        }
      } else if (request.instructions.startsWith("You are CODEX's read-only tree specialist.")) {
        seen_tree_read_tools.push(names);
        yield* call_tool(request, "tr1", "list_nodes", {});
        yield* call_tool(request, "tr2", "list_node_items", { id: sort_id });
        yield { type: "done", text: "Found To sort, Car, and Garden with 2 items in To sort." };
      } else if (names.includes(skip_item_name)) {
        seen_map_tool_sets.push(names);
        const prompt = request.conversation.at(-1)!.text;
        expect(prompt).toContain(`node_car: ${car_id}`);
        expect(prompt).toContain(`node_garden: ${garden_id}`);
        const is_car = prompt.includes("MOT");
        yield* call_tool(request, "m1", "move_item", {
          context_id: sort_id,
          item_id: is_car ? item_car : item_garden,
          to_context_id: is_car ? car_id : garden_id,
        });
      } else {
        yield { type: "text", text: "Moved both items out of To sort." };
        yield { type: "done", text: "Moved both items out of To sort." };
      }
    });

    const id = await send(fixture, "Move every item currently inside 'To sort' into either 'Car' or 'Garden'.");
    const conversation = fixture.calls.get_conversation(id);

    // 1. Phased inbox_triage template was seeded automatically (2 typed tasks, both now done).
    expect(conversation.working_memory.tasks.map((t) => ({ expect: t.expect, status: t.status }))).toEqual([
      { expect: "read", status: "done" },
      { expect: "map", status: "done" },
    ]);
    // 2. tree_read received ONLY the 4 read-only tools (zero write tools) and auto-grounded node IDs + items.
    expect(seen_tree_read_tools[0]!.sort()).toEqual(["get_node_path", "list_node_items", "list_nodes", "search_index"]);
    expect(conversation.working_memory.facts).toMatchObject({
      node_car: car_id,
      node_garden: garden_id,
      node_to_sort: sort_id,
    });
    // 3. Direct-tool map_items offered ONLY [move_item, skip_item] per item and persisted cursor=2.
    expect(seen_map_tool_sets).toEqual([
      ["move_item", "skip_item"],
      ["move_item", "skip_item"],
    ]);
    expect(conversation.working_memory.datasets?.inbox?.cursor).toBe(2);
    // 4. Real CODEX store reflects both moves and empty To sort!
    expect(fixture.calls.get_context(sort_id).items).toHaveLength(0);
    expect(fixture.calls.get_context(car_id).items.map((i) => i.title)).toEqual(["Book MOT inspection"]);
    expect(fixture.calls.get_context(garden_id).items.map((i) => i.title)).toEqual(["Order tomato seeds"]);
  });

  it("promotes conditional single routes, nudges early finish, handles duplicate nodes, and retries/skips direct map_items", async () => {
    const fixture = step_fixture();
    fixture.calls.set_source_mark("codex.x-tasks", "trusted", true);
    fixture.calls.set_action_level("move_item", "auto");
    const tax_a = fixture.calls.add_context("Taxes");
    const tax_b = fixture.calls.add_context("Taxes");
    const item_1 = fixture.calls.add_item([tax_a], "x-tasks", { source_id: "t-1", kind: "task", title: "File W-2" });
    const item_2 = fixture.calls.add_item([tax_a], "x-tasks", { source_id: "t-2", kind: "task", title: "Keep receipt" });

    let decider_step = 0;
    let map_call = 0;
    let saw_early_finish_nudge = false;

    fixture.set_script(async function* (request) {
      const names = request.tools.definitions.map((d) => d.name);
      if (names.includes(choose_route_name)) {
        // Router tries route=single on a conditional request -> harness promotes it to work.
        yield* call_tool(request, "r1", choose_route_name, { route: "single", agent: tree_read_label, brief: "Check Taxes." });
      } else if (names.includes(next_action_name)) {
        decider_step += 1;
        const prompt = request.conversation.at(-1)!.text;
        if (prompt.includes("No specialist has run yet")) saw_early_finish_nudge = true;
        if (decider_step === 1) {
          // Premature finish with 0 steps ran -> harness nudges instead of exiting empty.
          yield* call_tool(request, "d1", next_action_name, { kind: "finish" });
        } else if (decider_step === 2) {
          yield* call_tool(request, "d2", next_action_name, {
            kind: "run_agent",
            agent: tree_read_label,
            brief: "Inspect Taxes nodes and items.",
          });
        } else if (decider_step === 3) {
          // Omit source to exercise single-dataset ("last_list") fallback.
          yield* call_tool(request, "d3", next_action_name, {
            kind: "map_items",
            apply_tool: "move_item",
            instruction: "Move W-2 to second Taxes node; skip receipt.",
          });
        } else {
          yield* call_tool(request, "d4", next_action_name, { kind: "finish" });
        }
      } else if (request.instructions.startsWith("You are CODEX's read-only tree specialist.")) {
        yield* call_tool(request, "tr1", "list_nodes", {});
        yield* call_tool(request, "tr2", "get_node_path", { id: tax_a });
        yield* call_tool(request, "tr3", "list_node_items", { id: tax_a });
        yield { type: "done", text: "Found two Taxes nodes and 2 items." };
      } else if (names.includes(skip_item_name)) {
        map_call += 1;
        const prompt = request.conversation.at(-1)!.text;
        if (prompt.includes("W-2")) {
          // First call intentionally errors (bad context_id), then retries and succeeds.
          yield* call_tool(request, `m${map_call}_bad`, "move_item", { context_id: "missing", item_id: item_1, to_context_id: tax_b });
          yield* call_tool(request, `m${map_call}_ok`, "move_item", { context_id: tax_a, item_id: item_1, to_context_id: tax_b });
        } else {
          yield* call_tool(request, `m${map_call}_skip`, skip_item_name, { reason: "Keep receipt in place" });
        }
      } else {
        yield { type: "text", text: "Moved W-2 and kept receipt." };
        yield { type: "done", text: "Moved W-2 and kept receipt." };
      }
    });

    const id = await send(fixture, "If there are items in Taxes, move W-2 to the other Taxes node.");
    const conversation = fixture.calls.get_conversation(id);
    expect(saw_early_finish_nudge).toBe(true);
    // Both duplicate Taxes nodes recorded under distinct fact keys.
    const fact_values = Object.values(conversation.working_memory.facts ?? {});
    expect(fact_values).toContain(tax_a);
    expect(fact_values).toContain(tax_b);
    expect(fixture.calls.get_context(tax_b).items.map((i) => i.title)).toEqual(["File W-2"]);
    expect(fixture.calls.get_context(tax_a).items.map((i) => i.id)).toEqual([item_2]);

    // Also cover route=answer direct-answer path.
    fixture.set_script(async function* (request) {
      if (role_of(request) === "router") {
        yield* call_tool(request, "ra1", choose_route_name, { route: "answer" });
      } else {
        yield { type: "text", text: "I cannot send emails directly." };
        yield { type: "done", text: "I cannot send emails directly." };
      }
    });
    const ans_id = await send(fixture, "Send an email to Alex.");
    expect(fixture.calls.get_conversation(ans_id).messages.at(-1)!.text).toBe("I cannot send emails directly.");
  });

  it("nudges premature finish while open todo tasks remain and breaks out of repeated specialist failures", async () => {
    const fixture = step_fixture();
    let decider_step = 0;
    let saw_open_task_nudge = false;
    let specialist_attempts = 0;

    fixture.set_script(async function* (request) {
      const role = role_of(request);
      if (role === "router") {
        yield* call_tool(request, "r1", choose_route_name, { route: "work" });
      } else if (role === "decider") {
        decider_step += 1;
        const prompt = request.conversation.at(-1)!.text;
        if (prompt.includes("is still open")) saw_open_task_nudge = true;
        if (decider_step === 1) {
          yield* call_tool(request, "d1", next_action_name, { kind: "add_tasks", tasks: ["Read tree", "Write node"], expect: "write" });
        } else if (decider_step === 2) {
          yield* call_tool(request, "d2", next_action_name, { kind: "run_agent", agent: tree_read_label, brief: "Read top nodes.", expect: "read" });
        } else if (decider_step === 3) {
          // Try to finish while t2 ("Write node") is still todo -> harness nudges once.
          yield* call_tool(request, "d3", next_action_name, { kind: "finish" });
        } else {
          // Repeatedly fail verification on t2 -> repeat-failure breaker stops after 3 attempts instead of 16.
          yield* call_tool(request, `d${decider_step}`, next_action_name, { kind: "run_agent", agent: "tree", brief: "Add node", expect: "write" });
        }
      } else if (request.instructions.startsWith("You are CODEX's read-only tree specialist.")) {
        yield { type: "done", text: "Read complete." };
      } else if (role === "specialist") {
        specialist_attempts += 1;
        yield { type: "done", text: "Prose only without calling any write tool." };
      } else {
        yield { type: "text", text: "Stopped after repeated failure." };
        yield { type: "done", text: "Stopped after repeated failure." };
      }
    });

    const id = await send(fixture, "Check the tree and add a node.");
    expect(saw_open_task_nudge).toBe(true);
    expect(specialist_attempts).toBe(3);
    expect(fixture.calls.get_conversation(id).messages.at(-1)!.text).toBe("Stopped after repeated failure.");
  });

  it("promotes route=answer to work when the user asks a personal question after a greeting", async () => {
    const fixture = step_fixture();
    let entered_decider = false;
    let decider_step = 0;

    fixture.set_script(async function* (request) {
      const role = role_of(request);
      if (role === "router") {
        yield* call_tool(request, "r1", choose_route_name, { route: "answer" });
      } else if (role === "decider") {
        entered_decider = true;
        decider_step += 1;
        if (decider_step === 1) {
          yield* call_tool(request, "d1", next_action_name, { kind: "run_agent", agent: tree_read_label, brief: "Check priorities and open items." });
        } else {
          yield* call_tool(request, "d2", next_action_name, { kind: "finish" });
        }
      } else if (request.instructions.startsWith("You are CODEX's read-only tree specialist.")) {
        yield* call_tool(request, "tr1", "list_nodes", {});
        yield { type: "done", text: "Top priority: renew car insurance." };
      } else {
        yield { type: "text", text: "Your top priority right now is renewing car insurance." };
        yield { type: "done", text: "Your top priority right now is renewing car insurance." };
      }
    });

    const id = await send(fixture, "hi. whats the most important thing i should be focused on right now?");
    expect(entered_decider).toBe(true);
    expect(fixture.calls.get_conversation(id).messages.at(-1)!.text).toContain("car insurance");
  });

  it("closes waiting working-memory tasks immediately when proposals are approved or rejected via resolve_proposal", async () => {
    const fixture = step_fixture();
    fixture.set_script(async function* (request) {
      const role = role_of(request);
      if (role === "router") {
        yield* call_tool(request, "r1", choose_route_name, { route: "work" });
      } else if (role === "decider") {
        yield* call_tool(request, "d1", next_action_name, { kind: "run_agent", agent: "tree", brief: "Add Fitness node.", expect: "write" });
      } else if (role === "specialist") {
        yield* call_tool(request, "s1", "add_node", { name: "Fitness", parent_id: null });
        yield { type: "done", text: "Proposed adding Fitness node." };
      } else {
        yield { type: "text", text: "I proposed adding Fitness. Do you want to proceed?" };
        yield { type: "done", text: "I proposed adding Fitness. Do you want to proceed?" };
      }
    });

    const id = await send(fixture, "Create a Fitness section.");
    const before = fixture.calls.get_conversation(id);
    expect(before.working_memory.tasks.some((t) => t.status === "waiting")).toBe(true);
    const proposal = before.proposals.find((p) => p.status === "waiting")!;
    expect(proposal).toBeTruthy();

    await fixture.calls.resolve_proposal(proposal.id, "approve");
    const after = fixture.calls.get_conversation(id);
    expect(after.working_memory.tasks.some((t) => t.status === "waiting")).toBe(false);
    expect(after.working_memory.tasks.some((t) => t.status === "done")).toBe(true);
  });

  it("validates malformed router and decider tool calls and handles specialist map_items and step-limit fallback", async () => {
    const fixture = step_fixture();
    const inbox = fixture.calls.add_context("Inbox");
    const archive = fixture.calls.add_context("Archive");
    fixture.calls.add_item([inbox], "notes", { source_id: "n1", kind: "note", title: "Old memo", uri: "notes://n1" });
    fixture.calls.add_item([inbox], "notes", { source_id: "n2", kind: "note", title: "Draft memo", uri: "notes://n2" });

    let decider_step = 0;
    fixture.set_script(async function* (request) {
      const role = role_of(request);
      if (role === "router") {
        // Exercise router argument validation branches before succeeding.
        yield* call_tool(request, "r_bad1", choose_route_name, { route: "bogus" });
        yield* call_tool(request, "r_bad2", choose_route_name, { route: "single", agent: "no_such_agent", brief: "x" });
        yield* call_tool(request, "r_bad3", choose_route_name, { route: "single", agent: tree_read_label, brief: "" });
        yield* call_tool(request, "r_ok", choose_route_name, { route: "work" });
      } else if (role === "decider") {
        decider_step += 1;
        if (decider_step === 1) {
          // Exercise decider argument validation branches before running tree_read.
          yield* call_tool(request, "d_bad1", next_action_name, { kind: "bogus" });
          yield* call_tool(request, "d_bad2", next_action_name, { kind: "add_tasks", tasks: [] });
          yield* call_tool(request, "d_bad3", next_action_name, { kind: "run_agent", agent: "no_such_agent", brief: "x" });
          yield* call_tool(request, "d_bad4", next_action_name, { kind: "map_items", source: "", instruction: "" });
          yield* call_tool(request, "d_ok1", next_action_name, { kind: "run_agent", agent: tree_read_label, brief: "Read Inbox items.", save_as: "inbox_items" });
        } else if (decider_step === 2) {
          // Map via direct apply_tool where move_item stages a proposal (untrusted source -> pauses for approval).
          yield* call_tool(request, "d_ok2", next_action_name, {
            kind: "map_items",
            source: "inbox_items",
            apply_tool: "move_item",
            instruction: `Move each item to Archive (${archive}).`,
          });
        } else {
          yield* call_tool(request, `d_${decider_step}`, next_action_name, { kind: "finish" });
        }
      } else if (request.instructions.startsWith("You are CODEX's read-only tree specialist.")) {
        yield* call_tool(request, "tr1", "list_node_items", { id: inbox });
        yield { type: "done", text: "Found 2 items in Inbox." };
      } else if (request.tools.definitions.some((d) => d.name === skip_item_name)) {
        const prompt = request.conversation.at(-1)!.text;
        const item_id = prompt.includes("Old memo") ? "notes:n1" : "notes:n2";
        yield* call_tool(request, `m_${item_id}`, "move_item", { context_id: inbox, item_id, to_context_id: archive });
      } else {
        yield { type: "text", text: "Proposed moving the Inbox items to Archive. Proceed?" };
        yield { type: "done", text: "Proposed moving the Inbox items to Archive. Proceed?" };
      }
    });

    const id = await send(fixture, "Archive the memos in Inbox.");
    const conv = fixture.calls.get_conversation(id);
    expect(conv.proposals.some((p) => p.status === "waiting")).toBe(true);
    expect(conv.messages.at(-1)!.text).toContain("Archive");

    // Also cover ask_user inside work loop and specialist-backed map_items.
    const fixture2 = step_fixture();
    let step2 = 0;
    fixture2.set_script(async function* (request) {
      const role = role_of(request);
      if (role === "router") {
        yield* call_tool(request, "r1", choose_route_name, { route: "work" });
      } else if (role === "decider") {
        step2 += 1;
        if (step2 === 1) {
          yield* call_tool(request, "d1", next_action_name, { kind: "ask_user", question: "Which folder should I use?" });
        } else {
          yield* call_tool(request, "d2", next_action_name, { kind: "finish" });
        }
      } else {
        yield { type: "text", text: "Done." };
        yield { type: "done", text: "Done." };
      }
    });
    const id2 = await send(fixture2, "Organize my misc notes.");
    const conv2 = fixture2.calls.get_conversation(id2);
    expect(conv2.messages.at(-1)!.text).toBe("Which folder should I use?");
    expect(conv2.working_memory.tasks.some((t) => t.status === "waiting")).toBe(true);

    // Cover specialist-backed map_items, input_key passing, add_tasks with parent_id, and finish facts/note.
    const fixture3 = step_fixture();
    const list_node = fixture3.calls.add_context("Reading");
    fixture3.calls.add_item([list_node], "notes", { source_id: "b1", kind: "note", title: "Book A", uri: "notes://b1" });
    fixture3.calls.add_item([list_node], "notes", { source_id: "b2", kind: "note", title: "Book B", uri: "notes://b2" });
    let step3 = 0;
    fixture3.set_script(async function* (request) {
      const role = role_of(request);
      if (role === "router") {
        yield* call_tool(request, "r3", choose_route_name, { route: "work" });
      } else if (role === "decider") {
        step3 += 1;
        if (step3 === 1) {
          yield* call_tool(request, "d3_1", next_action_name, { kind: "add_tasks", tasks: ["Inspect Reading", "Summarize books"], expect: "read" });
        } else if (step3 === 2) {
          yield* call_tool(request, "d3_2", next_action_name, { kind: "add_tasks", parent_id: "t1", tasks: ["Read Reading items"] });
        } else if (step3 === 3) {
          yield* call_tool(request, "d3_3", next_action_name, { kind: "run_agent", agent: tree_read_label, brief: "Read Reading items.", save_as: "books" });
        } else if (step3 === 4) {
          yield* call_tool(request, "d3_4", next_action_name, { kind: "map_items", source: "books", agent: "tree", instruction: "Inspect this book." });
        } else if (step3 === 5) {
          yield* call_tool(request, "d3_5", next_action_name, { kind: "run_agent", agent: tree_read_label, brief: "Cross-check books.", input_key: "books" });
        } else {
          yield* call_tool(request, "d3_6", next_action_name, { kind: "finish", facts: { book_count: "2" }, note: "Reviewed both books." });
        }
      } else if (request.instructions.startsWith("You are CODEX's read-only tree specialist.")) {
        yield* call_tool(request, "tr3", "list_node_items", { id: list_node });
        yield { type: "done", text: "Found Book A and Book B." };
      } else if (role === "specialist") {
        yield { type: "done", text: "Checked book item." };
      } else {
        yield { type: "text", text: "Reviewed Book A and Book B." };
        yield { type: "done", text: "Reviewed Book A and Book B." };
      }
    });
    const id3 = await send(fixture3, "Review the books in Reading.");
    const conv3 = fixture3.calls.get_conversation(id3);
    expect(conv3.working_memory.facts?.book_count).toBe("2");
    expect(conv3.messages.at(-1)!.text).toContain("Book A");
  });

  it("flags uncited URLs, unsupported dates/versions, and omitted listed items deterministically", () => {
    expect(uncited_urls("See https://example.com/a and https://fake.test/b.", "Found https://example.com/a")).toEqual(["https://fake.test/b"]);
    expect(unsupported_values("Released v2.4.1 on October 9, 2026.", "Release 2.4.1 on 2026-10-09")).toEqual([]);
    expect(unsupported_values("Released v9.9.9 on 15 January 2027.\n```txt\nv8.8.8 on 2029-01-01\n```", "Release 1.0.0 on 2026-10-09")).toEqual(["9.9.9", "15 January 2027"]);
    expect(missing_listed_items("List all books in Reading", "Book A is ready.", ["Book A", "Book B", "Book B", "x"])).toEqual(["Book B"]);
    expect(missing_listed_items("What is my top book?", "Book A is ready.", ["Book A", "Book B"])).toEqual([]);
    expect(grounding_problems({ request: "List all items", answer: "", evidence: "item" })).toEqual([]);
    const probs = grounding_problems({
      request: "List all items",
      answer: "Item A is at https://invented.test/x on 2028-05-01.",
      evidence: "Item A, Item B",
      today: "2026-12-03",
      listed_titles: ["Item A", "Item B"],
    });
    expect(probs).toHaveLength(3);
  });

  it("revises an ungrounded draft once, condenses oversized step notes, and sets tight JSON token limits", async () => {
    const fixture = step_fixture();
    const seen_limits: (number | undefined)[] = [];
    let answer_calls = 0;
    let condensed = false;
    let decider_step = 0;
    fixture.set_script(async function* (request) {
      const role = role_of(request);
      if (role === "router") {
        seen_limits.push(request.limits?.max_tokens);
        yield* call_tool(request, "r_g", choose_route_name, { route: "work" });
      } else if (role === "decider") {
        seen_limits.push(request.limits?.max_tokens);
        decider_step += 1;
        if (decider_step === 1) {
          yield* call_tool(request, "d_g1", next_action_name, { kind: "run_agent", agent: tree_read_label, brief: "Read long notes." });
        } else {
          yield* call_tool(request, "d_g2", next_action_name, { kind: "finish" });
        }
      } else if (request.instructions.startsWith("You are CODEX's read-only tree specialist.")) {
        yield { type: "done", text: `Verified date 2026-12-03. ${"detail ".repeat(1100)}` };
      } else if (request.conversation.at(-1)!.text.startsWith("Condense the earlier step results")) {
        condensed = true;
        yield { type: "done", text: "Condensed summary: verified date 2026-12-03." };
      } else {
        answer_calls += 1;
        if (answer_calls === 1) {
          yield { type: "done", text: "It happened on 2029-01-01 at https://hallucinated.example/doc." };
        } else {
          yield { type: "text", text: "Verified date is 2026-12-03." };
          yield { type: "done", text: "Verified date is 2026-12-03." };
        }
      }
    });
    const id = await send(fixture, "Summarize the long notes.");
    expect(seen_limits).toEqual([512, 768, 768]);
    expect(condensed).toBe(true);
    expect(answer_calls).toBe(2);
    expect(fixture.calls.get_conversation(id).messages.at(-1)!.text).toBe("Verified date is 2026-12-03.");
  });

  it("recovers orphaned doing tasks and hydrates done checkpoints on resume", async () => {
    const fixture = step_fixture();
    const { conversation_id } = await fixture.calls.send_message(null, "Hi", null);
    await wait_for_runs();
    update_working_memory(fixture.database, conversation_id, (memory) => {
      let next = add_task(memory, { text: "Read Kitchen", status: "done", note: "Found sink quote." });
      next = add_task(next, { text: "Check Garden", status: "doing", note: "" });
      return next;
    });
    let saw_checkpoint_in_answer = false;
    let decider_step = 0;
    fixture.set_script(async function* (request) {
      const role = role_of(request);
      if (role === "decider") {
        decider_step += 1;
        if (decider_step === 1) {
          // Verify t2 was reset from doing -> todo before the decider saw it.
          expect(request.conversation.at(-1)!.text).toContain("[todo] t2");
          yield* call_tool(request, "d_res1", next_action_name, { kind: "run_agent", agent: tree_read_label, brief: "Check Garden." });
        } else {
          yield* call_tool(request, "d_res2", next_action_name, { kind: "finish" });
        }
      } else if (request.instructions.startsWith("You are CODEX's read-only tree specialist.")) {
        yield { type: "done", text: "Garden has mulch task." };
      } else {
        saw_checkpoint_in_answer = request.conversation.at(-1)!.text.includes("[checkpoint t1] Read Kitchen: Found sink quote.");
        yield { type: "text", text: "Kitchen has sink quote; Garden has mulch task." };
        yield { type: "done", text: "Kitchen has sink quote; Garden has mulch task." };
      }
    });
    await fixture.calls.send_message(null, "carry on", conversation_id);
    await wait_for_runs();
    expect(saw_checkpoint_in_answer).toBe(true);
    const conv = fixture.calls.get_conversation(conversation_id);
    expect(conv.working_memory.tasks.map((t) => t.status)).toEqual(["done", "done"]);
  });

  it("notifies foreground listeners when give_way fires and handles listener errors safely", async () => {
    let notified = 0;
    const off_good = on_foreground_run(() => {
      notified += 1;
    });
    const off_bad = on_foreground_run(() => {
      throw new Error("boom");
    });
    give_way();
    expect(notified).toBe(1);
    off_good();
    off_bad();
    give_way();
    expect(notified).toBe(1);
    await wait_for_background_yield(50);
  });
});
