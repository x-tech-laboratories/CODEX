# Decisions

What the owner has decided, by subject, each with its date. A decision a later one replaced stays in its place, marked
with what replaced it, so the history can be read without knowing which document was newer. What is built is in
[the architecture](../architecture/README.md); what is not decided is in [the open questions](../open-questions/README.md).

Add a row when something is decided. Never delete one: mark it replaced.

## What CODEX is

| Date       | Decision                                                                                                                              | Status                                 | Where                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------- |
| 2026-11-26 | One application, named CODEX: a personal knowledge base, a knowledge management tool and a personal assistant, on X-Context's code.    | stands                                 | [The goal](../goals/README.md)                           |
| 2026-11-26 | CODEX owns the knowledge: its memory, embeddings, schedules, conversations and blueprints live in its own store.                       | stands                                 | [Long term memory](../architecture/long-term-memory.md)  |
| 2026-11-26 | Items stay where they live: CODEX keeps a pointer to an item, never its content; what it derives can be rebuilt.                       | stands                                 | [The tree and its items](../architecture/contexts-and-items.md) |
| 2026-11-26 | It runs on the desktop, on the machine with the GPU; embeddings stay local whichever engine answers.                                   | stands                                 | [The hosts](../architecture/the-hosts.md)                |
| 2026-11-26 | Mail leaves: it belongs in an application of its own (X-Mail) that CODEX reads like any other source.                                  | stands                                 | [The Thunderbird add-on](../architecture/the-thunderbird-add-on.md) |
| 2026-11-27 | A machine can declare its setup: engines, embedder, collectors and connections in a file whose secrets are paths to files.             | stands                                 | [Declared configuration](../architecture/declared-configuration.md) |

## Long term memory and the tree

| Date       | Decision                                                                                                                              | Status                                 | Where                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------- |
| 2026-11-26 | The graph's nodes are the items CODEX points to, plus the entities found in them.                                                     | replaced 2026-11-30: items are never nodes, itself replaced 2026-12-09: items are nodes | —                                                    |
| 2026-11-26 | CODEX links related items and groups them into contexts.                                                                              | replaced 2026-11-30: one tree of subjects  | —                                                    |
| 2026-11-27 | "No context" is gone: Global is the root, always there, renamed but never moved, archived or deleted.                                  | stands                                 | [The tree and its items](../architecture/contexts-and-items.md) |
| 2026-11-30 | Long term memory is the whole system that stores what CODEX knows about the user, itself, its jobs and its guidance, as typed entries. | stands                                 | [Long term memory](../architecture/long-term-memory.md)  |
| 2026-11-30 | It holds nothing about items: only meta information and context, with references to one or more items.                                 | stands                                 | [Long term memory](../architecture/long-term-memory.md)  |
| 2026-11-30 | The assistant gets an item's content or state over MCP, when it acts on the item.                                                      | stands                                 | [Collectors](../architecture/collectors.md)              |
| 2026-11-30 | The page still shows items, but never on the graph and never as an entry.                                                              | stands                                 | [Entries](../architecture/entries.md)                    |
| 2026-11-30 | The search index is kept, as a cache outside long term memory that can be rebuilt.                                                     | stands                                 | [The search index](../architecture/the-search-index.md)  |
| 2026-11-30 | Entities, jobs, guidance, blueprints and interests are types of entry; a job is triggered by a source's event or by a date and time.   | stands                                 | [Entries](../architecture/entries.md)                    |
| 2026-11-30 | Past conversations stay items, distilled into entries: a summary for each.                                                             | stands                                 | [Long term memory](../architecture/long-term-memory.md)  |
| 2026-11-30 | The assistant writes entries as needed, each write a change under the action policy at the level the user set.                         | stands                                 | [Tools and the action policy](../architecture/tools-and-the-action-policy.md) |
| 2026-11-30 | Attributes are kept as rows.                                                                                                           | replaced the same day: one JSON map column that sync merges key by key | [Entries](../architecture/entries.md) |
| 2026-11-30 | "Nothing about items" is kept true by the boundary stated in every prompt that writes entries, and a check that flags restatement.     | stands                                 | [Self-maintenance](../architecture/self-maintenance.md)  |
| 2026-11-30 | Contexts are a type of entry, the tree kept as attributes.                                                                             | replaced the same day: nodes           | —                                                        |
| 2026-11-30 | Entries and contexts are one thing: nodes, nestable without limit, with parents, children and links. A context became a note that has children. | stands                        | [Entries](../architecture/entries.md)                    |
| 2026-11-30 | Memory is organised over time into trees of ever more specific subjects, such as Career › Qualifications › University degree › Semester 4 › JavaScript class › Test on Monday › the email about the test. Links between things matter much less. | stands | [Long term memory](../architecture/long-term-memory.md) |
| 2026-11-30 | The tree is a core part of the harness, not guidance to the model: walking a structured tree finds things more easily than searching linked ones, as in Trilium or X-Tasks. | stands | [Long term memory](../architecture/long-term-memory.md) |
| 2026-11-30 | A subject sits under two parents only where it genuinely has a place under both.                                                       | stands                                 | [Entries](../architecture/entries.md)                    |
| 2026-11-30 | A type says what a node can do (a job runs, guidance applies at its parent and beneath), never where it may sit.                       | stands                                 | [Entries](../architecture/entries.md)                    |
| 2026-11-30 | The general type is `memory`.                                                                                                        | replaced the same day: `note`        | —                                                        |
| 2026-11-30 | Names: long term memory is the whole system; the plain type is `note`; the model's token window is its window; what a conversation or mode holds while it works is its working memory. | stands | [Modes and the loop](../architecture/modes.md) |
| 2026-11-30 | Kept items and references are one relation: an item filed under a node, with a line saying what it is to the node.                     | stands                                 | [The tree and its items](../architecture/contexts-and-items.md) |
| 2026-11-30 | The tree may be moved by the assistant on its own, in the background, with an undo.                                                    | stands; not built                      | [The roadmap](../roadmap/README.md)                      |
| 2026-11-30 | Who the user is and what CODEX is for need no new types: fixed `user` and `codex` entities, each node's own body, and notes.       | stands; not built                      | [The roadmap](../roadmap/README.md)                      |
| 2026-11-30 | Guidance and conventions are entries of type `guidance`, an instruction or a convention.                                             | stands                                 | [Guidance](../architecture/guidance.md)                  |
| 2026-11-30 | Global's own entries are recalled everywhere.                                                                                          | stands                                 | [Conversations and runs](../architecture/conversations-and-runs.md) |
| 2026-11-30 | Long term memory is filled, when the user is not in a conversation, by background tasks that ask the user for the context around related items; the questions have limits and a switch. | stands; not built | [The roadmap](../roadmap/README.md) |
| 2026-11-30 | Existing data: the graph's data dropped; the rest carried over once by a script kept outside the repository; the tree of nodes carried over by migration steps in the source. | stands; done | [Entries](../architecture/entries.md) |
| 2026-12-09 | There are no types: what a node is and does comes only from its attributes, built in (entity, guidance, job, blueprint, container, external, conversation, task, field definition) or custom; items and conversations are nodes. Custom attribute definitions are nodes; the per-type pages become saved filters of the one nodes table with one New dialog. | stands; being built (phase 1: generic calls take every type, rules in hooks; one New dialog; phase 2a: attribute groups, a node may carry several) | [Entries](../architecture/entries.md) |
| 2026-11-30 | A project is a node, with its goal and its measure as attributes and its tasks beneath it. Everything is a node and attributes; there is no second tree. | stands; replaces the pre-merge design of a project tree beside the topic tree | [Idea: project tasks](../open-questions/ideas/project-tasks.md) |

## Sources and connections

| Date       | Decision                                                                                                                              | Status                                 | Where                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------- |
| 2026-11-26 | Sources are other apps' MCP servers, each marked for whether its content may be sent to a hosted engine; the X-apps share one convention, the item calls, so one collector reads them all. | stands | [Collectors](../architecture/collectors.md) |
| 2026-11-26 | Sources start read-only until the bugs are ironed out.                                                                                 | withdrawn 2026-11-28: a source's specialist has its app's full powers, each change under the action policy | [Specialists](../architecture/specialists.md) |
| 2026-11-26 | Tools belong to CODEX: every engine reaches data through CODEX's own calls, and approval and the policy are enforced there once. Tools come from CODEX's calls, the sources' MCP servers, tool plugins, and tools the engine writes. | stands; engine-written tools not built | [Tool plugins](../architecture/tool-plugins.md) |
| 2026-11-30 | Collectors and MCP servers are merged: an app is connected once, by its MCP server; its item calls give its items, its other tools go to the assistant. | stands | [Collectors](../architecture/collectors.md) |
| 2026-11-30 | A reference to an app that answers the item calls is checked through the connection, without a kept item; every referenced item is refreshed. | stands; the refresh not built | [Self-maintenance](../architecture/self-maintenance.md) |
| 2026-12-09 | Following a feed and binding a container are one thing, a binding: a node tied to a group or container in another app, pulling its items in, pushing the node's out, or both. Any node can bind, in any direction. | stands | [The tree and its items](../architecture/contexts-and-items.md#bindings) |
| 2026-12-09 | Removing a binding, or turning its pull off, asks whether the items it brought leave too; they leave unless the user keeps them. | stands | [The tree and its items](../architecture/contexts-and-items.md#bindings) |
| 2026-12-09 | Bindings are managed in one table, on a Bindings page for every node and on each node's page for its own, showing each binding's app, what it binds to, its direction and how its last sync went. | stands | [The tree and its items](../architecture/contexts-and-items.md#bindings) |

## Engines and the harness

| Date       | Decision                                                                                                                              | Status                                 | Where                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------- |
| 2026-11-26 | Engines are plugins: conversation and CODEX's tools in, events out.                                                                    | stands                                 | [Engines](../architecture/engines.md)                    |
| 2026-11-26 | An engine may run its own tool loop.                                                                                                   | replaced 2026-11-30: the loop is CODEX's | —                                                      |
| 2026-11-26 | SmartHarness keeps a store of its own and is one engine among several.                                                                 | replaced 2026-11-30: folded in         | —                                                        |
| 2026-11-27 | A specialist for each plugin: each plugin, app and group of CODEX's own calls is reached through one `ask_` tool with a fresh window and only its own tools. | stands | [Specialists](../architecture/specialists.md) |
| 2026-11-30 | The loop lives in CODEX's harness, for every engine; an engine answers single calls and runs no loop of its own.                       | stands; not built                    | [Modes and the loop](../architecture/modes.md)           |
| 2026-11-30 | The loop: think and plan, act, observe and review, repeated until the goal is met or attempts run out, verified throughout.            | stands; not built                    | [Modes and the loop](../architecture/modes.md)           |
| 2026-11-30 | SmartHarness is folded back into CODEX. CODEX's design stays the reference; SmartHarness brings only what adds to it. Its evals measure CODEX and never decide its design. | stands; not started | [The roadmap](../roadmap/README.md) |
| 2026-11-30 | The sandbox is for tools the model writes itself and plugins that run code; a call to another app has nothing to sandbox.              | stands; not built                      | [Modes and the loop](../architecture/modes.md)           |
| 2026-11-30 | A typed yes or no settles what a reply left waiting only when it comes from the user at CODEX's own page.                              | stands                                 | [The Inbox](../architecture/the-inbox.md)                |

## Plans and working memory

| Date       | Decision                                                                                                                              | Status                                 | Where                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------- |
| 2026-11-28 | A plan is JSON the harness checks and runs: a flat list of typed steps, the harness owning retries, order and every call, each call with a fresh window. | stands | [Plans](../architecture/plans.md) |
| 2026-11-28 | The model writes the plan once, with repair turns.                                                                                    | replaced 2026-11-30: built a step at a time | —                                                   |
| 2026-11-30 | A small model should still write plans. The plan is state the harness holds, sent with every step and changed by atomic calls, a step at a time, until the model is satisfied; then it executes. | stands; not built | [Plans](../architecture/plans.md) |
| 2026-11-30 | The harness guides at specific steps with a question over that state, such as "does this need a tool call from your set? If so, add it", so different decision processes work on one plan. | stands; not built | [Plans](../architecture/plans.md) |
| 2026-11-30 | The user always sees the full plan tree with everything that is happening; a specialist sees only its subset, and has its own space in the tree to keep track of its work. | stands; not built | [Plans](../architecture/plans.md) |
| 2026-11-30 | Working memory is one static space: a task tree, notes, decisions and so on, which the model updates atomically at any point, shown whole on a page. | stands; built 2026-12-01 | [Plans](../architecture/plans.md#working-memory) |
| 2026-12-01 | The working memory page comes right after the state, before the plan is built on it, so the rest can be watched being built. | stands | [The roadmap](../roadmap/README.md) |
| 2026-12-01 | The model changes working memory with two tools, `write_task` and `write_note`, each call one change, rather than one tool for each kind of change; the orchestrator's size guard rises from 65% to 67% of what it cost before specialists to make room. | stands | [Plans](../architecture/plans.md#working-memory) |
| 2026-12-01 | The main model sees a specialist's space as one line of where it stands, and can ask to see it whole. | stands; not built | [Plans](../architecture/plans.md) |
| 2026-12-01 | A change made in the background can be undone for as long as the node's history keeps it: no time limit. | stands; not built | [The roadmap](../roadmap/README.md) |
| 2026-11-30 | When the model cannot do a step it is asked to break it down, and the harness drops a level and works on the parts.                    | stands; not built                      | [Plans](../architecture/plans.md)                        |
| 2026-11-30 | Work is reviewed and written in chunks, so the harness can run one instruction over each part when the whole is too big for the window. | stands; not built                     | [Plans](../architecture/plans.md)                        |

## Modes and conversations

| Date       | Decision                                                                                                                              | Status                                 | Where                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------- |
| 2026-11-26 | One conversation stream for each context.                                                                                              | replaced the same day: conversations are items | —                                                |
| 2026-11-26 | Conversations are items: a context holds as many as the user starts, and those started with nothing open are Global's.                 | replaced in part 2026-11-30: one global conversation | [Conversations and runs](../architecture/conversations-and-runs.md) |
| 2026-11-30 | Three modes: background, open conversation and action, each with its own behaviour, memory access and instructions.                    | stands; not built                    | [Modes and the loop](../architecture/modes.md)           |
| 2026-11-30 | A mode is chosen by the user in the page, or by activity (the window in front, the time since the user's last input), as the user sets. A manual toggle is to be built. | stands; not built | [Modes and the loop](../architecture/modes.md) |
| 2026-11-30 | Open conversation is one global conversation that belongs to no node; a node's conversations are action mode, one for one piece of work. | stands; not built                    | [Modes and the loop](../architecture/modes.md)           |
| 2026-11-30 | Open conversation thinks, reads or writes memory and replies, with no plan or verification; action runs the whole loop.                | stands; not built                    | [Modes and the loop](../architecture/modes.md)           |
| 2026-11-30 | Background mode does not act: acting is changing something outside CODEX or sending anything out. It may change what is inside CODEX under the action policy. | stands | [Modes and the loop](../architecture/modes.md) |
| 2026-11-30 | Recent events and what was floated are kept outside long term memory.                                                                  | stands; not built                      | [Modes and the loop](../architecture/modes.md)           |
| 2026-11-30 | Background research may read long term memory, guided not to reveal what is sensitive; the user permits which entries, or none. The model may search other knowledge when it chooses. | stands; not built | [Modes and the loop](../architecture/modes.md) |
| 2026-11-30 | Gathering information is part of the loop, tried in this order: what recall brought in; a look in long term memory or at the items; the web, only for what is not personal; the user, only for what the user alone knows or where a wrong guess could not be undone. | stands | [Modes and the loop](../architecture/modes.md) |

## The action policy and privacy

| Date       | Decision                                                                                                                              | Status                                 | Where                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------- |
| 2026-11-26 | Every call that changes something has one of four levels the user sets: restricted, proposal only, auto allowed, background allowed.   | stands                                 | [Tools and the action policy](../architecture/tools-and-the-action-policy.md) |
| 2026-11-26 | Only the user approves a change or raises a level, at CODEX's own page; a token over the API, MCP clients and engines never can.       | stands                                 | [Tools and the action policy](../architecture/tools-and-the-action-policy.md) |
| 2026-11-26 | New calls start at proposal only. Every applied change is recorded with what made it, the evidence, and an undo.                       | stands                                 | [Tools and the action policy](../architecture/tools-and-the-action-policy.md) |
| 2026-11-26 | Outside content lowers a run: a run that has read untrusted text can only propose, whatever the level.                                 | stands                                 | [Sources: privacy and trust](../architecture/sources-privacy-and-trust.md) |
| 2026-11-26 | A hosted engine is never given a source's content unless that source is marked for it, and each reply it wrote is logged.              | stands                                 | [Sources: privacy and trust](../architecture/sources-privacy-and-trust.md) |
| 2026-11-26 | Recurring work is split: the user's recurring tasks live in X-Tasks; the assistant's recurring jobs are CODEX's own.                   | stands                                 | [Jobs and background runs](../architecture/jobs-and-background-runs.md) |

## Blueprints, mood and curiosity

| Date       | Decision                                                                                                                              | Status                                 | Where                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------- |
| 2026-11-26 | A blueprint is a workflow the user has taught: when it applies, the rules, the steps in order. Saved by proposal, recalled at the start of a task, the user's to edit. | stands | [Blueprints](../architecture/blueprints.md) |
| 2026-11-26 | Blueprints, curiosity's findings and guidance are items or settings.                                                                   | replaced 2026-11-30: types of entry (guidance built; blueprints and interests not yet) | [Entries](../architecture/entries.md) |
| 2026-11-26 | The mood is a small state the user can see and switch off. It never changes a fact, a permission or a level, never asks for attention or blames the user. | stands | [Mood](../architecture/mood.md) |
| 2026-11-26 | Curiosity: the assistant keeps interests of its own and researches them in idle time within a budget, with queries that carry no personal data. | stands | [Curiosity](../architecture/curiosity.md) |
| 2026-11-30 | Background research can set the mood; an entity may carry moods with strengths, and the mood shown compounds those relevant to the conversation, fading with time. | stands; entity moods not built | [Mood](../architecture/mood.md) |

## The page

| Date       | Decision                                                                                                                              | Status                                 | Where                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------- |
| 2026-11-26 | The window: the tree on the left, the workspace in the middle, the face with the conversations on the right.                           | stands                                 | [The pane](../architecture/the-pane.md)                  |
| 2026-11-30 | A node's page is an outline: breadcrumb and name, the body as a card of its own with plenty of room, what is beneath it, the items filed here, its links. | stands | [Entries](../architecture/entries.md) |
| 2026-11-30 | The tree has no page of its own; it lives in the sidebar.                                                                              | stands                                 | [Entries](../architecture/entries.md)                    |
| 2026-11-30 | A background pass is reviewed as one list, every row that changes the tree showing the branch before and after.                        | stands; not built                      | [The roadmap](../roadmap/README.md)                      |
| 2026-11-30 | Long term memory at scale is a table with filters.                                                                                     | stands; not built                      | [The roadmap](../roadmap/README.md)                      |
| 2026-11-30 | One generic node interface serves every type, for a collection of nodes and for one node; a type adds a widget or a column, never a page of its own. | stands; partly built | [Entries](../architecture/entries.md) |
| 2026-11-30 | While the model writes a tool call, the reply shows the call being written, then the call itself.                                      | stands                                 | [Conversations and runs](../architecture/conversations-and-runs.md) |

## The documentation

| Date       | Decision                                                                                                                              | Status                                 | Where                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------- |
| 2026-11-30 | `docs/` holds `user` and `developer` only; under `developer`, one folder for each job: goals, architecture, open questions, decisions, roadmap, diagrams and done. | stands | [The goal](../goals/README.md) |
| 2026-11-30 | The harness is drawn as a flowchart in draw.io; behaviour-tree drawings were dropped.                                                  | stands                                 | [The harness flow](../architecture/harness-flow.md)      |
| 2026-12-01 | The docs are published as a site built from this folder.                                                                               | stands                                 | <https://x-tech-laboratories.github.io/CODEX/>           |
