---
title: Architecture reference
sidebar:
  order: 1
---

The tables no other page holds: the hosts, the layers and features of the store, the plugin contracts, what CODEX
talks to, and the source layout. [How CODEX is put together](README.md) is the entry page and links every part's own
page; [the goal](../goals/README.md) says what CODEX is for; [the harness flow](harness-flow.md) draws how a reply
runs. For using the app, see the [user overview](../../user/overview.md).

The four drawings on this page were made on 2026-11-28, before the tree of nodes: where one says "contexts", read
nodes.

## The big picture

![The big picture: ways in, the hosts, the CODEX store and the outside world](../diagrams/big-picture.png)

## Hosts and runtime

The same React page (`src/web`) runs in a browser and in the desktop window. `src/app.tsx` defines CODEX as one object
(`define_app`), with its features from `src/shared/store.ts`, and X-App's base app runs it on every host: it opens the SQLite
database, backs it up before an upgrade, runs migrations, syncs with paired peers and serves every store call.

X-App writes each host's entry from `src/app.tsx` at every build.

| Host | Entry | Data | How the page reaches it |
| ---- | ----- | ---- | ----------------------- |
| Web server | `out/entries/server.js` | the SQLite file named in `CODEX_CONFIG` | `POST /api/call/<method>` |
| Desktop daemon | `out/entries/daemon.js` | `codex.db` in the profile folder | IPC to the window's process, then HTTP over `$XDG_RUNTIME_DIR/codex/daemon.sock` |
| Desktop window | `out/entries/window.js` | none; window, tray, login entry only | — |

Beside the store, both the server and the daemon run `codex_services` (`src/server/services.ts`): the collectors, the
declared configuration, the search index, maintenance, the assistant and its jobs, and desktop notices. Code in the
store reaches what only a host has through one registry, `src/shared/host.ts` (`use_host`, `host_part`).

![Hosts and the store: the React page, the desktop app, the web server and the shared store](../diagrams/hosts-and-store.png)

Devices and the server are **peers**: each keeps a full copy and syncs with the ones it is linked with, over js-libp2p
on port 27771 (TCP and UDP; `ports.sync` in `src/app.tsx`, `sync_port` in `app.json`). Only the
search index stays per device. One device, chosen in Settings, does the background work.

## The store: features in layers

Every feature lives in `src/shared/<feature>/` (store, schema, migrations, types) with its views in
`src/web/<feature>/`. `src/shared/store.ts` only lists them. Features sit in seven layers, and a feature imports code
and database tables (`schema.ts`) only from its own layer and those below (`tests/shared/layers.test.ts` enforces it;
only `model.ts` and `manifests.ts` are shared across layers):

| Layer | Features | Role |
| ----- | -------- | ---- |
| 7 | `maintenance` | built-in background upkeep across the store |
| 6 | `tools`, `graph`, `inbox`, `items` | views, graph reading, tool settings, Inbox and X-Tech item calls |
| 5 | `policy`, `conversations`, `jobs` | the assistant runtime, action policy and scheduled jobs |
| 4 | `history`, `mood` | version history and assistant mood |
| 3 | `privacy`, `search`, `blueprints`, `interests`, `mcp`, `sources`, `guidance` | what is screened, indexed and recalled |
| 2 | `contexts`, `entries`, `declared`, `collectors`, `embedders`, `engines` | the core data and plugin contracts |
| 1 | `prompts` | every text written for a model, in `prompts.json` |

![Inside the store: contexts and items, knowledge, the assistant and the plugin host](../diagrams/inside-the-store.png)

### Feature map

| Area | Feature folder | What it does |
| ---- | -------------- | ------------ |
| **Data** | `entries/` | Long term memory: typed entries (`note`, `entity`, `guidance` and more), each a node of one tree rooted at **Global** (id `global`), with attributes and links |
| | `contexts/` | The tree's places and its items: a node's parents, items as pointers filed under nodes with a line each, feeds, card layouts, and the calls that walk, move and merge nodes |
| | `history/` | A version of the nodes with their links, places and filed items, of blueprints and of jobs after each write; restore and undelete |
| | `items/` | Answers the X-Tech item calls so other apps can read CODEX's nodes (as kind `context`), conversations and entities |
| | `declared/` | Reads a machine's `declared.json` (engines, embedder, collectors, MCP servers; secrets as file paths) |
| **Knowledge** | `search/` | A separate SQLite index (FTS5 words + embedding vectors), never synced, safe to delete |
| | `graph/` | The entity type, joining entities, and the entries and their links read for drawing; writes are entries calls |
| | `guidance/` | Entries of type `guidance` (an instruction or a convention) that apply at a node and beneath, and the Guidance page that edits them in one place |
| **Assistant** | `conversations/` | Conversations (items of kind `conversation`), messages, runs, fitting the window, specialists, plans |
| | `engines/` | The engine contract: `engine.run` returning an event stream |
| | `policy/` | Four levels per change (never, ask, allowed while present, allowed in background), proposals, undo |
| | `privacy/` | Per-source marks (*may be sent to a hosted engine*, *trusted content*), screening, the hosted-send log |
| | `blueprints/` | Workflows the user teaches, recalled by words and meaning when a message matches |
| | `jobs/` | The assistant's scheduled runs with budgets, each a conversation with nobody present |
| | `maintenance/` | Built-in background jobs: refresh, index, embed, the reference and restatement checks, tidy, research, digest |
| | `inbox/` | Everything that waits for the user, in one list |
| | `mood/` | The face's mood, fading hourly; never an input to policy or privacy |
| | `interests/` | The assistant's own web-research topics and findings, kept away from private data |
| **Plugins** | `collectors/` | The collector contract and host; bundled collectors (X-Tasks, Trilium, links, email) |
| | `sources/` | One collector per connection answering the item calls, read as MCP tools or, for an app listing its calls behind `search_tools`, through `run_read_tool` |
| | `embedders/` | The embedder contract |
| | `tools/`, `mcp/` | Tool plugins and the connections (one MCP server per app) with their connector, per-tool levels and marks |

## Plugins

Collectors, engines, embedders and tool plugins are all X-App plugins. Bundled ones ship in the app; a user's own sit in
the plugins folder (`plugins_folder` on the server, `plugins/` in the desktop profile) and run unsandboxed.

| Kind | Contract | Bundled | Node-only code |
| ---- | -------- | ------- | -------------- |
| Collector | `src/shared/collectors/collector.ts` — search, resolve, read, content, feeds | X-Tasks, Trilium, Web links, Email, Files, Firefox bookmarks, connections' items, plus CODEX's own conversations, blueprints and findings | `src/server/collectors/` (Files, bookmarks) |
| Engine | `src/shared/engines/engine.ts` | Anthropic, OpenAI-compatible, SmartHarness (experimental) | `src/server/engines/` |
| Embedder | `src/shared/embedders/embedder.ts` | OpenAI-compatible embeddings | `src/server/embedders/` |
| Tool plugin | `tools`: name, description, schema, `changes`, `sends_outside`, `call()` | Web (`web_fetch`, `web_search`), connections | `src/server/tools/` |

## Integrations

![The outside world: apps CODEX reads, model endpoints and programs calling CODEX](../diagrams/outside-world.png)

| Direction | Integration | How |
| --------- | ----------- | --- |
| CODEX reads | X-Tasks | Bundled collector over its API; follows tags and tasks with subtasks |
| | Trilium | Bundled collector over ETAPI |
| | Any X-app | A connection to its MCP server: the item calls (`list_item_kinds`, `search_items`, `get_items`, `list_item_changes`, `get_item_texts`) as tools for its items, its other tools for the assistant |
| | Files, Firefox bookmarks | Local disk; a copy of `places.sqlite` on the desktop |
| | Email | Pushed in by the X-Mail Thunderbird add-on, keyed by Message-ID |
| CODEX calls | Anthropic, OpenAI-compatible (Ollama, llama.cpp), SmartHarness | Engines; API keys from a command or a declared file, never stored |
| | Embedding endpoint | OpenAI-compatible embeddings for search and blueprint recall |
| | Connections: MCP servers (stdio or streamable HTTP) | Tool plugins, per-tool action levels and marks; items when they answer the item calls |
| | SearXNG, public web | The Web tool plugin, with SSRF guards on every hop |
| Others call CODEX | REST, OpenAPI | `POST /api/call/<method>`, `GET /api/openapi.json`, bearer tokens |
| | MCP | `/api/mcp` on the server; `http://127.0.0.1:3922/mcp` from the desktop daemon |
| | Item calls | Other X-apps read nodes, conversations and entities |
| | `codex://` links | The desktop app opens nodes, conversations and entities |
| Ops | NixOS | `services.codex` (server), `programs.codex` (desktop and declared config), built by X-App's Nix lib from `nix/` |
| | Sync, backups, accounts | X-App base app: linked peers over js-libp2p, daily backups (last 14), one owner's password, 2FA, tokens |

Settings, marks, engines, plugins, connections and backups restore are **page-only**: tokens and MCP clients can read
them (keys hidden) but never change them, and changes they propose wait for the user.

## Source layout

```
src/
  app.tsx      CODEX as one define_app object
  shared/      the store: one folder per feature, host.ts, settings.ts, store.ts
  web/         the React page, one folder per feature, and views.tsx
  server/      codex_services, the declared configuration, Node-only collectors, engines, embedders, tools
  main/        the tray's rows
  dev/         sample data
tests/         mirrors src/
nix/           flake, NixOS module
legacy/        the pre-merge assistant, not built; port from it, do not revive
```

## Where to go next

- Building and running: the **Running it** section of the [README](../../../README.md).
- Rules for changing code: [`CLAUDE.md`](../../../CLAUDE.md).
- Each part in depth: [How CODEX is put together](README.md).
- What is open and what is next: [the open questions](../open-questions/README.md) and [the roadmap](../roadmap/README.md).
- What was decided: [the decisions](../decisions/).
