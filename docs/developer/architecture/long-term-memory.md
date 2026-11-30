# Long term memory

[How CODEX is put together](../architecture.md)

The design CODEX's memory is being rebuilt to: one store of typed, linked entries, with items kept outside it as
pointers. Decided by the owner on 2026-11-30 ([doc 5](../../5-long-term-memory.md)) and not built yet; the pages it
changes each carry a "Planned: long term memory" section, and [Still to come](still-to-come.md) lists the steps.

**Code:** none yet. Step 1 adds `src/shared/entries/`.

Memory splits in two:

- **Short term memory** is the context of the current task, plan and conversation. The design leaves it alone for now.
- **Long term memory** (LTM) is everything CODEX knows between conversations. The graph is a drawing of it.

## The two things CODEX holds

| Thing     | What it is                                                                                                              | Where it lives                                             | In LTM and on the graph |
| --------- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ----------------------- |
| **Entry** | Something CODEX itself knows or does: short, structured, typed, linked to other entries                                 | CODEX's store                                              | yes                     |
| **Item**  | Anything external or text heavy: a file, a web address, a Trilium note, an email, an X-Tasks task, a past conversation | Its own app; CODEX keeps a pointer and what the app last said | never                   |

The rules that follow from it:

1. **LTM holds nothing about an item's content or state.** An entry says what a group of items is for, where each is
   found, how they relate and what CODEX should do about them. It never says what a note contains or whether a task is
   done.
2. **An entry references items, ideally several.** A reference is the item's id (`x-tasks:<id>`, `trilium:<id>`,
   `conversation:<id>`) with a few words saying what it is to the entry.
3. **The assistant reads an item when it acts on it**, through that app's specialist over MCP, so what it sees is
   current.
4. **An item is never an entry and never a graph node.** The page still shows items in their contexts and opens them;
   that view reads the pointer table, not LTM.
5. **Everything else CODEX keeps is an entry of some type**, with that type's attributes, and any entry can link to any
   other.

### The owner's example

A project to tidy the apartment is twenty tasks in X-Tasks. LTM holds none of them. It holds one entry:

> **Apartment cleaning.** Part of the Home context. The user tidies their apartment daily; the task and its subtasks are
> in X-Tasks (`x-tasks:<id>`). Notes on it, such as cleaning supplies, are in Trilium (`trilium:<id>`). It is due every
> day at 08:00, watched by the job *Check apartment cleaning*.

and a job entry linked to it, due daily at 08:00, whose instruction reads: check whether the task is done; if it is
not, consider reminding the user in the next open conversation, or with a notification from the background.

## Entry types

| Type          | Replaces                                             | Its attributes                                                                                          |
| ------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `context`   | the `contexts` table                               | parent, position, archived; the tree is these attributes, not links; Global keeps its fixed id          |
| `memory`    | new: meta information about items, as in the example | none beyond the common ones                                                                             |
| `entity`    | `graph_entities`                                   | kind (person, organisation, topic, place, other), other names                                           |
| `guidance`  | context notes, linking guidance, plugin guidance     | its kind (an instruction to the assistant, or a convention); what it applies to: a context (Global for everywhere), linking, or a plugin |
| `blueprint` | the `blueprints` table and its item                | applies when, steps, retired                                                                            |
| `interest`  | the `interests` table                              | reason, state, researched at                                                                            |
| `job`       | the `jobs` table                                   | instruction, a trigger (below), only when changed, limits, on or off                                    |
| `summary`   | new: what a past conversation settled                | none beyond the common ones; it references the conversation, which stays an item                        |

The owner accepted `memory` as the general type's name for now.

### Standing knowledge

Five things the assistant must always know. None needs a type of its own; each fits a type above, two of them as
entries with fixed ids, as Global has.

| What                                              | Kept as                                                                                                      | Why not a type of its own                                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Who the user is                                   | an `entity` of kind person with the fixed id `user`; its body is the short account, and `memory` entries about them link to it | the user is a person like any other in the graph, only always present                          |
| What CODEX is for in general                      | not an entry: the identity lines in `prompts.json`, the same on every copy and versioned with the code     | it is the program's own text, not something learned                                            |
| What CODEX is for, for this user                  | an `entity` of kind other with the fixed id `codex`, standing for the assistant itself; its body says what this user wants from it | it is a fact about one thing, the assistant; rules on how to work stay `guidance`            |
| What the contexts are and what each is for        | each `context` entry's own body, which states its purpose; the tree is the list                            | the purpose belongs to the context it describes                                                |
| What is relevant about each context               | `memory` entries (and `guidance`, `job` and the rest) linked `part_of` that context                  | it is exactly what `memory` is                                                               |

- The `user` and `codex` entries always exist and cannot be removed, only edited.
- Every run's instructions start with them: the general purpose, the `codex` entry's body, the `user` entry's body, the
  context tree with each context's purpose in a line, and the guidance that applies in the open context. The rest is
  recalled by the message.
- A context's body says what it is for; how the assistant should behave there is its guidance. The background questions
  ask for a context's purpose when its body is empty, and for who the user is while the `user` entry is empty.

### Past conversations, guidance and conventions

The owner asked on 2026-11-30 that these three be in long term memory. None needs a new type.

| What               | Kept as                                                                                                                                                              |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Past conversations | a `summary` entry for each, saying what it settled and referencing the conversation; the messages themselves are text heavy, so the conversation stays an item |
| Guidance           | `guidance` entries of kind instruction: how the assistant should work, everywhere, in a context, when linking or with a plugin                                   |
| Conventions        | `guidance` entries of kind convention: how things are named, formatted and organised, which the user follows too, such as how tasks are titled or where notes of a kind are filed |

- A convention applies to a context, a plugin or everywhere exactly as an instruction does, and is loaded with it at
  the start of a run, so it is one type with a kind and not two types.
- The Guidance page lists conventions in a section of their own.
- A sequence of steps stays a `blueprint`; a convention says how a thing should be, not what to do in order.

### What stays outside LTM

- **Items:** the pointer table, and which contexts show which items.
- **The search index and embeddings:** a cache that can be rebuilt. It still covers item text, so items can be found and
  grouped, and it covers entries too. It is not memory and the graph never draws it.
- **Logs and state:** conversations and their messages (items), job runs, uses of a blueprint, decisions, History, the
  mood, settings, the action policy and the Inbox.
- **Findings** from research: web text, so items.

## Shape of the store

One feature, `src/shared/entries/`, low in the layers, holds three synced tables. Each type's behaviour (the job
runner, blueprint recall, the context tree) stays in its own feature, which registers its type and the shape of its
attributes with `entries`.

| Table               | Holds                                                                                                                                              |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entries`         | type, title, a short Markdown body, the type's attributes as checked JSON, and the common columns below                                            |
| `entry_links`     | a typed link between two entries (`about`, `related_to`, `part_of`, `depends_on`, `same_as`), an optional label, the common columns, and from when until when it held |
| `entry_references` | an entry, an item id, a few words on what the item is to the entry, and whether the item was found when last checked                               |

Common columns, taken from today's graph: who made it (`user`, `rule`, `engine` with its model, `program`), its
evidence, its status (`proposed`, `accepted`, `rejected`), and the sources its maker had read. Screening for hosted
engines and the fencing of outside text keep working on those columns for every type.

- An entry's body has a length cap, so it cannot grow into a copy of what it points to.
- An entry belongs to a context by a `part_of` link, and may belong to several.
- A reference does not need the item to be shown in any context.
- Entries are versioned in History as one kind, and sync as rows like the rest.

## How the assistant uses it

- **One set of calls for every type:** search, list by type or context, get one with its links and references, add,
  change, link, unlink, add and remove a reference, retire. Offered to engines and over REST, OpenAPI and MCP like every
  store call.
- **The action policy has a level per type and call.** Starting levels: a `memory`, `entity` or `summary` the assistant
  writes from what the user said in the conversation is applied at once with an undo; `guidance`, `blueprint`, `job`
  and `interest` wait as proposals, as now. Anything written in the background, or after the run read outside content,
  waits whatever the level.
- **Recall at the start of a run** is today's blueprint recall widened to every type: the guidance that applies in the
  open context always; then the entries of that context matched to the message by words and by meaning, within a
  budget. The assistant fetches more with the calls.
- **Acting on an item:** the entry gives the reference, and the app's specialist (`ask_<plugin>`) reads or changes the
  item.

## Jobs and triggers

A job is an entry with an instruction and one trigger:

| Trigger   | Fields                                                                                             |
| --------- | -------------------------------------------------------------------------------------------------- |
| a time    | once at a date and time, or repeating (`every`, or `at` a time on chosen weekdays), as today |
| an event  | a source and an event from it, with an optional filter                                             |

Event sources at first:

- **A source app, seen at refresh:** an item appeared, changed or went missing, narrowed to a collector, a context or
  the items an entry references.
- **CODEX itself:** a conversation ended, an entry was added or changed, a proposal was decided.

A job links to the entries it is about, so the run starts with them recalled. The runner, the limits, giving way, the
one device that does background work and the run log stay as they are. The built-in maintenance jobs stay code, not
entries.

## Filling LTM

1. **In conversation.** The assistant writes or updates entries as the user tells it things.
2. **Conversation summaries.** A maintenance job distils a conversation that has gone quiet into a `summary`, and
   proposes new or changed `memory` and `entity` entries from it.
3. **Background questions (metatasks).** A maintenance job finds items no entry references, groups them by context,
   similarity and what their app says of their structure, and asks the user what a group is for, for example "These six
   tasks and two notes look related. What are they for?". The answer becomes an entry referencing them. It asks only
   when no conversation is active, one question at a time and a few a day, in the Inbox and at the opening of the next
   conversation.
4. **Reference checks.** A maintenance job checks that each referenced item still exists, and flags the entry when one
   does not.

## The graph and the page

- The graph draws entries, by type, and the links among them. Items are not drawn.
- An entry's side panel lists its references, each opening the item in its app.
- A context's page keeps its item list, and gains its entries by type.
- The pages for Guidance, Blueprints, Jobs and Interests stay as views over entries of their type.

## What goes

- Item nodes, and every link with an item at an end.
- Links from rules (`links_to`, `app_link`, `parent`) and from similarity, Suggest links, and the count of links on an
  item. Similarity is still computed, but only to group items for the background questions.
- The `entity:<id>` documents of the search index, replaced by entry documents.
- A blueprint as an item of its own.

## Existing data

- The graph's entities, links and decisions are dropped (the owner's decision).
- Contexts, guidance, blueprints, interests and jobs are carried into entries once, by a one-off script run against the
  owner's database and kept out of the repository, since the owner is the only user. The source holds no migration code
  for old rows.

## Decisions, as the owner made them

| Question                                                  | Decision                                                                                         |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| What LTM may hold                                         | nothing about items; only meta information and context, with references to one or more items     |
| How the assistant gets an item's content or state         | over MCP, when it acts on the item                                                               |
| Whether the page still shows items                        | yes, but never on the graph and never as an entry                                                |
| The search index                                          | kept, as a cache outside LTM that can be rebuilt                                                 |
| Entities                                                  | a type of entry                                                                                  |
| Jobs                                                      | a type of entry, triggered by an event from a source or by a date and time                       |
| Guidance, blueprints and interests                        | types of entry                                                                                   |
| Past conversations                                        | stay items, distilled into entries                                                               |
| Who writes entries                                        | the assistant, as needed; what it infers in the background waits as a proposal                   |
| Contexts                                                  | a type of entry, the tree kept as attributes                                                     |
| The general type's name                                   | `memory`, for now                                                                              |
| Existing data                                             | graph data dropped; the rest carried over once by a script outside the repository               |
| Who the user is, what CODEX is for, what each context is for | no new types: fixed `user` and `codex` entities, each context's own body, and `memory` entries     |
| How LTM gets filled when the user is not in a conversation | background metatasks that ask the user for the context around related items                      |

## Deficiencies and proposals

Gaps found in the design and in how it was worked out, raised 2026-11-30 for the owner to action. None is decided.
Each keeps its number; remove a row when it is settled, and write the outcome where it belongs above.

### Settle before more is built

| #   | Deficiency                                                                                                                                                                                                                                                              | Proposal                                                                                                                                                                            |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | **The order of work puts contexts too late.** Links join two entries only, yet steps 2 and 3 need an entry to belong to a context, which is not an entry until step 4.                                                                                                  | Move `context` as an entry to step 2, straight after the store.                                                                                                                   |
| D2  | **Attributes as one JSON column merge badly under sync.** Sync merges a row column by column, so two devices changing different attributes of one entry (a job's limits here, its trigger there) leave only the later device's whole set.                                | Keep attributes as rows of their own (entry, key, value), or accept the loss and say so. Cheapest to change while step 1 is still being built.                                       |
| D3  | **A memory the assistant writes by itself is recalled as trusted text for ever after.** An entry written at once from a conversation is a way for a wrong or planted statement to reach every later run, and nothing checks that it came from what the user said.          | Recall an entry the user has not accepted with its maker named and set apart from the user's own words, and list such entries for review. Decide whether auto stays the first level. |
| D4  | **"Nothing about items" cannot be enforced by a length cap.** A model will still write what a note says or that a task is half done. The owner's own example repeats the task's schedule ("once a day at 8AM"), which X-Tasks holds and can change.                       | State the boundary in the prompt (purpose, place and relation: yes; content, state and dates the app holds: no), and add a check that flags entries restating what they reference.   |

### Design gaps

| #   | Deficiency                                                                                                                                                                                                                                         | Proposal                                                                                                                                                                              |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D5  | **Nothing carries "tell the user at the next conversation".** The example job needs it, and so do the background questions. Short term memory, which would hold it, is not designed.                                                                | A small queue of things waiting to be said, shown in the Inbox and opened with the next conversation. Design it with short term memory.                                                |
| D6  | **References only work for apps with a collector.** `x-tasks:<id>` is a collector's id. Apps reached only as MCP servers (X-Fitness, X-Budget and others) have no agreed id, no way to check a reference, and no way to open it.                  | Make the X-Tech item calls the requirement for an app to be referenced and checked; mark a reference to any other app as unchecked.                                                    |
| D7  | **Event triggers and reference checks need the item refreshed, but a referenced item need not be kept.** Whether refresh covers an item held in no context was not checked. Events also arrive only as often as refresh runs.                       | Refresh every referenced item, kept or not, and say plainly that an event is seen at the next refresh.                                                                                 |
| D8  | **Entries go stale and nothing notices.** Only missing references are checked. An entry can stay wrong for years, and two entries can say opposite things.                                                                                           | A "last confirmed" date on each entry, a review job that asks about old ones, and a link type for one entry replacing another.                                                         |
| D9  | **Duplicate entries.** Entities are joined by `same_as`; nothing proposes merging two `memory` entries about the same thing.                                                                                                                    | Before adding, search for a like entry and change it instead; propose merges of near-identical ones.                                                                                   |
| D10 | **The background questions have no limit on what they ask about.** Mail and bookmarks give thousands of items no entry references. There is no way to answer "never ask about these".                                                                | Rank groups by recent use, let a collector or context be left out, and keep a "not worth remembering" answer so the group is not asked again.                                          |
| D11 | **Privacy of entries.** An entry carries the sources its writer read, so under a hosted engine most of memory may be withheld; and the `user` entry is in every run's instructions, hosted or not.                                                  | Decide per type whether an accepted entry keeps its sources (an accepted blueprint clears them today), and whether the `user` entry may go to a hosted engine.                       |
| D12 | **Standing knowledge grows without a bound.** The context tree with a line each, plus recalled entries, must fit a small local model's window.                                                                                                       | Give each part a budget, and cut the tree to the open context's branch when it is over.                                                                                                |
| D13 | **Summaries of every conversation.** Each job keeps a conversation of its own, and many conversations settle nothing.                                                                                                                                | Summarise only conversations the user took part in, and skip one that produced no decision or fact.                                                                                    |
| D14 | **The page is not designed.** Nothing says how the user reads, writes and corrects entries, or how a context's page shows them beside its items.                                                                                                     | A design pass against the Design Guidelines before step 3, since `memory` is the first type the user will edit.                                                                     |
| D15 | **No measure of whether recall works.** Widening recall to every type is the riskiest change for answer quality, and nothing records what a good recall is.                                                                                          | A small recorded set of questions with the entries each should bring in, run before and after step 3.                                                                                  |

### Process

| #   | Deficiency                                                                                                                                                              | Proposal                                                                                                                   |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| D16 | **The design is written twice.** Doc 5 and this page hold the same text, and will drift.                                                                                  | Keep the design here; cut doc 5 down to the decision, its date and the order of work.                                      |
| D17 | **Step 1 was started before the design settled.** Fixed ids and entries that cannot be removed were added while it was being built.                                       | Settle D1 to D4 before step 2 is handed out.                                                                               |
| D18 | **The one-off migration script is untested and unversioned.** It runs once against the only database, while other devices may still sync the old tables.                 | Back up first, update every device before running it, try it on a copy, and keep the script with the backup.               |
| D19 | **This page has no drawing**, unlike the other architecture pages.                                                                                                        | A draw.io drawing of entries, links, references and items, exported to PNG.                                                |
| D20 | **Names collide.** `memory` is a type inside long term memory, and "context" means both an entry type and what short term memory holds.                              | Rename when short term memory is designed.                                                                                 |

