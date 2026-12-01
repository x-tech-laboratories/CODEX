# Long term memory

The owner's decisions of 2026-11-30 to rebuild CODEX's memory as one store of typed entries, each a node of one tree of
ever more specific subjects, with items kept outside it and filed under the nodes. Where this doc and [doc 4](merge-with-x-context.md) disagree, this one is newer.

- **The architecture** these decisions give is [Long term memory](../architecture/long-term-memory.md).
- **The plan** (order of work, what is built, existing data, open questions) is on [the roadmap](../roadmap/README.md).

## Decisions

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
| Who writes entries                                        | the assistant, as needed, each write a change under the action policy at the level the user set  |
| How attributes are kept                                   | one JSON map column on `entries`, which X-App's sync merges key by key (first built as rows on a wrong reading of sync, switched 2026-11-30) |
| Where contexts come in the order of work                  | step 2, straight after the store                                                                 |
| How "nothing about items" is kept true                    | the boundary stated in every prompt that writes entries, and a check that flags restatement      |
| Contexts                                                  | no longer a type: entries and contexts are one thing, nodes nestable without limit; a context became a note that has children (first a type of entry with the tree kept as attributes, changed the same day) |
| How memory is organised                                   | items organised over time into trees of ever more specific subjects, such as Career › Qualifications › University degree › Semester 4 › JavaScript class › Test on Monday › the email about the test; links between things matter much less |
| The tree in the harness                                   | a core part of the design, not guidance to the model: walking a structured tree finds information more easily than searching linked things, like Trilium or X-Tasks |
| A subject under two parents                               | only where it genuinely has a place under both; built as one home parent and clones, as Trilium's |
| What a type says                                          | what a node can do (a job runs, guidance applies at its parent and beneath, an entity is a person or place), never where it may sit; the plain type is `note` |
| Kept items and references                                 | one relation: an item filed under a node, with the line saying what it is to the node, carrying the flags missing, not checked and restates |
| The page                                                  | the tree in the sidebar; the main area the open node's outline page (breadcrumb and name, the body as a card, beneath, items filed here, links); one generic node page and later one table of nodes, a type adding a widget or a column |
| What comes after the tree                                 | recall walking the tree, an unfiled tray, checks on the tree's shape, background filing with an undo, one list to review a background pass ([roadmap step 7](../roadmap/README.md#step-7-the-tree-at-work)) |
| The general type's name                                   | `note`; it was `memory` until the names were untangled the same day (roadmap D20)              |
| Existing data                                             | graph data dropped; the rest carried over once by a script outside the repository; the tree of nodes carried over by migration steps in the source |
| Who the user is, what CODEX is for, what each subject is for | no new types: fixed `user` and `codex` entities, each node's own body, and `note` entries          |
| Past conversations, guidance and conventions              | all in LTM: a summary per conversation, and guidance entries of kind instruction or convention    |
| How LTM gets filled when the user is not in a conversation | background metatasks that ask the user for the context around related items                      |
