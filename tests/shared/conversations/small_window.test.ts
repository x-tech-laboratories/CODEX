// What one tidy-up request costs a small model: the messy tree of evals/messy_tree, a 12,288-token window and the
// direct loop with a scripted chat model that asks the tree's specialist to list the tree, as the owner's 4B model did.
// Every request the loop sends is counted, the specialist's rounds among them.

import { afterEach, describe, expect, it } from "vitest";

import { build_messy_tree } from "../../../evals/messy_tree/tree.ts";
import { wait_for_runs } from "../../../src/shared/conversations/run.ts";
import { run_direct, type ChatCompletion, type ChatModel, type ChatRequest } from "../../../src/shared/engines/direct.ts";
import { message_chars, tools_chars } from "../../../src/shared/engines/fitting.ts";
import { use_host } from "../../../src/shared/host.ts";
import { start_fixture } from "../../fixtures/assistant_fixture.ts";

afterEach(async () => {
  await wait_for_runs();
  use_host({ assistant: null });
});

// Before the tree's walk calls, on 2026-12-01: six requests and 102,720 characters, the whole tree from list_contexts
// dropped to fit the window and read again by read_tool_result until the specialist gave up.
const characters_before = 102_720;

const small = { window_size: 12_288, max_tokens: 2048, max_rounds: 8, tool_set: "auto", specialists: "auto" } as const;

// A chat model that lists the tree the way the owner's model did: the run asks the tree's specialist, the specialist
// lists, then each answers with what it read. `direct` has the run list the tree itself when it is offered the call.
function scripted(sent: number[], direct = false): ChatModel {
  return {
    complete: async (request: ChatRequest): Promise<ChatCompletion> => {
      sent.push(request.messages.reduce((sum, message) => sum + message_chars(message), 0) + tools_chars(request.tools));
      const names = (request.tools ?? []).map((tool) => tool.name);
      const results = request.messages.filter((message) => message.role === "tool");
      const call = (name: string, args: Record<string, unknown>): ChatCompletion => ({ content: "", tool_calls: [{ id: `call_${sent.length}`, name, arguments: JSON.stringify(args) }], finish_reason: "tool_calls" });
      if (results.length === 0) {
        const lister = names.find((name) => name === "list_nodes") ?? names.find((name) => name === "list_contexts");
        const ask = names.find((name) => name === "ask_tree" || name === "ask_contexts");
        if (lister && (direct || !ask)) return call(lister, {});
        if (ask) return call(ask, { request: "List all nodes of the tree to see its current structure." });
      }
      const last = results.at(-1)?.content ?? "Nothing.";
      // A result dropped or cut to fit is read on, as a model following the marker would, a few times at most.
      const more = /call read_tool_result with call_id "([^"]+)"(?: and offset (\d+))?/.exec(last);
      if (more && names.includes("read_tool_result") && results.length < 6) return call("read_tool_result", { call_id: more[1], ...(more[2] ? { offset: Number(more[2]) } : {}) });
      const content = `Here is what I found:\n${last.slice(0, 1500)}`;
      request.on_text?.(content);
      return { content, tool_calls: [], finish_reason: "stop" };
    },
  };
}

async function measure(direct: boolean): Promise<{ chars: number; requests: number }> {
  const fixture = start_fixture();
  build_messy_tree(fixture.calls);
  const sent: number[] = [];
  fixture.set_script((request, signal) => run_direct(scripted(sent, direct), request, signal, small));
  await fixture.calls.send_message(null, "my tree is a bit messy. organize it");
  await wait_for_runs();
  return { chars: sent.reduce((sum, each) => sum + each, 0), requests: sent.length };
}

describe("a tidy-up request on a 12,288-token window", () => {
  it("reads the tree's top level through the specialist in a page that fits, well under what it took before", async () => {
    const through_specialist = await measure(false);
    expect(through_specialist.requests).toBe(4);
    expect(through_specialist.chars).toBeLessThan(characters_before * 0.75);
  });

  it("reads it directly in two requests, a quarter of what it took before", async () => {
    const direct = await measure(true);
    expect(direct.requests).toBe(2);
    expect(direct.chars).toBeLessThan(characters_before * 0.3);
  });
});
