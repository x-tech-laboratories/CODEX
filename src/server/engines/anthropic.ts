// A Claude model through Anthropic's Messages API, using the official SDK, as a chat model for the direct loop.

// ── Imports ──────────────────────────────────────────────────────────────────

import Anthropic from "@anthropic-ai/sdk";
import { overflow_of } from "@x-tech-laboratories/x-app/endpoints";
import { repetition_watch } from "@x-tech-laboratories/x-app/repetition";

import type { ChatCompletion, ChatMessage, ChatModel, ChatRequest, ToolCall, ToolCallDraft } from "../../shared/engines/direct.ts";

// ── Conversions ──────────────────────────────────────────────────────────────

export class ModelRefused extends Error {
  constructor(category: string | null) {
    super(`The model declined the request${category ? ` (${category})` : ""}.`);
    this.name = "ModelRefused";
  }
}

function tool_input(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

// A cache breakpoint: the prompt up to it is kept by the API for a few minutes, so the next request sharing it reads it
// from the cache.
const cached: Anthropic.CacheControlEphemeral = { type: "ephemeral" };

// The message with a cache breakpoint on its last block, its text turned into a block when it is plain text.
function with_breakpoint(message: Anthropic.MessageParam): Anthropic.MessageParam {
  if (typeof message.content === "string") return { ...message, content: [{ type: "text", text: message.content, cache_control: cached }] };
  const blocks = [...message.content];
  const last = blocks.at(-1);
  if (!last || last.type === "thinking" || last.type === "redacted_thinking") return message;
  blocks[blocks.length - 1] = { ...last, cache_control: cached } as Anthropic.ContentBlockParam;
  return { ...message, content: blocks } as Anthropic.MessageParam;
}

// System messages become the system prompt, one block each; tool results answer the call before them, grouped in one
// user turn. Cache breakpoints go after the first system block (the instructions, with the tools before them), after
// the last (the summary, when there is one), before the user's newest message and on the last message, so each round
// and each later turn reads what it shares with the one before from the cache: four, the most the API takes.
export function anthropic_messages(messages: ChatMessage[]): { system: Anthropic.TextBlockParam[]; messages: Anthropic.MessageParam[] } {
  const system: Anthropic.TextBlockParam[] = [];
  const converted: Anthropic.MessageParam[] = [];
  // Where the user's newest message of their own, not a tool result, sits among the converted messages.
  let newest_user = -1;
  for (const message of messages) {
    if (message.role === "system") {
      if (message.content) system.push({ type: "text", text: message.content });
    } else if (message.role === "user") {
      newest_user = converted.length;
      converted.push({ role: "user", content: message.content });
    } else if (message.role === "assistant") {
      const content: Anthropic.ContentBlockParam[] = [];
      if (message.content) content.push({ type: "text", text: message.content });
      for (const call of message.tool_calls ?? []) content.push({ type: "tool_use", id: call.id, name: call.name, input: tool_input(call.arguments) });
      // An empty turn is left out, since the API refuses one.
      if (content.length > 0) converted.push({ role: "assistant", content });
    } else {
      const result: Anthropic.ToolResultBlockParam = { type: "tool_result", tool_use_id: message.tool_call_id, content: message.content };
      const previous = converted.at(-1);
      if (previous?.role === "user" && Array.isArray(previous.content) && previous.content.every((block) => block.type === "tool_result")) previous.content.push(result);
      else converted.push({ role: "user", content: [result] });
    }
  }
  for (const at of new Set([0, system.length - 1])) if (system[at]) system[at] = { ...system[at], cache_control: cached };
  for (const at of new Set([newest_user - 1, converted.length - 1])) if (at >= 0 && converted[at]) converted[at] = with_breakpoint(converted[at]);
  return { system, messages: converted };
}

// The request body; never a temperature, which the newer models refuse.
export function anthropic_request(model: string, request: ChatRequest): Anthropic.MessageStreamParams {
  const { system, messages } = anthropic_messages(request.messages);
  const body: Anthropic.MessageStreamParams = { model, max_tokens: request.max_tokens, messages };
  if (system.length > 0) body.system = system;
  if (request.tools?.length) {
    body.tools = request.tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: { ...tool.parameters, type: "object" } }));
    body.tool_choice = { type: "auto" };
  }
  return body;
}

// The prompt's whole size in tokens: what was read fresh, written to the cache and read from it, since a request that
// read most of its prompt from the cache reports only the rest as its input.
export function prompt_tokens(usage: Pick<Anthropic.Usage, "input_tokens"> & Partial<Pick<Anthropic.Usage, "cache_creation_input_tokens" | "cache_read_input_tokens">>): number {
  return usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
}

// ── Model ────────────────────────────────────────────────────────────────────

export interface AnthropicModelOptions {
  model: string;
  api_key: string;
  // A client to use instead of the SDK's own, for tests.
  client?: Pick<Anthropic, "messages">;
}

export class AnthropicModel implements ChatModel {
  private readonly client: Pick<Anthropic, "messages">;
  private readonly options: AnthropicModelOptions;

  constructor(options: AnthropicModelOptions) {
    this.options = options;
    // Without a key of its own the client finds one the usual way, such as ANTHROPIC_API_KEY.
    this.client = options.client ?? new Anthropic({ apiKey: options.api_key || undefined });
  }

  async complete(request: ChatRequest): Promise<ChatCompletion> {
    const stream = this.client.messages.stream(anthropic_request(this.options.model, request), { signal: request.signal });
    const repeating = repetition_watch();
    let content = "";
    // The tool calls being written, by their content block's index, numbered in the order they began.
    const writing = new Map<number, ToolCallDraft>();
    try {
      for await (const event of stream) {
        if (event.type === "content_block_start" && event.content_block.type === "tool_use") {
          const draft = { index: writing.size, id: event.content_block.id, name: event.content_block.name, arguments: "" };
          writing.set(event.index, draft);
          request.on_tool_call?.({ ...draft });
          continue;
        }
        if (event.type === "content_block_delta" && event.delta.type === "input_json_delta") {
          const draft = writing.get(event.index);
          if (!draft) continue;
          draft.arguments += event.delta.partial_json;
          request.on_tool_call?.({ ...draft });
          continue;
        }
        if (event.type !== "content_block_delta" || event.delta.type !== "text_delta") continue;
        content += event.delta.text;
        request.on_text?.(event.delta.text);
        if (repeating(content)) {
          stream.abort();
          return { content, tool_calls: [], finish_reason: "repetition" };
        }
      }
    } catch (error) {
      stream.abort();
      throw overflow_of(error) ?? error;
    }
    const message = await stream.finalMessage();
    if (message.stop_reason === "refusal") throw new ModelRefused(message.stop_details?.category ?? null);
    const tool_calls: ToolCall[] = message.content
      .filter((block): block is Anthropic.ToolUseBlock => block.type === "tool_use")
      .map((block) => ({ id: block.id, name: block.name, arguments: JSON.stringify(block.input) }));
    const text = message.content
      .filter((block): block is Anthropic.TextBlock => block.type === "text")
      .map((block) => block.text)
      .join("");
    return {
      content: text,
      tool_calls,
      finish_reason: message.stop_reason === "max_tokens" ? "length" : tool_calls.length > 0 ? "tool_calls" : "stop",
      ...(message.usage ? { usage: { input_tokens: prompt_tokens(message.usage), output_tokens: message.usage.output_tokens } } : {}),
    };
  }
}
