// What a run is told of the conversation's working memory and the calls that change it: the block that goes with every
// message, the line after each call saying where the work stands, and write_task and write_note, each call adding,
// changing or removing one thing through the store and answering with the whole state.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { JsonSchema } from "@x-tech-laboratories/x-app/api_spec";

import { fill, prompts } from "../prompts/prompts.ts";
import { current_task, is_open, note_kinds, subtree_ids, task_statuses, working_memory_text, type WorkingMemory } from "./working_memory.ts";

// ── Words ────────────────────────────────────────────────────────────────────

// The block a run is given with the user's message: the state as the model reads it, and, while a task is open, to
// carry on from it. Specialists scoped to a step see only its ancestors, the step, and its descendants.
export function memory_part(memory: WorkingMemory, scope?: string): string {
  const words = prompts.working_memory;
  const scoped = scope && memory.tasks.some((each) => each.id === scope) ? scope : undefined;
  const heading = scoped ? fill(words.space_heading, { id: scoped }) : words.heading;
  const text = working_memory_text(memory, scoped ? { scope: scoped } : { collapse_owned: true });
  const has_open = scoped
    ? subtree_ids(memory, scoped).some((id) => {
        const task = memory.tasks.find((each) => each.id === id);
        return task ? is_open(task) : false;
      })
    : memory.tasks.some(is_open);
  return [heading, text, has_open ? words.carry_on : ""].filter(Boolean).join("\n");
}

// The short line after each call while a task is open, so the run keeps its place and its tasks current.
export function memory_reminder(memory: WorkingMemory, scope?: string): string {
  const scoped = scope && memory.tasks.some((each) => each.id === scope) ? scope : undefined;
  const now = current_task(memory, scoped);
  if (!now) return "";
  const pool = scoped ? memory.tasks.filter((each) => subtree_ids(memory, scoped).includes(each.id)) : memory.tasks;
  const closed = pool.filter((each) => !is_open(each)).length;
  return fill(prompts.working_memory.reminder, { closed, total: pool.length, id: now.id, text: now.text });
}

// How many calls a run makes before it is nudged to add tasks.
export const calls_before_nudge = 3;

// The answer to a call that changed it: the state as kept and what to do next.
export function memory_answer(memory: WorkingMemory, scope?: string): string {
  const scoped = scope && memory.tasks.some((each) => each.id === scope) ? scope : undefined;
  const now = current_task(memory, scoped);
  const pool_size = scoped ? subtree_ids(memory, scoped).length : memory.tasks.length;
  const next = now ? fill(prompts.working_memory.next_task, { id: now.id, text: now.text }) : pool_size > 0 ? prompts.working_memory.all_closed : "";
  return [working_memory_text(memory, scoped ? { scope: scoped } : { collapse_owned: true }), next].filter(Boolean).join("\n");
}

// ── Tools ────────────────────────────────────────────────────────────────────

// One tool for tasks and one for notes rather than one for each change, since every tool a small window carries costs
// it room; each call still changes one thing.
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

function id_of(given: Record<string, unknown>): string {
  return typeof given.id === "string" ? given.id.trim() : "";
}

export const memory_tools: readonly MemoryTool[] = [
  {
    name: "write_task",
    description:
      "Adds one task to your working memory, at the top or beneath parent; with id, changes that task instead (status, note of what you decided, text, parent, empty for the top), or removes it and what is beneath it with remove true.",
    brief: "Adds a task; with id, changes or removes it.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string" },
        text: { type: "string" },
        status: { type: "string", enum: [...task_statuses] },
        note: { type: "string" },
        parent: { type: "string" },
        remove: { type: "boolean" },
        inspect: { type: "boolean" },
      },
      additionalProperties: false,
    },
    route: (given) => {
      const id = id_of(given);
      if (!id) return { call: "add_working_task", args: [given.text, given.parent || null, null, given.status, given.note] };
      if (given.remove === true) return { call: "remove_working_task", args: [id] };
      const changes = given_of(given, ["status", "note", "text", "parent"]);
      return { call: "change_working_task", args: [id, changes.parent === "" ? { ...changes, parent: null } : changes] };
    },
  },
  {
    name: "write_note",
    description: "Keeps a note in your working memory of what you found, or with kind decision, what is settled; with id, changes that note instead, or removes it with remove true.",
    brief: "Adds a note; with id, changes or removes it.",
    parameters: {
      type: "object",
      properties: { id: { type: "string" }, text: { type: "string" }, kind: { type: "string", enum: [...note_kinds] }, remove: { type: "boolean" } },
      additionalProperties: false,
    },
    route: (given) => {
      const id = id_of(given);
      if (!id) return { call: "add_working_note", args: [given.text, given.kind] };
      if (given.remove === true) return { call: "remove_working_note", args: [id] };
      return { call: "change_working_note", args: [id, given.text, given.kind] };
    },
  },
];

export const memory_tool_names: ReadonlySet<string> = new Set(memory_tools.map((tool) => tool.name));

export function memory_tool(name: string): MemoryTool | undefined {
  return memory_tools.find((tool) => tool.name === name);
}
