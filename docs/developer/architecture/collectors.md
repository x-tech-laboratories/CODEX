# Collectors

[How CODEX is put together](../architecture.md)

A collector is a plugin that finds items in one app and later says what became of them. CODEX keeps only what the
collector says about each item; an item's full content is read on demand and never stored.

Most apps need no collector of their own. An app is connected once, as a **connection**: its MCP server
(see [Tool plugins](tool-plugins.md#connections)). When that server's tools include the Application Standard's item
calls, as every X-app's do, one generic collector reads its items through them, and its other tools go to the
assistant (see [Connections' items](#connections-items)). Bespoke collectors remain only for apps that do not answer the
item calls: Files, Firefox bookmarks, Trilium, email, web links, X-Tasks (below) and CODEX's own conversations.

**Code:** `src/shared/collectors/` (`collector.ts`, `host.ts`, `bundled.ts`), `src/server/collectors/`,
`src/shared/conversations/collector.ts`, `src/shared/sources/`, `src/web/plugins/plugins.tsx`,
`src/web/mcp/McpServers.tsx`

![Collectors](../../diagrams/architecture/collectors-1.png)

## The collector contract

A collector is an X-App plugin providing a `collector` (`src/shared/collectors/collector.ts`).

| Member          | What it does                                                                                                                                       |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search`      | Finds items in its app                                                                                                                             |
| `resolve`     | Says what became of the items kept                                                                                                                 |
| `read`        | Gives one item's whole current content and attributes (`ReadItem`: `content` and `attributes`, each a label, relation or tag with its value) |
| `manual`      | Takes an item typed in by hand                                                                                                                     |
| `pushed_from` | Says how items reach it from elsewhere                                                                                                             |
| `content`     | Gives items' text, for the local search index alone                                                                                                |
| `feeds`       | Optional: groups in its app a context can follow (see [Feeds](#feeds))                                                                              |

What `read` gives goes to the run that asked, through `get_source_content`, and is never stored. That is the pointer
rule: the item keeps only what `resolve` says of it.

## What the bespoke collectors read

| Collector | `resolve`                                                                                                                                                                   | `read`                                                                                                                                                 |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| X-Tasks   | —                                                                                                                                                                            | A task's full notes as content; its tags by path (such as `Home/Garden`) as `tag` attributes; its due date, parent id and parent title in `detail` |
| Trilium   | The note's labels and relations from ETAPI's note object (`attributes`), put in `detail.attributes` as Trilium writes them (`#todo #priority=high ~template=<note id>`) | Each label and relation as an attribute, a relation's value being the note it points to, beside a text note's words or a code note's text                |

## Where plugins live and run

| Plugin                         | File                                   | Why there                                                                                         |
| ------------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------------------- |
| X-Tasks, Trilium, links, email | `src/shared/collectors/bundled.ts`   | Network only                                                                                      |
| Connections' items (`codex.items`) | `src/shared/sources/collector.ts` | Reaches each connection through the store's MCP connector                                     |
| Files                          | `src/server/collectors/files.ts`     | Needs `node:fs`                                                                                 |
| Firefox bookmarks              | `src/server/collectors/bookmarks.ts` | Reads a copy of a Firefox profile's `places.sqlite` through X-App's `agent/firefox_bookmarks` |

- The server and the daemon hand the store every plugin at start with `load_collectors`, the plugins folder's
  included.
- Only the daemon adds the desktop plugins, Firefox bookmarks among them, since a server has no Firefox profile.
- The store's calls open a plugin host for each use (`src/shared/collectors/host.ts`). So turning a plugin on, or
  giving it a key, holds at once on every device.
- The page runs its own plugin host over the same records only to show each plugin's settings
  (`src/web/plugins/plugins.tsx`).

## CODEX's own collector

`codex.conversations` (`src/shared/conversations/collector.ts`) is CODEX's own collector.

- `open_plugin_host` adds it last, for the database it opens.
- It answers `resolve` for conversation items from the conversations themselves.
- It is never listed under Plugins, has no marks, and the Add dialog leaves it out.

## Plugin keys

- Plugin keys are kept in the synced `plugins` setting.
- `get_settings` hides them with X-App `hide_secrets`.
- `set_setting` puts the stored key back when the hidden one returns.
- So the page, the API and MCP never read a key.

## Feeds

A collector may also offer `feeds`: groups in its app a context can follow.

- `context_feeds` records what each context follows.
- Each membership's `via` names the feed that brought it, empty for one added by hand.

Before a refresh resolves items, it brings each followed feed in step:

1. New items join, with `via` set.
2. Items whose feed answered without them leave.
3. A feed that fails to answer takes nothing away.

Giving an item a note, or adding it by hand, clears its `via`, so it stays.

### Feed groups

A feed may name a `group` in its app, such as the X-Tasks filter group a tag is in.

| Call                             | What it does                                                                                                                 |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `add_contexts_from_feed_group` | Makes a context for the group, with one inside following each of its outer feeds, and records the group in `context_seeds` |
| `list_feed_group_news`         | Offers the group's feeds that no context inside it follows yet                                                               |

## Refreshing items

- The maintenance job "Refresh items" refreshes every item once `refresh_minutes` have passed.
- It runs on the device chosen for background work.
- It is looked at each minute on a clock of its own rather than at each tick (see
  [Self-maintenance](self-maintenance.md)).
- A refresh writes only the `items` table, which History does not watch.

## Connections' items

`src/shared/sources/` reads every connection whose listed tools include the four item calls (`list_item_kinds`,
`search_items`, `get_items`, `list_item_changes`), read-only, with no plugin of its own.

### Kinds

- Listing a connection's tools (adding it, changing how it is reached, Refresh, moving it here) also asks
  `list_item_kinds` when the four are listed, and keeps the answer on the connection as `kinds`, each with `has_text`
  when the app says so. A connection whose tools lack one of the four has no `kinds` and brings no items.
- A connection that lists the item calls but cannot answer `list_item_kinds` is not kept, and the page says why.

### The `codex.items` plugin

The bundled plugin `codex.items` (`collector.ts`) provides one collector per connection with `kinds` that is on and runs
on this device (a local command only on its own device).

- `open_plugin_host` adds it for the database it opens, beside the conversations' own.
- Each collector is `app.<id>`, the connection's id, so its items are `app.<id>:<the app's id>` and two apps cannot
  collide.
- Its label is the connection's name, and its kinds the app's.
- Its marks are `marked_alone`: kept under `codex.items/app.<id>` rather than its plugin's id (`mark_key_of` in
  `privacy/screen.ts`, which every screen uses), and `list_source_marks` lists each connection as an entry of its own.
  Every other collector keeps its plugin's marks.
- The connection's tools are linked to its source app, so the app's specialist is given both its read calls and its
  tools (`open_collector_sources` in `conversations/tools.ts`).

### How each collector member is answered

| Member    | Answered by                                                                                                                         |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `search`  | `search_items`, at most 30                                                                                                          |
| `resolve` | `list_item_changes` from a cursor (below)                                                                                           |
| `read`    | `get_items`, and `get_item_texts` for a kind with text as `content` (otherwise the snippet); no attributes, since the calls give none |
| `content` | `get_item_texts` for the items of kinds with text; the snippet for the rest, and for an app that does not list that call         |
| `feeds`   | none: the item calls have nothing a context can follow                                                                              |

### How `resolve` works

`resolve` reads `list_item_changes` from the cursor kept in `item_source_cursors` (this device's alone, never synced), a
page of 100 at a time, up to 20 pages.

| Item         | Taken as                                             |
| ------------ | ---------------------------------------------------- |
| Changed      | The app now gives it                                 |
| Deleted      | Left out, so the refresh marks it missing            |
| Unchanged    | Answered from what is kept (still missing if it was) |
| Not kept yet | Read with `get_items`                                |

- With no cursor, or after 20 full pages, every item asked about is read with `get_items`.
- The cursor moves on only when the refresh asked about every item kept from that connection. So refreshing one context
  never skips a change to another's item.

### Change stamps

- Each item `resolve` reads from the app, by `get_items` or `list_item_changes`, leaves its `changed_at` in
  `item_source_stamps`.
- That table is this device's alone, never synced, keyed by the kept item's id, and holds no text.
- `documents.ts` puts the stamp into the item's `source_hash`. So the index asks `content` again only for an item whose
  `changed_at` moved, even when its snippet did not.
- Removing the connection forgets its cursor, stamps and items' marks.

### The client

`mcp_items.ts` is an X-App `ItemClient` made from any way of calling one tool by name and reading its text back; the
collector gives it the store's MCP connector (`call_tool`), so a connection at an address and a local command read
alike.

- Arguments go by name, as the standard's specs name them (`query`, `limit`, `ids`, `since`); each answer is the tool's
  text parsed as JSON.
- Ids go a page of 100 at a time.
- A call the connection did not list fails as `ItemCallMissing`, naming the call; `get_item_texts` answers null when it
  is not listed.
- Failures to reach the app are the connector's own plain words, never holding the token.

X-App's own `item_client` reads the same calls over REST; this client is kept to one file so it can move into X-App.

### The older `item_sources` setting

Apps were once added for their items alone, over REST, in the synced `item_sources` setting. `mcp/records.ts` reads
each as a connection:

- at `<address>/api/mcp`, the Application Standard's MCP path, with the same id, token and kinds;
- answering the item calls at once, before its other tools are listed by its next Refresh;
- one with the same id as an existing connection adds its kinds to it.

The first write of the connections keeps them there and empties `item_sources`. Their items (`app.<id>:…`), marks
(`codex.items/app.<id>`), cursors and stamps carry over unchanged. `item_sources` stays a user-only setting with its
tokens hidden until then.

## X-Tasks and the item calls

X-Tasks answers the item calls, but its bespoke collector stays, since the calls cannot express what it does:

| It gives                                | Through the item calls                                                                   |
| --------------------------------------- | ---------------------------------------------------------------------------------------- |
| Feeds: tags, filter groups, parent tasks | Nothing lists groups to follow or the items in each                                     |
| Tags by path (`Home/Garden`)            | `detail.tags`: the tags' own names joined with ", ", with no path or id                  |
| The parent's id (`detail.parent`)       | `detail.parent`: the parent's title, so the graph cannot make its `part_of` link         |
| Done tasks in feeds only when chosen    | No counterpart                                                                           |

Its due date, state, notes and link are expressible. An X-Tasks connection added by its MCP address brings its tasks as
`app.<id>:<task>` beside the collector's `x-tasks:<task>`.
