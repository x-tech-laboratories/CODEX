// What an engine is: a plugin that answers a conversation, given CODEX's instructions and CODEX's tools, and streams
// events back. It never reaches the store, MCP or the settings itself: every tool call goes through the `call` CODEX
// hands it, so the action policy and the record of what changed are CODEX's, for every engine.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { JsonSchema } from "@x-tech-laboratories/x-app/api_spec";
import type { ModelListing } from "@x-tech-laboratories/x-app/endpoint_models";

import { fill, prompts } from "../prompts/prompts.ts";

// ── Request ──────────────────────────────────────────────────────────────────

// One turn of the conversation so far; tool calls stay with CODEX and are not replayed.
export interface EngineTurn {
  role: "user" | "assistant";
  text: string;
}

// A tool CODEX offers: one of its own calls, described by its api spec.
export interface ToolDefinition {
  name: string;
  description: string;
  // The arguments as one JSON object.
  parameters: JsonSchema;
}

// What a tool call gave back, as text for the model; an error is a refusal, a failure or a change left for approval.
export interface ToolOutcome {
  result: string;
  is_error: boolean;
}

export interface EngineTools {
  definitions: ToolDefinition[];
  // The smaller set for a model with a small window: the reads and the most-used changes, briefly described.
  core?: ToolDefinition[];
  // The engine's own id for the call, when it has one, names its result for read_tool_result.
  call(name: string, args: Record<string, unknown>, call_id?: string): Promise<ToolOutcome>;
  // About how many characters a specialist's call takes before its brief, its instructions and the tools an engine of
  // this window size offers it, for a plan to size its steps; set where the tools have specialists.
  fixed_chars?(ask_name: string, window_size: number): number;
  // The same tools with each part of CODEX's own calls, each tool plugin's tools and each source app's reads behind one
  // ask_ tool of its specialist; `delegated` is the full definitions they stand for, which the Automatic rule weighs.
  specialists?: { definitions: ToolDefinition[]; core?: ToolDefinition[]; delegated: ToolDefinition[] };
}

export interface EngineRequest {
  // Who the engine is, the open context and the rules, written by CODEX; the same from message to message, so a model
  // that keeps the prompt it read before reads it again from its cache.
  instructions: string;
  // The same for when the engine offers the specialists view, saying less of the tools that are then the specialists'.
  instructions_with_specialists?: string;
  // The rolling summary of the earlier turns folded out of `conversation`, sent after the instructions; empty or left
  // out when none were folded.
  summary?: string;
  // Oldest first, ending with the user's new message.
  conversation: EngineTurn[];
  // What changes from message to message, such as today's date, the mood, the task list and the blueprints recalled,
  // sent with the user's new message so everything before it stays as it was; empty or left out for none.
  volatile?: string;
  tools: EngineTools;
  // Set for a background job or narrow harness step: caps rounds and/or reply tokens for this request.
  limits?: { max_rounds?: number; max_tokens?: number };
}

// The rolling summary as the engine reads it, after the instructions; empty when there is none.
export function summary_text(summary: string | undefined): string {
  return summary?.trim() ? fill(prompts.conversation.summary, { summary: summary.trim() }) : "";
}

// The user's new message with what holds for it alone put before it, both labelled, so a small model cannot take
// CODEX's notes for the user's words; the message as it is when there is none.
export function message_with_volatile(message: string, volatile: string | undefined): string {
  if (!volatile?.trim()) return message;
  const words = prompts.conversation;
  // A message replayed with what happened since the last answer is labelled already.
  const labelled = !message ? "" : message.startsWith(words.note_mark) ? `\n\n${message}` : fill(words.user_wrote, { message });
  return fill(words.with_volatile, { heading: words.volatile_heading, volatile: volatile.trim(), end: words.volatile_end, message: labelled });
}

// The turns with the volatile part put into the last one, the user's new message.
export function turns_with_volatile(conversation: EngineTurn[], volatile: string | undefined): EngineTurn[] {
  const last = conversation.at(-1);
  if (!volatile?.trim() || !last || last.role !== "user") return conversation;
  return [...conversation.slice(0, -1), { ...last, text: message_with_volatile(last.text, volatile) }];
}

// ── Events ───────────────────────────────────────────────────────────────────

export type EngineEvent =
  | { type: "text"; text: string }
  // What a reasoning model thinks as it answers; shown while it streams, kept with the reply unless the user turns that off, never sent back.
  | { type: "reasoning"; text: string }
  // Something the user should know about this reply, such as their message being shortened to fit the model.
  | { type: "notice"; text: string }
  // A tool call the model is still writing: its id, its name once known and the last of its argument text so far, with
  // that text's whole length; shown while it streams, never kept or sent back. The finished `tool_call` with the same
  // id, or a `tool_call_dropped`, ends it.
  | { type: "tool_call_writing"; id: string; name: string; arguments: string; length: number }
  // A call announced as being written that will not arrive under that id, such as when the stream failed.
  | { type: "tool_call_dropped"; id: string }
  | { type: "tool_call"; id: string; name: string; arguments: Record<string, unknown> }
  | { type: "tool_result"; id: string; result: string; is_error: boolean }
  | { type: "usage"; input_tokens: number; output_tokens: number }
  | { type: "done"; text: string }
  // A plain message saying what happened and what to do, and the raw detail behind it when there is one.
  | { type: "error"; message: string; detail?: string };

// ── Models ───────────────────────────────────────────────────────────────────

// A model's load state and an endpoint's list of models, as X-App reads them.
export type { EndpointModel, ModelListing, ModelState } from "@x-tech-laboratories/x-app/endpoint_models";

// ── Engine ───────────────────────────────────────────────────────────────────

export interface Engine {
  label: string;
  // The model it answers with now, from its plugin's settings, such as "claude-opus-5-5".
  model(): string;
  // True when its model answers on this machine or the user's own network, from its settings now; an engine that
  // leaves this out is hosted, and is never sent items from a source not marked for hosted engines.
  is_local?(): boolean;
  // How many tokens its model reads at once, from its settings now; an engine that leaves this out is not sized.
  window_tokens?(): number;
  // How many calls may run at once, from its settings now; an engine that leaves this out answers one at a time, as a
  // model on this computer behind one lock does.
  concurrent_calls?(): number;
  // True when this engine runs its own top-level task loop (e.g. SmartHarness or a raw test fixture), so CODEX's step harness does not wrap it.
  manages_loop?: boolean;
  // The models its endpoint offers, asked with its own key; an engine that leaves this out lists none.
  list_models?(signal: AbortSignal): Promise<ModelListing>;
  // Ends with one done or error event; stops soon after the signal aborts.
  run(request: EngineRequest, signal: AbortSignal): AsyncIterable<EngineEvent>;
  // The characters the summary and the turns of this request may take, by the engine's own estimate, once its
  // instructions, tools, the new message's volatile part and a reply are counted; an engine that leaves this out is
  // never asked to fold its history.
  history_room?(request: EngineRequest): number;
}

// Whether an engine is hosted: every engine is, unless it says it is local.
export function is_hosted(engine: Pick<Engine, "is_local">): boolean {
  return engine.is_local?.() !== true;
}

// Which tools an engine offers its model: the core set below a window size, every tool above it, or one set always.
export type ToolSet = "auto" | "core" | "all";

// Whether an engine hands each tool plugin's tools to a specialist: when they would not fit comfortably, always or never.
export type SpecialistSet = "auto" | "on" | "off";

// The setting naming the engine that answers, by the id its plugin provides it under; empty for none.
export const engine_setting = "engine";
