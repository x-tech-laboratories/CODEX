# How CODEX is put together

This doc describes what runs today. CODEX runs on X-Context's code, which merged into it on 2026-11-26
([doc 4](../4-merge-with-x-context.md)). X-Context was a separate application, and its repository no longer exists.

- [Its diagrams](../1-architecture-diagram.md) draw the modules.
- The [developer overview](architecture-overview.md) is the short version of this page.
- The pre-merge assistant's design is in [`done/assistant-architecture.md`](../done/assistant-architecture.md). Its code is in `legacy/`, where nothing
  builds it.

## At a glance

![How CODEX is put together: At a glance](../diagrams/architecture/architecture-1.png)

| Part                   | What it holds                                                                                                             | Section                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| One page, two hosts    | The same page in a browser and the desktop app, and how a call travels                                                    | [One page, two hosts](architecture/one-page-two-hosts.md)        |
| The tree and its items | Every entry a node of one tree rooted at Global; items as pointers filed under the nodes; the tree in the sidebar and one page per node | [The tree and its items](architecture/contexts-and-items.md)     |
| Collectors             | Plugins that find and refresh items in other apps; one generic one reads every connection that answers the item calls      | [Collectors](architecture/collectors.md)                         |
| Search                 | A per-device FTS5 and vector index                                                                                        | [The search index](architecture/the-search-index.md)             |
| Knowledge graph        | A drawing of the entries and their links; entities, joins and the entries' search documents                               | [The knowledge graph](architecture/the-knowledge-graph.md)       |
| Long term memory       | One store of typed, linked entries, with items kept outside it                                                            | [Long term memory](architecture/long-term-memory.md)             |
| Entries                | Typed entries of what CODEX knows, linked and referencing items                                                           | [Entries](architecture/entries.md)                               |
| Items for other apps   | CODEX answering the X-Tech item calls                                                                                     | [Items for other apps](architecture/items-for-other-apps.md)     |
| Declared configuration | Engines, collectors and MCP servers set by the machine's config                                                           | [Declared configuration](architecture/declared-configuration.md) |
| Hosts and layers       | How the server, daemon and page run one app; the rule on imports                                                          | [The hosts](architecture/the-hosts.md)                           |
| History                | Versions of the nodes with their links, places and filed items, of blueprints and of jobs                                  | [History](architecture/history.md)                               |
| The assistant          | Engines, runs, privacy, policy, tools, specialists, pane, blueprints, jobs, maintenance, Inbox, guidance, mood, curiosity | [The assistant](architecture/assistant.md)                   |

## Pages

### Hosts and data

- [One page, two hosts](architecture/one-page-two-hosts.md)
- [The tree and its items](architecture/contexts-and-items.md)
- [History](architecture/history.md)
- [The hosts](architecture/the-hosts.md)
- [Declared configuration](architecture/declared-configuration.md)

### Other apps and knowledge

- [Collectors](architecture/collectors.md)
- [The search index](architecture/the-search-index.md)
- [The knowledge graph](architecture/the-knowledge-graph.md)
- [Long term memory](architecture/long-term-memory.md)
- [Entries](architecture/entries.md)
- [Items for other apps](architecture/items-for-other-apps.md)
- [The Thunderbird add-on](architecture/the-thunderbird-add-on.md)

### The assistant

- [The assistant](architecture/assistant.md)
- [Engines](architecture/engines.md)
- [The SmartHarness engine](architecture/the-smartharness-engine.md)
- [Modes and the loop](architecture/modes.md)
- [The harness, step by step](architecture/harness-flow.md)
- [Conversations and runs](architecture/conversations-and-runs.md)
- [Rolling compaction](architecture/rolling-compaction.md)
- [Sources: privacy and trust](architecture/sources-privacy-and-trust.md)
- [Tools and the action policy](architecture/tools-and-the-action-policy.md)
- [Tool plugins](architecture/tool-plugins.md)
- [Specialists](architecture/specialists.md)
- [The pane](architecture/the-pane.md)
- [Blueprints](architecture/blueprints.md)
- [Jobs and background runs](architecture/jobs-and-background-runs.md)
- [Self-maintenance](architecture/self-maintenance.md)
- [The Inbox](architecture/the-inbox.md)
- [Guidance](architecture/guidance.md)
- [Mood](architecture/mood.md)
- [Curiosity](architecture/curiosity.md)
- [Still to come](architecture/still-to-come.md)
