// How a run's tools are called: each through the action policy and the source screen, plugin tools and specialists
// counted against their limits, what was read kept as evidence, and the working memory reminded after each call.

// ── Imports ───────────────────────────────────────────────────────────────

import { positional_args } from "@x-tech-laboratories/x-app/api_spec";
import { untrusted_block } from "@x-tech-laboratories/x-app/untrusted_text";
import { offered_tools } from "../engines/direct.ts";
import type { ToolOutcome } from "../engines/engine.ts";
import { tools_chars } from "../engines/fitting.ts";
import { is_read_only } from "../page_api.ts";
import { brings_outside_content, decide, level_of, offered_api, proposing_calls, sourced_calls, type Decision } from "../policy/policy.ts";
import { clip_excerpt } from "../entries/records.ts";
import { engine_set_mood, set_mood_tool } from "../mood/mood.ts";
import { engine_open_page, open_page_tool } from "./navigation.ts";
import type { ProposalRead } from "../policy/model.ts";
import { add_proposal } from "../policy/proposals.ts";
import { mark_before_change, undo_of_change } from "../policy/undo.ts";
import { sources_named, summarize_call } from "../policy/summaries.ts";
import { screen_result } from "../privacy/results.ts";
import { has_read_private, is_trusted, may_send, note_source, open_screen, taints, withheld_line, type Screen } from "../privacy/screen.ts";
import { record_tool_send } from "../privacy/store.ts";
import { default_hits } from "../search/search.ts";
import { tool_source_of } from "../tools/model.ts";
import { run_tool, type OpenedTool } from "../collectors/tool_plugins.ts";
import { work_line } from "./instructions.ts";
import type { ToolCallRecord } from "./model.ts";
import { collector_read_calls, type SpecialistGroup } from "./specialist_groups.ts";
import { note_nested, run_specialist, specialist_limits, specialist_request, type Nest } from "./specialists.ts";
import { fill, prompts } from "../prompts/prompts.ts";
import { read_kept, read_result_name, result_id, shown_result, type KeptResult, type KeptResults } from "./results.ts";
import { earlier_name, read_earlier } from "./replay.ts";
import { calls_before_nudge, memory_answer, memory_part, memory_reminder, memory_tool, memory_tool_names } from "./memory_tools.ts";
import { check_task_scope, current_task, inspect_task_space, read_working_memory, type WorkingMemory } from "./working_memory.ts";
import type { ToolContext } from "./tools.ts";
import { engine_tools, read_sources } from "./tools.ts";
import { clipped, plugin_tool_summary, plugin_tools_part, type ToolOffer } from "./tool_offer.ts";

// ── State ─────────────────────────────────────────────────────────────────

// One run's tools as they are called: what was offered, what the run has read and kept, and how many calls it made.
export interface ToolRun {
  context: ToolContext;
  screen: Screen;
  plugin_tools: Map<string, OpenedTool>;
  asks: Map<string, SpecialistGroup>;
  only: ReadonlySet<string> | undefined;
  bound: string | undefined;
  offered: (name: string) => boolean;
  reads: ProposalRead[];
  results: KeptResults;
  used: { plugin_calls: number };
  uses_here: number;
  asked: number;
  calls_made: number;
  // Set once a run with no tasks was told, after its first change, to add every change it is making as a task.
  told_to_list_changes: boolean;
  hosted_screen: Screen | null;
}

// A run's state at its start, sharing what the context keeps across a run and its specialists.
export function start_tool_run(context: ToolContext, offer: ToolOffer): ToolRun {
  return {
    context,
    screen: offer.screen,
    plugin_tools: offer.plugin_tools,
    asks: offer.asks,
    only: context.only,
    bound: context.bound_collector,
    offered: offer.offered,
    reads: (context.reads ??= []),
    results: (context.results ??= new Map()),
    used: (context.used ??= { plugin_calls: 0 }),
    uses_here: 0,
    asked: 0,
    calls_made: 0,
    told_to_list_changes: false,
    hosted_screen: null,
  };
}

// ── Calls ─────────────────────────────────────────────────────────────────

function as_text(value: unknown): string {
  return value === undefined ? "Done." : typeof value === "string" ? value : JSON.stringify(value);
}

// Keeps a result whole under its call id and gives what the engine is shown of it.
function keep(state: ToolRun, id: string, kept: KeptResult): string {
  state.results.set(id, kept);
  return shown_result(id, kept);
}

function decided(state: ToolRun, name: string, record: Pick<ToolCallRecord, "outcome" | "applied_by" | "proposal_id" | "undo">, outcome: ToolOutcome, call_id?: string): ToolOutcome {
  const { context } = state;
  const noted_id = context.on_decided?.(name, record, call_id);
  const read = state.reads.at(-1);
  if (noted_id && read && read.name === name && !read.call_id) read.call_id = noted_id;
  return outcome;
}

// A read's excerpt is kept only when every source it carried may leave this computer.
async function note_read(state: ToolRun, name: string, given: Record<string, unknown>, sources: Set<string>, text: string) {
  const { context } = state;
  const hosted = (state.hosted_screen ??= await open_screen(context.database(), true));
  const excerpt = [...sources].every((source) => may_send(hosted, source)) ? clip_excerpt(text) : "";
  state.reads.push({ call_id: "", name, arguments: given, sources: [...sources].sort(), excerpt });
}

// Other apps' text is screened by source: a hosted engine is not sent what it may not see, and only a source not
// marked trusted makes the run's later changes wait; what is left is fenced either way.
async function run_call(state: ToolRun, id: string, name: string, args: unknown[]): Promise<{ text: string; sources: Set<string>; plain: string }> {
  const { context } = state;
  // A search leaves out this conversation's own messages, the user's question among them.
  const sent = name === "search_index" ? [args[0], args[1] ?? null, args[2] ?? default_hits, context.conversation_id] : args;
  const value = await context.call(name, sent, "engine");
  if (!brings_outside_content(name)) return { text: keep(state, id, { name, text: as_text(value), fenced: false, sources: new Set(), taints: false }), sources: new Set(), plain: as_text(value) };
  const screened = screen_result(context.database(), state.screen, name, args, value);
  const tainted = taints(state.screen, screened.sources);
  if (tainted) context.has_outside_content = true;
  const text = as_text(screened.value);
  const shown = keep(state, id, { name, text, fenced: screened.sources.size > 0, sources: screened.sources, taints: tainted });
  const withheld = withheld_line(state.screen, screened.withheld, screened.withheld_kinds);
  return { text: withheld ? `${shown}\n${withheld}` : shown, sources: screened.sources, plain: text };
}

// A plugin tool's answer is always outside data: fenced, counted as its plugin's source, and lowering the run unless
// the plugin is marked trusted. A use of one that sends outside is kept in the hosted log, never its arguments.
async function use_plugin_tool(state: ToolRun, id: string, tool: OpenedTool, given: Record<string, unknown>): Promise<{ text: string; plain: string; sources: Set<string> }> {
  const { context } = state;
  if (tool.tool.sends_outside) {
    record_tool_send(context.database(), {
      run_id: context.run_id ?? "",
      conversation_id: context.conversation_id,
      engine: context.engine_label ?? context.maker?.engine ?? "",
      model: context.maker?.model ?? "",
      tool: `${tool.label}: ${tool.tool.name}`,
      args: given,
    });
  }
  const answer = await run_tool(tool, given, context.signal ?? new AbortController().signal);
  const source = tool_source_of(tool.key);
  state.used.plugin_calls += 1;
  state.uses_here += 1;
  note_source(state.screen.included, source, `${tool.name}#${state.used.plugin_calls}`);
  if (!tool.marks.trusted) context.has_outside_content = true;
  const plain = as_text(answer);
  return { text: keep(state, id, { name: tool.name, text: plain, fenced: true, sources: new Set([source]), taints: !tool.marks.trusted }), plain, sources: new Set([source]) };
}

async function call_plugin_tool(state: ToolRun, id: string, tool: OpenedTool, given: Record<string, unknown>, engine_call_id?: string): Promise<ToolOutcome> {
  const { context } = state;
  const name = tool.name;
  if (!given || typeof given !== "object" || Array.isArray(given)) return decided(state, name, { outcome: "failed" }, { result: prompts.tool_results.not_an_object, is_error: true }, engine_call_id);
  const required = Array.isArray(tool.tool.parameters.required) ? (tool.tool.parameters.required as unknown[]).map(String) : [];
  const missing = required.filter((field) => given[field] === undefined);
  if (missing.length > 0) return decided(state, name, { outcome: "failed" }, { result: fill(prompts.tool_results.missing_argument, { names: missing.join(", ") }), is_error: true }, engine_call_id);
  if (context.max_plugin_calls !== undefined && state.used.plugin_calls >= context.max_plugin_calls) {
    return decided(state, name, { outcome: "refused" }, { result: fill(prompts.tool_results.plugin_limit, { count: context.max_plugin_calls }), is_error: true }, engine_call_id);
  }
  if (context.max_calls_here !== undefined && state.uses_here >= context.max_calls_here) {
    context.hit_call_limit = true;
    return decided(state, name, { outcome: "refused" }, { result: fill(prompts.tool_results.specialist_limit, { count: context.max_calls_here }), is_error: true }, engine_call_id);
  }
  // What the run has read of a source the user keeps from hosted engines never leaves through a tool either.
  if (tool.tool.sends_outside && !tool.marks.after_private && !context.reads_nothing_private && has_read_private(state.screen)) {
    return decided(
      state,
      name,
      { outcome: "refused" },
      {
        result: fill(prompts.tool_results.private_then_outside, { name, label: tool.label }),
        is_error: true,
      },
      engine_call_id,
    );
  }
  try {
    if (!tool.tool.changes) {
      const read = await use_plugin_tool(state, id, tool, given);
      await note_read(state, name, given, read.sources, read.plain);
      return decided(state, name, { outcome: "ran" }, { result: read.text, is_error: false }, engine_call_id);
    }
    const database = context.database();
    const decision = decide(level_of(database, name), context.presence, context.has_outside_content);
    if (decision.action === "refuse") return decided(state, name, { outcome: "refused" }, { result: fill(prompts.tool_results.not_permitted, { name }), is_error: true }, engine_call_id);
    const summary = plugin_tool_summary(tool, given);
    if (decision.action === "propose") {
      const sources = read_sources(state.screen);
      const seen = [...new Set([...(context.instruction_sources ?? []), ...state.reads.flatMap((read) => read.sources)])].sort();
      const evidence = { asked_by: context.asked_by ?? "", run_id: context.run_id ?? "", reads: structuredClone(state.reads), seen };
      const proposal = add_proposal(database, { conversation_id: context.conversation_id, method: name, arguments: given, summary, reason: decision.reason, sources, evidence });
      const waits = decision.reason === "outside content" ? prompts.tool_results.waits_for_approval_outside : prompts.tool_results.waits_for_approval;
      return decided(
        state,
        name,
        { outcome: "proposed", proposal_id: proposal.id },
        { result: fill(waits, { id: proposal.id }), is_error: false },
        engine_call_id,
      );
    }
    // External plugin tools change another app outside CODEX's database, so CODEX History has no steps to undo them.
    const result = (await use_plugin_tool(state, id, tool, given)).text;
    return decided(state, name, { outcome: "ran", applied_by: "engine_auto", undo: { summary, steps: [] } }, { result, is_error: false }, engine_call_id);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return decided(state, name, { outcome: "failed" }, { result: fill(prompts.tool_results.error_from, { label: tool.label, message: untrusted_block(message) }), is_error: true }, engine_call_id);
  }
}

// The context a specialist's run works in: the run's own, kept to its part's calls, plugin's tools or app's reads.
function specialist_context(context: ToolContext, group: SpecialistGroup, nest: Nest, plan_step: boolean): ToolContext {
  const host = context.specialists!;
  const child: ToolContext = {
    ...context,
    only: new Set(group.own ? group.own.calls : [...(group.collector?.calls ?? []), ...group.tools.map((tool) => tool.name)]),
    plugin_tools: group.tools,
    own_tools: [],
    collectors: [],
    max_calls_here: host.max_tool_calls ?? specialist_limits.max_tool_calls,
    on_decided: (called, record, call_id) => note_nested(nest, called, record, call_id),
    results: new Map(),
    hit_call_limit: false,
  };
  delete child.specialists;
  delete child.earlier;
  if (plan_step) child.task_list = false;
  if (group.collector) child.bound_collector = group.collector.id;
  return child;
}

// About how many characters a plan step's call of a specialist takes before its brief: its instructions and the tools
// an engine of this window size offers it, chosen as the direct loop chooses them; zero for a name that is no ask_ tool.
export function ask_fixed_chars(state: ToolRun, name: string, window_size: number): number {
  const group = state.asks.get(name);
  if (!group || !state.context.specialists) return 0;
  const host = state.context.specialists;
  const silent: Nest = { calls: [], thought: () => undefined, wrote: () => undefined, changed: () => undefined };
  const tools = engine_tools(specialist_context(state.context, group, silent, true));
  const instructions = specialist_request(group, host, "", tools, group.tools.length > 0 ? plugin_tools_part(group.tools) : "", "", true).instructions;
  return instructions.length + tools_chars(offered_tools(tools, "auto", window_size, instructions));
}

// A specialist runs the same engine with only its part of CODEX's calls, its plugin's tools or its source app's read
// calls, through this same wrapper with the run's screen, reads and limits; its answer is fenced as outside data, and
// a plugin's or app's lowers the run unless it is trusted.
async function ask_specialist(state: ToolRun, id: string, group: SpecialistGroup, given: Record<string, unknown>, engine_call_id?: string): Promise<ToolOutcome> {
  const { context } = state;
  const host = context.specialists!;
  const name = group.name;
  const request = given && typeof given === "object" && typeof given.request === "string" ? given.request.trim() : "";
  // A plan's step: its brief alone, and no working memory, since the plan is its tasks.
  const plan_step = given && typeof given === "object" && given.plan_step === true;
  if (!request) return decided(state, name, { outcome: "failed" }, { result: fill(prompts.tool_results.missing_argument, { names: "request" }), is_error: true }, engine_call_id);
  const nest: Nest = host.nest?.(name, group.label, engine_call_id) ?? { calls: [], thought: () => undefined, wrote: () => undefined, changed: () => undefined };
  const child = specialist_context(context, group, nest, plan_step);
  // Scope the specialist to its assigned working-memory step (or the current open step when the tree already has tasks).
  let memory = child.task_list ? read_working_memory(context.database(), context.conversation_id) : null;
  if (child.task_list && memory) {
    const requested_task = given && typeof given === "object" && typeof given.task_id === "string" ? given.task_id.trim() : "";
    const target_task = (requested_task ? memory.tasks.find((each) => each.id === requested_task) : undefined) ?? current_task(memory);
    if (target_task) {
      child.task_scope = target_task.id;
      if (target_task.owner !== group.label) {
        memory = (await context.call("change_working_task", [context.conversation_id, target_task.id, { owner: group.label }], "engine")) as WorkingMemory;
      }
    }
  }
  const tools = engine_tools(child);
  const signal = context.signal ?? new AbortController().signal;
  // A specialist doing the job keeps its own space in the conversation's working memory, seeing its step, ancestors and descendants.
  const list_part = child.task_list && memory ? [work_line, memory_part(memory, child.task_scope)].join("\n\n") : "";
  const answer = await run_specialist(host, specialist_request(group, host, request, tools, group.tools.length > 0 ? plugin_tools_part(group.tools) : "", list_part, plan_step), signal, nest);
  // What the specialist read lowers this run as it lowered the specialist's, and a plugin's or app's answer counts as
  // that plugin's or app's; CODEX's own specialists' state.reads are already noted by their sources.
  if (child.has_outside_content) context.has_outside_content = true;
  state.asked += 1;
  const source = group.own ? "" : group.collector ? group.collector.id : tool_source_of(group.key);
  const untrusted_answer = source !== "" && !((!group.collector || is_trusted(state.screen, group.collector.id)) && group.tools.every((tool) => tool.marks.trusted));
  if (source) note_source(state.screen.included, source, `${name}#${state.asked}`);
  if (untrusted_answer) context.has_outside_content = true;
  const kept_answer = (text: string) => keep(state, id, { name, text, fenced: true, sources: new Set(source ? [source] : []), taints: untrusted_answer || child.has_outside_content === true });
  // A specialist that ran out of calls or rounds hands back what it did, for the run to ask again for the rest.
  const max_rounds = host.max_rounds ?? specialist_limits.max_rounds;
  const words = prompts.specialists;
  const limit = child.hit_call_limit ? fill(words.stopped_at_calls, { count: child.max_calls_here ?? 0 }) : answer.error && answer.rounds >= max_rounds ? fill(words.stopped_at_rounds, { count: max_rounds }) : "";
  if (limit) {
    const done = nest.calls.filter((call) => call.outcome === "ran" || call.outcome === "proposed").map((call) => `- ${call.name} ${clipped(JSON.stringify(call.arguments) ?? "", 200)}: ${call.outcome}`);
    const body = [done.length > 0 ? fill(words.stopped_calls, { calls: done.join("\n") }) : words.stopped_no_calls, answer.text ? fill(words.stopped_wrote, { text: answer.text }) : words.stopped_wrote_nothing].join("\n");
    const told = fill(words.stopped, { label: group.label, limit });
    return decided(state, name, { outcome: "ran" }, { result: `${told}\n${kept_answer(body)}`, is_error: false }, engine_call_id);
  }
  if (answer.error) {
    const partial = answer.text ? `\n${fill(words.wrote_before_stopping, { text: kept_answer(answer.text) })}` : "";
    return decided(state, name, { outcome: "failed" }, { result: `${fill(words.could_not_finish, { label: group.label, error: answer.error })}${partial}`, is_error: true }, engine_call_id);
  }
  return decided(state, name, { outcome: "ran" }, { result: kept_answer(answer.text || words.no_answer), is_error: false }, engine_call_id);
}

// The words for a message's role in a list of folded messages.
const role_words: Record<string, string> = { user: prompts.compaction.role_user, assistant: prompts.compaction.role_assistant, event: prompts.compaction.role_event };

// A page of the messages folded into the summary, screened as replay is, each message's sources noted as read again.
function read_folded(state: ToolRun, given: Record<string, unknown>, engine_call_id?: string): ToolOutcome {
  const { context } = state;
  const words = prompts.compaction;
  const query = typeof given.query === "string" ? given.query.trim() : "";
  const read = read_earlier(context.database(), context.conversation_id, context.earlier ?? null, { query, offset: Number(given.offset) || 0, limit: Number(given.limit) || 0, screen: state.screen });
  if (taints(state.screen, [...state.screen.included.keys()])) context.has_outside_content = true;
  let text: string;
  if (read.total === 0) text = query ? fill(words.earlier_no_match, { total: read_earlier(context.database(), context.conversation_id, context.earlier ?? null).total, query }) : words.earlier_none;
  else {
    const to = read.offset + read.messages.length;
    const lines = read.messages.map((message, at) => fill(words.earlier_line, { number: read.offset + at + 1, role: role_words[message.role] ?? message.role, at: message.created_at.slice(0, 16).replace("T", " "), text: message.text }));
    const more = read.total - to;
    text = [fill(words.earlier_heading, { from: read.offset + 1, to, total: read.total, matching: query ? fill(words.earlier_matching, { query }) : "" }), ...lines, ...(more > 0 ? [fill(words.earlier_more, { more, offset: to })] : [])].join("\n\n");
  }
  return decided(state, earlier_name, { outcome: "ran" }, { result: text, is_error: false }, engine_call_id);
}

// A slice of a result this context kept, which lowers the run and counts as a read just as the call that gave it did.
async function read_result(state: ToolRun, given: Record<string, unknown>, engine_call_id?: string): Promise<ToolOutcome> {
  const { context } = state;
  const read = read_kept(state.results, given);
  if (read.kept) {
    if (read.kept.taints) context.has_outside_content = true;
    await note_read(state, read_result_name, given, new Set(read.kept.sources), read.slice ?? "");
  }
  return decided(state, read_result_name, { outcome: read.is_error ? "failed" : "ran" }, { result: read.text, is_error: read.is_error }, engine_call_id);
}

// What a call of a tool that does not exist answers: for one named as if it merged, moved or read nodes, which call does.
export function no_such_tool_text(name: string): string {
  const words = prompts.tool_results;
  const hint = /merge|join|combine/i.test(name) ? words.hints.merge : /move|parent|place/i.test(name) ? words.hints.move : /node|context|tree/i.test(name) ? words.hints.node : "";
  return hint ? fill(words.no_such_tool_hint, { name, hint }) : fill(words.no_such_tool, { name });
}

// One call by its name, its result kept under its id.
async function call_tool(state: ToolRun, id: string, name: string, given: Record<string, unknown>, engine_call_id?: string): Promise<ToolOutcome> {
  const { context } = state;
  const plugin_tool = state.plugin_tools.get(name);
  if (plugin_tool) return call_plugin_tool(state, id, plugin_tool, given, engine_call_id);
  const group = state.asks.get(name);
  if (group) return ask_specialist(state, id, group, given, engine_call_id);
  const own_tool = context.own_tools?.find((tool) => tool.name === name);
  if (own_tool) {
    try {
      const answer = own_tool.call(given && typeof given === "object" && !Array.isArray(given) ? given : {}, { run_id: context.run_id ?? "", conversation_id: context.conversation_id });
      return decided(state, name, { outcome: answer.is_error ? "failed" : "ran" }, { result: answer.text, is_error: answer.is_error }, engine_call_id);
    } catch (error) {
      return decided(state, name, { outcome: "failed" }, { result: fill(prompts.tool_results.error, { message: (error as Error).message }), is_error: true }, engine_call_id);
    }
  }
  // Working memory changes nothing of the user's, so each change is kept at once, through the store so open pages show it.
  const memory_call = context.task_list ? memory_tool(name) : undefined;
  if (memory_call) {
    try {
      const raw = given && typeof given === "object" && !Array.isArray(given) ? given : {};
      if (name === "write_task" && raw.inspect === true && typeof raw.id === "string" && raw.id.trim()) {
        const current = read_working_memory(context.database(), context.conversation_id);
        return decided(state, name, { outcome: "ran" }, { result: inspect_task_space(current, raw.id.trim()), is_error: false }, engine_call_id);
      }
      const checked = name === "write_task" && context.task_scope ? check_task_scope(read_working_memory(context.database(), context.conversation_id), context.task_scope, raw) : raw;
      const { call, args } = memory_call.route(checked);
      const kept = (await context.call(call, [context.conversation_id, ...args], "engine")) as WorkingMemory;
      return decided(state, name, { outcome: "ran" }, { result: memory_answer(kept, context.task_scope), is_error: false }, engine_call_id);
    } catch (error) {
      return decided(state, name, { outcome: "failed" }, { result: fill(prompts.tool_results.error_as_said, { message: (error as Error).message }), is_error: true }, engine_call_id);
    }
  }
  // The folded messages are read through the run's screen, and what they carried counts as read again.
  if (context.earlier && name === earlier_name) return read_folded(state, given && typeof given === "object" && !Array.isArray(given) ? given : {}, engine_call_id);
  // The mood changes nothing of the user's, so it is kept at once, with the call recorded in the reply.
  if (name === set_mood_tool.name && (!state.only || state.only.has(name))) {
    const set = engine_set_mood(context.database(), given && typeof given === "object" ? given : {}, { conversation_id: context.conversation_id, run_id: context.run_id ?? "", sources: read_sources(state.screen) }, Date.now());
    return decided(state, name, { outcome: set.is_error ? "failed" : "ran" }, { result: set.text, is_error: set.is_error }, engine_call_id);
  }
  // Opening a CODEX page changes no user data, so it runs at once and notifies open pages.
  if (name === open_page_tool.name && context.presence === "conversation" && (!state.only || state.only.has(name))) {
    const opened = engine_open_page(context.database(), given && typeof given === "object" ? given : {}, context.conversation_id);
    if (opened.ok) context.on_navigate?.(opened.target);
    return decided(state, name, { outcome: opened.ok ? "ran" : "failed" }, { result: opened.text, is_error: !opened.ok }, engine_call_id);
  }
  if (!state.offered(name)) return decided(state, name, { outcome: "refused" }, { result: no_such_tool_text(name), is_error: true }, engine_call_id);
  let args: unknown[];
  try {
    // A source app's specialist state.reads its own collector, whichever it named.
    const named = state.bound !== undefined && collector_read_calls.has(name) && given && typeof given === "object" ? { ...given, collector: state.bound } : given;
    args = positional_args(offered_api[name]!, named);
  } catch (error) {
    return decided(state, name, { outcome: "failed" }, { result: fill(prompts.tool_results.error, { message: (error as Error).message }), is_error: true }, engine_call_id);
  }
  // A specialist's calls of CODEX's own count toward its limit as its plugin tool calls do.
  if (context.max_calls_here !== undefined) {
    if (state.uses_here >= context.max_calls_here) {
      context.hit_call_limit = true;
      return decided(state, name, { outcome: "refused" }, { result: fill(prompts.tool_results.specialist_limit, { count: context.max_calls_here }), is_error: true }, engine_call_id);
    }
    state.uses_here += 1;
  }
  try {
    if (is_read_only(name)) {
      const read = await run_call(state, id, name, args);
      await note_read(state, name, given, read.sources, read.plain);
      return decided(state, name, { outcome: "ran" }, { result: read.text, is_error: false }, engine_call_id);
    }
    // A proposal of a blueprint or an interest waits for the user anyway, so it runs at once, carrying what the run has read.
    if (proposing_calls.has(name)) {
      const padded = [...args, ...Array.from({ length: Math.max(0, offered_api[name]!.params.length - args.length) }, () => undefined)];
      const maker = { engine: context.maker?.engine ?? "", model: context.maker?.model ?? "", sources: read_sources(state.screen), conversation_id: context.conversation_id, run_id: context.run_id ?? "" };
      return decided(state, name, { outcome: "ran" }, { result: (await run_call(state, id, name, [...padded, maker])).text, is_error: false }, engine_call_id);
    }
    const database = context.database();
    const decision: Decision = decide(level_of(database, name, given), context.presence, context.has_outside_content);
    if (decision.action === "refuse") return decided(state, name, { outcome: "refused" }, { result: fill(prompts.tool_results.not_permitted, { name }), is_error: true }, engine_call_id);
    if (decision.action === "propose") {
      const sources = [...new Set([...read_sources(state.screen), ...sources_named(database, given)])].sort();
      const seen = [...new Set([...(context.instruction_sources ?? []), ...state.reads.flatMap((read) => read.sources)])].sort();
      const evidence = { asked_by: context.asked_by ?? "", run_id: context.run_id ?? "", reads: structuredClone(state.reads), seen };
      const proposal = add_proposal(database, { conversation_id: context.conversation_id, method: name, arguments: given, summary: summarize_call(database, name, given), reason: decision.reason, sources, evidence });
      const waits = decision.reason === "outside content" ? prompts.tool_results.waits_for_approval_outside : prompts.tool_results.waits_for_approval;
      return decided(
        state,
        name,
        { outcome: "proposed", proposal_id: proposal.id },
        { result: fill(waits, { id: proposal.id }), is_error: false },
        engine_call_id,
      );
    }
    // Noted as it is made, so the user can undo it from the conversation.
    const summary = summarize_call(database, name, given);
    const mark = mark_before_change(database);
    // What it writes carries the engine, the model and what the run had read, so hosted engines are screened from it.
    const sent = sourced_calls.has(name) ? [...args, ...Array.from({ length: Math.max(0, offered_api[name]!.params.length - args.length) }, () => undefined), { engine: context.maker?.engine ?? "", model: context.maker?.model ?? "", sources: read_sources(state.screen) }] : args;
    const result = (await run_call(state, id, name, sent)).text;
    return decided(state, name, { outcome: "ran", applied_by: "engine_auto", undo: undo_of_change(context.database(), mark, summary) }, { result, is_error: false }, engine_call_id);
  } catch (error) {
    return decided(state, name, { outcome: "failed" }, { result: fill(prompts.tool_results.error_as_said, { message: (error as Error).message }), is_error: true }, engine_call_id);
  }
}

// After each call, a run keeping working memory is told which task it is on, or, after its first change or a few calls
// into a job with no tasks, to add them.
function with_reminder(state: ToolRun, name: string, outcome: ToolOutcome): ToolOutcome {
  const { context } = state;
  if (!context.task_list || memory_tool_names.has(name)) return outcome;
  state.calls_made += 1;
  const memory = read_working_memory(context.database(), context.conversation_id);
  const changed = !outcome.is_error && state.offered(name) && !is_read_only(name) && !state.told_to_list_changes;
  if (changed && memory.tasks.length === 0) state.told_to_list_changes = true;
  const words = prompts.working_memory;
  const line = memory.tasks.length > 0 ? memory_reminder(memory, context.task_scope) : changed ? words.changes_reminder : state.calls_made === calls_before_nudge ? words.no_tasks_reminder : "";
  return line ? { ...outcome, result: `${outcome.result}\n${line}` } : outcome;
}

// One call the engine made, by its name, its result kept under the engine's own id for it.
export async function call_from_engine(state: ToolRun, name: string, given: Record<string, unknown>, engine_call_id?: string): Promise<ToolOutcome> {
  if (name === read_result_name) return with_reminder(state, name, await read_result(state, given && typeof given === "object" && !Array.isArray(given) ? given : {}, engine_call_id));
  const id = result_id(state.results, engine_call_id);
  const outcome = await call_tool(state, id, name, given, engine_call_id);
  // Every other result is kept too, as given, so a dropped one can be read again.
  if (!state.results.has(id)) state.results.set(id, { name, text: outcome.result, fenced: false, sources: new Set(), taints: false });
  return with_reminder(state, name, outcome);
}
