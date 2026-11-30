# Long term memory

The owner's decisions of 2026-11-30 to rebuild CODEX's memory as one store of typed, linked entries, with items kept
outside it. Where this doc and [doc 4](4-merge-with-x-context.md) disagree, this one is newer.

- **The architecture** these decisions give is [Long term memory](developer/architecture/long-term-memory.md).
- **The plan** (order of work, what is built, existing data, open questions) is on [the roadmap](3-roadmap.md).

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
| Contexts                                                  | a type of entry, the tree kept as attributes                                                     |
| The general type's name                                   | `memory`, for now                                                                              |
| Existing data                                             | graph data dropped; the rest carried over once by a script outside the repository               |
| Who the user is, what CODEX is for, what each context is for | no new types: fixed `user` and `codex` entities, each context's own body, and `memory` entries     |
| Past conversations, guidance and conventions              | all in LTM: a summary per conversation, and guidance entries of kind instruction or convention    |
| How LTM gets filled when the user is not in a conversation | background metatasks that ask the user for the context around related items                      |
