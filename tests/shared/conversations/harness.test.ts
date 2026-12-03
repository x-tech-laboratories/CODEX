// Step-at-a-time working-memory harness: deterministic top-level selector, fresh-context micro-calls, code-driven
// map_items over stored lists, deterministic post-step verification (hallucination catch, proposal pause, splitting),
// and live Working Memory updates.

import { afterEach, describe, expect, it } from "vitest";

import { choose_route_name, give_item_result_name, next_action_name } from "../../../src/shared/conversations/harness.ts";
import { compact_memory_view, extract_list_items, fast_route, should_search_before_asking, verify_step_outcome } from "../../../src/shared/conversations/harness_verify.ts";
import { harness_mode_setting } from "../../../src/shared/conversations/model.ts";
import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { add_note, add_task, empty_memory, set_task_status } from "../../../src/shared/conversations/working_memory.ts";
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
  const fixture = start_fixture({ plan_first: false });
  fixture.calls.set_setting(harness_mode_setting, "step");
  return fixture;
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

    // User approves with "yes" -> proposal runs and Winter prep exists under Home!
    await send(fixture, "yes", id);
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
});
