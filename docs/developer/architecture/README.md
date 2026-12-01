# How CODEX is put together

This doc describes what runs today. CODEX runs on X-Context's code, which merged into it on 2026-11-26
([doc 4](../decisions/merge-with-x-context.md)). X-Context was a separate application, and its repository no longer exists.

- [Its diagrams](diagrams.md) draw the modules.
- The [developer overview](overview.md) is the short version of this page.
- The pre-merge assistant's design is in [`done/assistant-architecture.md`](../done/assistant-architecture.md). Its code is in `legacy/`, where nothing
  builds it.

## At a glance

![How CODEX is put together: At a glance](../diagrams/architecture/architecture-1.png)

| Part                   | What it holds                                                                                                             | Section                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| One page, two hosts    | The same page in a browser and the desktop app, and how a call travels                                                    | [One page, two hosts](one-page-two-hosts.md)        |
| The tree and its items | Every entry a node of one tree rooted at Global; items as pointers filed under the nodes; the tree in the sidebar and one page per node | [The tree and its items](contexts-and-items.md)     |
| Collectors             | Plugins that find and refresh items in other apps; one generic one reads every connection that answers the item calls      | [Collectors](collectors.md)                         |
| Search                 | A per-device FTS5 and vector index                                                                                        | [The search index](the-search-index.md)             |
| Knowledge graph        | A drawing of the entries and their links; entities, joins and the entries' search documents                               | [The knowledge graph](the-knowledge-graph.md)       |
| Long term memory       | One store of typed, linked entries, with items kept outside it                                                            | [Long term memory](long-term-memory.md)             |
| Entries                | Typed entries of what CODEX knows, linked and referencing items                                                           | [Entries](entries.md)                               |
| Items for other apps   | CODEX answering the X-Tech item calls                                                                                     | [Items for other apps](items-for-other-apps.md)     |
| Declared configuration | Engines, collectors and MCP servers set by the machine's config                                                           | [Declared configuration](declared-configuration.md) |
| Hosts and layers       | How the server, daemon and page run one app; the rule on imports                                                          | [The hosts](the-hosts.md)                           |
| History                | Versions of the nodes with their links, places and filed items, of blueprints and of jobs                                  | [History](history.md)                               |
| The assistant          | Engines, runs, privacy, policy, tools, specialists, pane, blueprints, jobs, maintenance, Inbox, guidance, mood, curiosity | [The assistant](assistant.md)                   |

## Pages

### Hosts and data

- [One page, two hosts](one-page-two-hosts.md)
- [The tree and its items](contexts-and-items.md)
- [History](history.md)
- [The hosts](the-hosts.md)
- [Declared configuration](declared-configuration.md)

### Other apps and knowledge

- [Collectors](collectors.md)
- [The search index](the-search-index.md)
- [The knowledge graph](the-knowledge-graph.md)
- [Long term memory](long-term-memory.md)
- [Entries](entries.md)
- [Items for other apps](items-for-other-apps.md)
- [The Thunderbird add-on](the-thunderbird-add-on.md)

### The assistant

- [The assistant](assistant.md)
- [Engines](engines.md)
- [The SmartHarness engine](the-smartharness-engine.md)
- [Modes and the loop](modes.md)
- [The harness, step by step](harness-flow.md)
- [Conversations and runs](conversations-and-runs.md)
- [Rolling compaction](rolling-compaction.md)
- [Sources: privacy and trust](sources-privacy-and-trust.md)
- [Tools and the action policy](tools-and-the-action-policy.md)
- [Tool plugins](tool-plugins.md)
- [Specialists](specialists.md)
- [The pane](the-pane.md)
- [Blueprints](blueprints.md)
- [Jobs and background runs](jobs-and-background-runs.md)
- [Self-maintenance](self-maintenance.md)
- [The Inbox](the-inbox.md)
- [Guidance](guidance.md)
- [Mood](mood.md)
- [Curiosity](curiosity.md)
- [Still to come](still-to-come.md)
