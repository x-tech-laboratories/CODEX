// Measures the planner alone: each request goes to a model behind an OpenAI-compatible endpoint with the planner's
// instructions and set_plan, the plan it sends is checked by check_plan, a refused plan gets one repair turn, and each
// attempt's outcome, problems, plan, tokens and time go to a JSON Lines file, with a summary printed at the end.
// `node scripts/plan_eval.ts --endpoint http://127.0.0.1:8080/v1 --model inkling-2-mini --rounds 3 --out results.jsonl`

// ── Imports ──────────────────────────────────────────────────────────────────

import { appendFileSync, writeFileSync } from "node:fs";
import { request as http_request } from "node:http";
import { request as https_request } from "node:https";
import { parseArgs } from "node:util";

import { check_plan, planner_instructions, refused_plan_text, set_plan_tool, type Plan, type PlannerAgent, type StepKind } from "../src/shared/conversations/plan.ts";

// ── Requests ─────────────────────────────────────────────────────────────────

// The specialists a conversation run offered on 2026-11-28, as labels with one line each.
const agents: PlannerAgent[] = [
  { label: "contexts", use: "CODEX's contexts (projects and areas of life) and the items they point to; reads, searches and changes them." },
  { label: "graph", use: "the links between contexts, items, people, organisations, topics and places; proposes new ones." },
  { label: "blueprints", use: "the workflows the user has taught; reads them and proposes new ones." },
  { label: "interests", use: "topics CODEX researches on the web for itself; lists and proposes them." },
  { label: "jobs", use: "CODEX's own recurring jobs; lists, adds, changes and removes them." },
  { label: "x_fitness", use: "workouts, food diary, calories and body measurements in X-Fitness." },
  { label: "x_budget", use: "budgets, planned lines and spending transactions in X-Budget." },
  { label: "x_media_tracker", use: "movies, shows, books and games in X-Media-Tracker: what the user plans to watch or read, has watched or read." },
  { label: "files", use: "the user's files: searches and reads them." },
  { label: "x_tasks", use: "the user's tasks in X-Tasks: lists, searches, adds and changes them." },
  { label: "trilium", use: "the user's notes in Trilium: searches and reads them." },
  { label: "firefox_bookmarks", use: "the user's Firefox bookmarks: searches and reads them." },
];

// What a kept plan should look like for a request to count as planned the right way.
interface Expect {
  only_answer?: boolean;
  agents?: string[];
  kinds?: StepKind[];
  parallel?: string[];
}

interface Request {
  id: string;
  shape: string;
  text: string;
  expect: Expect;
}

const requests: Request[] = [
  { id: "thanks", shape: "no work", text: "Thanks, that's everything for now.", expect: { only_answer: true } },
  { id: "lookup", shape: "one lookup", text: "What tasks do I have due today in X-Tasks?", expect: { agents: ["x_tasks"], kinds: ["answer"] } },
  { id: "two_reads", shape: "parallel reads", text: "How much have I spent on groceries this month, and how many calories did I eat yesterday?", expect: { agents: ["x_budget", "x_fitness"], parallel: ["x_budget", "x_fitness"] } },
  { id: "note_to_tasks", shape: "read, extract, loop over items", text: "Read the Trilium note with id 12345, get the tasks from the note's content and save them to X-Tasks.", expect: { agents: ["trilium", "x_tasks"] } },
  { id: "if_overspent", shape: "condition on a number", text: "If I've spent more than 300 on eating out this month, add a task to X-Tasks to review my budget.", expect: { agents: ["x_budget", "x_tasks"] } },
  { id: "which_book", shape: "must ask the user", text: "Add the book I told you about to my reading list.", expect: { kinds: ["ask_user"] } },
  { id: "each_context", shape: "loop or plan later", text: "Go through my open contexts and tell me what each one needs next.", expect: { agents: ["contexts"] } },
  { id: "no_mail", shape: "no specialist can do it", text: "Send an email to my landlord saying the rent will be late.", expect: { only_answer: true } },
];

// ── Model calls ──────────────────────────────────────────────────────────────

interface Turn {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

interface Reply {
  turn: Turn;
  args: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  seconds: number;
}

const { values: options } = parseArgs({
  options: {
    endpoint: { type: "string", default: "http://127.0.0.1:8080/v1" },
    model: { type: "string", default: "" },
    rounds: { type: "string", default: "3" },
    temperature: { type: "string", default: "0.2" },
    max_tokens: { type: "string", default: "4096" },
    tool_choice: { type: "string", default: "required" },
    only: { type: "string", default: "" },
    out: { type: "string", default: "plan_eval.jsonl" },
    "from-round": { type: "string", default: "1" },
    append: { type: "boolean", default: false },
  },
});

// Posts JSON and gives back the parsed answer, waiting as long as the model takes: a CPU-bound model's call runs past
// fetch's five-minute wait for headers.
function post(url: string, payload: unknown): Promise<unknown> {
  const target = new URL(url);
  const send = target.protocol === "https:" ? https_request : http_request;
  return new Promise((resolve, reject) => {
    const outgoing = send(target, { method: "POST", headers: { "content-type": "application/json" }, timeout: 0 }, (incoming) => {
      let text = "";
      incoming.setEncoding("utf8");
      incoming.on("data", (chunk: string) => (text += chunk));
      incoming.on("end", () => {
        if ((incoming.statusCode ?? 500) >= 400) reject(new Error(`The endpoint answered ${incoming.statusCode}: ${text.slice(0, 300)}`));
        else {
          try {
            resolve(JSON.parse(text));
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        }
      });
    });
    outgoing.on("error", reject);
    outgoing.end(JSON.stringify(payload));
  });
}

async function ask(messages: Turn[]): Promise<Reply> {
  const started = performance.now();
  const answered = await post(`${options.endpoint}/chat/completions`, {
    model: options.model,
    messages,
    tools: [{ type: "function", function: set_plan_tool }],
    tool_choice: options.tool_choice,
    temperature: Number(options.temperature),
    max_tokens: Number(options.max_tokens),
  });
  const body = answered as { choices: { message: Turn }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  const turn = body.choices[0]?.message ?? { role: "assistant", content: "" };
  const call = turn.tool_calls?.find((each) => each.function.name === set_plan_tool.name);
  return {
    turn: { role: "assistant", content: turn.content ?? null, ...(turn.tool_calls ? { tool_calls: turn.tool_calls } : {}) },
    args: call?.function.arguments ?? null,
    prompt_tokens: body.usage?.prompt_tokens ?? 0,
    completion_tokens: body.usage?.completion_tokens ?? 0,
    seconds: (performance.now() - started) / 1000,
  };
}

// ── Scoring ──────────────────────────────────────────────────────────────────

// The plan a reply sends, its problems, or why there is none.
function judged(reply: Reply): { plan: Plan | null; problems: string[]; mended: string[]; sent: unknown } {
  if (reply.args === null) return { plan: null, problems: ["no set_plan call"], mended: [], sent: reply.turn.content };
  let sent: unknown;
  try {
    sent = JSON.parse(reply.args);
  } catch {
    return { plan: null, problems: ["set_plan's arguments are not JSON"], mended: [], sent: reply.args };
  }
  const checked = check_plan(sent, { agents: agents.map((agent) => agent.label), calls: [] });
  return { plan: checked.plan, problems: checked.problems, mended: checked.mended, sent };
}

// Whether a kept plan has the shape the request calls for, and what it misses.
function matches(plan: Plan, expect: Expect): string[] {
  const misses: string[] = [];
  const used = new Set(plan.steps.flatMap((step) => (step.agent ? [step.agent] : [])));
  const kinds = new Set(plan.steps.map((step) => step.kind));
  if (expect.only_answer && (plan.steps.length !== 1 || plan.steps[0]!.kind !== "answer")) misses.push("not an answer alone");
  for (const agent of expect.agents ?? []) if (!used.has(agent)) misses.push(`no ${agent} step`);
  for (const kind of expect.kinds ?? []) if (!kinds.has(kind)) misses.push(`no ${kind} step`);
  if (expect.parallel) {
    const first = plan.steps.filter((step) => step.wave === 0 && step.agent !== null).map((step) => step.agent);
    for (const agent of expect.parallel) if (!first.includes(agent)) misses.push(`${agent} not in the first wave`);
  }
  return misses;
}

// ── Running ──────────────────────────────────────────────────────────────────

interface Attempt {
  request: string;
  round: number;
  outcome: "kept" | "repaired" | "refused" | "no_plan";
  first_problems: string[];
  mended: string[];
  second_problems: string[];
  misses: string[];
  steps: number;
  prompt_tokens: number[];
  completion_tokens: number[];
  seconds: number[];
  first_plan: unknown;
  plan: unknown;
}

async function attempt(request: Request, round: number): Promise<Attempt> {
  const messages: Turn[] = [
    { role: "system", content: planner_instructions(agents) },
    { role: "user", content: request.text },
  ];
  const first = await ask(messages);
  const one = judged(first);
  const record: Attempt = { request: request.id, round, outcome: "kept", first_problems: one.problems, mended: one.mended, second_problems: [], misses: [], steps: 0, prompt_tokens: [first.prompt_tokens], completion_tokens: [first.completion_tokens], seconds: [first.seconds], first_plan: one.sent, plan: one.sent };
  let plan = one.plan;
  if (plan === null) {
    const call_id = first.turn.tool_calls?.[0]?.id;
    messages.push(first.turn);
    if (first.args !== null && call_id) messages.push({ role: "tool", tool_call_id: call_id, content: refused_plan_text(one.problems) });
    else messages.push({ role: "user", content: "Call set_plan with the whole plan." });
    const second = await ask(messages);
    const two = judged(second);
    record.prompt_tokens.push(second.prompt_tokens);
    record.completion_tokens.push(second.completion_tokens);
    record.seconds.push(second.seconds);
    record.second_problems = two.problems;
    record.mended = [...one.mended, ...two.mended];
    record.plan = two.sent;
    plan = two.plan;
    record.outcome = plan !== null ? "repaired" : one.problems[0] === "no set_plan call" || one.problems[0]?.includes("not JSON") ? "no_plan" : "refused";
  }
  if (plan !== null) {
    record.steps = plan.steps.length;
    record.misses = matches(plan, request.expect);
  }
  return record;
}

async function main(): Promise<void> {
  if (!options.model) throw new Error("Name the model with --model.");
  const chosen = options.only ? requests.filter((request) => options.only.split(",").includes(request.id)) : requests;
  if (!options.append) writeFileSync(options.out, "");
  const all: Attempt[] = [];
  for (let round = Number(options["from-round"]); round <= Number(options.rounds); round++) {
    for (const request of chosen) {
      let result: Attempt;
      try {
        result = await attempt(request, round);
      } catch (error) {
        result = { request: request.id, round, outcome: "no_plan", first_problems: [String(error)], mended: [], second_problems: [], misses: [], steps: 0, prompt_tokens: [], completion_tokens: [], seconds: [], first_plan: null, plan: null };
      }
      all.push(result);
      appendFileSync(options.out, `${JSON.stringify(result)}\n`);
      console.error(`${request.id} round ${round}: ${result.outcome}${result.misses.length > 0 ? ` (${result.misses.join(", ")})` : ""}`);
    }
  }
  console.log(summary(chosen, all));
}

// A Markdown table: per request, how many attempts were kept at once, after repair, refused or sent no plan, how many
// kept plans had the right shape, and the mean tokens and seconds of the first call.
function summary(chosen: Request[], all: Attempt[]): string {
  const mean = (numbers: number[]) => (numbers.length > 0 ? Math.round(numbers.reduce((sum, each) => sum + each, 0) / numbers.length) : 0);
  const rows = chosen.map((request) => {
    const mine = all.filter((each) => each.request === request.id);
    const count = (outcome: Attempt["outcome"]) => mine.filter((each) => each.outcome === outcome).length;
    const kept = mine.filter((each) => each.outcome === "kept" || each.outcome === "repaired");
    const right = kept.filter((each) => each.misses.length === 0).length;
    const seconds = mine.flatMap((each) => each.seconds.slice(0, 1));
    return `| ${request.id} | ${request.shape} | ${count("kept")} | ${count("repaired")} | ${count("refused")} | ${count("no_plan")} | ${right}/${kept.length} | ${mean(mine.flatMap((each) => each.prompt_tokens.slice(0, 1)))} | ${mean(mine.flatMap((each) => each.completion_tokens.slice(0, 1)))} | ${(seconds.reduce((sum, each) => sum + each, 0) / Math.max(1, seconds.length)).toFixed(1)} |`;
  });
  return [`Model ${options.model}, ${options.rounds} rounds, temperature ${options.temperature}, tool_choice ${options.tool_choice}.`, "", "| Request | Shape | Kept | Repaired | Refused | No plan | Right shape | Prompt tokens | Output tokens | Seconds |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |", ...rows].join("\n");
}

await main();
