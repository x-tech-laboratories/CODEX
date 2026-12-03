// A run: the engine the settings name answers the user's message, with CODEX's own calls as its tools under the
// action policy, streaming to open pages as it goes and kept as a message once it ends. One run at a time per
// conversation, held in memory where the store runs.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { open_plugin_host } from "../collectors/host.ts";
import { contexts_feature } from "../contexts/store.ts";
import { context_or_global } from "../contexts/model.ts";
import { engine_setting, is_hosted, message_with_volatile, type Engine, type EngineEvent, type EngineRequest, type EngineTools, type EngineTurn } from "../engines/engine.ts";
import { smartharness_engine_id } from "../engines/manifests.ts";
import { recall_blueprints, recalled_part } from "../blueprints/recall.ts";
import { record_uses } from "../blueprints/records.ts";
import { recall_entries, recalled_entries_part } from "./recall.ts";
import { new_id } from "../feature.ts";
import { linking_guidance_of, with_user_guidance } from "../guidance/store.ts";
import type { Presence } from "../policy/policy.ts";
import { mood_part, set_mood_tool, settle_reply_mood } from "../mood/mood.ts";
import { counts_of, local_screen, may_send, open_screen, taints, type Screen, type Screened } from "../privacy/screen.ts";
import { record_hosted_send } from "../privacy/store.ts";
import { read_setting } from "../settings.ts";
import { tool_source_of } from "../tools/model.ts";
import { open_plugin_tools } from "../collectors/tool_plugins.ts";
import { reply_ended, reply_started } from "../activity.ts";
import type { AssistantHost } from "./host.ts";
import { assistant_host } from "../host.ts";
import { answer_instructions, screened_instructions, sources_part } from "./instructions.ts";
import { declarations } from "../declared/current.ts";
import { add_message } from "./messages.ts";
import { current_caller } from "../caller.ts";
import { answer_of, awaiting_note, confirm_question, confirmed_list, read_awaiting, staged_proposals, write_awaiting } from "./awaiting.ts";
import { list_proposals_of } from "../policy/proposals.ts";
import { prepare_history, type History } from "./compaction.ts";
import { screened_turns, type Boundary } from "./replay.ts";
import { add_thinking, harness_mode_setting, keep_thinking_setting, plan_first_setting, type AssistantStatus, type EngineSummary, type HarnessMode, type RunState, type ThinkingPiece, type ToolCallRecord } from "./model.ts";
import { harness_engine } from "./harness.ts";
import { plan_engine } from "./plan_run.ts";
import { read_plan_state, write_plan_state } from "./plan_state.ts";
import { specialist_limits, stream_throttle, type Nest } from "./specialists.ts";
import { fill, prompts } from "../prompts/prompts.ts";
import { add_conversation_record, conversation_ids_in, conversation_row, has_conversation, summaries_of } from "./records.ts";
import { memory_part } from "./memory_tools.ts";
import { resolve_reply_page } from "./navigation.ts";
import { add_note as add_memory_note, add_task as add_memory_task, empty_memory, is_open as is_open_task, read_working_memory, replace_tasks, set_dataset as set_memory_dataset, set_dataset_cursor as set_memory_dataset_cursor, set_fact as set_memory_fact, set_task_status as set_memory_task_status, update_working_memory } from "./working_memory.ts";
import { engine_tools, open_collector_sources, read_sources, run_guidance_part, type RunTool } from "./tools.ts";
import { plugin_tools_part } from "./tool_offer.ts";

// ── Engines ──────────────────────────────────────────────────────────────────

// The engine the settings name, else the one this computer's configuration starts with, or why there is none.
export async function find_engine(database: SqlDatabase): Promise<AssistantStatus & { running: Engine | null }> {
  const chosen = String(read_setting(database, engine_setting) ?? "") || (declarations().engine ?? "");
  const provided = (await open_plugin_host(database)).providers("engine");
  const engines: EngineSummary[] = provided.map(({ id, plugin_id, value }) => ({ id, plugin_id, label: value.label, model: value.model(), is_local: !is_hosted(value) }));
  const found = provided.find((each) => each.id === chosen);
  if (found) return { engine: engines.find((each) => each.id === chosen)!, problem: "", engines, running: found.value };
  const problem = chosen ? `The ${chosen} engine is not running; turn its plugin on under Settings → Assistant → Engine.` : "No engine is set up; choose one under Settings → Assistant → Engine.";
  return { engine: null, problem, engines, running: null };
}

// ── Runs ─────────────────────────────────────────────────────────────────────

// What a background job's run, or a task such as research, is given beyond a conversation's: who is present, the
// limits it stops at, the only tools it is offered, more instructions, and a note said when it ends.
export interface RunOptions {
  presence?: Presence;
  limits?: { max_rounds: number; max_tokens?: number };
  tools?: readonly string[];
  // More instructions put after the open context's, screened like them for the engine answering.
  instructions?: (screen: Screen) => Screened<string>;
  // A plain note on what the run did, shown with its answer.
  closing_note?: (calls: ToolCallRecord[]) => string;
  // Hears how the run ended, once it has been kept.
  on_end?: (end: RunEnd) => void;
  // A run built to hold no private data: its instructions are only `instructions`' own, it is given no earlier turn of
  // its conversation, no blueprint, no context and no mood, and its outside-sending tools are never refused for what it read.
  isolated?: boolean;
  // Tools of the run's own, offered beside those `tools` names.
  own_tools?: RunTool[];
  // The most calls to the tool plugins' tools in the run.
  max_plugin_calls?: number;
}

// How a run ended, for a background job's record.
export interface RunEnd {
  run_id: string;
  conversation_id: string;
  engine: string;
  model: string;
  rounds: number;
  input_tokens: number;
  output_tokens: number;
  tool_calls: ToolCallRecord[];
  error: string;
  // Which limit stopped it, if one did; or that it gave way to a live conversation.
  stopped_by: "" | "rounds" | "tokens" | "gave_way";
}

interface Run {
  conversation_id: string;
  presence: Presence;
  options: RunOptions;
  // Set when it was stopped for a reason of CODEX's own rather than the user's Stop.
  stopped_by: RunEnd["stopped_by"];
  // The model rounds and tokens so far, its specialists' included.
  usage: { rounds: number; input_tokens: number; output_tokens: number };
  // What the engine may be sent of each source, and what it was so far.
  screen: Screen;
  abort: AbortController;
  state: RunState;
  done: Promise<void>;
}

const runs = new Map<string, Run>();
// Conversations currently inside start_run's async setup, preventing two concurrent sends from racing before runs.set.
const starting = new Set<string>();

export function run_state(conversation_id: string): RunState | null {
  const run = runs.get(conversation_id);
  return run ? structuredClone(run.state) : null;
}

export function is_running(conversation_id: string): boolean {
  return runs.has(conversation_id);
}

// Settles once every run going now has ended, for tests and for stopping cleanly.
export async function wait_for_runs(): Promise<void> {
  await Promise.all([...runs.values()].map((run) => run.done));
}

export function stop_run_of(conversation_id: string): boolean {
  const run = runs.get(conversation_id);
  run?.abort.abort();
  return run !== undefined;
}

// Whether a reply the user is waiting for is being written anywhere here.
export function has_live_runs(): boolean {
  return [...runs.values()].some((run) => run.presence === "conversation");
}

// Stops every background run, which gives way to a live conversation and runs again at its next turn.
export function give_way(): void {
  for (const run of runs.values()) {
    if (run.presence !== "background") continue;
    run.stopped_by = "gave_way";
    run.abort.abort();
  }
}

export function stop_all_runs(): void {
  for (const run of runs.values()) run.abort.abort();
}

export { screened_turns } from "./replay.ts";

export function turns_of(database: SqlDatabase, conversation_id: string, screen: Screen = local_screen()): EngineTurn[] {
  return screened_turns(database, conversation_id, screen).turns;
}

// The conversation a message goes to: the one named, a new one for null, or, left out, the context's most recently
// used one that is not a job's, or a new one when it has none; undefined for one still to be made.
function conversation_for(database: SqlDatabase, context_id: string | null, conversation_id: string | null | undefined): string | undefined {
  if (typeof conversation_id === "string" && conversation_id) return conversation_row(database, conversation_id).id;
  if (conversation_id === null) return undefined;
  return summaries_of(database, conversation_ids_in(database, context_id)).find((summary) => summary.job === null)?.id;
}

// Keeps the user's message, in a new conversation in the open context when asked or when there is none, and starts the
// engine on it, told about the context the user has open; answers at once, while the reply streams to open pages.
export async function start_run(database: SqlDatabase, context_id: string | null, text: string, asked?: string | null, options: RunOptions = {}): Promise<{ conversation_id: string; run_id: string }> {
  const host = assistant_host();
  // Who sent the message, read before any await: only the user at CODEX's own page decides a proposal with a yes or no.
  const sender = current_caller();
  const presence = options.presence ?? "conversation";
  if (!text.trim()) throw new Error("Write a message first.");
  context_id = context_or_global(context_id);
  // Fails on a context or conversation that does not exist, before anything is kept.
  screened_instructions(database, context_id, null, "", local_screen());
  const chosen = conversation_for(database, context_id, asked);
  // The user writing where a background job is running stops the job's run first, since the user goes first.
  const in_the_way = chosen !== undefined && presence === "conversation" ? runs.get(chosen) : undefined;
  if (in_the_way?.presence === "background") {
    give_way();
    await in_the_way.done;
  }
  if (chosen !== undefined && (runs.has(chosen) || starting.has(chosen))) throw new Error("A reply is still being written here; stop it or wait for it first.");
  if (chosen !== undefined) starting.add(chosen);
  try {
    const found = await find_engine(database);
    if (!found.running || !found.engine) throw new Error(found.problem);
    const screen = await open_screen(database, is_hosted(found.running));
    // A hosted engine is told of no plugin tool it is not offered, one whose results would be withheld from it.
    const guidance_sources = new Set<string>();
    const plugin_tools = with_user_guidance(database, await open_plugin_tools(database), context_id, screen, guidance_sources).filter((tool) => tool.enabled && (!options.tools || options.tools.includes(tool.name)) && may_send(screen, tool_source_of(tool.key)));
    if (chosen !== undefined && (runs.has(chosen) || !has_conversation(database, chosen))) throw new Error(runs.has(chosen) ? "A reply is still being written here; stop it or wait for it first." : `There is no conversation ${chosen}.`);
    const conversation_id = chosen ?? add_conversation_record(database, context_id);
    const isolated = options.isolated === true;
    const today = new Date().toISOString().slice(0, 10);
    // The instructions stay the same from message to message, so a model that keeps the prompt it read before reads them
    // from its cache; the date, the blueprints and entries recalled, the mood and working memory go with the user's message instead.
    // An isolated run is told only what its task gives it: no identity, date, context, blueprint, entry or mood.
    const instructions: Screened<string> = isolated ? { value: "", sources: new Set(), withheld: new Map() } : screened_instructions(database, context_id, conversation_id, "", screen);
    const extra = options.instructions?.(screen);
    for (const source of extra?.sources ?? []) instructions.sources.add(source);
    const summaries = isolated ? [] : await contexts_feature.methods.list_collectors(database);
    // The user's own approved blueprints that match the message, put in by CODEX itself; not fenced, and tainting nothing.
    const recalled = isolated ? [] : await recall_blueprints(database, context_id, text);
    // The entries of long term memory that match the message, each naming the items it references by id and title only.
    const remembered = isolated ? { recalled: [], sources: new Set<string>() } : await recall_entries(database, context_id, text, screen);
    for (const source of remembered.sources) instructions.sources.add(source);
    const plugin_part = plugin_tools_part(plugin_tools, true);
    // A hosted engine is told of no source app it may not be sent.
    const collectors = (await open_collector_sources(database, context_id, screen, guidance_sources)).filter((source) => may_send(screen, source.id));
    const linking = isolated ? "" : linking_guidance_of(database, context_id, screen, guidance_sources);
    for (const source of guidance_sources) instructions.sources.add(source);
    const guidance = run_guidance_part(plugin_tools, isolated ? [] : collectors, linking);
    // The mood colours tone only; its reason carries the sources of the reply that set it.
    const mood = !isolated && (!options.tools || options.tools.includes(set_mood_tool.name)) ? mood_part(database, screen, Date.now()) : null;
    for (const source of mood?.sources ?? []) instructions.sources.add(source);
    // A run neither isolated nor kept to a few named tools keeps the conversation's working memory, and is told all of it
    // with every message.
    const keeps_task_list = !isolated && !options.tools;
    // With specialists the plugin tools and their guidance are theirs, so the run's instructions leave them out.
    const told = (head: string, with_specialists: boolean) => [head, extra?.value ?? "", isolated ? "" : sources_part(summaries, with_specialists), with_specialists ? "" : plugin_part, with_specialists ? "" : guidance].filter(Boolean).join("\n\n");
    // A conversation's run, whose CODEX calls may go to specialists, has instructions for that too, which say less of them.
    const with_specialists = options.tools ? undefined : told(screened_instructions(database, context_id, conversation_id, "", screen, true).value, true);
    instructions.value = told(instructions.value, false);
    if (runs.has(conversation_id)) throw new Error("A reply is still being written here; stop it or wait for it first.");
    const question = add_message(database, { conversation_id, role: "user", text: text.trim(), sources: [] });
    // What the last reply left waiting is settled first, in code: a plain yes or no to its staged changes decides them.
    const waited = keeps_task_list && presence === "conversation" ? await settle_awaiting(database, host, conversation_id, text, sender === "page") : "";
    const open_list = keeps_task_list ? memory_part(read_working_memory(database, conversation_id)) : "";
    const volatile = isolated ? "" : [fill(prompts.conversation.today, { today }), waited, recalled.length > 0 ? recalled_part(recalled) : "", recalled_entries_part(remembered.recalled), mood?.value ?? "", open_list].filter(Boolean).join("\n\n");
    const notices = [
      ...recalled.map(({ row }) => `Recalled the blueprint “${row.title}” for this message.`),
      ...(remembered.recalled.length > 0 ? [`Recalled ${remembered.recalled.length === 1 ? "1 entry" : `${remembered.recalled.length} entries`} from memory for this message: ${remembered.recalled.map(({ entry }) => `“${entry.title}”`).join(", ")}.`] : []),
    ];
    const state: RunState = { run_id: new_id(), engine: found.engine.label, model: found.engine.model, started_at: new Date().toISOString(), text: "", thinking: [], tool_calls: [], notices };
    record_uses(database, recalled.map(({ row }) => row.id), conversation_id, state.run_id);
    // A live conversation always goes first: a background run writing now stops and runs again later.
    if (presence === "conversation") give_way();
    const run: Run = { conversation_id, presence, options, stopped_by: "", usage: { rounds: 0, input_tokens: 0, output_tokens: 0 }, screen, abort: new AbortController(), state, done: Promise.resolve() };
    runs.set(conversation_id, run);
    reply_started();
    // An earlier answer replayed, or folded into the summary, counts as reading its sources again, so one that drew on an
    // untrusted source taints the run.
    const replayed_sources = isolated ? new Set<string>() : screened_turns(database, conversation_id, screen).sources;
    const has_outside_content = taints(screen, [...instructions.sources, ...replayed_sources]);
    const maker = { engine: found.engine.id, model: found.engine.model };
    const tools_for = (earlier: Boundary | null) =>
      engine_tools({
        database: host.database,
        call: host.call,
        conversation_id,
        context_id,
        presence,
        has_outside_content,
        screen,
        instruction_sources: [...instructions.sources],
        ...(options.tools ? { only: new Set(options.tools) } : {}),
        maker,
        engine_label: found.engine!.label,
        plugin_tools,
        collectors,
        signal: run.abort.signal,
        asked_by: question.id,
        run_id: state.run_id,
        ...(options.own_tools ? { own_tools: options.own_tools } : {}),
        ...(options.max_plugin_calls !== undefined ? { max_plugin_calls: options.max_plugin_calls } : {}),
        ...(isolated ? { reads_nothing_private: true } : {}),
        task_list: keeps_task_list,
        ...(earlier ? { earlier } : {}),
        specialists: {
          engine: found.running!,
          user_message: text.trim(),
          max_rounds: Math.min(specialist_limits.max_rounds, options.limits?.max_rounds ?? specialist_limits.max_rounds),
          max_tool_calls: specialist_limits.max_tool_calls,
          on_usage: (input_tokens, output_tokens) => count_usage(run, input_tokens, output_tokens),
          nest: (ask_name, label, call_id) => nest_of(run, ask_name, label, host, call_id),
        },
        on_decided: (name, record, call_id) => note_decision(run, name, record, call_id),
        ...(presence === "conversation" && !isolated
          ? {
              on_navigate: (target) => {
                state.opened_page = target;
                host.emit({ conversation_id, run_id: state.run_id, type: "navigate", target });
              },
            }
          : {}),
      });
    const request_for = (tools: EngineTools, history: Pick<History, "summary" | "turns">): EngineRequest => ({
      instructions: instructions.value,
      ...(with_specialists ? { instructions_with_specialists: with_specialists } : {}),
      ...(history.summary ? { summary: history.summary } : {}),
      conversation: history.turns,
      ...(volatile ? { volatile } : {}),
      tools,
      ...(options.limits ? { limits: { max_rounds: options.limits.max_rounds } } : {}),
    });
    // Resolve the harness mode: explicit harness_mode ("step" | "plan" | "direct") wins, else plan_first_setting.
    // SmartHarness runs its own task-tree planner, so neither CODEX harness wraps it.
    const can_wrap = presence === "conversation" && !isolated && !options.tools && found.engine.id !== smartharness_engine_id;
    const raw_mode = String(read_setting(database, harness_mode_setting) ?? "");
    const effective_mode: HarnessMode = !can_wrap
      ? "direct"
      : raw_mode === "step" || raw_mode === "plan" || raw_mode === "direct"
        ? raw_mode
        : read_setting(database, plan_first_setting) !== false
          ? "plan"
          : "direct";
    const count_mutations = (records: ToolCallRecord[]): number => records.reduce((sum, each) => sum + (each.applied_by ? 1 : 0) + count_mutations(each.calls ?? []), 0);
    const engine =
      effective_mode === "step"
        ? harness_engine(found.running, {
            conversation_id,
            user_message: waited ? message_with_volatile(text.trim(), waited) : text.trim(),
            today,
            answer_instructions: answer_instructions(today, mood?.value ?? ""),
            read_memory: () => (has_conversation(host.database(), conversation_id) ? read_working_memory(host.database(), conversation_id) : empty_memory()),
            add_task: (task_text, parent = null, status = "todo", note = "", expect) => {
              const db = host.database();
              if (!has_conversation(db, conversation_id)) return empty_memory();
              const next = update_working_memory(db, conversation_id, (memory) => add_memory_task(memory, { text: task_text, parent, status, note, ...(expect ? { expect } : {}) }));
              host.announce();
              return next;
            },
            set_task_status: (id, status, note) => {
              const db = host.database();
              if (!has_conversation(db, conversation_id)) return empty_memory();
              const next = update_working_memory(db, conversation_id, (memory) => set_memory_task_status(memory, id, status, note));
              host.announce();
              return next;
            },
            add_note: (note_text, kind = "note") => {
              const db = host.database();
              if (!has_conversation(db, conversation_id)) return empty_memory();
              const next = update_working_memory(db, conversation_id, (memory) => add_memory_note(memory, { text: note_text, kind }));
              host.announce();
              return next;
            },
            set_fact: (key, value) => {
              const db = host.database();
              if (!has_conversation(db, conversation_id)) return empty_memory();
              const next = update_working_memory(db, conversation_id, (memory) => set_memory_fact(memory, key, value));
              host.announce();
              return next;
            },
            set_dataset: (key, items, cursor = 0) => {
              const db = host.database();
              if (!has_conversation(db, conversation_id)) return empty_memory();
              const next = update_working_memory(db, conversation_id, (memory) => set_memory_dataset(memory, key, items, cursor));
              host.announce();
              return next;
            },
            set_dataset_cursor: (key, cursor) => {
              const db = host.database();
              if (!has_conversation(db, conversation_id)) return empty_memory();
              const next = update_working_memory(db, conversation_id, (memory) => set_memory_dataset_cursor(memory, key, cursor));
              host.announce();
              return next;
            },
            count_activity: () => ({
              mutations: count_mutations(run.state.tool_calls),
              proposals: has_conversation(host.database(), conversation_id) ? list_proposals_of(host.database(), conversation_id).length : 0,
            }),
            has_waiting_proposals: () =>
              has_conversation(host.database(), conversation_id) && list_proposals_of(host.database(), conversation_id).some((each) => each.status === "waiting"),
          })
        : effective_mode === "plan"
          ? plan_engine(found.running, {
              conversation_id,
              // The planner reads what waited and what became of it with the message, labelled as CODEX's; the answer to a
              // plan's own question is taken as the user wrote it.
              user_message: waited && !read_plan_state(database, conversation_id) ? message_with_volatile(text.trim(), waited) : text.trim(),
              today,
              answer_instructions: answer_instructions(today, mood?.value ?? ""),
              show: (steps) => void Promise.resolve(host.call("set_working_tasks", [conversation_id, steps], "engine")).catch(() => undefined),
              load_waiting: () => (has_conversation(database, conversation_id) ? read_plan_state(database, conversation_id) : null),
              save_waiting: (state) => {
                if (has_conversation(database, conversation_id)) write_plan_state(database, conversation_id, state);
              },
            })
          : found.running;
    host.emit({ conversation_id, run_id: state.run_id, type: "started", engine: state.engine, model: state.model });
    for (const notice of notices) host.emit({ conversation_id, run_id: state.run_id, type: "notice", text: notice });
    const history_of = isolated
      ? async (): Promise<History> => ({ summary: "", turns: [{ role: "user", text: text.trim() }], boundary: null, sources: [] })
      : () => compacted_history(run, host, found.running!, found.engine!.label, request_for(tools_for(null), { summary: "", turns: [] }), { has_outside_content, maker, asked_by: question.id });
    run.done = history_of().then((history) => drive(run, engine.run(request_for(tools_for(history.boundary), history), run.abort.signal), host));
    return { conversation_id, run_id: state.run_id };
  } finally {
    if (chosen !== undefined) starting.delete(chosen);
  }
}

// Reads the user's message against what the last reply left waiting, and clears it: from the user at CODEX's own page, a
// plain yes approves the changes it staged in this conversation, and only those, through the Inbox's own approval, and
// a plain no rejects them; from a token or an MCP client they stay waiting, as resolve_proposal is the page's alone.
// Gives what the run is told of it, or nothing when nothing waited.
async function settle_awaiting(database: SqlDatabase, host: AssistantHost, conversation_id: string, text: string, from_page: boolean): Promise<string> {
  const awaiting = read_awaiting(database, conversation_id);
  if (!awaiting) return "";
  write_awaiting(database, conversation_id, null);
  const answer = answer_of(text);
  const words = prompts.awaiting;
  const staged = new Set(awaiting.proposal_ids);
  const decided: { summary: string; outcome: string }[] = [];
  for (const proposal of list_proposals_of(database, conversation_id).filter((each) => staged.has(each.id))) {
    if (proposal.status !== "waiting") {
      decided.push({ summary: proposal.summary, outcome: words.gone });
      continue;
    }
    if (answer === "other" || !from_page) {
      decided.push({ summary: proposal.summary, outcome: words.waiting });
      continue;
    }
    try {
      const settled = (await host.call("resolve_proposal", [proposal.id, answer === "yes" ? "approve" : "reject"], "page")) as { status: string; result: string };
      decided.push({ summary: proposal.summary, outcome: settled.status === "failed" ? fill(words.failed, { why: settled.result }) : answer === "yes" ? words.done : words.rejected_one });
    } catch (error) {
      decided.push({ summary: proposal.summary, outcome: fill(words.failed, { why: error instanceof Error ? error.message : String(error) }) });
    }
  }
  return awaiting_note(answer, awaiting.question, decided, from_page);
}

// Tools the summariser may use: proposing a blueprint, and changing the guidance given everywhere under the user's
// levels for guidance entries.
const promotion_tools = ["propose_blueprint", "set_guidance"];

// The run's history with its oldest turns folded into the summary when they pass the high mark; whatever goes wrong,
// the whole conversation as screened, for the engine's own fitting to cut.
async function compacted_history(run: Run, host: AssistantHost, engine: Engine, label: string, request: EngineRequest, made: { has_outside_content: boolean; maker: { engine: string; model: string }; asked_by: string }): Promise<History> {
  const { conversation_id, state } = run;
  const base = { conversation_id, run_id: state.run_id };
  const notice = (text: string, kept: boolean) => {
    if (kept) state.notices.push(text);
    host.emit({ ...base, type: "notice", text });
  };
  const promoted: string[] = [];
  const tools = engine_tools({
    database: host.database,
    call: host.call,
    conversation_id,
    presence: run.presence,
    has_outside_content: made.has_outside_content,
    screen: run.screen,
    only: new Set(promotion_tools),
    maker: made.maker,
    engine_label: label,
    signal: run.abort.signal,
    asked_by: made.asked_by,
    run_id: state.run_id,
    on_decided: (name, record) => void promoted.push(`${name}:${record.outcome}`),
  });
  try {
    const history = await prepare_history({
      database: host.database(),
      conversation_id,
      screen: run.screen,
      engine,
      label,
      request,
      tools,
      signal: run.abort.signal,
      notice,
      usage: (input_tokens, output_tokens) => {
        run.usage.input_tokens += input_tokens;
        run.usage.output_tokens += output_tokens;
      },
    });
    const proposed = promoted.filter((each) => each.endsWith(":proposed") || each.startsWith("propose_")).length;
    const kept = promoted.filter((each) => each === "set_guidance:ran").length;
    if (proposed > 0) notice(`While summarising, the assistant proposed keeping ${proposed === 1 ? "one lasting note" : `${proposed} lasting notes`}; ${proposed === 1 ? "it waits" : "they wait"} for your approval.`, true);
    if (kept > 0) notice("While summarising, the assistant added a lasting note to the guidance given everywhere, as your action policy allows.", true);
    return history;
  } catch (error) {
    notice(`Summarising earlier messages failed (${error instanceof Error ? error.message : String(error)}), so the model reads the conversation shortened to fit its window, as before.`, true);
    const turns = screened_turns(host.database(), conversation_id, run.screen).turns;
    return { summary: "", turns, boundary: null, sources: [] };
  }
}

// What the policy made of a call, kept with the call the engine announced under that id (or name when no id was given);
// gives back the call's id.
function note_decision(run: Run, name: string, record: Pick<ToolCallRecord, "outcome" | "applied_by" | "proposal_id" | "undo">, call_id?: string): string {
  const call = (call_id ? run.state.tool_calls.find((each) => each.id === call_id) : undefined) ?? run.state.tool_calls.find((each) => each.name === name && each.outcome === "pending");
  if (call) {
    Object.assign(call, record);
    return call.id;
  }
  const id = call_id || `codex_${run.state.tool_calls.length + 1}`;
  run.state.tool_calls.push({ id, name, arguments: {}, result: "", is_error: false, text_at: run.state.text.length, ...record });
  return id;
}

// The ask call being made under this id (or name when no id was given), whose specialist's calls go under it and reach
// open pages as it changes, its thinking and text streamed to them a few times a second.
function nest_of(run: Run, ask_name: string, label: string, host: AssistantHost, call_id?: string): Nest | null {
  const call = (call_id ? run.state.tool_calls.find((each) => each.id === call_id) : undefined) ?? run.state.tool_calls.findLast((each) => each.name === ask_name && each.outcome === "pending");
  if (!call) return null;
  const calls = (call.calls ??= []);
  const base = { conversation_id: run.conversation_id, run_id: run.state.run_id, call_id: call.id };
  // Its thinking is kept as it is sent, so a page loading the run meanwhile and the events after agree.
  const stream = stream_throttle((piece) => {
    if (piece.kind === "reasoning") call.thinking = add_thinking(call.thinking ?? [], piece.text, 0, piece.calls_before);
    host.emit({ ...base, type: piece.kind === "reasoning" ? "specialist_reasoning" : "specialist_text", text: piece.text, calls_before: piece.calls_before });
  });
  host.emit({ ...base, type: "specialist_started", label });
  return {
    calls,
    // A specialist's text is not kept, so its thinking is placed among its calls alone.
    thought: (text) => stream.add({ kind: "reasoning", text, calls_before: calls.length }),
    wrote: (text) => stream.add({ kind: "text", text, calls_before: calls.length }),
    // A call it is writing reaches open pages alone, never kept.
    writing: (draft) => host.emit({ conversation_id: run.conversation_id, run_id: run.state.run_id, type: "tool_call_writing", call_id: draft.id, name: draft.name, arguments: draft.arguments, length: draft.length, ask_id: call.id }),
    written: (id) => host.emit({ conversation_id: run.conversation_id, run_id: run.state.run_id, type: "tool_call_dropped", call_id: id, ask_id: call.id }),
    // What streamed so far goes first, so the call sent after it already holds that thinking.
    changed: () => {
      stream.flush();
      host.emit({ conversation_id: run.conversation_id, run_id: run.state.run_id, type: "tool_result", call: structuredClone(call) });
    },
  };
}

// Counts one model round, the run's own or a specialist's, and stops the run at a background job's limits; true once stopped.
function count_usage(run: Run, input_tokens: number, output_tokens: number): boolean {
  const { usage } = run;
  const limits = run.options.limits;
  usage.input_tokens += input_tokens;
  usage.output_tokens += output_tokens;
  usage.rounds += 1;
  if (limits?.max_tokens !== undefined && usage.input_tokens + usage.output_tokens >= limits.max_tokens) run.stopped_by = "tokens";
  // The engine is asked to stop at the round limit; one that goes past it anyway is stopped here.
  else if (limits && usage.rounds > limits.max_rounds) run.stopped_by = "rounds";
  if (!run.stopped_by) return false;
  run.abort.abort();
  return true;
}

// Each call's place in the text as kept, which loses the streamed text's leading spaces.
export function placed_in(streamed: string, kept: string, calls: ToolCallRecord[]): ToolCallRecord[] {
  const lead = streamed.length - streamed.trimStart().length;
  return calls.map((call) => (call.text_at === undefined ? call : { ...call, text_at: Math.max(0, Math.min(kept.length, call.text_at - lead)) }));
}

// Each stretch of thinking's place in the text as kept, as for the calls.
export function thinking_placed_in(streamed: string, kept: string, thinking: ThinkingPiece[]): ThinkingPiece[] {
  const lead = streamed.length - streamed.trimStart().length;
  return thinking.map((piece) => ({ ...piece, text_at: Math.max(0, Math.min(kept.length, piece.text_at - lead)) }));
}

// The calls as kept without their specialists' thinking, for when the Keep thinking setting is off.
function without_thinking(calls: ToolCallRecord[]): ToolCallRecord[] {
  return calls.map(({ thinking: _thinking, ...call }) => (call.calls ? { ...call, calls: without_thinking(call.calls) } : call));
}

// Whether a reply's thinking is kept with it; on unless the user turned it off.
export function keeps_thinking(database: SqlDatabase): boolean {
  return read_setting(database, keep_thinking_setting) !== false;
}

// What a conversation's reply leaves waiting for the user: the changes it staged here and the question it ended on
// asking them to confirm; and, for a reply with no plan asking to confirm a list of changes, that list as the tasks in
// working memory, so the next reply sees what remains.
function leave_waiting(database: SqlDatabase, conversation_id: string, state: RunState, text: string, error: string): void {
  // A plan stopped on its own question carries on with the answer itself, so that question is not one to confirm.
  const question = error || read_plan_state(database, conversation_id) ? "" : confirm_question(text);
  write_awaiting(database, conversation_id, { proposal_ids: staged_proposals(state.tool_calls), question });
  const list = state.plan ? null : confirmed_list(text, read_working_memory(database, conversation_id));
  if (list) update_working_memory(database, conversation_id, (memory) => replace_tasks(memory, list));
}

async function drive(run: Run, events: AsyncIterable<EngineEvent>, host: AssistantHost): Promise<void> {
  const { conversation_id, state } = run;
  const base = { conversation_id, run_id: state.run_id };
  let final_text: string | null = null;
  let error = "";
  let error_detail = "";
  const limits = run.options.limits;
  try {
    for await (const event of events) {
      if (run.abort.signal.aborted) break;
      if (event.type === "text") {
        state.text += event.text;
        host.emit({ ...base, type: "text", text: event.text });
      } else if (event.type === "reasoning") {
        // Placed where the reply stands now, so each stretch shows where it happened.
        state.thinking = add_thinking(state.thinking, event.text, state.text.length, state.tool_calls.length);
        host.emit({ ...base, type: "reasoning", text: event.text });
      } else if (event.type === "notice") {
        state.notices.push(event.text);
        host.emit({ ...base, type: "notice", text: event.text });
      } else if (event.type === "tool_call_writing") {
        // Only ever heard by open pages: never kept in the run, the reply or anything sent to a model.
        host.emit({ ...base, type: "tool_call_writing", call_id: event.id, name: event.name, arguments: event.arguments, length: event.length });
      } else if (event.type === "tool_call_dropped") {
        host.emit({ ...base, type: "tool_call_dropped", call_id: event.id });
      } else if (event.type === "tool_call") {
        const call: ToolCallRecord = { id: event.id, name: event.name, arguments: event.arguments, result: "", is_error: false, outcome: "pending", text_at: state.text.length };
        state.tool_calls.push(call);
        host.emit({ ...base, type: "tool_call", call: { ...call } });
      } else if (event.type === "tool_result") {
        const call = state.tool_calls.find((each) => each.id === event.id);
        if (!call) continue;
        Object.assign(call, { result: event.result, is_error: event.is_error });
        if (call.outcome === "pending") call.outcome = event.is_error ? "failed" : "ran";
        host.emit({ ...base, type: "tool_result", call: { ...call } });
      } else if (event.type === "usage") {
        // A background job stops at its limits, whatever the engine would do next.
        if (count_usage(run, event.input_tokens, event.output_tokens)) break;
      } else if (event.type === "plan") {
        state.plan = event.record;
      } else if (event.type === "done") {
        final_text = event.text;
        break;
      } else {
        error = event.message;
        error_detail = event.detail ?? "";
        break;
      }
    }
  } catch (thrown) {
    error = thrown instanceof Error ? thrown.message : String(thrown);
  }
  const { rounds, input_tokens, output_tokens } = run.usage;
  // The engine's own round limit, when a job set it lower, counts as the job's limit.
  if (limits && !run.stopped_by && error && rounds >= limits.max_rounds) run.stopped_by = "rounds";
  const stops: Record<RunEnd["stopped_by"], string> = {
    "": "Stopped.",
    tokens: `Stopped: it reached its limit of ${(limits?.max_tokens ?? 0).toLocaleString("en")} tokens for one run.`,
    rounds: `Stopped: it reached its limit of ${limits?.max_rounds ?? 0} rounds for one run.`,
    gave_way: "Stopped to give way to a conversation; it runs again at its next turn.",
  };
  if (run.abort.signal.aborted || run.stopped_by) [error, error_detail] = [stops[run.stopped_by], ""];
  else if (final_text === null && !error) error = "The engine stopped without an answer.";
  // A reply cut short with tasks still open says how to go on from where its working memory stands.
  if (error && error !== "Stopped." && run.presence === "conversation" && !run.options.isolated && has_conversation(host.database(), conversation_id) && read_working_memory(host.database(), conversation_id).tasks.some(is_open_task)) {
    error = `${error} Its working memory keeps where it got to: send “carry on” to go on from there.`;
  }
  for (const call of state.tool_calls) if (call.outcome === "pending") call.outcome = "failed";
  // Gone before the pages hear of the end, so a page loading the conversation then finds the message and no run.
  runs.delete(conversation_id);
  reply_ended();
  if (run.screen.is_hosted) {
    try {
      const { screen } = run;
      record_hosted_send(host.database(), { run_id: state.run_id, conversation_id, engine: state.engine, model: state.model, included: counts_of(screen, screen.included), withheld: counts_of(screen, screen.withheld) });
    } catch (thrown) {
      console.warn("hosted log:", thrown);
    }
  }
  try {
    // A conversation deleted while its reply was written, on its own or with its last context, keeps nothing.
    if (!has_conversation(host.database(), conversation_id)) return;
    settle_reply_mood(host.database(), conversation_id, state.run_id, read_sources(run.screen));
    const closing = run.options.closing_note?.(state.tool_calls);
    if (closing) {
      state.notices.push(closing);
      host.emit({ ...base, type: "notice", text: closing });
    }
    const text = (final_text ?? state.text).trim();
    if (run.presence === "conversation" && !run.options.isolated && !run.options.tools) leave_waiting(host.database(), conversation_id, state, text, error);
    const keep = keeps_thinking(host.database());
    const calls = placed_in(state.text, text, state.tool_calls);
    if (run.presence === "conversation" && !run.options.isolated && !error && !state.opened_page) {
      const target = resolve_reply_page(host.database(), calls, text, conversation_id);
      if (target) {
        state.opened_page = target;
        host.emit({ ...base, type: "navigate", target });
      }
    }
    add_message(host.database(), {
      conversation_id,
      role: "assistant",
      text,
      engine: state.engine,
      model: state.model,
      tool_calls: keep ? calls : without_thinking(calls),
      thinking: keep ? thinking_placed_in(state.text, text, state.thinking) : [],
      error,
      error_detail,
      notices: state.notices,
      input_tokens,
      output_tokens,
      sources: read_sources(run.screen),
      ...(state.plan ? { plan: state.plan } : {}),
    });
  } finally {
    host.emit({ ...base, type: "finished", error, ...(error_detail ? { error_detail } : {}) });
    host.announce();
    run.options.on_end?.({ run_id: state.run_id, conversation_id, engine: state.engine, model: state.model, rounds, input_tokens, output_tokens, tool_calls: state.tool_calls, error, stopped_by: run.stopped_by });
  }
}
