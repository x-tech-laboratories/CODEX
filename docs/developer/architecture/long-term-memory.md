# Long term memory

[How CODEX is put together](../architecture.md)

CODEX's memory between conversations is one store of typed, linked entries. Things in other apps, and anything text
heavy, stay outside it as items that entries point to. The graph is a drawing of this store.

**Code:** `src/shared/entries/` ([Entries](entries.md)), with each type's behaviour in its own feature. [The roadmap](../../3-roadmap.md) says
which parts are built; until a part is, the page for that part describes the code that still runs.

![Long term memory](../../diagrams/architecture/long-term-memory-1.png)

Memory has two halves:

- **Working memory** is what a mode holds while it works: the global conversation, or an action's goal, plan and
  results ([Modes and the loop](modes.md)).
- **Long term memory** (LTM) is everything CODEX knows between conversations, and the subject of this page.

## Entries and items

| Thing     | What it is                                                                                                              | Where it lives                                                | In LTM and on the graph |
| --------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ----------------------- |
| **Entry** | Something CODEX itself knows or does: short, structured, typed, linked to other entries                                 | CODEX's store                                                 | yes                     |
| **Item**  | Anything external or text heavy: a file, a web address, a Trilium note, an email, an X-Tasks task, a past conversation | Its own app; CODEX keeps a pointer and what the app last said | never                   |

The rules:

1. **LTM holds nothing about an item's content or state.** An entry may say what a group of items is for, where each
   is found and how they relate. It never says what a note contains, whether a task is done, or a date or schedule the
   item's own app holds. Every prompt that writes entries states this boundary, and a check flags entries that restate
   what they reference ([Filling LTM](#filling-ltm)).
2. **An entry references items, ideally several.** A reference is the item's id (`x-tasks:<id>`, `trilium:<id>`,
   `conversation:<id>`) with a few words saying what it is to the entry.
3. **The assistant reads an item when it acts on it**, through that app's specialist over MCP, so what it sees is
   current.
4. **An item is never an entry and never a graph node.** The page shows items in their contexts and opens them; that
   view reads the pointer table, not LTM.
5. **Everything else CODEX keeps is an entry of some type**, with that type's attributes, and any entry can link to any
   other.

### An example

A project to tidy the apartment is twenty tasks in X-Tasks. LTM holds none of them. It holds one entry:

> **Apartment cleaning.** Part of the Home context. The user tidies their apartment daily; the task and its subtasks are
> in X-Tasks (`x-tasks:<id>`). Notes on it, such as cleaning supplies, are in Trilium (`trilium:<id>`). The job
> *Check apartment cleaning* watches it.

The entry does not repeat when the task is due, which X-Tasks holds. A job entry is linked to it, with its own trigger
of daily at 08:00, whose instruction reads: check whether the task is done; if it is not, consider reminding the user
in the next open conversation, or with a notification from the background.

## Entry types

| Type          | Holds                                                                  | Its attributes                                                                                 | Page                                                    |
| ------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `context`   | a project or area in the tree rooted at Global; its body says its purpose | parent, position, archived; the tree is these attributes, not links; Global has a fixed id     | [Contexts and items](contexts-and-items.md)             |
| `note`      | meta information about items, as in the example                        | none beyond the common ones                                                                    | [Entries](entries.md#note)                              |
| `entity`    | a person, organisation, topic, place or other thing                    | kind, other names, and the moods it carries with their strengths ([Mood](mood.md))                                                                              | [The knowledge graph](the-knowledge-graph.md)           |
| `guidance`  | how the assistant should work, and the conventions the user keeps      | its kind (instruction or convention); its target (general, linking, or a named plugin). Which context it applies in is its `part_of` link, as for every type | [Guidance](guidance.md)                                 |
| `blueprint` | a workflow the user taught                                             | applies when, steps, retired                                                                   | [Blueprints](blueprints.md)                             |
| `interest`  | a topic the assistant reads about                                      | reason, state, researched at                                                                   | [Curiosity](curiosity.md)                               |
| `job`       | the assistant's own triggered work                                     | instruction, a trigger, only when changed, limits, on or off                                   | [Jobs and background runs](jobs-and-background-runs.md) |
| `summary`   | what a past conversation, or one sitting of the global conversation, settled | none beyond the common ones; it references the conversation, which is an item, and for a sitting the range of messages | [Conversations and runs](conversations-and-runs.md)     |

## Standing knowledge

Five things the assistant must always know. None needs a type of its own; each fits a type above, two of them as
entries with fixed ids, as Global has.

| What                                              | Kept as                                                                                                      | Why not a type of its own                                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Who the user is                                   | an `entity` of kind person with the fixed id `user`; its body is the short account, and `note` entries about them link to it | the user is a person like any other in the graph, only always present                          |
| What CODEX is for in general                      | not an entry: the identity lines in `prompts.json`, the same on every copy and versioned with the code     | it is the program's own text, not something learned                                            |
| What CODEX is for, for this user                  | an `entity` of kind other with the fixed id `codex`, standing for the assistant itself; its body says what this user wants from it | it is a fact about one thing, the assistant; rules on how to work stay `guidance`            |
| What the contexts are and what each is for        | each `context` entry's own body, which states its purpose; the tree is the list                            | the purpose belongs to the context it describes                                                |
| What is relevant about each context               | `note` entries (and `guidance`, `job` and the rest) linked `part_of` that context                    | it is exactly what `note` is                                                                 |

- The `user` and `codex` entries always exist and cannot be removed, only edited.
- Every run's instructions start with them: the general purpose, the `codex` entry's body, the `user` entry's body, the
  context tree with each context's purpose in a line, and the guidance that applies in the open context. The rest is
  recalled by the message.
- **A budget for each mode** bounds each part of that start. When the context tree is over its share, only the top
  level and the open context's branch are shown. The assistant can still search and read any other entry or context
  with the calls when it chooses to.
- **The `user` entry goes to a hosted engine only when the user has switched that on.** Until then a hosted run starts
  without it.
- A context's body says what it is for; how the assistant should behave there is its guidance. The background questions
  ask for a context's purpose when its body is empty, and for who the user is while the `user` entry is empty.

## Past conversations, guidance and conventions

All three are in long term memory, none with a type of its own.

| What               | Kept as                                                                                                                                                              |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Past conversations | a `summary` entry for each action conversation and for each sitting of the global conversation, saying what it settled and referencing the conversation; the messages themselves are text heavy, so the conversation is an item |
| Guidance           | `guidance` entries of kind instruction: how the assistant should work, everywhere, in a context, when linking or with a plugin                                   |
| Conventions        | `guidance` entries of kind convention: how things are named, formatted and organised, which the user follows too, such as how tasks are titled or where notes of a kind are filed |

- A convention applies in a context (by its `part_of` link), to a plugin or everywhere exactly as an instruction does, and is loaded with it at
  the start of a run, so it is one type with a kind and not two types.
- The Guidance page lists conventions in a section of their own.
- A sequence of steps is a `blueprint`; a convention says how a thing should be, not what to do in order.

## What stays outside LTM

- **Items:** the pointer table, and which contexts show which items.
- **The search index and embeddings:** a cache that can be rebuilt. It still covers item text, so items can be found and
  grouped, and it covers entries too. It is not memory and the graph never draws it.
- **Logs and state:** conversations and their messages (items), job runs, uses of a blueprint, decisions, History, the
  mood, settings, the action policy and the Inbox.
- **Findings** from research: web text, so items.

## The store

One feature, `src/shared/entries/`, low in the layers, holds three synced tables. Each type's behaviour (the job runner,
blueprint recall, the context tree) is in its own feature, which registers its type and the shape of its attributes
with `entries`.

| Table                | Holds                                                                                                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entries`          | type, title, a short Markdown body, its attributes as one JSON object checked against the shape its type registered, and the common columns below                     |
| `entry_links`      | a typed link between two entries (`about`, `related_to`, `part_of`, `depends_on`, `same_as`), an optional label, the common columns, and from when until when it held |
| `entry_references` | an entry, an item id, a few words on what the item is to the entry, whether the item was found when last checked, and what of the item the entry's body repeats |

Common columns: who made it (`user`, `rule`, `engine` with its model, `program`), its evidence, its status (`proposed`,
`accepted`, `rejected`), and the sources its maker had read. Screening for hosted engines and the fencing of outside
text work on those columns for every type.

- Attributes are one JSON object in a map column on `entries`: sync merges each attribute on its own because the
  column is a map column, so two devices changing different attributes of one entry both keep their change.
- An entry's body has a length cap, so it cannot grow into a copy of what it points to.
- An entry belongs to a context by a `part_of` link, and may belong to several. This is the one way, for every type:
  guidance, a blueprint or a job applies in the contexts it is linked to and those beneath them, and one linked to
  Global applies everywhere. No type keeps a context in an attribute. The only exception is the tree itself: a
  context's parent is an attribute, because it carries the order among siblings.
- A reference does not need the item to be shown in any context.
- Entries are versioned in History as one kind, and sync as rows like the rest.

## How the assistant uses it

- **One set of calls for every type:** search, list by type or context, get one with its links and references, add,
  change, link, unlink, add and remove a reference, retire. Offered to engines and over REST, OpenAPI and MCP like every
  store call.
- **Writing an entry is a change like any other the assistant makes**, under the action policy and nothing else
  ([Tools and the action policy](tools-and-the-action-policy.md)). The user sets each write, per entry type, to
  restricted (never), proposal (waits for the user), auto (done at once with an undo) or background. Every type starts
  at proposal, as other changes do. There is no separate trust or review step for entries the assistant wrote.
- **In background mode a write is made by itself only at the `background` level.** At `auto` or `proposal` it waits as
  a proposal, since `auto` is for changes made while the user is there to see and undo them. Once a run has read
  outside content, such as web research, every write it asks for waits, whatever the level. The proposals of one
  background pass are floated together as one review, not one at a time ([Modes and the loop](modes.md)).
- **Recall at the start of a run:** the standing knowledge above; then the entries matched to the message by words and
  by meaning, within a budget. Those are the entries of the open context and the contexts beneath it, and Global's own
  (part of Global, or of no context) wherever the run is. The assistant fetches more with the calls.
- **Research reads long term memory only where the user permits it:** one switch for research as a whole, and a
  permission for each context.
- **Acting on an item:** the entry gives the reference, and the app's specialist (`ask_<plugin>`) reads or changes the
  item.

## Jobs and triggers

A job is an entry with an instruction and one trigger:

| Trigger  | Fields                                                                                        |
| -------- | --------------------------------------------------------------------------------------------- |
| a time   | once at a date and time, or repeating (`every`, or `at` a time on chosen weekdays)        |
| an event | a source and an event from it, with an optional filter                                        |

Event sources:

- **A source app, seen at refresh:** an item appeared, changed or went missing, narrowed to a collector, a context or
  the items an entry references. Refresh covers every referenced item, kept in a context or not, and an event is seen
  at the next refresh, not as it happens.
- **CODEX itself:** a conversation ended, an entry was added or changed, a proposal was decided.

A job links to the entries it is about, so its run starts with them recalled. The built-in maintenance jobs are code,
not entries.

## Filling LTM

1. **In conversation.** The assistant writes or updates entries as the user tells it things.
2. **Conversation summaries.** In background mode a maintenance job distils talk into `summary` entries, and proposes
   new or changed `note` and `entity` entries from it.
   - An action conversation gets one summary, when it has ended or gone quiet.
   - The global conversation never ends, so it is summarised a sitting at a time. A sitting is a stretch of talk
     between idle gaps, by the idle time the user sets for the modes. Its summary says what was discussed and settled,
     links to the entries it touched, and references the conversation with that sitting's range of messages.
   - Only a conversation the user took part in is summarised, so a job's own conversation is not. One in which the
     model finds no decision, fact or preference gets no summary.
   - This is apart from rolling compaction, which folds old turns into a running summary kept with the conversation so
     it fits the model's window; that summary is not an entry.
3. **Background questions.** In background mode a maintenance job finds items no entry references, groups them by
   context, similarity and what their app says of their structure, and floats a question for the next open
   conversation, for example "These six tasks and two notes look related. What are they for?". The answer becomes an
   entry referencing them.
   - The user can turn the questions off.
   - A few are asked in one open conversation, the groups whose items were used most recently first.
   - A collector or a context can be left out of them.
   - "Not worth remembering" is an answer, and it is kept, so the group is not asked about again.
4. **Reference checks.** A maintenance job checks that each referenced item still exists, and flags the entry when one
   does not. An item can be referenced and checked when its app answers the X-Tech item calls, whether or not CODEX
   has a collector for it; a reference to any other app is shown as not checked. *Built 2026-11-30 (D6): the reference
   check asks a connection's `get_items` for an item CODEX keeps no pointer to.*
5. **Restatement checks.** A maintenance job compares an entry with the items it references and flags one that repeats
   their content, state or dates, for the user to trim. A state counts when the entry states it ("is open",
   "status: done") or names it in a sentence with the item's title, not when the word merely appears.
6. **Review.** Background mode goes back over entries: it prunes what is stale or wrong, merges two that say the same,
   links what belongs together, and researches what is missing, each a write under the action policy. What it changed
   is floated, so the user hears of it in the next open conversation.

## The graph and the page

- The graph draws entries, by type, and the links among them. Items are not drawn.
- An entry's side panel lists its references, each opening the item in its app.
- A context's page has its item list and its entries by type.
- The pages for Guidance, Blueprints, Jobs and Interests are views over entries of their type.
- Items are not linked to one another by CODEX: no links from rules or from similarity, and no count of links on an
  item. Similarity is computed only to group items for the background questions.
