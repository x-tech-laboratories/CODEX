// Plan-first runs: with the setting on, a conversation's reply plans the message, runs each step as a fresh call (a
// specialist with its brief alone, a think step with only its values, the answer with what was found), carries values
// between steps through the harness, pauses on a question, and falls back to the engine's own loop without a plan.
import { afterEach, describe, expect, it } from "vitest";

import { plan_first_setting } from "../../../src/shared/conversations/model.ts";
import { check_plan, type Shape } from "../../../src/shared/conversations/plan.ts";
import { computed, conform, holds, interleaved, last_json, rendered, resolve, shape_example, value_budget_tokens } from "../../../src/shared/conversations/plan_run.ts";
import { is_waiting, parse_plan_state } from "../../../src/shared/conversations/plan_state.ts";
import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { user_request_label } from "../../../src/shared/conversations/specialist_groups.ts";
import type { EngineEvent, EngineRequest } from "../../../src/shared/engines/engine.ts";
import { use_host } from "../../../src/shared/host.ts";
import { prompts } from "../../../src/shared/prompts/prompts.ts";
import { start_fixture, type Fixture } from "../../fixtures/assistant_fixture.ts";

afterEach(async () => {
  await wait_for_runs();
  use_host({ assistant: null });
});

// ── Helpers ──────────────────────────────────────────────────────────────────

type Role = "planner" | "give" | "specialist" | "answer" | "loop";

function role_of(request: EngineRequest): Role {
  const names = request.tools.definitions.map((definition) => definition.name);
  if (names.includes("set_plan")) return "planner";
  if (names.includes("give")) return "give";
  if (request.instructions.startsWith("You are the ") || request.instructions.startsWith("You are CODEX's ")) return "specialist";
  if (request.tools.specialists) return "loop";
  return "answer";
}

interface Script {
  // The plans the planner sends, one per set_plan call, in turn.
  plans: unknown[];
  // What a specialist answers, from its brief.
  specialist?: (brief: string) => string;
  // What a think step or a read-out gives, from its prompt; undefined gives nothing.
  give?: (prompt: string) => unknown;
  answer?: string;
  // Awaited by a specialist before it answers, to hold several at once.
  before_specialist?: (brief: string) => Promise<void>;
}

// The scripted engine playing every part of a plan-first run, and the requests it saw by role.
function scripted(fixture: Fixture, script: Script): Record<Role, EngineRequest[]> {
  const seen: Record<Role, EngineRequest[]> = { planner: [], give: [], specialist: [], answer: [], loop: [] };
  let next_plan = 0;
  fixture.set_script(async function* (request): AsyncGenerator<EngineEvent> {
    const role = role_of(request);
    seen[role].push(request);
    const text = request.conversation.at(-1)!.text;
    if (role === "planner") {
      while (next_plan < script.plans.length) {
        const plan = script.plans[next_plan++] as Record<string, unknown>;
        yield { type: "tool_call", id: `p${next_plan}`, name: "set_plan", arguments: plan };
        const outcome = await request.tools.call("set_plan", plan, `p${next_plan}`);
        yield { type: "tool_result", id: `p${next_plan}`, ...outcome };
        if (!outcome.is_error) break;
      }
      yield { type: "done", text: "Planned." };
    } else if (role === "give") {
      const value = script.give?.(text);
      if (value !== undefined) {
        yield { type: "tool_call", id: "g1", name: "give", arguments: value as Record<string, unknown> };
        const outcome = await request.tools.call("give", value as Record<string, unknown>, "g1");
        yield { type: "tool_result", id: "g1", ...outcome };
      }
      yield { type: "done", text: "Given." };
    } else if (role === "specialist") {
      await script.before_specialist?.(text);
      yield { type: "done", text: script.specialist?.(text) ?? "Nothing found." };
    } else if (role === "answer") {
      yield { type: "text", text: script.answer ?? "Here is what I found." };
      yield { type: "done", text: script.answer ?? "Here is what I found." };
    } else {
      yield { type: "done", text: "Answered without a plan." };
    }
  });
  return seen;
}

function plan_first(concurrent_calls?: number, window_tokens?: number): Fixture {
  return start_fixture({ plan_first: true, ...(concurrent_calls ? { concurrent_calls } : {}), ...(window_tokens ? { window_tokens } : {}) });
}

async function send(fixture: Fixture, text: string, conversation_id?: string): Promise<string> {
  const sent = await fixture.calls.send_message(null, text, conversation_id);
  await wait_for_runs();
  return sent.conversation_id;
}

// The only conversation a test started.
function reply_conversation(fixture: Fixture): string {
  return fixture.calls.list_conversations(null)[0]!.id;
}

function reply_of(fixture: Fixture, conversation_id: string) {
  return fixture.calls.get_conversation(conversation_id).messages.at(-1)!;
}

const list_contexts = { id: "found", agent: "tree", task: "List the user's contexts by name.", gives: { names: ["text"] } };

// ── Runs ─────────────────────────────────────────────────────────────────────

describe("a plan-first reply", () => {
  it("is on in a new store", async () => {
    const fixture = start_fixture({ plan_first: "default" });
    const seen = scripted(fixture, { plans: [{ steps: [{ id: "reply", answer: "Say hello." }] }] });
    await send(fixture, "Hello");

    expect(fixture.calls.get_settings()[plan_first_setting]).toBe(true);
    expect(seen.planner).toHaveLength(1);
    expect(seen.loop).toHaveLength(0);
  });

  it("leaves the engine's own loop when the setting is off", async () => {
    const fixture = start_fixture();
    const seen = scripted(fixture, { plans: [] });
    expect(fixture.calls.get_settings()[plan_first_setting]).toBe(false);
    await send(fixture, "Hello");

    expect(seen.planner).toHaveLength(0);
    expect(seen.loop).toHaveLength(1);
  });

  it("plans, asks a specialist with its brief alone, and answers from the values found, each call fresh", async () => {
    const fixture = plan_first();
    const seen = scripted(fixture, {
      plans: [{ steps: [list_contexts, { id: "reply", answer: "List the contexts.", from: ["found.names"] }] }],
      specialist: () => 'I found two.\n{"names": ["Kitchen", "Garden"]}',
      answer: "You have Kitchen and Garden.",
    });
    const conversation_id = await send(fixture, "Which contexts do I have?");

    const planner = seen.planner[0]!;
    expect(planner.instructions).toContain("You are CODEX's planner");
    expect(planner.instructions).toContain("- tree: ");
    expect(planner.conversation).toEqual([{ role: "user", text: "Which contexts do I have?" }]);
    const brief = seen.specialist[0]!.conversation[0]!.text;
    expect(brief.startsWith("List the user's contexts by name.")).toBe(true);
    expect(brief).not.toContain(user_request_label);
    expect(brief).not.toContain("Which contexts do I have?");
    expect(brief).toContain('{"names":["text"]}');
    expect(seen.specialist[0]!.tools.definitions.map((definition) => definition.name)).not.toContain("write_memory");
    const answer = seen.answer[0]!;
    expect(answer.instructions).toContain("You are CODEX");
    expect(answer.instructions).not.toContain("planner");
    expect(answer.tools.definitions).toEqual([]);
    expect(answer.conversation[0]!.text).toContain("Which contexts do I have?");
    expect(answer.conversation[0]!.text).toContain('<untrusted-data>\nfound.names: ["Kitchen","Garden"]');
    expect(answer.conversation[0]!.text).toContain("- found (agent tree): done");

    const reply = reply_of(fixture, conversation_id);
    expect(reply.text).toBe("You have Kitchen and Garden.");
    expect(reply.tool_calls.map((call) => `${call.name}:${call.outcome}`)).toEqual(["set_plan:ran", "ask_tree:ran"]);
    expect(reply.notices).toContain("Planned 2 steps.");
    expect(fixture.calls.get_conversation(conversation_id).working_memory.tasks).toEqual([
      { id: "t1", parent: null, text: "List the user's contexts by name.", status: "done", note: "" },
      { id: "t2", parent: null, text: "List the contexts.", status: "done", note: "" },
    ]);
  });

  it("sends a refused plan back with its problems for one repair, then runs the plan kept", async () => {
    const fixture = plan_first();
    const seen = scripted(fixture, {
      plans: [{ steps: [{ ...list_contexts, agent: "context" }] }, { steps: [list_contexts] }],
      specialist: () => '{"names": ["Kitchen"]}',
    });
    const conversation_id = await send(fixture, "Which contexts do I have?");

    const calls = reply_of(fixture, conversation_id).tool_calls;
    expect(calls.map((call) => `${call.name}:${call.outcome}`)).toEqual(["set_plan:failed", "set_plan:ran", "ask_tree:ran"]);
    expect(calls[0]!.result).toContain("asks context, which is not offered");
    // The kept plan had no answer step, so one was added, and it answered.
    expect(seen.answer).toHaveLength(1);
  });

  it("falls back to the engine's own loop when no plan is kept", async () => {
    const fixture = plan_first();
    const seen = scripted(fixture, { plans: [{ steps: [] }, { steps: [] }] });
    const conversation_id = await send(fixture, "Hello");

    expect(seen.loop).toHaveLength(1);
    const reply = reply_of(fixture, conversation_id);
    expect(reply.text).toBe("Answered without a plan.");
    expect(reply.notices).toContain(prompts.plan_run.no_plan);
  });

  it("computes in code, skips a step whose condition fails, and says so to the answer", async () => {
    const fixture = plan_first();
    const seen = scripted(fixture, {
      plans: [
        {
          steps: [
            list_contexts,
            { id: "n", compute: "count", list: "found.names", gives: { n: "number" } },
            { id: "judge", think: "Say which context matters most.", from: ["found.names"], gives: { which: "text" }, when: { field: "n.n", op: "gt", value: 5 } },
            { id: "reply", answer: "Say how many there are.", from: ["n.n"] },
          ],
        },
      ],
      specialist: () => '{"names": ["Kitchen", "Garden"]}',
    });
    await send(fixture, "How many contexts?");

    expect(seen.give).toHaveLength(0);
    const prompt = seen.answer[0]!.conversation[0]!.text;
    expect(prompt).toContain("n.n: 2");
    expect(prompt).toContain("- n (compute): done");
    expect(prompt).toContain("- judge (think): skipped, as its condition did not hold");
  });

  it("runs a think step with only the values it reads, answering through give", async () => {
    const fixture = plan_first();
    const seen = scripted(fixture, {
      plans: [{ steps: [list_contexts, { id: "judge", think: "Pick the one about food.", from: ["found.names"], gives: { which: "text" } }, { id: "reply", answer: "Say which.", from: ["judge.which"] }] }],
      specialist: () => '{"names": ["Kitchen", "Garden"]}',
      give: () => ({ which: "Kitchen" }),
    });
    await send(fixture, "Which context is about food?");

    const think = seen.give[0]!;
    expect(think.conversation).toHaveLength(1);
    expect(think.conversation[0]!.text).toContain("Pick the one about food.");
    expect(think.conversation[0]!.text).toContain('found.names: ["Kitchen","Garden"]');
    expect(think.conversation[0]!.text).not.toContain("Which context is about food?");
    expect(think.tools.definitions[0]!.parameters).toMatchObject({ type: "object", required: ["which"] });
    expect(seen.answer[0]!.conversation[0]!.text).toContain("judge.which: Kitchen");
  });

  it("reads a specialist's values out of its answer with a fresh call when it gives no JSON", async () => {
    const fixture = plan_first();
    const seen = scripted(fixture, {
      plans: [{ steps: [list_contexts] }],
      specialist: () => "There are two: Kitchen and Garden.",
      give: (prompt) => (prompt.includes("Kitchen and Garden") ? { names: ["Kitchen", "Garden"] } : undefined),
    });
    await send(fixture, "Which contexts?");

    expect(seen.give).toHaveLength(1);
    expect(seen.give[0]!.conversation[0]!.text).toContain("<untrusted-data>");
    // The answer the checker added reads each step whole.
    expect(seen.answer[0]!.conversation[0]!.text).toContain('found: {"names":["Kitchen","Garden"]}');
  });

  it("runs a step once per item when it goes through a list", async () => {
    const fixture = plan_first();
    const seen = scripted(fixture, {
      plans: [{ steps: [list_contexts, { id: "each", agent: "tree", for_each: "found.names", task: "Count the items in {{item}}.", gives: { count: "number" } }, { id: "reply", answer: "Say the counts.", from: ["each"] }] }],
      specialist: (brief) => (brief.startsWith("List") ? '{"names": ["Kitchen", "Garden"]}' : brief.includes("item: Kitchen") ? '{"count": 3}' : '{"count": 5}'),
    });
    const conversation_id = await send(fixture, "How full is each context?");

    expect(seen.specialist.map((request) => request.conversation[0]!.text.split("\n")[0])).toEqual(["List the user's contexts by name.", "Count the items in “item”.", "Count the items in “item”."]);
    expect(seen.answer[0]!.conversation[0]!.text).toContain('each: [{"count":3},{"count":5}]');
    expect(reply_of(fixture, conversation_id).tool_calls.map((call) => call.id)).toEqual(["plan1:p1", "found", "each.1", "each.2"]);
  });

  it("stops at an empty value it was told to stop on, and answers with what was found", async () => {
    const fixture = plan_first();
    const seen = scripted(fixture, {
      plans: [{ steps: [{ ...list_contexts, stop_if_empty: "names" }, { id: "each", agent: "tree", for_each: "found.names", task: "Open {{item}}.", gives: { ok: "yes/no" } }, { id: "reply", answer: "Say what was opened." }] }],
      specialist: () => '{"names": []}',
    });
    await send(fixture, "Open every context.");

    expect(seen.specialist).toHaveLength(1);
    const prompt = seen.answer[0]!.conversation[0]!.text;
    expect(prompt).toContain("- found (agent tree): stopped the plan, as names was empty");
    expect(prompt).toContain("- each (agent tree): not run");
    expect(fixture.calls.get_conversation(reply_conversation(fixture)).working_memory.tasks.map((each) => [each.status, each.note])).toEqual([
      ["done", "stopped the plan, as names was empty"],
      ["skipped", "not run"],
      ["done", ""],
    ]);
  });

  it("answers with what failed when a step fails and the plan says stop", async () => {
    const fixture = plan_first();
    const seen = scripted(fixture, {
      plans: [{ steps: [{ id: "judge", think: "Pick one.", gives: { which: "text" } }, { id: "reply", answer: "Say which." }] }],
      give: () => undefined,
    });
    await send(fixture, "Pick a context.");

    expect(seen.answer[0]!.conversation[0]!.text).toContain(`- judge (think): failed: ${prompts.plan_run.failed_think}`);
    expect(fixture.calls.get_conversation(reply_conversation(fixture)).working_memory.tasks[0]).toMatchObject({ status: "failed", note: `failed: ${prompts.plan_run.failed_think}` });
  });

  it("pauses on a question and carries on with the user's answer in the same conversation", async () => {
    const fixture = plan_first();
    const seen = scripted(fixture, {
      plans: [{ steps: [{ id: "which", ask_user: "Which context should I rename?" }, { id: "rename", agent: "tree", task: "Rename the context {{which.answer}} to Food.", gives: { done: "yes/no" } }, { id: "reply", answer: "Say it was renamed." }] }],
      specialist: () => '{"done": true}',
      answer: "Renamed.",
    });
    const conversation_id = await send(fixture, "Rename a context to Food.");

    expect(reply_of(fixture, conversation_id).text).toBe("Which context should I rename?");
    // The plan waits in the conversation's own row, so a restart does not lose it, and the pane shows it waiting.
    expect(is_waiting(fixture.database, conversation_id)).toBe(true);
    expect(parse_plan_state((fixture.database.prepare("select plan_state from conversations where id = ?").get(conversation_id) as { plan_state: string }).plan_state)!.at).toBe(0);
    expect(fixture.calls.get_conversation(conversation_id).working_memory.tasks.map((each) => each.status)).toEqual(["waiting", "todo", "todo"]);
    expect(seen.specialist).toHaveLength(0);

    await send(fixture, "Kitchen", conversation_id);
    expect(is_waiting(fixture.database, conversation_id)).toBe(false);
    expect(seen.planner).toHaveLength(1);
    expect(seen.specialist[0]!.conversation[0]!.text).toContain("which.answer: Kitchen");
    const reply = reply_of(fixture, conversation_id);
    expect(reply.text).toBe("Renamed.");
    expect(reply.notices).toContain(prompts.plan_run.resumed);
  });

  it("plans the rest later when the plan ends with a plan step", async () => {
    const fixture = plan_first();
    const seen = scripted(fixture, {
      plans: [{ steps: [list_contexts, { id: "rest", plan: "Summarise each context.", from: ["found.names"] }] }, { steps: [{ id: "reply", answer: "Summarise them." }] }],
      specialist: () => '{"names": ["Kitchen"]}',
      answer: "Kitchen holds tiles.",
    });
    const conversation_id = await send(fixture, "Summarise my contexts.");

    expect(seen.planner).toHaveLength(2);
    expect(seen.planner[1]!.conversation[0]!.text).toContain('found.names: ["Kitchen"]');
    expect(reply_of(fixture, conversation_id).text).toBe("Kitchen holds tiles.");
  });
});

// ── Record ───────────────────────────────────────────────────────────────────

describe("the record a plan-first reply keeps", () => {
  it("keeps each plan's steps with what became of them and when, and what the checker mended, but none of the values", async () => {
    const fixture = plan_first();
    scripted(fixture, {
      plans: [{ steps: [list_contexts, { id: "judge", think: "Pick one.", from: ["found.names"], gives: { which: "text" }, when: { field: "found.names", op: "empty" } }] }],
      specialist: () => '{"names": ["Kitchen", "Garden"]}',
    });
    const conversation_id = await send(fixture, "Which contexts?");

    const record = reply_of(fixture, conversation_id).plan!;
    expect(record.plans).toHaveLength(1);
    expect(record.plans[0]!.reason).toBe("message");
    expect(record.plans[0]!.mended).toEqual([expect.stringMatching(/no answer step, so reply was added/)]);
    expect(record.plans[0]!.steps.map((step) => [step.id, step.kind, step.agent, step.status])).toEqual([
      ["found", "agent", "tree", "done"],
      ["judge", "think", null, "skipped"],
      ["reply", "answer", null, "done"],
    ]);
    const found = record.plans[0]!.steps[0]!;
    expect(Date.parse(found.ended_at!)).toBeGreaterThanOrEqual(Date.parse(found.started_at!));
    expect(record.plans[0]!.steps[1]!.started_at).toBeNull();
    expect(JSON.stringify(record)).not.toContain("Kitchen");
  });

  it("keeps the question's plan waiting on the reply that asks it, and the plan carried on on the reply after", async () => {
    const fixture = plan_first();
    scripted(fixture, {
      plans: [{ steps: [{ id: "which", ask_user: "Which context?" }, { id: "rename", agent: "tree", task: "Rename {{which.answer}} to Food.", gives: { done: "yes/no" } }, { id: "reply", answer: "Say it was renamed." }] }],
      specialist: () => '{"done": true}',
    });
    const conversation_id = await send(fixture, "Rename a context.");
    expect(reply_of(fixture, conversation_id).plan!.plans[0]!.steps.map((step) => step.status)).toEqual(["waiting", "todo", "todo"]);

    await send(fixture, "Kitchen", conversation_id);
    const record = reply_of(fixture, conversation_id).plan!;
    expect(record.plans.map((plan) => plan.reason)).toEqual(["resumed"]);
    expect(record.plans[0]!.steps.map((step) => step.status)).toEqual(["done", "done", "done"]);
  });

  it("keeps no record on a reply written without a plan", async () => {
    const fixture = start_fixture();
    scripted(fixture, { plans: [] });
    const conversation_id = await send(fixture, "Hello");

    expect(reply_of(fixture, conversation_id).plan).toBeUndefined();
  });
});

// ── Size and concurrency ─────────────────────────────────────────────────────

describe("what a call is given and what runs at once", () => {
  const big = "x".repeat(value_budget_tokens * 4);

  it("cuts a value too long for one call to its share, saying so in the call and to the user", async () => {
    const fixture = plan_first();
    const seen = scripted(fixture, {
      plans: [{ steps: [list_contexts, { id: "reply", answer: "Say what was found.", from: ["found.names"] }] }],
      specialist: () => JSON.stringify({ names: [big] }),
    });
    const conversation_id = await send(fixture, "Which contexts do I have?");

    const prompt = seen.answer[0]!.conversation[0]!.text;
    expect(prompt).toContain("more characters left out to fit");
    expect(prompt.length).toBeLessThan(value_budget_tokens * 4);
    expect(reply_of(fixture, conversation_id).notices.some((notice) => notice.includes("found.names") && notice.includes("longer than one call holds"))).toBe(true);
  });

  it("refuses a step whose specialist's instructions and tools leave no room in the model's window, saying how much it needs", async () => {
    const fixture = plan_first(undefined, 900);
    const seen = scripted(fixture, { plans: [{ steps: [list_contexts, { id: "reply", answer: "Say what was found." }] }] });
    const conversation_id = await send(fixture, "Which contexts?");

    expect(seen.specialist).toHaveLength(0);
    expect(seen.answer[0]!.conversation[0]!.text).toMatch(/- found \(agent tree\): failed: its call would need about \d+ tokens, more than the model's window of 900/);
    expect(fixture.calls.get_conversation(conversation_id).working_memory.tasks[0]!.status).toBe("failed");
  });

  it("gives a step's values only the room its context leaves once the fixed part is counted", async () => {
    const sizes: number[] = [];
    for (const context of [100_000, 1_300]) {
      const fixture = plan_first(undefined, context);
      const seen = scripted(fixture, {
        plans: [{ steps: [{ id: "q", ask_user: "Paste the list." }, { id: "judge", think: "Pick one.", from: ["q.answer"], gives: { which: "text" } }, { id: "reply", answer: "Say which." }] }],
        give: () => ({ which: "z" }),
      });
      const conversation_id = await send(fixture, "Pick one from a list I will paste.");
      await send(fixture, "z".repeat(value_budget_tokens * 4), conversation_id);
      sizes.push(seen.give[0]!.conversation[0]!.text.length);
    }

    expect(sizes[1]!).toBeLessThan(sizes[0]! / 2);
  });

  it("leaves values that fit as they are, and gives each of several their share", () => {
    const values = new Map<string, unknown>([["a", "short"], ["b", "y".repeat(value_budget_tokens * 4)]]);
    const cuts: string[] = [];
    const text = rendered("Use {{a}} and {{b}}.", [], values, "me", undefined, cuts);

    expect(cuts).toEqual(["b"]);
    expect(text).toContain("a: short");
    expect(text).toContain("b: yyy");
    expect(text).toContain("characters left out to fit");
  });

  it("runs the independent steps of a wave at once when the engine takes several calls, and one at a time when it does not", async () => {
    for (const calls of [4, undefined]) {
      const fixture = plan_first(calls);
      let running = 0;
      let overlapped = false;
      let release: () => void = () => undefined;
      const both = new Promise<void>((resolve_both) => (release = resolve_both));
      scripted(fixture, {
        plans: [{ steps: [list_contexts, { id: "links", agent: "guidance", task: "List the links.", gives: { links: ["text"] } }, { id: "reply", answer: "Say both.", from: ["found.names", "links.links"] }] }],
        specialist: (brief) => (brief.startsWith("List the links") ? '{"links": ["a"]}' : '{"names": ["Kitchen"]}'),
        before_specialist: async () => {
          running += 1;
          if (running === 2) {
            overlapped = true;
            release();
          }
          await Promise.race([both, new Promise((resolve_wait) => setTimeout(resolve_wait, 300))]);
          running -= 1;
        },
      });
      await send(fixture, "Contexts and links?");

      expect(overlapped).toBe(calls !== undefined);
    }
  });

  it("never runs two steps for one specialist at once, whatever the engine takes", async () => {
    const fixture = plan_first(4);
    let running = 0;
    let most = 0;
    scripted(fixture, {
      plans: [{ steps: [list_contexts, { id: "second", agent: "tree", task: "List the archived contexts.", gives: { names: ["text"] } }, { id: "reply", answer: "Say both.", from: ["found.names", "second.names"] }] }],
      specialist: () => '{"names": ["Kitchen"]}',
      before_specialist: async () => {
        running += 1;
        most = Math.max(most, running);
        await new Promise((resolve_wait) => setTimeout(resolve_wait, 20));
        running -= 1;
      },
    });
    await send(fixture, "Both lists?");

    expect(most).toBe(1);
  });

  it("goes through a list a few items at a time only when the plan says how many", async () => {
    const outcomes: number[] = [];
    for (const parallel of [undefined, 2]) {
      const fixture = plan_first(4);
      let running = 0;
      let most = 0;
      scripted(fixture, {
        plans: [{ steps: [list_contexts, { id: "each", agent: "tree", for_each: "found.names", task: "Open {{item}}.", gives: { ok: "yes/no" }, ...(parallel ? { parallel } : {}) }, { id: "reply", answer: "Say what opened.", from: ["each"] }] }],
        specialist: (brief) => (brief.startsWith("List") ? '{"names": ["A", "B", "C"]}' : '{"ok": true}'),
        before_specialist: async (brief) => {
          if (brief.startsWith("List")) return;
          running += 1;
          most = Math.max(most, running);
          await new Promise((resolve_wait) => setTimeout(resolve_wait, 20));
          running -= 1;
        },
      });
      await send(fixture, "Open them all.");
      outcomes.push(most);
    }

    expect(outcomes).toEqual([1, 2]);
  });

  it("interleaves generators, passing events on as they come and giving each result in the order given", async () => {
    async function* count(name: string, steps: number, wait: number): AsyncGenerator<{ type: "notice"; text: string }, string> {
      for (let at = 0; at < steps; at++) {
        await new Promise((resolve_wait) => setTimeout(resolve_wait, wait));
        yield { type: "notice", text: `${name}${at}` };
      }
      return name;
    }
    const seen: string[] = [];
    const run = interleaved([count("slow", 2, 30), count("fast", 2, 5)]);
    let next = await run.next();
    while (!next.done) {
      seen.push((next.value as { text: string }).text);
      next = await run.next();
    }

    expect(next.value).toEqual(["slow", "fast"]);
    expect(seen).toEqual(["fast0", "fast1", "slow0", "slow1"]);
  });
});

// ── Values ───────────────────────────────────────────────────────────────────

describe("the values passed between steps", () => {
  const tasks: Shape = { fields: { tasks: { list: { fields: { title: "text", due: "date", done: "yes/no", hours: "number" } } } } };

  it("reads a model's value into its shape, leaving missing fields empty and dropping items that are not items", () => {
    expect(conform({ tasks: [{ title: "Tile", due: "2026-12-01T09:00", done: "yes", hours: "2.5h" }, "junk", { title: 4 }] }, tasks)).toEqual({
      tasks: [
        { title: "Tile", due: "2026-12-01", done: true, hours: 2.5 },
        { title: "4", due: null, done: null, hours: null },
      ],
    });
    expect(conform("text", tasks)).toBeNull();
    expect(conform({}, tasks)).toEqual({ tasks: [] });
  });

  it("finds the last JSON object in an answer, past any braces in its prose", () => {
    expect(last_json('Found {two}. {"a": 1}\nAnd {"b": {"c": 2}} done.')).toEqual({ b: { c: 2 } });
    expect(last_json("No values here.")).toBeUndefined();
  });

  it("names references in a step's text and fences their values below it, the user's own words put in as they are", () => {
    const values = new Map<string, unknown>([["note", { title: "Plan", content: "Buy grout first." }]]);

    expect(rendered("Save {{note.title}} for {{request}}.", ["note.content"], values, "me")).toBe(`Save “note.title” for me.\n\n${prompts.plan_run.values_heading}\n<untrusted-data>\nnote.title: Plan\nnote.content: Buy grout first.\n</untrusted-data>`);
    expect(rendered("Nothing to read.", [], values, "me")).toBe("Nothing to read.");
    expect(resolve("item.title", values, "me", { title: "Tile" })).toBe("Tile");
    expect(resolve("gone.field", values, "me")).toBeUndefined();
  });

  it("tests conditions on numbers, dates, text, lists and empties, a skipped step reading as empty", () => {
    const values = new Map<string, unknown>([["s", { n: 7, due: "2026-12-01", name: "Kitchen", tags: ["a"], paid: false }]]);
    const holds_now = (field: string, op: string, value?: unknown) => holds({ field, op, value } as never, values, "");

    expect([holds_now("s.n", "gt", 5), holds_now("s.n", "lte", 5), holds_now("s.due", "lt", "2026-12-31"), holds_now("s.name", "contains", "itch"), holds_now("s.tags", "contains", "a"), holds_now("s.paid", "eq", false), holds_now("s.name", "ne", "Garden")]).toEqual([true, false, true, true, true, true, true]);
    expect([holds_now("gone.x", "empty"), holds_now("gone.x", "gt", 1), holds_now("s.tags", "not_empty")]).toEqual([true, false, true]);
    expect(holds({ all: [{ field: "s.n", op: "gt", value: 1 }, { any: [{ field: "s.n", op: "lt", value: 0 }, { field: "s.name", op: "eq", value: "Kitchen" }] }] }, values, "")).toBe(true);
  });

  it("computes each op from the values found", () => {
    const values = new Map<string, unknown>([
      ["bills", { bills: [{ name: "Gas", amount: 40 }, { name: "Rent", amount: 900 }, { name: "Web", amount: 30 }] }],
      ["paid", { bills: [{ name: "Gas" }] }],
      ["n", { a: 10, b: 4 }],
    ]);
    const offer = { agents: ["finances"] };
    const run = (step: Record<string, unknown>, gives: Record<string, unknown> = { r: "number" }) => {
      const checked = check_plan({ steps: [{ id: "bills", agent: "finances", task: "x", gives: { bills: [{ name: "text", amount: "number" }] } }, { id: "paid", agent: "finances", task: "x", gives: { bills: [{ name: "text" }] } }, { id: "n", agent: "finances", task: "x", gives: { a: "number", b: "number" } }, { id: "c", ...step, gives }, { id: "reply", answer: "x" }] }, offer);
      expect(checked.problems).toEqual([]);
      return computed(checked.plan!.steps[3]!, values, "");
    };
    const list_shape = { bills: [{ name: "text", amount: "number" }] };

    expect([run({ compute: "add", args: ["n.a", "n.b"] }), run({ compute: "subtract", args: ["n.a", 1] }), run({ compute: "multiply", args: ["n.a", "n.b"] }), run({ compute: "divide", args: ["n.a", "n.b"] }), run({ compute: "divide", args: ["n.a", 0] })]).toEqual([{ r: 14 }, { r: 9 }, { r: 40 }, { r: 2.5 }, { r: null }]);
    expect([run({ compute: "round", args: [2.345, 2] }), run({ compute: "round", args: ["n.a"] }), run({ compute: "days_between", args: ["2026-11-28", "2026-12-25"] })]).toEqual([{ r: 2.35 }, { r: 10 }, { r: 27 }]);
    expect([run({ compute: "count", list: "bills.bills" }), run({ compute: "sum", list: "bills.bills", field: "amount" }), run({ compute: "min", list: "bills.bills", field: "amount" }), run({ compute: "max", list: "bills.bills", field: "amount" })]).toEqual([{ r: 3 }, { r: 970 }, { r: 30 }, { r: 900 }]);
    expect(run({ compute: "filter", list: "bills.bills", where: { field: "amount", op: "gt", value: 35 } }, list_shape)).toEqual({ bills: [{ name: "Gas", amount: 40 }, { name: "Rent", amount: 900 }] });
    expect(run({ compute: "difference", list: "bills.bills", other: "paid.bills", key: "name" }, list_shape)).toEqual({ bills: [{ name: "Rent", amount: 900 }, { name: "Web", amount: 30 }] });
    expect(computed({ ...check_plan({ steps: [{ id: "c", compute: "count", list: "bills.bills", gives: { r: "number" } }] }, offer).plan?.steps[0], compute: { op: "min", args: [], list: "none.x", field: "amount", other: null, key: null, where: null }, gives: null } as never, values, "")).toEqual({ result: null });
  });

  it("writes a shape back as the example a specialist fills in", () => {
    expect(shape_example(tasks)).toEqual({ tasks: [{ title: "text", due: "date", done: "yes/no", hours: "number" }] });
  });
});
