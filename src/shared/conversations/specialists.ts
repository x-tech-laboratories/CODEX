// Specialists: each part of CODEX's own calls, each tool plugin, an MCP server among them, and each source app's
// collector offered to the engine as one ask_ tool instead of its tools. Asking runs the same engine afresh with only
// that part's calls, that plugin's tools, or the read calls of that collector with its id bound and the tools of the MCP
// server linked to it, the user's own message pinned and the request; its final text is the answer. The tools it is given go through the run's one wrapper, so
// every safeguard holds inside. Each is told how its part or app works: CODEX's own words, or the plugin's or server's
// guidance and then the user's.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { Engine, EngineEvent, EngineRequest, EngineTools } from "../engines/engine.ts";
import type { ToolCallRecord } from "./model.ts";
import { type SpecialistGroup, specialist_brief, specialist_instructions } from "./specialist_groups.ts";

// ── Limits ───────────────────────────────────────────────────────────────────

// The most model rounds and plugin tool calls one specialist's run takes.
export const specialist_limits = { max_rounds: 8, max_tool_calls: 12 };

// The most tool names an ask_ tool's description lists.
export const listed_tool_names = 30;

// The most of one plugin's guidance, each part, the run asking its specialist is told.
export const shortened_guidance = 300;

// ── Running ──────────────────────────────────────────────────────────────────

// Where a specialist's calls are kept: the ask call's own nested calls, and a way to tell open pages they changed.
export interface Nest {
  calls: ToolCallRecord[];
  // Optional lookup from the engine's call id to its recorded nested call, so parallel same-name calls never cross-wire.
  call_by_event?: (event_id: string) => ToolCallRecord | undefined;
  // Adds a piece of the specialist's thinking after the calls made so far, kept and heard by open pages as it streams.
  thought(text: string): void;
  // Tells open pages a piece of the specialist's text, which is never kept.
  wrote(text: string): void;
  // Tells open pages a call the specialist is writing, by the id its engine gave, which is never kept.
  writing?(draft: Omit<Extract<EngineEvent, { type: "tool_call_writing" }>, "type">): void;
  // Tells open pages the call being written under this id is finished or will not come.
  written?(id: string): void;
  changed(): void;
}

// How often at most a specialist's streamed thinking and text reach open pages.
export const specialist_stream_interval_in_milliseconds = 200;

// One stretch of a specialist's stream waiting to be sent: its thinking or its text, after how many of its calls.
export interface StreamPiece {
  kind: "reasoning" | "text";
  text: string;
  calls_before: number;
}

// Gathers streamed pieces and sends them in order, joined while of one kind and place, at most once per interval; flush sends what waits now.
export function stream_throttle(send: (piece: StreamPiece) => void, interval_in_milliseconds = specialist_stream_interval_in_milliseconds): { add: (piece: StreamPiece) => void; flush: () => void } {
  let waiting: StreamPiece[] = [];
  let last_sent = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const pieces = waiting;
    waiting = [];
    if (pieces.length > 0) last_sent = Date.now();
    for (const piece of pieces) send(piece);
  };
  const add = (piece: StreamPiece) => {
    if (!piece.text) return;
    const last = waiting.at(-1);
    if (last && last.kind === piece.kind && last.calls_before === piece.calls_before) last.text += piece.text;
    else waiting.push({ ...piece });
    const wait = last_sent + interval_in_milliseconds - Date.now();
    if (wait <= 0) flush();
    else timer ??= setTimeout(flush, wait);
  };
  return { add, flush };
}

// What the run lends its specialists: the engine, the user's words, the limits, and where usage and calls go.
export interface SpecialistHost {
  engine: Engine;
  user_message: string;
  max_rounds?: number;
  max_tool_calls?: number;
  // Adds a specialist's model round to the run's own count.
  on_usage?: (input_tokens: number, output_tokens: number) => void;
  // The ask call being made under this name (and id, when given) for the specialist with this label, whose nested calls the specialist's go under.
  nest?: (ask_name: string, label: string, call_id?: string) => Nest | null;
}

// Keeps what the policy made of a specialist's call with the call announced under that id or name; gives back its id.
export function note_nested(nest: Nest, name: string, record: Pick<ToolCallRecord, "outcome" | "applied_by" | "proposal_id" | "undo">, call_id?: string): string {
  const call = (call_id ? nest.call_by_event?.(call_id) : undefined) ?? nest.calls.find((each) => each.name === name && each.outcome === "pending");
  if (call) {
    Object.assign(call, record);
    nest.changed();
    return call.id;
  }
  const id = `specialist_codex_${nest.calls.length + 1}`;
  nest.calls.push({ id, name, arguments: {}, result: "", is_error: false, ...record });
  nest.changed();
  return id;
}

// Runs one specialist on the engine to its end, keeping its calls in the nest; gives its final text or why it failed.
export async function run_specialist(host: SpecialistHost, request: EngineRequest, signal: AbortSignal, nest: Nest): Promise<{ text: string; error: string; rounds: number }> {
  let text = "";
  let rounds = 0;
  let error = "";
  let final: string | null = null;
  // Each call the engine announced, by the id it gave, which may repeat an id of the run's own.
  const by_event = new Map<string, ToolCallRecord>();
  nest.call_by_event = (event_id) => by_event.get(event_id);
  try {
    for await (const event of host.engine.run(request, signal)) {
      if (signal.aborted) break;
      if (event.type === "text") {
        text += event.text;
        nest.wrote(event.text);
      } else if (event.type === "reasoning") nest.thought(event.text);
      else if (event.type === "tool_call_writing") nest.writing?.(event);
      else if (event.type === "tool_call_dropped") nest.written?.(event.id);
      else if (event.type === "tool_call") {
        nest.written?.(event.id);
        const call: ToolCallRecord = { id: `specialist_${nest.calls.length + 1}`, name: event.name, arguments: event.arguments, result: "", is_error: false, outcome: "pending" };
        nest.calls.push(call);
        by_event.set(event.id, call);
        nest.changed();
      } else if (event.type === "tool_result") {
        const call = by_event.get(event.id);
        if (!call) continue;
        Object.assign(call, { result: event.result, is_error: event.is_error });
        if (call.outcome === "pending") call.outcome = event.is_error ? "failed" : "ran";
        nest.changed();
      } else if (event.type === "usage") {
        rounds += 1;
        host.on_usage?.(event.input_tokens, event.output_tokens);
      }
      else if (event.type === "done") {
        final = event.text;
        break;
      } else if (event.type === "error") {
        error = event.message;
        break;
      }
    }
  } catch (thrown) {
    error = thrown instanceof Error ? thrown.message : String(thrown);
  }
  if (signal.aborted) error = "Stopped.";
  else if (final === null && !error) error = "It stopped without an answer.";
  for (const call of nest.calls) if (call.outcome === "pending") call.outcome = "failed";
  nest.changed();
  return { text: (final ?? text).trim(), error, rounds };
}

// The request a specialist's engine is given: its instructions, with the conversation's working memory and how to keep it
// when it keeps it, the brief, and only its plugin's tools or app's calls.
export function specialist_request(group: SpecialistGroup, host: SpecialistHost, request: string, tools: EngineTools, tools_part: string, list_part = "", alone = false): EngineRequest {
  const instructions = specialist_instructions(group, tools_part, { max_rounds: host.max_rounds ?? specialist_limits.max_rounds, max_tool_calls: host.max_tool_calls ?? specialist_limits.max_tool_calls });
  return {
    instructions: list_part ? `${instructions}\n\n${list_part}` : instructions,
    // A plan's step is given its brief alone, which names everything it needs; the loop's ask pins the user's words.
    conversation: [{ role: "user", text: alone ? request : specialist_brief(host.user_message, request) }],
    tools,
    limits: { max_rounds: host.max_rounds ?? specialist_limits.max_rounds },
  };
}
