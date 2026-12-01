# Architecture

CODEX is a personal assistant and personal knowledge base in one application, running on the user's own computer.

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

## Pages

- [Components](components.md): the hosts, the store's features, the plugins and what CODEX talks to.
- [Behavior](flow.md): how a call, a collection pass, a reply and a background job run.
- [Data](data.md): the tree, items, conversations, History, the search index and what syncs.

The goal in full is in [the goal](../goals/README.md), where CODEX is going in [the roadmap](../roadmap/README.md),
and the rules for changing code in [`CLAUDE.md`](../../../CLAUDE.md).
