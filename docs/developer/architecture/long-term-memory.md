# Long term memory

[How CODEX is put together](../architecture.md)

CODEX's memory between conversations is one tree of typed entries, its nodes: ever more specific subjects beneath
broader ones, under Global at the root. Things in other apps, and anything text heavy, stay outside it as items filed
under the nodes. Links between nodes matter less than where each sits; the graph is a drawing of the nodes and their
links.

**Code:** `src/shared/entries/` ([Entries](entries.md)) and `src/shared/contexts/` ([The tree and its
items](contexts-and-items.md)), with each type's behaviour in its own feature. [The roadmap](../../3-roadmap.md) says
which parts are built; until a part is, the page for that part describes the code that still runs.

![Long term memory](../../diagrams/architecture/long-term-memory-1.png)

Memory has two halves:

- **Working memory** is what a mode holds while it works: the global conversation, or an action's goal, plan and
  results ([Modes and the loop](modes.md)).
- **Long term memory** (LTM) is everything CODEX knows between conversations, and the subject of this page.

## Nodes and items

| Thing             | What it is                                                                                                              | Where it lives                                                | In LTM and on the graph |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ----------------------- |
| **Node** (entry)  | Something CODEX itself knows or does: short, typed, with a place in the tree, nodes beneath it and links to other nodes  | CODEX's store                                                 | yes                     |
| **Item**          | Anything external or text heavy: a file, a web address, a Trilium note, an email, an X-Tasks task, a past conversation | Its own app; CODEX keeps a pointer and what the app last said | never                   |

The rules:

1. **Every entry is a node of one tree.** It has a home parent, which its breadcrumb follows, any nodes beneath it,
   and may sit under a second parent as a clone where it genuinely belongs in both. Global is the fixed root.
2. **A type says what a node can do, never where it may sit.** A job runs, guidance applies at its parent and
   everything beneath, an entity is a person or a place; any type may have nodes of any type beneath it. The plain type
   is `note`.
3. **LTM holds nothing about an item's content or state.** A node may say what the items filed under it are for, where
   each is found and how they relate. It never says what a note contains, whether a task is done, or a date or schedule
   the item's own app holds. Every prompt that writes entries states this boundary, and a check flags nodes that
   restate what is filed under them ([Filling LTM](#filling-ltm)).
4. **An item is filed under a node**, ideally the narrowest one it belongs to, by its id (`x-tasks:<id>`,
   `trilium:<id>`, `conversation:<id>`) with a few words saying what it is to that node. One relation serves both what a
   context once kept and what an entry once referenced.
5. **The assistant reads an item when it acts on it**, through that app's specialist over MCP, so what it sees is
   current.
6. **An item is never a node and never a graph node.** The page shows items under their nodes and opens them in their
   apps.

### An example

A project to tidy the apartment is twenty tasks in X-Tasks. LTM holds none of them. It holds one note, at Global ›
Home › Apartment › Apartment cleaning:

> **Apartment cleaning.** The user tidies their apartment daily; the task and its subtasks are in X-Tasks. Notes on it,
> such as cleaning supplies, are in Trilium.

The X-Tasks task and the Trilium note are filed under it, each with a few words on what it is to it. The note does not
repeat when the task is due, which X-Tasks holds. Beneath it sits a job, *Check apartment cleaning*, with its own
trigger of daily at 08:00, whose instruction reads: check whether the task is done; if it is not, consider reminding
the user in the next open conversation, or with a notification from the background.

A degree is a deeper branch: Career › Qualifications › University degree › Semester 4 › JavaScript class › Test on
Monday, with the email about the test filed under the last. Walking that branch finds the email without searching.

## Entry types

Every node, whatever its type, may carry the attributes the tree writes: whether it is archived, how its page shows
its items (`view`, `card_places`), and the group in another app its children were made from (`seeded_from`).

| Type          | Holds                                                                  | Its attributes                                                                                 | Page                                                    |
| ------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `note`      | a subject: what the items filed under it are for, and a place for narrower nodes; Global is the fixed note at the root | none beyond those every node carries                                                           | [Entries](entries.md#note), [The tree and its items](contexts-and-items.md) |
| `entity`    | a person, organisation, topic, place or other thing                    | kind, other names, and the moods it carries with their strengths ([Mood](mood.md))                                                                              | [The knowledge graph](the-knowledge-graph.md)           |
| `guidance`  | how the assistant should work, and the conventions the user keeps      | its kind (instruction or convention); its target (general, linking, or a named plugin). Where it applies is its place in the tree: at its parent and everything beneath | [Guidance](guidance.md)                                 |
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
| What the subjects are and what each is for        | each node's own body; the tree is the list                                                                   | the purpose belongs to the node it describes                                                   |
| What is relevant about each subject               | the nodes beneath it, of any type                                                                            | it is exactly what the tree is                                                                 |

- The `user` and `codex` entries always exist and cannot be removed, only edited.
- Every run's instructions start with them: the general purpose, the `codex` entry's body, the `user` entry's body, the
  tree with each node's purpose in a line, and the guidance that applies at the open node. The rest is recalled by the
  message.
- **A budget for each mode** bounds each part of that start. When the tree is over its share, only the top level and
  the open node's branch are shown. The assistant can still walk the tree and read any other node with the calls when
  it chooses to.
- **The `user` entry goes to a hosted engine only when the user has switched that on.** Until then a hosted run starts
  without it.
- A node's body says what it is for; how the assistant should behave there is the guidance beneath it. The background
  questions ask for a subject's purpose when its body is empty, and for who the user is while the `user` entry is
  empty.

## Past conversations, guidance and conventions

All three are in long term memory, none with a type of its own.

| What               | Kept as                                                                                                                                                              |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Past conversations | a `summary` entry for each action conversation and for each sitting of the global conversation, saying what it settled and referencing the conversation; the messages themselves are text heavy, so the conversation is an item |
| Guidance           | `guidance` nodes of kind instruction: how the assistant should work, everywhere, beneath a node, when linking or with a plugin                                    |
| Conventions        | `guidance` entries of kind convention: how things are named, formatted and organised, which the user follows too, such as how tasks are titled or where notes of a kind are filed |

- A convention applies beneath its parent, to a plugin or everywhere exactly as an instruction does, and is loaded with
  it at the start of a run, so it is one type with a kind and not two types.
- The Guidance page lists conventions in a section of their own.
- A sequence of steps is a `blueprint`; a convention says how a thing should be, not what to do in order.

## What stays outside LTM

- **Items:** the pointer table. Which node an item is filed under is part of the tree, but the item itself is not.
- **The search index and embeddings:** a cache that can be rebuilt. It still covers item text, so items can be found and
  grouped, and it covers entries too. It is not memory and the graph never draws it.
- **Logs and state:** conversations and their messages (items), job runs, uses of a blueprint, decisions, History, the
  mood, settings, the action policy and the Inbox.
- **Findings** from research: web text, so items.

## The store

Two features low in the layers hold the synced tables: `src/shared/entries/` the nodes, their links and their places in
the tree, `src/shared/contexts/` the items, what is filed where and the feeds. Each type's behaviour (the job runner,
blueprint recall, guidance) is in its own feature, which registers its type and the shape of its attributes with
`entries`.

| Table                | Holds                                                                                                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entries`          | type, title, a short Markdown body, its attributes as one JSON object checked against the shape its type registered, and the common columns below                     |
| `entry_parents`    | where each node sits: a child, a parent, its place among the parent's children, and whether this is its home or a clone                                               |
| `entry_links`      | a typed link between two entries (`about`, `related_to`, `depends_on`, `same_as`), an optional label, the common columns, and from when until when it held             |
| `filed_items`      | an item filed under a node: the node, the item's id, a few words on what it is to the node, its place, the feed that brought it, whether it was found when last checked and what of it the node's body repeats |

Common columns: who made it (`user`, `rule`, `engine` with its model, `program`), its evidence, its status (`proposed`,
`accepted`, `rejected`), and the sources its maker had read. Screening for hosted engines and the fencing of outside
text work on those columns for every type.

- Attributes are one JSON object in a map column on `entries`: sync merges each attribute on its own because the
  column is a map column, so two devices changing different attributes of one entry both keep their change.
- An entry's body has a length cap, so it cannot grow into a copy of what it points to.
- **One parent relation for every node.** A node has exactly one home row and any number of clone rows; no cycle, and
  Global under nothing. Guidance, and later blueprints and jobs, apply at their parents and everything beneath them;
  directly under Global they apply everywhere. No type keeps its place in an attribute.
- **One filing relation for every item.** An item filed under a node need not be kept in `items`: one CODEX keeps no
  pointer to is filed by its id alone and stays not checked.
- Entries are versioned in History as one kind, and sync as rows like the rest.

## How the assistant uses it

- **One set of calls for every type:** walk the tree one level at a time (`list_nodes`, `list_node_items`, `get_node_path`), search, list by type or by
  where in the tree, get one with its links and filed items, add under a parent, change, move, put under a second
  parent, link, unlink, file and unfile an item, retire. Offered to engines and over REST, OpenAPI and MCP like every
  store call.
- **Writing an entry is a change like any other the assistant makes**, under the action policy and nothing else
  ([Tools and the action policy](tools-and-the-action-policy.md)). The user sets each write, per entry type, to
  restricted (never), proposal (waits for the user), auto (done at once with an undo) or background. Every type starts
  at proposal, as other changes do. There is no separate trust or review step for entries the assistant wrote.
- **In background mode a write is made by itself only at the `background` level.** At `auto` or `proposal` it waits as
  a proposal, since `auto` is for changes made while the user is there to see and undo them. Once a run has read
  outside content, such as web research, every write it asks for waits, whatever the level. The proposals of one
  background pass are floated together as one review, not one at a time ([Modes and the loop](modes.md)).
- **Recall at the start of a run:** the standing knowledge above; then the nodes matched to the message by words and
  by meaning, within a budget. Those are the nodes beneath the open node, through clones too, and those directly under
  Global wherever the run is. The assistant fetches more with the calls. Recall that walks the tree in code comes with
  [step 7 of the roadmap](../../3-roadmap.md#step-7-the-tree-at-work).
- **Research reads long term memory only where the user permits it:** one switch for research as a whole, and a
  permission for each branch of the tree.
- **Acting on an item:** the node gives the item's id, and the app's specialist (`ask_<plugin>`) reads or changes the
  item.

## Jobs and triggers

A job is an entry with an instruction and one trigger:

| Trigger  | Fields                                                                                        |
| -------- | --------------------------------------------------------------------------------------------- |
| a time   | once at a date and time, or repeating (`every`, or `at` a time on chosen weekdays)        |
| an event | a source and an event from it, with an optional filter                                        |

Event sources:

- **A source app, seen at refresh:** an item appeared, changed or went missing, narrowed to a collector or a branch of
  the tree. Refresh covers every filed item CODEX keeps a pointer to, and an event is seen at the next refresh, not as it
  happens.
- **CODEX itself:** a conversation ended, an entry was added or changed, a proposal was decided.

A job sits beneath the node it is about, so its run starts at that node with what is beneath it recalled. The built-in
maintenance jobs are code, not entries.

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
3. **Background questions.** In background mode a maintenance job finds items filed nowhere below Global, groups them
   by where they sit, similarity and what their app says of their structure, and floats a question for the next open
   conversation, for example "These six tasks and two notes look related. What are they for?". The answer becomes a
   node with them filed under it.
   - The user can turn the questions off.
   - A few are asked in one open conversation, the groups whose items were used most recently first.
   - A collector or a branch of the tree can be left out of them.
   - "Not worth remembering" is an answer, and it is kept, so the group is not asked about again.
4. **Reference checks.** A maintenance job checks that each filed item still exists, and flags it under its node when
   it does not. An item can be checked when its app answers the X-Tech item calls, whether or not CODEX has a collector
   for it; one from any other app is shown as not checked. *Built 2026-11-30 (D6): the reference check asks a
   connection's `get_items` for an item CODEX keeps no pointer to.*
5. **Restatement checks.** A maintenance job compares a node's body with the items filed under it and flags one whose
   content, state or dates the body repeats, for the user to trim. A state counts when the body states it ("is open",
   "status: done") or names it in a sentence with the item's title, not when the word merely appears.
6. **Review.** Background mode goes back over the tree: it prunes what is stale or wrong, merges two that say the same,
   files and narrows what belongs further down, and researches what is missing, each a write under the action policy. What it changed
   is floated, so the user hears of it in the next open conversation.

## The tree, the page and the graph

- **The tree lives in the sidebar**, every node of every type in it, a clone shown again in italics as "also here".
  Dragging a row onto or beside another moves its home; its menu puts it under a second parent.
- **The main area is the open node's page**, one page for every type, as an outline: its breadcrumb and name, its body
  in a card of its own, what its type adds, the nodes beneath it unfolding to their items, the items filed under it,
  and its links last. A type adds its own widget through a registry, and later its columns to one table of nodes;
  the page itself names no type ([The tree and its items](contexts-and-items.md#the-page)).
- The graph draws the nodes, by type, the links among them and the tree as plain lines. Items are not drawn.
- The pages for Notes, Guidance, Blueprints, Jobs and Interests are views over nodes of their type until one table of
  nodes, filtered by type, replaces them ([step 7](../../3-roadmap.md#step-7-the-tree-at-work)).
- Items are not linked to one another by CODEX: no links from rules or from similarity, and no count of links on an
  item. Similarity is computed only to group items for the background questions.
