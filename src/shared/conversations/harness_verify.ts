// Deterministic top-level selector, compact working-memory view and post-step verification for the step-at-a-time
// harness. Keeps control flow and hallucination checks in code so a small local model only makes narrow micro-decisions.

// ── Imports ──────────────────────────────────────────────────────────────────

import { current_task, is_open, type TaskExpectation, type WorkingMemory, type WorkingTask } from "./working_memory.ts";

// ── Selector ─────────────────────────────────────────────────────────────────

export type FastRoute = "resume" | "fast_answer" | "classify";

// Short conversational acknowledgements or greetings that never need tool schemas or planning.
const trivial_message = /^(thanks|thank you|thx|ty|cheers|ok|okay|got it|sounds good|great|awesome|cool|nice|perfect|hi|hello|hey|good morning|good afternoon|good evening|bye|goodbye|see you)[!.,\s]*(that's (all|everything|it)( for now)?)?[!.,\s]*$/i;

const carry_on_message = /^(carry on|continue|keep going|go on|next|resume)[!.,\s]*$/i;

const leading_greeting = /^(hi|hello|hey|good morning|good afternoon|good evening)[!.,\s]+/i;
const lookup_question_start = /^(when|when'?s|where|where'?s|wheres|what|what'?s|whats|who|who'?s|which|how much|how many|do i have|is there|are there|can you find|find|show me|list|check)\b/i;
const personal_reference = /\b(i|i'?m|im|my|me|mine)\b/i;
const write_intent = /\b(add|create|delete|remove|move|merge|archive|rename|send|email|update|edit|change|mark|complete)\b/i;

// Strips the CODEX harness-note wrapper when run.ts prepends awaiting/volatile notes before "The user wrote:".
export function strip_harness_notes(message: string): string {
  const trimmed = message.trim();
  const marker = "[End of CODEX's notes.]";
  if (!trimmed.startsWith("[CODEX harness notes")) return trimmed;
  const end = trimmed.indexOf(marker);
  if (end === -1) return trimmed;
  return trimmed.slice(end + marker.length).replace(/^\s*The user wrote:\s*/i, "").trim();
}

// True when the user is asking a lookup question that CODEX should search before ever asking the user.
export function should_search_before_asking(message: string): boolean {
  const trimmed = strip_harness_notes(message).replace(leading_greeting, "").trim();
  return lookup_question_start.test(trimmed) && !write_intent.test(trimmed);
}

// True when the user is asking a personal question about their own data/priorities that should check CODEX before answering.
export function should_search_before_answering(message: string): boolean {
  const trimmed = strip_harness_notes(message).replace(leading_greeting, "").trim();
  return should_search_before_asking(message) && personal_reference.test(trimmed);
}

const conditional_action_pattern = /(?<!\bas\s)\bif\b[\s\S]{1,120}\b(add|create|move|delete|remove|archive|merge|update|complete|link)\b/i;

// True when a request clearly spans multiple specialists or a conditional action, so route=single should promote to work.
export function should_use_work_loop(message: string, specialist_labels: readonly string[]): boolean {
  const text = strip_harness_notes(message);
  const lower = text.toLowerCase();
  if (conditional_action_pattern.test(text)) return true;
  let hits = 0;
  for (const label of specialist_labels) {
    if (label === "tree_read" || label === "tree" || label === "memory" || label === "guidance" || label === "interests" || label === "jobs") continue;
    const spaced = label.toLowerCase().replace(/_/g, "[-_\\s]?");
    if (new RegExp(`\\b${spaced}\\b`, "i").test(lower)) hits += 1;
    if (hits >= 2) return true;
  }
  return false;
}

// Decides deterministically whether to skip the route classifier altogether:
// 1. Open tasks or waiting proposals -> resume working memory directly.
// 2. Trivial greeting/thanks with no open tasks -> fast single-turn answer with no tools.
// 3. Everything else -> ask the tiny route classifier.
export function fast_route(message: string, memory: WorkingMemory, waiting_proposals: boolean): FastRoute {
  const trimmed = strip_harness_notes(message);
  const has_open = memory.tasks.some(is_open);
  if (waiting_proposals || has_open || carry_on_message.test(trimmed)) return "resume";
  if (trimmed.length <= 60 && !trimmed.includes("?") && trivial_message.test(trimmed)) return "fast_answer";
  return "classify";
}

// ── Verification ─────────────────────────────────────────────────────────────

export interface StepVerificationInput {
  kind: "run_agent" | "map_items";
  result: string;
  is_error: boolean;
  // Whether a mutating tool or proposal ran during this step.
  had_mutation: boolean;
  had_proposal: boolean;
  // Optional typed task expectation so write tasks cannot silently pass with zero mutations.
  expect?: TaskExpectation;
  // For map_items: how many items were in the input list vs produced a non-error result.
  expected_items?: number;
  handled_items?: number;
}

export interface StepVerification {
  ok: boolean;
  // True when proposals were staged and wait for user approval, so the loop should stop and ask.
  pause_for_approval: boolean;
  // True when failure suggests splitting the task into smaller subtasks.
  should_split: boolean;
  reason: string;
  summary: string;
}

// Patterns that indicate a specialist's reply claims it performed a concrete write.
const claimed_write = /\b(i('ve| have)?\s+(added|created|moved|merged|deleted|removed|archived|updated|renamed|linked|completed|sent)|successfully\s+(added|created|moved|merged|deleted|removed|archived|updated|renamed|linked|completed|sent))\b/i;

const negated_write = /\b(can't|cannot|unable|did not|didn't|could not|couldn't|failed to|not done yet|waits for|waiting for|proposed|proposal)\b/i;

// Proposal phrasing emitted by CODEX's action policy wrapper when a write is staged.
const proposal_marker = /\b(not done yet:.*waits for the user's approval|it is proposal [a-z0-9-]+)\b/i;

function clip_summary(text: string, max = 450): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

// Verifies a step's result in code before committing it as done in working memory.
export function verify_step_outcome(input: StepVerificationInput): StepVerification {
  const trimmed = input.result.trim();
  const staged = input.had_proposal || proposal_marker.test(trimmed);

  if (input.is_error) {
    return {
      ok: false,
      pause_for_approval: false,
      should_split: true,
      reason: clip_summary(trimmed || "The step returned an error."),
      summary: clip_summary(trimmed || "Step error."),
    };
  }

  if (staged) {
    return {
      ok: true,
      pause_for_approval: true,
      should_split: false,
      reason: "Changes were proposed and wait for user approval.",
      summary: clip_summary(trimmed),
    };
  }

  if (input.kind === "map_items") {
    const expected = input.expected_items ?? 0;
    const handled = input.handled_items ?? 0;
    if (expected === 0) {
      return {
        ok: false,
        pause_for_approval: false,
        should_split: false,
        reason: "The list to map over was empty.",
        summary: "Empty list.",
      };
    }
    if (handled < expected) {
      return {
        ok: false,
        pause_for_approval: false,
        should_split: true,
        reason: `Only ${handled} of ${expected} items succeeded during map_items.`,
        summary: clip_summary(trimmed || `${handled}/${expected} items handled.`),
      };
    }
    return {
      ok: true,
      pause_for_approval: false,
      should_split: false,
      reason: "",
      summary: clip_summary(trimmed || `Mapped all ${expected} items.`),
    };
  }

  if (!trimmed) {
    return {
      ok: false,
      pause_for_approval: false,
      should_split: true,
      reason: "The specialist returned an empty answer.",
      summary: "Empty answer.",
    };
  }

  // Enforce explicit write expectations deterministically (prevents marking write tasks done after read-only or prose replies).
  if (input.expect === "write" && !input.had_mutation && !input.had_proposal) {
    return {
      ok: false,
      pause_for_approval: false,
      should_split: false,
      reason: "Task expected a write, but no mutating tool call or proposal ran. Call the specialist to perform the actual write.",
      summary: clip_summary(trimmed),
    };
  }

  // Catch hallucinated writes: specialist claims it mutated something while zero mutating calls ran.
  if (!input.had_mutation && claimed_write.test(trimmed) && !negated_write.test(trimmed)) {
    return {
      ok: false,
      pause_for_approval: false,
      should_split: false,
      reason: "Specialist claimed a write succeeded, but no mutating tool call ran.",
      summary: clip_summary(trimmed),
    };
  }

  return {
    ok: true,
    pause_for_approval: false,
    should_split: false,
    reason: "",
    summary: clip_summary(trimmed),
  };
}

// ── Grounding & Coverage Checks ──────────────────────────────────────────────

const code_block_pattern = /```[\s\S]*?(?:```|$)/g;
const url_pattern = /https?:\/\/[^\s<>()[\]"'`]+/g;
const version_pattern = /(?<![\w.])v?(\d+(?:\.\d+)+)(?![\w.]*\d)/g;

const month_names: readonly (readonly string[])[] = [
  ["january", "jan"],
  ["february", "feb"],
  ["march", "mar"],
  ["april", "apr"],
  ["may"],
  ["june", "jun"],
  ["july", "jul"],
  ["august", "aug"],
  ["september", "sep", "sept"],
  ["october", "oct"],
  ["november", "nov"],
  ["december", "dec"],
];
const month_map = new Map<string, number>(month_names.flatMap((names, index) => names.map((name) => [name, index + 1] as [string, number])));
const month_alt = `(${[...month_map.keys()].sort((a, b) => b.length - a.length).join("|")})\\.?`;

type DateField = "year" | "month" | "day";
const date_formats: readonly [RegExp, readonly DateField[]][] = [
  [/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, ["year", "month", "day"]],
  [new RegExp(`\\b${month_alt}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "gi"), ["month", "day", "year"]],
  [new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${month_alt},?\\s+(\\d{4})\\b`, "gi"), ["day", "month", "year"]],
];

interface FoundDate {
  written: string;
  key: string;
}

function find_dates(text: string): FoundDate[] {
  const found: FoundDate[] = [];
  for (const [pattern, fields] of date_formats) {
    for (const match of text.matchAll(pattern)) {
      const parts = Object.fromEntries(fields.map((field, index) => [field, match[index + 1] ?? ""])) as Record<DateField, string>;
      const month = /^\d+$/.test(parts.month) ? Number(parts.month) : (month_map.get(parts.month.toLowerCase()) ?? 0);
      const year = Number(parts.year);
      const day = Number(parts.day);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        found.push({ written: match[0], key: `${year}-${month}-${day}` });
      }
    }
  }
  return found;
}

// Lists URLs cited in the answer that appear nowhere in the captured evidence.
export function uncited_urls(answer: string, evidence: string): string[] {
  const urls = new Set((answer.match(url_pattern) ?? []).map((url) => url.replace(/[.,;:!?]+$/, "")));
  return [...urls].filter((url) => !evidence.includes(url));
}

// Lists version numbers and calendar dates stated in prose that appear nowhere in the evidence (dates normalized by value).
export function unsupported_values(answer: string, evidence: string): string[] {
  const prose = answer.replace(code_block_pattern, " ").replace(url_pattern, " ");
  const known_versions = new Set([...evidence.matchAll(version_pattern)].map((match) => match[1]!));
  const known_dates = new Set(find_dates(evidence).map((date) => date.key));
  const values = [...prose.matchAll(version_pattern)].map((match) => match[1]!).filter((version) => !known_versions.has(version));
  values.push(...find_dates(prose).filter((date) => !known_dates.has(date.key)).map((date) => date.written));
  return [...new Set(values)];
}

const exhaustive_request = /\b(list all|go through|classify|categorize|categorise)\b|\b(all|every|each)\s+(the\s+|my\s+)?[a-z]/i;

// Lists captured item titles omitted from an answer when the user asked to cover all/every/each item.
export function missing_listed_items(request: string, answer: string, listed_titles: readonly string[]): string[] {
  if (!exhaustive_request.test(request) || listed_titles.length === 0) return [];
  const lower = answer.toLowerCase();
  const seen = new Set<string>();
  const missing: string[] = [];
  for (const raw of listed_titles.slice(0, 25)) {
    const title = raw.trim();
    if (title.length < 2) continue;
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (!lower.includes(key)) missing.push(title);
  }
  return missing;
}

export interface GroundingCheckInput {
  request: string;
  answer: string;
  evidence: string;
  today?: string;
  listed_titles?: readonly string[];
}

// Deterministic post-check over a synthesized answer: flags uncited URLs, ungrounded dates/versions, and omitted items.
export function grounding_problems(input: GroundingCheckInput): string[] {
  const trimmed = input.answer.trim();
  if (!trimmed || !input.evidence.trim()) return [];
  const full_evidence = [input.request, input.today ?? "", input.evidence].filter(Boolean).join("\n");
  const problems: string[] = [];
  const bad_urls = uncited_urls(trimmed, full_evidence);
  if (bad_urls.length > 0) problems.push(`Remove or verify URLs not present in the tool results: ${bad_urls.join(", ")}.`);
  const bad_values = unsupported_values(trimmed, full_evidence);
  if (bad_values.length > 0) problems.push(`Remove or correct dates/versions not found in the tool results: ${bad_values.join(", ")}.`);
  const omitted = missing_listed_items(input.request, trimmed, input.listed_titles ?? []);
  if (omitted.length > 0) problems.push(`Cover every listed item; these were omitted: ${omitted.join(", ")}.`);
  return problems;
}

// ── Compact Memory View ──────────────────────────────────────────────────────

function ancestors_of(memory: WorkingMemory, id: string): Set<string> {
  const by_id = new Map(memory.tasks.map((task) => [task.id, task]));
  const chain = new Set<string>();
  for (let at: string | null = id; at !== null; at = by_id.get(at)?.parent ?? null) {
    if (chain.has(at)) break;
    chain.add(at);
  }
  return chain;
}

function depth_of(memory: WorkingMemory, task: WorkingTask): number {
  const by_id = new Map(memory.tasks.map((each) => [each.id, each]));
  let depth = 0;
  for (let at: string | null = task.parent; at !== null; at = by_id.get(at)?.parent ?? null) {
    depth += 1;
    if (depth > 10) break;
  }
  return depth;
}

function render_task(memory: WorkingMemory, task: WorkingTask, active_id: string | null): string {
  const indent = "  ".repeat(depth_of(memory, task));
  const marker = task.id === active_id ? " <- current" : "";
  const expect = task.expect && is_open(task) ? ` (${task.expect})` : "";
  const note = task.note ? ` — ${task.note}` : "";
  return `${indent}- [${task.status}] ${task.id}${expect}: ${task.text}${note}${marker}`;
}

function render_facts(memory: WorkingMemory): string[] {
  const entries = Object.entries(memory.facts ?? {});
  return entries.length > 0 ? ["Facts:", ...entries.map(([key, value]) => `- ${key}: ${value}`)] : [];
}

// Renders working memory within a character budget so small models always see the active path, open tasks, structured
// facts, and recent notes without overflowing a narrow window.
export function compact_memory_view(memory: WorkingMemory, max_chars = 2800): string {
  const fact_lines = render_facts(memory);
  if (memory.tasks.length === 0 && memory.notes.length === 0 && fact_lines.length === 0) return "(empty — no tasks or notes yet)";
  const active = current_task(memory);
  const full_lines = [
    ...memory.tasks.map((task) => render_task(memory, task, active?.id ?? null)),
    ...memory.notes.map((note) => `- (${note.kind} ${note.id}) ${note.text}`),
    ...fact_lines,
  ];
  const full = full_lines.join("\n");
  if (full.length <= max_chars) return full;

  // Keep active path + all open tasks + recently failed tasks + facts + last 6 notes; count collapsed closed tasks.
  const keep = active ? ancestors_of(memory, active.id) : new Set<string>();
  for (const task of memory.tasks) if (is_open(task) || task.status === "failed") keep.add(task.id);
  const kept_tasks = memory.tasks.filter((task) => keep.has(task.id));
  const collapsed = memory.tasks.length - kept_tasks.length;
  const lines: string[] = [];
  if (collapsed > 0) lines.push(`(${collapsed} completed/skipped task(s) collapsed)`);
  for (const task of kept_tasks) lines.push(render_task(memory, task, active?.id ?? null));
  const tail_notes = memory.notes.slice(-6);
  if (memory.notes.length > tail_notes.length) lines.push(`(${memory.notes.length - tail_notes.length} earlier note(s) omitted)`);
  for (const note of tail_notes) lines.push(`- (${note.kind} ${note.id}) ${note.text}`);
  lines.push(...fact_lines);
  const compacted = lines.join("\n");
  return compacted.length <= max_chars ? compacted : `${compacted.slice(0, max_chars - 1)}…`;
}

function try_extract_array(raw: string): unknown[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === "object") {
      const arrays = Object.values(parsed as Record<string, unknown>).filter((val) => Array.isArray(val)) as unknown[][];
      if (arrays.length === 1) return arrays[0]!;
    }
  } catch {
    // Not valid JSON.
  }
  return null;
}

// Extracts an array of items from a specialist's text (JSON array, object with a single array field, embedded JSON
// before trailing harness reminders, or a Markdown bullet/numbered list) so code-driven map_items never drops items.
export function extract_list_items(text: string): unknown[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  // 1. Try fenced JSON block or whole text first.
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    const found = try_extract_array(fenced[1].trim());
    if (found) return found;
  }
  const direct = try_extract_array(trimmed);
  if (direct) return direct;
  // 2. Scan for an embedded JSON array or object (e.g. followed by CODEX's [Working memory: ...] reminder).
  for (let start = 0; start < trimmed.length; start += 1) {
    const open = trimmed[start];
    if (open !== "[" && open !== "{") continue;
    const close = open === "[" ? "]" : "}";
    let depth = 0;
    let in_string = false;
    let escaped = false;
    for (let end = start; end < trimmed.length; end += 1) {
      const ch = trimmed[end]!;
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
          const found = try_extract_array(trimmed.slice(start, end + 1));
          if (found) return found;
          break;
        }
      }
    }
  }
  // 3. Fallback: Markdown bullet or numbered list lines.
  return trimmed
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^([-*•]|\d+[.)])\s+\S/.test(line))
    .map((line) => line.replace(/^([-*•]|\d+[.)])\s+/, "").trim());
}
