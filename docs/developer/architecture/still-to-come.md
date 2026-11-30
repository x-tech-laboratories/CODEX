# Still to come

[How CODEX is put together](../architecture.md) › [The assistant](assistant.md)

What [doc 4](../../4-merge-with-x-context.md) and [doc 5](../../5-long-term-memory.md) still plan.

| From doc 4          | Still to do                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| the rest of step 10 | a measured comparison on a real model (the owner's local model with the X-Fitness, X-Budget and X-Media-Tracker servers) |
|                     | previewing a feed's items without following it                                                                           |
|                     | SmartHarness's native delegation                                                                                         |
| step 9's eval       | recorded assistant jobs replayed against SmartHarness with a hosted engine as the baseline; nothing records jobs yet     |

## Long term memory

[Doc 5](../../5-long-term-memory.md), decided 2026-11-30, comes before what is left of doc 4. Everything CODEX keeps
becomes a typed, linked entry; items stay pointers outside memory and off the graph. [Long term memory](long-term-memory.md) holds the whole design, and each page it changes carries a "Planned: long term
memory" section.

| Step | Still to do                                                                                   | Page                                                    |
| ---- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| 1    | the `entries` store: tables, the type registry, the calls, History, sync, the policy levels |                                                         |
| 2    | `entity` and links on entries; item nodes, rule and similarity links and Suggest links go   | [The knowledge graph](the-knowledge-graph.md)           |
| 3    | `memory` with references to items, the reference check, recall widened to entries           | [Conversations and runs](conversations-and-runs.md)     |
| 4    | `context` as an entry, its tree kept as attributes                                          | [Contexts and items](contexts-and-items.md)             |
| 5    | `guidance` as entries                                                                       | [Guidance](guidance.md)                                 |
| 6    | `blueprint` as entries                                                                      | [Blueprints](blueprints.md)                             |
| 7    | `interest` as entries                                                                       | [Curiosity](curiosity.md)                               |
| 8    | `job` as entries, then event triggers                                                       | [Jobs and background runs](jobs-and-background-runs.md) |
| 9    | conversation summaries                                                                        | [Conversations and runs](conversations-and-runs.md)     |
| 10   | background questions that fill memory from items no entry references                          |                                                         |

Decisions that hold across the steps:

- The general type for meta information about items is named `memory` for now.
- Existing contexts, guidance, blueprints, interests and jobs are carried over once by a one-off script run against the
  owner's database and kept out of the repository, since the owner is the only user. The graph's data is dropped.

