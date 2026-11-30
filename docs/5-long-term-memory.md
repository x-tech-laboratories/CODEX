# Long term memory

The plan to rebuild CODEX's memory as one store of typed, linked entries. Decided by the owner on 2026-11-30; where this
doc and [doc 4](4-merge-with-x-context.md) disagree, this one is newer. Nothing here is built yet.

Memory splits in two:

- **Short term memory** is the context of the current task, plan and conversation. This doc leaves it alone.
- **Long term memory** (LTM) is everything CODEX knows between conversations. It is the subject of this doc, and the
  graph is a drawing of it.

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

## Order of work

Each step is a pull request that leaves the app working.

1. The `entries` feature: tables, the type registry, the calls, History, sync, the policy levels.
2. `entity` and links on entries; the graph views read entries; everything under "What goes" is removed and the old
   graph data dropped.
3. `memory` with references, the reference check, and recall widened to entries.
4. `context` as an entry.
5. `guidance` as entries.
6. `blueprint` as entries.
7. `interest` as entries.
8. `job` as entries, then event triggers.
9. Conversation summaries.
10. Background questions.
11. The architecture docs, README and `AGENTS.md` brought in line.
