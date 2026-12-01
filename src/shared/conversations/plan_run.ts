// A plan-first run: the engine plans the user's message with set_plan, the plan is checked, and its steps then run one
// by one, each model call with a fresh window: a specialist gets its brief alone, a think step only the values it reads,
// the answer only the user's message and what the steps found. Values pass between steps through the harness, never
// through a model's window, and text from other apps reaches a call only inside the untrusted fence. Wrapped around
// the engine the settings name, so every call still goes through the run's tools and the action policy, and the run
// records and streams it as it does any engine's (docs/developer/architecture/plans.md).

// ── Imports ──────────────────────────────────────────────────────────────────

import type { JsonSchema } from "@x-tech-laboratories/x-app/api_spec";
import { untrusted_block } from "@x-tech-laboratories/x-app/untrusted_text";

import { count_tokens, default_chars_per_token, reply_floor } from "../engines/fitting.ts";
import type { Engine, EngineEvent, EngineRequest, EngineTools, EngineTurn, ToolDefinition, ToolOutcome } from "../engines/engine.ts";
import { fill, prompts } from "../prompts/prompts.ts";
import { check_plan, deepest_plan, planner_instructions, refused_plan_text, set_plan_tool, shape_schema, yes_no_of, type CompareOp, type Condition, type Plan, type PlannerAgent, type PlanStep, type Shape } from "./plan.ts";
import type { PlanRecord, PlanRecordPlan } from "./model.ts";
import type { PlanState } from "./plan_state.ts";
import type { ListedTask, TaskStatus } from "./working_memory.ts";

// ── Host ─────────────────────────────────────────────────────────────────────

// What the run lends a plan: whose conversation it is, what the user wrote, today, who answers, and where the plan shows.
export interface PlanHost {
  conversation_id: string;
  user_message: string;
  today: string;
  // Identity, rules and mood for the answer step alone.
  answer_instructions: string;
  // Shows the plan's steps as the tasks in the conversation's working memory.
  show(steps: ListedTask[]): void;
  // The plan stopped on a question in this conversation, if one waits, and keeping or clearing it, so the user's answer
  // carries it on even after a restart.
  load_waiting(): PlanState | null;
  save_waiting(state: PlanState | null): void;
}

// ── Values ───────────────────────────────────────────────────────────────────

// A value read into a shape as a model wrote it: text, numbers and dates taken from their usual spellings, yes/no from
// the words, a missing field left empty; null when it cannot be read as the shape at all.
export function conform(value: unknown, shape: Shape): unknown {
  if (shape === "text") return typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : null;
  if (shape === "number") {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    const parsed = typeof value === "string" ? Number(value.replace(/[^0-9.+-]/g, "")) : Number.NaN;
    return typeof value === "string" && value.trim() !== "" && Number.isFinite(parsed) ? parsed : null;
  }
  if (shape === "date") return typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
  if (shape === "yes/no") return yes_no_of(value) ?? null;
  if ("list" in shape) return Array.isArray(value) ? value.map((each) => conform(each, shape.list)).filter((each) => each !== null) : null;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const given = value as Record<string, unknown>;
  return Object.fromEntries(Object.entries(shape.fields).map(([name, inner]) => [name, name in given ? (conform(given[name], inner) ?? empty_of(inner)) : empty_of(inner)]));
}

// What an empty value of a shape is: no text, no number, no date, no answer, no items.
function empty_of(shape: Shape): unknown {
  return shape === "text" ? "" : typeof shape !== "string" && "list" in shape ? [] : typeof shape !== "string" ? conform({}, shape) : null;
}

export function is_empty(value: unknown): boolean {
  return value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
}

// The last JSON object in a text, such as a specialist's answer ending with the values asked for; undefined when none parses.
export function last_json(text: string): unknown {
  for (let end = text.lastIndexOf("}"); end >= 0; end = text.lastIndexOf("}", end - 1)) {
    let depth = 0;
    for (let start = end; start >= 0; start--) {
      const char = text[start];
      if (char === "}") depth += 1;
      else if (char === "{") depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, end + 1));
        } catch {
          break;
        }
      }
    }
  }
  return undefined;
}

// A reference read from the values found so far: request is the user's message, item the item a loop is on.
export function resolve(ref: string, values: ReadonlyMap<string, unknown>, user_message: string, item?: unknown): unknown {
  const [head, ...path] = ref.split(".");
  let value: unknown = head === "request" ? user_message : head === "item" ? item : values.get(head ?? "");
  for (const field of path) value = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>)[field] : undefined;
  return value;
}

function value_text(value: unknown): string {
  return typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value);
}

// The most tokens of values one step's call is given, which the 6,144-token window of a small model leaves room for
// beside its instructions; a value longer than its share is cut, and the step's reference noted in `cuts`.
export const value_budget_tokens = 1500;

// The fewest tokens a call must have left for its values, or the step is refused as too large for the model.
export const least_value_tokens = 100;

// A text cut to at most this many characters, with a line saying how much was left out.
function cut_to(text: string, most: number): string {
  if (text.length <= most) return text;
  return `${text.slice(0, most - 1)}… (${text.length - most + 1} more characters left out to fit)`;
}

// A step's text with each reference named instead of filled in, and the values it named, from `from` too, fenced below
// it as other apps' text, each cut to its share of the call's budget; the user's own words go in as they are.
export function rendered(text: string, refs: readonly string[], values: ReadonlyMap<string, unknown>, user_message: string, item?: unknown, cuts?: string[], budget = value_budget_tokens): string {
  const named: string[] = [];
  const body = text.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (_whole, ref: string) => {
    if (ref === "request") return user_message;
    if (!named.includes(ref)) named.push(ref);
    return `“${ref}”`;
  });
  for (const ref of refs) if (ref !== "request" && !named.includes(ref)) named.push(ref);
  if (named.length === 0) return body;
  const share = Math.max(80, Math.floor((budget * default_chars_per_token) / named.length));
  const lines = named.map((ref) => {
    const whole = value_text(resolve(ref, values, user_message, item));
    if (count_tokens(whole) * named.length > budget && whole.length > share) cuts?.push(ref);
    return `${ref}: ${cut_to(whole, share)}`;
  });
  return `${body}\n\n${prompts.plan_run.values_heading}\n${untrusted_block(lines.join("\n"))}`;
}

// One comparison of a value with an op and a value written in the plan.
function compares(found: unknown, op: CompareOp, value: unknown): boolean {
  if (op === "empty") return is_empty(found);
  if (op === "not_empty") return !is_empty(found);
  if (op === "contains") return typeof found === "string" ? found.includes(String(value)) : Array.isArray(found) && found.includes(value);
  if (op === "eq") return found === value;
  if (op === "ne") return found !== value;
  if (found === undefined || found === null) return false;
  const [left, right] = typeof found === "number" ? [found, Number(value)] : [String(found), String(value)];
  return op === "gt" ? left > right : op === "gte" ? left >= right : op === "lt" ? left < right : left <= right;
}

// Whether a step's condition holds of the values found so far; a skipped step's value reads as empty.
export function holds(condition: Condition, values: ReadonlyMap<string, unknown>, user_message: string, item?: unknown): boolean {
  if ("all" in condition) return condition.all.every((part) => holds(part, values, user_message, item));
  if ("any" in condition) return condition.any.some((part) => holds(part, values, user_message, item));
  return compares(resolve(condition.field, values, user_message, item), condition.op, condition.value);
}

// A computation's result as its step gives it: one field holding the number or the list worked out.
export function computed(step: PlanStep, values: ReadonlyMap<string, unknown>, user_message: string, item?: unknown): Record<string, unknown> {
  const compute = step.compute!;
  const read = (given: unknown) => (typeof given === "string" && !/^\d{4}-\d{2}-\d{2}$/.test(given) ? resolve(given, values, user_message, item) : given);
  const number = (given: unknown) => Number(read(given) ?? 0);
  const list = (ref: string | null) => {
    const found = ref === null ? [] : resolve(ref, values, user_message, item);
    return Array.isArray(found) ? (found as Record<string, unknown>[]) : [];
  };
  const field = (each: Record<string, unknown>) => Number(each[compute.field ?? ""] ?? 0);
  const [a, b] = compute.args;
  let result: unknown;
  switch (compute.op) {
    case "add":
      result = number(a) + number(b);
      break;
    case "subtract":
      result = number(a) - number(b);
      break;
    case "multiply":
      result = number(a) * number(b);
      break;
    case "divide":
      result = number(b) === 0 ? null : number(a) / number(b);
      break;
    case "round": {
      const places = 10 ** (typeof b === "number" ? b : 0);
      result = Math.round(number(a) * places) / places;
      break;
    }
    case "days_between":
      result = Math.round((Date.parse(String(read(b))) - Date.parse(String(read(a)))) / 86_400_000);
      break;
    case "count":
      result = list(compute.list).length;
      break;
    case "sum":
      result = list(compute.list).reduce((sum, each) => sum + field(each), 0);
      break;
    case "min":
    case "max": {
      const numbers = list(compute.list).map(field);
      result = numbers.length === 0 ? null : compute.op === "min" ? Math.min(...numbers) : Math.max(...numbers);
      break;
    }
    case "filter": {
      const where = compute.where!;
      result = list(compute.list).filter((each) => compares(each[where.field], where.op, where.value));
      break;
    }
    case "difference": {
      const key = compute.key ?? "";
      const taken = new Set(list(compute.other).map((each) => value_text(each[key])));
      result = list(compute.list).filter((each) => !taken.has(value_text(each[key])));
      break;
    }
  }
  const name = step.gives !== null && typeof step.gives !== "string" && "fields" in step.gives ? (Object.keys(step.gives.fields)[0] ?? "result") : "result";
  return { [name]: result };
}

// A shape written back as the example the planner wrote it as, for a specialist to fill in.
export function shape_example(shape: Shape): unknown {
  if (typeof shape === "string") return shape;
  if ("list" in shape) return [shape_example(shape.list)];
  return Object.fromEntries(Object.entries(shape.fields).map(([name, inner]) => [name, shape_example(inner)]));
}

// ── Running ──────────────────────────────────────────────────────────────────

// The first sentence of a tool's description, as the one line the planner is shown for its specialist.
function first_sentence(text: string): string {
  const end = text.search(/[.!?](\s|$)/);
  const line = end >= 0 ? text.slice(0, end + 1) : text;
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
}

// The conversation before the user's message, each answer cut short, for the planner to read follow-ups by.
function earlier_turns(conversation: EngineTurn[]): string {
  const before = conversation.slice(0, -1).slice(-4);
  return before.map((turn) => `${turn.role === "user" ? "User" : "Assistant"}: ${turn.text.length > 400 ? `${turn.text.slice(0, 399)}…` : turn.text}`).join("\n");
}

type StepResult = { ok: true; value: unknown } | { ok: false; why: string };

class PlanRun {
  readonly agents: PlannerAgent[];
  // Each specialist's ask_ tool by the label the planner names it with.
  readonly asks = new Map<string, string>();
  statuses = new Map<string, string>();
  // The references whose values were cut to fit, noted to the user once the step has been built.
  cuts: string[] = [];
  // What this reply planned and what became of it, kept with the reply; the plan being run is the last one.
  record: PlanRecord = { plans: [] };
  // What the checker put right in the plan last kept.
  last_mended: string[] = [];
  replanned = false;
  calls = 0;

  readonly inner: Engine;
  readonly host: PlanHost;
  readonly request: EngineRequest;
  readonly signal: AbortSignal;

  constructor(inner: Engine, host: PlanHost, request: EngineRequest, signal: AbortSignal, asks: ToolDefinition[]) {
    this.inner = inner;
    this.host = host;
    this.request = request;
    this.signal = signal;
    this.agents = asks.map((ask) => ({ label: ask.name.slice("ask_".length), use: first_sentence(ask.description) }));
    for (const ask of asks) this.asks.set(ask.name.slice("ask_".length), ask.name);
  }

  // A fresh call of the inner engine, its events passed on with their call ids kept apart from every other call's, and
  // its text and end left to the caller; stops at `until`.
  async *fresh(tag: string, request: EngineRequest, until: () => boolean, on_done?: (text: string) => void): AsyncGenerator<EngineEvent, string> {
    let failed = "";
    for await (const event of this.inner.run(request, this.signal)) {
      if (event.type === "reasoning" || event.type === "usage" || event.type === "notice") yield event;
      else if (event.type === "tool_call" || event.type === "tool_call_writing" || event.type === "tool_call_dropped") yield { ...event, id: `${tag}:${event.id}` };
      else if (event.type === "tool_result") {
        yield { ...event, id: `${tag}:${event.id}` };
        if (until()) break;
      } else if (event.type === "done") {
        on_done?.(event.text);
        break;
      } else if (event.type === "error") {
        failed = event.message;
        break;
      }
    }
    return failed;
  }

  // The plan for a goal, checked with one repair turn through the engine's own tool loop; null when none was kept.
  async *make_plan(goal: string, depth: number): AsyncGenerator<EngineEvent, Plan | null> {
    let kept: Plan | null = null;
    let tries = 0;
    const offer = { agents: this.agents.map((agent) => agent.label), depth };
    const tools: EngineTools = {
      definitions: [set_plan_tool as unknown as ToolDefinition],
      call: async (_name, given): Promise<ToolOutcome> => {
        tries += 1;
        const checked = check_plan(given, offer);
        if (checked.plan) {
          kept = checked.plan;
          this.last_mended = checked.mended;
          return { result: prompts.plan_run.plan_kept, is_error: false };
        }
        return { result: refused_plan_text(checked.problems), is_error: true };
      },
    };
    const earlier = [this.request.summary?.trim() ?? "", earlier_turns(this.request.conversation)].filter(Boolean).join("\n\n");
    const instructions = [planner_instructions(this.agents), fill(prompts.plan_run.today, { today: this.host.today }), earlier ? fill(prompts.plan_run.earlier, { turns: earlier }) : ""].filter(Boolean).join("\n\n");
    yield* this.fresh(`plan${++this.calls}`, { instructions, conversation: [{ role: "user", text: goal }], tools, limits: { max_rounds: 3 } }, () => kept !== null || tries >= 2);
    return kept;
  }

  // A value in a shape from a fresh call that may call only give.
  async *give(tag: string, prompt: string, shape: Shape): AsyncGenerator<EngineEvent, unknown> {
    let got: unknown = undefined;
    const give: ToolDefinition = { name: "give", description: "Gives the result, in exactly the shape its schema says, once you have it.", parameters: shape_schema(shape) as JsonSchema };
    const tools: EngineTools = {
      definitions: [give],
      call: async (_name, given): Promise<ToolOutcome> => {
        const value = conform(given, shape);
        if (value === null) return { result: prompts.plan_run.give_wrong, is_error: true };
        got = value;
        return { result: prompts.plan_run.given, is_error: false };
      },
    };
    let said = "";
    yield* this.fresh(tag, { instructions: prompts.plan_run.think_instructions, conversation: [{ role: "user", text: prompt }], tools, limits: { max_rounds: 2 } }, () => got !== undefined, (text) => (said = text));
    if (got === undefined && said) {
      const found = conform(last_json(said), shape);
      if (found !== null) got = found;
    }
    return got ?? null;
  }

  // One run of an agent step, on the item when it goes through a list: its specialist through the run's ask_ tool with
  // the brief alone, its answer read as the step's shape, or read out of the answer by a fresh call when it is not.
  async *agent(step: PlanStep, values: Map<string, unknown>, id: string, item?: unknown): AsyncGenerator<EngineEvent, StepResult> {
    const name = this.asks.get(step.agent ?? "")!;
    const give_line = fill(prompts.plan_run.give_line, { example: JSON.stringify(shape_example(step.gives!)) });
    const tokens = this.inner.window_tokens?.();
    const fixed = tokens ? (this.request.tools.fixed_chars?.(name, tokens) ?? 0) : 0;
    const budget = this.budget_for(fixed, `${step.text}\n\n${give_line}`);
    if (budget === null) return this.too_large(fixed, `${step.text}\n\n${give_line}`);
    const brief = `${rendered(step.text, step.from, values, this.host.user_message, item, this.cuts, budget)}\n\n${give_line}`;
    yield* this.cut_notices();
    yield { type: "tool_call", id, name, arguments: { request: brief } };
    const outcome = await this.request.tools.call(name, { request: brief, plan_step: true }, id);
    yield { type: "tool_result", id, result: outcome.result, is_error: outcome.is_error };
    if (outcome.is_error) return { ok: false, why: outcome.result.length > 300 ? `${outcome.result.slice(0, 299)}…` : outcome.result };
    const read = conform(last_json(outcome.result), step.gives!);
    if (read !== null) return { ok: true, value: read };
    const extracted = yield* this.give(`${id}:read`, fill(prompts.plan_run.extract, { task: step.text, answer: untrusted_block(outcome.result) }), step.gives!);
    return extracted === null ? { ok: false, why: prompts.plan_run.failed_answer } : { ok: true, value: extracted };
  }

  // Notices for the values cut to fit since the last call was built.
  async *cut_notices(): AsyncGenerator<EngineEvent, void> {
    if (this.cuts.length === 0) return;
    const refs = [...new Set(this.cuts)].join(", ");
    this.cuts = [];
    yield { type: "notice", text: fill(prompts.plan_run.cut, { refs }) };
  }

  // How many calls may run at once on the engine: one unless it says more.
  get width(): number {
    return Math.max(1, this.inner.concurrent_calls?.() ?? 1);
  }

  // The tokens a call has for its values once its fixed part (instructions and tools) and its own words are counted,
  // at most value_budget_tokens; the full budget when the engine names no window size; null when too little is left.
  budget_for(fixed_chars: number, own: string): number | null {
    const tokens = this.inner.window_tokens?.();
    if (!tokens) return value_budget_tokens;
    const left = tokens - reply_floor - Math.ceil((fixed_chars + own.length) / default_chars_per_token);
    return left < least_value_tokens ? null : Math.min(value_budget_tokens, left);
  }

  too_large(fixed_chars: number, own: string): StepResult {
    const needs = reply_floor + least_value_tokens + Math.ceil((fixed_chars + own.length) / default_chars_per_token);
    return { ok: false, why: fill(prompts.plan_run.failed_size, { needs, window: this.inner.window_tokens?.() ?? 0 }) };
  }

  // One run of a step, on the item when it goes through a list, giving its output.
  async *one(step: PlanStep, values: Map<string, unknown>, id: string, item?: unknown): AsyncGenerator<EngineEvent, StepResult> {
    if (this.signal.aborted) return { ok: false, why: "stopped" };
    if (step.kind === "agent") return yield* this.agent(step, values, id, item);
    if (step.kind === "think") {
      const fixed = prompts.plan_run.think_instructions.length + JSON.stringify(shape_schema(step.gives!)).length;
      const budget = this.budget_for(fixed, step.text);
      if (budget === null) return this.too_large(fixed, step.text);
      const prompt = rendered(step.text, step.from, values, this.host.user_message, item, this.cuts, budget);
      yield* this.cut_notices();
      const value = yield* this.give(id, prompt, step.gives!);
      return value === null ? { ok: false, why: prompts.plan_run.failed_think } : { ok: true, value };
    }
    return { ok: true, value: computed(step, values, this.host.user_message, item) };
  }

  // One step run once, or once per item of its list, a few items at once when the plan says how many and the engine
  // allows it, giving its output.
  async *step(step: PlanStep, values: Map<string, unknown>): AsyncGenerator<EngineEvent, StepResult> {
    const items = step.for_each === null ? [undefined] : ((resolve(step.for_each, values, this.host.user_message) as unknown[] | undefined) ?? []);
    const at_once = step.for_each === null ? 1 : Math.min(step.parallel ?? 1, this.width);
    const outputs: unknown[] = [];
    for (let from = 0; from < items.length; from += at_once) {
      const runs = items.slice(from, from + at_once).map((item, offset) => this.one(step, values, step.for_each === null ? step.id : `${step.id}.${from + offset + 1}`, item));
      const results = runs.length === 1 ? [yield* runs[0]!] : yield* interleaved(runs);
      for (const result of results) {
        if (!result.ok) return result;
        outputs.push(result.value);
      }
    }
    return { ok: true, value: step.for_each === null ? outputs[0] : outputs };
  }

  status_lines(plan: Plan): string {
    const words = prompts.plan_run;
    return plan.steps
      .filter((step) => step.kind !== "answer" && step.kind !== "plan")
      .map((step) => fill(words.step_line, { id: step.id, what: step.agent ? `${step.kind} ${step.agent}` : step.kind, status: this.statuses.get(step.id) ?? words.status_not_run }))
      .join("\n");
  }

  // The plan's steps as the tasks in working memory: those being run now are doing, the question being asked is waiting, and once
  // the plan has ended every step it did not run is skipped.
  show(plan: Plan, doing: readonly string[] = [], waiting = "", ended = false): void {
    const words = prompts.plan_run;
    const steps: ListedTask[] = plan.steps.map((step) => {
      const said = this.statuses.get(step.id);
      const text = step.text || (step.compute ? `${step.compute.op} ${step.compute.list ?? step.compute.args.join(", ")}` : step.id);
      let status: TaskStatus;
      if (step.id === waiting) status = "waiting";
      else if (ended && step.kind === "answer") status = "done";
      else if (doing.includes(step.id)) status = "doing";
      else if (said === undefined || said === words.status_not_run) status = ended ? "skipped" : "todo";
      else if (said === words.status_done || said.startsWith("stopped")) status = "done";
      else status = said.startsWith("failed") ? "failed" : "skipped";
      const note = status === "doing" || status === "waiting" || said === words.status_done || (status === "done" && step.kind === "answer") ? "" : (said ?? (ended ? words.status_not_run : ""));
      return { text, status, note };
    });
    this.host.show(steps);
    const current = this.record.plans.at(-1);
    if (current && current.steps.length === steps.length) for (const [at, shown] of steps.entries()) Object.assign(current.steps[at]!, { status: shown.status, note: shown.note });
  }

  // Starts the record of a plan about to run.
  begin(plan: Plan, reason: PlanRecordPlan["reason"]): void {
    this.record.plans.push({
      reason,
      mended: this.last_mended,
      steps: plan.steps.map((step) => ({ id: step.id, kind: step.kind, agent: step.agent, text: step.text || (step.compute ? `${step.compute.op} ${step.compute.list ?? step.compute.args.join(", ")}` : ""), status: "todo", note: "", started_at: null, ended_at: null })),
    });
    this.last_mended = [];
  }

  // Notes when the steps named started or ended in the plan being run.
  stamp(ids: readonly string[], when: "started_at" | "ended_at"): void {
    const now = new Date().toISOString();
    for (const step of this.record.plans.at(-1)?.steps ?? []) if (ids.includes(step.id)) step[when] = now;
  }

  // The record as it stands, for the reply to keep.
  async *report(): AsyncGenerator<EngineEvent, void> {
    yield { type: "plan", record: structuredClone(this.record) };
  }

  // The answer to the user from a fresh call: the user's message, what each step came to and the values it reads.
  async *answer(plan: Plan, instruction: string, from: readonly string[], values: Map<string, unknown>): AsyncGenerator<EngineEvent, void> {
    const reads = from.length > 0 ? from : plan.steps.filter((step) => step.output !== null && values.has(step.id)).map((step) => step.id);
    const own = fill(prompts.plan_run.answer_prompt, { request: this.host.user_message, steps: this.status_lines(plan), instruction });
    // The answer is always written: with no room left for values, it is told what each step came to and nothing more.
    const budget = this.budget_for(this.host.answer_instructions.length, own);
    const prompt = budget === null ? own : rendered(own, reads, values, this.host.user_message, undefined, this.cuts, budget);
    yield* this.cut_notices();
    const tools: EngineTools = { definitions: [], call: async () => ({ result: "", is_error: true }) };
    for await (const event of this.inner.run({ instructions: this.host.answer_instructions, conversation: [{ role: "user", text: prompt }], tools }, this.signal)) {
      yield event;
      if (event.type === "done" || event.type === "error") return;
    }
  }

  // What became of a step that ran, kept as its value and its status: ok, stopped (the plan ends here, as the field it
  // was to stop on is empty) or failed.
  record_step(step: PlanStep, result: StepResult, values: Map<string, unknown>): "ok" | "stopped" | "failed" {
    const words = prompts.plan_run;
    if (!result.ok) {
      this.statuses.set(step.id, fill(words.status_failed, { why: result.why }));
      return "failed";
    }
    values.set(step.id, result.value);
    if (step.stop_if_empty !== null && is_empty((result.value as Record<string, unknown> | undefined)?.[step.stop_if_empty])) {
      this.statuses.set(step.id, fill(words.status_stopped, { field: step.stop_if_empty }));
      return "stopped";
    }
    this.statuses.set(step.id, words.status_done);
    return "ok";
  }

  // The steps from `at` that may run together: those after it in the plan with the same wave, so none reads another's
  // output, that run a model or code, ask a different specialist each (changes to one app go one at a time) and whose
  // condition holds, as many as the engine takes at once. Steps whose condition does not hold are skipped as they are
  // passed over. Gives the steps and where the plan goes on.
  group_from(plan: Plan, at: number, values: Map<string, unknown>): { steps: PlanStep[]; next: number } {
    const words = prompts.plan_run;
    const first = plan.steps[at]!;
    const steps = [first];
    const agents = new Set(first.agent ? [first.agent] : []);
    let next = at + 1;
    for (; next < plan.steps.length && steps.length < this.width; next++) {
      const step = plan.steps[next]!;
      if (step.wave !== first.wave || !["agent", "think", "compute"].includes(step.kind) || (step.agent !== null && agents.has(step.agent))) break;
      if (step.when !== null && !holds(step.when, values, this.host.user_message)) {
        this.statuses.set(step.id, words.status_skipped);
        continue;
      }
      steps.push(step);
      if (step.agent !== null) agents.add(step.agent);
    }
    return { steps, next };
  }

  // The plan's steps from `start` on, ending with its answer, a question to the user, or a later plan run in its place.
  async *execute(plan: Plan, values: Map<string, unknown>, start: number, depth: number): AsyncGenerator<EngineEvent, void> {
    const words = prompts.plan_run;
    const end = plan.steps.at(-1)!;
    for (let at = start; at < plan.steps.length; at++) {
      const step = plan.steps[at]!;
      if (this.signal.aborted) return;
      if (step.kind === "answer") {
        this.show(plan, [], "", true);
        yield* this.report();
        yield* this.answer(plan, step.text, step.from, values);
        return;
      }
      if (step.kind === "plan") {
        if (depth + 1 > deepest_plan) break;
        const goal = fill(words.later_plan, { goal: rendered(step.text, step.from, values, this.host.user_message, undefined, this.cuts) });
        yield* this.cut_notices();
        const later = yield* this.make_plan(goal, depth + 1);
        if (!later) break;
        this.statuses = new Map();
        this.begin(later, "later");
        this.show(later);
        yield* this.report();
        yield* this.execute(later, new Map(), 0, depth + 1);
        return;
      }
      if (step.when !== null && !holds(step.when, values, this.host.user_message)) {
        this.statuses.set(step.id, words.status_skipped);
        continue;
      }
      if (step.kind === "ask_user") {
        const question = rendered(step.text, step.from, values, this.host.user_message, undefined, this.cuts);
        yield* this.cut_notices();
        this.statuses.set(step.id, words.status_not_run);
        this.show(plan, [], step.id);
        yield* this.report();
        this.host.save_waiting({ plan, values: [...values], at, statuses: [...this.statuses] });
        yield { type: "text", text: question };
        yield { type: "done", text: question };
        return;
      }
      const group = this.group_from(plan, at, values);
      const ids = group.steps.map((each) => each.id);
      this.show(plan, ids);
      this.stamp(ids, "started_at");
      yield* this.report();
      const runs = group.steps.map((each) => this.step(each, values));
      const results = runs.length === 1 ? [yield* runs[0]!] : yield* interleaved(runs);
      const outcomes = group.steps.map((each, k) => this.record_step(each, results[k]!, values));
      this.stamp(ids, "ended_at");
      this.show(plan);
      yield* this.report();
      at = group.next - 1;
      let stopped = false;
      for (const [k, outcome] of outcomes.entries()) {
        if (outcome === "ok") continue;
        if (outcome === "stopped") {
          stopped = true;
          break;
        }
        const failed = group.steps[k]!;
        if (failed.on_fail === "skip") continue;
        if (failed.on_fail === "replan" && !this.replanned) {
          this.replanned = true;
          const again = yield* this.make_plan(fill(words.replan, { request: this.host.user_message, steps: this.status_lines(plan) }), depth);
          if (again) {
            this.statuses = new Map();
            this.begin(again, "replan");
            this.show(again);
            yield* this.report();
            yield* this.execute(again, new Map(), 0, depth);
            return;
          }
        }
        this.show(plan, [], "", true);
        yield* this.report();
        yield* this.answer(plan, failed.on_fail === "ask_user" ? words.asked_how : end.kind === "answer" ? end.text : words.answer_default, [], values);
        return;
      }
      if (stopped) break;
    }
    // Stopped early, or a later plan could not be made: answer from what was found.
    this.show(plan, [], "", true);
    yield* this.report();
    yield* this.answer(plan, end.kind === "answer" ? end.text : words.answer_default, [], values);
  }
}

// Runs the generators at once, passing on each event as it comes, and gives every one's result in the order given.
export async function* interleaved<Result>(runs: AsyncGenerator<EngineEvent, Result>[]): AsyncGenerator<EngineEvent, Result[]> {
  const results: Result[] = [];
  const pending = new Map<number, Promise<{ at: number; step: IteratorResult<EngineEvent, Result> }>>();
  const pull = (at: number) => pending.set(at, runs[at]!.next().then((step) => ({ at, step })));
  runs.forEach((_run, at) => pull(at));
  while (pending.size > 0) {
    const { at, step } = await Promise.race(pending.values());
    pending.delete(at);
    if (step.done) results[at] = step.value;
    else {
      yield step.value;
      pull(at);
    }
  }
  return results;
}

// The run of one message: carry on a plan waiting for this answer, or plan anew, falling back to the engine's own loop
// when no plan is kept or no specialists are offered.
async function* run_planned(inner: Engine, host: PlanHost, request: EngineRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
  const asks = (request.tools.specialists?.definitions ?? []).filter((definition) => definition.name.startsWith("ask_"));
  if (asks.length === 0) {
    yield* inner.run(request, signal);
    return;
  }
  const run = new PlanRun(inner, host, request, signal, asks);
  const resumed = host.load_waiting();
  if (resumed) {
    host.save_waiting(null);
    const question = resumed.plan.steps[resumed.at]!;
    const values = new Map<string, unknown>(resumed.values);
    values.set(question.id, { answer: host.user_message });
    run.statuses = new Map(resumed.statuses);
    run.statuses.set(question.id, prompts.plan_run.status_done);
    yield { type: "notice", text: prompts.plan_run.resumed };
    run.begin(resumed.plan, "resumed");
    yield* run.execute(resumed.plan, values, resumed.at + 1, 0);
    return;
  }
  const plan = yield* run.make_plan(host.user_message, 0);
  if (!plan) {
    yield { type: "notice", text: prompts.plan_run.no_plan };
    yield* inner.run(request, signal);
    return;
  }
  yield { type: "notice", text: fill(prompts.plan_run.planned, { count: plan.steps.length }) };
  run.begin(plan, "message");
  yield* run.execute(plan, new Map(), 0, 0);
}

// The engine the settings name, wrapped to plan each message first and run the plan's steps as fresh calls of it.
export function plan_engine(inner: Engine, host: PlanHost): Engine {
  return {
    label: inner.label,
    model: () => inner.model(),
    ...(inner.is_local ? { is_local: () => inner.is_local!() } : {}),
    ...(inner.history_room ? { history_room: (request: EngineRequest) => inner.history_room!(request) } : {}),
    ...(inner.concurrent_calls ? { concurrent_calls: () => inner.concurrent_calls!() } : {}),
    ...(inner.window_tokens ? { window_tokens: () => inner.window_tokens!() } : {}),
    run: (request, signal) => run_planned(inner, host, request, signal),
  };
}
