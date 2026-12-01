# CODEX: modules and how they interact

Drawn from `docs/developer/architecture/README.md` and `src/` as of 2026-11-28, after CODEX moved onto X-App's base app.

## 1. Hosts and the store

![Hosts and the store: the React page, the desktop app, the web server and the shared store](../diagrams/hosts-and-store.png)

## 2. Inside the store (src/shared)

![Inside the store: contexts and items, knowledge, the assistant and the plugin host](../diagrams/inside-the-store.png)

## 3. The outside world

![The outside world: apps CODEX reads, model endpoints and programs calling CODEX](../diagrams/outside-world.png)

**What the three pictures show**

1. One React page runs on two hosts, both started by X-App's base app from the one app definition. In a browser it
   calls the server over `POST api/call/<method>`. In the desktop app it goes through IPC to Electron's main process,
   then over HTTP to the daemon's socket. The server and the daemon run the same CODEX services around the SQLite
   store and keep their devices alike through `sync_peer`. The search index is a separate SQLite file that can be
   rebuilt at any time, and is never synced.
2. Conversations, blueprints and findings are all items in contexts, so History, search and the graph handle them the
   way they handle a task or a note. An engine never touches the store directly. Every tool call goes back through the
   conversation run, which screens results by source mark and sends any change through the action policy. Anything
   that waits for a decision ends up in the Inbox.
3. Collectors only read other apps and keep pointers to their items. Engines and embedders send text to a hosted
   endpoint only from sources marked for it. Outside programs reach CODEX through REST, MCP or the item calls, and
   none of them can make a page-only call.
