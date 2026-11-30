// A tool call shown while the model writes it: each engine reports its pieces, and the direct loop tells them a few
// times a second until the finished call, or a drop, replaces it.

import { afterEach, describe, expect, it, vi } from "vitest";

import { create_plugin_host, type SettingValues } from "@x-tech-laboratories/x-app/plugins";

import { app_info } from "../../../src/shared/collectors/collector.ts";
import type { ContextPluginApi } from "../../../src/shared/collectors/host.ts";
import { run_direct, writing_tail_chars, type ChatCompletion, type ChatModel, type ChatRequest, type ToolCallDraft } from "../../../src/shared/engines/direct.ts";
import type { Engine, EngineEvent, EngineRequest } from "../../../src/shared/engines/engine.ts";
import { AnthropicModel } from "../../../src/server/engines/anthropic.ts";
import { make_openai, openai_plugin } from "../../../src/server/engines/index.ts";
import { OpenAiModel } from "../../../src/server/engines/openai.ts";
import { start_fake_openai, type FakeOpenAiServer } from "../../fixtures/fake_openai_server.ts";

// ── Helpers ──────────────────────────────────────────────────────────────────

const ask: ChatRequest = { messages: [{ role: "user", content: "Find the notes on walls." }], max_tokens: 500 };
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function collect(events: AsyncIterable<EngineEvent>): Promise<EngineEvent[]> {
  const all: EngineEvent[] = [];
  for await (const event of events) all.push(event);
  return all;
}

const search_tool = { name: "search_entries", description: "Searches the entries.", parameters: { type: "object" as const, properties: { query: { type: "string" as const } } } };

function request_with(call: EngineRequest["tools"]["call"]): EngineRequest {
  return { instructions: "You are CODEX.", conversation: [{ role: "user", text: "Find the notes on walls." }], tools: { definitions: [search_tool], call } };
}

// A model whose first round writes one call in these pieces, `gap` milliseconds apart, and whose second answers.
function writing_model(pieces: string[], gap = 0, after_ms = 0, id = "c1"): ChatModel {
  let round = 0;
  return {
    async complete(request: ChatRequest): Promise<ChatCompletion> {
      round += 1;
      if (round > 1) {
        request.on_text?.("Found it.");
        return { content: "Found it.", tool_calls: [], finish_reason: "stop" };
      }
      let written = "";
      for (const piece of pieces) {
        written += piece;
        request.on_tool_call?.({ index: 0, id, name: "search_entries", arguments: written });
        if (gap) await pause(gap);
      }
      if (after_ms) await pause(after_ms);
      return { content: "", tool_calls: [{ id, name: "search_entries", arguments: written }], finish_reason: "tool_calls" };
    },
  };
}

const answered = async () => ({ result: "[]", is_error: false });
const writing_of = (events: EngineEvent[]) => events.filter((event): event is Extract<EngineEvent, { type: "tool_call_writing" }> => event.type === "tool_call_writing");

// ── The engines' models ──────────────────────────────────────────────────────

describe("each engine's model", () => {
  it("reports an OpenAI-compatible call as its pieces stream, whole so far each time", async () => {
    const create = vi.fn(async () => ({
      async *[Symbol.asyncIterator]() {
        yield { choices: [{ delta: { tool_calls: [{ index: 0, id: "a", function: { name: "search_entries", arguments: "" } }] } }] };
        yield { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"query":' } }] } }] };
        yield { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"walls"}' } }] }, finish_reason: "tool_calls" }] };
      },
    }));
    const model = new OpenAiModel({ endpoint: "http://localhost:11434/v1", model: "m", api_key: "", client: { chat: { completions: { create } } } as never });
    const drafts: ToolCallDraft[] = [];

    const completion = await model.complete({ ...ask, on_tool_call: (draft) => drafts.push(draft) });

    expect(drafts.map((draft) => draft.arguments)).toEqual(["", '{"query":', '{"query":"walls"}']);
    expect(drafts.at(-1)).toEqual({ index: 0, id: "a", name: "search_entries", arguments: '{"query":"walls"}' });
    expect(completion.tool_calls).toEqual([{ id: "a", name: "search_entries", arguments: '{"query":"walls"}' }]);
  });

  it("reports an Anthropic tool_use block as its input JSON streams, numbered among the calls alone", async () => {
    const events = [
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Looking." } },
      { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "toolu_1", name: "search_entries", input: {} } },
      { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"query"' } },
      { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: ':"walls"}' } },
    ];
    const stream = vi.fn(() => ({
      abort: vi.fn(),
      finalMessage: async () => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "toolu_1", name: "search_entries", input: { query: "walls" } }] }),
      async *[Symbol.asyncIterator]() {
        yield* events;
      },
    }));
    const model = new AnthropicModel({ model: "claude-opus-5-5", api_key: "", client: { messages: { stream } } as never });
    const drafts: ToolCallDraft[] = [];

    await model.complete({ ...ask, on_tool_call: (draft) => drafts.push(draft) });

    expect(drafts).toEqual([
      { index: 0, id: "toolu_1", name: "search_entries", arguments: "" },
      { index: 0, id: "toolu_1", name: "search_entries", arguments: '{"query"' },
      { index: 0, id: "toolu_1", name: "search_entries", arguments: '{"query":"walls"}' },
    ]);
  });
});

// ── The direct loop ──────────────────────────────────────────────────────────

describe("the direct loop", () => {
  it("tells a call being written at once, then at most a few times a second, before the finished call", async () => {
    const pieces = Array.from({ length: 40 }, (_, at) => (at === 0 ? '{"query":"' : "w"));
    const events = await collect(run_direct(writing_model([...pieces, '"}']), request_with(answered), new AbortController().signal));

    const writing = writing_of(events);
    // Pieces that arrive together are told once; the finished call follows in its place.
    expect(writing).toEqual([{ type: "tool_call_writing", id: "c1", name: "search_entries", arguments: '{"query":"', length: 10 }]);
    const order = events.map((event) => event.type);
    expect(order.indexOf("tool_call_writing")).toBeLessThan(order.indexOf("tool_call"));
    expect(events).toContainEqual({ type: "tool_call", id: "c1", name: "search_entries", arguments: { query: `${"w".repeat(39)}` } });
    expect(order).not.toContain("tool_call_dropped");
    expect(events.at(-1)).toEqual({ type: "done", text: "Found it." });
  });

  it("tells a slow call again as it grows, even while the stream goes quiet", async () => {
    const pieces = ['{"query":', '"wa', "lls", '"}'];
    // Pieces 60 ms apart, then a long wait before the stream ends: the last of it is told during the wait.
    const events = await collect(run_direct(writing_model(pieces, 60, 400), request_with(answered), new AbortController().signal));

    const writing = writing_of(events);
    expect(writing.length).toBeGreaterThanOrEqual(2);
    expect(writing.length).toBeLessThan(pieces.length + 1);
    expect(writing.at(-1)!.arguments).toBe('{"query":"walls"}');
    expect(writing.every((event) => event.id === "c1")).toBe(true);
  });

  it("sends only the end of a long call's arguments, with their whole length", async () => {
    const long = `{"query":"${"x".repeat(5000)}"}`;
    const events = await collect(run_direct(writing_model([long]), request_with(answered), new AbortController().signal));

    const [told] = writing_of(events);
    expect(told!.arguments).toHaveLength(writing_tail_chars);
    expect(told!.length).toBe(long.length);
    expect(long.endsWith(told!.arguments)).toBe(true);
  });

  it("lets a call whose arguments never parse end as the usual error, with nothing left being written", async () => {
    const call = vi.fn(answered);
    const events = await collect(run_direct(writing_model(['{"query":', "oops"]), request_with(call), new AbortController().signal));

    expect(writing_of(events)).toHaveLength(1);
    expect(events).toContainEqual({ type: "tool_call", id: "c1", name: "search_entries", arguments: {} });
    expect(events).toContainEqual({ type: "tool_result", id: "c1", result: "Tool error: arguments must be a JSON object.", is_error: true });
    expect(call).not.toHaveBeenCalled();
  });

  it("drops a call being written when the stream fails", async () => {
    const model: ChatModel = {
      async complete(request) {
        request.on_tool_call?.({ index: 0, id: "c1", name: "search_entries", arguments: '{"que' });
        throw new Error("The connection closed.");
      },
    };

    const events = await collect(run_direct(model, request_with(answered), new AbortController().signal));

    expect(events.map((event) => event.type)).toEqual(["tool_call_writing", "tool_call_dropped", "error"]);
    expect(events[1]).toEqual({ type: "tool_call_dropped", id: "c1" });
  });

  it("drops a call told under one id that finished under another, and one that never came", async () => {
    let round = 0;
    const model: ChatModel = {
      async complete(request) {
        round += 1;
        if (round > 1) {
          request.on_text?.("Done.");
          return { content: "Done.", tool_calls: [], finish_reason: "stop" };
        }
        // Told before the server gave its id, so under its place.
        request.on_tool_call?.({ index: 0, id: "", name: "search_entries", arguments: "{" });
        request.on_tool_call?.({ index: 1, id: "c2", name: "search_entries", arguments: "{" });
        return { content: "", tool_calls: [{ id: "late", name: "search_entries", arguments: "{}" }], finish_reason: "tool_calls" };
      },
    };

    const events = await collect(run_direct(model, request_with(answered), new AbortController().signal));

    const ended = events.filter((event) => event.type === "tool_call_dropped");
    expect(ended).toEqual([
      { type: "tool_call_dropped", id: "call_0" },
      { type: "tool_call_dropped", id: "c2" },
    ]);
    expect(events).toContainEqual({ type: "tool_call", id: "late", name: "search_entries", arguments: {} });
  });
});

// ── Through a server ─────────────────────────────────────────────────────────

describe("an OpenAI-compatible engine", () => {
  let server: FakeOpenAiServer | null = null;
  afterEach(async () => {
    await server?.close();
    server = null;
  });

  async function engine_of(values: SettingValues): Promise<Engine> {
    const plugin = openai_plugin(make_openai, async () => "made-up-key-1234");
    const host = create_plugin_host<ContextPluginApi>({ app: app_info, storage: { read: () => ({ [plugin.id]: { enabled: true, settings: values } }), write: () => undefined } });
    await host.add(plugin);
    await host.start();
    return host.providers("engine")[0]!.value;
  }

  it("shows a call written slowly as it streams, with the key the model echoes hidden", async () => {
    server = await start_fake_openai((_body, index) =>
      index === 0 ? { tool_calls: [{ name: "search_entries", arguments: { query: "walls made-up-key-1234" } }], argument_chunk: 4, delay_ms: 80 } : { text: ["Found it."] },
    );
    const engine = await engine_of({ endpoint: server.endpoint, model: "fake-model", api_key_command: "print-key", context_size: 8192 });

    const events = await collect(engine.run(request_with(answered), new AbortController().signal));

    const writing = writing_of(events);
    expect(writing.length).toBeGreaterThanOrEqual(2);
    expect(writing[0]).toMatchObject({ id: "call_1_0", name: "search_entries" });
    // Neither the key nor the start of it, as it is being written, reaches the page.
    expect(JSON.stringify(writing)).not.toContain("made-up-");
    expect(writing.some((event) => event.arguments.includes("[hidden]"))).toBe(true);
    expect(events).toContainEqual({ type: "tool_call", id: "call_1_0", name: "search_entries", arguments: { query: "walls made-up-key-1234" } });
  });
});
