// Step-at-a-time working-memory harness for small local models: wraps any Engine so control flow stays in code,
// working memory holds the mutable task tree, every model call starts with a fresh window, lists are mapped in code
// one item at a time, and every step outcome is verified deterministically before advancing.

// ── Imports ──────────────────────────────────────────────────────────────────

import { untrusted_block } from "@x-tech-laboratories/x-app/untrusted_text";

import type { Engine, EngineEvent, EngineRequest, EngineTools, ToolDefinition, ToolOutcome } from "../engines/engine.ts";
import { fill, prompts } from "../prompts/prompts.ts";
import { compact_memory_view, extract_list_items, fast_route, should_search_before_asking, verify_step_outcome } from "./harness_verify.ts";
import { current_task, type TaskStatus, type WorkingMemory } from "./working_memory.ts";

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
  add_task(text: string, parent?: string | null, status?: TaskStatus, note?: string): WorkingMemory;
  set_task_status(id: string, status: TaskStatus, note?: string): WorkingMemory;
  add_note(text: string, kind?: "note" | "decision"): WorkingMemory;
  // Live mutation and proposal counts in this conversation, for deterministic verification.
  count_activity(): ActivityCounts;
  has_waiting_proposals(): boolean;
  // Maximum step iterations per turn (defaults to 12).
  max_steps?: number;
}

export const default_max_steps = 12;
export const max_map_items = 40;
const max_input_chars = 6000;

// ── Tool Schemas ─────────────────────────────────────────────────────────────

export const choose_route_name = "choose_route";
export const next_action_name = "next_action";
export const give_item_result_name = "give_item_result";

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
      parent_id: { type: "string", description: "Optional parent task id when splitting a task into child tasks." },
      task_id: { type: "string", description: "Task id this action works on; defaults to the current open task." },
      agent: { type: "string", description: "Specialist label (without ask_) for run_agent or optional specialist map_items." },
      brief: { type: "string", description: "Focused self-contained brief for run_agent." },
      input_key: { type: "string", description: "Optional stored dataset key whose value is passed fenced into the step." },
      save_as: { type: "string", description: "Optional dataset key to store this step's output under." },
      source: { type: "string", description: "For map_items: stored list dataset key to iterate over in code." },
      instruction: { type: "string", description: "For map_items: short instruction applied to each item." },
      question: { type: "string", description: "For ask_user: the single question to ask the user." },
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

// ── Specialists Discovery ────────────────────────────────────────────────────

interface OfferedAgent {
  label: string;
  ask_name: string;
  use: string;
}

function describe_agent(text: string, max = 360): string {
  const flat = text.replace(/<\/?untrusted-data>/g, " ").replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

function agents_of(tools: EngineTools): OfferedAgent[] {
  const source = tools.specialists?.definitions ?? tools.definitions;
  return source
    .filter((definition) => definition.name.startsWith("ask_"))
    .map((definition) => ({
      label: definition.name.slice(4),
      ask_name: definition.name,
      use: describe_agent(definition.description),
    }));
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
): AsyncGenerator<EngineEvent> {
  let done_text = "";
  let streamed = "";
  for await (const event of inner.run(request, signal)) {
    if (event.type === "usage" || event.type === "reasoning" || event.type === "notice") yield event;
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
      limits: { max_rounds: 3 },
    },
    signal,
    false,
    call_out,
    () => captured !== null,
  );
  out.error = call_out.error;
  out.chosen = captured;
}

interface NextAction {
  kind: "add_tasks" | "run_agent" | "map_items" | "ask_user" | "finish";
  tasks?: string[];
  parent_id?: string;
  task_id?: string;
  agent?: string;
  brief?: string;
  input_key?: string;
  save_as?: string;
  source?: string;
  instruction?: string;
  question?: string;
  note?: string;
}

async function* decide_next_action(
  inner: Engine,
  agents: OfferedAgent[],
  today: string,
  user_request: string,
  memory: WorkingMemory,
  datasets: ReadonlyMap<string, unknown>,
  last_outcome: string,
  signal: AbortSignal,
  out: { action: NextAction | null; error: string },
): AsyncGenerator<EngineEvent> {
  const instructions = prompts.harness.decider.join("\n").replace("{agents}", agent_lines(agents));
  const dataset_summary =
    datasets.size === 0
      ? "none"
      : [...datasets.entries()]
          .map(([key, value]) => (Array.isArray(value) ? `${key} (list of ${value.length} items)` : `${key} (text)`))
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
      if (!key || !datasets.has(key)) {
        const available = datasets.size > 0 ? [...datasets.keys()].join(", ") : "none";
        return { ok: false, reply: `map_items requires source to name an existing stored dataset (available: ${available}).` };
      }
      if (typeof args.instruction !== "string" || !args.instruction.trim()) {
        return { ok: false, reply: "map_items requires a non-empty instruction." };
      }
    }
    captured = {
      kind,
      ...(Array.isArray(args.tasks) ? { tasks: args.tasks.map((each) => String(each ?? "").trim()).filter(Boolean).slice(0, 5) } : {}),
      ...(typeof args.parent_id === "string" && args.parent_id.trim() ? { parent_id: args.parent_id.trim() } : {}),
      ...(typeof args.task_id === "string" && args.task_id.trim() ? { task_id: args.task_id.trim() } : {}),
      ...(typeof args.agent === "string" ? { agent: args.agent } : {}),
      ...(typeof args.brief === "string" ? { brief: args.brief } : {}),
      ...(typeof args.input_key === "string" ? { input_key: args.input_key } : {}),
      ...(typeof args.save_as === "string" ? { save_as: args.save_as } : {}),
      ...(typeof args.source === "string" ? { source: args.source } : {}),
      ...(typeof args.instruction === "string" ? { instruction: args.instruction } : {}),
      ...(typeof args.question === "string" ? { question: args.question } : {}),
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
      limits: { max_rounds: 3 },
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

async function* call_specialist(
  tools: EngineTools,
  call_id: string,
  agent: OfferedAgent,
  brief: string,
  input_value: unknown,
  out: { outcome: ToolOutcome },
): AsyncGenerator<EngineEvent> {
  const full_brief =
    input_value === undefined
      ? brief
      : `${brief}\n\nRelevant input data:\n${untrusted_block(clip(format_dataset_value(input_value)))}`;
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

      // Helper to synthesize a final answer with a fresh no-tool call.
      const answer_now = async function* (step_notes: string[], for_approval: boolean): AsyncGenerator<EngineEvent> {
        const memory_view = compact_memory_view(host.read_memory());
        const results_text = step_notes.length > 0 ? untrusted_block(clip(step_notes.join("\n\n"))) : "(no tool steps ran)";
        const prompt = fill(for_approval ? prompts.harness.approval_prompt : prompts.harness.answer_prompt, {
          request: user_request,
          memory: memory_view,
          results: results_text,
        });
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
          true,
          answer_out,
        );
        if (!answer_out.error) yield { type: "done", text: answer_out.text };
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
        const agent = resolve_agent(agents, route.agent);
        if (agent && route.brief?.trim()) {
          const before = host.count_activity();
          const call_out = { outcome: { result: "", is_error: false } as ToolOutcome };
          yield* call_specialist(request.tools, "h_single_1", agent, route.brief.trim(), undefined, call_out);
          const after = host.count_activity();
          const verified = verify_step_outcome({
            kind: "run_agent",
            result: call_out.outcome.result,
            is_error: call_out.outcome.is_error,
            had_mutation: after.mutations > before.mutations,
            had_proposal: after.proposals > before.proposals,
          });
          const note = verified.ok ? `[${agent.label}] ${call_out.outcome.result}` : `[${agent.label} failed verification: ${verified.reason}]`;
          yield* answer_now([note], verified.pause_for_approval);
          return;
        }
        // Fall through to step-at-a-time loop if single route did not name a valid specialist.
      }

      // 3. Step-at-a-time working-memory loop.
      const max_steps = Math.max(1, host.max_steps ?? default_max_steps);
      const datasets = new Map<string, unknown>();
      const step_notes: string[] = [];
      let last_outcome = "";
      let call_seq = 0;
      let paused_for_approval = false;
      let hit_limit = true;

      let nudged_generic_ask = false;

      for (let step = 0; step < max_steps; step += 1) {
        if (signal.aborted) return;
        const memory = host.read_memory();
        const decided = { action: null as NextAction | null, error: "" };
        yield* decide_next_action(inner, agents, host.today, user_request, memory, datasets, last_outcome, signal, decided);
        if (decided.error) return;
        const action = decided.action;
        if (!action || action.kind === "finish") {
          if (action?.note) host.add_note(action.note, "decision");
          hit_limit = false;
          break;
        }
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
          for (const text of texts) host.add_task(text, parent, "todo");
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
          const input_value = input_key && datasets.has(input_key) ? datasets.get(input_key) : undefined;
          const before = host.count_activity();
          call_seq += 1;
          const call_out = { outcome: { result: "", is_error: false } as ToolOutcome };
          yield* call_specialist(request.tools, `h_step_${call_seq}`, agent, brief, input_value, call_out);
          const after = host.count_activity();

          const cleaned = clean_tool_output(call_out.outcome.result);
          const verified = verify_step_outcome({
            kind: "run_agent",
            result: cleaned,
            is_error: call_out.outcome.is_error,
            had_mutation: after.mutations > before.mutations,
            had_proposal: after.proposals > before.proposals,
          });

          if (verified.pause_for_approval) {
            if (target) host.set_task_status(target.id, "waiting", verified.summary);
            else host.add_task(`${agent.label}: ${clip(brief, 80)}`, null, "waiting", verified.summary);
            step_notes.push(`[${agent.label} — waiting for approval] ${cleaned}`);
            paused_for_approval = true;
            hit_limit = false;
            break;
          }

          if (!verified.ok) {
            if (target) host.set_task_status(target.id, "failed", verified.reason);
            else host.add_task(`${agent.label}: ${clip(brief, 80)}`, null, "failed", verified.reason);
            last_outcome = `Step on ${agent.label} failed verification: ${verified.reason}${verified.should_split ? " Consider splitting it with add_tasks." : ""}`;
            step_notes.push(`[${agent.label} failed] ${verified.reason}`);
            continue;
          }

          const save_key = normalize_dataset_key(action.save_as);
          if (save_key) {
            const list = extract_list_items(cleaned);
            datasets.set(save_key, list.length > 0 ? list : cleaned);
          }
          if (target) host.set_task_status(target.id, "done", verified.summary);
          else host.add_task(`${agent.label}: ${clip(brief, 80)}`, null, "done", verified.summary);
          step_notes.push(`[${agent.label}] ${cleaned}`);
          last_outcome = `Step on ${agent.label} succeeded: ${verified.summary}`;
          continue;
        }

        if (action.kind === "map_items") {
          const source_key = normalize_dataset_key(action.source);
          const raw_source = source_key ? datasets.get(source_key) : undefined;
          const items = Array.isArray(raw_source) ? raw_source.slice(0, max_map_items) : typeof raw_source === "string" ? extract_list_items(raw_source).slice(0, max_map_items) : [];
          const instruction = (action.instruction ?? "").trim();
          if (items.length === 0 || !instruction) {
            last_outcome = `map_items needs a non-empty stored list (source="${source_key}") and an instruction.`;
            continue;
          }
          const target = (action.task_id ? memory.tasks.find((each) => each.id === action.task_id) : current_task(memory)) ?? null;
          if (target) host.set_task_status(target.id, "doing", `Mapping ${items.length} item(s)`);

          const specialist = action.agent ? resolve_agent(agents, action.agent) : null;
          const outputs: string[] = [];
          let handled = 0;
          let any_mutation = false;
          let any_proposal = false;

          for (let i = 0; i < items.length; i += 1) {
            if (signal.aborted) return;
            const item_text = format_dataset_value(items[i]);
            if (specialist) {
              const before = host.count_activity();
              call_seq += 1;
              const call_out = { outcome: { result: "", is_error: false } as ToolOutcome };
              yield* call_specialist(request.tools, `h_map_${call_seq}`, specialist, `${instruction} (item ${i + 1} of ${items.length})`, item_text, call_out);
              const after = host.count_activity();
              const staged = after.proposals > before.proposals;
              if (after.mutations > before.mutations) any_mutation = true;
              if (staged) any_proposal = true;
              if (!call_out.outcome.is_error) {
                handled += 1;
                outputs.push(call_out.outcome.result.trim());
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
                  limits: { max_rounds: 3 },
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
                  if (!resolved.skip && resolved.output) outputs.push(resolved.output);
                } else if (item_out.text.trim()) {
                  handled += 1;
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
          if (save_key) datasets.set(save_key, outputs);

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
