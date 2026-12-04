// Step-at-a-time working-memory harness for small local models: wraps any Engine so control flow stays in code,
// working memory holds the mutable task tree, every model call starts with a fresh window, lists are mapped in code
// one item at a time, and every step outcome is verified deterministically before advancing.

// ── Imports ──────────────────────────────────────────────────────────────────

import { untrusted_block } from "@x-tech-laboratories/x-app/untrusted_text";

import type { Engine, EngineEvent, EngineRequest, EngineTools, ToolDefinition, ToolOutcome } from "../engines/engine.ts";
import { fill, prompts } from "../prompts/prompts.ts";
import { match_template } from "./harness_templates.ts";
import { open_page_tool } from "./navigation.ts";
import { compact_memory_view, extract_list_items, fast_route, grounding_problems, should_search_before_answering, should_search_before_asking, should_use_work_loop, verify_step_outcome } from "./harness_verify.ts";
import { current_task, type TaskExpectation, type TaskStatus, type WorkingMemory } from "./working_memory.ts";

// ── Host ─────────────────────────────────────────────────────────────────────

export interface ActivityCounts {
  mutations: number;
  proposals: number;
}

export interface HarnessHost {
  conversation_id: string;
  user_message: string;
  today: string;
  answer_instructions: string;
  // Live working memory read and atomic mutations (updates the store so the page follows along).
  read_memory(): WorkingMemory;
  add_task(text: string, parent?: string | null, status?: TaskStatus, note?: string, expect?: TaskExpectation): WorkingMemory;
  set_task_status(id: string, status: TaskStatus, note?: string): WorkingMemory;
  add_note(text: string, kind?: "note" | "decision"): WorkingMemory;
  // Optional persisted scratchpad facts and resumable map datasets (fall back to in-turn memory when omitted).
  set_fact?(key: string, value: string): WorkingMemory;
  set_dataset?(key: string, items: unknown[], cursor?: number): WorkingMemory;
  set_dataset_cursor?(key: string, cursor: number): WorkingMemory;
  // Live mutation and proposal counts in this conversation, for deterministic verification.
  count_activity(): ActivityCounts;
  has_waiting_proposals(): boolean;
  // Maximum step iterations per turn (defaults to 16).
  max_steps?: number;
}

export const default_max_steps = 16;
export const max_map_items = 80;
const max_input_chars = 6000;

// ── Tool Schemas ─────────────────────────────────────────────────────────────

export const choose_route_name = "choose_route";
export const next_action_name = "next_action";
export const give_item_result_name = "give_item_result";
export const skip_item_name = "skip_item";
export const tree_read_label = "tree_read";
export const page_label = "page";

const tree_read_tool_names: ReadonlySet<string> = new Set(["list_nodes", "list_node_items", "get_node_path", "search_index"]);
const excluded_apply_tools: ReadonlySet<string> = new Set(["write_task", "write_note", "clear_working_memory", "set_mood", open_page_tool.name, "read_tool_result", "list_earlier_messages"]);
const preferred_apply_tools: ReadonlySet<string> = new Set(["move_item", "add_item_to_contexts", "set_item_note", "merge_nodes", "remove_node", "archive_node"]);

export const choose_route_tool: ToolDefinition = {
  name: choose_route_name,
  description: "Chooses how CODEX handles this message: answer directly, ask one clarifying question, call one specialist, or run step-at-a-time working memory.",
  parameters: {
    type: "object",
    properties: {
      route: { type: "string", enum: ["answer", "ask", "single", "work"] },
      agent: { type: "string", description: "For route=single, the specialist label (without ask_)." },
      brief: { type: "string", description: "For route=single, the self-contained brief for the specialist." },
      question: { type: "string", description: "For route=ask, the single clarifying question to ask the user." },
    },
    required: ["route"],
  },
};

export const next_action_tool: ToolDefinition = {
  name: next_action_name,
  description: "Chooses the single next atomic action over working memory.",
  parameters: {
    type: "object",
    properties: {
      kind: { type: "string", enum: ["add_tasks", "run_agent", "map_items", "ask_user", "finish"] },
      tasks: { type: "array", items: { type: "string" }, description: "For add_tasks: 1 to 5 short atomic task descriptions." },
      expect: { type: "string", enum: ["read", "write", "map"], description: "Expected step effect: write requires a real mutation or staged proposal." },
      parent_id: { type: "string", description: "Optional parent task id when splitting a task into child tasks." },
      task_id: { type: "string", description: "Task id this action works on; defaults to the current open task." },
      agent: { type: "string", description: "Specialist label (without ask_) for run_agent or optional specialist map_items." },
      brief: { type: "string", description: "Focused self-contained brief for run_agent." },
      input_key: { type: "string", description: "Optional stored dataset key whose value is passed fenced into the step." },
      save_as: { type: "string", description: "Optional dataset key to store this step's output under." },
      source: { type: "string", description: "For map_items: stored list dataset key to iterate over in code." },
      apply_tool: { type: "string", description: "For map_items: exact tool name (e.g. move_item, x_tasks__add_task) applied directly per item." },
      instruction: { type: "string", description: "For map_items: short instruction applied to each item." },
      question: { type: "string", description: "For ask_user: the single question to ask the user." },
      facts: { type: "object", additionalProperties: { type: "string" }, description: "Optional exact key-value facts (numbers, IDs, paths) to persist in working memory." },
      note: { type: "string", description: "Optional short decision/finding note to record in working memory." },
    },
    required: ["kind"],
  },
};

export const give_item_result_tool: ToolDefinition = {
  name: give_item_result_name,
  description: "Returns the processed result for this single item.",
  parameters: {
    type: "object",
    properties: {
      output: { type: "string", description: "Concise result for this single item." },
      skip: { type: "boolean", description: "True if this item should be omitted from the aggregated list." },
    },
    required: ["output"],
  },
};

export const skip_item_tool: ToolDefinition = {
  name: skip_item_name,
  description: "Skips this item when no tool call should be executed for it.",
  parameters: {
    type: "object",
    properties: {
      reason: { type: "string", description: "Short reason for skipping this item." },
    },
  },
};

// ── Specialists Discovery ────────────────────────────────────────────────────

interface OfferedAgent {
  label: string;
  ask_name: string;
  use: string;
  read_only_tree?: boolean;
  open_page?: boolean;
}

function describe_agent(text: string, max = 360): string {
  const flat = text.replace(/<\/?untrusted-data>/g, " ").replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

function tree_read_definitions(tools: EngineTools): ToolDefinition[] {
  return tools.definitions.filter((definition) => tree_read_tool_names.has(definition.name));
}

function agents_of(tools: EngineTools): OfferedAgent[] {
  const source = tools.specialists?.definitions ?? tools.definitions;
  const asks: OfferedAgent[] = source
    .filter((definition) => definition.name.startsWith("ask_"))
    .map((definition) => ({
      label: definition.name.slice(4),
      ask_name: definition.name,
      use: describe_agent(definition.description),
    }));
  const read_defs = tree_read_definitions(tools);
  if (asks.length > 0 && read_defs.some((d) => d.name === "list_nodes") && read_defs.some((d) => d.name === "list_node_items")) {
    asks.unshift({
      label: tree_read_label,
      ask_name: tree_read_label,
      use: "Read-only tree lookup with 4 tools (list_nodes, list_node_items, get_node_path, search_index): use FIRST for any question about the user's projects, tasks, priorities, what to work on, nodes, parent paths from Global, filed items, or appointments.",
      read_only_tree: true,
    });
  }
  const open_page_def = tools.definitions.find((d) => d.name === open_page_tool.name);
  if (asks.length > 0 && open_page_def) {
    asks.push({
      label: page_label,
      ask_name: open_page_tool.name,
      use: "Opens a CODEX page in the main view beside the chat (node/context by id or name, inbox, notes, graph, blueprints, guidance, jobs, search, working-memory, or history) when the user explicitly asks to open or view a page.",
      open_page: true,
    });
  }
  return asks;
}

function resolve_apply_tool(tools: EngineTools, given: unknown): ToolDefinition | null {
  if (typeof given !== "string") return null;
  const clean = given.trim().toLowerCase();
  if (!clean || clean.startsWith("ask_") || excluded_apply_tools.has(clean)) return null;
  return tools.definitions.find((definition) => definition.name.toLowerCase() === clean) ?? null;
}

function suggested_apply_tools(tools: EngineTools): string[] {
  const names: string[] = [];
  for (const definition of tools.definitions) {
    if (definition.name.startsWith("ask_") || excluded_apply_tools.has(definition.name)) continue;
    const is_plugin_action = definition.name.includes("__") && !/__((list|get|search|read)_)/.test(definition.name);
    if (preferred_apply_tools.has(definition.name) || is_plugin_action) names.push(definition.name);
  }
  return names.slice(0, 10);
}

function agent_lines(agents: OfferedAgent[]): string {
  return agents.length > 0 ? agents.map((agent) => `- ${agent.label}: ${agent.use}`).join("\n") : "(none)";
}

function normalize_agent_label(text: string): string {
  return text.trim().toLowerCase().replace(/^ask_/, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function resolve_agent(agents: OfferedAgent[], given: unknown): OfferedAgent | null {
  if (typeof given !== "string") return null;
  const clean = normalize_agent_label(given);
  return agents.find((agent) => normalize_agent_label(agent.label) === clean) ?? null;
}

// ── Fresh Single-Call Runner ─────────────────────────────────────────────────

function no_tools(): EngineTools {
  return {
    definitions: [],
    core: [],
    call: async () => ({ result: "No tools are offered in this step.", is_error: true }),
  };
}

function single_tool(definition: ToolDefinition, on_call: (args: Record<string, unknown>) => { ok: boolean; reply: string }): EngineTools {
  return {
    definitions: [definition],
    core: [definition],
    call: async (name, args) => {
      if (name !== definition.name) return { result: `Only ${definition.name} is offered here.`, is_error: true };
      const outcome = on_call(args);
      return { result: outcome.reply, is_error: !outcome.ok };
    },
  };
}

function clip(text: string, max = max_input_chars): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}… (${text.length - max + 1} chars omitted)`;
}

// Strips trailing direct-loop reminders appended by tool_calls.ts so harness task notes stay crisp for small windows.
function clean_tool_output(text: string): string {
  return text
    .replace(/\n\[(?:Working memory:|You are making changes|If this job has several)[^\]]*\]\s*$/gm, "")
    .replace(/<\/?untrusted-data>/g, "")
    .trim();
}

function normalize_dataset_key(given: unknown): string {
  return typeof given === "string" ? given.trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "") : "";
}

function format_dataset_value(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

// Runs one fresh call of the inner engine, forwarding usage/thinking/writing events and returning final text.
// When stop_when becomes true (e.g. a single-tool call was captured), returns immediately to skip an unnecessary next round.
async function* fresh_call(
  inner: Engine,
  request: EngineRequest,
  signal: AbortSignal,
  forward_text: boolean,
  out: { text: string; error: string },
  stop_when?: () => boolean,
  forward_tools = false,
): AsyncGenerator<EngineEvent> {
  let done_text = "";
  let streamed = "";
  for await (const event of inner.run(request, signal)) {
    if (event.type === "usage" || event.type === "reasoning" || event.type === "notice") yield event;
    else if (forward_tools && (event.type === "tool_call" || event.type === "tool_result")) yield event;
    else if (event.type === "text") {
      streamed += event.text;
      if (forward_text) yield event;
    } else if (event.type === "done") {
      done_text = event.text;
    } else if (event.type === "error") {
      out.error = event.message;
      yield event;
      return;
    }
    if (stop_when?.()) return;
  }
  out.text = done_text || streamed;
}

// Reconstructs the effective user request on multi-turn follow-ups ("carry on", "yes") so fresh micro-calls never lose the goal.
function effective_request(request: EngineRequest, host: HarnessHost): string {
  const earlier = request.conversation.slice(0, -1);
  if (earlier.length === 0) return host.user_message;
  const recent = earlier
    .slice(-4)
    .map((turn) => `${turn.role === "user" ? "User" : "Assistant"}: ${clip(turn.text.replace(/\s+/g, " ").trim(), 400)}`)
    .join("\n");
  return `Earlier in this conversation:\n${recent}\n\nLatest user message: ${host.user_message}`;
}

const generic_followup_question = /^(what would you like( me)? to do next|how would you like to proceed|is there anything else|anything else|what next)\??$/i;

// ── Route & Step Calls ───────────────────────────────────────────────────────

interface ChosenRoute {
  route: "answer" | "ask" | "single" | "work";
  agent?: string;
  brief?: string;
  question?: string;
}

function route_tool_for(agents: OfferedAgent[]): ToolDefinition {
  const labels = agents.map((agent) => agent.label);
  return {
    ...choose_route_tool,
    parameters: {
      ...choose_route_tool.parameters,
      properties: {
        ...(choose_route_tool.parameters.properties as Record<string, unknown>),
        agent: {
          type: "string",
          ...(labels.length > 0 ? { enum: labels } : {}),
          description: "For route=single, the specialist label (without ask_).",
        },
      },
    },
  };
}

function action_tool_for(agents: OfferedAgent[]): ToolDefinition {
  const labels = agents.map((agent) => agent.label);
  return {
    ...next_action_tool,
    parameters: {
      ...next_action_tool.parameters,
      properties: {
        ...(next_action_tool.parameters.properties as Record<string, unknown>),
        agent: {
          type: "string",
          ...(labels.length > 0 ? { enum: labels } : {}),
          description: "Specialist label (without ask_) for run_agent or optional specialist map_items.",
        },
      },
    },
  };
}

async function* classify_route(
  inner: Engine,
  agents: OfferedAgent[],
  today: string,
  user_request: string,
  signal: AbortSignal,
  out: { chosen: ChosenRoute | null; error: string },
): AsyncGenerator<EngineEvent> {
  const instructions = prompts.harness.router.join("\n").replace("{agents}", agent_lines(agents));
  let captured: ChosenRoute | null = null;
  const tools = single_tool(route_tool_for(agents), (args) => {
    const route = args.route;
    if (route !== "answer" && route !== "ask" && route !== "single" && route !== "work") {
      return { ok: false, reply: "route must be one of answer, ask, single, work." };
    }
    if (route === "single") {
      if (!resolve_agent(agents, args.agent)) {
        return { ok: false, reply: `Unknown specialist "${String(args.agent ?? "")}". Valid labels: ${agents.map((each) => each.label).join(", ")}.` };
      }
      if (typeof args.brief !== "string" || !args.brief.trim()) {
        return { ok: false, reply: "route=single requires a non-empty brief." };
      }
    }
    captured = {
      route,
      ...(typeof args.agent === "string" ? { agent: args.agent } : {}),
      ...(typeof args.brief === "string" ? { brief: args.brief } : {}),
      ...(typeof args.question === "string" ? { question: args.question } : {}),
    };
    return { ok: true, reply: prompts.harness.router_kept };
  });
  const call_out = { text: "", error: "" };
  yield* fresh_call(
    inner,
    {
      instructions,
      conversation: [{ role: "user", text: `Today is ${today}.\nUser message: ${user_request}` }],
      tools,
      limits: { max_rounds: 3, max_tokens: 512 },
    },
    signal,
    false,
    call_out,
    () => captured !== null,
  );
  out.error = call_out.error;
  out.chosen = captured;
}

interface DatasetEntry {
  items: unknown[];
  cursor: number;
  raw?: string;
}

interface NextAction {
  kind: "add_tasks" | "run_agent" | "map_items" | "ask_user" | "finish";
  tasks?: string[];
  expect?: TaskExpectation;
  parent_id?: string;
  task_id?: string;
  agent?: string;
  brief?: string;
  input_key?: string;
  save_as?: string;
  source?: string;
  apply_tool?: string;
  instruction?: string;
  question?: string;
  facts?: Record<string, string>;
  note?: string;
}

function parse_expect(given: unknown): TaskExpectation | undefined {
  return given === "read" || given === "write" || given === "map" ? given : undefined;
}

function parse_facts(given: unknown): Record<string, string> | undefined {
  if (!given || typeof given !== "object" || Array.isArray(given)) return undefined;
  const entries = Object.entries(given as Record<string, unknown>)
    .map(([k, v]): [string, string] => [k.trim(), v === null || v === undefined ? "" : String(v).trim()])
    .filter(([k, v]) => Boolean(k && v));
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function facts_block(memory: WorkingMemory): string {
  const entries = Object.entries(memory.facts ?? {});
  return entries.length > 0 ? entries.map(([k, v]) => `- ${k}: ${v}`).join("\n") : "(none)";
}

async function* decide_next_action(
  inner: Engine,
  agents: OfferedAgent[],
  request_tools: EngineTools,
  today: string,
  user_request: string,
  memory: WorkingMemory,
  datasets: ReadonlyMap<string, DatasetEntry>,
  last_outcome: string,
  signal: AbortSignal,
  out: { action: NextAction | null; error: string },
): AsyncGenerator<EngineEvent> {
  const apply_examples = suggested_apply_tools(request_tools);
  const instructions = prompts.harness.decider
    .join("\n")
    .replace("{agents}", agent_lines(agents))
    .replace("{apply_tools}", apply_examples.length > 0 ? apply_examples.join(", ") : "none");
  const dataset_summary =
    datasets.size === 0
      ? "none"
      : [...datasets.entries()]
          .map(([key, entry]) =>
            entry.items.length > 0
              ? `${key} (list of ${entry.items.length} items${entry.cursor > 0 ? `, ${entry.cursor} done` : ""})`
              : `${key} (text)`,
          )
          .join(", ");
  const prompt = fill(prompts.harness.decider_prompt, {
    today,
    request: user_request,
    memory: compact_memory_view(memory),
    datasets: dataset_summary,
    last_outcome: last_outcome || "none yet",
  });
  let captured: NextAction | null = null;
  const tools = single_tool(action_tool_for(agents), (args) => {
    const kind = args.kind;
    if (kind !== "add_tasks" && kind !== "run_agent" && kind !== "map_items" && kind !== "ask_user" && kind !== "finish") {
      return { ok: false, reply: "kind must be one of add_tasks, run_agent, map_items, ask_user, finish." };
    }
    if (kind === "add_tasks") {
      const texts = Array.isArray(args.tasks) ? args.tasks.map((each) => String(each ?? "").trim()).filter(Boolean) : [];
      if (texts.length === 0) return { ok: false, reply: "add_tasks requires 1 to 5 non-empty strings in tasks." };
    }
    if (kind === "run_agent" && !resolve_agent(agents, args.agent)) {
      return { ok: false, reply: `Unknown specialist "${String(args.agent ?? "")}". Valid labels: ${agents.map((each) => each.label).join(", ")}.` };
    }
    if (kind === "map_items") {
      const key = normalize_dataset_key(args.source);
      const fallback_key = datasets.size === 1 ? [...datasets.keys()][0]! : "";
      const resolved_key = key && datasets.has(key) ? key : fallback_key;
      if (!resolved_key) {
        const available = datasets.size > 0 ? [...datasets.keys()].join(", ") : "none";
        return { ok: false, reply: `map_items requires source to name an existing stored dataset (available: ${available}).` };
      }
      if (typeof args.instruction !== "string" || !args.instruction.trim()) {
        return { ok: false, reply: "map_items requires a non-empty instruction." };
      }
      if (typeof args.apply_tool === "string" && args.apply_tool.trim() && !resolve_apply_tool(request_tools, args.apply_tool)) {
        return { ok: false, reply: `Unknown apply_tool "${args.apply_tool}". Available examples: ${apply_examples.join(", ")}.` };
      }
    }
    const expect = parse_expect(args.expect);
    const facts = parse_facts(args.facts);
    captured = {
      kind,
      ...(Array.isArray(args.tasks) ? { tasks: args.tasks.map((each) => String(each ?? "").trim()).filter(Boolean).slice(0, 5) } : {}),
      ...(expect ? { expect } : {}),
      ...(typeof args.parent_id === "string" && args.parent_id.trim() ? { parent_id: args.parent_id.trim() } : {}),
      ...(typeof args.task_id === "string" && args.task_id.trim() ? { task_id: args.task_id.trim() } : {}),
      ...(typeof args.agent === "string" ? { agent: args.agent } : {}),
      ...(typeof args.brief === "string" ? { brief: args.brief } : {}),
      ...(typeof args.input_key === "string" ? { input_key: args.input_key } : {}),
      ...(typeof args.save_as === "string" ? { save_as: args.save_as } : {}),
      ...(typeof args.source === "string" ? { source: args.source } : {}),
      ...(typeof args.apply_tool === "string" && args.apply_tool.trim() ? { apply_tool: args.apply_tool.trim() } : {}),
      ...(typeof args.instruction === "string" ? { instruction: args.instruction } : {}),
      ...(typeof args.question === "string" ? { question: args.question } : {}),
      ...(facts ? { facts } : {}),
      ...(typeof args.note === "string" && args.note.trim() ? { note: args.note.trim() } : {}),
    };
    return { ok: true, reply: prompts.harness.decider_kept };
  });
  const call_out = { text: "", error: "" };
  yield* fresh_call(
    inner,
    {
      instructions,
      conversation: [{ role: "user", text: prompt }],
      tools,
      limits: { max_rounds: 3, max_tokens: 768 },
    },
    signal,
    false,
    call_out,
    () => captured !== null,
  );
  out.error = call_out.error;
  out.action = captured;
}

// ── Executing One Specialist ─────────────────────────────────────────────────

export interface CapturedTreeItem {
  context_id: string;
  context_name: string;
  item_id: string;
  title: string;
  kind?: string;
}

interface TreeReadCapture {
  facts: Record<string, string>;
  items: CapturedTreeItem[];
}

function parse_first_json(raw: string): unknown {
  const cleaned = clean_tool_output(raw);
  try {
    return JSON.parse(cleaned);
  } catch {
    // Strip any trailing harness notice after the JSON object/array.
    const start = cleaned.search(/[[{]/);
    if (start === -1) return null;
    const open = cleaned[start];
    const close = open === "[" ? "]" : "}";
    let depth = 0;
    let in_string = false;
    let escaped = false;
    for (let i = start; i < cleaned.length; i += 1) {
      const ch = cleaned[i]!;
      if (in_string) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') in_string = false;
        continue;
      }
      if (ch === '"') in_string = true;
      else if (ch === open) depth += 1;
      else if (ch === close) {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(cleaned.slice(start, i + 1));
          } catch {
            return null;
          }
        }
      }
    }
    return null;
  }
}

function capture_tree_read_result(name: string, raw_result: string, capture: TreeReadCapture): void {
  const parsed = parse_first_json(raw_result);
  if (!parsed) return;
  const record_node = (id: unknown, node_name: unknown) => {
    if (typeof id !== "string" || typeof node_name !== "string") return;
    const clean_id = id.trim();
    const clean_name = node_name.trim();
    if (!clean_id || !clean_name || clean_id === "global") return;
    const base_key = `node_${clean_name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "")}`;
    const existing = capture.facts[base_key];
    if (!existing || existing === clean_id) {
      capture.facts[base_key] = clean_id;
    } else {
      capture.facts[`${base_key}_${clean_id.slice(0, 6)}`] = clean_id;
    }
  };
  if (name === "list_nodes" && parsed && typeof parsed === "object") {
    const obj = parsed as { parent?: { id?: unknown; name?: unknown }; nodes?: unknown };
    if (obj.parent) record_node(obj.parent.id, obj.parent.name);
    if (Array.isArray(obj.nodes)) {
      for (const node of obj.nodes) {
        if (node && typeof node === "object") record_node((node as Record<string, unknown>).id, (node as Record<string, unknown>).name);
      }
    }
  } else if (name === "get_node_path" && Array.isArray(parsed)) {
    for (const node of parsed) {
      if (node && typeof node === "object") record_node((node as Record<string, unknown>).id, (node as Record<string, unknown>).name);
    }
  } else if (name === "list_node_items" && parsed && typeof parsed === "object") {
    const obj = parsed as { node?: { id?: unknown; name?: unknown }; items?: unknown };
    const ctx_id = typeof obj.node?.id === "string" ? obj.node.id.trim() : "";
    const ctx_name = typeof obj.node?.name === "string" ? obj.node.name.trim() : "";
    if (ctx_id && ctx_name) record_node(ctx_id, ctx_name);
    if (ctx_id && Array.isArray(obj.items)) {
      for (const raw_item of obj.items) {
        if (!raw_item || typeof raw_item !== "object") continue;
        const item = raw_item as Record<string, unknown>;
        if (typeof item.id !== "string" || !item.id.trim()) continue;
        capture.items.push({
          context_id: ctx_id,
          context_name: ctx_name,
          item_id: item.id.trim(),
          title: typeof item.title === "string" ? item.title : item.id.trim(),
          ...(typeof item.kind === "string" && item.kind ? { kind: item.kind } : {}),
        });
      }
    }
  }
}

async function* call_specialist(
  inner: Engine,
  tools: EngineTools,
  call_id: string,
  agent: OfferedAgent,
  brief: string,
  input_value: unknown,
  signal: AbortSignal,
  out: { outcome: ToolOutcome; tree_capture?: TreeReadCapture },
): AsyncGenerator<EngineEvent> {
  const full_brief =
    input_value === undefined
      ? brief
      : `${brief}\n\nRelevant input data:\n${untrusted_block(clip(format_dataset_value(input_value)))}`;
  if (agent.open_page) {
    const open_def = tools.definitions.find((d) => d.name === open_page_tool.name);
    if (!open_def) {
      out.outcome = { result: "open_page tool is not available.", is_error: true };
      return;
    }
    let opened = false;
    let last_outcome: ToolOutcome | null = null;
    const page_tools: EngineTools = {
      definitions: [open_def],
      core: [open_def],
      call: async (name, args, id) => {
        if (name !== open_page_tool.name) return { result: `Only ${open_page_tool.name} is offered here.`, is_error: true };
        const outcome = await tools.call(name, args, id);
        last_outcome = outcome;
        if (!outcome.is_error) opened = true;
        return outcome;
      },
    };
    const page_out = { text: "", error: "" };
    yield* fresh_call(
      inner,
      {
        instructions: prompts.harness.page_instructions,
        conversation: [{ role: "user", text: full_brief }],
        tools: page_tools,
        limits: { max_rounds: 3 },
      },
      signal,
      false,
      page_out,
      () => opened,
      true,
    );
    const chosen = last_outcome as ToolOutcome | null;
    out.outcome = chosen ?? { result: page_out.error || page_out.text || "Could not open the requested page.", is_error: true };
    return;
  }
  // Lightweight 4-tool read-only tree mode: runs in ~900 tokens with zero write tools and auto-grounds node IDs/items.
  if (agent.read_only_tree) {
    const capture: TreeReadCapture = { facts: {}, items: [] };
    const read_defs = tree_read_definitions(tools);
    const read_tools: EngineTools = {
      definitions: read_defs,
      core: read_defs,
      call: async (name, args, id) => {
        if (!tree_read_tool_names.has(name)) return { result: `Only read-only tree tools are offered here (${[...tree_read_tool_names].join(", ")}).`, is_error: true };
        const outcome = await tools.call(name, args, id);
        if (!outcome.is_error) capture_tree_read_result(name, outcome.result, capture);
        return outcome;
      },
    };
    const read_out = { text: "", error: "" };
    yield* fresh_call(
      inner,
      {
        instructions: prompts.harness.tree_read_instructions.join("\n"),
        conversation: [{ role: "user", text: full_brief }],
        tools: read_tools,
        limits: { max_rounds: 10 },
      },
      signal,
      false,
      read_out,
      undefined,
      true,
    );
    out.tree_capture = capture;
    out.outcome = { result: read_out.error || read_out.text, is_error: Boolean(read_out.error) };
    return;
  }
  const args = { request: full_brief, plan_step: true };
  yield { type: "tool_call", id: call_id, name: agent.ask_name, arguments: args };
  const outcome = await tools.call(agent.ask_name, args, call_id);
  yield { type: "tool_result", id: call_id, result: outcome.result, is_error: outcome.is_error };
  out.outcome = outcome;
}

// ── Engine Wrapper ───────────────────────────────────────────────────────────

export function harness_engine(inner: Engine, host: HarnessHost): Engine {
  return {
    label: inner.label,
    model: () => inner.model(),
    is_local: () => inner.is_local?.() ?? false,
    ...(inner.window_tokens ? { window_tokens: () => inner.window_tokens!() } : {}),
    ...(inner.concurrent_calls ? { concurrent_calls: () => inner.concurrent_calls!() } : {}),
    ...(inner.history_room ? { history_room: (request) => inner.history_room!(request) } : {}),

    async *run(request: EngineRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
      const agents = agents_of(request.tools);
      const initial_memory = host.read_memory();
      const quick = fast_route(host.user_message, initial_memory, host.has_waiting_proposals());
      const user_request = effective_request(request, host);

      const listed_titles: string[] = [];
      const record_listed_titles = (items: readonly unknown[]) => {
        for (const item of items) {
          if (item && typeof item === "object" && typeof (item as Record<string, unknown>).title === "string") {
            const title = ((item as Record<string, unknown>).title as string).trim();
            if (title) listed_titles.push(title);
          }
        }
      };

      // Condenses oversized step notes once before falling back to hard clipping, preserving exact facts and names.
      const fit_step_notes = async function* (step_notes: string[], out: { text: string }): AsyncGenerator<EngineEvent> {
        const joined = step_notes.join("\n\n");
        if (joined.length <= max_input_chars) {
          out.text = joined;
          return;
        }
        const condensed_out = { text: "", error: "" };
        const condense_prompt = fill(prompts.harness.condense_prompt, {
          max_chars: max_input_chars,
          results: untrusted_block(clip(joined, max_input_chars * 3)),
        });
        yield* fresh_call(
          inner,
          {
            instructions: host.answer_instructions,
            conversation: [{ role: "user", text: condense_prompt }],
            tools: no_tools(),
            limits: { max_rounds: 1, max_tokens: 1024 },
          },
          signal,
          false,
          condensed_out,
        );
        out.text = !condensed_out.error && condensed_out.text.trim() ? clip(condensed_out.text.trim()) : clip(joined);
      };

      // Helper to synthesize a final answer with a fresh no-tool call, checking grounding once when evidence exists.
      const answer_now = async function* (step_notes: string[], for_approval: boolean): AsyncGenerator<EngineEvent> {
        const memory = host.read_memory();
        const memory_view = compact_memory_view(memory);
        let results_body = "(no tool steps ran)";
        if (step_notes.length > 0) {
          const fitted = { text: "" };
          yield* fit_step_notes(step_notes, fitted);
          results_body = untrusted_block(fitted.text);
        }
        const prompt = fill(for_approval ? prompts.harness.approval_prompt : prompts.harness.answer_prompt, {
          request: user_request,
          memory: memory_view,
          results: results_body,
        });
        const should_verify = step_notes.length > 0 && !for_approval;
        const answer_out = { text: "", error: "" };
        yield* fresh_call(
          inner,
          {
            instructions: host.answer_instructions,
            conversation: [{ role: "user", text: prompt }],
            tools: no_tools(),
            limits: { max_rounds: 1 },
          },
          signal,
          !should_verify,
          answer_out,
        );
        if (answer_out.error) return;
        if (!should_verify) {
          yield { type: "done", text: answer_out.text };
          return;
        }
        const evidence = [memory_view, ...step_notes].join("\n");
        const problems = grounding_problems({
          request: user_request,
          answer: answer_out.text,
          evidence,
          today: host.today,
          listed_titles,
        });
        if (problems.length === 0) {
          yield { type: "text", text: answer_out.text };
          yield { type: "done", text: answer_out.text };
          return;
        }
        const revise_prompt = fill(prompts.harness.revise_answer_prompt, {
          request: user_request,
          memory: memory_view,
          results: results_body,
          draft: answer_out.text,
          problems: problems.map((p) => `- ${p}`).join("\n"),
        });
        const revised_out = { text: "", error: "" };
        yield* fresh_call(
          inner,
          {
            instructions: host.answer_instructions,
            conversation: [{ role: "user", text: revise_prompt }],
            tools: no_tools(),
            limits: { max_rounds: 1 },
          },
          signal,
          true,
          revised_out,
        );
        if (!revised_out.error) yield { type: "done", text: revised_out.text };
      };

      // 1. Fast path: trivial conversational message -> 1 fresh no-tool answer call.
      if (quick === "fast_answer" || agents.length === 0) {
        const out = { text: "", error: "" };
        yield* fresh_call(
          inner,
          {
            instructions: host.answer_instructions,
            conversation: [{ role: "user", text: host.user_message }],
            tools: no_tools(),
            limits: { max_rounds: 1 },
          },
          signal,
          true,
          out,
        );
        if (!out.error) yield { type: "done", text: out.text };
        return;
      }

      // 2. Route classification when not resuming existing working memory.
      let route: ChosenRoute = { route: "work" };
      if (quick === "classify") {
        const routed = { chosen: null as ChosenRoute | null, error: "" };
        yield* classify_route(inner, agents, host.today, user_request, signal, routed);
        if (routed.error) return;
        route = routed.chosen ?? { route: "work" };
      }

      if (route.route === "answer") {
        if (should_search_before_answering(host.user_message)) {
          route = { route: "work" };
        } else {
          const out = { text: "", error: "" };
          const direct_prompt = fill(prompts.harness.direct_answer_prompt, {
            request: user_request,
            agents: agent_lines(agents),
          });
          yield* fresh_call(
            inner,
            {
              instructions: host.answer_instructions,
              conversation: [{ role: "user", text: direct_prompt }],
              tools: no_tools(),
              limits: { max_rounds: 1 },
            },
            signal,
            true,
            out,
          );
          if (!out.error) yield { type: "done", text: out.text };
          return;
        }
      }

      if (route.route === "ask") {
        if (should_search_before_asking(host.user_message)) {
          route = { route: "work" };
        } else {
          const question = (route.question ?? "").trim() || "Could you share a bit more detail before I proceed?";
          yield { type: "text", text: question };
          yield { type: "done", text: question };
          return;
        }
      }

      if (route.route === "single") {
        if (should_use_work_loop(host.user_message, agents.map((a) => a.label))) {
          route = { route: "work" };
        }
      }

      if (route.route === "single") {
        const agent = resolve_agent(agents, route.agent);
        if (agent && route.brief?.trim()) {
          const before = host.count_activity();
          const call_out = { outcome: { result: "", is_error: false } as ToolOutcome };
          yield* call_specialist(inner, request.tools, "h_single_1", agent, route.brief.trim(), undefined, signal, call_out);
          const after = host.count_activity();
          const verified = verify_step_outcome({
            kind: "run_agent",
            result: call_out.outcome.result,
            is_error: call_out.outcome.is_error,
            had_mutation: after.mutations > before.mutations,
            had_proposal: after.proposals > before.proposals,
          });
          const cleaned_single = clean_tool_output(call_out.outcome.result);
          const single_text = cleaned_single || (verified.pause_for_approval ? "Changes were proposed and wait for the user's approval." : call_out.outcome.result);
          const note = verified.ok ? `[${agent.label}] ${single_text}` : `[${agent.label} failed verification: ${verified.reason}]`;
          yield* answer_now([note], verified.pause_for_approval);
          return;
        }
        // Fall through to step-at-a-time loop if single route did not name a valid specialist.
      }

      // 3. Step-at-a-time working-memory loop.
      // Recover checkpoints from earlier turns or interrupted runs: reset orphaned "doing" tasks to "todo" and hydrate
      // completed task notes so resumed runs carry prior evidence without redoing finished work.
      const step_notes: string[] = [];
      let working = initial_memory;
      for (const task of working.tasks) {
        if (task.status === "doing") {
          working = host.set_task_status(task.id, "todo", task.note || "Resumed after interruption.");
        } else if (task.status === "done") {
          step_notes.push(`[checkpoint ${task.id}] ${task.text}${task.note ? `: ${task.note}` : ""}`);
        }
      }
      // When settle_awaiting already resolved waiting proposals before this turn, close waiting tasks so we never re-run them.
      const settled_by_awaiting = host.user_message.startsWith("[CODEX harness notes") && !host.has_waiting_proposals();
      const has_waiting_proposal_task = working.tasks.some((task) => task.status === "waiting" && /\b(propos|approv|waiting for)/i.test(task.note));
      if (settled_by_awaiting || (has_waiting_proposal_task && !host.has_waiting_proposals())) {
        for (const task of working.tasks) {
          if (task.status === "waiting") working = host.set_task_status(task.id, "done", "Settled by user.");
        }
        step_notes.push("[proposals] The user's approval decision was applied.");
        if (!current_task(working)) {
          yield* answer_now(step_notes, false);
          return;
        }
      }

      // Seed phased template tasks for recognized multi-stage jobs when starting with empty working memory.
      if (working.tasks.length === 0) {
        const template = match_template(host.user_message);
        if (template) {
          for (const item of template.tasks) host.add_task(item.text, null, "todo", "", item.expect);
        }
      }

      const max_steps = Math.max(1, host.max_steps ?? default_max_steps);
      const datasets = new Map<string, DatasetEntry>();
      // Hydrate persisted datasets and resume cursors from working memory across turns.
      for (const [key, stored] of Object.entries(working.datasets ?? {})) {
        datasets.set(key, { items: [...stored.items], cursor: stored.cursor ?? 0 });
      }
      const failures = new Map<string, number>();
      const nudged_open_tasks = new Set<string>();
      let last_outcome = "";
      let call_seq = 0;
      let paused_for_approval = false;
      let hit_limit = true;
      let nudged_generic_ask = false;
      let nudged_early_finish = false;

      for (let step = 0; step < max_steps; step += 1) {
        if (signal.aborted) return;
        const memory = host.read_memory();
        const decided = { action: null as NextAction | null, error: "" };
        yield* decide_next_action(inner, agents, request.tools, host.today, user_request, memory, datasets, last_outcome, signal, decided);
        if (decided.error) return;
        const action = decided.action;
        if (!action || action.kind === "finish") {
          if (action?.kind === "finish" && step < max_steps - 1) {
            if (step_notes.length === 0 && !nudged_early_finish) {
              nudged_early_finish = true;
              last_outcome = "No specialist has run yet. Run the appropriate specialist (e.g. tree, tree_read, memory, x_tasks, x_budget, trilium) to handle the user's request before calling finish.";
              continue;
            }
            const open = current_task(memory);
            if (open && open.status === "todo" && !nudged_open_tasks.has(open.id)) {
              nudged_open_tasks.add(open.id);
              last_outcome = `Task ${open.id} ("${clip(open.text, 120)}") is still open. Run the next step for it now, or call finish again if it genuinely does not apply.`;
              continue;
            }
          }
          if (action?.facts) for (const [k, v] of Object.entries(action.facts)) host.set_fact?.(k, v);
          if (action?.note) host.add_note(action.note, "decision");
          hit_limit = false;
          break;
        }
        if (action.facts) for (const [k, v] of Object.entries(action.facts)) host.set_fact?.(k, v);
        if (action.note) host.add_note(action.note, "note");

        if (action.kind === "ask_user") {
          const question = (action.question ?? "").trim();
          if ((!question || generic_followup_question.test(question)) && step < max_steps - 1) {
            if (!nudged_generic_ask) {
              nudged_generic_ask = true;
              last_outcome = "Do not ask a generic follow-up question. Check if every part of the user's request is answered; run the next specialist if anything remains, otherwise call finish.";
              continue;
            }
            hit_limit = false;
            break;
          }
          const final_question = question || "How would you like me to proceed?";
          const target = action.task_id ? memory.tasks.find((each) => each.id === action.task_id) : current_task(memory);
          if (target) host.set_task_status(target.id, "waiting", final_question);
          else host.add_task(final_question, null, "waiting");
          yield { type: "text", text: final_question };
          yield { type: "done", text: final_question };
          return;
        }

        if (action.kind === "add_tasks") {
          const texts = action.tasks ?? [];
          if (texts.length === 0) {
            last_outcome = "add_tasks received no tasks; either add concrete tasks or call finish.";
            continue;
          }
          const parent = action.parent_id && memory.tasks.some((each) => each.id === action.parent_id) ? action.parent_id : null;
          for (const text of texts) host.add_task(text, parent, "todo", "", action.expect);
          last_outcome = `Added ${texts.length} task(s)${parent ? ` beneath ${parent}` : ""}.`;
          continue;
        }

        if (action.kind === "run_agent") {
          const agent = resolve_agent(agents, action.agent);
          if (!agent) {
            last_outcome = `Unknown specialist "${String(action.agent ?? "")}". Valid labels: ${agents.map((each) => each.label).join(", ")}.`;
            continue;
          }
          const target = (action.task_id ? memory.tasks.find((each) => each.id === action.task_id) : current_task(memory)) ?? null;
          const brief = (action.brief ?? "").trim() || target?.text.trim() || "";
          if (!brief) {
            last_outcome = `run_agent for ${agent.label} needs a non-empty brief.`;
            continue;
          }
          if (target) host.set_task_status(target.id, "doing");

          const input_key = normalize_dataset_key(action.input_key);
          const input_entry = input_key ? datasets.get(input_key) : undefined;
          const input_value = input_entry ? (input_entry.items.length > 0 ? input_entry.items : input_entry.raw) : undefined;
          const before = host.count_activity();
          call_seq += 1;
          const call_out: { outcome: ToolOutcome; tree_capture?: TreeReadCapture } = { outcome: { result: "", is_error: false } };
          yield* call_specialist(inner, request.tools, `h_step_${call_seq}`, agent, brief, input_value, signal, call_out);
          const after = host.count_activity();

          // Persist exact node IDs discovered during tree_read into working-memory facts (capped to keep prompts compact).
          if (call_out.tree_capture) {
            for (const [k, v] of Object.entries(call_out.tree_capture.facts).slice(0, 40)) host.set_fact?.(k, v);
          }

          const cleaned = clean_tool_output(call_out.outcome.result);
          const expected = action.expect ?? target?.expect;
          const verified = verify_step_outcome({
            kind: "run_agent",
            result: cleaned,
            is_error: call_out.outcome.is_error,
            had_mutation: after.mutations > before.mutations,
            had_proposal: after.proposals > before.proposals,
            ...(expected ? { expect: expected } : {}),
          });

          if (verified.pause_for_approval) {
            if (target) host.set_task_status(target.id, "waiting", verified.summary);
            else host.add_task(`${agent.label}: ${clip(brief, 80)}`, null, "waiting", verified.summary, expected);
            step_notes.push(`[${agent.label} — waiting for approval] ${cleaned || "Changes were proposed and wait for the user's approval."}`);
            paused_for_approval = true;
            hit_limit = false;
            break;
          }

          if (!verified.ok) {
            const fail_count = (failures.get(agent.label) ?? 0) + 1;
            failures.set(agent.label, fail_count);
            if (target) host.set_task_status(target.id, "failed", verified.reason);
            else host.add_task(`${agent.label}: ${clip(brief, 80)}`, null, "failed", verified.reason, expected);
            step_notes.push(`[${agent.label} failed] ${verified.reason}`);
            if (fail_count >= 3) {
              hit_limit = false;
              break;
            }
            last_outcome =
              fail_count >= 2
                ? `Step on ${agent.label} failed ${fail_count} times (${verified.reason}). Do not repeat the same call; move to another task or call finish.`
                : `Step on ${agent.label} failed verification: ${verified.reason}${verified.should_split ? " Consider splitting it with add_tasks." : ""}`;
            continue;
          }
          failures.delete(agent.label);

          const captured_items = call_out.tree_capture?.items ?? [];
          if (captured_items.length > 0) record_listed_titles(captured_items);
          const list: unknown[] = captured_items.length > 0 ? captured_items : extract_list_items(cleaned);
          if (captured_items.length === 0 && list.length > 0) record_listed_titles(list);
          const save_key = normalize_dataset_key(action.save_as) || (list.length >= 2 ? "last_list" : "");
          if (save_key) {
            if (list.length > 0) {
              datasets.set(save_key, { items: list, cursor: 0 });
              host.set_dataset?.(save_key, list, 0);
            } else {
              datasets.set(save_key, { items: [], cursor: 0, raw: cleaned });
            }
          }
          if (target) host.set_task_status(target.id, "done", verified.summary);
          else host.add_task(`${agent.label}: ${clip(brief, 80)}`, null, "done", verified.summary, expected);
          step_notes.push(`[${agent.label}] ${cleaned}`);
          last_outcome = `Step on ${agent.label} succeeded${save_key && list.length > 0 ? ` (saved ${list.length} items as "${save_key}")` : ""}: ${verified.summary}`;
          continue;
        }

        if (action.kind === "map_items") {
          const requested_key = normalize_dataset_key(action.source);
          const source_key = requested_key && datasets.has(requested_key) ? requested_key : datasets.size === 1 ? [...datasets.keys()][0]! : requested_key;
          const source_entry = source_key ? datasets.get(source_key) : undefined;
          const items = source_entry
            ? (source_entry.items.length > 0 ? source_entry.items : source_entry.raw ? extract_list_items(source_entry.raw) : []).slice(0, max_map_items)
            : [];
          const instruction = (action.instruction ?? "").trim();
          if (items.length === 0 || !instruction) {
            last_outcome = `map_items needs a non-empty stored list (source="${source_key}") and an instruction.`;
            continue;
          }
          const start_index = Math.min(source_entry?.cursor ?? 0, items.length);
          const target = (action.task_id ? memory.tasks.find((each) => each.id === action.task_id) : current_task(memory)) ?? null;
          if (target) host.set_task_status(target.id, "doing", `Mapping ${items.length - start_index} remaining of ${items.length} item(s)`);

          const apply_def = action.apply_tool ? resolve_apply_tool(request.tools, action.apply_tool) : null;
          const specialist = !apply_def && action.agent ? resolve_agent(agents, action.agent) : null;
          const current_facts = facts_block(host.read_memory());
          const outputs: string[] = [];
          let handled = start_index;
          let any_mutation = false;
          let any_proposal = false;

          for (let i = start_index; i < items.length; i += 1) {
            if (signal.aborted) return;
            const item_text = format_dataset_value(items[i]);
            if (apply_def) {
              // Two-phase direct-tool micro-call: only [apply_tool, skip_item] are offered (~300 tokens, 1 round/item).
              const before = host.count_activity();
              let item_done = false;
              let item_skipped = false;
              let item_outcome: ToolOutcome | null = null;
              const pair_tools: EngineTools = {
                definitions: [apply_def, skip_item_tool],
                core: [apply_def, skip_item_tool],
                call: async (name, args, id) => {
                  if (name === skip_item_name) {
                    item_skipped = true;
                    item_done = true;
                    return { result: prompts.harness.map_kept, is_error: false };
                  }
                  if (name !== apply_def.name) {
                    return { result: `Only ${apply_def.name} or ${skip_item_name} is offered here.`, is_error: true };
                  }
                  call_seq += 1;
                  const outcome = await request.tools.call(apply_def.name, args, id || `h_map_${call_seq}`);
                  item_outcome = outcome;
                  // Only stop immediately on success so malformed arguments can retry within max_rounds.
                  if (!outcome.is_error) item_done = true;
                  return outcome;
                },
              };
              const prompt = fill(prompts.harness.map_prompt, {
                instruction,
                facts: current_facts,
                index: i + 1,
                total: items.length,
                item: untrusted_block(clip(item_text, 2000)),
              });
              const item_out = { text: "", error: "" };
              yield* fresh_call(
                inner,
                {
                  instructions: fill(prompts.harness.map_apply_instructions, { tool: apply_def.name }),
                  conversation: [{ role: "user", text: prompt }],
                  tools: pair_tools,
                  limits: { max_rounds: 3, max_tokens: 512 },
                },
                signal,
                false,
                item_out,
                () => item_done,
                true,
              );
              const after = host.count_activity();
              const staged = after.proposals > before.proposals;
              if (after.mutations > before.mutations) any_mutation = true;
              if (staged) any_proposal = true;
              const resolved_outcome = item_outcome as ToolOutcome | null;
              if (item_skipped || (resolved_outcome && !resolved_outcome.is_error)) {
                handled += 1;
                if (source_entry) source_entry.cursor = i + 1;
                host.set_dataset_cursor?.(source_key, i + 1);
                if (!item_skipped && resolved_outcome) outputs.push(clean_tool_output(resolved_outcome.result));
              }
              if (staged) {
                paused_for_approval = true;
                break;
              }
            } else if (specialist) {
              const before = host.count_activity();
              call_seq += 1;
              const call_out = { outcome: { result: "", is_error: false } as ToolOutcome };
              yield* call_specialist(inner, request.tools, `h_map_${call_seq}`, specialist, `${instruction} (item ${i + 1} of ${items.length})`, item_text, signal, call_out);
              const after = host.count_activity();
              const staged = after.proposals > before.proposals;
              if (after.mutations > before.mutations) any_mutation = true;
              if (staged) any_proposal = true;
              if (!call_out.outcome.is_error) {
                handled += 1;
                if (source_entry) source_entry.cursor = i + 1;
                host.set_dataset_cursor?.(source_key, i + 1);
                outputs.push(clean_tool_output(call_out.outcome.result));
              }
              if (staged) {
                paused_for_approval = true;
                break;
              }
            } else {
              let item_result: { output: string; skip: boolean } | null = null;
              const item_tools = single_tool(give_item_result_tool, (args) => {
                if (typeof args.output !== "string") return { ok: false, reply: "output must be a string." };
                item_result = { output: args.output.trim(), skip: args.skip === true };
                return { ok: true, reply: prompts.harness.map_kept };
              });
              const prompt = fill(prompts.harness.map_prompt, {
                instruction,
                facts: current_facts,
                index: i + 1,
                total: items.length,
                item: untrusted_block(clip(item_text, 2000)),
              });
              const item_out = { text: "", error: "" };
              yield* fresh_call(
                inner,
                {
                  instructions: prompts.harness.map_instructions,
                  conversation: [{ role: "user", text: prompt }],
                  tools: item_tools,
                  limits: { max_rounds: 3, max_tokens: 512 },
                },
                signal,
                false,
                item_out,
                () => item_result !== null,
              );
              if (!item_out.error) {
                const resolved = item_result as { output: string; skip: boolean } | null;
                if (resolved) {
                  handled += 1;
                  if (source_entry) source_entry.cursor = i + 1;
                  host.set_dataset_cursor?.(source_key, i + 1);
                  if (!resolved.skip && resolved.output) outputs.push(resolved.output);
                } else if (item_out.text.trim()) {
                  handled += 1;
                  if (source_entry) source_entry.cursor = i + 1;
                  host.set_dataset_cursor?.(source_key, i + 1);
                  outputs.push(item_out.text.trim());
                }
              }
            }
          }

          if (paused_for_approval) {
            if (target) host.set_task_status(target.id, "waiting", `Proposed changes while mapping (${handled}/${items.length} reached).`);
            step_notes.push(`[map_items — waiting for approval] Reached ${handled}/${items.length} items.`);
            hit_limit = false;
            break;
          }

          const verified = verify_step_outcome({
            kind: "map_items",
            result: outputs.join("\n"),
            is_error: false,
            had_mutation: any_mutation,
            had_proposal: any_proposal,
            expected_items: items.length,
            handled_items: handled,
          });
          const save_key = normalize_dataset_key(action.save_as);
          if (save_key) {
            datasets.set(save_key, { items: outputs, cursor: 0 });
            host.set_dataset?.(save_key, outputs, 0);
          }

          if (!verified.ok) {
            if (target) host.set_task_status(target.id, "failed", verified.reason);
            last_outcome = `map_items failed verification: ${verified.reason}`;
            step_notes.push(`[map_items failed] ${verified.reason}`);
          } else {
            if (target) host.set_task_status(target.id, "done", `Mapped ${handled}/${items.length} items (${outputs.length} kept).`);
            last_outcome = `Mapped all ${items.length} items (${outputs.length} outputs kept${save_key ? ` in "${save_key}"` : ""}).`;
            step_notes.push(`[map_items ${source_key}] ${outputs.join("; ")}`);
          }
        }
      }

      if (hit_limit) {
        yield { type: "notice", text: fill(prompts.harness.step_limit_notice, { limit: max_steps }) };
      }
      yield* answer_now(step_notes, paused_for_approval);
    },
  };
}
