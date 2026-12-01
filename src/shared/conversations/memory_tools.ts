// What a run is told of the conversation's working memory and the calls that change it: the block that goes with every
// message, the line after each call saying where the work stands, and write_memory, each call adding, changing or
// removing one thing through the store and answering with the whole state.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { JsonSchema } from "@x-tech-laboratories/x-app/api_spec";

import { fill, prompts } from "../prompts/prompts.ts";
import { current_task, is_open, note_kinds, task_statuses, working_memory_text, type WorkingMemory } from "./working_memory.ts";

// ── Words ────────────────────────────────────────────────────────────────────

// The block a run is given with the user's message: the state as the model reads it, and, while a task is open, to
// carry on from it.
export function memory_part(memory: WorkingMemory): string {
  const words = prompts.working_memory;
  return [words.heading, working_memory_text(memory), memory.tasks.some(is_open) ? words.carry_on : ""].filter(Boolean).join("\n");
}

// The short line after each call while a task is open, so the run keeps its place and its tasks current.
export function memory_reminder(memory: WorkingMemory): string {
  const now = current_task(memory);
  if (!now) return "";
  const closed = memory.tasks.filter((each) => !is_open(each)).length;
  return fill(prompts.working_memory.reminder, { closed, total: memory.tasks.length, id: now.id, text: now.text });
}

// How many calls a run makes before it is nudged to add tasks.
export const calls_before_nudge = 3;

// The answer to a call that changed it: the state as kept and what to do next.
export function memory_answer(memory: WorkingMemory): string {
  const now = current_task(memory);
  const next = now ? fill(prompts.working_memory.next_task, { id: now.id, text: now.text }) : memory.tasks.length > 0 ? prompts.working_memory.all_closed : "";
  return [working_memory_text(memory), next].filter(Boolean).join("\n");
}

// ── Tools ────────────────────────────────────────────────────────────────────

// One tool for every change, since every tool a small window carries costs it room; each call still changes one thing.
interface MemoryTool {
  name: string;
  description: string;
  brief: string;
  parameters: JsonSchema;
  // The store call that makes the change asked for, and its arguments after the conversation's id.
  route: (given: Record<string, unknown>) => { call: string; args: unknown[] };
}

// The fields given, leaving out those not given.
function given_of(given: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter((key) => given[key] !== undefined).map((key) => [key, given[key]]));
}

function is_note_kind(kind: unknown): boolean {
  return kind === "note" || kind === "decision";
}

// What one write_memory call does: adds a task, or with a note's kind a note; with a task's id (t…) changes or removes
// that task, with a note's (n…) that note.
function route(given: Record<string, unknown>): { call: string; args: unknown[] } {
  const id = typeof given.id === "string" ? given.id.trim() : "";
  if (!id) return is_note_kind(given.kind) ? { call: "add_working_note", args: [given.text, given.kind] } : { call: "add_working_task", args: [given.text, given.parent || null, null, given.status, given.note] };
  if (id.startsWith("n")) return given.remove === true ? { call: "remove_working_note", args: [id] } : { call: "change_working_note", args: [id, given.text, is_note_kind(given.kind) ? given.kind : undefined] };
  if (given.remove === true) return { call: "remove_working_task", args: [id] };
  const changes = given_of(given, ["status", "note", "text", "parent"]);
  return { call: "change_working_task", args: [id, changes.parent === "" ? { ...changes, parent: null } : changes] };
}

export const memory_tools: readonly MemoryTool[] = [
  {
    name: "write_memory",
    description:
      "Changes one thing in your working memory. Without id: adds a task (at the top, or beneath parent), or with kind note or decision, a note. With id: changes that task (status, note of what you decided, text, parent, empty for the top) or note, or removes it, and what is beneath a task, with remove true.",
    brief: "Adds a task, or with kind a note; with id, changes or removes it.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string" },
        kind: { type: "string", enum: ["task", ...note_kinds] },
        text: { type: "string" },
        status: { type: "string", enum: [...task_statuses] },
        note: { type: "string" },
        parent: { type: "string" },
        remove: { type: "boolean" },
      },
      additionalProperties: false,
    },
    route,
  },
];

export const memory_tool_names: ReadonlySet<string> = new Set(memory_tools.map((tool) => tool.name));

export function memory_tool(name: string): MemoryTool | undefined {
  return memory_tools.find((tool) => tool.name === name);
}
