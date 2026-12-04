// The direct loop: one chat model works the whole conversation in a tool-calling loop, calling CODEX's tools through
// the request's `call`. Both bundled engines run on it; only how each reaches its model differs.

// ── Imports ──────────────────────────────────────────────────────────────────

import { ContextOverflow, PlainFailure, type PlainError } from "@x-tech-laboratories/x-app/endpoints";

import { message_with_volatile, summary_text, turns_with_volatile, type EngineEvent, type EngineRequest, type EngineTools, type SpecialistSet, type ToolDefinition, type ToolSet } from "./engine.ts";
import { calibrate, chars_per_token, default_chars_per_token, fit_request, framing_chars, least_ratio, refused, room_chars, tools_chars, type Fit } from "./fitting.ts";

// ── Chat models ──────────────────────────────────────────────────────────────

export interface ToolCall {
  id: string;
  name: string;
  // The arguments as the model wrote them, JSON text.
  arguments: string;
}

export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type FinishReason = "stop" | "length" | "tool_calls" | "repetition";

export interface ChatRequest {
  messages: ChatMessage[];
  // Left out on the last round, so the model has to answer.
  tools?: ToolDefinition[];
  max_tokens: number;
  signal?: AbortSignal;
  // Each piece of text as it streams in.
  on_text?: (text: string) => void;
  // Each piece of a reasoning model's thinking as it streams in, before its answer.
  on_reasoning?: (text: string) => void;
  // A tool call as it stands each time a piece of it streams in: its place among the reply's calls, the id and name the
  // model gave so far, and all its argument text so far.
  on_tool_call?: (call: ToolCallDraft) => void;
  // A JSON schema the reply must follow, for an engine whose steps answer in JSON, such as SmartHarness's decisions.
  json_schema?: Record<string, unknown>;
}

// A tool call still being written by the model.
export interface ToolCallDraft {
  index: number;
  id: string;
  name: string;
  arguments: string;
}

export interface ChatCompletion {
  content: string;
  tool_calls: ToolCall[];
  finish_reason: FinishReason;
  usage?: { input_tokens: number; output_tokens: number };
}

// One call to a model, such as Anthropic's Messages API or an OpenAI-compatible chat completion.
export interface ChatModel {
  complete(request: ChatRequest): Promise<ChatCompletion>;
}

export interface DirectOptions {
  // The model's window in tokens.
  window_size: number;
  // The longest reply asked for in one round; less when less is left.
  max_tokens: number;
  // Rounds of tool calls before the last, which has no tools.
  max_rounds: number;
  // Which tools the model is offered; automatic offers the full set only when it fits in under `full_share` of the window.
  tool_set?: ToolSet;
  // Whether each tool plugin's tools go to a specialist; automatic does so when they would not fit comfortably.
  specialists?: SpecialistSet;
  // Names the engine and model whose measured characters per token the estimate uses.
  calibration_key?: string;
  // Puts a failure the loop does not know in plain words.
  explain?: (error: unknown) => PlainError;
}

export const direct_defaults: DirectOptions = { window_size: 8192, max_tokens: 4096, max_rounds: 20 };

// The share of the window the full tool set and the instructions may take for automatic to offer it.
export const full_share = 0.5;

// The tools the model is offered for a tool set and window size; automatic offers the full set only when its
// definitions and the instructions take under `full_share` of the window, and the core set otherwise.
export function offered_tools(tools: EngineTools, tool_set: ToolSet = "auto", window_size: number = direct_defaults.window_size, instructions = "", ratio = default_chars_per_token): ToolDefinition[] {
  if (!tools.core || tool_set === "all") return tools.definitions;
  if (tool_set === "core") return tools.core;
  const full = Math.ceil((tools_chars(tools.definitions) + instructions.length) / ratio);
  return full < window_size * full_share ? tools.definitions : tools.core;
}

// The largest window automatic always hands work to specialists at, since a small model reads every prompt slowly.
export const small_window = 32_768;

// The run's tools with CODEX's own calls and each plugin's and app's tools behind their specialists' ask_ tools, or as
// they are: on always, off never, and automatic for a window of `small_window` or less, or when the full definitions
// of what the asks stand for and the instructions would take `full_share` of the window or more.
export function with_specialists(tools: EngineTools, specialists: SpecialistSet = "auto", window_size: number = direct_defaults.window_size, instructions = "", ratio = default_chars_per_token): EngineTools {
  const delegated = tools.specialists;
  if (!delegated || specialists === "off") return tools;
  if (specialists === "auto" && window_size > small_window && Math.ceil((tools_chars(delegated.delegated) + instructions.length) / ratio) < window_size * full_share) return tools;
  return { definitions: delegated.definitions, ...(delegated.core ? { core: delegated.core } : {}), call: tools.call };
}

// The tools the engine offers by its Specialists setting, and the instructions that go with them.
export function chosen_request(request: Pick<EngineRequest, "tools" | "instructions" | "instructions_with_specialists">, specialists: SpecialistSet = "auto", window_size: number = direct_defaults.window_size, ratio = default_chars_per_token): { tools: EngineTools; instructions: string } {
  const tools = with_specialists(request.tools, specialists, window_size, request.instructions, ratio);
  const instructions = tools !== request.tools && request.instructions_with_specialists ? request.instructions_with_specialists : request.instructions;
  return { tools, instructions };
}

// The messages a request starts with: the instructions, the summary as a system message of its own after them, so the
// instructions stay the same when the summary changes, and the turns, the volatile part with the newest message.
export function request_messages(request: Pick<EngineRequest, "summary" | "conversation" | "volatile">, instructions: string): ChatMessage[] {
  const summary = summary_text(request.summary);
  return [
    { role: "system", content: instructions },
    ...(summary ? [{ role: "system" as const, content: summary }] : []),
    ...turns_with_volatile(request.conversation, request.volatile).map((turn): ChatMessage => (turn.role === "user" ? { role: "user", content: turn.text } : { role: "assistant", content: turn.text })),
  ];
}

// The characters the summary and the turns may take on the direct loop: the window less the margin, the reply's
// reserve, the instructions and the tools it would offer, and the volatile part sent with the newest message.
export function history_room(request: Pick<EngineRequest, "tools" | "instructions" | "instructions_with_specialists" | "volatile">, options: DirectOptions = direct_defaults): number {
  const ratio = chars_per_token(options.calibration_key ?? "");
  const { tools: chosen, instructions } = chosen_request(request, options.specialists, options.window_size, ratio);
  const offered = offered_tools(chosen, options.tool_set, options.window_size, instructions, ratio);
  const volatile = message_with_volatile("", request.volatile).length;
  return room_chars({ window_size: options.window_size, max_tokens: options.max_tokens, chars_per_token: ratio }, instructions.length + framing_chars + volatile + tools_chars(offered));
}

// ── Arguments ────────────────────────────────────────────────────────────────

function parse_arguments(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text || "{}");
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// ── Streaming ────────────────────────────────────────────────────────────────

type Piece = { kind: "text" | "reasoning"; text: string } | { kind: "call"; call: ToolCallDraft };

// The text and thinking of one completion as they stream, then the completion itself.
async function* streamed(model: ChatModel, request: ChatRequest): AsyncGenerator<Piece, ChatCompletion> {
  const pieces: Piece[] = [];
  let wake: (() => void) | null = null;
  let finished = false;
  const nudge = () => {
    wake?.();
    wake = null;
  };
  const completion = model
    .complete({
      ...request,
      on_text: (text) => {
        pieces.push({ kind: "text", text });
        nudge();
      },
      on_reasoning: (text) => {
        pieces.push({ kind: "reasoning", text });
        nudge();
      },
      on_tool_call: (call) => {
        pieces.push({ kind: "call", call: { ...call } });
        nudge();
      },
    })
    .finally(() => {
      finished = true;
      nudge();
    });
  // Keeps a failure from being reported as unhandled before it is awaited below.
  completion.catch(() => undefined);
  while (true) {
    while (pieces.length > 0) yield pieces.shift()!;
    if (finished) break;
    await new Promise<void>((resolve) => (wake = resolve));
  }
  return completion;
}

// ── Calls being written ──────────────────────────────────────────────────────

// How often at most a call being written is told again, and how much of the end of its arguments is sent.
export const writing_interval_in_milliseconds = 250;
export const writing_tail_chars = 2000;

// The calls of one completion as the model writes them, told at most once per interval each: a call's first piece with
// a name at once, later ones when the interval has passed or `due` says the wait is over.
class CallsBeingWritten {
  // Each call by its place in the completion: the id it is told under, fixed when first told, and what waits to be told.
  private readonly calls = new Map<number, { id: string; draft: ToolCallDraft; told_at: number; waiting: boolean }>();
  private readonly id_for: (raw: string, index: number) => string;

  constructor(id_for: (raw: string, index: number) => string) {
    this.id_for = id_for;
  }

  // The event for this piece when it is to be told now.
  add(draft: ToolCallDraft, now = Date.now()): EngineEvent | null {
    const known = this.calls.get(draft.index);
    if (!known) {
      if (!draft.name) return null;
      const call = { id: this.id_for(draft.id, draft.index), draft, told_at: now, waiting: false };
      this.calls.set(draft.index, call);
      return writing_event(call.id, draft);
    }
    known.draft = draft;
    if (now - known.told_at < writing_interval_in_milliseconds) {
      known.waiting = true;
      return null;
    }
    known.told_at = now;
    known.waiting = false;
    return writing_event(known.id, draft);
  }

  // How long until a waiting call is due to be told; null when none waits.
  due_in(now = Date.now()): number | null {
    let soonest: number | null = null;
    for (const call of this.calls.values()) if (call.waiting) soonest = Math.min(soonest ?? Infinity, Math.max(0, call.told_at + writing_interval_in_milliseconds - now));
    return soonest;
  }

  // The events for the calls whose wait is over.
  due(now = Date.now()): EngineEvent[] {
    const events: EngineEvent[] = [];
    for (const call of this.calls.values()) {
      if (!call.waiting || now - call.told_at < writing_interval_in_milliseconds) continue;
      call.told_at = now;
      call.waiting = false;
      events.push(writing_event(call.id, call.draft));
    }
    return events;
  }

  // The calls told that will not arrive under the id they were told under, given the ids the finished calls have, in
  // order; every call told when none arrived. Forgets them all.
  dropped(finished: string[] = []): EngineEvent[] {
    const events: EngineEvent[] = [];
    for (const [index, call] of this.calls) if (finished[index] !== call.id) events.push({ type: "tool_call_dropped", id: call.id });
    this.calls.clear();
    return events;
  }
}

function writing_event(id: string, draft: ToolCallDraft): EngineEvent {
  return { type: "tool_call_writing", id, name: draft.name, arguments: draft.arguments.slice(-writing_tail_chars), length: draft.arguments.length };
}

// The next step of a stream, or null when `wait` milliseconds pass first; the step asked for stays asked.
async function next_within<T, R>(stream: AsyncGenerator<T, R>, asked: { next: Promise<IteratorResult<T, R>> | null }, wait: number | null): Promise<IteratorResult<T, R> | null> {
  if (asked.next === null) {
    asked.next = stream.next();
    // A step left asked when the reader stops early fails quietly.
    asked.next.catch(() => undefined);
  }
  if (wait === null) {
    const result = await asked.next;
    asked.next = null;
    return result;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), wait)));
  const result = await Promise.race([asked.next, timeout]);
  clearTimeout(timer);
  if (result !== null) asked.next = null;
  return result;
}

// ── Messages ─────────────────────────────────────────────────────────────────

export const stopped_message = "Stopped.";

const count = (value: number) => value.toLocaleString("en");

function too_small_message(window_size: number, fit: Extract<Fit, { fits: false }>, could_use_core: boolean): string {
  const core = could_use_core ? " Choosing the core tool set in the engine's settings also makes room." : "";
  return `This conversation does not fit the model's window of ${count(window_size)} tokens: CODEX's instructions and tools take about ${count(fit.fixed_tokens)} of them, and a reply needs at least ${count(fit.reply_floor)}. Raise the engine's window size under Settings → Assistant → Engine (and on the model's server), or start a new conversation.${core}`;
}

export const too_large_message = "The request was too large for the model's window, even after CODEX cut the conversation down. Raise the engine's window size under Settings → Assistant → Engine (and on the model's server), or start a new conversation.";

function cut_off_message(max_tokens: number, said: boolean, thought: boolean): string {
  if (!said && thought) return `The model spent its whole reply allowance of ${count(max_tokens)} tokens thinking, and wrote no answer. Ask again more simply, or raise the engine's window size to leave more room for replies.`;
  return `The reply was cut off at its limit of ${count(max_tokens)} tokens. Ask for a shorter answer, or raise the engine's window size to leave more room for replies.`;
}

function fit_notices(fit: Extract<Fit, { fits: true }>): [key: string, text: string][] {
  const notices: [string, string][] = [];
  if (fit.shortened_earlier) {
    const { messages, left_out } = fit.shortened_earlier;
    notices.push(["shortened_earlier", `${count(messages)} earlier message${messages === 1 ? " was" : "s were"} shortened in the middle, ${count(left_out)} characters in all, in what the model read, to fit its window.`]);
  }
  if (fit.left_out > 0) notices.push(["left_out", `The ${fit.left_out === 1 ? "oldest message was" : `${count(fit.left_out)} oldest messages were`} left out of what the model read, to fit its window.`]);
  if (fit.shortened) {
    notices.push(["shortened", `Your message was too long for this model's window, so ${count(fit.shortened.left_out)} of its ${count(fit.shortened.length)} characters, from the middle, were left out of what the model read. Your message is kept whole.`]);
  }
  return notices;
}

function plain_of(error: unknown, options: DirectOptions): PlainError {
  if (error instanceof PlainFailure) return { message: error.message, ...(error.detail ? { detail: error.detail } : {}) };
  if (error instanceof ContextOverflow) return { message: too_large_message, detail: error.message };
  if (options.explain) return options.explain(error);
  return { message: error instanceof Error ? error.message : String(error) };
}

// ── Running ──────────────────────────────────────────────────────────────────

// Works the conversation with one model and CODEX's tools, round by round, until the model answers without a tool.
export async function* run_direct(model: ChatModel, request: EngineRequest, signal: AbortSignal, options: DirectOptions = direct_defaults): AsyncGenerator<EngineEvent> {
  const key = options.calibration_key ?? "";
  let ratio = chars_per_token(key);
  const { tools: chosen, instructions } = chosen_request(request, options.specialists, options.window_size, ratio);
  const messages = request_messages(request, instructions);
  const tools = offered_tools(chosen, options.tool_set, options.window_size, instructions, ratio);
  const could_use_core = chosen.core !== undefined && tools !== chosen.core;
  const told = new Set<string>();
  // The call ids given so far, so a server that numbers each round's calls afresh still names every result apart.
  const call_ids = new Set<string>();
  // The id a call is given: the model's own, or its place, numbered on when an earlier round gave it already.
  const id_for = (raw: string, index: number) => {
    const given = raw || `call_${index}`;
    let id = given;
    for (let count = 2; call_ids.has(id); count += 1) id = `${given}_${count}`;
    return id;
  };
  const writing = new CallsBeingWritten(id_for);
  let said = "";
  // A background job or narrow harness step may allow fewer rounds or reply tokens than the engine's own limit.
  const max_rounds = Math.max(1, Math.min(options.max_rounds, request.limits?.max_rounds ?? options.max_rounds));
  const reply_cap = Math.max(128, Math.min(options.max_tokens, request.limits?.max_tokens ?? options.max_tokens));
  try {
    for (let round = 0; round < max_rounds; round += 1) {
      if (signal.aborted) throw new Error(stopped_message);
      const offered = round === max_rounds - 1 ? undefined : tools;
      let completion: ChatCompletion | undefined;
      let fit: Extract<Fit, { fits: true }> | undefined;
      let thought = false;
      let started = false;
      // A request the engine finds too large is fitted again once, with the estimate corrected.
      for (let attempt = 0; completion === undefined; attempt += 1) {
        const fitted = fit_request(messages, offered, { window_size: options.window_size, max_tokens: reply_cap, chars_per_token: ratio });
        if (!fitted.fits) throw new PlainFailure(too_small_message(options.window_size, fitted, could_use_core));
        fit = fitted;
        for (const [notice, text] of fit_notices(fitted)) {
          if (told.has(notice)) continue;
          told.add(notice);
          yield { type: "notice", text };
        }
        const stream = streamed(model, { messages: fitted.messages, tools: offered, max_tokens: fitted.max_tokens, signal });
        const asked: { next: Promise<IteratorResult<Piece, ChatCompletion>> | null } = { next: null };
        try {
          let next = await stream.next();
          while (!next.done) {
            if (next.value.kind === "call") {
              const event = writing.add(next.value.call);
              if (event) yield event;
            } else if (next.value.kind === "reasoning") {
              thought = true;
              yield { type: "reasoning", text: next.value.text };
            } else {
              // Text from a later round starts a paragraph of its own.
              const text = !started && said ? `\n\n${next.value.text}` : next.value.text;
              started = true;
              said += text;
              yield { type: "text", text };
            }
            // A call waiting to be told again is told once its interval passes, even while the stream is quiet.
            let step = await next_within(stream, asked, writing.due_in());
            while (step === null) {
              for (const event of writing.due()) yield event;
              step = await next_within(stream, asked, writing.due_in());
            }
            next = step;
          }
          completion = next.value;
        } catch (error) {
          if (!(error instanceof ContextOverflow) || attempt > 0 || started || signal.aborted) throw error;
          refused(key, fitted.prompt_chars, error.prompt_tokens);
          const measured = error.prompt_tokens ? (fitted.prompt_chars / error.prompt_tokens) * 0.9 : ratio * 0.75;
          ratio = Math.max(least_ratio, Math.min(key ? chars_per_token(key) : ratio, measured));
        }
      }
      // A client may end its stream quietly when stopped, which is no answer.
      if (signal.aborted) throw new Error(stopped_message);
      if (completion.usage) {
        yield { type: "usage", ...completion.usage };
        if (key) {
          calibrate(key, fit!.prompt_chars, completion.usage.input_tokens);
          ratio = chars_per_token(key);
        }
      }
      if (completion.finish_reason === "repetition") throw new PlainFailure("The model kept repeating itself, so it was stopped.");
      if (completion.tool_calls.length === 0) {
        for (const event of writing.dropped()) yield event;
        if (completion.finish_reason === "length") throw new PlainFailure(cut_off_message(fit!.max_tokens, started, thought));
        if (!said.trim()) throw new PlainFailure("The model returned an empty answer.");
        yield { type: "done", text: said.trim() };
        return;
      }
      const calls = completion.tool_calls.map((call, index) => {
        const id = id_for(call.id, index);
        call_ids.add(id);
        return { ...call, id };
      });
      for (const event of writing.dropped(calls.map((call) => call.id))) yield event;
      messages.push({ role: "assistant", content: completion.content, tool_calls: calls });
      for (const call of calls) {
        if (signal.aborted) throw new Error(stopped_message);
        const given = parse_arguments(call.arguments);
        yield { type: "tool_call", id: call.id, name: call.name, arguments: given ?? {} };
        const outcome = given === null ? { result: "Tool error: arguments must be a JSON object.", is_error: true } : await request.tools.call(call.name, given, call.id);
        yield { type: "tool_result", id: call.id, result: outcome.result, is_error: outcome.is_error };
        messages.push({ role: "tool", tool_call_id: call.id, content: outcome.result });
      }
    }
    throw new PlainFailure(`The model was still calling tools after ${max_rounds} rounds.`);
  } catch (error) {
    for (const event of writing.dropped()) yield event;
    if (signal.aborted) yield { type: "error", message: stopped_message };
    else yield { type: "error", ...plain_of(error, options) };
  }
}
