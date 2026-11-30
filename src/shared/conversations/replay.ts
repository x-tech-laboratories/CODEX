// The conversation as an engine reads it: the user's messages and the answers, each answer whole only when every
// source it drew on may reach that engine, from the start or from just after the last message folded into the
// conversation's summary; and the folded messages read back word for word through the same screen.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import type { EngineTurn } from "../engines/engine.ts";
import { fill, prompts } from "../prompts/prompts.ts";
import { local_screen, may_send, note_source, type Screen } from "../privacy/screen.ts";
import { list_messages } from "./messages.ts";
import type { ConversationMessage } from "./model.ts";

// ── Boundaries ───────────────────────────────────────────────────────────────

// The last message folded into a summary, by when it was kept and its id, which order a conversation's messages.
export interface Boundary {
  id: string;
  created_at: string;
}

// Whether a message comes after the boundary in the conversation's order; every message does when there is none.
export function is_after(message: Pick<ConversationMessage, "id" | "created_at">, boundary: Boundary | null): boolean {
  if (!boundary) return true;
  return message.created_at > boundary.created_at || (message.created_at === boundary.created_at && message.id > boundary.id);
}

// ── Screening ────────────────────────────────────────────────────────────────

// An answer or event as the engine may read it: whole when every source its run had read may reach this engine, or
// one line saying it was withheld and why; either way noted on the run's screen for its log. The user's own messages
// are theirs and always sent.
export function screened_text(screen: Screen, message: ConversationMessage): string {
  if (message.role === "user") return message.text;
  const key = `message:${message.id}`;
  const held_back = message.sources.filter((source) => !may_send(screen, source));
  if (held_back.length === 0) {
    for (const source of message.sources) note_source(screen.included, source, key);
    return message.text;
  }
  for (const source of held_back) note_source(screen.withheld, source, key);
  const what = message.role === "event" ? prompts.conversation.earlier_event : prompts.conversation.earlier_answer;
  return fill(prompts.conversation.earlier_withheld, { what, sources: held_back.map((source) => screen.label_of(source)).join(", ") });
}

// One turn as replayed, with the message it came from and the sources whose content it carries to the engine.
export interface ReplayTurn extends EngineTurn {
  id: string;
  created_at: string;
  sources: string[];
}

// The conversation after the boundary as the engine reads it, with the sources of the earlier answers and events it is
// replayed, which count as read again: the user's messages and the answers, with what became of its proposals told at
// the start of the user's next message, and without failures.
export function replay_turns(database: SqlDatabase, conversation_id: string, screen: Screen = local_screen(), after: Boundary | null = null): { turns: ReplayTurn[]; sources: Set<string> } {
  const turns: ReplayTurn[] = [];
  const sources = new Set<string>();
  let events: string[] = [];
  let event_sources: string[] = [];
  for (const raw of list_messages(database, conversation_id)) {
    if (!is_after(raw, after)) continue;
    const message = raw.text.trim() ? { ...raw, text: screened_text(screen, raw) } : raw;
    const sent = raw.role !== "user" && raw.text.trim() && raw.sources.every((source) => may_send(screen, source)) ? raw.sources : [];
    for (const source of sent) sources.add(source);
    if (message.role === "event") {
      events.push(message.text);
      event_sources.push(...sent);
    } else if (message.text.trim()) {
      const told = message.role === "user" && events.length > 0;
      const text = told ? fill(prompts.conversation.since_last_answer, { events: events.join(" "), message: message.text }) : message.text;
      turns.push({ role: message.role, text, id: raw.id, created_at: raw.created_at, sources: [...new Set(told ? [...event_sources, ...sent] : sent)].sort() });
      if (message.role === "user") [events, event_sources] = [[], []];
    }
  }
  return { turns, sources };
}

// The whole conversation as the engine reads it, as plain turns, with the sources it replays.
export function screened_turns(database: SqlDatabase, conversation_id: string, screen: Screen = local_screen()): { turns: EngineTurn[]; sources: Set<string> } {
  const { turns, sources } = replay_turns(database, conversation_id, screen);
  return { turns: turns.map(({ role, text }) => ({ role, text })), sources };
}

// ── Reading folded messages ──────────────────────────────────────────────────

// The most messages one read gives, and how many when none is asked.
export const most_earlier_messages = 50;
export const default_earlier_messages = 10;

export interface EarlierRead {
  // How many folded messages there are, or match the words given.
  total: number;
  offset: number;
  messages: Pick<ConversationMessage, "id" | "role" | "text" | "created_at">[];
}

// Whether a text holds every word of a query, case and accents aside.
function holds_words(text: string, query: string): boolean {
  const plain = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const haystack = plain(text);
  return plain(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

// The messages up to the boundary, oldest first, with text, those holding every word of the query when one is given,
// a page from the offset; each is screened when a screen is given.
export function read_earlier(database: SqlDatabase, conversation_id: string, boundary: Boundary | null, options: { query?: string; offset?: number; limit?: number; screen?: Screen } = {}): EarlierRead {
  if (!boundary) return { total: 0, offset: 0, messages: [] };
  const offset = Math.max(0, Math.floor(Number(options.offset) || 0));
  const limit = Math.min(most_earlier_messages, Math.max(1, Math.floor(Number(options.limit) || default_earlier_messages)));
  const query = typeof options.query === "string" ? options.query.trim() : "";
  const { screen } = options;
  // A withheld message is searched by the line standing for it, so a query tells the engine nothing of its text.
  const searchable = (message: ConversationMessage) => (screen && message.role !== "user" && !message.sources.every((source) => may_send(screen, source)) ? "" : message.text);
  const folded = list_messages(database, conversation_id).filter((message) => !is_after(message, boundary) && message.text.trim() && (!query || holds_words(searchable(message), query)));
  const page = folded.slice(offset, offset + limit).map((message) => ({ id: message.id, role: message.role, created_at: message.created_at, text: screen ? screened_text(screen, message) : message.text }));
  return { total: folded.length, offset, messages: page };
}

// ── The call ─────────────────────────────────────────────────────────────────

// The arguments list_earlier_messages takes beside the conversation, as the store's call and the run's tool share them.
export const earlier_params = [
  { name: "query", schema: { type: "string", description: "Words every message listed must hold, case aside; empty or left out lists every folded message." }, optional: true },
  { name: "offset", schema: { type: "number", description: "How many folded messages, or matching ones, to skip from the oldest; 0 or left out starts at the oldest." }, optional: true },
  { name: "limit", schema: { type: "number", description: `How many to list, at most ${most_earlier_messages}; ${default_earlier_messages} when left out.` }, optional: true },
];

export const earlier_description =
  "Lists, word for word, the messages of a conversation that were folded into its summary to fit the model's context, oldest first: each with its role (the user's, the assistant's or an event), when it was kept and its text. With query, only those holding every word of it. It gives how many there are in all and pages through them with offset and limit.";

export const earlier_name = "list_earlier_messages";
