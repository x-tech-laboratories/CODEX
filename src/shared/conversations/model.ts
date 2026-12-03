// The shapes the conversations store hands the page and other programs, and the events a run streams to open pages.
// The page imports only these types.

// ── Imports ──────────────────────────────────────────────────────────────────

import { item_link } from "@x-tech-laboratories/x-app/items";

import type { Proposal } from "../policy/model.ts";
import type { TaskStatus, WorkingMemory } from "./working_memory.ts";

// ── Messages ─────────────────────────────────────────────────────────────────

// What became of a tool call: run, left for the user's approval, refused by the policy, rejected by the user, or failed.
export type ToolCallOutcome = "pending" | "ran" | "proposed" | "refused" | "rejected" | "failed";

// What made a change that was applied: the engine at the auto level, or the user approving a proposal.
export type AppliedBy = "engine_auto" | "user_approval";

export interface ToolCallRecord {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  // The text the engine was given back.
  result: string;
  is_error: boolean;
  outcome: ToolCallOutcome;
  // Set on a change that was applied.
  applied_by?: AppliedBy;
  // Set on a change left for approval.
  proposal_id?: string;
  // Set on a change that was applied: what undoing it would put back.
  undo?: ChangeUndo;
  // How far into the reply's text the call was made, in characters; left out on calls kept before it was recorded,
  // which show before the text.
  text_at?: number;
  // Set on an ask_ tool's call: the calls its specialist made, in order.
  calls?: ToolCallRecord[];
  // Set on an ask_ tool's call: what its specialist's model thought, each piece placed among its calls.
  thinking?: ThinkingPiece[];
}

// One stretch of a reasoning model's thinking, placed where it happened: how far into the reply's text, in characters,
// and after how many of its tool calls.
export interface ThinkingPiece {
  text: string;
  text_at: number;
  calls_before: number;
}

// The thinking after one more streamed piece: added to the last stretch while nothing was written or called since,
// else a new stretch where the reply stands now.
export function add_thinking(thinking: ThinkingPiece[], text: string, text_at: number, calls_before: number): ThinkingPiece[] {
  const last = thinking.at(-1);
  if (last && last.text_at === text_at && last.calls_before === calls_before) return [...thinking.slice(0, -1), { ...last, text: last.text + text }];
  return [...thinking, { text, text_at, calls_before }];
}

// A reply as it reads: its text cut where each call was made and each stretch of thinking happened, each between the
// text before it and after it.
export type ReplyPart = { text: string } | { call: ToolCallRecord } | { thinking: string };

export function reply_parts(text: string, calls: ToolCallRecord[], thinking: ThinkingPiece[] = []): ReplyPart[] {
  const clamp = (at: number | undefined) => Math.max(0, Math.min(text.length, at ?? 0));
  // A stretch of thinking goes before the call made after it, so ties sort by calls made, then thinking first.
  const placed = [
    ...calls.map((call, order) => ({ part: { call } as ReplyPart, at: clamp(call.text_at), order: order + 1, kind: 1 })),
    ...thinking.filter((piece) => piece.text.trim()).map((piece) => ({ part: { thinking: piece.text } as ReplyPart, at: clamp(piece.text_at), order: piece.calls_before + 1, kind: 0 })),
  ].sort((first, second) => first.at - second.at || first.order - second.order || first.kind - second.kind);
  const parts: ReplyPart[] = [];
  let from = 0;
  for (const { part, at } of placed) {
    if (text.slice(from, at).trim()) parts.push({ text: text.slice(from, at) });
    parts.push(part);
    from = at;
  }
  if (text.slice(from).trim()) parts.push({ text: text.slice(from) });
  return parts;
}

// Whether the main view automatically follows the page CODEX is discussing or opening; on unless false.
export const auto_open_pages_setting = "auto_open_pages";

// A page in CODEX's web view that the assistant opened or focused on during a reply.
export interface PageTarget {
  route: string;
  label: string;
}

// The setting that keeps a reasoning model's thinking with each reply; off, it still shows while it streams.
export const keep_thinking_setting = "keep_thinking";

// Whether a conversation's reply plans the message first and runs the plan's steps as fresh calls; on unless false.
export const plan_first_setting = "plan_first";

// Which assistant harness wraps the engine for conversation replies: "step" (step-at-a-time working memory),
// "plan" (one-shot JSON plan_engine), or "direct" (engine's own loop). Empty defers to plan_first_setting.
export const harness_mode_setting = "harness_mode";
export const harness_modes = ["step", "plan", "direct"] as const;
export type HarnessMode = (typeof harness_modes)[number];

// The one tool a plan-first reply's planner calls, with the whole plan as its arguments.
export const set_plan_name = "set_plan";

// How full the replayed history may get, as a percentage of the room an engine has for it, before its oldest turns are
// folded into the conversation's summary, and how far down a fold takes it.
export const fold_at_setting = "fold_at_percent";
export const fold_to_setting = "fold_to_percent";
export const fold_defaults = { at: 70, to: 40 };

// What joins an ask's call id and its specialist's call's into the id path that names the latter, such as o1/specialist_2.
export const call_path_mark = "/";

// What undoing an applied change puts back: each context or entry it touched, by the version it made and the version
// before it (null for one it made), with the change in plain words and when it was undone.
export interface ChangeUndo {
  summary: string;
  // A context's step has no kind; an entry's says so.
  steps: { item_id: string; made: string; before: string | null; kind?: "entry" }[];
  undone_at?: string;
}

export type MessageRole = "user" | "assistant" | "event";

export interface ConversationMessage {
  id: string;
  conversation_id: string;
  role: MessageRole;
  text: string;
  engine: string;
  model: string;
  tool_calls: ToolCallRecord[];
  // Why the answer stopped short, in plain words; empty when it finished.
  error: string;
  // The raw failure behind the error, for a Details disclosure; empty when there is none.
  error_detail: string;
  // What the user should know about how the answer was written, such as their message shortened to fit the model.
  notices: string[];
  // The sources whose content the run that wrote it had read, by collector id; "*" when not recorded.
  sources: string[];
  // What a reasoning model thought while writing it, each stretch where it happened; never sent back to an engine.
  thinking: ThinkingPiece[];
  input_tokens: number;
  output_tokens: number;
  created_at: string;
  // What a plan-first reply planned and what became of each step; absent on a reply written without a plan.
  plan?: PlanRecord;
  // The CODEX page this reply opened or focused on, when one applies.
  opened_page?: PageTarget;
}

// One step of a plan as kept with its reply: what it was, what became of it, and when it ran.
export interface PlanRecordStep {
  id: string;
  kind: string;
  agent: string | null;
  text: string;
  status: TaskStatus;
  note: string;
  started_at: string | null;
  ended_at: string | null;
}

// One plan a reply made: why (the user's message, a replan after a failure, a later plan, or a plan carried on after the
// user's answer), what the checker put right in it, and its steps.
export interface PlanRecordPlan {
  reason: "message" | "replan" | "later" | "resumed";
  mended: string[];
  steps: PlanRecordStep[];
}

// The record of a plan-first reply: each plan in the order it ran. It holds the steps' own words and statuses, never
// the values they found, which stay with the items they came from.
export interface PlanRecord {
  plans: PlanRecordPlan[];
}

// ── Runs ─────────────────────────────────────────────────────────────────────

// A reply being written, as far as it has come; it lives only where the store runs it.
export interface RunState {
  run_id: string;
  engine: string;
  model: string;
  started_at: string;
  text: string;
  // What a reasoning model thought so far, each stretch where it happened; kept with the answer while the Keep thinking
  // setting is on, and never sent back to it.
  thinking: ThinkingPiece[];
  tool_calls: ToolCallRecord[];
  notices: string[];
  // The plan record so far, on a plan-first reply.
  plan?: PlanRecord;
  // The CODEX page this reply opened or focused on, when one applies.
  opened_page?: PageTarget;
}

// ── Conversations ────────────────────────────────────────────────────────────

// A conversation as a switcher lists it.
export interface ConversationSummary {
  id: string;
  // The name the user gave it, or its first message clipped, or "New conversation" before it has one.
  title: string;
  // The user named it, rather than it going by its first message.
  is_named: boolean;
  created_at: string;
  // When its last message was kept, or when it was made.
  last_used_at: string;
  message_count: number;
  // A reply is being written in it now.
  is_running: boolean;
  // The contexts holding it, by id and name; Global at least once the store has caught up.
  contexts: { id: string; name: string }[];
  // Where it opens, such as codex://conversation/<id>.
  link: string;
  // The background job whose runs it keeps, by the job's title; null for one the user talks in.
  job: { title: string } | null;
}

// One fold of a conversation's oldest turns into its rolling summary; every message up to `through_id` is covered by it,
// and stays in the conversation as it was.
export interface ConversationCompaction {
  id: string;
  conversation_id: string;
  summary: string;
  through_id: string;
  through_at: string;
  previous_id: string;
  folded: number;
  sources: string[];
  engine: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  created_at: string;
}

export interface Conversation extends ConversationSummary {
  messages: ConversationMessage[];
  // The folds of its history into its summary, oldest first.
  compactions: ConversationCompaction[];
  proposals: Proposal[];
  run: RunState | null;
  // The assistant's working memory: its task tree, notes and decisions.
  working_memory: WorkingMemory;
}

// A tool call as far as the model has written it, shown while it streams.
export interface ToolCallWriting {
  call_id: string;
  name: string;
  // The end of the argument text so far, at most a couple of thousand characters.
  arguments: string;
  // How long the argument text so far is in all.
  length: number;
  ask_id?: string;
}

// What a run tells open pages as it goes; the page lays them over the conversation it loaded.
export type ConversationEvent = { conversation_id: string; run_id: string } & (
  | { type: "started"; engine: string; model: string }
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "notice"; text: string }
  // A tool call the model is still writing, by the id it will have, with the last of its arguments so far and their
  // whole length; under `ask_id` when a specialist asked through that call writes it. Never kept: the finished call with
  // that id, a tool_call_dropped or the run's end replaces it.
  | ({ type: "tool_call_writing" } & ToolCallWriting)
  | { type: "tool_call_dropped"; call_id: string; ask_id?: string }
  | { type: "tool_call"; call: ToolCallRecord }
  | { type: "tool_result"; call: ToolCallRecord }
  // A specialist asked through the ask call with this id: that it started, and its thinking and text as they stream,
  // each after how many of its calls.
  | { type: "specialist_started"; call_id: string; label: string }
  | { type: "specialist_reasoning"; call_id: string; text: string; calls_before: number }
  | { type: "specialist_text"; call_id: string; text: string; calls_before: number }
  | { type: "navigate"; target: PageTarget }
  | { type: "finished"; error: string; error_detail?: string }
);

// ── Engines ──────────────────────────────────────────────────────────────────

export interface EngineSummary {
  // The id its plugin provides it under, which the engine setting names.
  id: string;
  plugin_id: string;
  label: string;
  model: string;
  // Its model answers on this machine or the user's own network; a hosted engine is sent only items of marked sources.
  is_local: boolean;
}

export interface AssistantStatus {
  // The engine that answers, or null when none is chosen or it is not running.
  engine: EngineSummary | null;
  // Why there is none, in plain words; empty when there is one.
  problem: string;
  // Every engine running, to choose from.
  engines: EngineSummary[];
}

// ── Items ────────────────────────────────────────────────────────────────────

// The collector, and the kind, a conversation is kept under as an item; CODEX's own, so never an outside source.
export const conversation_collector = "conversation";

// The plugin that holds the conversations' own collector, which is never listed under Plugins.
export const conversations_plugin_id = "codex.conversations";
export const conversation_kind = "conversation";

// The id of the general conversation kept before conversations were items; it became a conversation in Global.
export const old_general_conversation = "general";

export function conversation_item_id(conversation_id: string): string {
  return `${conversation_collector}:${conversation_id}`;
}

// The conversation an item id names, or null for any other item.
export function conversation_of_item(item_id: string): string | null {
  return item_id.startsWith(`${conversation_collector}:`) ? item_id.slice(conversation_collector.length + 1) : null;
}

export function conversation_link(conversation_id: string): string {
  return item_link("codex", conversation_kind, conversation_id);
}

// The page's route that opens a conversation in the pane.
export function conversation_route(conversation_id: string): string {
  return `#/conversation/${encodeURIComponent(conversation_id)}`;
}

export const untitled_conversation = "New conversation";
