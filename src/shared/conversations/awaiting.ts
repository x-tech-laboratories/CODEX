// What a reply left waiting for the user: the changes it staged for approval in its conversation and the question it
// asked them to confirm. The user's next message is read against it in code first: a plain yes approves those changes
// through the Inbox's own approval and a plain no rejects them, so a small model never has to read "yes" right; anything
// else goes to the model with what waits said beside it.

// ── Imports ──────────────────────────────────────────────────────────────────

import { eq } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { drizzle_of } from "../feature.ts";
import { fill, prompts } from "../prompts/prompts.ts";
import type { ToolCallRecord } from "./model.ts";
import { conversation_row } from "./records.ts";
import { conversations } from "./schema.ts";
import { is_open, longest_task, type ListedTask, type WorkingMemory } from "./working_memory.ts";

// ── State ────────────────────────────────────────────────────────────────────

export interface Awaiting {
  // The proposals the reply staged in this conversation, by id.
  proposal_ids: string[];
  // The question it ended on asking the user to confirm; empty when it asked none.
  question: string;
}

export function parse_awaiting(stored: string): Awaiting | null {
  if (!stored) return null;
  try {
    const parsed = JSON.parse(stored) as Partial<Awaiting>;
    const proposal_ids = Array.isArray(parsed.proposal_ids) ? parsed.proposal_ids.filter((id): id is string => typeof id === "string") : [];
    const question = typeof parsed.question === "string" ? parsed.question : "";
    return proposal_ids.length > 0 || question ? { proposal_ids, question } : null;
  } catch {
    return null;
  }
}

export function read_awaiting(database: SqlDatabase, conversation_id: string): Awaiting | null {
  return parse_awaiting(conversation_row(database, conversation_id).awaiting);
}

// Keeps what waits, or clears it for null.
export function write_awaiting(database: SqlDatabase, conversation_id: string, awaiting: Awaiting | null): void {
  const stored = awaiting && (awaiting.proposal_ids.length > 0 || awaiting.question) ? JSON.stringify(awaiting) : "";
  drizzle_of(database).update(conversations).set({ awaiting: stored }).where(eq(conversations.id, conversation_id)).run();
}

// ── Reading a reply ──────────────────────────────────────────────────────────

// The proposals a reply's calls staged, its specialists' among them, in order.
export function staged_proposals(calls: ToolCallRecord[]): string[] {
  return calls.flatMap((call) => [...(call.outcome === "proposed" && call.proposal_id ? [call.proposal_id] : []), ...staged_proposals(call.calls ?? [])]);
}

// Words that make a question at the end of a reply one asking the user to confirm something it would do.
const confirming = /\b(approve|approval|proceed|go ahead|confirm|shall i|should i|do you want me|would you like me|want me to|ok to|okay to|apply (these|them|the changes)|make (these|the) changes)\b/i;

// The question a reply ends on asking the user to confirm, as it wrote it; empty when its last paragraph asks none.
export function confirm_question(text: string): string {
  const last = text.trim().split(/\n\s*\n/).at(-1) ?? "";
  const sentences = last.match(/[^.!?\n]*\?/g) ?? [];
  const asked = sentences.map((each) => each.replace(/^[\s*_>#-]+/, "").trim()).filter((each) => confirming.test(each));
  const question = asked.at(-1) ?? "";
  return question.length > 300 ? `${question.slice(0, 299)}…` : question;
}

// The items of the last list in a reply, numbered or bulleted, at least two; none when it has no such list.
export function listed_steps(text: string): string[] {
  const blocks: string[][] = [];
  let current: string[] = [];
  for (const line of text.split("\n")) {
    const found = /^\s*(?:\d+[.)]|[-*•])\s+(.+)$/.exec(line);
    if (found) current.push(found[1]!.replace(/\*\*/g, "").trim());
    else if (line.trim() && current.length > 0) {
      blocks.push(current);
      current = [];
    }
  }
  if (current.length > 0) blocks.push(current);
  return (blocks.filter((block) => block.length >= 2).at(-1) ?? []).filter(Boolean);
}

// The tasks a reply asking to confirm a list of changes leaves, when no task is open: each change still to do.
export function confirmed_list(text: string, memory: WorkingMemory): ListedTask[] | null {
  if (memory.tasks.some(is_open) || !confirm_question(text)) return null;
  const steps = listed_steps(text).map((step) => step.replace(/\s+/g, " ").trim().slice(0, longest_task)).filter(Boolean);
  if (steps.length < 2) return null;
  return steps.slice(0, 40).map((step) => ({ text: step, status: "todo", note: "" }));
}

// ── Reading the answer ───────────────────────────────────────────────────────

const yes_phrases = [
  "yes",
  "yeah",
  "yep",
  "yup",
  "y",
  "sure",
  "ok",
  "okay",
  "alright",
  "all right",
  "fine",
  "proceed",
  "go ahead",
  "go for it",
  "do it",
  "do that",
  "do them",
  "do so",
  "please do",
  "carry on",
  "approved",
  "approve",
  "approve them",
  "approve all",
  "i approve",
  "confirmed",
  "confirm",
  "you have my approval",
  "sounds good",
  "looks good",
  "make the changes",
  "apply them",
  "apply the changes",
];
const no_phrases = ["no", "nope", "nah", "n", "don't", "dont", "do not", "don't do it", "do not do it", "stop", "cancel", "reject", "reject them", "reject all", "never mind", "nevermind", "no thanks", "not now", "leave it"];
const filler = ["please", "thanks", "thank you", "then", "now", "all", "it", "them", "of them", "please do", "and", "just"];

// Whether the whole message is made of these phrases and filler, nothing else.
function made_of(message: string, phrases: string[]): boolean {
  let rest = ` ${message} `;
  let found = false;
  const sorted = [...phrases, ...filler].sort((first, second) => second.length - first.length);
  for (let changed = true; changed; ) {
    changed = false;
    for (const phrase of sorted) {
      const at = rest.indexOf(` ${phrase} `);
      if (at < 0) continue;
      if (phrases.includes(phrase)) found = true;
      rest = `${rest.slice(0, at)} ${rest.slice(at + phrase.length + 2)}`;
      changed = true;
    }
  }
  return found && rest.trim() === "";
}

// Whether a message plainly says yes, plainly says no, or says something else; only a short plain answer counts.
export function answer_of(message: string): "yes" | "no" | "other" {
  const plain = message
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^a-z' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain || plain.split(" ").length > 8) return "other";
  if (made_of(plain, no_phrases)) return "no";
  if (made_of(plain, yes_phrases)) return "yes";
  return "other";
}

// ── Words ────────────────────────────────────────────────────────────────────

// What the run is told, with the user's message, of what waited and what became of it.
// A yes or no from a token or an MCP client decides nothing, so what it staged is told as still waiting for the page.
export function awaiting_note(answer: "yes" | "no" | "other", question: string, decided: { summary: string; outcome: string }[], from_page = true): string {
  const words = prompts.awaiting;
  const lines = decided.map((each) => `- ${each.summary} (${each.outcome})`).join("\n");
  const told = answer === "other" ? words.still_waiting : !from_page ? words.not_from_page : answer === "yes" ? words.approved : words.rejected;
  const parts = [
    decided.length > 0 ? fill(told, { changes: lines }) : "",
    question ? fill(answer === "yes" ? words.question_yes : answer === "no" ? words.question_no : words.question_waiting, { question }) : "",
  ];
  return parts.filter(Boolean).join("\n");
}
