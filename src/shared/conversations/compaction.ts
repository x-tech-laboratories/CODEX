// Rolling compaction: when the history a run would replay passes the high mark of the room its engine has for it, the
// oldest whole turns are folded into the conversation's summary by the conversation's own engine, until it is under the
// low mark. Between folds the replayed history only grows at its end, so a model that keeps the prompt it read before
// reads all of it again from its cache. The folded messages stay in the conversation, readable word for word; the
// summary carries the sources of everything it was written from, so an engine is only ever sent one built from what it
// may see.

// ── Imports ──────────────────────────────────────────────────────────────────

import { asc, eq } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { global_context_id } from "../contexts/model.ts";
import { contexts } from "../contexts/schema.ts";
import type { Engine, EngineRequest, EngineTools, EngineTurn } from "../engines/engine.ts";
import { framing_chars } from "../engines/fitting.ts";
import { drizzle_of, new_id } from "../feature.ts";
import { fill, fill_each, prompts } from "../prompts/prompts.ts";
import { may_send, type Screen } from "../privacy/screen.ts";
import { parse_sources } from "../privacy/sources.ts";
import { read_setting } from "../settings.ts";
import { fold_at_setting, fold_defaults, fold_to_setting, type ConversationCompaction } from "./model.ts";
import { replay_turns, type Boundary, type ReplayTurn } from "./replay.ts";
import { conversation_compactions } from "./schema.ts";

// ── Marks ────────────────────────────────────────────────────────────────────

// The high and low marks as shares of the room: the settings when they make sense, else the defaults, the low always
// at least five points under the high.
export function fold_marks(database: SqlDatabase): { high: number; low: number } {
  const whole = (value: unknown, least: number, most: number) => (typeof value === "number" && Number.isFinite(value) && value >= least && value <= most ? Math.round(value) : null);
  const at = whole(read_setting(database, fold_at_setting), 10, 100) ?? fold_defaults.at;
  const to = whole(read_setting(database, fold_to_setting), 5, at - 5) ?? Math.min(fold_defaults.to, at - 5);
  return { high: at / 100, low: to / 100 };
}

// The longest a summary is asked to be, in characters: a share of the room, within bounds.
export function summary_cap(room: number): number {
  return Math.min(12_000, Math.max(1_200, Math.round(room * 0.15)));
}

// ── Folding ──────────────────────────────────────────────────────────────────

export function turn_chars(turn: Pick<EngineTurn, "text">): number {
  return turn.text.length + framing_chars;
}

// How many of the oldest turns to fold: none while the summary and the turns are within the high mark of the room;
// past it, whole turns (a user's message and every reply up to the next) until what is left with a summary of the
// longest asked is within the low mark. The turn holding the newest user message is never folded.
export function fold_count(turns: Pick<EngineTurn, "role" | "text">[], summary_chars: number, room: number, marks: { high: number; low: number }, cap = summary_cap(room)): number {
  if (room <= 0) return 0;
  const chars = turns.map(turn_chars);
  let remaining = chars.reduce((sum, each) => sum + each, 0);
  if (summary_chars + remaining <= marks.high * room) return 0;
  const starts = turns.flatMap((turn, at) => (turn.role === "user" ? [at] : []));
  const newest = starts.at(-1);
  if (newest === undefined || newest === 0) return 0;
  // Each turn runs from one user message to the next; anything before the first goes with it.
  const ends = starts.slice(1);
  let folded = 0;
  for (const end of ends) {
    if (end > newest || cap + remaining <= marks.low * room) break;
    remaining -= chars.slice(folded, end).reduce((sum, each) => sum + each, 0);
    folded = end;
  }
  return folded;
}

// The turns to fold split into pieces whose text fits the summariser alongside the summary so far, each at least one turn.
export function fold_pieces<Turn extends Pick<EngineTurn, "text">>(turns: Turn[], limit: number): Turn[][] {
  const pieces: Turn[][] = [];
  let piece: Turn[] = [];
  let chars = 0;
  for (const turn of turns) {
    if (piece.length > 0 && chars + turn_chars(turn) > limit) {
      pieces.push(piece);
      [piece, chars] = [[], 0];
    }
    piece.push(turn);
    chars += turn_chars(turn);
  }
  if (piece.length > 0) pieces.push(piece);
  return pieces;
}

// ── Records ──────────────────────────────────────────────────────────────────

export function list_compactions(database: SqlDatabase, conversation_id: string): ConversationCompaction[] {
  return drizzle_of(database)
    .select()
    .from(conversation_compactions)
    .where(eq(conversation_compactions.conversation_id, conversation_id))
    .orderBy(asc(conversation_compactions.through_at), asc(conversation_compactions.through_id), asc(conversation_compactions.created_at))
    .all()
    .map((row) => ({ ...row, sources: parse_sources(row.sources) }));
}

// The summary an engine may be sent: the one reaching furthest whose every source may reach it; null when none does.
export function usable_compaction(compactions: ConversationCompaction[], screen: Screen): ConversationCompaction | null {
  return compactions.findLast((compaction) => compaction.sources.every((source) => may_send(screen, source))) ?? null;
}

export function boundary_of(compaction: Pick<ConversationCompaction, "through_id" | "through_at"> | null): Boundary | null {
  return compaction ? { id: compaction.through_id, created_at: compaction.through_at } : null;
}

type NewCompaction = Omit<ConversationCompaction, "id" | "created_at">;

function add_compaction(database: SqlDatabase, compaction: NewCompaction): ConversationCompaction {
  const row = { ...compaction, id: new_id(), created_at: new Date().toISOString() };
  drizzle_of(database)
    .insert(conversation_compactions)
    .values({ ...row, sources: JSON.stringify(row.sources) })
    .run();
  return row;
}

export function delete_compactions(database: SqlDatabase, conversation_id: string): void {
  drizzle_of(database).delete(conversation_compactions).where(eq(conversation_compactions.conversation_id, conversation_id)).run();
}

// ── Summarising ──────────────────────────────────────────────────────────────

function global_notes(database: SqlDatabase): string {
  return drizzle_of(database).select({ notes: contexts.notes }).from(contexts).where(eq(contexts.id, global_context_id)).get()?.notes.trim() ?? "";
}

// What the summariser is asked: its instructions, and the summary so far with the turns it folds in.
export function summariser_request(previous: string, turns: Pick<EngineTurn, "role" | "text">[], notes: string, cap: number, tools: EngineTools): EngineRequest {
  const words = prompts.compaction;
  const instructions = fill_each(words.instructions, { sections: words.sections.join("\n"), limit: cap }).join("\n\n");
  const text = fill(words.request, {
    previous: previous.trim() ? fill(words.previous, { summary: previous.trim() }) : words.no_previous,
    turns: turns.map((turn) => fill(turn.role === "user" ? words.user_turn : words.assistant_turn, { text: turn.text })).join("\n\n"),
    notes: notes ? fill(words.global_notes, { notes }) : words.no_global_notes,
  });
  return { instructions, conversation: [{ role: "user", text }], tools, limits: { max_rounds: 3 } };
}

interface Summarised {
  text: string;
  error: string;
  input_tokens: number;
  output_tokens: number;
}

// The engine's answer to the summariser's request, with what it took; an error when it gave none.
async function summarise(engine: Engine, request: EngineRequest, signal: AbortSignal): Promise<Summarised> {
  const got: Summarised = { text: "", error: "", input_tokens: 0, output_tokens: 0 };
  try {
    for await (const event of engine.run(request, signal)) {
      if (event.type === "usage") {
        got.input_tokens += event.input_tokens;
        got.output_tokens += event.output_tokens;
      } else if (event.type === "done") {
        got.text = event.text.trim();
        break;
      } else if (event.type === "error") {
        got.error = event.message;
        break;
      }
    }
  } catch (error) {
    got.error = error instanceof Error ? error.message : String(error);
  }
  if (signal.aborted) got.error = "Stopped.";
  else if (!got.error && !got.text) got.error = "the engine gave no summary";
  return got;
}

// ── Preparing a run's history ────────────────────────────────────────────────

export interface HistoryHost {
  database: SqlDatabase;
  conversation_id: string;
  // What the run's engine may be sent.
  screen: Screen;
  // The engine answering, which writes the summary too, with its label and model for the record.
  engine: Engine;
  label: string;
  // The run's request without its history, for the engine to say how much room the history has.
  request: EngineRequest;
  // Only the proposing and policy-bound tools the summariser may use to keep lasting facts.
  tools: EngineTools;
  signal: AbortSignal;
  // Tells the user something about this reply as it goes, kept with it or only shown while it runs.
  notice(text: string, kept: boolean): void;
  // Counts what summarising took against the run.
  usage(input_tokens: number, output_tokens: number): void;
}

export interface History {
  summary: string;
  turns: EngineTurn[];
  // The last message the summary covers, which list_earlier_messages reads up to; null with no summary.
  boundary: Boundary | null;
  // The sources of the summary used.
  sources: string[];
}

const plain = (turn: ReplayTurn): EngineTurn => ({ role: turn.role, text: turn.text });

const count_words = (count: number) => `${count.toLocaleString("en")} earlier message${count === 1 ? "" : "s"}`;

// The history a run replays: the summary its engine may be sent and the turns after it, with the oldest folded into a
// new summary first when they pass the high mark. Folding goes piece by piece, each piece kept as it is summarised; one
// that fails leaves the history as the last piece kept it, for the engine's own fitting to cut, and says so.
export async function prepare_history(host: HistoryHost): Promise<History> {
  const { database, conversation_id, screen } = host;
  const all = list_compactions(database, conversation_id);
  let current = usable_compaction(all, screen);
  if (all.length > 0 && current !== all.at(-1)) {
    host.notice("The conversation's latest summary drew on sources not marked “May be sent to a hosted engine”, so this engine reads an earlier summary, or the messages themselves as screened, in its place.", true);
  }
  let turns = replay_turns(database, conversation_id, screen, boundary_of(current)).turns;
  const history = (): History => ({ summary: current?.summary ?? "", turns: turns.map(plain), boundary: boundary_of(current), sources: current?.sources ?? [] });
  const room = host.engine.history_room?.({ ...host.request, summary: current?.summary ?? "", conversation: turns.map(plain) });
  if (room === undefined || !Number.isFinite(room)) return history();
  const cap = summary_cap(room);
  const count = fold_count(turns, current?.summary.length ?? 0, room, fold_marks(database), cap);
  if (count === 0) return history();
  host.notice(`Summarising ${count_words(count)} to fit the model's context…`, false);
  const notes = global_notes(database);
  const limit = Math.max(2_000, Math.floor(room * 0.6) - cap);
  let folded = 0;
  for (const piece of fold_pieces(turns.slice(0, count), limit)) {
    const previous = current?.summary ?? "";
    const got = await summarise(host.engine, summariser_request(previous, piece, notes, cap, host.tools), host.signal);
    host.usage(got.input_tokens, got.output_tokens);
    // A summary much over its cap would leave too little under the high mark and fold again at once.
    const error = got.error || (got.text.length > cap * 1.5 ? "the summary came back far longer than asked" : "");
    if (error) {
      const done = folded > 0 ? ` after folding ${count_words(folded)}` : "";
      host.notice(`Summarising earlier messages failed${done} (${error}), so the model reads the rest of the conversation shortened to fit its context, as before.`, true);
      return history();
    }
    const last = piece.at(-1)!;
    const sources = [...new Set([...(current?.sources ?? []), ...piece.flatMap((turn) => turn.sources)])].sort();
    current = add_compaction(database, {
      conversation_id,
      summary: got.text,
      through_id: last.id,
      through_at: last.created_at,
      previous_id: current?.id ?? "",
      folded: piece.length,
      sources,
      engine: host.label,
      model: host.engine.model(),
      input_tokens: got.input_tokens,
      output_tokens: got.output_tokens,
    });
    turns = turns.slice(piece.length);
    folded += piece.length;
  }
  host.notice(`${count_words(folded)} ${folded === 1 ? "was" : "were"} folded into the conversation's summary, which the model reads in their place; they stay here in full.`, true);
  return history();
}
