# Conversations and runs

[How CODEX is put together](README.md) › [The assistant](assistant.md)

A conversation is an item like a task or a note, kept in one or more contexts. Sending a message starts a run that
streams the reply to every open page and keeps the answer when it ends.

**Code:** `src/shared/conversations/` (`records.ts`, `run.ts`, `instructions.ts`, `recall.ts`, `model.ts`, `specialists.ts`,
`working_memory.ts`, `memory_tools.ts`)

![Conversations and runs](../diagrams/architecture/conversations-and-runs-1.png)

## Tables and items

`src/shared/conversations/` keeps three synced tables:

- `conversations`: an id, the title the user gave (empty while it goes by its first message clipped to 80
  characters), when it was made, and its JSON state columns (`plan_state`, `awaiting`, `working_memory`, plus legacy
  `task_list` adopted on open);
- `conversation_messages`;
- `conversation_compactions` (rolling summaries kept for [Rolling compaction](rolling-compaction.md)).

Each conversation is an item (`records.ts`):

| Where             | What it holds                                                                                                                                                                                                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `items`         | `conversation:<id>` from the `conversation` collector, kind `conversation`; its title; its latest exchange clipped as the snippet; `codex://conversation/<id>` as where it opens; when it was last used, in its detail. Rewritten whenever a message is kept or it is renamed |
| `filed_items`   | its place under each node, with a note                                                                                                                                                                                                                                                |

So every view, History, "also in" and search take it as they take any item. One started with no context named is
Global's.

A message is one of:

- the user's;
- an answer, with the engine, model, tool calls with their results, thinking, an error in plain words and its raw
  detail, notices and token counts;
- an event, such as an approved change.

## Thinking

**While it streams:** a reasoning model's thinking streams to open pages as `reasoning` events and gathers in the
run's state as `thinking`, a list of stretches `{ text, text_at, calls_before }` (`ThinkingPiece` in `model.ts`).

- A new stretch begins whenever text or a tool call came since the last one (`add_thinking`, which the page's
  `next_run` uses too).
- Each stretch keeps how far into the reply's text it came, as a call's `text_at` does, and how many of the reply's
  calls came before it, which orders it among calls made at the same place.

**When the run ends:** the stretches are kept on the answer's `thinking` column (a JSON list, migration
`20261127230412_thinking`).

- They are moved back by the spaces the kept text lost at its start (`thinking_placed_in`).
- They are kept whole and with no size cap, so they sync with the message and go wherever it goes.
- The synced setting `keep_thinking` (on unless set to false; Settings → Assistant → Engine → **Keep thinking**) turns
  that off: thinking still streams and stands in the run, but the answer keeps none.

**A specialist's thinking** is kept the same way on its `ask_` call's own `thinking`, placed among its nested calls. Its
text is not kept, so `text_at` is 0. While it runs:

- open pages hear it start (`specialist_started`, with its label);
- its thinking and text stream to them as `specialist_reasoning` and `specialist_text` events, tagged with the ask
  call's id and how many of its calls came before;
- `stream_throttle` (`specialists.ts`) joins the pieces and sends them at most every 200 ms. The thinking is kept on
  the ask's call as each piece is sent, and all of it is sent before the ask's next `tool_result`, so a page loading
  the run and the events after it agree;
- the text only ever reaches the page: nothing of it is stored or sent to an engine.

**Thinking is never sent back:**

- `screened_turns` builds every engine's conversation from the messages' text alone, which a test holds for the
  Anthropic, OpenAI-compatible and SmartHarness engines.
- It is not indexed for search.
- Being the model's own text derived from the conversation, it carries the answer's `sources` like the text beside it.

## Calls being written

While the model writes a tool call, the engine sends `tool_call_writing` events ([Engines](engines.md#calls-being-written)).
The run passes each to open pages as a `tool_call_writing` conversation event, with the call's id, its name, the end
of its arguments and their length, and a `tool_call_dropped` for a call that will not arrive.

- **Never kept:** they are not part of the run's state, the reply, its tool calls or anything sent to a model, so a
  page opened mid-call sees the call from the next event, a quarter of a second later at most.
- **A specialist's:** `run_specialist` hands them to the nest, which sends them with the ask call's id as `ask_id`;
  the specialist's finished call sends a `tool_call_dropped` for its draft.
- **A plan-first reply's:** each fresh call's events are tagged with its call's tag as its other calls are, so the
  planner's `set_plan` shows the plan as it is written, and a step's `give` its value.

**On the page** (`use_conversation.ts`, `CallDraft.tsx`): the live reply keeps `writing`, and each specialist its own.

- A draft shows under the reply as "Writing a call to search_entries…" ("Writing the plan…" for `set_plan`), with its
  arguments as plain text in a muted, monospace box a few lines high that follows its end (X-App's `FollowingOutput`),
  and an ellipsis before them when only their end was sent. They are never read as Markdown or HTML.
- It goes when the finished `tool_call` with its id arrives, which then shows as its row, on a `tool_call_dropped`, and
  with every other draft when the run finishes, fails or is stopped.
- A specialist's shows in its ask's detail while it works.

## The calls

| Call                                                    | What it does                                                                                                              | Notes                                         |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `list_conversations(context_id?)`                     | a context's conversations (Global's for null), most recently used first, each with whether a reply is being written in it | read                                          |
| `get_conversation(id)`                                | the messages, the proposals and the run still going                                                                       | read; a page opened mid-reply catches up      |
| `send_message(context_id, message, conversation_id?)` | keeps the user's message and starts a run (`run.ts`), answering at once with both ids                                   | see below                                     |
| `stop_reply`                                          | stops the reply being written                                                                                             |                                               |
| `rename_conversation`                                 | renames it                                                                                                                | an empty title goes back to the first message |
| `delete_conversation`                                 | takes it out of every context, with its messages and proposals, and keeps its item marked missing                         | so History can still put a context back       |

For `send_message`:

- `context_id` is the context the user has open, which the engine is told about.
- The conversation is the one named; for null, a new one in that context (Global for a null context); left out, the
  context's most recently used one that is not a background job's.

## A run

1. There is one run at a time per conversation, held in memory where the store runs; `start_run` reserves the
   conversation synchronously before any `await` so concurrent sends on one conversation cannot race.
2. As the engine streams, the run sends `conversation` events on the host's event stream: the server's `api/events`
   for a browser, and the daemon's, which the main process passes to the window as a `conversation` event
   (`PageApi.on_conversation`). Tool-call decisions and nested specialist calls are attributed by engine `call_id`
   (falling back to tool name only when an engine omits an id).
3. When the run ends, its answer is kept (unless the conversation was deleted meanwhile) and `changed` is announced.

## What goes with the user's message

What changes from message to message (today's date, what waited and what became of it, the blueprints and entries
recalled, the mood and working memory) goes with the user's newest message rather than in the instructions, so the
instructions stay the same. A small model can take any of it for the user's own words, so it is labelled
(`message_with_volatile` in `engine.ts`): it opens with "[CODEX harness notes for this message. They come from CODEX, not
from the user: …]", closes with "[End of CODEX's notes.]", and the user's text follows under "The user wrote:".

What became of earlier proposals is told the same way at the start of the next user message when the conversation is
replayed (`replay_turns`): "[CODEX harness note, not from the user: since your last answer, …]", then "The user wrote:".

## What a reply leaves waiting

When a conversation's reply ends (`leave_waiting` in `run.ts`), the conversation records in its `awaiting` column
(`awaiting.ts`) what it left for the user:

- the proposals it staged in this conversation, its specialists' among them, by id;
- the question it ended on asking the user to confirm (`confirm_question`): a question in its last paragraph with words
  such as approve, proceed, go ahead, confirm, "shall I" or "should I". A plan stopped on its own question is left to
  the plan, which carries on with the answer.

The user's next message is read against it in code before the engine runs (`settle_awaiting`), and the record is cleared:

| The message                                                        | What happens                                                                                                  |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| a plain yes, such as "yes", "proceed", "you have my approval"        | each of those proposals still waiting is approved through `resolve_proposal`, as the Inbox approves it        |
| a plain no, such as "no", "cancel", "don't"                         | each is rejected through `resolve_proposal`                                                                    |
| anything else                                                      | nothing is decided                                                                                            |

- **Only at the page.** A typed yes or no decides only when the message came from the user at CODEX's own page (a
  signed-in browser or the desktop window): `start_run` reads the caller of `send_message` (`current_caller`) before
  anything else, and `resolve_proposal` is the page's alone. From a token over the API or an MCP client the proposals
  stay waiting, as for anything else, and the run is told the message decided nothing and they still wait for the user
  at the page.
- **Only conversation runs.** A background job's run and a research run never settle anything: settling happens only
  for a run with the user present that keeps working memory. A specialist is a fresh engine run inside a run, never a
  `start_run`, so it never reaches it.

- Only short messages made of such words and filler count (`answer_of`); "yes but only the first" is anything else.
- Only the proposals that reply staged in this conversation are decided; others in the Inbox stay.
- An approval runs the change as the user's own, so the action policy, History, the event in the conversation and Undo
  all apply as for one approved in the Inbox. Its events come after the user's message.
- The run is told, in the labelled notes, which changes were made or rejected and that it should not propose them again,
  or, for anything else, what still waits; and that a yes to its question means do it now without asking again. A
  plan-first run's planner reads the same note with the message.

## Working memory in a run

A conversation keeps the assistant's working memory (`conversations/working_memory.ts`, the `working_memory` column;
[Plans](plans.md#working-memory)): a tree of tasks, each with its status and a short note of what was decided, and
notes and decisions beside it.

| Status      | Means                         |
| ----------- | ----------------------------- |
| `todo`    | to do                         |
| `doing`   | under way                     |
| `waiting` | waiting for the user's answer |
| `done`    | finished                      |
| `failed`  | did not work                  |
| `skipped` | skipped                       |

- A run neither isolated nor kept to a few named tools is offered `write_task` and `write_note`
  (`conversations/memory_tools.ts`). Each call changes one thing through the store: without an id it adds a task, or a
  note (a `decision` with that kind); with an id it changes that task or note, or removes it with `remove`. It answers
  with the whole state and the task to work on now. One tool for tasks and one for notes rather than one for each
  change, since a small window pays for every tool it is offered.
- Every message of such a run carries the whole working memory as one block in the notes that go with the user's
  message (`memory_part`), empty or not, so the instructions stay the same and the model always sees where the work
  stands.
- A specialist it asks keeps the same working memory, told in its instructions how to work through it and what it holds
  so far. A plan's step keeps none.
- After each of its other calls the run is told which task it is on (`current_task`: the first under way or waiting
  with nothing open beneath it, else the first to do), or, a few calls into a job with no tasks, to add them.
- Every run's and specialist's instructions say to work one step at a time, and to decide on one entry of a list before
  reading the next.
- A reply that stops short with tasks open says to send "carry on".
- The pane shows it above the message box, each task indented beneath its parent, with a link to the Working memory
  page and Clear.
- A task list kept before working memory moves into it as top-level tasks when the store opens or a device on the older
  shape syncs one in (`adopt_task_lists`).

## Working memory across replies

- Whoever sent the message, a reply with no plan that ends asking to confirm a list of changes (`confirmed_list`: its last numbered or bulleted
  list of at least two items), while no task is open, leaves that list as the tasks in working memory, every one to do.
  The next reply is told it and reminded of it after each call, so what remains is not forgotten.
- A run keeping working memory but with no tasks is told after its first change, made or staged, to add every change
  it is making with `write_task` (`working_memory.changes_reminder`); a few calls into a job with none, it is told to
  add them as before.

## Removing a context

Removing a context removes the conversations no other context holds, with their messages, proposals and any reply
being written there. `when_items_left` in the contexts store tells the conversations feature which items a removal left
in no context. A conversation also held elsewhere stays. History brings a context back without the deleted ones.

## Conversations from before items

Before conversations were items, there was one per context, keyed by the context's id, and `general` for when none was
open. Opening the store, and every write after, adopts any messages or proposals whose conversation has no row
(`adopt_stray_conversations`):

- each becomes a conversation under the same id, in the context of that id when it exists, or in Global;
- so the general one and those of removed contexts are kept, and empty ones were never rows;
- the same adoption takes in what a device still on that shape syncs.

## The instructions

`instructions.ts` builds what each run is told, in this order:

1. Who the engine is. Today's date goes with the user's message instead, so the instructions stay the same from
   message to message.
2. In any context but Global: the guidance that applies everywhere, as the user's standing guidance for every
   conversation ([Guidance](guidance.md#in-a-run)).
3. The context the pane is open on: its name, its place in the tree and the guidance it and the contexts above it add.
4. The contexts inside it: at most 20, in 1,000 characters.
5. Its items: at most 30, in 3,000 characters.
6. Its other conversations, by title alone, as CODEX's own items.

**Listings:** each listing ends with how many more there are and which call lists them. Item titles, snippets and notes
go inside an `<untrusted-data>` fence (X-App's `untrusted_text`, which also blanks sentences that give orders).

**Global:** with no context named, the context is Global, described as the root from which search and the tools cover
everything.

**Guidance:** guidance entries with no external sources are the user's own text and go outside the fence. Guidance
carrying external sources (written by a run that read another app), as well as sourced open-node, path and child titles,
are screened against the run's privacy screen for hosted engines (withheld when not sendable, and logged/tainted when
sent). Each place's conventions follow its instructions.

- The guidance given everywhere past 1,500 characters (`longest_global_notes`) is cut, with a line saying `get_guidance`
  with target `global` gives the rest. This holds in Global itself as well, so long guidance still fits.
- The open context's goes in the same way (`context_notes_of`): whole up to 1,500 characters, otherwise cut with a
  line naming `get_guidance` and its target.
- Recall leaves out the guidance entries that apply in the open context, since the instructions hold them.

**Conversation items:** a run never sees a conversation item's latest exchange. The screened reads give it the title
and notes only, and the `conversation` collector counts as sendable and trusted.

## Recall from long term memory

`recall.ts` picks, for each message, what long term memory brings to the run, and it goes with the message beside the
date, the blueprints recalled and the mood, not in the instructions.

- **What it may bring:** the accepted nodes in use of every registered type beneath the open node, through clones too,
  and those directly under Global wherever the run is; in Global, every one. The open node itself and Global are left
  out, as the instructions hold them.
- **Matching:** by words, as blueprints are (`content_words`, two words shared, or one when either side has hardly
  more), over the entry's title, type and body; and by meaning, through the index's vectors for its search document
  `entry:<id>` (`meaning_matches`). The two rankings are fused.
- **Caps:** at most 5 entries in 3,000 characters, the last cut short with a line naming `get_entry`, and at most 8
  references each (`entry_recall_caps`).
- **References:** each by its item id and the title its app last gave, never the words on it, the item's snippet or
  its state; one CODEX keeps no pointer to is named by its id alone. They go inside an `<untrusted-data>` fence, and so
  does the body of an entry carrying sources, which a run wrote from what it read.
- **The boundary:** the part opens with `memory.recalled`, which says the entries hold nothing of the items' content or
  state and that an item is read through its app before acting on it.
- **A hosted engine** is sent no entry carrying a source not marked "May be sent to a hosted engine", and no item title
  from such a source; the sources of what is sent count toward what the run has read.
- **A note** above the reply names the entries recalled. An isolated run recalls nothing.

## Decided next: in long term memory (not yet built)

How this part will sit in [long term memory](long-term-memory.md) once [the roadmap](../roadmap/README.md)'s steps for
it land. Until then, the sections above describe the code that runs today.

- A conversation is an item. A maintenance job distils an action conversation that has ended or gone quiet, and each sitting of the global conversation (a stretch of talk between idle gaps), into an entry of type `summary`, which references it, and proposes new or changed `note` and `entity` entries from it.
- There is one global conversation, which is open conversation mode; each context's conversations are action mode, one for one piece of work ([Modes and the loop](modes.md)).
- The global conversation, or an action's goal, plan and results, is working memory.
- A run's instructions start with the standing knowledge (what CODEX is for, the `codex` and `user` entries, the context tree with each purpose, the guidance for the open context), then the open context's entries matched to the message by words and by meaning, within a budget.
- To act on an item the assistant takes its reference from an entry and reads it through that app's specialist.
