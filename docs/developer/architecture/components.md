# Components

[Architecture](README.md)

![Hosts and the store](../diagrams/hosts-and-store.png)

## Hosts

| Host | What it is |
| ---- | ---------- |
| Page | The React interface, the same in a browser and in the desktop window. It holds no data. |
| Server | Runs the store and the background services for browsers and for programs over the network. |
| Desktop daemon | Runs the store and the background services on the user's computer, for the desktop window and local programs. |
| Desktop window | Electron's window, tray and login entry; it only shows the page. |

X-App's base app runs the store on every host: it opens the database, migrates and backs it up, syncs with paired
peers and serves every store call. The server and the daemon are peers with a full copy each. One device, chosen in
Settings, does the background work.

## The store

The store is built from features, each owning its data and its calls. Features sit in seven layers and import code and
tables (`schema.ts`) only from their own layer and those below.

| Layer | Features | Role |
| ----- | -------- | ---- |
| Maintenance | maintenance | built-in background upkeep across the store |
| Views & integrations | tools, graph, Inbox, item calls for other apps | tool settings, graph reading, Inbox and X-Tech item calls |
| Assistant core | policy, conversations, jobs | the assistant runtime, action policy and scheduled jobs |
| History & mood | History, mood | version history and assistant mood |
| Reading | privacy, search, blueprints, guidance, interests, sources, MCP connections | what is screened, indexed and recalled |
| Data and plugins | the tree, entries, collectors, engines, embedders, declared configuration | the core data and plugin contracts |
| Base | prompts | every text written for a model |

## The assistant

- **Conversations and runs.** A conversation is an item filed under a node. A message starts a run that streams its
  reply to every open page.
- **Harness.** CODEX's own loop around the model: the model writes a plan of steps, the harness checks it, makes
  every call, holds the values and verifies the results. Working memory holds the run's tasks, notes and decisions;
  long conversations fold their oldest turns into a summary. The three modes (background, open conversation, action)
  share this loop.
- **Specialists.** The main assistant sees one `ask_` tool per app or part of CODEX; each runs the engine afresh with
  only that part's tools, so a small model never reads every tool at once.
- **Action policy.** Reads run at once; every change has a level per call, starting at ask first, and every change can
  be undone.
- **Privacy.** Each source is marked for whether a hosted engine may see it and whether its text is trusted. A run
  screens what it reads; a run that has read untrusted text can only propose.
- **Blueprints.** Workflows the user teaches, recalled when a message matches.
- **Guidance.** The user's instructions and conventions, applying at a node and beneath it.
- **Jobs and maintenance.** Scheduled runs with budgets and nobody present, beside CODEX's built-in upkeep: refresh,
  index, embed, check references, tidy, research, digest.
- **Inbox.** Everything waiting on the user (proposals, findings, notices) in one list.
- **Mood and interests.** A face whose mood fades over time and never affects decisions, and topics the assistant
  researches on the public web, away from the user's data.
- **Pane.** The conversations of the open node, with their replies, tool calls and proposal cards.

## Plugins

Plugins are X-App plugins: bundled ones ship with CODEX; the user's own sit in the plugins folder.

| Kind | What it does | Bundled |
| ---- | ------------ | ------- |
| Collector | Finds items in an app and reports what became of them | X-Tasks, Trilium, web links, email, files, Firefox bookmarks, any app answering the item calls, CODEX's own conversations |
| Engine | Turns a conversation and tools into a streamed reply; never touches the store | Anthropic, OpenAI-compatible, SmartHarness |
| Embedder | Turns text into vectors for search by meaning | OpenAI-compatible embeddings |
| Tool plugin | Gives the assistant tools beyond CODEX's own calls | Web fetch and search, MCP connections |

## What CODEX talks to

![The outside world](../diagrams/outside-world.png)

| Direction | With |
| --------- | ---- |
| Reads | X-Tasks, Trilium, files, Firefox bookmarks, any X-app over MCP; email pushed in by X-Mail's Thunderbird add-on |
| Calls | Model endpoints (Anthropic, OpenAI-compatible, SmartHarness), an embedding endpoint, MCP servers, SearXNG and the public web |
| Is called by | Programs over REST, OpenAPI and MCP; other X-apps through the item calls; `codex://` links |
| Is set up by | NixOS, through the machine's declared configuration: engines, embedder, collectors and MCP servers, with secrets as file paths |
