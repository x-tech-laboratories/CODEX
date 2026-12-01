// The conversation tables, from which drizzle-kit writes the migrations and the store reads its row types.

// ── Imports ──────────────────────────────────────────────────────────────────

import { index, integer, sqliteTable, text } from "@x-tech-laboratories/x-app/drizzle";

// ── Tables ───────────────────────────────────────────────────────────────────

// A conversation with the assistant, kept as an item of kind "conversation" in the contexts that hold it, Global at least.
export const conversations = sqliteTable("conversations", {
  // A new id, or for one kept before conversations were items, the id of the context it belonged to, or "general".
  id: text().primaryKey(),
  // The name the user gave it; empty while it goes by its first message.
  title: text().notNull().default(""),
  created_at: text().notNull(),
  // The assistant's task list for the job in hand, as a JSON list of steps, each with its status and a note.
  task_list: text().notNull().default("[]"),
  // A plan stopped on a question to the user, as JSON with the plan, the values found and where it stopped, so the
  // user's answer carries it on even after a restart; empty when no plan waits.
  plan_state: text().notNull().default(""),
  // What the last reply left waiting for the user, as JSON: the changes it staged for approval here and the question it
  // asked them to confirm, so the user's yes or no is read in code against it; empty when nothing waits.
  awaiting: text().notNull().default(""),
  // The assistant's working memory, as JSON: a tree of tasks with notes and decisions beside it, changed one thing at a
  // time; empty until the first change.
  working_memory: text().notNull().default(""),
});

// One message of a conversation: the user's, the engine's answer, or an event such as an approved change.
export const conversation_messages = sqliteTable(
  "conversation_messages",
  {
    id: text().primaryKey(),
    // The conversation's id.
    conversation_id: text().notNull(),
    // "user", "assistant" or "event".
    role: text().notNull(),
    // Markdown.
    text: text().notNull().default(""),
    // The engine and model that answered; empty on the user's own messages.
    engine: text().notNull().default(""),
    model: text().notNull().default(""),
    // The tool calls made while answering, as a JSON list, each with its arguments, result and what became of it.
    tool_calls: text().notNull().default("[]"),
    // Why the answer stopped short, such as a refusal or the user stopping it; empty when it finished.
    error: text().notNull().default(""),
    // The raw failure behind the error, for the page's Details; empty when there is none.
    error_detail: text().notNull().default(""),
    // What a plan-first answer planned and what became of each step, as JSON; empty for an answer written without a plan.
    plan: text().notNull().default(""),
    // What the user should know about how the answer was written, as a JSON list of plain sentences.
    notices: text().notNull().default("[]"),
    // The sources whose content the run that wrote it had read, as a JSON list of collector ids; ["*"] when not
    // recorded, as on every message kept before 2026-11-26. The user's own messages are theirs whatever it says.
    sources: text().notNull().default('["*"]'),
    // What a reasoning model thought while writing it, as a JSON list of stretches, each with where it happened.
    thinking: text().notNull().default("[]"),
    input_tokens: integer().notNull().default(0),
    output_tokens: integer().notNull().default(0),
    created_at: text().notNull(),
  },
  (table) => [index("conversation_messages_by_conversation").on(table.conversation_id, table.created_at)],
);

// One fold of a conversation's oldest turns into its rolling summary: the summary as it stood after the fold, the last
// message it covers, and the sources of everything it was written from. The messages stay as they were.
export const conversation_compactions = sqliteTable(
  "conversation_compactions",
  {
    id: text().primaryKey(),
    // The conversation's id.
    conversation_id: text().notNull(),
    // The summary in Markdown, in its fixed sections, covering every message up to and including `through_id`.
    summary: text().notNull(),
    // The last message folded into it, by id and by when it was kept.
    through_id: text().notNull(),
    through_at: text().notNull(),
    // The compaction it built on, empty for the first.
    previous_id: text().notNull().default(""),
    // How many messages this fold took in.
    folded: integer().notNull().default(0),
    // The sources of the turns it folded and of the summary it built on, as a JSON list of collector ids.
    sources: text().notNull().default('["*"]'),
    // The engine and model that wrote it, and what writing it took.
    engine: text().notNull().default(""),
    model: text().notNull().default(""),
    input_tokens: integer().notNull().default(0),
    output_tokens: integer().notNull().default(0),
    created_at: text().notNull(),
  },
  (table) => [index("conversation_compactions_by_conversation").on(table.conversation_id, table.through_at)],
);

export const conversation_tables = [conversations, conversation_messages, conversation_compactions];
