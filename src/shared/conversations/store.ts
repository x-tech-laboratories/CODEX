// Conversations: any number in each context, Global included, each kept as an item of kind "conversation"
// so it lists, searches and moves like any other item. Sending a message starts a run where the store lives and
// answers at once; the reply streams to open pages and is kept as a message when it ends.

// ── Imports ──────────────────────────────────────────────────────────────────

import { eq, inArray, ne, synced_tables } from "@x-tech-laboratories/x-app/drizzle";
import { settings_of } from "@x-tech-laboratories/x-app/settings";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { id_of, text } from "../api_schemas.ts";
import { when_items_left } from "../contexts/records.ts";
import { engine_setting } from "../engines/engine.ts";
import { set_message_evidence_reader } from "../entries/records.ts";
import { define_feature, drizzle_of } from "../feature.ts";
import { set_conversation_title_reader } from "../interests/records.ts";
import { list_proposals_of } from "../policy/proposals.ts";
import { set_message_index_reader } from "../search/documents.ts";
import { list_messages } from "./messages.ts";
import { migrations } from "./migrations/index.ts";
import { boundary_of, list_compactions } from "./compaction.ts";
import { conversation_of_item, fold_at_setting, fold_defaults, fold_to_setting, harness_mode_setting, keep_thinking_setting, plan_first_setting, type AssistantStatus, type Conversation, type ConversationSummary } from "./model.ts";
import { earlier_description, earlier_params, read_earlier, type EarlierRead } from "./replay.ts";
import { adopt_stray_conversations, conversation_ids_in, conversation_row, delete_conversation_records, rename_conversation_record, summaries_of } from "./records.ts";
import { find_engine, is_running, run_state, start_run, stop_run_of } from "./run.ts";
import { conversation_messages, conversation_tables, conversations } from "./schema.ts";
import {
  adopt_task_lists,
  add_note,
  add_task,
  change_note,
  change_task,
  clear_memory,
  note_kinds,
  read_working_memory,
  remove_note,
  remove_task,
  replace_tasks,
  set_task_status,
  task_statuses,
  update_working_memory,
  type ListedTask,
  type TaskChanges,
  type WorkingMemory,
} from "./working_memory.ts";

// ── Calls ────────────────────────────────────────────────────────────────────

function list_conversations(database: SqlDatabase, context_id: string | null = null): ConversationSummary[] {
  return summaries_of(database, conversation_ids_in(database, context_id || null), is_running);
}

function get_conversation(database: SqlDatabase, id: string): Conversation {
  conversation_row(database, id);
  const [summary] = summaries_of(database, [id], is_running);
  return { ...summary!, messages: list_messages(database, id), compactions: list_compactions(database, id), proposals: list_proposals_of(database, id), run: run_state(id), working_memory: read_working_memory(database, id) };
}

// The messages folded into the conversation's latest summary, word for word; they stay in the conversation too.
function list_earlier_messages(database: SqlDatabase, id: string, query?: string, offset?: number, limit?: number): EarlierRead {
  conversation_row(database, id);
  return read_earlier(database, id, boundary_of(list_compactions(database, id).at(-1) ?? null), { query: query ?? "", offset: offset ?? 0, limit: limit ?? 0 });
}

function get_working_memory(database: SqlDatabase, id: string): WorkingMemory {
  return read_working_memory(database, id);
}

function add_working_task(database: SqlDatabase, id: string, text: string, parent?: string | null, after?: string | null, status?: string, note?: string): WorkingMemory {
  return update_working_memory(database, id, (memory) => add_task(memory, { text, parent, after, status, note }));
}

function change_working_task(database: SqlDatabase, id: string, task_id: string, changes: TaskChanges): WorkingMemory {
  const given = changes && typeof changes === "object" ? changes : {};
  return update_working_memory(database, id, (memory) => change_task(memory, task_id, given));
}

function set_working_task_status(database: SqlDatabase, id: string, task_id: string, status: string, note?: string): WorkingMemory {
  return update_working_memory(database, id, (memory) => set_task_status(memory, task_id, status, note));
}

function remove_working_task(database: SqlDatabase, id: string, task_id: string): WorkingMemory {
  return update_working_memory(database, id, (memory) => remove_task(memory, task_id));
}

function add_working_note(database: SqlDatabase, id: string, text: string, kind?: string): WorkingMemory {
  return update_working_memory(database, id, (memory) => add_note(memory, { text, kind }));
}

function change_working_note(database: SqlDatabase, id: string, note_id: string, text?: string, kind?: string): WorkingMemory {
  return update_working_memory(database, id, (memory) => change_note(memory, note_id, { text, kind }));
}

function remove_working_note(database: SqlDatabase, id: string, note_id: string): WorkingMemory {
  return update_working_memory(database, id, (memory) => remove_note(memory, note_id));
}

function set_working_tasks(database: SqlDatabase, id: string, tasks: ListedTask[]): WorkingMemory {
  if (!Array.isArray(tasks)) throw new Error("tasks must be a list.");
  return update_working_memory(database, id, (memory) => replace_tasks(memory, tasks));
}

function clear_working_memory(database: SqlDatabase, id: string): WorkingMemory {
  return update_working_memory(database, id, clear_memory);
}

async function get_assistant_status(database: SqlDatabase): Promise<AssistantStatus> {
  const { engine, problem, engines } = await find_engine(database);
  return { engine, problem, engines };
}

function send_message(database: SqlDatabase, context_id: string | null, message: string, conversation_id?: string | null): Promise<{ conversation_id: string; run_id: string }> {
  return start_run(database, context_id || null, message, conversation_id);
}

function stop_reply(_database: SqlDatabase, conversation_id: string): boolean {
  return stop_run_of(conversation_id);
}

function rename_conversation(database: SqlDatabase, id: string, title: string): void {
  rename_conversation_record(database, id, title);
}

// Deletes the conversation with its messages and proposals, from every context holding it, and stops its reply.
function delete_conversation(database: SqlDatabase, id: string): void {
  conversation_row(database, id);
  stop_run_of(id);
  delete_conversation_records(database, id);
}

// Conversations no other context holds when theirs is removed go with it: their messages, proposals and any reply being
// written. History can bring the context back, but not them.
function forget_left_conversations(database: SqlDatabase, item_ids: string[]): void {
  for (const id of item_ids.map(conversation_of_item).filter((each): each is string => each !== null)) {
    stop_run_of(id);
    delete_conversation_records(database, id);
  }
}

when_items_left(forget_left_conversations);

// Wire read-only message and conversation lookups for lower-layer features so they never import this folder's tables.
set_message_evidence_reader((database, message_id) =>
  drizzle_of(database)
    .select({ id: conversation_messages.id, role: conversation_messages.role, sources: conversation_messages.sources })
    .from(conversation_messages)
    .where(eq(conversation_messages.id, message_id))
    .get(),
);

set_conversation_title_reader((database, ids) =>
  new Map(
    drizzle_of(database)
      .select({ id: conversations.id, title: conversations.title })
      .from(conversations)
      .where(inArray(conversations.id, ids))
      .all()
      .map((row) => [row.id, row.title]),
  ),
);

set_message_index_reader({
  list_messages: (database) =>
    drizzle_of(database)
      .select({ id: conversation_messages.id, conversation_id: conversation_messages.conversation_id, role: conversation_messages.role, text: conversation_messages.text, sources: conversation_messages.sources })
      .from(conversation_messages)
      .where(ne(conversation_messages.role, "event"))
      .all(),
  message_ids_of: (database, conversation_id) =>
    drizzle_of(database)
      .select({ id: conversation_messages.id })
      .from(conversation_messages)
      .where(eq(conversation_messages.conversation_id, conversation_id))
      .all()
      .map((row) => row.id),
  conversations_of: (database, message_ids) =>
    new Map(
      drizzle_of(database)
        .select({ id: conversation_messages.id, conversation_id: conversation_messages.conversation_id })
        .from(conversation_messages)
        .where(inArray(conversation_messages.id, message_ids))
        .all()
        .map((row) => [row.id, row.conversation_id]),
    ),
});

// ── Feature ──────────────────────────────────────────────────────────────────

const context_param = { name: "context_id", schema: { type: ["string", "null"], description: "A context's id, from list_contexts, or null for Global, the root context." } };
const conversation_param = { name: "id", schema: id_of("conversation") };
const status_schema = { type: "string", enum: [...task_statuses], description: "todo, doing, waiting (for the user), done, failed or skipped; todo when left out." };
const kind_schema = { type: "string", enum: [...note_kinds], description: "note, or decision for something settled; note when left out." };

function task_ref(description: string) {
  return { type: ["string", "null"], description };
}

export const conversations_feature = define_feature({
  id: "conversations",
  migrations: migrations.map((migration) => migration.statements),
  tables: synced_tables(conversation_tables),
  methods: {
    list_conversations,
    get_conversation,
    list_earlier_messages,
    get_assistant_status,
    send_message,
    stop_reply,
    rename_conversation,
    delete_conversation,
    get_working_memory,
    add_working_task,
    change_working_task,
    set_working_task_status,
    remove_working_task,
    add_working_note,
    change_working_note,
    remove_working_note,
    set_working_tasks,
    clear_working_memory,
  },
  api: {
    list_conversations: {
      description:
        "Lists the conversations with the assistant held in one context, Global for null, most recently used first: each with its title, when it was last used, how many messages it has, whether a reply is being written in it now and the contexts holding it.",
      params: [{ ...context_param, optional: true }],
    },
    get_conversation: {
      description:
        "Gets one conversation with the assistant: every message oldest first, each answer with the engine and model that wrote it, the tool calls it made and what a reasoning model thought, where it happened, each fold of its oldest messages into the summary the assistant reads in their place, the changes proposed in it, the reply being written now, if any, and the assistant's working memory: its tasks, notes and decisions.",
      params: [conversation_param],
    },
    list_earlier_messages: {
      description: `${earlier_description} The assistant reads them with the same call, without what it may not be sent.`,
      params: [conversation_param, ...earlier_params],
    },
    get_assistant_status: {
      description: "Says which engine answers the conversations and with which model, or why none does, and lists every engine running.",
      params: [],
    },
    send_message: {
      description:
        "Sends the user's message to the assistant and starts the reply, which is told about the context given; it answers at once with the conversation's id and the run's id, and the reply is kept in the conversation when it ends. Left out, the conversation is the context's most recently used one, or a new one when it has none; null starts a new one in that context. One reply is written at a time per conversation.",
      params: [
        { ...context_param, schema: { ...context_param.schema, description: "The context the user has open, which the assistant is told about; null for Global, where it covers everything." } },
        { name: "message", schema: text("The message, in Markdown.") },
        { name: "conversation_id", schema: { type: ["string", "null"], description: "The conversation's id, from list_conversations; null for a new one." }, optional: true },
      ],
    },
    stop_reply: {
      description: "Stops the reply being written in a conversation, keeping what it had written; true when there was one.",
      params: [{ name: "conversation_id", schema: id_of("conversation") }],
    },
    rename_conversation: {
      description: "Names a conversation; an empty title lets it go by its first message again.",
      params: [conversation_param, { name: "title", schema: text("The new title; empty for its first message.") }],
    },
    delete_conversation: {
      description: "Deletes a conversation with every message and proposal in it, from every context holding it, and stops a reply being written there.",
      params: [conversation_param],
      destructive: true,
    },
    get_working_memory: {
      description:
        "Gets the assistant's working memory in a conversation: the tree of tasks it is working through, each with an id (t1, t2…), the task it sits beneath, its text, a status (todo, doing, waiting, done, failed or skipped) and a short note, followed by its notes and decisions, each with an id (n1, n2…).",
      params: [conversation_param],
    },
    add_working_task: {
      description: "Adds one task to the assistant's working memory in a conversation, beneath a parent task or at the top, last among its siblings or right after the one named, and gives back the working memory as it then stands.",
      params: [
        conversation_param,
        { name: "text", schema: text("What the task is, in one line.") },
        { name: "parent", schema: task_ref("The task to put it beneath; null or left out for the top."), optional: true },
        { name: "after", schema: task_ref("A sibling to put it right after; null or left out for last."), optional: true },
        { name: "status", schema: status_schema, optional: true },
        { name: "note", schema: text("What was decided or found, kept short."), optional: true },
      ],
    },
    change_working_task: {
      description: "Changes one task in the assistant's working memory: its text, status or note, or the task it sits beneath (moving it last among its new siblings, with everything beneath it). Gives back the working memory as it then stands.",
      params: [
        conversation_param,
        { name: "task_id", schema: text("The task's id, such as t3.") },
        {
          name: "changes",
          schema: {
            type: "object",
            description: "Only the fields to change.",
            properties: { text: { type: "string" }, parent: task_ref("The task to move it beneath; null for the top."), status: status_schema, note: { type: "string" } },
            additionalProperties: false,
          },
        },
      ],
    },
    set_working_task_status: {
      description: "Sets one task's status in the assistant's working memory, with a short note of what was decided or found if given, and gives back the working memory as it then stands.",
      params: [conversation_param, { name: "task_id", schema: text("The task's id, such as t3.") }, { name: "status", schema: status_schema }, { name: "note", schema: text("What was decided or found, kept short."), optional: true }],
    },
    remove_working_task: {
      description: "Removes one task from the assistant's working memory with every task beneath it, and gives back the working memory as it then stands.",
      params: [conversation_param, { name: "task_id", schema: text("The task's id, such as t3.") }],
      destructive: true,
    },
    add_working_note: {
      description: "Adds a note or a decision to the assistant's working memory in a conversation, and gives back the working memory as it then stands.",
      params: [conversation_param, { name: "text", schema: text("The note or decision, in a few lines at most.") }, { name: "kind", schema: kind_schema, optional: true }],
    },
    change_working_note: {
      description: "Changes the text or kind of one note or decision in the assistant's working memory, and gives back the working memory as it then stands.",
      params: [conversation_param, { name: "note_id", schema: text("The note's id, such as n2.") }, { name: "text", schema: text("The new text."), optional: true }, { name: "kind", schema: kind_schema, optional: true }],
    },
    remove_working_note: {
      description: "Removes one note or decision from the assistant's working memory, and gives back the working memory as it then stands.",
      params: [conversation_param, { name: "note_id", schema: text("The note's id, such as n2.") }],
      destructive: true,
    },
    set_working_tasks: {
      description:
        "Replaces every task in the assistant's working memory in a conversation with the list given, each at the top, keeping its notes and decisions; a task with the same text in the same place keeps its id. CODEX shows a plan's steps this way. Gives back the working memory as it then stands.",
      params: [
        conversation_param,
        {
          name: "tasks",
          schema: {
            type: "array",
            items: { type: "object", properties: { text: { type: "string" }, status: status_schema, note: { type: "string" } }, required: ["text", "status", "note"], additionalProperties: false },
          },
        },
      ],
    },
    clear_working_memory: {
      description: "Empties the assistant's working memory in a conversation, every task, note and decision; ids are not used again in it.",
      params: [conversation_param],
      destructive: true,
    },
  },
  settings: { ...settings_of({ [engine_setting]: "" }, { user_only: true }), ...settings_of({ [keep_thinking_setting]: true, [plan_first_setting]: true, [harness_mode_setting]: "", [fold_at_setting]: fold_defaults.at, [fold_to_setting]: fold_defaults.to }) },
  // Every conversation kept before conversations were items, and any a device still on that shape syncs in, becomes one.
  // A task list kept before working memory moves into it.
  on_open: (database) => {
    adopt_stray_conversations(database);
    adopt_task_lists(database);
  },
  after_write: (database) => {
    adopt_stray_conversations(database);
    adopt_task_lists(database);
  },
});
