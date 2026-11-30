// The plan a model writes for a job: a flat list of steps, each a specialist's brief, a tool call, a model call with
// fresh context, a computation, a question for the user, a later plan or the answer, with typed outputs that later
// steps read by reference. Checked whole before any step runs, so every problem goes back to the model at once; the
// harness, not the model, then drives the calls in the order the references give (doc 2, "How does it plan a job?").

// ── Imports ──────────────────────────────────────────────────────────────────

import { count_tokens, default_chars_per_token } from "../engines/fitting.ts";
import { fill, prompts } from "../prompts/prompts.ts";

// ── Shapes ───────────────────────────────────────────────────────────────────

export const scalar_shapes = ["text", "number", "date", "yes/no"] as const;

export type Scalar = (typeof scalar_shapes)[number];

export type Shape = Scalar | { list: Shape } | { fields: Record<string, Shape> };

// Examples put into the checker's words, kept here since the prompts file holds no braces of its own.
const examples = {
  fields: '{ "title": "text" }',
  list: '[{ "title": "text" }]',
  item: "{{item.field}}",
  item_bare: "{{item}}",
  condition: '{ "field": "s1.total", "op": "gt", "value": 150 }',
  all: '{ "all": [ … ] }',
};

function is_scalar(value: unknown): value is Scalar {
  return typeof value === "string" && (scalar_shapes as readonly string[]).includes(value);
}

// A yes/no value as a model may write it: true or false, or the words yes, no, true or false; undefined for anything else.
export function yes_no_of(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return undefined;
  const word = value.trim().toLowerCase();
  return word === "yes" || word === "true" ? true : word === "no" || word === "false" ? false : undefined;
}

function is_record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// A shape written as an example (text, number, date, yes/no, a one-item list or an object of fields), or null with
// where it went wrong.
function parse_shape(given: unknown, at: string): { shape: Shape } | { wrong_at: string } {
  if (is_scalar(given)) return { shape: given };
  if (Array.isArray(given)) {
    if (given.length !== 1) return { wrong_at: at };
    const inner = parse_shape(given[0], `${at}[0]`);
    return "shape" in inner ? { shape: { list: inner.shape } } : inner;
  }
  if (is_record(given) && Object.keys(given).length > 0) {
    const fields: Record<string, Shape> = {};
    for (const [name, value] of Object.entries(given)) {
      const inner = parse_shape(value, `${at}.${name}`);
      if (!("shape" in inner)) return inner;
      fields[name] = inner.shape;
    }
    return { shape: { fields } };
  }
  return { wrong_at: at };
}

// A shape in words, for the checker's messages.
export function shape_words(shape: Shape): string {
  if (typeof shape === "string") return shape;
  if ("list" in shape) return `a list of ${shape_words(shape.list)}`;
  return `an object with ${Object.keys(shape.fields).join(", ")}`;
}

function same_shape(one: Shape, other: Shape): boolean {
  return JSON.stringify(one) === JSON.stringify(other);
}

// The JSON Schema an engine is asked to answer a step in, from the step's shape.
export function shape_schema(shape: Shape): Record<string, unknown> {
  if (shape === "text") return { type: "string" };
  if (shape === "number") return { type: "number" };
  if (shape === "date") return { type: "string", format: "date" };
  if (shape === "yes/no") return { type: "boolean" };
  if ("list" in shape) return { type: "array", items: shape_schema(shape.list) };
  return {
    type: "object",
    properties: Object.fromEntries(Object.entries(shape.fields).map(([name, inner]) => [name, shape_schema(inner)])),
    required: Object.keys(shape.fields),
    additionalProperties: false,
  };
}

// ── Steps ────────────────────────────────────────────────────────────────────

export const step_kinds = ["agent", "call", "think", "compute", "ask_user", "plan", "answer"] as const;

export type StepKind = (typeof step_kinds)[number];

export const fail_choices = ["stop", "skip", "ask_user", "replan"] as const;

export type FailChoice = (typeof fail_choices)[number];

export const compare_ops = ["eq", "ne", "gt", "gte", "lt", "lte", "contains", "empty", "not_empty"] as const;

export type CompareOp = (typeof compare_ops)[number];

export const compute_ops = ["add", "subtract", "multiply", "divide", "round", "days_between", "count", "sum", "min", "max", "filter", "difference"] as const;

export type ComputeOp = (typeof compute_ops)[number];

export type Condition = { field: string; op: CompareOp; value?: unknown } | { all: Condition[] } | { any: Condition[] };

export interface Compute {
  op: ComputeOp;
  args: unknown[];
  list: string | null;
  field: string | null;
  other: string | null;
  key: string | null;
  where: { field: string; op: CompareOp; value?: unknown } | null;
}

export interface PlanStep {
  id: string;
  kind: StepKind;
  // What the step says to do: the brief, the instruction, the question, the goal or what to answer; empty for a call
  // or a computation.
  text: string;
  agent: string | null;
  call: string | null;
  args: Record<string, unknown> | null;
  compute: Compute | null;
  gives: Shape | null;
  // What later steps read of it: its gives, a list of them when it runs for each item, the user's answer for a question.
  output: Shape | null;
  from: string[];
  // Every earlier step it waits for: those it reads and those it names in depends_on.
  depends_on: string[];
  for_each: string | null;
  parallel: number | null;
  when: Condition | null;
  stop_if_empty: string | null;
  on_fail: FailChoice;
  // Its place in the running order: 0 for a step that waits for none, else one more than the latest it waits for.
  wave: number;
}

export interface Plan {
  steps: PlanStep[];
}

// What the run offers a plan: specialists by label, tools by name, and how deep this plan sits under plan steps.
export interface PlanOffer {
  agents: readonly string[];
  calls: readonly string[];
  depth?: number;
}

// The most a call may take before values go in, with what the step's fixed part costs: its instructions and tools.
export interface PlanBudget {
  tokens: number;
  fixed_chars: (step: PlanStep) => number;
  chars_per_token?: number;
}

export const most_plan_steps = 40;
export const deepest_plan = 3;
export const most_parallel = 8;

const id_pattern = /^[a-z][a-z0-9_]*$/i;
const reference_pattern = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/i;
const template_pattern = /\{\{\s*([^{}]*?)\s*\}\}/g;
const date_pattern = /^\d{4}-\d{2}-\d{2}$/;
const reserved_ids = new Set(["item", "request"]);
const common_keys = ["id", "gives", "from", "depends_on", "for_each", "parallel", "when", "stop_if_empty", "on_fail"];
const kind_keys: Record<StepKind, string[]> = {
  agent: ["task"],
  call: ["args"],
  think: [],
  compute: ["args", "list", "field", "other", "key", "where"],
  ask_user: [],
  plan: [],
  answer: [],
};
// The kinds whose output is the shape they declare; the others declare none.
const giving_kinds = new Set<StepKind>(["agent", "call", "think", "compute"]);

function words(text: string, values: Record<string, string | number> = {}): string {
  return fill(text, values);
}

// Whether a reference reads the item a for_each step is going through.
function is_item_ref(ref: unknown): boolean {
  return typeof ref === "string" && /^item(\.|$)/.test(ref);
}

function listed(names: readonly string[]): string {
  return names.length > 0 ? names.join(", ") : prompts.plan.none;
}

// ── Checking ─────────────────────────────────────────────────────────────────

// One step as checked.
interface Draft {
  step: PlanStep;
}

class Checker {
  problems: string[] = [];
  // The steps checked so far, by id, which later steps may read.
  earlier = new Map<string, PlanStep>();

  readonly offer: PlanOffer;

  constructor(offer: PlanOffer) {
    this.offer = offer;
  }

  say(text: string, values: Record<string, string | number> = {}): void {
    this.problems.push(words(text, values));
  }

  // The shape a reference reads, or null with the problem said; marks the step it reads as one to wait for.
  resolve(step: PlanStep, ref: string, item: Shape | null): Shape | null {
    const t = prompts.plan;
    if (!reference_pattern.test(ref)) {
      this.say(t.ref_bad, { id: step.id, ref });
      return null;
    }
    const [head, ...path] = ref.split(".") as [string, ...string[]];
    let shape: Shape;
    let at = head;
    if (head === "request") {
      if (path.length > 0) {
        this.say(t.ref_request_field, { id: step.id, ref });
        return null;
      }
      return "text";
    }
    if (head === "item") {
      if (step.for_each === null) {
        this.say(t.ref_item_outside, { id: step.id, ref });
        return null;
      }
      if (item === null) return null;
      shape = item;
    } else {
      const source = this.earlier.get(head);
      if (!source) {
        this.say(t.ref_unknown_step, { id: step.id, ref, step: head });
        return null;
      }
      if (!step.depends_on.includes(head)) step.depends_on.push(head);
      if (source.output === null) {
        this.say(t.ref_no_output, { id: step.id, ref, step: head });
        return null;
      }
      shape = source.output;
    }
    for (const field of path) {
      if (typeof shape === "string") {
        this.say(t.ref_into_value, { id: step.id, ref, at, shape: shape_words(shape) });
        return null;
      }
      if ("list" in shape) {
        this.say(t.ref_into_list, { id: step.id, ref, at, item: examples.item });
        return null;
      }
      const next: Shape | undefined = shape.fields[field];
      if (next === undefined) {
        this.say(t.ref_no_field, { id: step.id, ref, at, field, fields: Object.keys(shape.fields).join(", ") });
        return null;
      }
      shape = next;
      at = `${at}.${field}`;
    }
    return shape;
  }

  // Every {{reference}} in a text, each resolved; gives back whether any reads the item.
  templates(step: PlanStep, text: string, item: Shape | null): boolean {
    let reads_item = false;
    for (const [, inner] of text.matchAll(template_pattern)) {
      const ref = inner ?? "";
      if (is_item_ref(ref)) reads_item = true;
      this.resolve(step, ref, item);
    }
    return reads_item;
  }

  // The templates in every text inside a tool's arguments.
  templates_in(step: PlanStep, value: unknown, item: Shape | null): boolean {
    if (typeof value === "string") return this.templates(step, value, item);
    if (Array.isArray(value)) return value.map((each) => this.templates_in(step, each, item)).some(Boolean);
    if (is_record(value)) return Object.values(value).map((each) => this.templates_in(step, each, item)).some(Boolean);
    return false;
  }

  // What an op needs of the shape it compares, or null when the shape fits.
  op_needs(op: CompareOp, shape: Shape): string | null {
    if (op === "empty" || op === "not_empty") return null;
    if (op === "eq" || op === "ne") return typeof shape === "string" ? null : "text, a number, a date or yes/no";
    if (op === "contains") return shape === "text" || (typeof shape !== "string" && "list" in shape && typeof shape.list === "string") ? null : "text or a list of values";
    return shape === "number" || shape === "date" ? null : "a number or a date";
  }

  // Whether a literal fits a shape as a value to compare with.
  value_fits(shape: Shape, op: CompareOp, value: unknown): boolean {
    const target = op === "contains" && typeof shape !== "string" && "list" in shape ? shape.list : shape;
    if (target === "text") return typeof value === "string";
    if (target === "number") return typeof value === "number" && Number.isFinite(value);
    if (target === "date") return typeof value === "string" && date_pattern.test(value);
    if (target === "yes/no") return yes_no_of(value) !== undefined;
    return false;
  }

  // A value compared with a shape, as kept: a yes/no written as a word becomes true or false.
  kept_value(shape: Shape, op: CompareOp, value: unknown): unknown {
    const target = op === "contains" && typeof shape !== "string" && "list" in shape ? shape.list : shape;
    return target === "yes/no" ? (yes_no_of(value) ?? value) : value;
  }

  // One comparison of a shape with an op and a value, its problems said in terms of the field named.
  compare(step: PlanStep, field: string, shape: Shape, op: unknown, has_value: boolean, value: unknown): op is CompareOp {
    const t = prompts.plan;
    if (typeof op !== "string" || !(compare_ops as readonly string[]).includes(op)) {
      this.say(t.bad_op, { id: step.id, op: String(op), ops: compare_ops.join(", ") });
      return false;
    }
    const known = op as CompareOp;
    const needs = this.op_needs(known, shape);
    if (needs !== null) {
      this.say(t.op_type, { id: step.id, field, shape: shape_words(shape), op: known, needs });
      return false;
    }
    if (known === "empty" || known === "not_empty") {
      if (has_value) this.say(t.when_no_value, { id: step.id, field, op: known });
      return true;
    }
    if (!this.value_fits(shape, known, value)) {
      const target = known === "contains" && typeof shape !== "string" && "list" in shape ? shape.list : shape;
      this.say(t.when_value, { id: step.id, field, op: known, needs: shape_words(target) });
    }
    return true;
  }

  condition(step: PlanStep, given: unknown, key: string, item: Shape | null): Condition | null {
    const t = prompts.plan;
    const bad = () => {
      this.say(t.bad_when, { id: step.id, key, example: examples.condition, all_example: examples.all });
      return null;
    };
    if (!is_record(given)) return bad();
    for (const group of ["all", "any"] as const) {
      if (group in given) {
        const parts = given[group];
        if (Object.keys(given).length !== 1 || !Array.isArray(parts) || parts.length === 0) return bad();
        const checked = parts.map((part) => this.condition(step, part, key, item));
        return checked.every((part) => part !== null) ? ({ [group]: checked } as Condition) : null;
      }
    }
    const { field, op } = given;
    if (typeof field !== "string" || Object.keys(given).some((name) => !["field", "op", "value"].includes(name))) return bad();
    const shape = this.resolve(step, field, item);
    if (shape === null) return null;
    if (!this.compare(step, field, shape, op, "value" in given, given.value)) return null;
    return { field, op: op as CompareOp, ...("value" in given ? { value: this.kept_value(shape, op as CompareOp, given.value) } : {}) };
  }

  // A reference that must name a list, giving the list's item shape.
  list_of(step: PlanStep, ref: unknown, key: string, item: Shape | null): Shape | null {
    if (typeof ref !== "string") {
      this.say(prompts.plan.compute_needs, { id: step.id, op: step.compute?.op ?? key, needs: `${key}: a reference to a list` });
      return null;
    }
    const shape = this.resolve(step, ref, item);
    if (shape === null) return null;
    if (typeof shape === "string" || !("list" in shape)) {
      this.say(prompts.plan.for_each_not_list, { id: step.id, ref, shape: shape_words(shape) });
      return null;
    }
    return shape.list;
  }

  // A number or date argument of a computation, a reference to one or a literal one: fits, is wrong, or is a reference
  // whose problem is already said.
  operand(step: PlanStep, given: unknown, want: "number" | "date", item: Shape | null): "fits" | "wrong" | "said" {
    if (want === "number" && typeof given === "number" && Number.isFinite(given)) return "fits";
    if (want === "date" && typeof given === "string" && date_pattern.test(given)) return "fits";
    if (typeof given !== "string" || !reference_pattern.test(given)) return "wrong";
    const shape = this.resolve(step, given, item);
    return shape === null ? "said" : shape === want ? "fits" : "wrong";
  }

  // Whether any of the operands is wrong, rather than fitting or a reference whose problem is already said.
  operands(step: PlanStep, given: unknown[], want: "number" | "date", item: Shape | null): boolean {
    return given.map((each) => this.operand(step, each, want, item)).some((each) => each === "wrong");
  }

  // A computation's arguments checked for its op; gives back the shape it works out, or null.
  computation(step: PlanStep, raw: Record<string, unknown>, item: Shape | null): Shape | null {
    const t = prompts.plan;
    const op = raw.compute;
    if (typeof op !== "string" || !(compute_ops as readonly string[]).includes(op)) {
      this.say(t.compute_op, { id: step.id, op: String(op), ops: compute_ops.join(", ") });
      return null;
    }
    const known = op as ComputeOp;
    const args = Array.isArray(raw.args) ? raw.args : [];
    const text = (key: string) => (typeof raw[key] === "string" ? (raw[key] as string) : null);
    step.compute = { op: known, args, list: text("list"), field: text("field"), other: text("other"), key: text("key"), where: null };
    const needs = (what: string) => {
      this.say(t.compute_needs, { id: step.id, op: known, needs: what });
      return null;
    };
    const elements_field = (shape: Shape, name: string | null, want: Shape | null): boolean => {
      if (name === null || typeof shape === "string" || !("fields" in shape)) return false;
      const found = shape.fields[name];
      return found !== undefined && (want === null || same_shape(found, want));
    };
    if (["add", "subtract", "multiply", "divide", "days_between"].includes(known)) {
      const want = known === "days_between" ? "date" : "number";
      if (args.length !== 2 || this.operands(step, args, want, item)) return needs(`args: two ${want}s, each a reference or written out`);
      return "number";
    }
    if (known === "round") {
      const digits = args[1];
      if (args.length < 1 || args.length > 2 || this.operands(step, [args[0]], "number", item) || (digits !== undefined && !Number.isInteger(digits))) return needs("args: a number, then how many decimal places");
      return "number";
    }
    const element = this.list_of(step, raw.list, "list", item);
    if (element === null) return null;
    if (known === "count") return "number";
    if (known === "sum" || known === "min" || known === "max") {
      if (!elements_field(element, step.compute.field, "number")) return needs("field: a number field of the list's items");
      return "number";
    }
    if (known === "filter") {
      const where = raw.where;
      if (!is_record(where) || typeof where.field !== "string" || typeof element === "string" || !("fields" in element)) return needs("where: a condition on a field of the list's items");
      const shape = element.fields[where.field];
      if (shape === undefined) return needs(`where: a condition on one of ${Object.keys(element.fields).join(", ")}`);
      if (!this.compare(step, where.field, shape, where.op, "value" in where, where.value)) return null;
      step.compute.where = { field: where.field, op: where.op as CompareOp, ...("value" in where ? { value: this.kept_value(shape, where.op as CompareOp, where.value) } : {}) };
      return { list: element };
    }
    const other = this.list_of(step, raw.other, "other", item);
    if (other === null) return null;
    if (!elements_field(element, step.compute.key, null) || !elements_field(other, step.compute.key, null)) return needs("key: a field both lists' items have");
    return { list: element };
  }

  // One step checked against the steps before it; null when it is too broken to read further.
  step(given: unknown, number: number, last: boolean): Draft | null {
    const t = prompts.plan;
    if (!is_record(given)) {
      this.say(t.step_not_object, { number });
      return null;
    }
    const id = given.id;
    if (typeof id !== "string" || !id_pattern.test(id)) {
      this.say(t.bad_id, { number });
      return null;
    }
    if (reserved_ids.has(id)) {
      this.say(t.reserved_id, { number, id });
      return null;
    }
    if (this.earlier.has(id)) this.say(t.duplicate_id, { id });
    const kinds = step_kinds.filter((kind) => kind in given);
    if (kinds.length !== 1) {
      if (kinds.length === 0) this.say(t.no_kind, { id, kinds: step_kinds.join(", ") });
      else this.say(t.many_kinds, { id, found: kinds.join(", ") });
      return null;
    }
    const kind = kinds[0]!;
    const allowed = [kind, ...common_keys, ...kind_keys[kind]];
    for (const key of Object.keys(given)) if (!allowed.includes(key)) this.say(t.unknown_key, { id, key, kind, fields: allowed.filter((name) => name !== "id").join(", ") });

    const step: PlanStep = {
      id,
      kind,
      text: "",
      agent: null,
      call: null,
      args: null,
      compute: null,
      gives: null,
      output: null,
      from: [],
      depends_on: [],
      for_each: null,
      parallel: null,
      when: null,
      stop_if_empty: null,
      on_fail: "stop",
      wave: 0,
    };

    // Where it sits: the end steps only last, and a plan ending with one of them.
    if ((kind === "answer" || kind === "plan") && !last) this.say(t.end_not_last);

    // What it does.
    const text_key = kind === "agent" ? "task" : kind;
    if (kind === "agent") {
      if (typeof given.agent !== "string" || !this.offer.agents.includes(given.agent)) this.say(t.unknown_agent, { id, agent: String(given.agent), agents: listed(this.offer.agents) });
      else step.agent = given.agent;
    }
    if (kind === "call") {
      if (typeof given.call !== "string" || !this.offer.calls.includes(given.call)) this.say(t.unknown_call, { id, name: String(given.call), calls: listed(this.offer.calls) });
      else step.call = given.call;
      if (!is_record(given.args)) this.say(t.args_not_object, { id });
      else step.args = given.args;
    }
    if (kind !== "call" && kind !== "compute") {
      const text = given[text_key];
      if (typeof text !== "string" || !text.trim()) this.say(t.empty_text, { id, key: text_key });
      else step.text = text.trim();
    }

    // What it gives.
    if (giving_kinds.has(kind)) {
      if (!("gives" in given)) this.say(t.needs_gives, { id, example: examples.fields });
      else if (!is_record(given.gives)) this.say(t.gives_not_fields, { id, example: examples.fields });
      else {
        const parsed = parse_shape(given.gives, "gives");
        if ("shape" in parsed) step.gives = parsed.shape;
        else this.say(t.bad_shape, { id, at: parsed.wrong_at, list_example: examples.list });
      }
    } else if ("gives" in given) this.say(t.no_gives_here, { id, kind });

    // What it goes through, if anything; read first, since its item is what the step's other references may read.
    let item: Shape | null = null;
    if ("for_each" in given) {
      if (typeof given.for_each !== "string") this.say(t.not_list, { id, key: "for_each", what: "items, as a reference such as found.tasks" });
      else {
        step.for_each = given.for_each;
        const shape = this.resolve(step, given.for_each, null);
        if (shape !== null && (typeof shape === "string" || !("list" in shape))) this.say(t.for_each_not_list, { id, ref: given.for_each, shape: shape_words(shape) });
        else if (shape !== null) item = shape.list;
      }
    }
    if ("parallel" in given) {
      const parallel = given.parallel;
      if (typeof parallel !== "number" || !Number.isInteger(parallel) || parallel < 1 || parallel > most_parallel) this.say(t.bad_parallel, { id, most: most_parallel });
      else if (step.for_each === null) this.say(t.parallel_alone, { id });
      else step.parallel = parallel;
    }

    // What it reads.
    let reads_item = this.templates(step, step.text, item);
    if (step.args) reads_item = this.templates_in(step, step.args, item) || reads_item;
    if ("from" in given) {
      if (!Array.isArray(given.from) || !given.from.every((each) => typeof each === "string")) this.say(t.not_list, { id, key: "from", what: "references such as note.content" });
      else {
        step.from = given.from as string[];
        for (const ref of step.from) {
          if (is_item_ref(ref)) reads_item = true;
          this.resolve(step, ref, item);
        }
      }
    }
    if (kind === "compute") {
      const computed = this.computation(step, given, item);
      for (const arg of [...(step.compute?.args ?? []), step.compute?.list, step.compute?.other]) if (is_item_ref(arg)) reads_item = true;
      if (computed !== null && step.gives !== null) {
        const fields = typeof step.gives !== "string" && "fields" in step.gives ? Object.values(step.gives.fields) : [];
        if (fields.length !== 1 || !same_shape(fields[0]!, computed)) this.say(t.compute_gives, { id, op: step.compute!.op, shape: shape_words(computed) });
      }
    }
    if (step.for_each !== null && item !== null && !reads_item) this.say(t.for_each_no_item, { id, ref: step.for_each, item: examples.item_bare });

    // When it runs, and what ends the plan early.
    if ("when" in given) step.when = this.condition(step, given.when, "when", item);
    if ("stop_if_empty" in given) {
      const fields = step.gives !== null && typeof step.gives !== "string" && "fields" in step.gives ? Object.keys(step.gives.fields) : [];
      if (typeof given.stop_if_empty !== "string" || !fields.includes(given.stop_if_empty)) this.say(t.stop_field, { id, fields: listed(fields) });
      else step.stop_if_empty = given.stop_if_empty;
    }
    if ("on_fail" in given) {
      if (typeof given.on_fail !== "string" || !(fail_choices as readonly string[]).includes(given.on_fail)) this.say(t.bad_on_fail, { id, choices: fail_choices.join(", ") });
      else step.on_fail = given.on_fail as FailChoice;
    }

    // What it waits for beyond what it reads.
    if ("depends_on" in given) {
      if (!Array.isArray(given.depends_on) || !given.depends_on.every((each) => typeof each === "string")) this.say(t.not_list, { id, key: "depends_on", what: "ids of earlier steps" });
      else
        for (const other of given.depends_on as string[]) {
          if (!this.earlier.has(other)) this.say(t.depends_later, { id, other });
          else if (!step.depends_on.includes(other)) step.depends_on.push(other);
        }
    }

    step.output = kind === "ask_user" ? { fields: { answer: "text" } } : step.gives === null ? null : step.for_each !== null ? { list: step.gives } : step.gives;
    step.wave = step.depends_on.reduce((latest, other) => Math.max(latest, (this.earlier.get(other)?.wave ?? -1) + 1), 0);
    return { step };
  }
}

// The plan given, checked whole against what the run offers: the plan with every step's dependencies and wave, or
// every problem found, in plain words for the model to fix in one go.
export function check_plan(given: unknown, offer: PlanOffer, budget?: PlanBudget): { plan: Plan; problems: []; mended: string[] } | { plan: null; problems: string[]; mended: string[] } {
  const mending = mend_plan(given);
  const checked = check_mended(mending.plan, offer, budget);
  return { ...checked, mended: mending.mended };
}

function check_mended(given: unknown, offer: PlanOffer, budget?: PlanBudget): { plan: Plan; problems: [] } | { plan: null; problems: string[] } {
  const t = prompts.plan;
  const checker = new Checker(offer);
  const depth = offer.depth ?? 0;
  if (depth > deepest_plan) return { plan: null, problems: [words(t.too_deep, { depth, most: deepest_plan })] };
  if (!is_record(given) || !Array.isArray(given.steps)) return { plan: null, problems: [words(t.not_object)] };
  const raw = given.steps;
  if (raw.length === 0) return { plan: null, problems: [words(t.no_steps)] };
  if (raw.length > most_plan_steps) return { plan: null, problems: [words(t.too_many, { most: most_plan_steps })] };
  const steps: PlanStep[] = [];
  raw.forEach((each, at) => {
    const draft = checker.step(each, at + 1, at === raw.length - 1);
    if (draft === null) return;
    steps.push(draft.step);
    if (!checker.earlier.has(draft.step.id)) checker.earlier.set(draft.step.id, draft.step);
  });
  const end = raw[raw.length - 1];
  if (!is_record(end) || !("answer" in end || "plan" in end)) checker.say(t.no_end);
  if (budget) {
    for (const step of steps) {
      const tokens = step_tokens(step, budget.fixed_chars(step), [], budget.chars_per_token);
      if (tokens > budget.tokens) checker.say(t.too_large, { id: step.id, tokens, budget: budget.tokens });
    }
  }
  if (checker.problems.length > 0) return { plan: null, problems: checker.problems };
  return { plan: { steps }, problems: [] };
}

// The words a refused plan goes back with.
export function refused_plan_text(problems: string[]): string {
  return words(prompts.plan.refused, { problems: problems.map((problem) => `- ${problem}`).join("\n") });
}

// ── Mending ──────────────────────────────────────────────────────────────────

const list_ops = new Set<string>(["count", "sum", "min", "max", "filter", "difference"]);
const kind_keys_of_outputs = ["agent", "call", "think", "compute", "ask_user"];

// Every text inside a value with the references to one step's fields pointed at another field of it.
function renamed_refs(value: unknown, id: string, field: string): unknown {
  const pattern = new RegExp(`\\b${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.[a-z0-9_]+\\b`, "gi");
  if (typeof value === "string") return value.replace(pattern, `${id}.${field}`);
  if (Array.isArray(value)) return value.map((each) => renamed_refs(each, id, field));
  if (is_record(value)) return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, key === "id" ? each : renamed_refs(each, id, field)]));
  return value;
}

// The plan with the slips small models make most, as measured in docs/done/research-planner-measurement.md, put right
// before it is checked, and a line for each: a question or a think step written as a specialist of that name, a step
// with no gives (which then gives its result as text), gives on a question (whose later references then read its
// answer), a list op's parts written in args, and no answer step at the end.
// What it cannot read as a plan it gives back as it came.
export function mend_plan(given: unknown): { plan: unknown; mended: string[] } {
  if (!is_record(given) || !Array.isArray(given.steps)) return { plan: given, mended: [] };
  const t = prompts.plan.mended;
  const mended: string[] = [];
  let steps: unknown[] = structuredClone(given.steps);
  steps.forEach((each, at) => {
    if (!is_record(each)) return;
    const id = typeof each.id === "string" ? each.id : String(at + 1);
    if (each.agent === "ask_user" && !("ask_user" in each)) {
      each.ask_user = typeof each.task === "string" ? each.task : "";
      delete each.agent;
      delete each.task;
      mended.push(fill(t.question, { id }));
    }
    if (each.agent === "think" && !("think" in each)) {
      each.think = typeof each.task === "string" ? each.task : "";
      delete each.agent;
      delete each.task;
      mended.push(fill(t.think, { id }));
    }
    if (("agent" in each || "think" in each) && !("gives" in each)) {
      each.gives = { result: "text" };
      mended.push(fill(t.no_gives, { id }));
    }
    if ("ask_user" in each && "gives" in each) {
      delete each.gives;
      if (typeof each.id === "string") steps = steps.map((other, other_at) => (other_at > at ? renamed_refs(other, each.id as string, "answer") : other));
      mended.push(fill(t.question_gives, { id }));
    }
    if (typeof each.compute === "string" && list_ops.has(each.compute) && !("list" in each) && Array.isArray(each.args) && typeof each.args[0] === "string") {
      const [list, second, third] = each.args as unknown[];
      each.list = list;
      if (["sum", "min", "max"].includes(each.compute) && typeof second === "string" && !("field" in each)) each.field = second;
      if (each.compute === "filter" && is_record(second) && !("where" in each)) each.where = second;
      if (each.compute === "difference") {
        if (typeof second === "string" && !("other" in each)) each.other = second;
        if (typeof third === "string" && !("key" in each)) each.key = third;
      }
      delete each.args;
      mended.push(fill(t.list_in_args, { id, op: each.compute }));
    }
  });
  const ends = steps.some((each) => is_record(each) && ("answer" in each || "plan" in each));
  if (!ends && steps.length > 0) {
    const ids = new Set(steps.flatMap((each) => (is_record(each) && typeof each.id === "string" ? [each.id] : [])));
    let id = "reply";
    for (let n = 2; ids.has(id); n++) id = `reply_${n}`;
    const from = steps.flatMap((each) => (is_record(each) && typeof each.id === "string" && kind_keys_of_outputs.some((key) => key in each) ? [each.id] : []));
    steps.push({ id, answer: t.answer_text, ...(from.length > 0 ? { from } : {}) });
    mended.push(fill(t.answer, { id }));
  }
  return { plan: { ...given, steps }, mended };
}

// ── Sizes ────────────────────────────────────────────────────────────────────

// About how many tokens one step's fresh call takes: its fixed part (instructions and tools), what the step itself
// says, and the values filled in; a computation runs no model and takes none.
export function step_tokens(step: PlanStep, fixed_chars: number, values: readonly string[], chars_per_token = default_chars_per_token): number {
  if (step.kind === "compute") return 0;
  const own = [step.text, step.args ? JSON.stringify(step.args) : "", step.gives ? JSON.stringify(shape_schema(step.gives)) : ""].join("\n");
  return count_tokens(own, chars_per_token) + Math.ceil(fixed_chars / chars_per_token) + values.reduce((sum, value) => sum + count_tokens(value, chars_per_token), 0);
}

// The steps that may run together, wave by wave in the order the plan gives.
export function plan_waves(plan: Plan): PlanStep[][] {
  const waves: PlanStep[][] = [];
  for (const step of plan.steps) (waves[step.wave] ??= []).push(step);
  return waves;
}

// ── Planner ──────────────────────────────────────────────────────────────────

// The worked example the planner is shown, in a domain of its own so it is not copied into a plan for the request.
export const planner_example = {
  steps: [
    { id: "mail", agent: "mail", task: "Find today's email about a dentist appointment. Give its date, time and place.", gives: { date: "date", time: "text", place: "text" } },
    { id: "events", agent: "calendar", task: "List the events on {{mail.date}}.", gives: { events: [{ title: "text", time: "text" }] } },
    { id: "check", think: "Say whether these events already hold a dentist appointment at {{mail.time}}.", from: ["events.events"], gives: { already: "yes/no" } },
    { id: "add", agent: "calendar", task: "Add an event called Dentist on {{mail.date}} at {{mail.time}}, at {{mail.place}}.", when: { field: "check.already", op: "eq", value: false }, gives: { id: "text" } },
    { id: "reply", answer: "Say whether the appointment was added or was already there.", from: ["mail", "check.already", "add.id"] },
  ],
};

// A specialist the planner may give steps to: its label and one line on what it is for.
export interface PlannerAgent {
  label: string;
  use: string;
}

// The planner's instructions: how to write a plan, the specialists offered, and the worked example.
export function planner_instructions(agents: readonly PlannerAgent[]): string {
  const listed_agents = agents.length > 0 ? agents.map((agent) => `- ${agent.label}: ${agent.use}`).join("\n") : `- ${prompts.plan.none}`;
  return prompts.plan.planner.map((line) => words(line, { agents: listed_agents, open: "{{", close: "}}", example: JSON.stringify(planner_example) })).join("\n\n");
}

// The one tool the planner is offered; its steps are checked by check_plan, so the schema only asks for a list.
export const set_plan_tool = {
  name: "set_plan",
  description: "Sends the whole plan for the user's latest message: its steps in order. The harness checks the plan and runs it; a plan it refuses comes back with every problem, to fix and send again whole.",
  parameters: {
    type: "object",
    properties: { steps: { type: "array", items: { type: "object" }, maxItems: most_plan_steps } },
    required: ["steps"],
    additionalProperties: false,
  },
} as const;
