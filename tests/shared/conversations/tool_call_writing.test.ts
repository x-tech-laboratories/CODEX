// A tool call being written: the run passes it to open pages and nowhere else, its own and a plan-first reply's
// planner's alike, and the finished call or the run's end replaces it.

import { afterEach, describe, expect, it } from "vitest";

import { run_state, turns_of, wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { use_host } from "../../../src/shared/host.ts";
import { start_fixture } from "../../fixtures/assistant_fixture.ts";

afterEach(async () => {
  await wait_for_runs();
  use_host({ assistant: null });
});

const drafts_of = (events: { type: string }[]) => events.filter((event) => event.type === "tool_call_writing" || event.type === "tool_call_dropped");

describe("a call being written", () => {
  it("reaches open pages, then the finished call, and is kept nowhere: not in the run, the reply or what a model reads", async () => {
    const fixture = start_fixture();
    let peek!: () => void;
    const peeked = new Promise<void>((resolve) => (peek = resolve));
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    fixture.set_script(async function* (request) {
      yield { type: "tool_call_writing", id: "t1", name: "list_contexts", arguments: '{"DRAFT-ONLY', length: 12 };
      peek();
      await held;
      yield { type: "tool_call", id: "t1", name: "list_contexts", arguments: {} };
      const outcome = await request.tools.call("list_contexts", {}, "t1");
      yield { type: "tool_result", id: "t1", ...outcome };
      yield { type: "text", text: "None yet." };
      yield { type: "done", text: "None yet." };
    });

    const { conversation_id } = await fixture.calls.send_message(null, "What contexts are there?");
    await peeked;
    expect(JSON.stringify(run_state(conversation_id))).not.toContain("DRAFT-ONLY");
    release();
    await wait_for_runs();

    expect(drafts_of(fixture.events)).toEqual([{ conversation_id, run_id: expect.any(String), type: "tool_call_writing", call_id: "t1", name: "list_contexts", arguments: '{"DRAFT-ONLY', length: 12 }]);
    const order = fixture.events.map((event) => event.type);
    expect(order.indexOf("tool_call_writing")).toBeLessThan(order.indexOf("tool_call"));
    expect(JSON.stringify(fixture.calls.get_conversation(conversation_id))).not.toContain("DRAFT-ONLY");
    expect(JSON.stringify(turns_of(fixture.database, conversation_id))).not.toContain("DRAFT-ONLY");
  });

  it("is dropped when the engine says so, and the run ends however the stream does", async () => {
    const fixture = start_fixture();
    fixture.set_script(async function* () {
      yield { type: "tool_call_writing", id: "t1", name: "list_contexts", arguments: "{", length: 1 };
      yield { type: "tool_call_dropped", id: "t1" };
      yield { type: "error", message: "The connection closed." };
    });

    const { conversation_id } = await fixture.calls.send_message(null, "Hi");
    await wait_for_runs();

    expect(drafts_of(fixture.events).map((event) => event.type)).toEqual(["tool_call_writing", "tool_call_dropped"]);
    expect(fixture.events.at(-1)).toMatchObject({ type: "finished", error: "The connection closed." });
    expect(fixture.calls.get_conversation(conversation_id).messages[1]!.tool_calls).toEqual([]);
  });
});
