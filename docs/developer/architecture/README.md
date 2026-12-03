# Architecture

CODEX is a personal assistant and personal knowledge base in one application, running on the user's own computer.
This folder describes what runs today, alongside two decided design specs marked as not yet built
([Modes and the loop](modes.md) and [The harness, step by step](harness-flow.md)).

## What it does

- **Remembers.** Everything CODEX knows is a node of one tree of ever more specific subjects, such as Career ›
  University degree › Semester 4 › JavaScript class: notes, guidance, the people and things the user's items are
  about, its jobs. Nodes have types, attributes and links, and nest without limit.
- **Knows where things are.** Tasks, notes, files, mail and links stay in the apps that keep them. CODEX files a
  pointer to each under the nodes it belongs to, keeps it fresh, indexes it for search by words and meaning, and reads
  or changes it through its app when it acts.
- **Talks and acts.** The assistant answers conversations about whatever is open. Its own harness plans, acts, checks
  and repeats under any engine, local or hosted, and does in code what a small local model does badly, so a model
  that fits a 4 GB GPU can do real work.
- **Works in the background.** With nobody present it tends its memory, refreshes and indexes items, runs the jobs the
  user set, and gathers what needs the user's attention in one Inbox.
- **Asks before it acts.** Every change has a level the user sets: never, propose and wait, apply while the user is
  present, or apply in the background. A source is marked for whether its content may go to a hosted engine, and a
  run that has read outside content can only propose.

![The big picture](../diagrams/big-picture.png)

## How it runs

The same page runs in a browser against the CODEX server and in the desktop window against a local daemon. The server
and the daemon run the same store, a database built from features and offered over REST, OpenAPI and MCP, so other
programs and apps can use CODEX too. Every device keeps a full copy and syncs with its paired peers; only the search
index stays per device.

## Start here

- [Components](components.md): the hosts, the store's features, the plugins and what CODEX talks to.
- [Behavior](flow.md): how a call, a collection pass, a reply and a background job run.
- [Architecture reference](overview.md): tables of hosts, layers, feature map, plugin contracts and source layout.

The goal in full is in [the goal](../goals/README.md), where CODEX is going in [the roadmap](../roadmap/README.md),
and the rules for changing code in [`CLAUDE.md`](../../../CLAUDE.md).

## Detailed pages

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

### The assistant (built today)

- [The assistant](assistant.md)
- [Engines](engines.md)
- [The SmartHarness engine](the-smartharness-engine.md)
- [Conversations and runs](conversations-and-runs.md)
- [Rolling compaction](rolling-compaction.md)
- [Sources: privacy and trust](sources-privacy-and-trust.md)
- [Tools and the action policy](tools-and-the-action-policy.md)
- [Tool plugins](tool-plugins.md)
- [Specialists](specialists.md)
- [Plans](plans.md) *(one-shot plan-first, step-at-a-time working-memory harness, and working memory)*
- [The pane](the-pane.md)
- [Blueprints](blueprints.md)
- [Jobs and background runs](jobs-and-background-runs.md)
- [Self-maintenance](self-maintenance.md)
- [The Inbox](the-inbox.md)
- [Guidance](guidance.md)
- [Mood](mood.md)
- [Curiosity](curiosity.md)

### Decided designs (not yet built)

- [Modes and the loop](modes.md)
- [The harness, step by step](harness-flow.md)
