// The conversation the pane shows: what the store keeps, with the reply being written laid over it as its events
// arrive, and the end of each reply, for the mascot's moment. A new conversation not yet sent to has nothing to load.

// ── Imports ──────────────────────────────────────────────────────────────────

import { useEffect, useRef, useState } from "react";
import type { Resource } from "@x-tech-laboratories/x-app/web/react/states";

import { add_thinking, type Conversation, type ConversationEvent, type RunState, type ThinkingPiece, type ToolCallWriting } from "../../shared/conversations/model.ts";
import { on_conversation, use_data } from "../api.ts";

// ── Runs ─────────────────────────────────────────────────────────────────────

// A specialist being asked, as the page heard it: who, since when, and its text so far, each stretch placed among its calls.
export interface LiveSpecialist {
  label: string;
  started_at: number;
  text: ThinkingPiece[];
  // The calls it is writing now, shown until each is finished.
  writing: ToolCallWriting[];
}

// A reply as far as the events have brought it; finished once its end is heard, until the kept message replaces it.
export interface LiveRun extends RunState {
  finished: boolean;
  // The specialists asked in it, by the ask call's id; shown only while the reply is written.
  specialists: Record<string, LiveSpecialist>;
  // The calls the model is writing now, shown in place of the finished call until it arrives; never kept.
  writing: ToolCallWriting[];
}

function empty_run(run_id: string, engine = "", model = "", started_at = ""): LiveRun {
  return { run_id, engine, model, started_at, text: "", thinking: [], tool_calls: [], notices: [], finished: false, specialists: {}, writing: [] };
}

// A reply the store gave, for the events to carry on from.
export function live_from(run: RunState): LiveRun {
  return { ...run, finished: false, specialists: {}, writing: [] };
}

// The reply after one event about the specialist asked through one of its calls.
type SpecialistEvent = Extract<ConversationEvent, { type: "specialist_started" | "specialist_reasoning" | "specialist_text" }>;

function next_specialist(run: LiveRun, event: SpecialistEvent): LiveRun {
  const specialist = run.specialists[event.call_id] ?? { label: "", started_at: Date.now(), text: [], writing: [] };
  if (event.type === "specialist_started") return { ...run, specialists: { ...run.specialists, [event.call_id]: { ...specialist, label: event.label, started_at: Date.now() } } };
  if (event.type === "specialist_text") return { ...run, specialists: { ...run.specialists, [event.call_id]: { ...specialist, text: add_thinking(specialist.text, event.text, 0, event.calls_before) } } };
  // Its thinking goes where the run keeps it, so the call the run sends next replaces it with the same.
  const tool_calls = run.tool_calls.map((call) => (call.id === event.call_id ? { ...call, thinking: add_thinking(call.thinking ?? [], event.text, 0, event.calls_before) } : call));
  return { ...run, tool_calls };
}

// The calls being written with this one put in its place, or added after them.
function with_writing(writing: ToolCallWriting[], call: ToolCallWriting): ToolCallWriting[] {
  return writing.some((each) => each.call_id === call.call_id) ? writing.map((each) => (each.call_id === call.call_id ? call : each)) : [...writing, call];
}

// The reply after a call being written changed, or was finished or dropped: the run's own, or a specialist's under its ask.
function next_writing(run: LiveRun, ask_id: string | undefined, change: (writing: ToolCallWriting[]) => ToolCallWriting[]): LiveRun {
  if (ask_id === undefined) return { ...run, writing: change(run.writing) };
  const specialist = run.specialists[ask_id] ?? { label: "", started_at: Date.now(), text: [], writing: [] };
  return { ...run, specialists: { ...run.specialists, [ask_id]: { ...specialist, writing: change(specialist.writing) } } };
}

// The reply after one event; events for another run start it afresh. Each stretch of thinking is placed where the reply
// stood, as the store places it.
export function next_run(run: LiveRun | null, event: ConversationEvent): LiveRun | null {
  if (event.type === "started") return empty_run(event.run_id, event.engine, event.model, new Date().toISOString());
  const current = run && run.run_id === event.run_id ? run : empty_run(event.run_id);
  if (event.type === "text") return { ...current, text: current.text + event.text };
  if (event.type === "reasoning") return { ...current, thinking: add_thinking(current.thinking, event.text, current.text.length, current.tool_calls.length) };
  if (event.type === "notice") return { ...current, notices: [...current.notices, event.text] };
  if (event.type === "tool_call_writing") {
    const { conversation_id: _conversation, run_id: _run, type: _type, ...call } = event;
    return next_writing(current, event.ask_id, (writing) => with_writing(writing, call));
  }
  if (event.type === "tool_call_dropped") return next_writing(current, event.ask_id, (writing) => writing.filter((each) => each.call_id !== event.call_id));
  // The finished call takes the place of the one being written under its id.
  if (event.type === "tool_call") return { ...current, tool_calls: [...current.tool_calls, event.call], writing: current.writing.filter((each) => each.call_id !== event.call.id) };
  if (event.type === "tool_result") return { ...current, tool_calls: current.tool_calls.map((call) => (call.id === event.call.id ? event.call : call)) };
  if (event.type === "specialist_started" || event.type === "specialist_reasoning" || event.type === "specialist_text") return next_specialist(current, event);
  if (event.type === "navigate") return { ...current, opened_page: event.target };
  // Whatever was still being written goes with the reply's end, however it ended.
  const specialists = Object.fromEntries(Object.entries(current.specialists).map(([id, specialist]) => [id, { ...specialist, writing: [] }]));
  return { ...current, finished: true, writing: [], specialists };
}

export interface OpenConversation {
  conversation: Resource<Conversation | null>;
  // The reply being written, from the events or, for a page opened mid-reply, from the store.
  run: LiveRun | null;
  // Bumped as each reply ends, with how it ended.
  ended: { error: string; key: number; run_id: string } | null;
}

export function use_conversation(id: string | null): OpenConversation {
  const conversation = use_data((api) => (id ? api.get_conversation(id) : Promise.resolve(null)), [id]);
  const [live, set_live] = useState<LiveRun | null>(null);
  const [ended, set_ended] = useState<OpenConversation["ended"]>(null);
  const ends = useRef(0);
  // A page opened mid-reply carries on from what the store said of it.
  const stored_run = useRef<RunState | null>(null);
  stored_run.current = conversation.data?.run ?? null;

  useEffect(() => {
    set_live(null);
    return on_conversation((event) => {
      if (event.conversation_id !== id) return;
      set_live((run) => next_run(run ?? (stored_run.current ? live_from(stored_run.current) : null), event));
      if (event.type === "finished") set_ended({ error: event.error, key: (ends.current += 1), run_id: event.run_id });
    });
  }, [id]);

  // A finished reply gives way once the conversation is loaded again with its message kept.
  const loaded = conversation.data;
  useEffect(() => {
    if (loaded && loaded.run === null) set_live((run) => (run?.finished ? null : run));
  }, [loaded]);

  const stored = loaded?.run ? live_from(loaded.run) : null;
  const run = live && !(stored && stored.run_id !== live.run_id) ? live : stored;
  return { conversation, run, ended };
}
