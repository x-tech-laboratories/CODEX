# Collectors

[How CODEX is put together](../architecture.md)

A collector is a plugin that finds items in one app and later says what became of them. CODEX keeps only what the
collector says about each item; an item's full content is read on demand and never stored.

**Code:** `src/shared/collectors/` (`collector.ts`, `host.ts`, `bundled.ts`), `src/server/collectors/`,
`src/shared/conversations/collector.ts`, `src/shared/sources/`, `src/web/plugins/plugins.tsx`,
`src/web/sources/ItemSources.tsx`

```mermaid
flowchart LR
  Add["Add dialog"] -- "search · manual" --> C["Collector"]
  Refresh["Refresh items job"] -- "feeds, then resolve" --> C
  Index["Search index"] -- "content" --> C
  Run["Assistant run"] -- "read, via get_source_content" --> C
  C --> App["Its app"]
  C -- "what it last said" --> Items[("items table")]
  C -. "read: never stored" .-> Run
```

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

## What the bundled collectors read

| Collector | `resolve`                                                                                                                                                                   | `read`                                                                                                                                                 |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| X-Tasks   | —                                                                                                                                                                            | A task's full notes as content; its tags by path (such as `Home/Garden`) as `tag` attributes; its due date, parent id and parent title in `detail` |
| Trilium   | The note's labels and relations from ETAPI's note object (`attributes`), put in `detail.attributes` as Trilium writes them (`#todo #priority=high ~template=<note id>`) | Each label and relation as an attribute, a relation's value being the note it points to, beside a text note's words or a code note's text                |

## Where plugins live and run

| Plugin                         | File                                   | Why there                                                                                         |
| ------------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------------------- |
| X-Tasks, Trilium, links, email | `src/shared/collectors/bundled.ts`   | Network only                                                                                      |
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

## Apps answering the item calls

`src/shared/sources/` reads any app that answers the Application Standard's item calls, read-only, with no plugin of
its own.

### The `item_sources` setting

The apps are the synced `item_sources` setting, a list of `{ id, name, address, token, kinds }`.

| Field                            | Meaning                                                                                                    |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `id`                           | Made once from the first name (`x-tasks`, `x-tasks-2`) and never changed, since kept items carry it    |
| `name`, `address`, `token` | As the user gave them                                                                                      |
| `kinds`                        | What `list_item_kinds` answered when the app was last saved, each with `has_text` when the app says so |

| Call                       | What it does                                     | Notes     |
| -------------------------- | ------------------------------------------------ | --------- |
| `add_item_source`        | Adds an app, after checking it answers           | Page-only |
| `change_item_source`     | Changes an app, after checking it answers        | Page-only |
| `remove_item_source`     | Removes an app, forgetting its cursor and stamps | Page-only |
| `list_item_sources`      | Lists the apps                                   | Read      |
| `get_item_source_status` | Says whether an app answers                      | Read      |

- The three changing calls are page-only like `set_source_mark`. The setting is one of `user_only_settings`, since it
  holds tokens and says what CODEX reads.
- `get_settings` puts the hidden mark in place of every token. `set_setting` keeps the stored token when the hidden one
  comes back, as for plugin keys (`records.ts`).

### The `codex.items` plugin

The bundled plugin `codex.items` (`collector.ts`) provides one collector per app.

- `open_plugin_host` adds it for the database it opens, beside the conversations' own.
- Each collector is `app.<id>`, so its items are `app.<id>:<the app's id>` and two apps cannot collide.
- Its label is the app's name, and its kinds the app's.

Marks: it is `marked_alone`.

- Its marks are kept under `codex.items/app.<id>` rather than its plugin's id (`mark_key_of` in `privacy/screen.ts`,
  which every screen uses).
- `list_source_marks` lists each app as an entry of its own.
- Every other collector keeps its plugin's marks as before.

### How each collector member is answered

| Member      | Answered by                                                                                                                                                                                    |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search`  | `search_items`                                                                                                                                                                               |
| `content` | `list_item_kinds` for which kinds have text, then `get_item_texts` for those items; the snippet for the rest, and for an app that does not answer that call (it answers 404 on both paths) |
| `resolve` | `list_item_changes` from a cursor (below)                                                                                                                                                    |

### How `resolve` works

`resolve` reads `list_item_changes` from the cursor kept in `item_source_cursors` (this device's alone, never synced), a
page of 100 at a time, up to 20 pages.

| Item         | Taken as                                             |
| ------------ | ---------------------------------------------------- |
| Changed      | The app now gives it                                 |
| Deleted      | Left out, so the refresh marks it missing            |
| Unchanged    | Answered from what is kept (still missing if it was) |
| Not kept yet | Read with `get_items`                              |

- With no cursor, or after 20 full pages, every item asked about is read with `get_items`.
- The cursor moves on only when the refresh asked about every item kept from that app. So refreshing one context never
  skips a change to another's item.

### Change stamps

- Each item `resolve` reads from the app, by `get_items` or `list_item_changes`, leaves its `changed_at` in
  `item_source_stamps`.
- That table is this device's alone, never synced, keyed by the kept item's id, and holds no text.
- `documents.ts` puts the stamp into the item's `source_hash`. So the index asks `content` again only for an item whose
  `changed_at` moved, even when its snippet did not.
- Removing the app forgets its cursor and stamps.

### The client

X-App `item_client` (moved there from `client.ts`) makes the calls.

- Arguments go as a JSON list, which every X-app's API takes (an X-App call table takes nothing else).
- It calls `POST /api/call/<method>`, the Application Standard's path for every app.
- It falls back to `POST /api/<method>` only for an older X-Tasks server that answers nowhere else, remembering per
  address the one that answered.
- The token goes only into the `Authorization` header.

Its failures are plain:

| Failure                                     | Said as                             |
| ------------------------------------------- | ----------------------------------- |
| Nothing answers, or no answer in 15 seconds | The address, named by host and port |
| Token refused                               | 401, or 403 with no 404             |
| Call missing                                | 404, naming the call                |
| Bad answer                                  | An answer that is not a JSON list   |

### Settings rows

The Settings rows are `src/web/sources/ItemSources.tsx`:

- one `SettingsDialogRow` per app, its dialog holding the name, address and token (left empty to keep it), whether it
  answers now, its two marks and Remove;
- an **Add an app…** row.
