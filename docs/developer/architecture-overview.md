---
title: Architecture overview
sidebar:
  order: 1
---

A high-level map of CODEX for people who build, host, extend or contribute to it: its parts, its features and what it
talks to. It points into the detailed docs rather than repeating them:
[`1-architecture.md`](../1-architecture.md) describes each part in depth,
[`1-architecture-diagram.md`](../1-architecture-diagram.md) draws the modules, and
[`4-merge-with-x-context.md`](../4-merge-with-x-context.md) says where the work is going. For using the app, see the
[user overview](../user/overview.md).

## What CODEX is

CODEX gathers tasks, notes, files, emails and links from other apps into **contexts** (a project or an area of life),
keeping only **pointers** to them, and builds a personal assistant on top: conversations, an action policy, blueprints,
background jobs, a knowledge graph and an Inbox of what waits for a decision. It is a TypeScript app on
[X-App](https://github.com/x-tech-laboratories/X-App)'s base app, styled with Halon, and follows the X-Tech
Application Standard.

Two rules shape everything else:

- **Pointers, not copies.** An item is a row saying what its collector last saw (title, snippet, where it opens, a
  state). CODEX never owns another app's content. What it derives from items (the search index, embeddings, graph
  links) can be thrown away and rebuilt.
- **The assistant proposes; the user decides.** Every change an engine asks for goes through the action policy, and
  text from outside makes changes wait for approval.

## The big picture

```mermaid
flowchart TB
  subgraph Clients["Ways in"]
    Browser["Browser"]
    Window["Desktop window<br/>(Electron)"]
    Programs["Other programs<br/>REST · OpenAPI · MCP · item calls"]
    TB["X-Mail Thunderbird add-on"]
  end

  subgraph Hosts["Hosts (X-App base app, one define_app)"]
    Server["Web server<br/>src/server"]
    Daemon["Desktop daemon<br/>src/daemon"]
  end

  subgraph Core["CODEX store (src/shared)"]
    Data["Contexts · items · History"]
    Knowledge["Search index · knowledge graph · guidance"]
    Assistant["Conversations · engines · action policy<br/>blueprints · jobs · maintenance · Inbox<br/>mood · interests"]
    PluginHost["Plugin host<br/>collectors · engines · embedders · tools · MCP"]
  end

  subgraph Outside["Outside world"]
    Apps["Apps read by collectors<br/>X-Tasks · Trilium · Files · Firefox · any X-app"]
    Models["Model endpoints<br/>Anthropic · OpenAI-compatible · SmartHarness"]
    Embed["Embedding endpoint"]
    MCPS["MCP servers · Web (SearXNG, public pages)"]
  end

  Peers[("Paired devices and server<br/>X-App sync_peer")]

  Browser --> Server
  Window --> Daemon
  Programs --> Server
  Programs --> Daemon
  TB --> Server
  Server --> Core
  Daemon --> Core
  PluginHost --> Apps
  PluginHost --> Models
  PluginHost --> Embed
  PluginHost --> MCPS
  Server <-.-> Peers
  Daemon <-.-> Peers
```

## Hosts and runtime

The same React page (`src/web`) runs in a browser and in the desktop window. `src/app.ts` hands X-App's base app the
definition in `src/shared/store.ts` (`define_app`), and the base app runs it on every host: it opens the SQLite
database, backs it up before an upgrade, runs migrations, syncs with paired peers and serves every store call.

| Host | Entry | Data | How the page reaches it |
| ---- | ----- | ---- | ----------------------- |
| Web server | `src/server/main.ts` | the SQLite file named in `CODEX_CONFIG` | `POST /api/call/<method>` |
| Desktop daemon | `src/daemon/main.ts` | `codex.db` in the profile folder | IPC to `src/main`, then HTTP over `$XDG_RUNTIME_DIR/codex/daemon.sock` |
| Desktop window | `src/main/` | none; window, tray, login entry only | — |

Beside the store, both the server and the daemon run `codex_services` (`src/server/services.ts`): the collectors, the
declared configuration, the search index, maintenance, the assistant and its jobs, and desktop notices. Code in the
store reaches what only a host has through one registry, `src/shared/host.ts` (`use_host`, `host_part`).

Devices and the server are **peers**: each keeps a full copy and syncs with the ones it is paired with. Only the
search index stays per device. One device, chosen in Settings, does the background work.

## The store: features in layers

Every feature lives in `src/shared/<feature>/` (store, schema, migrations, types) with its views in
`src/web/<feature>/`. `src/shared/store.ts` only lists them. Features sit in five layers, and a feature imports code
only from its own layer and those below (`tests/shared/layers.test.ts` enforces it):

| Layer | Features | Role |
| ----- | -------- | ---- |
| 5 | `maintenance`, `inbox`, `items` | gather from everything below |
| 4 | `policy`, `conversations`, `mood`, `jobs`, `tools`, `graph`, `history` | the assistant and what it changes |
| 3 | `privacy`, `search`, `blueprints`, `interests`, `mcp`, `sources`, `guidance` | what is read and found |
| 2 | `contexts`, `declared`, `collectors`, `embedders`, `engines` | the data and the plugin contracts |
| 1 | `prompts` | every text written for a model, in `prompts.json` |

### Feature map

| Area | Feature folder | What it does |
| ---- | -------------- | ------------ |
| **Data** | `contexts/` | The context tree (rooted at **Global**, id `global`), items as pointers, memberships with notes, feeds, card layouts |
| | `history/` | A version of every context, entity and link after each write; restore and undelete |
| | `items/` | Answers the X-Tech item calls so other apps can read CODEX's contexts, conversations and entities |
| | `declared/` | Reads a machine's `declared.json` (engines, embedder, collectors, MCP servers; secrets as file paths) |
| **Knowledge** | `search/` | A separate SQLite index (FTS5 words + embedding vectors), never synced, safe to delete |
| | `graph/` | Entities and typed, time-bounded links; made by rules, similarity, the assistant or the user; proposals wait |
| | `guidance/` | One place for Global and context notes, linking rules, plugin guidance and blueprints |
| **Assistant** | `conversations/` | Conversations (items of kind `conversation`), messages, runs, context fitting, specialists |
| | `engines/` | The engine contract: `engine.run` returning an event stream |
| | `policy/` | Four levels per change (never, ask, allowed while present, allowed in background), proposals, undo |
| | `privacy/` | Per-source marks (*may be sent to a hosted engine*, *trusted content*), screening, the hosted-send log |
| | `blueprints/` | Workflows the user teaches, recalled by words and meaning when a message matches |
| | `jobs/` | The assistant's scheduled runs with budgets, each a conversation with nobody present |
| | `maintenance/` | Built-in background jobs: refresh, index, embed, rule links, similarity, tidy, suggest links, research, digest |
| | `inbox/` | Everything that waits for the user, in one list |
| | `mood/` | The face's mood, fading hourly; never an input to policy or privacy |
| | `interests/` | The assistant's own web-research topics and findings, kept away from private data |
| **Plugins** | `collectors/` | The collector contract and host; bundled collectors (X-Tasks, Trilium, links, email) |
| | `sources/` | One collector per app answering the item calls |
| | `embedders/` | The embedder contract |
| | `tools/`, `mcp/` | Tool plugins and the MCP-server connector, with per-tool levels and marks |

## Plugins

Collectors, engines, embedders and tool plugins are all X-App plugins. Bundled ones ship in the app; a user's own sit in
the plugins folder (`plugins_folder` on the server, `plugins/` in the desktop profile) and run unsandboxed.

| Kind | Contract | Bundled | Node-only code |
| ---- | -------- | ------- | -------------- |
| Collector | `src/shared/collectors/collector.ts` — search, resolve, read, content, feeds | X-Tasks, Trilium, Web links, Email, Files, Firefox bookmarks, apps answering item calls, plus CODEX's own conversations, blueprints and findings | `src/server/collectors/` (Files, bookmarks) |
| Engine | `src/shared/engines/engine.ts` | Anthropic, OpenAI-compatible, SmartHarness (experimental) | `src/server/engines/` |
| Embedder | `src/shared/embedders/embedder.ts` | OpenAI-compatible embeddings | `src/server/embedders/` |
| Tool plugin | `tools`: name, description, schema, `changes`, `sends_outside`, `call()` | Web (`web_fetch`, `web_search`), MCP servers | `src/server/tools/` |

## How a reply runs

```mermaid
sequenceDiagram
  participant U as User (pane)
  participant C as conversations
  participant G as guidance + blueprints
  participant P as privacy
  participant E as engine
  participant T as tools / store calls
  participant Po as policy
  participant I as Inbox

  U->>C: send_message
  C->>G: instructions, matching blueprints
  C->>P: screen sources for this engine
  C->>E: run (fitted to context size)
  loop each tool call
    E->>T: read call (runs at once)
    T-->>P: fence outside text, mark run as tainted
    E->>Po: change call
    alt level allows and run not tainted
      Po->>T: run change (undoable via History)
    else
      Po->>I: proposal card waits
    end
  end
  E-->>U: streamed reply, thinking, tool rows
```

Key points: an engine never touches the store directly; every tool call goes back through the run. Results from a
source not marked for hosted engines are withheld from hosted ones. Once a run has read outside text, every change it
asks for waits, whatever its level. With many tools, the run offers a core set or hands each plugin to a
**specialist** (`ask_<plugin>`) to fit small local models.

## Integrations

| Direction | Integration | How |
| --------- | ----------- | --- |
| CODEX reads | X-Tasks | Bundled collector over its API; follows tags and tasks with subtasks |
| | Trilium | Bundled collector over ETAPI |
| | Any X-app | The item calls (`list_item_kinds`, `search_items`, `get_items`, `list_item_changes`, `get_item_texts`) with a read-only token |
| | Files, Firefox bookmarks | Local disk; a copy of `places.sqlite` on the desktop |
| | Email | Pushed in by the X-Mail Thunderbird add-on, keyed by Message-ID |
| CODEX calls | Anthropic, OpenAI-compatible (Ollama, llama.cpp), SmartHarness | Engines; API keys from a command or a declared file, never stored |
| | Embedding endpoint | OpenAI-compatible embeddings for search, graph similarity and blueprint recall |
| | MCP servers (stdio or streamable HTTP) | Tool plugins, per-tool action levels and marks |
| | SearXNG, public web | The Web tool plugin, with SSRF guards on every hop |
| Others call CODEX | REST, OpenAPI | `POST /api/call/<method>`, `GET /api/openapi.json`, bearer tokens |
| | MCP | `/api/mcp` on the server; `http://127.0.0.1:3922/mcp` from the desktop daemon |
| | Item calls | Other X-apps read contexts, conversations and entities |
| | `codex://` links | The desktop app opens contexts, conversations and entities |
| Ops | NixOS | `services.codex` (server), `programs.codex` (desktop and declared config), built by X-App's Nix lib from `nix/` |
| | Sync, backups, accounts | X-App base app: paired peers, daily backups (last 14), passwords, 2FA, tokens |

Settings, marks, engines, plugins, MCP servers and backups restore are **page-only**: tokens and MCP clients can read
them (keys hidden) but never change them, and changes they propose wait for the user.

## Source layout

```
src/
  app.ts       hands shared/store.ts to X-App's base app
  shared/      the store: one folder per feature, host.ts, settings.ts, store.ts
  web/         the React page, one folder per feature
  server/      server entry, codex_services, Node-only collectors, engines, embedders, tools
  daemon/      desktop daemon entry
  main/        Electron window and tray
  preload/     X-App's preload
tests/         mirrors src/
nix/           app.nix, flake, NixOS module
legacy/        the pre-merge assistant, not built; port from it, do not revive
```

## Where to go next

- Building and running: the **Running it** section of the [README](../../README.md).
- Rules for changing code: [`CLAUDE.md`](../../CLAUDE.md).
- Each part in depth: [`1-architecture.md`](../1-architecture.md).
- Open questions and plans: [`2-open-questions-and-approaches.md`](../2-open-questions-and-approaches.md),
  [`3-roadmap.md`](../3-roadmap.md), [`4-merge-with-x-context.md`](../4-merge-with-x-context.md).
