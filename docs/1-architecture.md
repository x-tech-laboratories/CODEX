# How CODEX is put together

This doc describes what runs today. CODEX runs on X-Context's code, which merged into it on 2026-11-26
([doc 4](4-merge-with-x-context.md)). X-Context was a separate application, and its repository no longer exists.

- [Its diagrams](1-architecture-diagram.md) draw the modules.
- The [developer overview](developer/architecture-overview.md) is the short version of this page.
- The pre-merge assistant's design is in `done/assistant-architecture.md`. Its code is in `legacy/`, where nothing
  builds it.

## At a glance

```mermaid
flowchart TB
  Page["Page (src/web)<br/>browser or desktop window"]
  subgraph Host["Server or desktop daemon"]
    Store["Store (src/shared)<br/>features in layers"]
    Services["codex_services<br/>collectors · index · maintenance · jobs · assistant"]
  end
  Index[("Search index<br/>per device")]
  Peers[("Paired peers<br/>sync")]
  Apps["Other apps<br/>via collectors"]
  Models["Engines and embedders"]
  Programs["Programs<br/>REST · MCP · item calls"]

  Page -- "store calls" --> Store
  Programs --> Store
  Services --> Store
  Services --> Index
  Store <-.-> Peers
  Services --> Apps
  Services --> Models
```

| Part | What it holds | Section |
| ---- | ------------- | ------- |
| One page, two hosts | The same page in a browser and the desktop app, and how a call travels | [One page, two hosts](#one-page-two-hosts) |
| Contexts and items | The tree of contexts rooted at Global; items as pointers | [Contexts and items](#contexts-and-items) |
| Collectors | Plugins that find and refresh items in other apps | [Collectors](#collectors) |
| Search | A per-device FTS5 and vector index | [The search index](#the-search-index) |
| Knowledge graph | Entities and typed links, proposed and accepted | [The knowledge graph](#the-knowledge-graph) |
| Items for other apps | CODEX answering the X-Tech item calls | [Items for other apps](#items-for-other-apps) |
| Declared configuration | Engines, collectors and MCP servers set by the machine's config | [Declared configuration](#declared-configuration) |
| Hosts and layers | How the server, daemon and page run one app; the rule on imports | [The hosts](#the-hosts) |
| History | Versions of contexts, entities and links | [History](#history) |
| The assistant | Engines, runs, privacy, policy, tools, specialists, pane, blueprints, jobs, maintenance, Inbox, guidance, mood, curiosity | [The assistant](#the-assistant) |

## Contents

- [One page, two hosts](#one-page-two-hosts) · [Contexts and items](#contexts-and-items) ·
  [Collectors](#collectors) · [The search index](#the-search-index) · [The knowledge graph](#the-knowledge-graph) ·
  [Items for other apps](#items-for-other-apps) · [The Thunderbird add-on](#the-thunderbird-add-on) ·
  [Declared configuration](#declared-configuration) · [The hosts](#the-hosts) · [History](#history)
- [The assistant](#the-assistant): [Engines](#engines) · [The SmartHarness engine](#the-smartharness-engine) ·
  [Conversations and runs](#conversations-and-runs) · [Sources: privacy and trust](#sources-privacy-and-trust) ·
  [Tools and the action policy](#tools-and-the-action-policy) · [Tool plugins](#tool-plugins) ·
  [Specialists](#specialists) · [The pane](#the-pane) · [Blueprints](#blueprints) ·
  [Jobs and background runs](#jobs-and-background-runs) · [Self-maintenance](#self-maintenance) ·
  [The Inbox](#the-inbox) · [Guidance](#guidance) · [Mood](#mood) · [Curiosity](#curiosity) ·
  [Still to come](#still-to-come)

## One page, two hosts

One React page runs both in a browser and in the desktop app. In a browser it talks to the server; on the desktop it
talks to a local daemon that keeps its own copy of the data and syncs it.

**Code:** `src/web/main.tsx`, `src/web/api.ts`, `src/shared/store.ts`

```mermaid
flowchart LR
  View["View<br/>calls() · use_data"] --> Api["PageApi<br/>picked by render_app"]
  Api -- "web: POST api/call/method" --> Server["Server<br/>SQLite file"]
  Api -- "desktop: IPC via preload" --> Main["Electron main"]
  Main -- "HTTP over daemon socket" --> Daemon["Daemon<br/>codex.db"]
  Daemon <-. "sync_peer" .-> Peers[("Paired devices<br/>and server")]
  Server -. "data_watch bump" .-> View
  Daemon -. "data_watch bump" .-> View
```

### How the page finds its host

CODEX runs on X-App's base app. `src/shared/store.ts` defines it with `define_app`. `src/web/main.tsx` calls
`render_app`, which picks the host it runs on and hands the page the base app's `PageApi`.

| Host    | Where the data is                       | How a call travels                                                              | Sync |
| ------- | --------------------------------------- | ------------------------------------------------------------------------------- | ---- |
| web     | the server's SQLite file                | `POST api/call/<method>` with the arguments as JSON                             | none; the browser is online |
| desktop | `codex.db` in Electron's profile folder | IPC through the preload to the main process, then HTTP over the daemon's socket | X-App `sync_peer` in the daemon, paired with the other devices and the server |

### How views load and reload

- Views call `calls().<method>(...)` from `src/web/api.ts`.
- They load with `use_data`, which reloads quietly whenever `data_watch` is bumped.
- `data_watch` is bumped after this page writes, and when another page or device changed something.

## Contexts and items

A context is a node in a tree of projects and areas, rooted at Global. An item is a pointer to one thing in another
app, holding only what that app last said about it. Contexts hold items, each with a note.

**Code:** `src/shared/contexts/` (`schema.ts`, `model.ts`, `records.ts`, migrations), `tests/global_context.test.ts`

```mermaid
flowchart LR
  Global["contexts row<br/>Global (id global)"] --> Home["Home"]
  Home --> Kitchen["Kitchen"]
  Kitchen -- "context_items<br/>note · via" --> Task["items row<br/>x-tasks:&lt;task id&gt;"]
  Home -- "context_items" --> Mail["items row<br/>email:&lt;Message-ID&gt;"]
  Kitchen -- "context_items" --> Conv["items row<br/>kind conversation"]
  Task -. "opens in" .-> XT["X-Tasks"]
  Mail -. "opens in" .-> TB["Thunderbird"]
```

### The tables

`src/shared/contexts/` holds three tables (`schema.ts`), written once as a Drizzle schema with drizzle-kit's migrations
beside it.

| Table | Holds |
| ----- | ----- |
| `contexts` | The tree, by `parent_id` and `position`, with notes and an archived flag. Its root is [Global](#global). |
| `items` | One row per thing in another app, keeping only what the collector last said: title, snippet, where it opens, a state and a few facts. |
| `context_items` | Which contexts hold which items, with a note each. |

An item's id is the collector's id plus the source's own id, such as `x-tasks:<task id>` or `email:<Message-ID>`. Two
devices adding the same item therefore make the same row, and sync merges them.

### Conversations are items

A conversation with the assistant is an item of kind `conversation`, kept by CODEX itself rather than another app (see
[Conversations and runs](#conversations-and-runs)).

| Call | What it does |
| ---- | ------------ |
| `add_item_to_contexts` | Puts any kept item in more contexts |
| `move_item` | Moves an item between contexts, with its note |
| `remove_item` | Takes an item out of a context; refuses to take a conversation out of its last context |
| `delete_conversation` | Deletes a conversation, in place of removing it from its last context |

Taking an item out of a context leaves its row, so History can put a deleted context back with its items.

### Global

Global is the root of the tree and the catch-all. It is open whenever nothing else is, and where it stands for
everything, search and the graph cover everything.

#### What it is

- A `contexts` row with the fixed id `global` (`global_context_id` in `src/shared/contexts/model.ts`).
- Named "Global" until the user renames it.
- Every other context sits under it.
- The page's pane and tree fall back to it when nothing else is open.

#### How calls treat it

| Call | With Global |
| ---- | ----------- |
| `move_context`, `remove_context`, `set_context_archived` | Refuse it with a plain message |
| `rename_context`, `set_context_notes` | Take it like any context |
| `add_context`, `move_context` with a null parent | Put the context directly under Global |
| Any call that took `context_id: null` for "no context" | Still takes null, which now means Global (`context_or_global`), so tokens, MCP clients and engines made before it keep working |

#### Global as the catch-all

- Conversations and blueprints made with no context are Global's.
- Any item can be added to it.
- Where Global stands for everything, `scope_of` turns it into null. Search, the graph and its proposals, and
  `refresh_items` then cover everything kept, as null did before.
- Inside any other context, the scope stays that context and those under it.
- A blueprint in Global applies everywhere.
- Global's notes go into the instructions of every conversation, wherever it was started (see
  [Conversations and runs](#conversations-and-runs)).

#### Making Global: the migration and `ensure_global`

The contexts migration `20261127152615_global` is a custom drizzle-kit step after the released ones. It:

1. makes Global with `INSERT OR IGNORE`;
2. puts every context with no parent under it;
3. gives Global a membership of every conversation and blueprint in no context that is not deleted.

`ensure_global` (`src/shared/contexts/records.ts`) does the same on every open and every write:

- It writes only what is out of place.
- What a device not yet updated syncs in (a context at the top level, a conversation in none) is taken in at the next
  write.
- Until then, `list_contexts`, `get_context`, search's tree and the blueprints' climb read a context with no parent as
  under Global.
- It puts Global back at the top, unarchived, should sync bring it otherwise.

#### Global under sync

Every device converges on one Global, one tree and one membership each, with no cycle:

1. The row's fixed id makes every device's create the same row, merged column by column by the sync engine.
2. Re-parenting writes the same value, `global`, on every device.
3. The membership keys are the context and the item, so two devices migrating apart make the same memberships.
4. Global's own parent is always null, so no cycle forms.

This is tested in `tests/global_context.test.ts`.

History and Global:

- History's install gives Global a first version with the id `first_seen:global`, the same on every device.
- The store records what the upgrade changed when it opens, so each context taken in shows as edited on the device that
  did it.

#### Devices not yet updated

- A device not yet updated sees Global as an ordinary top-level context holding everything.
- Deleting Global there would delete everything under it on that device, and the deletion would sync.
- So every device should be updated. History can bring the contexts back, and `ensure_global` remakes an empty Global.

## Collectors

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

### The collector contract

A collector is an X-App plugin providing a `collector` (`src/shared/collectors/collector.ts`).

| Member | What it does |
| ------ | ------------ |
| `search` | Finds items in its app |
| `resolve` | Says what became of the items kept |
| `read` | Gives one item's whole current content and attributes (`ReadItem`: `content` and `attributes`, each a label, relation or tag with its value) |
| `manual` | Takes an item typed in by hand |
| `pushed_from` | Says how items reach it from elsewhere |
| `content` | Gives items' text, for the local search index alone |
| `feeds` | Optional: groups in its app a context can follow (see [Feeds](#feeds)) |

What `read` gives goes to the run that asked, through `get_source_content`, and is never stored. That is the pointer
rule: the item keeps only what `resolve` says of it.

### What the bundled collectors read

| Collector | `resolve` | `read` |
| --------- | --------- | ------ |
| X-Tasks | — | A task's full notes as content; its tags by path (such as `Home/Garden`) as `tag` attributes; its due date, parent id and parent title in `detail` |
| Trilium | The note's labels and relations from ETAPI's note object (`attributes`), put in `detail.attributes` as Trilium writes them (`#todo #priority=high ~template=<note id>`) | Each label and relation as an attribute, a relation's value being the note it points to, beside a text note's words or a code note's text |

### Where plugins live and run

| Plugin | File | Why there |
| ------ | ---- | --------- |
| X-Tasks, Trilium, links, email | `src/shared/collectors/bundled.ts` | Network only |
| Files | `src/server/collectors/files.ts` | Needs `node:fs` |
| Firefox bookmarks | `src/server/collectors/bookmarks.ts` | Reads a copy of a Firefox profile's `places.sqlite` through X-App's `agent/firefox_bookmarks` |

- The server and the daemon hand the store every plugin at start with `load_collectors`, the plugins folder's
  included.
- Only the daemon adds the desktop plugins, Firefox bookmarks among them, since a server has no Firefox profile.
- The store's calls open a plugin host for each use (`src/shared/collectors/host.ts`). So turning a plugin on, or
  giving it a key, holds at once on every device.
- The page runs its own plugin host over the same records only to show each plugin's settings
  (`src/web/plugins/plugins.tsx`).

### CODEX's own collector

`codex.conversations` (`src/shared/conversations/collector.ts`) is CODEX's own collector.

- `open_plugin_host` adds it last, for the database it opens.
- It answers `resolve` for conversation items from the conversations themselves.
- It is never listed under Plugins, has no marks, and the Add dialog leaves it out.

### Plugin keys

- Plugin keys are kept in the synced `plugins` setting.
- `get_settings` hides them with X-App `hide_secrets`.
- `set_setting` puts the stored key back when the hidden one returns.
- So the page, the API and MCP never read a key.

### Feeds

A collector may also offer `feeds`: groups in its app a context can follow.

- `context_feeds` records what each context follows.
- Each membership's `via` names the feed that brought it, empty for one added by hand.

Before a refresh resolves items, it brings each followed feed in step:

1. New items join, with `via` set.
2. Items whose feed answered without them leave.
3. A feed that fails to answer takes nothing away.

Giving an item a note, or adding it by hand, clears its `via`, so it stays.

#### Feed groups

A feed may name a `group` in its app, such as the X-Tasks filter group a tag is in.

| Call | What it does |
| ---- | ------------ |
| `add_contexts_from_feed_group` | Makes a context for the group, with one inside following each of its outer feeds, and records the group in `context_seeds` |
| `list_feed_group_news` | Offers the group's feeds that no context inside it follows yet |

### Refreshing items

- The maintenance job "Refresh items" refreshes every item once `refresh_minutes` have passed.
- It runs on the device chosen for background work.
- It is looked at each minute on a clock of its own rather than at each tick (see
  [Self-maintenance](#self-maintenance)).
- A refresh writes only the `items` table, which History does not watch.

### Apps answering the item calls

`src/shared/sources/` reads any app that answers the Application Standard's item calls, read-only, with no plugin of
its own.

#### The `item_sources` setting

The apps are the synced `item_sources` setting, a list of `{ id, name, address, token, kinds }`.

| Field | Meaning |
| ----- | ------- |
| `id` | Made once from the first name (`x-tasks`, `x-tasks-2`) and never changed, since kept items carry it |
| `name`, `address`, `token` | As the user gave them |
| `kinds` | What `list_item_kinds` answered when the app was last saved, each with `has_text` when the app says so |

| Call | What it does | Notes |
| ---- | ------------ | ----- |
| `add_item_source` | Adds an app, after checking it answers | Page-only |
| `change_item_source` | Changes an app, after checking it answers | Page-only |
| `remove_item_source` | Removes an app, forgetting its cursor and stamps | Page-only |
| `list_item_sources` | Lists the apps | Read |
| `get_item_source_status` | Says whether an app answers | Read |

- The three changing calls are page-only like `set_source_mark`. The setting is one of `user_only_settings`, since it
  holds tokens and says what CODEX reads.
- `get_settings` puts the hidden mark in place of every token. `set_setting` keeps the stored token when the hidden one
  comes back, as for plugin keys (`records.ts`).

#### The `codex.items` plugin

The bundled plugin `codex.items` (`collector.ts`) provides one collector per app.

- `open_plugin_host` adds it for the database it opens, beside the conversations' own.
- Each collector is `app.<id>`, so its items are `app.<id>:<the app's id>` and two apps cannot collide.
- Its label is the app's name, and its kinds the app's.

Marks: it is `marked_alone`.

- Its marks are kept under `codex.items/app.<id>` rather than its plugin's id (`mark_key_of` in `privacy/screen.ts`,
  which every screen uses).
- `list_source_marks` lists each app as an entry of its own.
- Every other collector keeps its plugin's marks as before.

#### How each collector member is answered

| Member | Answered by |
| ------ | ----------- |
| `search` | `search_items` |
| `content` | `list_item_kinds` for which kinds have text, then `get_item_texts` for those items; the snippet for the rest, and for an app that does not answer that call (it answers 404 on both paths) |
| `resolve` | `list_item_changes` from a cursor (below) |

#### How `resolve` works

`resolve` reads `list_item_changes` from the cursor kept in `item_source_cursors` (this device's alone, never synced), a
page of 100 at a time, up to 20 pages.

| Item | Taken as |
| ---- | -------- |
| Changed | The app now gives it |
| Deleted | Left out, so the refresh marks it missing |
| Unchanged | Answered from what is kept (still missing if it was) |
| Not kept yet | Read with `get_items` |

- With no cursor, or after 20 full pages, every item asked about is read with `get_items`.
- The cursor moves on only when the refresh asked about every item kept from that app. So refreshing one context never
  skips a change to another's item.

#### Change stamps

- Each item `resolve` reads from the app, by `get_items` or `list_item_changes`, leaves its `changed_at` in
  `item_source_stamps`.
- That table is this device's alone, never synced, keyed by the kept item's id, and holds no text.
- `documents.ts` puts the stamp into the item's `source_hash`. So the index asks `content` again only for an item whose
  `changed_at` moved, even when its snippet did not.
- Removing the app forgets its cursor and stamps.

#### The client

X-App `item_client` (moved there from `client.ts`) makes the calls.

- Arguments go as a JSON list, which every X-app's API takes (an X-App call table takes nothing else).
- It calls `POST /api/call/<method>`, the Application Standard's path for every app.
- It falls back to `POST /api/<method>` only for an older X-Tasks server that answers nowhere else, remembering per
  address the one that answered.
- The token goes only into the `Authorization` header.

Its failures are plain:

| Failure | Said as |
| ------- | ------- |
| Nothing answers, or no answer in 15 seconds | The address, named by host and port |
| Token refused | 401, or 403 with no 404 |
| Call missing | 404, naming the call |
| Bad answer | An answer that is not a JSON list |

#### Settings rows

The Settings rows are `src/web/sources/ItemSources.tsx`:

- one `SettingsDialogRow` per app, its dialog holding the name, address and token (left empty to keep it), whether it
  answers now, its two marks and Remove;
- an **Add an app…** row.

## The search index

CODEX keeps a search index beside its data, finding by words at once and by meaning once an embedder is set up. It is
a cache: never synced, never backed up, and rebuilt whenever it is lost.

**Code:** `src/shared/search/` (`documents.ts`, `indexer.ts`, `search.ts`, `store.ts`), `src/shared/embedders/embedder.ts`,
`src/server/embedders/openai.ts`, `src/shared/conversations/activity.ts`

```mermaid
flowchart LR
  Write["Store write<br/>after_write"] --> Docs["documents.ts<br/>contexts · items · messages · entities"]
  Content["collector.content"] --> Docs
  Docs --> Indexer["indexer.ts<br/>hash changed?"]
  Indexer --> FTS[("FTS5 pieces<br/>1200 chars, 200 overlap")]
  Indexer --> Embed["Embed documents job<br/>batches of 16"]
  Embed --> Vec[("Vectors<br/>Float32, length one")]
  Query["search_index"] --> FTS
  Query --> Vec
  FTS --> Fuse["Reciprocal rank fusion<br/>k = 60"]
  Vec -- "meaning_floor" --> Fuse
```

### Where it lives

- A SQLite file of its own beside the store's database: `codex-index.db` in the desktop profile, `<database>-index.db`
  on the server.
- Never synced, never in backups, and rebuilt from the store and the sources whenever it is lost.
- It is a derived cache, so it is reached with plain SQL rather than through Drizzle, which FTS5 and vector blobs need.
- The server and the daemon open it and start `keep_indexing`.

### Documents

`documents.ts` makes one document for each of:

- every context: name, notes;
- every item some context holds: title, snippet, the user's notes on it. A conversation gives its title and notes
  alone, carrying no source;
- every user and assistant message, placed in the contexts holding its conversation;
- every entity of the graph (see [The views](#the-views)).

#### Text from the items' apps

An item's text from its app comes from the collector's optional `content(source_ids)`. It is kept only in the index,
and read only when what its app said of the item (title, snippet, address, state, facts) changed, or, for an app read
through the item calls, its `changed_at`.

| Source | Text given |
| ------ | ---------- |
| Files | Plain text and Markdown files up to 256 KB |
| X-Tasks | A task's notes |
| Trilium | A text note's words or a code note's text, through ETAPI |
| An app read through the item calls | Its `get_item_texts` (256 KB at most, cut by the app), or its snippet |

### Change detection

`indexer.ts` hashes each document's text. A pass:

1. writes only documents whose hash changed: an FTS5 row, and overlapping pieces of 1200 characters with 200 of
   overlap, with no vectors;
2. updates where an unchanged one sits;
3. removes documents gone;
4. notes the documents it wrote or removed, and each embedding the items given vectors, in the index's own `changed`
   table, for the rules and similarity jobs.

When passes run:

- At start.
- A moment after any write (the search feature's `after_write`), embedding nothing and reading at most 50 items' text
  from their apps (`texts_after_write`).
- The maintenance jobs "Refresh the index" and "Embed documents" do the rest within their budgets, catching what came by
  sync (see [Self-maintenance](#self-maintenance)).
- `index_now()` with no options still indexes and embeds everything, as Rebuild does.

### Embedders

Embedders are a third plugin provider beside `collector` and `engine`; tool plugins are a fourth (see
[Tool plugins](#tool-plugins)). The contract is `src/shared/embedders/embedder.ts`:

| Member | Meaning |
| ------ | ------- |
| label | Its name |
| `model()` | The model in use |
| `dimensions()` | The vector's length |
| `is_local()` | Optional: whether it runs on this computer |
| `embed(texts)` | Gives vectors |
| `embed_query` | Optional: embeds a search query (see [Search](#search)) |

The bundled embedder (`src/server/embedders/openai.ts`):

- posts to an OpenAI-compatible `/embeddings` endpoint, Ollama's on this computer by default;
- takes an optional key command.

The `embedder` setting names the one in use, none by default.

#### Vectors

- Kept as Float32 blobs scaled to length one, tagged with the embedder and model.
- Vectors of any other embedder or model are let go, so changing either embeds everything again.
- Embedding runs in batches of 16 in the background.
- It waits while a reply is written (`conversations/activity.ts`), and calls nothing when no piece waits.
- A hosted embedder is never sent an item from a source not marked for hosted engines.

### Search

`search.ts` runs two searches and fuses them.

| Search | How |
| ------ | --- |
| Words | FTS5 by bm25: title weighted over text, every word as a prefix, any word when not all match |
| Meaning | Cosine over the vectors, in process. The query is embedded by the same embedder, through its optional `embed_query`, which puts the bundled embedder's query prefix before a search alone |
| Fusion | Each list's best 50, fused by reciprocal rank (k = 60) |

#### When a vector hit counts (`meaning_floor`)

A vector hit is judged against every document's score for the same query, so no model's scale matters.

| Rule | Threshold |
| ---- | --------- |
| The query matches by meaning at all | The best must stand 1.2 times the middle half's spread above the upper quartile |
| A hit counts | It must reach a quarter of the way from the upper quartile to the best |
| Under eight documents | A hit must reach three quarters of the way from the lowest |

#### Ranking and scope

- A message's fused score counts 0.85 of an item's, context's or entity's.
- A context given scopes the search to that context and every context inside it.

### Calls

| Call | What it does |
| ---- | ------------ |
| `search_index(query, context_id?, limit?)` | Gives items, contexts and messages with an excerpt and where each is. A message comes with the conversation it is in (its id and title) and that conversation's `codex://conversation/<id>` link as its `uri` |
| `get_index_state` | The counts, pending and withheld pieces, the embedder and the last problem |
| `rebuild_index` | Starts again from nothing |

#### The last problem

- Said in plain words. An embedder's failure names its endpoint by host and port and says what to do, written by
  X-App's `explain_endpoint_failure` from `endpoints`, as the engines' `explain_failure` is.
- Its raw text is `last_error_detail`.
- It is cleared as soon as a later attempt embeds a batch.
- A change to the `embedder` or `plugins` setting clears it, ends the embedding in hand, and the next pass tries the new
  settings.

#### Who uses it

- The engine is offered `search_index`, screened by source like every other read (PR A's withholding and trust).
- The engine is never given the messages of the conversation it answers in.
- The first page's search uses it, gathering each conversation and its messages in one row.
- Settings → Index shows the state, the embedder and Rebuild.

## The knowledge graph

CODEX keeps a graph of its contexts, items and the people, organisations, topics and places found in them, joined by
typed links. Rules make links at once; similarity, the assistant and other programs only propose, and the user decides.

**Code:** `src/shared/graph/` (`schema.ts`, `records.ts`, `reading.ts`, `rules.ts`, `similarity.ts`, `history.ts`),
`src/shared/caller.ts`, `src/shared/policy/policy.ts`, `src/web/graph/`

```mermaid
flowchart LR
  User["User at the page"] -- "accepted" --> G[("graph_entities<br/>graph_links")]
  Rule["Rules"] -- "accepted" --> G
  Sim["Similarity"] -- "proposed" --> G
  Engine["Engine"] -- "proposed" --> G
  Program["Program<br/>token or MCP"] -- "proposed" --> G
  G -- "accept / reject<br/>page only" --> Dec[("graph_decisions")]
  G --> Hist["History"]
  G --> Index["Search index<br/>entity documents"]
```

Built 2026-11-26 on [doc 4](4-merge-with-x-context.md)'s "Knowledge graph".

### The tables

`src/shared/graph/` keeps three synced tables (`schema.ts`).

| Table | Holds |
| ----- | ----- |
| `graph_entities` | A person, organisation, topic, place or other, with a name and other names (`alt_names`) |
| `graph_links` | A typed link between two nodes, each end a kind (`context`, `item`, `entity`; a conversation is an item) and an id |
| `graph_decisions` | Each accept and reject, with who made what was decided. They stay when the link or entity goes. `list_graph_decision_counts` totals them per maker, the signal later work learns from |

#### Link types

A link's `type` is one of `mentions`, `about`, `related_to`, `part_of`, `depends_on` and `same_as`, with an optional free
`label`.

#### Columns both entities and links carry

| Column | Meaning |
| ------ | ------- |
| `made_by` | `user`, `rule`, `similarity`, `engine` or `program`, with the `rule`, or the `engine` and `model` |
| `evidence_ref` | An `item:<id>` or `message:<id>` |
| `evidence_excerpt` | An excerpt of the evidence |
| `status` | `proposed`, `accepted` or `rejected` |
| `sources` | A list like the conversations' |

A link also has `valid_from` and `valid_until` (a link that stops being true is closed, never deleted) and
`recorded_at`.

### Who decides

| Made by | Status | Notes |
| ------- | ------ | ----- |
| The user at the page (`add_graph_link`, `add_entity`, `join_entities`) | Accepted at once | |
| A rule | Accepted at once | |
| A program (a token on the server's API, or either MCP endpoint) | Proposed, `made_by` `program` | One already waiting is given back; one the user rejected is refused |
| A `propose_*` call from a program with no engine behind it | Proposed | A program's too |
| An engine or similarity | Proposed | Only the user at the page accepts or rejects it |

- `bind_methods` takes the caller (`src/shared/caller.ts`): `page`, unless the server's call route sees a bearer token or
  the call came through MCP.
- `accept_graph_proposals` and `reject_graph_proposals` are page-only, like `resolve_proposal`.
- An engine is never offered `accept_graph_proposals`. It is offered `reject_graph_proposals` only as a proposal
  (`approval_only_calls` in `policy.ts`): each call it makes waits for the user whatever any level says, has no level of
  its own, and approving it rejects as the user.

#### Rejections and cascades

- A rejected proposal stays as a rejected row, so the same two nodes are never proposed the same type of link again.
- Removing a link a rule, similarity or an engine made keeps it as rejected, for the same reason. The user's own link
  goes.
- Accepting a link accepts a proposed entity at its end.
- Rejecting an entity rejects the links proposed to it.

### Joining entities

Two entities found to be one are joined by an accepted `same_as` link (`join_entities`).

- Nothing is merged, and removing that link undoes it.
- Reads (`records.ts`, `read_joins`) treat a joined group as its earliest-made entity, carrying the others' names and
  links.
- Nothing is joined on a name alone. `propose_entity` gives back an entity of the same kind already known by that name
  (or one of its other names) instead of making a second, and refuses one the user rejected.
- Only a `same_as` link the user accepts joins two.

### Reading

Reading is in `reading.ts`.

| Call | What it gives |
| ---- | ------------- |
| `get_graph(context_id?, filter?)` | A context, every context inside it, the items they hold and the entities linked to those; or the whole graph (contexts not archived, the items they hold, conversations in no context and every entity). With the links among them and the `structure` (each context to its children and items, drawn but not links) |
| `get_node_links(node)` | Every link of a node of any status, with the node at its other end |
| `list_graph_proposals(context_id?, limit?, after?)` | What waits, links then entities; a page at a time when a limit or the id of the last one seen is given, with how many are `left`. An engine naming no limit gets one at a time (`engine_page_sizes` in the policy) |
| `list_link_counts(context_id)` | Each held item's open links |

`get_graph`'s filter:

- takes node kinds or types, link types, statuses (accepted and proposed by default) and closed links;
- caps the nodes at 300 (up to 5000), contexts first, then by link count;
- says how many nodes and links were not shown.

### Writing

| Call | What it does |
| ---- | ------------ |
| `change_graph_link` | Changes a link |
| `close_graph_link` | Closes a link as what was once so |
| `remove_graph_link` | Removes a link |
| `rename_entity` | Renames an entity |
| `remove_entity` | Removes an entity, taking its links along |

After every write, the feature removes any link whose end no longer exists: a removed context or entity, or a deleted
conversation. An item merely in no context keeps its links, which show again when it is back.

History keeps an entity with its links, and each link with what its ends were called (`graph/history.ts`). So a removed
entity comes back with its links, and a removed link while both ends exist.

### Links without a model

Two maintenance jobs make links with no model: one by rules, one by similarity.

#### By rules ("Links from rules")

`rules.ts` runs for:

- the documents index passes wrote since it last ran;
- those whose text holds the address of one written, or whose parent it is;
- every document, when the index was empty.

So it runs only for what changed. Each rule makes accepted links with an id every device gives alike
(`rule:<rule>:<from>><to>`), so two devices make one link.

| Rule | Finds | Makes |
| ---- | ----- | ----- |
| `links_to` | An item or context whose title, snippet, notes or text from its app holds another kept item's address exactly (trailing punctuation and slashes aside) | `related_to` labelled "links to" |
| `app_link` | A `codex://context/<id>`, `codex://conversation/<id>` or other app's item link (`scheme://kind/id`) to a context or item CODEX holds | `related_to` labelled "links to" |
| `parent` | An item whose app gives its parent in its detail (`parent`, which X-Tasks gives for a subtask) | `part_of` that parent |

- A link a rule no longer finds is closed; one that comes back opens again.
- A link the user rejected, or one of that type someone else made, stands in its place.

#### By similarity ("Similar items")

`similarity.ts` runs for the items given new vectors since it last ran:

1. The item's vectors are averaged and scaled to length one.
2. That is compared with every other item's.
3. Those standing clearly above what it scores against the rest become proposals. They are judged by search's
   `meaning_floor`, so the rule holds on any embedder's scale (`standing_out`).

The proposals are:

- `related_to` links labelled "similar", made by `similarity` with the embedder and model;
- at most three waiting per item;
- never between two items already linked in any way, or a pair once rejected.

#### After a job

A job that made or closed links tells the maintenance host (`on_change`), which records History and announces the
change.

### Engines and the graph

#### What engines are offered

| Call | How | Notes |
| ---- | --- | ----- |
| `get_node_links` | Read | Screened; taints the run as outside content |
| `list_graph_proposals` | Read | Screened; taints the run as outside content |
| `propose_entity`, `propose_link`, `propose_link_drop` | Proposing calls | Run without approval; not changes under the action policy (`proposing_calls` in `policy.ts`) |
| `reject_graph_proposals` | Only as a proposal | |

The core set takes all six.

#### Evidence and sources

- The run passes the proposing calls the engine, the model and the sources it has read, which the proposal carries.
- Evidence names an item or a message.
- Its excerpt is kept only when every source it carries is marked "May be sent to a hosted engine", the mark under which
  the user lets that source's words leave this computer. Otherwise only the reference is kept.

#### Screening for a hosted engine

For a hosted engine, `get_node_links` and `list_graph_proposals` withhold:

- a node carrying a source not marked for it, whole;
- each link whose own sources, or either end's, carry one;
- each proposed entity, on its own sources.

#### Proposing a drop: `propose_link_drop(id, reason, evidence?)`

It asks for a link to go, and never changes the graph. It adds a proposal to the policy's `proposals`, in the run's
conversation:

- with reason `drop`;
- with the engine and model in its evidence (`proposed_by`);
- with a summary naming the link's ends, the reason and the evidence's excerpt (kept on the same marks as above).

| The link is | Proposed as | Approving |
| ----------- | ----------- | --------- |
| Accepted | `close_graph_link` | Closes it as what was once so |
| Still proposed | `reject_graph_proposals` for that one id | Rejects it, and it is never proposed again |

Refusals and repeats:

- A closed, rejected or unknown link, or a call with no reason, is refused.
- A drop already waiting for that link (maintenance's own close included) is given back instead of a second.
- One the user rejected is refused.
- A program with no conversation behind it is refused, since it may close or remove the link itself.

Approval:

- Approving runs the call through `resolve_proposal`, like any other proposal.
- `reject_graph_proposals` is in the policy's `drop_api`: a call a proposal may be for, with no level, and never
  offered.
- `close_graph_link`, `remove_graph_link`, `accept_graph_proposals` and `reject_graph_proposals` stay off the offered
  list. So whatever the action policy, every drop waits for the user.
- The card and the Inbox say it was asked for by the assistant and its model.

#### Suggest links: `suggest_links(context_id)`

It starts a conversation in the context, named Suggest links, shaped so a small model can finish it.

| Part | What it holds |
| ---- | ------------- |
| Instructions | The context's items (kind, title, snippet), as every run's do; also the context's entities and links so far (`graph_part`, screened by source and capped like the other listings) |
| Message | Propose from those; read at most three items for detail; propose dropping a listed link that is wrong (each link is listed with its id) |
| Tools (`RunOptions.tools`) | Only `propose_entity`, `propose_link`, `propose_link_drop`, `get_item`, `search_index` and `list_graph_proposals` |
| Rounds | Six, the last without tools |
| Answer | Ends with a notice saying how many entities and links it proposed, and how many drops |

No background job proposes links yet.

### The views

`src/web/graph/` draws the graph with X-App's `GraphView` (on force-graph), every colour from Halon's tokens.

#### How it is drawn

| Node or line | Drawn as |
| ------------ | -------- |
| Contexts | Squares in the accent |
| Items | Circles, by kind |
| Entities | Hexagons |
| Proposed links | Dashed |
| Where contexts and items sit | Lines labelled "holds" |

#### Where it shows

- The same `GraphPanel` is a context's **Graph** view (`set_context_view` takes `graph`), with a switch to show
  everything.
- It is also the **Graph** page in the sidebar (`#/graph`, or `#/graph/<node key>` to open on a node), with a box that
  finds a node by name and centres on it.
- Filters choose contexts, items and entities, one link type, and accepted or proposed links. A filter change keeps the
  last drawing until the next arrives.

#### The side panel (`NodePanel`)

The selected node shows beside the drawing:

- what it is, and opening it;
- its links, with who made each and its evidence;
- Accept and Reject on proposals, Close and Remove;
- a link to another node, picked through `search_index`;
- for an entity: Rename, Remove, Join with another and Undo join.

A selected link shows its two ends with the same buttons.

#### Other controls

- **Proposed links** lists what waits, with its evidence and maker, and accepts or rejects a ticked selection after
  asking.
- **New entity…** adds one by hand.
- On a context's page, **Suggest links** starts the run and opens the pane on it.
- Each linked item shows its count of links, which opens the Graph page on it.

#### Entities in search

Entities are documents of the search index too (`entity:<id>`: their name, kind and other names). They are placed in
the contexts they are linked to, directly or through an item, so `search_index` finds them with their sources screened.

## Items for other apps

Like every X-app, CODEX answers the standard read-only item calls, so other apps can read its contexts, conversations
and entities. The tasks, notes and files it points to are not its items.

**Code:** `src/shared/items/`

```mermaid
flowchart LR
  Caller["Another app or assistant<br/>read-only token"] --> Calls["Item calls<br/>scheme codex"]
  Calls --> Ctx["context:&lt;id&gt;<br/>changes from History"]
  Calls --> Ent["entity:&lt;id&gt;<br/>changes from History"]
  Calls --> Conv["conversation:&lt;id&gt;<br/>changes from item_marks"]
```

### What it serves

`src/shared/items/` answers the Application Standard's item calls through X-App `item_calls`, scheme `codex`, for
CODEX's own things alone.

| Kind | Id | Matched by search | Text (`get_item_texts`) |
| ---- | -- | ----------------- | ----------------------- |
| `context` | `context:<id>` | Its name and notes | Its notes, as Markdown |
| `conversation` | `conversation:<id>` | Its title (its first message clipped, until named) and the notes on its memberships | None |
| `entity` | `entity:<id>` | Its name and other names | None |

- Each id is the kind and CODEX's id, since a conversation kept from before conversations were items has its context's
  id.
- `get_item_texts` also gives a blueprint's body as Markdown, dated as `get_items` dates them.
- `list_item_kinds` says `has_text` for those two kinds (contexts and blueprints) alone.

### The calls

| Call | How it answers |
| ---- | -------------- |
| `search_items` | Matches every word of the query; titles that hold the query come first |
| `get_items` | Reads the rows as they are now |
| `list_item_changes` | Contexts and entities from their History versions (`history_item_changes`), a context's version changing with its memberships; conversations from `item_marks` (below) |
| `get_item_texts` | As in the table above |
| `list_item_kinds` | The kinds, with `has_text` |

#### Conversation changes: `item_marks`

History does not keep conversations, so their changes come from `item_marks`:

- a table of this device's alone, never synced;
- holding what other apps were last told of each conversation (title, snippet, detail) and when that changed;
- brought up to date whenever these calls read conversations.

Dating:

- A new mark is dated by the conversation's own record.
- A changed or deleted one is dated by when it was first noticed, always later than any time given before. So a
  caller's moment misses nothing.

#### A conversation never carries a message

- Its snippet names the contexts holding it.
- Its detail says when it was last used and how many messages it has.

### Who can call them

- The calls are in `context_api`, so REST, OpenAPI, the server's MCP and the desktop's local MCP serve them as reads.
- The server's sign-in is given `is_read_only`, so a read-only token makes them (and the other reads) over REST as over
  MCP.
- They are not in the policy's `offered_api`, so no engine is offered them.
- `route_of_link` opens `codex://entity/<id>` on the Graph page at that entity.

## The Thunderbird add-on

The add-on that sends emails into contexts lives in X-Mail, not here. It talks to CODEX like any other program.

**Code:** `../X-Mail` (`src/thunderbird/`); here, only the `email` collector

```mermaid
sequenceDiagram
  participant T as Add-on popup (X-Mail)
  participant S as CODEX server API
  T->>S: list the contexts (token)
  S-->>T: contexts, the ones holding the email ticked
  T->>S: add_item, collector email
```

### How it works

1. Its popup reads the email shown.
2. It lists the contexts from the server, with the ones already holding it ticked.
3. It calls `add_item` with collector `email`.

It talks to the server's API with a token, like any other program. So CODEX holds nothing of it but the `email`
collector.

## Declared configuration

A machine's own configuration, such as its NixOS config, can set CODEX up so it starts connected. Nothing declared is
stored or synced, secrets are only ever file paths, and the user cannot change a declared entry, except a declared
engine's model.

**Code:** `src/shared/declared/` (`model.ts`, `current.ts`), `src/server/declared.ts`, `src/shared/engines/choices.ts`,
`src/web/declared/declared.tsx`

```mermaid
flowchart LR
  Nix["programs.codex.declared"] --> File["declared.json"]
  File -- "read at start,<br/>watch_config on change" --> Read["read_declarations<br/>checks against manifests"]
  Read -- "problems" --> Page["get_declared_config<br/>page only"]
  Read --> Use["use_declared"]
  Secrets["Secret files"] -- "read_secret_from,<br/>each use" --> Use
  Use --> Plugins["Plugin host<br/>with_declared overlay"]
  Use --> Choice["find_engine · find_embedder"]
  Use --> MCP["codex.mcp<br/>cfg-&lt;id&gt; servers"]
```

Built 2026-11-27.

### What can be declared, and where

The file can declare engines, the embedder, the engine that answers, the X-Tasks and Trilium collectors, the Web plugin
and MCP servers, as JSON.

| Host | File |
| ---- | ---- |
| The user's own desktop daemon | `/etc/codex/declared.json` |
| A daemon on another profile (such as a dev run) | None: the window passes it an empty `CODEX_DECLARED_FILE` |
| The server | The file `CODEX_DECLARED_FILE` names, which the NixOS module's `programs.codex.declared` writes |

### Reading the file

`read_declarations` (`model.ts`) checks the file against the plugins' manifests:

- An entry's settings must be its manifest's and fit their fields.
- A secret field is taken only as `<key>_file`.
- An engine's or the embedder's key is taken only as `key_file`, never `api_key_command`.
- An MCP server gets the id `cfg-<id>`, so it never meets one the user added.
- What is wrong goes into `problems`, on the entry or the whole, and only that part is left out.

`keep_declared` reads the file at start, and with X-App `watch_config` when it changes. It then lists each declared MCP
server's tools in the background.

### Reading secrets

Where the store runs, `use_declared` (`current.ts`) sets the declarations and the reader of secret files,
`read_secret_from`:

- It reads the file, trimmed.
- It refuses one that is missing, unreadable, a folder, empty, or longer than a secret.
- It names the file and never its content.

### How each declared part is applied

#### Plugins

The plugin host's storage lays each declared plugin over the stored records as it reads them (`with_declared`):

- the plugin is on, with its settings;
- each secret field is read from its file now;
- an empty `api_key_command` is set when it has a `key_file`.

Before it writes, it puts every declared plugin's record back as stored (`without_declared`). So a toggle or a settings
change never writes a declared value or a secret.

- A file that cannot be read leaves its field empty, and the plugin says it is not set up.
- An engine's or the embedder's key comes from `plugin_key`: the declared `key_file`, read for each run or batch, else
  the key command.
- A key file that cannot be read fails the run with its own plain words (`DeclaredKeyFailure`).

#### A declared engine's model

The declared model is only the default.

- `set_engine_model` keeps the owner's choice for a declared engine in `job_device`, this device's own unsynced table
  (`engine_model:<plugin id>`, `src/shared/engines/choices.ts`).
- The plugin host's storage lays it over the declared `model` as it reads (`with_declared`'s `chosen_models`). So it
  holds from the next reply and after a restart.
- Choosing the declared model again, or an empty one, removes it.
- No other declared field can be overridden, and no declared option turns this on. The model's name only picks among
  what the declared endpoint serves with the declared key.

#### Choices

| Finder | Takes |
| ------ | ----- |
| `find_engine` | The synced `engine` setting when the user has chosen one, else the declared engine (a lone declared engine when none is named). Answering lists it with every other engine. |
| `find_embedder` | The declared embedder over the synced setting |

#### A server linked to a collector

A declared MCP server may name the collector for the same app by its id: `collector`, such as `x-tasks` or `trilium`
(the NixOS module's `mcpServers.*.collector`).

- That field is the only link, never the address or the name.
- `open_collector_sources` gives the collector the server's tool key (`tools_key`, `codex.mcp/mcp_cfg-<id>`), and its
  specialist gets the server's tools (see [Specialists](#specialists)).
- A collector named by a second server, or a value that is not a collector id, is a problem and links nothing.
- A server's own `collector` that names no running collector links nothing either, and the server keeps a specialist of
  its own.
- Servers the user adds in Settings carry no link.

#### MCP servers

`codex.mcp` provides each declared server's tools beside the user's.

- Its record is made at each use, with the token read from its file (`server_record`), so a changed token reconnects.
- Its tools, as listed, are kept in memory on this device alone. `refresh_declared_mcp_server` lists them again.
- `change_mcp_server`, `remove_mcp_server`, `refresh_mcp_server` and `move_mcp_server_here` refuse a declared id.
- `list_mcp_servers` and `get_settings` never show one.
- Its tools are tool plugins like any other: marks, offers and levels in the synced `tool_plugins` and policy settings,
  off and at `proposal` until the user sets them.

#### The page

| Call | What it does | Notes |
| ---- | ------------ | ----- |
| `get_declared_config` | Gives `declared_summary`: each entry's settings, which fields are read from files, the declared servers' tools and every problem, never a file's content | Page-only |
| `refresh_declared_mcp_server` | Lists a declared server's tools again | Page-only |

`src/web/declared/declared.tsx` shows, each marked "Set by this computer's configuration":

- a declared plugin's settings, read-only, in place of its controls;
- the declared engine and embedder in place of their choices;
- a row per declared MCP server, with Refresh and its tools' switches;
- the file's own problems, under Plugins.

## The hosts

CODEX runs on the same base app as every other X-app. The base app handles the database, upgrades, sync and serving
calls; CODEX adds its own background services beside it.

**Code:** `src/app.ts`, `src/server/services.ts`, `src/shared/host.ts`, `tests/shared/layers.test.ts`

```mermaid
flowchart TB
  Store["store.ts"] --> L5["5: maintenance · inbox · items"]
  L5 --> L4["4: policy · conversations · mood · jobs · tools · graph · history"]
  L4 --> L3["3: privacy · search · blueprints · interests · mcp · sources · guidance"]
  L3 --> L2["2: contexts · declared · collectors · embedders · engines"]
  L2 --> L1["1: prompts"]
  L1 --> Base["Base modules<br/>host.ts · devices.ts · activity.ts · rows.ts · settings.ts"]
```

### What the base app does

X-App's base app runs CODEX from `src/app.ts` on every host: the server, the desktop daemon and window, and the page.
On each it:

- opens the database;
- backs it up before an upgrade;
- brings the store up to date;
- syncs it with the paired peers;
- serves its calls.

### What CODEX runs beside it

`codex_services` (`src/server/services.ts`) runs, on the server and in the daemon:

- the collectors;
- the declared configuration;
- the search index;
- the maintenance, with the refresh of the items among its jobs;
- the assistant's jobs;
- the assistant itself, with the desktop's notices.

### The host registry

The store reaches what only a host has through one registry, `src/shared/host.ts`.

| Function | What it does |
| -------- | ------------ |
| `use_host({ ... })` | Sets the assistant, the jobs, the maintenance, the search index, the MCP connector, the declared configuration and the plugins, as each starts |
| `host_part`, `assistant_host`, `mcp_connector` | Read what was set |
| `clear_host` | Clears it; called by tests |

### Layers

The features sit in five layers, lowest first. A feature's code imports from its own layer and those below.

| Layer | Features | What they are |
| ----- | -------- | ------------- |
| 1 | `prompts` | The text written for models |
| 2 | `contexts`, `declared`, `collectors`, `embedders`, `engines` | The data and the plugins |
| 3 | `privacy`, `search`, `blueprints`, `interests`, `mcp`, `sources`, `guidance` | What is read and found |
| 4 | `policy`, `conversations`, `mood`, `jobs`, `tools`, `graph`, `history` | The assistant and what it changes |
| 5 | `maintenance`, `inbox`, `items` | What gathers from all of them |

- Any layer may import a feature's `model.ts`, `schema.ts` and `manifests.ts`, which hold what they share.
- Base modules beside the features (`host.ts`, `devices.ts`, `activity.ts`, `rows.ts`, `settings.ts`) sit below every
  layer.
- `store.ts` sits above all of them, naming the plugins that answer from the database (`add_store_plugins`).
- `tests/shared/layers.test.ts` holds the rule.

## History

History keeps every version of a context and of the graph's entities and links, so any of them can be restored.

**Code:** `src/shared/history/store.ts`, `src/shared/graph/history.ts`

```mermaid
flowchart LR
  Write["Write to a context,<br/>entity or link"] --> CH["create_history"]
  CH --> V[("Versions<br/>synced")]
  V -- "restore" --> Ctx["Context back,<br/>with links whose ends exist"]
```

### What is kept

After every write, through X-App `create_history`, `src/shared/history/store.ts` keeps a version of:

- a context: its row, its memberships, its feeds and the graph's links to it;
- each entity of the graph;
- each link of the graph.

### Restoring

- Restoring a removed context brings back each of its links that is gone while both its ends exist.
- A link still there is left as it is.

### Under sync

- Versions sync.
- Writes that arrive by sync are recorded by the device that made them.


## The assistant

The assistant answers conversations that are kept as items in contexts. An engine plugin writes each reply, and it
reaches CODEX's data only through CODEX's own calls, under the action policy.

**Code:** `src/shared/engines/`, `src/server/engines/`, `src/shared/conversations/`, `src/shared/privacy/`,
`src/shared/policy/`

Built 2026-11-26 on [doc 4](4-merge-with-x-context.md)'s decisions 4 and 5.

```mermaid
sequenceDiagram
  participant P as Page
  participant R as Run (conversations/run.ts)
  participant S as Screen (privacy)
  participant E as Engine
  participant Po as Policy
  participant St as Store

  P->>R: send_message
  R->>S: instructions and turns, screened for the engine
  R->>E: run(request, signal)
  loop each round (at most 20)
    E->>R: tool call through call(name, args)
    alt read
      R->>St: run the call
      St-->>S: result screened, fenced, run maybe tainted
      S-->>E: result
    else change
      R->>Po: level, or proposal if the run read outside content
      Po-->>E: done, waiting, or refused
    end
  end
  E-->>R: text, reasoning, notices, usage, done
  R-->>P: conversation events, answer kept at the end
```

### Engines

An engine is a plugin that turns a conversation and a set of tools into a streamed reply. It never touches the store,
MCP or the settings itself: every tool call goes back through CODEX.

**Code:** `src/shared/engines/engine.ts`, `src/shared/engines/direct.ts`, `src/shared/engines/fitting.ts`,
`src/shared/engines/store.ts`, `src/server/engines/`, `src/web/engines/`

```mermaid
flowchart LR
  Run["Run"] -- "request: instructions,<br/>turns, tools" --> Fit["fitting.ts<br/>fit to context"]
  Fit --> Engine["engine.run"]
  Engine -- "events" --> Run
  Engine -- "call(name, args)" --> Run
  Engine --> Direct["direct loop<br/>codex.anthropic · codex.openai"]
  Engine --> SH["codex.smartharness"]
  Direct --> Endpoint[("Model endpoint")]
  SH --> Endpoint
```

#### The engine contract

An engine is an X-App plugin providing an `engine`, beside the collectors in the same plugin host. It has a label, a
`model()`, and `run(request, signal)`, which gives back an async iterable of events.

| Event | What it carries |
| ----- | --------------- |
| text | the reply's words |
| reasoning | a reasoning model's thinking: shown while it streams, kept with the reply, never sent back |
| notice | a note for the user, such as their message shortened to fit |
| tool call started | the call |
| tool result | its result |
| usage | what the request cost |
| done | the final text |
| error | a plain message, with the raw `detail` behind it |

The request holds:

- CODEX's instructions;
- the conversation so far, as user and assistant turns;
- the tools: their definitions, a `core` set of the same calls for a small context, and a `call(name, args)`.

An engine may run its own tool loop, as long as every tool call goes through that `call`. The `engine` setting names
the one that answers, by the id it is provided under.

#### The bundled engines

Both bundled engines (`src/server/engines/`) run on one direct loop (`src/shared/engines/direct.ts`), ported from the
pre-merge assistant. The loop:

- streams each round;
- gives up after 20 rounds, with a last round offered no tools;
- fails a reply that repeats itself.

| Engine | Reaches | Notes |
| ------ | ------- | ----- |
| `codex.anthropic` | Claude, through the official SDK | never sends a temperature; never asks for thinking, so streams no reasoning; turns a refusal into an error |
| `codex.openai` | any OpenAI-compatible endpoint | streams a reasoning model's `reasoning_content` as reasoning |

Each plugin's settings hold its model, context size, the tools offered and an API key command. The command's first
line of output is the key; it is read for each run and kept nowhere. The engines need Node, so they are bundled where
the store runs, by `load_collectors`, and never in the page.

#### Fitting a request into the context

`src/shared/engines/fitting.ts` runs before every round.

**The room for the conversation** is the context size, less:

- the instructions;
- the tool definitions as sent;
- a reserve for the reply: the most wanted, 4,096 tokens, or a quarter of the context, never under 512;
- a margin: 5%, at least 256 tokens.

**Estimating tokens:**

- 2.5 characters a token until the engine reports what a request cost.
- From then on, the estimate follows what that engine, endpoint and model report: a smaller ratio is taken at once, a
  larger one moves it halfway, and it is used at 92% of the ratio so followed.
- A request refused as too large counts at 90% of what it measured (or a quarter fewer characters a token when the
  engine does not say), so it is fitted tighter at once and loosens again as reports show room.
- The estimate is kept in memory while the store runs. Engine settings are the user's alone, so it is not written
  there.

**When the conversation does not fit,** these steps are taken in order until it does:

1. Tool results of earlier rounds are blanked, oldest first. Each becomes a line naming its tool and call id and, when
   `read_tool_result` is offered, how to read it again with that tool.
2. Over-long earlier messages are shortened in their middle, longest first and alike, each keeping at least 1,500
   characters, with the same marker.
3. Whole turns go, oldest first, with one line added to the instructions saying so.
4. The latest round's tool results go.
5. The newest user message is shortened in its middle, with a marker saying how much, for that request alone.

The reply asked for is the most wanted, capped by what is left.

**When nothing is sent:** below 512 tokens left, or when the newest message would keep under 200 characters. The user
is told to raise the context size or start a new conversation.

**When the engine still refuses:** a request refused as too large is fitted again once, with the size the engine
counted (or a quarter fewer characters a token). The loop tells the user, as notices, what was shortened and what was
left out. The stored messages never change, so an over-long message cannot keep a conversation failing.

#### Tools offered: the core set

The engine offers the core set (`core_tools` in `policy.ts`) when either:

- every offered call's definition and the instructions would take half the context or more (estimated as
  `fitting.ts` does); or
- the plugin's **Tools offered** is **Core set**.

Otherwise it offers every offered call. The core set holds, each with a one-line description and its fields'
descriptions left out:

- the four reads `list_contexts`, `get_context`, `get_item`, `search_index`;
- the source reads `search_collector` and `get_source_item`;
- `add_item` and seven other changes;
- the graph's reads `get_node_links` and `list_graph_proposals`, and its three proposing calls;
- `get_blueprint` and the blueprints' two proposing calls;
- `propose_interest` and `set_mood`.

The core set is the same calls under the same policy. A test holds it to a written list, as it does the whole set.

#### Failures

`src/server/engines/errors.ts`, on X-App's `explain_endpoint_failure`, puts failures in plain words, with the raw text
as `detail` shown under Details:

- an endpoint that cannot be reached or does not answer in time (named by host and port only);
- a request too large;
- an unknown model;
- a refused key;
- rate limiting;
- a key command that failed (never what it printed);
- a reply cut off at its limit, or one that spent it all thinking;
- anything else: the engine could not answer, with the raw text behind Details.

Text shaped like an API key, and the key itself, never reach a message.

#### Choosing the model

The `engines` feature (`src/shared/engines/store.ts`) has no tables. An `Engine` may give `list_models(signal)`, which
`codex.openai` and `codex.smartharness` do with X-App's `list_endpoint_models` (`endpoint_models`):

- `GET <endpoint>/models` (OpenAI's own when the endpoint is empty);
- the key read as for a run (`plugin_key`) and sent only as a bearer token;
- five seconds at most, at most 500 ids.

Each model keeps a `state` when the server says one: a llama.cpp router's `status` (`{ value: "loaded" | "loading" |
"unloaded" | "failed" }`, or a plain word), or a `loaded` switch; empty otherwise.

Any failure gives an empty list with a plain `problem` naming the endpoint by host and port, never the key: unreachable,
a refused key, another status, an answer not `{ data: [{ id }] }`, an empty list, or a key command that fails.

| Call | What it does | Notes |
| ---- | ------------ | ----- |
| `list_engine_models(plugin_id)` | the list, with the model in use and the declared one | open to tokens like `get_assistant_status`; no engine is offered it |
| `set_engine_model(plugin_id, model)` | sets the model: one line of at most 200 characters | page-only; kept in the engine's synced settings for the user's own engine, or on this device for a declared one (see [Declared configuration](#declared-configuration)) |

The page writes the user's own engine's model through its plugin host (`choose_model`), as every other plugin
setting, so the records it writes whole keep it.

**On the page:**

- Settings shows the engines' rows with `EngineSettings` (`src/web/engines/`), laid out as X-App `PluginSettings` but
  with Model as an X-App `ComboField` over the list, kept on Enter, a pick or leaving the field.
- A declared engine's row shows its model the same way, with a button back to the declared one.
- The pane's head (`PaneModel`) shows a compact `Select` of the list beside the engine when there is one, and the model
  as text when not.
- While the chosen model is listed as not loaded (or was just chosen where the server does not say), the head says the
  first reply may take a minute or more to load it.
- The list is asked when the model changes and when a reply ends, not on every change.
- Each kept answer records its engine and model, which the transcript shows under it.

### The SmartHarness engine

An experimental engine that works each message as SmartHarness's task tree, one narrow step per model call. It uses
only CODEX's tools, under the same policy, and keeps nothing of its own.

**Code:** `src/server/engines/smartharness.ts`, `src/server/engines/tool_bridge.ts`, `stubs/node-llama-cpp`

Built 2026-11-27 on doc 4's step 9.

```mermaid
flowchart LR
  Run["CODEX run"] --> Tree["TaskTreeRun<br/>no knowledge store"]
  Tree -- "harness_model" --> Client["make_openai client"]
  Client --> Endpoint[("llama.cpp / Ollama")]
  Tree -- "mcp__codex__name" --> Bridge["tool_bridge.ts<br/>MCP on 127.0.0.1"]
  Bridge -- "call" --> Run
  Run --> Policy["Action policy,<br/>screen, hosted log"]
  Tree -. "refused" .-> Builtins["no_builtin_toolbox"]
```

| Piece | CODEX gives it | SmartHarness's own, not used |
| ----- | -------------- | ---------------------------- |
| Model | `harness_model` over `make_openai` | GGUF via `node-llama-cpp` (stubbed) |
| Tools | the run's offered tools through the `codex` MCP server | web, file and test tools |
| Memory | none (`null`) | knowledge store, skills, agents |

#### The plugin and its settings

`codex.smartharness` is bundled by `load_collectors` beside the two direct engines and is off until its row is turned
on (`enabled_by_default: false`). It provides the engine `smartharness`, labelled SmartHarness. Its settings:

- endpoint and model, as for `codex.openai`;
- context size;
- the longest step (`max_tokens`, at most half the context);
- levels of subtasks, most tasks and tool calls a task, each held within what SmartHarness accepts (`harness_limits`);
- the tools offered;
- an API key command, read for each run as for the others.

`is_local()` is `is_local_endpoint` of its endpoint.

#### Loading SmartHarness

SmartHarness is loaded on first use:

- The package (`@x-tech-laboratories/smartharness`, a git dependency pinned to a commit, with its `dist/` committed) is
  imported by `run`, so CODEX starts without loading it. A failed import is an error saying it is not installed.
- Its dependency `node-llama-cpp` is overridden by the stub in `stubs/node-llama-cpp` (root dependency
  `file:./stubs/node-llama-cpp`, override `$node-llama-cpp`), which throws if loaded. The harness imports it only to
  run a GGUF file, which this engine never asks.
- So CODEX's install grows by about 9 MB and 70 packages, rather than the 775 MB of llama.cpp builds (linux x64 with
  its CUDA and Vulkan builds).
- `package.json` also lists SmartHarness's own runtime dependencies (`@modelcontextprotocol/sdk` 1.x, `sqlite-vec`,
  `yaml`). The nix builds prune with importNpmLock's patched lock and copy each linked dependency out of its store
  path, and prune keeps only what a root package names.

#### The model

The model is CODEX's `ChatModel` from `make_openai` (the `codex.openai` client), adapted by `harness_model` to
SmartHarness's `ChatModel`:

- messages and tool calls are converted both ways;
- `tool_choice: "none"` sends no tools;
- a step's `response_format.schema` is sent as the request's `json_schema`, which `openai_request` puts in
  `response_format: { type: "json_schema" }` for llama.cpp's server and Ollama to hold as a grammar;
- each completion's usage is a `usage` event, so every model call is a round to a background job's limits.

#### The run

The run is SmartHarness's exported `TaskTreeRun`, not `executeTaskTree`, which always builds SmartHarness's own toolbox
and knowledge store from its settings. It is given:

- **request:** the newest user message;
- **`instructions`:** CODEX's instructions, followed by as many earlier turns as fit, newest kept first and each
  shortened to 1,500 characters (`harness_input`). Both take at most 40% of the context at 2.5 characters a token.
  Instructions alone over that are an error asking for a larger context; a notice says when turns are left out;
- **knowledge store:** none (`null`), so it recalls, records and queues nothing;
- **agents:** none;
- **mode** `auto`, **trust** `user` (CODEX's policy lowers a tainted run itself);
- file writes and tests off, `confirmActions` off and no clarification callback, so a question the tree would ask
  becomes a stated assumption;
- the abort signal.

A subclass returns no skills for any task, so no guide file under the user's config folder is read, and no search
results, so its automatic web search never runs.

#### Tools through one MCP server

Tools reach the tree only as one MCP server, `codex` (`tool_bridge.ts`):

1. The run's offered tools (`offered_tools` with the plugin's tool set) are served by `@modelcontextprotocol/server` on
   `127.0.0.1`, at a port the system picks.
2. The server sits behind a bearer token of 32 random bytes made for the run, refuses any other path, and is closed
   when the run ends.
3. SmartHarness names the tools `mcp__codex__<name>` and offers them to tasks that act.
4. Each call goes through the run's `call`, so the action policy, fencing, tainting, screening and the hosted log apply
   as for every engine. It is streamed as `tool_call` and `tool_result` events, the call reaching the run's record
   before the policy decides it.

In place of SmartHarness's toolbox the run gets a stand-in with no tools (`no_builtin_toolbox`) that refuses any name
(`web_search` finds nothing), so its web, file and test tools are never offered and cannot run. Two tests hold this:

- one fails if any model request offers a tool not in the run's list;
- another checks that the model naming each built-in runs nothing.

#### Events

- Each step's label (`Task 1.2 · Deciding`) and what it streams are `reasoning`, so the Thinking row shows the tree
  working; a reasoning model's own thinking is too.
- The answer is one `text` and `done`, after a `notice` saying how many tasks met their deliverable and how many model
  calls it took.
- A stop is "Stopped.".
- A model failure is put in plain words by `explain_failure`, with keys hidden; SmartHarness's own refusals are said as
  they are.

### Conversations and runs

A conversation is an item like a task or a note, kept in one or more contexts. Sending a message starts a run that
streams the reply to every open page and keeps the answer when it ends.

**Code:** `src/shared/conversations/` (`records.ts`, `run.ts`, `instructions.ts`, `model.ts`, `specialists.ts`,
`task_list.ts`)

```mermaid
erDiagram
  conversations ||--o{ conversation_messages : holds
  conversations ||--|| items : "is item conversation:id"
  items ||--o{ context_items : "placed in"
  contexts ||--o{ context_items : holds
  conversations ||--o{ proposals : "waits in"
```

#### Tables and items

`src/shared/conversations/` keeps two synced tables:

- `conversations`: an id, the title the user gave (empty while it goes by its first message clipped to 80
  characters), and when it was made;
- `conversation_messages`.

Each conversation is an item (`records.ts`):

| Where | What it holds |
| ----- | ------------- |
| `items` | `conversation:<id>` from the `conversation` collector, kind `conversation`; its title; its latest exchange clipped as the snippet; `codex://conversation/<id>` as where it opens; when it was last used, in its detail. Rewritten whenever a message is kept or it is renamed |
| `context_items` | its place in each context, with a note |

So every view, History, "also in" and search take it as they take any item. One started with no context named is
Global's.

A message is one of:

- the user's;
- an answer, with the engine, model, tool calls with their results, thinking, an error in plain words and its raw
  detail, notices and token counts;
- an event, such as an approved change.

#### Thinking

**While it streams:** a reasoning model's thinking streams to open pages as `reasoning` events and gathers in the
run's state as `thinking`, a list of stretches `{ text, text_at, calls_before }` (`ThinkingPiece` in `model.ts`).

- A new stretch begins whenever text or a tool call came since the last one (`add_thinking`, which the page's
  `next_run` uses too).
- Each stretch keeps how far into the reply's text it came, as a call's `text_at` does, and how many of the reply's
  calls came before it, which orders it among calls made at the same place.

**When the run ends:** the stretches are kept on the answer's `thinking` column (a JSON list, migration
`20261127230412_thinking`).

- They are moved back by the spaces the kept text lost at its start (`thinking_placed_in`).
- They are kept whole and with no size cap, so they sync with the message and go wherever it goes.
- The synced setting `keep_thinking` (on unless set to false; Settings → Assistant → Engine → **Keep thinking**) turns
  that off: thinking still streams and stands in the run, but the answer keeps none.

**A specialist's thinking** is kept the same way on its `ask_` call's own `thinking`, placed among its nested calls. Its
text is not kept, so `text_at` is 0. While it runs:

- open pages hear it start (`specialist_started`, with its label);
- its thinking and text stream to them as `specialist_reasoning` and `specialist_text` events, tagged with the ask
  call's id and how many of its calls came before;
- `stream_throttle` (`specialists.ts`) joins the pieces and sends them at most every 200 ms. The thinking is kept on
  the ask's call as each piece is sent, and all of it is sent before the ask's next `tool_result`, so a page loading
  the run and the events after it agree;
- the text only ever reaches the page: nothing of it is stored or sent to an engine.

**Thinking is never sent back:**

- `screened_turns` builds every engine's conversation from the messages' text alone, which a test holds for the
  Anthropic, OpenAI-compatible and SmartHarness engines.
- It is not indexed for search.
- Being the model's own text derived from the conversation, it carries the answer's `sources` like the text beside it.

#### The calls

| Call | What it does | Notes |
| ---- | ------------ | ----- |
| `list_conversations(context_id?)` | a context's conversations (Global's for null), most recently used first, each with whether a reply is being written in it | read |
| `get_conversation(id)` | the messages, the proposals and the run still going | read; a page opened mid-reply catches up |
| `send_message(context_id, message, conversation_id?)` | keeps the user's message and starts a run (`run.ts`), answering at once with both ids | see below |
| `stop_reply` | stops the reply being written | |
| `rename_conversation` | renames it | an empty title goes back to the first message |
| `delete_conversation` | takes it out of every context, with its messages and proposals, and keeps its item marked missing | so History can still put a context back |

For `send_message`:

- `context_id` is the context the user has open, which the engine is told about.
- The conversation is the one named; for null, a new one in that context (Global for a null context); left out, the
  context's most recently used one that is not a background job's.

#### A run

1. There is one run at a time per conversation, held in memory where the store runs.
2. As the engine streams, the run sends `conversation` events on the host's event stream: the server's `api/events`
   for a browser, and the daemon's, which the main process passes to the window as a `conversation` event
   (`PageApi.on_conversation`).
3. When the run ends, its answer is kept (unless the conversation was deleted meanwhile) and `changed` is announced.

#### Removing a context

Removing a context removes the conversations no other context holds, with their messages, proposals and any reply
being written there. `when_items_left` in the contexts store tells the conversations feature which items a removal left
in no context. A conversation also held elsewhere stays. History brings a context back without the deleted ones.

#### Conversations from before items

Before conversations were items, there was one per context, keyed by the context's id, and `general` for when none was
open. Opening the store, and every write after, adopts any messages or proposals whose conversation has no row
(`adopt_stray_conversations`):

- each becomes a conversation under the same id, in the context of that id when it exists, or in Global;
- so the general one and those of removed contexts are kept, and empty ones were never rows;
- the same adoption takes in what a device still on that shape syncs.

#### The instructions

`instructions.ts` builds what each run is told, in this order:

1. Who the engine is, and today's date.
2. In any context but Global: Global's notes, as the user's standing guidance for every conversation.
3. The context the pane is open on: its name, its place in the tree and its notes.
4. The contexts inside it: at most 20, in 1,000 characters.
5. Its items: at most 30, in 3,000 characters.
6. Its other conversations, by title alone, as CODEX's own items.

**Listings:** each listing ends with how many more there are and which call lists them. Item titles, snippets and notes
go inside an `<untrusted-data>` fence (X-App's `untrusted_text`, which also blanks sentences that give orders).

**Global:** with no context named, the context is Global, described as the root from which search and the tools cover
everything.

**Notes:** Global's notes and the open context's notes are the user's text, so they go outside the fence.

- Global's notes past 1,500 characters (`longest_global_notes`) are cut, with a line saying `get_context` with id
  `global` gives the rest. This holds in Global itself as well, so long notes still fit.
- The open context's own notes go in the same way (`context_notes_of`): whole up to 1,500 characters, otherwise cut
  with a line naming `get_context` and its id. This holds since 2026-11-30; before, they went in whole however long.

**Conversation items:** a run never sees a conversation item's latest exchange. The screened reads give it the title
and notes only, and the `conversation` collector counts as sendable and trusted.

### Sources: privacy and trust

Each source has two switches: whether a hosted engine may see its items, and whether its text is trusted. A run
screens everything it reads against them, and the settings that control this can be changed only from CODEX's own
page.

**Code:** `src/shared/privacy/` (`screen.ts`, `results.ts`), `src/shared/page_api.ts`,
`src/shared/conversations/task_list.ts`, `src/shared/conversations/plan_run.ts`

```mermaid
flowchart TB
  Read["A read's result"] --> Hosted{"Hosted engine?"}
  Hosted -- "yes" --> Send{"Source marked<br/>send_to_hosted?"}
  Send -- "no" --> Withheld["Withheld, with a line<br/>saying how many"]
  Send -- "yes" --> Kept["Let through"]
  Hosted -- "no" --> Kept
  Kept --> Trust{"Source marked<br/>trusted?"}
  Trust -- "no" --> Tainted["Fenced; run has read<br/>outside content"]
  Trust -- "yes" --> Plain["Not fenced"]
  Withheld --> Log["hosted_sends log"]
```

#### The two marks

`src/shared/privacy/` gives each collector plugin two marks, both off until turned on:

| Mark | Means |
| ---- | ----- |
| `send_to_hosted` | its items may reach a hosted engine |
| `trusted` | reading its items does not mark the run as having read outside content |

- They are kept by plugin id in the synced `source_marks` setting. Each app read through the item calls is kept by its
  own key, `codex.items/app.<id>` (see [Apps answering the item calls](#apps-answering-the-item-calls)).
- They are set with `set_source_mark`, which answers only the page.

#### Local or hosted

An `Engine` says whether it is local with `is_local()`; one that does not say is hosted.

- `codex.anthropic` is always hosted.
- `codex.openai` is local while its endpoint's host is loopback or a private-network address (X-App's
  `is_local_endpoint` in `endpoints`).

#### The screen

Each run opens a screen (`privacy/screen.ts`) with the marks as they stand and whether its engine is hosted.

- The instructions and every offered read that can carry other apps' text pass through it. `privacy/results.ts` holds
  one screener per such call, and a test holds that list to the policy's.
- For a hosted engine, entries from a source without `send_to_hosted` are taken out: items, followed feeds, a context's
  source group, a collector's search or feeds, a refresh's problem line, and messages found by search.
- One line after the result says how many were withheld, of what (items, messages, feeds and so on), from which source
  and why.
- The screen notes what each read let through. Only a source without `trusted` marks the run as having read outside
  content; a result with none of it left is not fenced and lowers nothing.

#### The hosted log

At the end of a hosted run, `hosted_sends` keeps its time, engine, model and the counts per source sent and withheld
(never the items). It is pruned to `hosted_log.keep_days`, 90 by default, and `list_hosted_sends` reads it for
Settings.

#### Sources on messages and proposals

Each `conversation_messages` and `proposals` row has a `sources` column: a JSON list of the collector ids whose content
its run had read.

- It is the screen's included sources, which take in the sources of the earlier answers the run was replayed.
- A proposal adds the collector its arguments name, and the collector of an item it names by id, whose title its
  summary quotes.
- `["*"]`, the column's default, means not recorded, as on every row kept before 2026-11-26.
- The user's own messages are written with `[]` and are always theirs.

How the column is used:

- `turns_of` replaces, for a hosted engine, any answer or event carrying a source it may not be sent with one line
  saying so, and notes it on the run's screen for the log.
- An answer or event replayed whole counts as reading its sources again, so one that drew on a source not marked
  trusted taints the run as reading that source would.
- The index stores each document's sources, so `search_index` screens message hits the same way, and a hosted embedder
  is never sent them.

#### Settings only the user may change

The settings that keep the user in charge are `user_only_settings` in `page_api.ts`: `action_policy`, `source_marks`,
`engine`, `embedder`, `hosted_log.keep_days`, `plugins` and `item_sources`. They are written only from the page.

| Path | How it is held |
| ---- | -------------- |
| API and MCP | `is_user_only_setting_write` is the rule CODEX gives X-App `page_only_calls`, so the server's sign-in refuses `set_setting` on any of them to every token, and both MCP endpoints refuse it, as they refuse the page-only calls |
| Sync | the server's `register_sync_routes` takes a change to one of these rows (`device_only`) only from the user's own devices, a token the device sign-in made, and refuses the whole exchange, and any replace, to a program's token |
| Backups | see below |

Full tokens made before X-App 0.84.0 kept their kind cannot be told apart, and count as devices. Your account marks
each device's token, so an older program token can be revoked.

**Backups** honour the same rule:

- X-App's base app serves them at `/api/backups/<method>`, for an admin.
- It refuses its `user_only_backup_calls` (`restore_backup`, `remove_backup` and `set_backup_schedule`), by the route's
  decoded name, to every request not made by a session or the trusted proxy.
- So no token, an admin's or a device's included, can restore a crafted backup over the settings above, delete
  backups or schedule fewer kept.
- Listing, taking a backup and reading the schedule stay open to an admin's token.
- No backup call is in the api spec, so neither MCP endpoint offers one.
- The desktop daemon serves its backups only over its socket to the window.

#### The task list

A conversation keeps the assistant's task list for the job in hand (`conversations/task_list.ts`, the `task_list`
column): its steps in order, each with its status and a short note of what was decided.

| Status | Means |
| ------ | ----- |
| `todo` | to do |
| `doing` | under way |
| `waiting` | waiting for the user's answer |
| `done` | finished |
| `failed` | did not work |
| `skipped` | skipped |

- A run neither isolated nor kept to a few named tools is offered `set_task_list`, which replaces the list through
  `set_conversation_task_list` and gives it back.
- A specialist it asks keeps the same list, told in its instructions how to work through it and what it holds so far.
- A run starts with any list an earlier reply left open in its instructions.
- After each of its other calls the run is told where the list stands, or, a few calls into a job with none, to write
  one.
- Every run's and specialist's instructions say to work one step at a time, and to decide on one entry of a list before
  reading the next.
- A reply that stops short with steps open says to send "carry on".
- The pane shows the list above the message box, with Clear.

#### Plan-first runs

A plan-first reply first asks the engine for a plan of steps, then carries each step out with a fresh, narrow model
call, and answers last from what the steps found.

Built 2026-11-30 on doc 2, "How does it plan a job?".

**When it applies:** with the synced setting `plan_first` on (on unless false; Settings → Assistant → Engine → **Plan
first**), a conversation's reply that is neither a background job's, isolated nor kept to named tools runs through
`plan_engine` (`conversations/plan_run.ts`).

- `plan_engine` wraps the engine the settings name and makes every model call a fresh call of it.
- `drive` records and streams its events as it does any engine's.
- Every specialist call still goes through the run's tools and the action policy.

```mermaid
flowchart LR
  Msg["User's message"] --> Plan["Plan<br/>set_plan, up to 3 repairs"]
  Plan -- "no plan" --> Loop["Engine's own loop"]
  Plan --> Steps["Steps in waves<br/>agent · think · compute"]
  Steps -- "ask_user" --> Wait["Question; plan_state kept"]
  Steps -- "plan / replan" --> Plan
  Steps --> Answer["answer step"]
  Wait -- "next message" --> Steps
```

**1. Plan.** The engine is asked with:

- `planner_instructions`: the run's `ask_` tools as labels, each with its description's first sentence;
- today, and the last four turns cut to 400 characters;
- the user's message alone as the conversation;
- `set_plan` as its only tool.

`check_plan` mends and checks what it sends. `mend_plan` puts right a missing answer step, a question or think step
written as a specialist, a step with no `gives`, `gives` on a question, and a list op's parts in `args`. A refused plan
goes back as the tool's error, so the repair is the engine's own next round, at most three. With no plan kept, or no
`ask_` tools offered, the reply runs the engine's own loop, with a notice.

**2. Steps** run in order, each kept as a task-list entry (`show`).

| Step | How it runs |
| ---- | ----------- |
| `agent` | calls its `ask_` tool with the brief alone (`plan_step`: no user's message pinned, no task list for the specialist) and the step's shape as the JSON to end its answer with. The last JSON object in the answer is read into the shape (`conform`), or, failing that, read out of it by a fresh call |
| `think` | a fresh call with only its instruction and the values it reads, answering through a `give` tool whose schema is the step's shape |
| `compute` | runs in code |
| `plan` | plans the rest from its values, at most three plans deep |
| `ask_user` | ends the reply with its question and keeps the plan (see below) |
| `answer` | the last step (see Ends) |

- A step whose `when` does not hold is skipped, its value read as empty.
- `for_each` runs a step once per item; its output is the list of theirs.
- A reference in a step's text is named, not filled in (`“note.title”`). The values it reads go below it inside the
  untrusted fence, so text from other apps never mixes with the step's own words.
- The user's own words go in as written, through `{{request}}`.

**3. Ends.** The `answer` step is a fresh call with `answer_instructions` (identity, today, mood), no tools, the user's
message, one line per step on what it came to, and the values it reads.

| Ending | What happens |
| ------ | ------------ |
| `stop_if_empty`, or a failed step with `on_fail` `stop` (the default) | the plan ends there and answers from what was found |
| `on_fail` `skip` | the step is read as empty |
| `on_fail` `ask_user` | the reply answers asking how to go on |
| `on_fail` `replan` | it plans once more from the steps' statuses |

An `ask_user` step keeps the plan, the values found, where it stopped and each step's status in the conversation's
`plan_state` column (`conversations/plan_state.ts`). The column syncs with the conversation and is cleared when the
user answers, so the user's next message there is the answer and carries the plan on, even after a restart.

**Size.** The values a step reads go below its text, each cut to its share of 1,500 tokens (`value_budget_tokens`),
with a line in the call saying how much was left out and a notice to the user naming the references cut.

**At once.** An engine may say how many calls it takes at once (`concurrent_calls`).

- Hosted direct engines say 4; an engine on this computer or the user's network says nothing and is asked one at a
  time.
- Steps next to each other in a plan with the same wave, so none reads another's output, run together up to that
  number, never two for one specialist (changes to one app go one at a time).
- A `for_each` step runs its items a few at a time only when the plan gives `parallel`.
- Their events interleave in the reply as they come.

**Task list.** The pane shows the plan's steps as `doing` while they run, `waiting` for the question asked, `done`,
`failed` with why in the note, and `skipped` for a step whose condition did not hold or that the plan ended before.

**Not yet:**

- a `call` step fails, since the planner is offered no direct tools;
- a call's fixed part (instructions and tools) is not counted in its size, only the values;
- the plan keeps no record of what ran beyond the task list.

### Tools and the action policy

The assistant's tools are CODEX's own calls. Reads run at once; every change has a level the user sets, and asks
first until the user sets another. Every change it makes can be undone from the page.

**Code:** `src/shared/policy/` (`policy.ts`, `undo.ts`), `src/shared/conversations/results.ts`,
`src/shared/page_api.ts`

```mermaid
flowchart TB
  Call["Engine asks for a call"] --> Kind{"Read or change?"}
  Kind -- "read" --> RunRead["Runs at once;<br/>screened and fenced"]
  Kind -- "change" --> Tainted{"Run read<br/>outside content?"}
  Tainted -- "yes" --> Proposal["Proposal:<br/>waits for the user"]
  Tainted -- "no" --> Level{"Level"}
  Level -- "restricted" --> Refused["Refused"]
  Level -- "proposal" --> Proposal
  Level -- "auto / background" --> Applied["Applied, with undo"]
  Proposal -- "approve" --> Applied
```

#### Which calls are tools

The tools are the contexts feature's calls (contexts, items, collectors and feeds, `move_item` and
`add_item_to_contexts` among them), built from their api specs, less export, import and the card layout calls
(`src/shared/policy/policy.ts`). The policy's own calls and the conversations' are never offered.

#### Reads

- A read runs at once.
- What it gives back is fenced, unless it is only the user's own words (`list_contexts`, `list_collectors`) or holds no
  other app's text once screened.
- Holding text from a source not marked trusted marks the run as having read outside content, as does such an item in
  the open context's instructions.

#### Change levels

Every call that changes something has a level in the synced `action_policy` setting, `proposal` until the user sets
another:

| Level | In a conversation |
| --- | --- |
| `restricted` | refused; the engine is told it is not permitted |
| `proposal` | kept in `proposals` with a plain-words summary, for the user to approve or reject; the engine is told it waits |
| `auto` | run, recorded on the call as made by the engine at auto |
| `background` | as auto; the only level a background job with nobody present may act on |

Two rules override the level:

- Once a run has read outside content, every change it asks for becomes a proposal, whatever its level.
- A drop of a graph link (`propose_link_drop`, under [Engines and the graph](#engines-and-the-graph)) is a proposal at
  every level, with reason `drop`.

#### Approving and rejecting

1. Approving (`resolve_proposal`) runs the call through the store as the page would, so History records it.
2. It adds an event to the conversation saying the user approved it and what came back.
3. Rejecting adds an event saying so.
4. The engine reads those events at the start of the user's next message.

`resolve_proposal`, `set_action_level` and the privacy feature's `set_source_mark` answer only the page.
`page_only_methods` in `page_api.ts` marks their specs `page_only` (X-App `api_spec`), so:

- the server's sign-in refuses them to every bearer token;
- the daemon takes them over its socket from the window;
- neither MCP endpoint lists them;
- the OpenAPI document marks them `x-page-only`.

#### Tool results

`src/shared/conversations/results.ts`. Each `ToolContext` keeps every call's whole result in memory for the life of the
run, by call id, with whether it was fenced, the sources it carried and whether it lowered the run.

- The call id is the engine's own, which `EngineTools.call` is handed, made unique; the direct loop also numbers
  repeated server ids apart.
- Nothing more is written to the store: the message keeps each call's result as the engine was shown it, as before.
- What is kept is the result after screening, so a hosted engine never gets back what it was not sent.

**Long results.** A result longer than `max_result_chars` (12,000) is shown cut, with this after the fence:

```
[Cut at 12,000 of 48,213 characters. For the rest call read_tool_result with call_id "…" and offset 12000, or call … again with narrower arguments.]
```

**`read_tool_result(call_id, offset?, length?)`:**

- is offered to every run and every specialist, in the full and the core set, with a one-line description;
- is not a store call and asks no level;
- gives a slice of at most 12,000 characters, fenced as the original was, and a line with the next offset or saying it
  is the end;
- lowers the run when the original did, and is noted as a read for proposal evidence;
- for an unknown id, is an error listing the ids kept.

A specialist's context keeps its own results, so it reads only its own calls'. The run asking it reads only its own
(the ask's answer among them).

#### Evidence on a proposal

A proposal keeps its `evidence` (a JSON column):

- `asked_by`: the user's message that asked for it;
- the run;
- each read the run made before proposing, by its tool call's id, with its name and arguments, the sources it carried,
  and an excerpt of what came back only when every one of those sources is marked for hosted engines (as graph
  evidence is kept);
- `seen`: the sources whose content the run had in front of it, in its instructions or through a read.

The card folds it under "Why, and from what". Its "From" line names only `seen`, and is left out when that is empty.

#### Undo

Every applied change, approved or made at auto, keeps an `undo` on its tool call (`policy/undo.ts`): the contexts
History recorded it touching, each by the version it made and the version before (none for a context it made), with
its summary.

| Call | What it does | Notes |
| ---- | ------------ | ----- |
| `list_change_undos(conversation_id)` | says for each change whether it can still be undone | read |
| `undo_change(message_id, call_id)` | restores each version before, parent contexts first, or removes a context the change made; marks the call undone and adds an event saying so | page-only like `resolve_proposal`; never offered |

A change cannot be undone:

- once a context it touched has changed since (its own rows; a link to it does not count);
- once History has pruned a version it needs;
- when it touched nothing History keeps, such as a refresh, which the row says instead of offering Undo.

### Tool plugins

Tool plugins give the assistant ready-made tools beside CODEX's own calls. Each tool says whether it changes something
and whether it sends what it is given outside this computer, and CODEX runs every call under the same rules as its own.
Two plugins are bundled: Web, and one that turns MCP servers into tool plugins.

**Code:** `src/shared/tools/`, `src/shared/collectors/tool_plugins.ts`, `src/shared/mcp/`, `src/server/tools/`,
`src/web/tools/ToolSettings.tsx`, `src/web/mcp/McpServers.tsx`

Built 2026-11-27 on doc 4's decision 5.

#### The provider

`tools` is a fourth plugin provider beside `collector`, `engine` and `embedder` (`src/shared/tools/tool.ts`):

| Field | Holds |
| ----- | ----- |
| label | the plugin's name |
| `own_words` (optional) | its descriptions are the author's own and are not fenced |
| `description` (optional) | what the whole plugin is for, shown by its specialist's `ask_` tool |
| `tools()` | the tools offered now: each a name, a plain-words description, a JSON Schema for its arguments, `changes` and `sends_outside` |
| `call(name, args, signal)` | answers with text |

- A tool that leaves out `changes` or `sends_outside` is taken to change something and to send outside.
- Like engines, tool plugins need Node and are bundled where the store runs, by `load_collectors`. The page has their
  manifests only.

#### Naming and loading

`open_tool_plugins` (`collectors/tool_plugins.ts`) reads every tool provider through the plugin host, each under its key
`<plugin id>/<provider id>`.

- Each tool is named `<namespace>__<tool>`: the provider's id made safe as the namespace, then the tool's own name made
  safe, cut with a hash at 64 characters.
- CODEX's own calls never hold `__`, so a tool cannot shadow one. Of two tools named alike, the first is kept.
- A plugin whose `tools()` throws or takes over 15 seconds is listed with its problem and no tools.

#### Marks and settings

The synced setting `tool_plugins`, one of `user_only_settings`, holds per plugin key:

| Setting | Meaning | Unset reads as |
| ------- | ------- | -------------- |
| `send_to_hosted` | may be sent to a hosted engine | on only for the bundled Web plugin's key, `codex.web/web`; off for every other plugin and every MCP server (`hosted_by_default` and `marks_of` in `collectors/tool_plugins.ts`) |
| `trusted` | trusted content | off |
| `after_private` | may be used after reading private sources | off |
| per tool: `off` | the tool is turned off | off |
| per tool: `small` | also offer to small models | off |

Levels go in `action_policy` under the tool's name.

| Call (`tools/store.ts`) | What it does | Notes |
| ----------------------- | ------------ | ----- |
| `list_plugin_tools` | lists the plugins and their tools | read |
| `set_tool_plugin_mark` | sets one of the three marks | page-only |
| `set_plugin_tool_offer` | turns a tool on or off, or offers it to small models | page-only |
| `set_plugin_tool_level` | sets a changing tool's level | page-only |

#### Offering tools to a run

1. A run (`start_run`) opens the tools turned on, leaving out those a task's `RunOptions.tools` does not name.
2. `engine_tools` adds them after CODEX's calls: every one in `definitions`, and in `core` only those marked `small`.
3. A description is shown as its plugin's own words only when the plugin sets `own_words`. Otherwise it is clipped to
   1,000 characters (120 in the core set) and fenced.
4. Either way it is followed by what the tool does ("It changes something…", "It sends its arguments outside this
   computer.").
5. The instructions gain a line naming the outside-sending tools and telling the engine never to put personal details
   from the user's items into their arguments.

#### Rules on every call

Every call goes through the same `call` as CODEX's own, so it is recorded with its arguments and result.

```mermaid
flowchart TB
  Call["Engine calls a plugin tool"] --> Args{"Required args?"}
  Args -- no --> Refuse["Refused"]
  Args -- yes --> Out{"sends_outside and<br/>private read, no after_private?"}
  Out -- yes --> Refuse
  Out -- no --> Kind{"Changes something?"}
  Kind -- "no (read)" --> Run["run_tool<br/>(120 s cap)"]
  Kind -- yes --> Level{"decide by level"}
  Level -- "auto / background" --> Run
  Level -- "proposal, or run read outside text" --> Card["Proposal card"]
  Level -- "never" --> Refuse
  Run --> Fence["Fenced result,<br/>source tool:&lt;key&gt;"]
```

- **Arguments** must be an object holding every `required` field.
- **Outside-sending after private reads.** A tool with `sends_outside` is refused for the rest of the run once the
  run's screen has included anything from a source whose mark lacks `send_to_hosted` (`has_read_private` in
  `privacy/screen.ts`: the open context's items, a read, an earlier answer replayed, or `*`). The exception is a plugin
  marked `after_private`. The refusal says why and names the mark.
- **Reads** run at once (`run_tool`), stopped by the run's signal or after 120 seconds whatever the plugin does.
- **Changes** are decided by `decide` with their level (`proposal` until set):
  - refused, proposed with a summary naming the plugin, the tool and its arguments clipped, or run at `auto` (in the
    background only at `background`);
  - a run that read outside content proposes it;
  - `resolve_proposal` runs an approved plugin tool through `find_plugin_tool`, and its event carries the plugin's
    source;
  - Undo says it cannot be undone, as History keeps nothing of it.
- **What comes back** is always fenced and noted on the screen as the source `tool:<key>`:
  - this marks the answer's `sources`, so replaying it later counts again;
  - it lowers the run unless the plugin is marked trusted;
  - a plugin's error is fenced too.
- **Hosted engines and unmarked plugins.** `open_screen` gives each tool source its plugin's `send_to_hosted` and
  `trusted`; a tool source of no plugin running is unmarked. So a hosted engine is never replayed an answer or event,
  shown a search hit, or sent a proposal's evidence excerpt that carries what an unmarked plugin gave back, and a
  hosted embedder never embeds it. A withheld line says so, as for a source.
  - A hosted engine is not offered an unmarked plugin's tools at all (`engine_tools` and `start_run` leave them out).
  - Reading one in a local run counts for `has_read_private`.
- **The hosted log.** Each use of an outside-sending tool, whatever engine asked, and each approved one, adds a
  `hosted_sends` row of `kind` `tool` (`record_tool_send` in `privacy/store.ts`): the tool by its plugin's label and
  name, the engine, the run, and how many arguments of how many characters, never their content.

#### The Web plugin

The bundled `codex.web` plugin (`src/server/tools/web.ts`, manifest in `tools/manifests.ts`) is off by default. It
provides `web`, in its own words, with two reads that send outside:

| Tool | Offered | What it does |
| ---- | ------- | ------------ |
| `web_fetch` | always, once on | reads one public page |
| `web_search` | once `search_endpoint` is set | sends `GET <endpoint>/search?q=<query>&format=json` to the user's SearXNG instance and gives the first eight results' titles, addresses and snippets |

`web_fetch` takes a public `http` or `https` address, checked by X-App's `server/address_guard`:

- no user name or password;
- port 80 or 443 unless listed in `allowed_ports`;
- a host whose every address is public, judged by `is_public_address` against IPv4's and IPv6's non-public ranges, with
  an IPv4 address mapped into IPv6 or under 64:ff9b::/96 judged as itself.

When it checks and what it reads:

- It checks the host before each request, again in the connection's own `lookup` (so the connection reaches only
  addresses just checked), and again after each of at most five redirects.
- It reads at most 2 MB in 15 seconds, only HTML, XHTML, plain text and Markdown.
- It gives the address, the title and the text (X-App's `html_text`: a block to a line, scripts and styles out, a link's
  address after its text), cut at 10,000 characters.
- The guard takes an injected resolver and a test-only `allow_address`, which only code can pass, so tests reach a fake
  server on loopback without weakening it.

#### MCP servers

The bundled `codex.mcp` plugin (`src/shared/mcp/`) turns each MCP server the user added into a tool plugin of its own.

##### The server record

The servers are the synced setting `mcp_servers`, one of `user_only_settings`: a list of `{ id, name, transport,
address, token, command, args, variables, device, enabled, tools, listed_at }`.

| Field | Meaning |
| ----- | ------- |
| `id` | made once from the first name |
| `transport` | `http` or `stdio` (below) |
| `token` | the bearer token for `http`; hidden by `get_settings` and kept by `set_setting` when the hidden mark comes back, as the apps' tokens are |
| `variables` | the variables of CODEX's own environment passed to a `stdio` command |
| `device` | this device's own id (`device_id_of`, never synced) when a stdio server is added or a server becomes stdio here; empty for `http` |
| `tools` | what the server listed when added or refreshed: each name, description (2,000 characters at most), `read_only` (the server's `readOnlyHint`) and input schema, so opening the plugin host starts no server |

| Transport | Reached by | Runs on |
| --------- | ---------- | ------- |
| `http` | streamable HTTP at `address`, with `token` as a bearer token | any device |
| `stdio` | `command` started with `args`, passing the variables `variables` names | the device whose id is `device` alone |

`runs_on(server, device_id)` in `mcp/model.ts` holds for an address anywhere and for a command only on its device. One
with no device recorded runs nowhere.

##### As a tool plugin

- `mcp_plugin(database)`, which `open_plugin_host` adds beside the apps' plugin, provides `tools` under `mcp_<id>` for
  each server that is on and runs on this device, labelled with its name.
- It has no `own_words`, so its descriptions reach the engine fenced and clipped.
- A tool changes something unless it is read-only.
- A tool sends outside unless the server is a command or its address is a loopback one (`sends_outside` in
  `mcp/model.ts`).
- Its key for marks and tool choices is `codex.mcp/mcp_<id>`.

##### Calls

| Call (`mcp/store.ts`) | What it does | Notes |
| --------------------- | ------------ | ----- |
| `list_mcp_servers` | lists the servers, with `runs_here` and the `device_name` each runs on, from the background devices | read; never tokens, only `has_token` |
| `add_mcp_server(fields)` | checks the fields, lists the tools, then keeps the server | page-only; a server that cannot answer is not kept |
| `change_mcp_server(id, fields)` | changes a server, listing its tools again when newly reached | page-only |
| `refresh_mcp_server(id)` | lists its tools again | page-only |
| `move_mcp_server_here(id, { command, args })` | makes a command run on this device | page-only |
| `remove_mcp_server(id)` | removes it | page-only |

- The page-only calls close a connection whose server changed or went.
- A command on another device is never started here. Refreshing it, or changing how it starts, is refused; its name and
  On switch can still change.
- `move_mcp_server_here` takes the program and arguments the page showed, refuses them unless they are the stored ones,
  lists the tools here and records this device.

##### The connector

The calls reach servers through an `McpConnector` (`mcp/connector.ts`), set where the store runs by `load_collectors`,
since a command needs Node. It is `src/server/tools/mcp_client.ts`: one X-App `create_mcp_client` on the official SDK's
client (`@modelcontextprotocol/client`).

- **Connections.** One connection a server, closed after two minutes unused. A connection whose call failed, timed out
  or was stopped is closed, so the next call starts afresh.
- **Commands** start through the SDK's stdio transport, without a shell, with the SDK's safe variables (`HOME`,
  `LOGNAME`, `PATH`, `SHELL`, `TERM`, `USER`) and those named. The last 600 characters of its stderr are kept for errors.
- **Addresses** are reached over streamable HTTP, with the token from an auth provider and same-origin redirects only.
- **Timeouts.** Connecting and listing get 20 seconds; a call gets 60.
- **Failures** are plain words naming the server, never the token: not found, may not be run, could not be reached at
  host and port, refused the token, stopped with what it wrote, did not answer in time.
- **Answers.** A tool's answer is its text parts, a resource's text, and the rest named in brackets. One marked
  `isError` fails the call.

#### The settings page

- **Each tool plugin's row** under Plugins (`src/web/tools/ToolSettings.tsx`) shows its three marks (the first saying a
  hosted engine is not offered the tools while it is off) and each tool with its facts, an on switch and "Also offer to
  small models".
- **Action policy** lists the plugin tools that change something, after CODEX's own.
- **The hosted log** shows tool uses in words.
- **MCP servers** have a row each under Plugins (`src/web/mcp/McpServers.tsx`): its On switch, how it is reached, Save,
  its tools with Refresh, its marks and each tool's switches, and Remove, then **Add an MCP server…**.
- **A command on another device** shows **Runs on** that device in its row and dialog, no tools, and **Move to this
  device…**, whose confirmation shows the program, arguments and variables before `move_mcp_server_here` runs.

### Specialists

With many tools connected, a small model cannot read them all. Specialists split the work: the main assistant sees one
`ask_` tool per plugin, app or part of CODEX, and each ask runs the same engine afresh with only that part's tools.
Every safeguard of an ordinary run still applies inside a specialist.

**Code:** `src/shared/conversations/specialists.ts`, `src/shared/conversations/run.ts`, `direct.ts`,
`src/web/assistant/CallTree.tsx`, `tests/orchestrator_size.test.ts`

Built 2026-11-27 and 2026-11-28 as doc 4's step 10: tool plugins (MCP servers among them), the source apps' collectors
and then CODEX's own calls as specialists, each told how its part or app works. With specialists in use, the
orchestrator holds only `ask_` tools, `set_mood` and `set_task_list`.

#### Why

- With the owner's MCP servers connected, every tool described is about 92,000 tokens. A gpt-oss-20b at 32,768 tokens
  got only the core set and could not use those apps at all.
- SmartHarness measured the same split on a 4B model: 0/66 tasks with one flat list of 116 tools, against 54/66 with
  specialists (its doc 1, "Agents").

```mermaid
flowchart TB
  O["Orchestrator<br/>ask_ tools · set_mood · set_task_list"]
  O -- "ask_x_budget(request)" --> P["Plugin specialist<br/>that plugin's tools"]
  O -- "ask_x_tasks(request)" --> A["Source-app specialist<br/>the app's reads (+ linked MCP server)"]
  O -- "ask_contexts / ask_graph /<br/>ask_guidance / ask_interests / ask_jobs" --> C["CODEX specialist<br/>that part's own calls"]
  P & A & C -- "fenced answer" --> O
```

#### Plugin asks

When a run has a specialist host (every `start_run` does), `engine_tools` builds the `specialists` view:

1. It groups the plugin tools it would offer by plugin (`specialist_groups` in
   `src/shared/conversations/specialists.ts`): those turned on, and for a hosted engine only those of plugins marked for
   it.
2. It adds `specialists` to the `EngineTools`: the same definitions and core set, with each plugin's tools taken out
   and one `ask_<label>` tool per plugin put in, in both, whatever the tools' "Also offer to small models" switches say.
3. It adds `delegated`: the plugin tools' full definitions.

The `ask_` tool:

- **Name:** `ask_` and the label made safe (`ask_x_budget`), cut at 64 characters with a hash of the plugin's key when
  too long or taken, never one of CODEX's calls.
- **Argument:** `request`, which has one short description.
- **Description:** who answers; the plugin's own `description`, fenced unless `own_words`; up to 30 of its tools by
  name; whether some change something or send outside.
- The run's instructions say what `ask_` tools are.

#### CODEX's own calls

In a run offered every call (no `only`), `engine_tools` also groups the offered calls by feature (`own_groups`, from
`own_specialists` in `specialists.ts`):

| Ask | Calls |
| --- | ----- |
| `ask_contexts` | every contexts call, `add_item` and the feeds included, and `search_index` |
| `ask_graph` | `get_node_links`, `list_graph_proposals`, `propose_entity`, `propose_link`, `propose_link_drop` |
| `ask_guidance` | the guidance's three calls and the blueprints' four (see [Guidance](#guidance)); it was `ask_blueprints` until 2026-11-30 |
| `ask_interests` | the interests' calls |
| `ask_jobs` | the jobs' calls |

- Every offered call is in exactly one. Once any source app has an ask, its three read calls are that app's
  specialist's and not the contexts'.
- These five names are reserved, so a plugin labelled Contexts gets a hashed name.
- Each ask's description lists its calls by name and says when to use it. That is where the identity lines on
  proposing an entity, a blueprint or an interest went.
- Its specialist's instructions say how its part works: proposals wait for the user, interests carry nothing personal,
  Global is the root.
- All their calls leave the `specialists` view and join `delegated`. The view holds only the asks and `set_mood`, which
  stays with the orchestrator since the mood is its own reply's.
- A source app's ask then says to have `ask_contexts` add what it found.
- A run offered few calls, such as Suggest links or a research run, keeps CODEX's calls as they are and only its plugin
  and app asks.

#### Instructions with specialists

`start_run` writes a second set of instructions for a conversation's run (`instructions_with_specialists` on the
`EngineRequest`). The engine uses it when it chooses the specialists view (`chosen_request` in `direct.ts`, used by the
direct loop and SmartHarness).

- **Keeps:** who CODEX is, the rules, the date, Global's and the open context's notes and items, the source apps by id,
  recalled blueprints and the mood.
- **Adds:** once, that each `ask_` tool hands one request to a specialist that sees only the user's latest message and
  the request. The `ask_` descriptions no longer repeat it.
- **Leaves out:** the lines on the graph, blueprint and interest calls, the plugin tools' line, and the plugins' and
  apps' shortened guidance, which their specialists are given whole.

#### Source apps

Each collector running that can search, resolve, read or list feeds gets an `ask_<label>` tool too (`collector_groups`).
CODEX's own conversations, blueprints and findings are left out. The collectors come from `open_collector_sources` in
`run.ts`, passed as the `ToolContext`'s `collectors`.

- **Name:** after the plugins' asks, so a plugin of the same label keeps its name and the app's takes the hash.
- **Group:** the read calls the app answers and the run is offered (`collector_reads`): `search_collector`,
  `get_source_item`, `get_source_content` and `list_collector_feeds`. Nothing lists a feed's items without following it.
- **Leaving the view.** Once any app has an ask, those calls leave the `specialists` view's full and core sets and join
  `delegated`, so the Automatic rule weighs them as it weighs plugin tools. With the view not chosen nothing changes.
- **Description:** what it can read; that it answers with each item's `source_id`, kind, title and details as
  `add_item` takes them; that it changes nothing.
- **Changes stay with the orchestrator:** `add_item`, `follow_feed` and every other change. The orchestrator adds what
  the specialist reported.
- **The specialist's child context** has `only` those calls and `bound_collector` set, so their schemas lose
  `collector` and every call reads that app whatever it names. `add_item`, other calls and every `ask_` answer "There is
  no tool named …".
- **Same run, same rules.** Its reads go through the same `run` as the orchestrator's: screening by the app's own marks
  (`marked_alone` included), tainting through `brings_outside_content`, the reads kept as evidence.
- **Counting.** Its reads count toward `max_calls_here` like plugin tool calls.
- **Its answer** is noted as the app's source and lowers the run unless the app is marked trusted.
- **Hosted engines** get no ask for an app not marked for them.
- The run's instructions say to ask an app's specialist when offered one.

#### An app with its MCP server

When the declared configuration links an MCP server to the collector (`collector` on the server, under
[Declared configuration](#declared-configuration)), the app still has one ask.

- **Its group** takes every tool of that server turned on and offered (`tools_key`, `linked_keys`), beside the read calls
  with the collector bound. Those tools then get no `ask_` of their own.
- **The ask's description** lists the server's tools and says a change may wait for the user's approval.
- **The specialist's instructions** say it has both sets; that a change may wait and must then be reported as
  proposed; that it cannot add to contexts or follow feeds. They give the app's and then the server's guidance (fenced)
  and the plugin tools' line.
- **The server's tools** run through the same wrapper as any plugin tool's:
  - a change is a proposal at the default `proposal` level and whenever the run has read outside content;
  - it is refused at `restricted`;
  - an outside-sending tool is refused once the run has had a private source in front of it, unless the server is
    marked "May be used after reading private sources".
- **Hosted engines** are offered none they may not be sent. When the app itself may not be sent to one, the server's
  tools keep an ask of their own.
- **The ask's answer** lowers the run unless the app and the server are both marked trusted.
- **Without that field nothing links.** A server whose address or name matches an app's stays a plugin with its own
  ask, and the app's ask stays read-only.

#### Whole reads

`get_source_content` (contexts feature) calls the collector's `read` for one item, live.

- It answers with the item's content, attributes and the contexts holding it. Nothing of it is stored.
- It is a read that brings outside content: screened like `get_source_item` (`screen_source_item`), fenced, kept as a
  read for evidence.
- It lowers the run unless the app is marked trusted.

#### Guidance per plugin and app

Each group carries a `Guidance`: what the plugin or app says of how it works, then the user's.

| Part | Comes from | Kept |
| ---- | ---------- | ---- |
| The author's | `guidance` on a `ToolPlugin` or `Collector`; the author's own words when `own_words`, else fenced | in the plugin |
| An MCP server's | its `instructions` from its initialize answer, fenced like its descriptions | on its record (`instructions`, capped at 2,000 characters) when its tools are listed |
| The bundled plugins' | X-Tasks, Trilium and Web give guidance of their own, written from what their code does | in the plugin |
| The user's | Markdown in each tool plugin's and source app's dialog under Plugins (`GuidanceField`, an X-App `RichText`) | by source in the synced, user-only setting `plugin_guidance` (`set_plugin_guidance`, page-only, at most 4,000 characters); holds where the two differ |

Where it goes:

- The specialist's instructions get both whole (`guidance_text`).
- The run's own instructions get each offered plugin's and app's shortened to 300 characters a part (`guidance_part`),
  whether or not the engine then chooses specialists, since that choice is made inside the engine.
- The `ask_` descriptions add none.
- The graph's specialist is also given the user's linking guidance whole (see [Guidance](#guidance)).

#### Choosing the view

`with_specialists` (`direct.ts`) gives the engine the `specialists` view or the plain one, by the engine's
**Specialists** setting. The setting is `specialists`, in all three engine manifests, so it can be declared like
`tool_set`.

| Value | Specialists used |
| ----- | ---------------- |
| `auto` (default) | for a context of 32,768 tokens or less (`small_context`); above that, when `delegated`'s definitions (CODEX's own calls among them) and the instructions, estimated as for **Tools offered**, take half the context or more |
| `on` | always |
| `off` | never |

- A small local model reads every prompt slowly (about 10 tokens a second on Odin), so it always gets the shorter
  request. A large hosted one keeps CODEX's calls unless the plugins crowd it.
- **Measured.** On the Odin-like setup in `tests/orchestrator_size.test.ts` (32,768 tokens, core set, three servers of
  23 to 130 tools, X-Tasks, Trilium and Web), the instructions and tool definitions come to about 3,900 tokens, against
  7,000 when CODEX's calls went to the model directly.
- **Tools offered** then picks the full or core set of the view chosen.
- The direct loop and the SmartHarness engine both call it before `offered_tools`. The `call` is the same either way.

#### The specialist's run

Calling `ask_<label>` (`ask_specialist` in `run.ts`) runs the same engine afresh (`run_specialist`):

1. **Instructions:** it serves another assistant, has only that plugin's tools, answers briefly with what it found or
   did and plainly what it could not do, and asks no questions. A specialist of CODEX's own is told it serves another
   assistant with CODEX's calls for its part, then how that part works.
2. **One user turn:** the user's own latest message unchanged under `user_request_label` (SmartHarness's
   `USER_REQUEST_LABEL`), then the request. No history, context, blueprint or mood.
3. **Tools:** from `engine_tools` on a child of the run's `ToolContext`:
   - `only` names that plugin's tools (or that part's calls of CODEX's, fully described);
   - `plugin_tools` are that plugin's;
   - no own tools and no specialist host.
4. **Everything else is missing.** Any other call, `set_mood`, other plugins' tools and every `ask_` tool answer "There
   is no tool named …". A specialist never asks another (depth 1). It still has `read_tool_result` for its own calls'
   results.
5. **Its answer.** Its final text comes back fenced as outside data. A failure or a stop comes back as an error saying
   the specialist could not finish, with what it wrote before, fenced.

#### Safeguards inside

The child shares the run's screen, its list of reads, the user's message id and run id (proposal evidence), presence and
signal. So every call goes through the same wrapper:

- the action policy: a change is proposed at `proposal`, refused at `restricted`;
- fencing;
- the outside-sending refusal once anything private was in front of the run;
- the hosted log's tool rows and the hosted screening.

How it lowers runs and carries sources:

- The specialist's run starts lowered when the run asking was, and what it read lowers the run asking it.
- A plugin specialist's answer is noted on the screen as the plugin's source (`tool:<key>`), so the reply's `sources`,
  the hosted log's counts and later replays carry it. It lowers the run unless the plugin is marked trusted.
- A specialist of CODEX's own adds no source of its own. What it read was noted by its sources as it read it and lowers
  the run asking it the same way, and its answer comes back fenced.
- A hosted engine is offered no `ask_` tool for a plugin it is not offered.
- Its model's thinking is kept on the ask's call, as under [Conversations and runs](#conversations-and-runs).

#### Limits

| Limit | Value |
| ----- | ----- |
| Model rounds | at most 8, fewer when a background job allows fewer (`specialist_limits`) |
| Tool calls | 12: plugin tools or an app's reads (`max_calls_here`) |
| The run's plugin calls | its calls count toward the run's `max_plugin_calls` (`used`) |
| The run's rounds and tokens | its usage events add to them, so a background job's limits stop the whole run |
| Stopping | the run's abort signal stops it |

- **Its instructions** name its limits. For a request larger than they allow, they say to do what fits and answer with
  what it did and what is left, as a ready-to-send follow-up request.
- **A partial result, not a failure.** One refused a call for its call limit, or ending in an error after using all its
  rounds, comes back as: a line saying which limit it hit and to ask again for the remainder or split it, then, fenced,
  its calls that ran with their arguments and what it wrote.
- **Bounded pieces.** The run's instructions with specialists say each ask is one bounded piece of a big job.
- **Giving up.** Both the run's instructions and every specialist's say to try one other way at most when a tool or
  specialist cannot help, then say plainly what was found, what failed and why, never repeating a call unchanged
  (`give_up_line`).

#### The record

- The ask's `ToolCallRecord` holds its specialist's calls in `calls`, each with its outcome, proposal and result as for
  the run's own.
- Open pages hear each change as a `tool_result` event for the ask, and its thinking and text as they stream (see
  [Conversations and runs](#conversations-and-runs)).
- The pane lists them as rows under the ask's row in the reply's call tree (`CallTree.tsx`), a proposal shown as the
  user decided it.
- **Undo.** A change a specialist of CODEX's own made is undone like the run's own: `list_change_undos` names it by its
  id path, the ask's call id and its own joined by `/` (`o1/specialist_6`), which `undo_change` takes, and its row
  offers Undo. A plugin tool's change cannot be undone anyway.

#### SmartHarness

- SmartHarness gets the `ask_` tools as ordinary tools through its bridge.
- Native delegation would need SmartHarness to take agents and their tools from the caller instead of its own folders.
  CODEX would pass one agent per plugin (description and tool list as above), with that plugin's tools served on its own
  bridge, and SmartHarness's routing, re-routing and pinned request would replace the ask.

### The pane

The Assistant pane on the right holds the conversations of the open context: RoboBuddy's face and mood at its head, a
switcher between conversations, and each reply with its thinking, tool calls and proposal cards. It also adds an
Assistant category to Settings.

**Code:** `src/web/assistant/` (`Mascot.tsx`, `mascot.ts`, `selection.ts`, `CallTree.tsx`), `src/web/privacy/`

#### The pane itself

`src/web/assistant/` is the Shell's `side_pane`, titled Assistant, its open state kept by `use_side_pane`.

```mermaid
flowchart TB
  Head["Head<br/>face · mood button · engine/model"] --> Switch["Switcher<br/>conversations · jobs' conversations"]
  Switch --> Reply["Reply<br/>text · Thinking · notices"]
  Reply --> Tree["Call tree<br/>own calls · ask rows"]
  Tree --> Detail["Detail of picked row<br/>args · result · specialist's work"]
  Reply --> Cards["Proposal cards<br/>Approve · Reject"]
  Reply --> Box["Message box<br/>(Enter sends)"]
```

| Part | Shows | Code |
| ---- | ----- | ---- |
| Head | the face, the mood and why, the engine and model | `Mascot.tsx`, `mascot.ts` |
| Switcher | the context's conversations, then background jobs' | `selection.ts` |
| Reply | text, thinking, notices, errors | `use_conversation` |
| Call tree | tool calls and asks where they were made | `CallTree.tsx` |

#### The head

- **RoboBuddy's face** (`Mascot.tsx`, moods in `mascot.ts`), all faces RoboBuddy's own:

  | State | Face |
  | ----- | ---- |
  | no engine or no store | asleep |
  | a reply is being written | thinking |
  | a reply just ended, while the mood is on | happy or sad for three seconds |
  | otherwise, the assistant's mood through `face_of` | neutral as RoboBuddy's `default`; happy; celebrating as `laughing`; sad; curious; concerned as `worried` |

- **A button** whose hover text and tapped popover say the mood and why (`mood_summary`).
- **The engine and model** answering. The pane's head badges the engine local or hosted.
- **The switcher:** the title of the conversation shown, opening a menu of:
  - the context's conversations (Global's when no other is open), with when each was used and which are being written;
  - Rename, New conversation, and a menu to move it, add it to more contexts, copy its link or delete it, asking first;
  - a background job's conversations (each summary's `job`), listed last under a Background jobs heading.

#### Which conversation shows

- The pane shows the context's most recently used conversation that is not a job's, unless one was picked or asked for.
- `selection.ts`: an item's title, a search hit, or a `#/conversation/<id>` route (which a
  `codex://conversation/<id>` link opens) go to a context holding it and open the pane on it.
- New conversation leaves the box sending to a new one.
- `use_conversation` loads the one shown and lays the streamed events over it until the kept answer arrives.
- A reply keeps being written while the user looks at another.

#### Tool calls in a reply

Tool calls are rows of an X-App `Tree` (`CallTree.tsx`).

- **Where they sit.** Each run of calls made one after another is one tree, where it was made in the reply
  (`grouped_parts`). A call keeps `text_at`, how far into the reply's text it came; one kept before that was recorded
  shows ahead of the text.
- **Order.** CODEX's own calls at the top.
- **Asks.** An ask's row names the specialist it asked and folds open onto that specialist's calls.
- **Each row** is named by its id path (`call_nodes`) with its outcome: a proposed one reads as the user decided it, and
  an applied change has its Undo.
- **Picking a row** shows under the tree who made the call, its arguments, its result and, for an ask, what the
  specialist thought and wrote among its calls.
- **Waiting proposals** are cards with Approve and Reject.
- The message box sends on Enter.

#### Thinking

- While a reasoning model thinks, a folded Thinking… row opens to about ten lines of its thinking.
- It scrolls and follows the newest text unless the user has scrolled up, and never hands its scroll on to the
  messages.
- Each stretch stays where it happened (`reply_parts` places it among the text and calls), folded under Thinking once
  the reply ends and after a reload.
- A specialist's stretches show among its calls in the ask's detail.

#### While a specialist works

- Its ask's row is picked until the reader picks another or closes it.
- The row says "Asking the <label> specialist…" with the time so far.
- The detail shows an indeterminate X-App `ProgressBar`.
- Its thinking and text so far stream in among its calls (`nested_parts`, the text after the thinking before each call).
- The page keeps the text in the live run's `specialists`, by the ask's id, and drops it once the kept answer arrives.

#### Following new content

- The messages, and each Thinking box, follow new content only while the reader is at their bottom (X-App's
  `use_follow_tail` in `web/react/following`).
- Only scrolling up lets go; content growing or the box's own scroll never does.
- Once let go, nothing moves the reader until they come back to the bottom or press **Jump to latest**.
- Another conversation opens at its end.

#### Notices and errors

- A reply's notices show as banners above it.
- An error says what happened in plain words, with the raw detail under Details.

#### Settings

Settings gains an Assistant category:

| Section | Holds |
| ------- | ----- |
| Engine | which engine answers, whether it is local or hosted, and each engine plugin's own settings in its row |
| Action policy | each change's level, the two riskier levels badged |
| Sent to hosted engines | the log |

Each collector's row under Plugins holds its two marks, explained in plain words (`src/web/privacy/`).

### Blueprints

A blueprint is a workflow the user teaches the assistant: a title, when it applies, and steps in Markdown. It is kept
as an item in contexts, recalled automatically when a message matches, and only ever proposed by the assistant or by
other programs until the user accepts it.

**Code:** `src/shared/blueprints/` (`schema.ts`, `records.ts`, `collector.ts`, `history.ts`, `recall.ts`, `diff.ts`),
`src/shared/search/search.ts`, `src/shared/privacy/results.ts`, `src/web/blueprints/`

Built 2026-11-26 on doc 4's "Blueprints".

#### Tables

Three synced tables (`schema.ts`):

```mermaid
erDiagram
  blueprints ||--o{ blueprint_changes : "proposed versions"
  blueprints ||--o{ blueprint_uses : "runs given it"
  blueprints ||--|| items : "kept as item"
  items ||--o{ context_items : "where it applies"
```

| Table | Holds |
| ----- | ----- |
| `blueprints` | a title, `applies_when`, a Markdown `body`, a `status` (`proposed`, `active` or `retired`), `made_by` (`user`, `engine` or `program`, with the engine and model), the `sources` the run that wrote it had read, and the conversation it was proposed in |
| `blueprint_changes` | a proposed new version with its reason: `waiting`, `accepted` or `rejected` |
| `blueprint_uses` | each run given it, kept apart so a use leaves no version in History |

#### A blueprint is an item

As a conversation is (`records.ts`):

- `items` holds `blueprint:<id>` from the internal `blueprint` collector (`codex.blueprints`, `collector.ts`, never
  listed under Plugins and without marks).
- Its item has kind `blueprint`, its title, `applies_when` as the snippet, `codex://blueprint/<id>` as where it opens,
  its status when not active, and in its detail the uses and, for one carrying sources, those sources.
- **Its memberships say where it applies:** a context and those inside it, or, in Global, everywhere.
- `remove_item` refuses to take it out of its last context. `place_blueprint` moves it, to Global for null.
- A removed context deletes the blueprints no other context holds.
- History keeps its row and memberships (`history.ts`).
- The item calls answer for it as kind `blueprint`.

#### Calls

| Call | What it does | Notes |
| ---- | ------------ | ----- |
| `list_blueprints(context_id?, status?)` | all; Global's, which apply everywhere, for null; or those applying in a context: its own, the contexts above it and the global ones | read |
| `get_blueprint` | one blueprint | read |
| `list_blueprint_proposals(conversation_id?)` | new ones and changes, each with its whole text, and a change with the blueprint as it reads | read |
| `add_blueprint` | adds one | the user's holds at once; from a token or MCP it only proposes, made by a program |
| `change_blueprint` | changes one | the user's holds at once and makes a proposed blueprint active; from a token or MCP it only proposes |
| `retire_blueprint` | retires one | |
| `remove_blueprint` | removes one | |
| `save_as_blueprint(conversation_id)` | sends a message in that conversation asking the engine to propose one | |
| `restore_blueprint` | brings a retired one back | page-only |
| `place_blueprint` | moves it, to Global for null | page-only |
| `accept_blueprint_proposals` | puts the text in place and clears its `sources`, so it is the user's own | page-only |
| `reject_blueprint_proposals` | deletes a proposed blueprint (History keeps it) or sets a change aside | page-only |

#### What engines get

- **Offered:** `list_blueprints`, `get_blueprint`, `propose_blueprint` and `propose_blueprint_change`. The core set takes
  the last three.
- **Proposing calls** are in `proposing_calls`, so they run without approval and carry the engine, model, sources read
  and conversation, as the graph's do.
- **Screening.** Both reads are screened (`privacy/results.ts`):
  - a blueprint or change carrying a source not marked for hosted engines is withheld from one;
  - an active blueprint carries no source, so it is neither fenced nor tainting.
- Kept items are screened by `item_sources`, which gives a blueprint's item its sources as well as its collector.

#### Recall

CODEX does this itself at the start of every run, before the engine is called (`recall.ts`):

1. **Candidates:** the active blueprints applying in the open context.
2. **By words:** two content words shared with the title and "applies when", stop words left out and endings such as
   -ing taken off; one when the message or the description has hardly any more.
3. **By meaning:** through `meaning_matches` in `search.ts`, each blueprint's vectors in the index, judged by
   `meaning_floor` against every document's score for the message.
4. **Fused** by reciprocal rank: at most three and 4,000 characters, the last cut short with a line naming
   `get_blueprint`.
5. **Placed:** their whole text goes after the instructions under "Blueprints to follow", unfenced, asking the engine to
   follow the steps in order and to say which it follows.
6. **Recorded:** the run keeps a notice per blueprint recalled and a use each.

- The index holds each blueprint as an item document of its own (title, applies when, body, notes), held in its
  contexts or none, with its sources.
- The instructions also ask the engine to offer to save or amend a blueprint when the user has just taught it rules or
  an order of steps.

#### The page

`src/web/blueprints/`:

- **The Blueprints page** (`#/blueprints`): what waits, those that apply everywhere and those in contexts, and **New
  blueprint**.
- **A blueprint in the workspace** (`#/blueprint/<id>`): its fields (the title, "applies when" and the body in X-App's
  `RichText`), Save (Save and make active for a proposed one), where it applies, Retire or Bring back, Delete and
  History.
- **`BlueprintProposalCard`:** the whole text of a new one, or a line diff (`diff.ts`) of a change, with Accept and
  Reject. Shown on both pages and under its conversation in the pane.
- **The pane's ⋮ menu** has **Save as blueprint**.
- **A context's menu** has **New blueprint…**, and its items list blueprints with their own icon.

### Jobs and background runs

The assistant's own recurring work: each job is an instruction sent on a schedule, answered in a conversation of its
own with nobody present, within limits on rounds, tokens and runs a day. Only one device runs them.

**Code:** `src/shared/jobs/` (`schema.ts`, `records.ts`, `runner.ts`), `src/shared/caller.ts`, `src/web/jobs/`
(`JobDialog.tsx`, `BackgroundSettings.tsx`). Built 2026-11-26 on [doc 4](4-merge-with-x-context.md)'s decision 8.

```mermaid
flowchart TD
  Tick["Check every 30 s"] --> Gate{"Jobs on, not paused,<br/>this device?"}
  Gate -- no --> Stop["Do nothing"]
  Gate -- yes --> Due{"A job due,<br/>within caps?"}
  Due -- no --> Stop
  Due -- yes --> Live{"Live reply<br/>being written?"}
  Live -- yes --> Stop
  Live -- no --> Mark{"Only on change:<br/>same context mark?"}
  Mark -- yes --> Note["Note in job_checks"]
  Mark -- no --> Run["start_run in the<br/>job's conversation"]
  Run --> End["Record applied,<br/>proposed, outcome"]
```

#### Tables

| Table | Synced | Holds |
| --- | --- | --- |
| `jobs` | yes, versioned in History | a title; the `instruction` each run sends; a `context_id` or none; a `schedule` as JSON; `only_when_changed`; the limits `max_rounds`, `max_tokens` and `max_runs_per_day`; `is_on`; `made_by` (`user`, `engine` or `program`); the conversation its runs are kept in |
| `job_runs` | yes | when; the device by name; engine; model; rounds; tokens; what it applied and proposed in plain words; its `outcome`; a note; the conversation and run; the context mark it saw; when it was set aside; for a maintenance job's run, how many things it handled |
| `background_devices` | yes | each desktop daemon or server that can run background work: the id it made for itself, its name and kind, as it last said when it started |
| `job_device` | no, this device's alone | this device's own id |
| `job_checks` | no, this device's alone | when a job was last found unchanged here |

A schedule is one of:

- `{ kind: "every", every, unit }`
- `{ kind: "at", time, weekdays }`

A run's `outcome` is `running`, `done`, `error`, `limit` or `gave_way`.

#### Settings

All are synced and among `user_only_settings`.

| Setting | Means | Default |
| --- | --- | --- |
| `background.enabled` | the assistant's jobs run | off |
| `background.daily_runs` | runs a day, every job together | 24 |
| `background.daily_tokens` | tokens a day, every job together | 200,000 |
| `background.paused` | all background work paused | off |
| `background.device` | the device that runs background work | empty until a device registers |
| `background.tick_minutes` | how often maintenance looks for work | 30 |
| `background.hosted` | background model work may use a hosted engine | off |

#### One device does the work

Built 2026-11-27.

- `register_device` (`records.ts`) is called by `keep_maintaining` as the server or the daemon starts. It records the
  device and, when `background.device` is empty, names it. So the first desktop app or server to start is the one;
  another starting later leaves the choice alone.
- `runs_here` compares the setting with this device's own id. Only that device runs the assistant's jobs, the
  maintenance jobs that write synced data, and the refresh of the items (the maintenance job `refresh`).
- None of them runs while `background.paused` is on.
- The user changes the device with the page-only `set_background_device(device_id)`.

#### Calls

| Call | What it does | Notes |
| --- | --- | --- |
| `list_jobs(context_id?)` | lists jobs | read; offered to engines as CODEX's own words, not fenced |
| `get_job` | one job with its runs | read |
| `list_job_runs` | lists runs | read; `list_job_runs(null)` leaves the maintenance jobs' runs out |
| `get_background_state` | the switches, caps, today's use and whether a job runs | read |
| `add_job(fields)` | adds a job | offered to engines; a job a program adds through a token or MCP starts off |
| `change_job(id, fields)` | changes a job | offered to engines |
| `remove_job` | removes a job | offered to engines |
| `dismiss_job_runs(ids)` | sets runs aside | |
| `set_job_on` | turns a job on or off | page-only |
| `run_job_now` | runs a job at once | page-only |
| `set_background_device` | picks the device for background work | page-only |

- `counted_today` counts the maintenance jobs' runs only against their own budgets.
- The engine's `add_job`, `change_job` and `remove_job` are changes at `proposal` until the user sets another level.
  Their summaries say the job in plain words (`describe_schedule`).
- A change the engine applies itself runs as the `engine` caller (`caller.ts`), which `add_job` records as its maker.

#### The runner

`runner.ts` is started by the server and the daemon with `keep_running_jobs`: a check every 30 seconds, with the clock
passed in. It does nothing unless the assistant's jobs are on, background work is not paused and this device runs it.

Each check:

1. Takes the first job that is on and due. Due uses X-App's `cron` with a 5-minute floor: "every" counts from its last
   run or check, "at" takes the latest slot at or before now on a chosen weekday. Either way it is due once, however
   much was missed.
2. Holds it within its runs a day and the global caps (`counted_today`: every device's runs since local midnight, a run
   that gave way not counting).
3. Waits while a live reply is being written (`has_live_runs`).
4. For a job that runs only on change, hashes its context, the contexts inside it and what they hold, its own
   conversation left out (`context_mark`). The same mark as its last run or check is noted in `job_checks` and makes no
   engine call.
5. Makes or finds the job's conversation, named after it in its context.
6. Calls `start_run` with the instruction as the message, presence `background` and its limits.

#### Limits and giving way

- Rounds go to the engine as `request.limits.max_rounds`, which the direct loop honours.
- The run stops itself past its rounds, or once its tokens reach the job's limit (lowered to what today's token cap
  leaves), ending with a plain note.
- One job runs at a time. Run now answers why not when it cannot.
- A live run, or the user writing in the job's conversation, makes a background run give way (`give_way`). It stops,
  is recorded as `gave_way` and runs again at its next check.
- The run's end (`on_end` in `RunOptions`) records what it applied (calls applied at the background level, with their
  undo summary) and what it proposed.

#### Desktop notifications

- The daemon is told whether a window is in front (`set_window_in_front`, from the main process on focus and blur).
- When a finished run proposed something, failed or stopped at a limit while no window is in front, it shows a
  notification keyed `inbox` linking `codex://inbox`, unless the device's `notify_inbox` is off.
- `notify_missing` does the same for missing items.
- Both are in Settings → This device → Notifications.

#### The page

- The **Jobs** page (`#/jobs`, and `#/jobs/<id>` for one job's runs): each job's schedule, next turn, latest run and
  device, an on switch, Run now, Change, History and Remove.
- A context's jobs, under its notes.
- The job dialog (`JobDialog.tsx`).
- Settings → Assistant → The assistant's jobs (`BackgroundSettings.tsx`).

### Self-maintenance

CODEX's own upkeep runs as built-in background jobs: refreshing items, keeping the search index and its vectors up to
date, making and tidying graph links, suggesting links, researching interests and writing a daily digest. The user can
turn each on or off and budget it, but not remove it.

**Code:** `src/shared/maintenance/` (`model.ts`, `loop.ts`, `jobs.ts`, `research.ts`), `src/shared/policy/policy.ts`,
`src/web/jobs/BackgroundSettings.tsx`. Built 2026-11-27 on [doc 4](4-merge-with-x-context.md)'s step 7.

```mermaid
flowchart TD
  Tick["Tick every tick_minutes"] --> Paused{"Paused?"}
  Paused -- yes --> Skip["Nothing"]
  Paused -- no --> Each["Each job on,<br/>for this device"]
  Each --> Budget{"Budget left?"}
  Budget -- no --> Noted["Noted in<br/>maintenance_checks"]
  Budget -- yes --> Check{"Cheap check:<br/>work to do?"}
  Check -- no --> Noted
  Check -- yes --> Run["Run, aborts at<br/>seconds_per_run"]
  Run --> Kept["job_runs: done,<br/>error or gave_way"]
  Kept --> Digest["Daily digest<br/>in the Inbox"]
```

#### The built-in jobs

Nine jobs live in `model.ts`, apart from the jobs the assistant makes.

| Job | Where | What it does |
| --- | --- | --- |
| `refresh` Refresh items | chosen device | `refresh_items` for every context, through the assistant host's call so History and every page hear of it. Runs every `refresh_minutes` minutes on a clock of its own (`every_minutes`), which `run_due_jobs` looks at each minute instead of the tick. The desktop's "Items gone" notice hears its report through `on_refreshed`. |
| `index` Refresh the index | every device | `sync_documents` with at most `items_per_run` items' text read from their apps (`get_item_texts` for an app read through the item calls). Its check, `count_out_of_step`, compares the store's documents with the index without asking any app. |
| `embed` Embed documents | every device | `embed_pending` with at most `items_per_run` pieces. Its check counts pieces without a vector from the embedder in use, leaving out those it may not be sent. |
| `rules` Links from rules | chosen device | `run_rules` for the documents waiting in the index's `changed` table under `rules`. |
| `similarity` Similar items | chosen device | `propose_similar` for the items waiting under `similarity`. |
| `tidy` Tidy the graph | chosen device | Ends (sets `valid_until`, never deletes) open links touching an item whose app no longer has it (`status` `missing`). Proposes `same_as` between accepted entities of one kind sharing a name or other name (made by the rule `same_name`), never twice and never once rejected. No model call. |
| `suggest` Suggest links | chosen device | The only model job, off until turned on. For contexts holding items whose `context_mark` changed since it last ran on them (`maintenance_contexts`), longest waiting first: a background `start_run` shaped like Suggest links (its message, tools, instructions and closing note), in one conversation per context named "Suggest links (background)". |
| `research` Research interests | chosen device | Off until turned on; calls a model. For the accepted interest researched longest ago, an isolated background run (see [Curiosity](#curiosity)) in the conversation `research-<interest id>`, within its model calls and tokens a day and `web_requests_per_run`. |
| `digest` Daily digest | chosen device | Once a day, plain lines (`digest_lines`) of what each job applied and proposed since the last digest, failures, budgets used up, and how much waits in the Inbox. Kept as the run's `applied`, listed in the Inbox as kind `digest` until set aside. Nothing to say, no entry. |

The index and its vectors are never synced, so every device keeps its own: `index` and `embed` run on every device,
the rest only on the chosen one.

#### Runs, checks and budgets

| Kept in | Synced | Holds |
| --- | --- | --- |
| `job_runs`, under `maintenance:<key>` | yes | each run with `items`; let go after 30 days |
| `maintenance_checks` | yes | per job and device: when it last looked, the day, how many looks found nothing that day, the last reason and what part of the budget is used up |
| setting `maintenance.jobs` | yes | each job's `on` and budget where the user changed them |

- `job_on` and `budget_of` read `maintenance.jobs`. A value outside `budget_bounds` falls back to the default.
- Calls: `list_maintenance_jobs` (read) and the page-only `set_maintenance_job(key, { on?, budget? })`.

#### The loop

`keep_maintaining(host)` in `loop.ts` registers the device and looks each minute whether `background.tick_minutes`
have passed. A tick (`tick()`) does nothing while paused. Otherwise:

1. Takes each job in order that is on and this device's.
2. Waits first while a reply the user waits for is being written (`has_live_runs`), and gives up at a pause.
3. `run_maintenance_job` checks the budget: runs a day, and for `suggest` model calls (counted as rounds) and tokens a
   day. The budget is counted on this device for `index` and `embed`, and on every device together for the rest.
4. Runs the job's cheap check, which makes no model call and asks no app. Nothing to do, a reason such as no embedder,
   or a used-up budget is only noted in `maintenance_checks`, with no run.
5. A job with work runs with a signal that aborts at `seconds_per_run`, when background work is paused (looked at every
   two seconds) and when the loop stops.
6. The run is kept as `done`, `error` (listed in the Inbox, opening Settings) or `gave_way`, with what it applied and
   proposed. A run that used the day's budget notes that at once, for Settings and the digest.

#### The action policy holds

In `jobs.ts`:

- The rules' links, and the ending of links a rule or similarity made, are CODEX's own derived data, made and ended as
  the rules always did.
- Ending a link the user, a program or an engine made is `close_graph_link`. That call has a level under the action
  policy, though it is never offered to an engine (`maintenance_api` in `policy/policy.ts`, listed in Settings →
  Action policy after the engine's calls).

| Level of `close_graph_link` | What the job does |
| --- | --- |
| `background` | applies it and lists it in the run |
| `restricted` | leaves it, and the run says so |
| any other | proposes it, once, in the conversation "Background maintenance" |

- A waiting or rejected proposal for that link stops another.
- "Background maintenance" (`maintenance`, in Global) is marked as a background job's, so it is never the pane's
  default. Approving or rejecting there is recorded.
- Similarity, `same_as` and Suggest links make proposals by nature.
- No job changes another app.
- Suggest links runs at presence `background` under the same screen and taint rules as any run.

#### Hosted engines

- `background_engine` lets Suggest links run only when the engine in use is local (the hosting test of
  [Engines](#engines), a Tailscale address counting as hosted), unless `background.hosted` is on.
- Otherwise the job is skipped, with the reason shown in Settings.
- On a hosted engine, the source and tool marks and the hosted log apply as in any run.

#### Settings

In `src/web/jobs/BackgroundSettings.tsx`, under Settings → Assistant:

- **Background work:** the pause, the device, how often to look, and the hosted switch.
- **Maintenance:** each job's row with its state, where it runs, and what it last did or why it last did nothing. Its
  dialog holds the switch, each part of its budget with today's use, the last run and the last skip.
- **The assistant's jobs:** their switch and caps.

### The Inbox

One list of everything waiting for the user's decision, gathered from the other features. It keeps nothing of its own.

**Code:** `src/shared/inbox/`, `src/web/inbox/`.

```mermaid
flowchart LR
  Policy["Policy proposals"] --> Inbox["list_inbox"]
  Graph["Graph proposals"] --> Inbox
  Blue["Blueprint proposals"] --> Inbox
  Int["Proposed interests"] --> Inbox
  Runs["Failed or limited runs"] --> Inbox
  Digest["Daily digest"] --> Inbox
  Inbox --> Page["Inbox page"]
  Page --> Decide["Feature's own<br/>page-only call"]
  Inbox --> Count["Sidebar and<br/>tray count"]
```

#### What it lists

`list_inbox()` gives these, newest first. `get_inbox_count()` counts them.

| Entry | Comes from |
| --- | --- |
| a waiting proposal of the policy | the action policy, with its evidence and conversation |
| a proposed graph link or entity | the knowledge graph |
| a proposed blueprint or blueprint change | blueprints |
| a proposed interest (kind `interest`, carrying the interest) | curiosity |
| a job run that ended in an error or at a limit, not set aside | jobs and maintenance |
| a daily digest, not set aside | the `digest` maintenance job |

Each entry has plain words, who made it, the conversation and job it came from, and the route that opens it.

A mood never makes an entry (a test holds it).

#### Deciding

The **Inbox** page decides in place through the features' own page-only calls:

| Call | Decides |
| --- | --- |
| `resolve_proposal` | a policy proposal |
| `accept_graph_proposals`, `reject_graph_proposals` | graph links and entities |
| `accept_blueprint_proposals`, `reject_blueprint_proposals` | blueprints and their changes |
| `set_interest_state` | an interest (Drop sets it dropped) |
| `dismiss_job_runs` | a run or digest set aside |

- Ticked entries can be decided together after a confirmation.
- An interest has no tick box and is never decided with others. Its **Accept…** opens the interests' own dialog
  (`open_topic_dialog`), showing the exact topic as an editable field, and calls `accept_interest` from there.

#### The count

- The sidebar's Inbox entry carries the count in its label.
- The tray has an Inbox row and a tooltip with it.

### Guidance

Everything the user writes about how the assistant should work, read and written in one place. Each piece is kept
where it takes effect; the Guidance page, a context's page and Plugins are portals into one store, never copies.

**Code:** `src/shared/guidance/` (`model.ts`, `history.ts`), `src/shared/policy/policy.ts`, `summaries.ts`,
`src/shared/prompts/prompts.json`, `src/web/guidance/GuidancePage.tsx`. Built 2026-11-30.

```mermaid
flowchart LR
  Page["Guidance page"] --> Set["set_guidance"]
  Ctx["Context's Notes"] --> Set
  Plug["Plugins dialogs"] --> Set
  Engine["Assistant<br/>(action policy)"] --> Set
  Set --> Notes["Global and<br/>context notes"]
  Set --> Settings["linking_guidance,<br/>plugin_guidance"]
  Notes --> Conv["Conversation<br/>instructions"]
  Settings --> Spec["Specialists,<br/>Suggest links"]
```

#### Targets

A target names each piece (`parse_target` in `model.ts`).

| Target | Kept in | Reaches |
| --- | --- | --- |
| `global` | Global's `notes` | every conversation's instructions, cut past 1,500 characters |
| `context:<id>` | that context's `notes` | its conversations' instructions, cut the same way |
| `linking` | the synced, user-only setting `linking_guidance` (Markdown, at most 4,000 characters) | the graph's specialist and Suggest links, foreground and background, whole; a run's own instructions shortened to 300 characters, as plugin guidance is |
| `plugin:<source>` | `plugin_guidance` by source (a collector's id, or `tool:` and a tool plugin's key) | that app's or plugin's specialist whole, the run shortened ([Specialists](#specialists)) |

- Linking guidance is a setting of its own rather than a reserved key in `plugin_guidance`. That setting is keyed by
  source, and every reader of it (the specialists, the run's guidance part, the dialogs under Plugins) would have to
  skip the key.
- Blueprints stay blueprints ([Blueprints](#blueprints)); the Guidance page lists them as the workflows.

#### Calls

| Call | What it does | Notes |
| --- | --- | --- |
| `list_guidance()` | every piece: Global; the contexts in tree order with their depth; linking; every source app that can be read and every tool plugin running (those with none yet included); any source no longer running that still has some; the blueprints that are not proposed | read; the user's own text, taints nothing (`own_reads`) |
| `get_guidance(target)` | one piece, whole | read; taints nothing (`own_reads`) |
| `set_guidance(target, guidance, reason?)` | replaces one, writing the same field (`set_context_notes` for notes, the settings for the rest); empty text takes it away | `page_only`, so tokens and MCP clients are refused, like `set_plugin_guidance`; the assistant reaches it under the action policy |

`set_guidance` refuses text that changes nothing, a context that does not exist, and a source neither running nor with
guidance.

#### The assistant

- The three calls are offered to engines (`offered_api` in `policy.ts`).
- `set_guidance` is a change with a level, at `proposal` until the user sets one. So it is not one of the
  `proposing_calls`, which have no level and always wait.

| Situation | `set_guidance` |
| --- | --- |
| level `proposal` | waits in the Inbox; applied when approved, the event recorded in its conversation |
| level `auto`, user present | applied at once, with an undo |
| in the background, or after the run read outside content | waits, whatever the level |

- Its summary names the guidance in words (`summaries.ts`).
- `set_guidance` is in the small models' core set.

#### With specialists

- The calls are `ask_guidance`'s, together with the blueprints' four, so one specialist picks among every place a rule
  can go.
- It is told (`specialists.own_guidance.guidance` in `prompts.json`) to read a target first, keep what is there, add
  only what the user said, pick the narrowest place, leave a step-by-step workflow to a blueprint, and change nothing
  but name the choices when the place is unclear.
- The run's own instructions (`conversation.own_calls` and `with_specialists`) tell it to save a standing rule or
  preference, or a clarifying answer that will hold next time, to the right place, and to ask the user where when
  unsure.

#### History

- Context notes are versioned with their contexts.
- The two guidance settings are versioned as History kind `guidance` (`guidance/history.ts`), watching only those two
  rows of `settings` by key. So any change, from the page, an approval or the assistant, can be restored from History.
- An auto change to a context's notes can be undone from its conversation; one to a setting is restored from History.

#### In the Inbox

- A waiting `set_guidance` proposal carries `guidance` on its entry: the target, its label, the text as it reads now
  and as it would, and why.
- The Inbox shows the lines kept, added and taken away (`BodyDiff`, as for a blueprint change), with a link to the
  entry on the Guidance page.

#### The page

**Guidance** in the sidebar (`src/web/guidance/GuidancePage.tsx`, route `#/guidance/<target>`) has these sections:

| Section | Shows |
| --- | --- |
| Global | Global's notes |
| The contexts | indented by depth; an empty one says "No guidance yet." with **Add** |
| Linking | the linking guidance |
| Apps and plugins | each app's and plugin's guidance |
| Workflows | each blueprint by title and when it applies, opening its page |

- Each entry is an X-App `RichText`, saved through `set_guidance` a moment after typing stops and when left.
- Each links back to its context, the graph or Plugins.
- A route naming a target scrolls to that entry and marks it.
- A context's Notes section and each guidance field under Plugins link to their entry with **Open in Guidance**.

### Mood

The face shows a mood that fades over time. A reply can set it, dates the user lists set it, and background events
nudge it. It can colour the tone of replies, but never changes what the assistant decides, offers or sends.

**Code:** `src/shared/mood/` (`mood.ts`), `engine_tools`, `src/web/mood/MoodSettings.tsx`.

```mermaid
flowchart LR
  Reply["set_mood<br/>(strength 1)"] --> Stored["mood.current"]
  Event["Events<br/>(0.4)"] --> Stored
  Stored --> Fade["Fades to half<br/>each 60 min"]
  Dates["Listed date<br/>(0.9)"] --> InForce{"Stronger wins;<br/>under 0.25 neutral"}
  Fade --> InForce
  InForce --> Face["The face"]
  InForce --> Tone["Tone line in<br/>instructions"]
```

#### The record

One record in the synced setting `mood.current`:

| Field | Means |
| --- | --- |
| `mood` | neutral, happy, celebrating, sad, curious or concerned |
| `strength` | how strong it is |
| `reason` | why |
| `set_at` | when it was set |
| `by` | the engine, a date or an event |
| `conversation_id`, `run_id` | where it was set |
| `sources` | the sources read when it was set |

- Only CODEX's code writes it (`mood.ts`).
- `mood.enabled`, `mood.tone`, `mood.dates` and `mood.current` are all in `user_only_settings`, so no token or MCP
  client writes them and only the user's devices sync them.

#### The mood in force

- `record_in_force` fades the stored record to half each `half_life_minutes` (60).
- It sets that beside today's date mood (`date_mood`): a listed month and day gives celebrating, or sad for a
  `remember` date, at 0.9 all day. The stronger wins; under 0.25 is neutral.
- `get_mood` gives that as `MoodState`, neutral while the mood is off.
- `list_mood_dates` reads the dates; the page-only `set_mood_dates` checks and replaces them.

#### What sets it

| Set by | Mood | Strength | How |
| --- | --- | --- | --- |
| a reply's `set_mood(mood, reason)` tool | any | 1 | writes an `engine` record with the conversation, run and the sources read so far |
| a listed date | celebrating, or sad for a `remember` date | 0.9, all day | `date_mood` |
| a maintenance run failing | concerned | 0.4 | `note_event_mood`, from the maintenance loop |
| Links from rules, Similar items, Tidy the graph or Suggest links applying or proposing something | curious | 0.4 | `note_event_mood`, from the maintenance loop |
| a job's run ending in an error | concerned | 0.4 | `note_event_mood`, from the jobs' runner |
| a research run saving a finding | curious | mild | `note_finding_mood`, from the maintenance loop ([Curiosity](#curiosity)) |

- `engine_tools` offers `set_mood` to every run but one with a narrower `only`, and it is in the core set.
- It is handled in the run itself rather than as a store call, so no program can call it.
- The call is kept with the reply as `ran`, with no level, proposal or undo.
- When a reply ends, `settle_reply_mood` gives a mood it set the sources the whole reply read, and ends a sad or
  celebrating mood an earlier reply in that conversation set.
- `note_event_mood` writes its `event` record only when the mood in force is no stronger.

#### In a run's instructions

While the mood is on, `mood_part` adds:

1. Two lines of rules: a mood is a display, never a feeling claimed; it never changes a fact or an assessment, never
   flatters, never asks for attention, never blames the user, and is never a reason given to do something.
2. While `mood.tone` is on and the mood is not neutral: "Your mood right now is X; let it colour your tone only. Why:"
   and the reason, fenced when it carries sources.

- Its sources join the instructions' sources, so they taint the run and reach the hosted log like any other.
- A hosted engine a source may not reach is told neither the mood nor why, and the log counts it withheld.
- The identity lines always say that agreeing with the user is not a mood.

#### What holds it apart

- Nothing in `src/shared/mood/` imports the policy, the jobs, the Inbox, runs or a notifier; a test holds its imports
  to a list.
- The tool list and `decide()` are tested unchanged under every mood.
- The Mood section under Settings → Assistant (`src/web/mood/MoodSettings.tsx`) has the two switches, the mood now and
  the dates.

### Curiosity

The assistant can keep interests of its own: topics it would like to read about on the public web. It only proposes
them; the user accepts, pauses or drops each. Research runs on an accepted interest hold none of the user's data and
save what they find as items in a context of their own.

**Code:** `src/shared/interests/`, `src/shared/maintenance/research.ts`, `src/web/interests/InterestSettings.tsx`.

```mermaid
stateDiagram-v2
  [*] --> proposed: propose_interest
  [*] --> accepted: add_interest
  proposed --> accepted: accept_interest
  proposed --> dropped: set_interest_state
  accepted --> paused: set_interest_state
  paused --> proposed: set_interest_state
  accepted --> dropped: set_interest_state
  paused --> dropped: set_interest_state
  accepted --> accepted: research run saves findings
```

#### Interests

The synced table `interests` holds:

| Column | Means |
| --- | --- |
| `topic` | what to read about |
| `reason` | why |
| `state` | proposed, accepted, paused or dropped |
| `made_by`, engine and model | who made it |
| `conversation_id` | where it was proposed |
| `sources` | what its proposing run had read |
| `context_id` | the context of its findings |
| `researched_at` | when it was last researched |

#### Calls

| Call | What it does | Notes |
| --- | --- | --- |
| `propose_interest(topic, reason)` | proposes an interest | one of `proposing_calls`; offered to engines (and in the core set) and to programs; only ever proposes; a topic already listed, a dropped one included, is not proposed again |
| `list_interests` | lists interests | offered too, screened by each interest's sources (`screen_interests`) |
| `add_interest` | the user's own, accepted as typed | page-only |
| `accept_interest(id, topic)` | accepts, with the topic as the user read and edited it | page-only |
| `set_interest_state` | paused, dropped or proposed | page-only |
| `set_max_interests` | the most accepted at once | page-only |

The cap (`interests.max_accepted`, 5) and the findings' root context (`interests.context`) are `user_only_settings`.

#### Findings

A finding is an item of CODEX's own: collector `codex.findings`, kind `finding`. The internal `findings_plugin`
answers for it from its own row, and `add_item` refuses it.

| Part of the item | Holds |
| --- | --- |
| title | its title |
| snippet | its text |
| uri | its first address |
| `detail` | the interest, topic, addresses, date, run, and `sources` holding the Web plugin's source (`finding_source`) |

- `item_sources` gives a finding that source as well as its own. So the context listing in the instructions, the tool
  results, search documents and graph nodes fence it as the web's text, and keep it from a hosted engine while Web is
  unmarked.
- `save_finding` puts it in the interest's context inside "The assistant's interests", each made when first needed
  (`findings_context`).

#### A research run

The `research` maintenance job (`maintenance/research.ts`):

1. Checks for an accepted interest, the Web plugin's `web__web_search` turned on (offered only with a search
   endpoint), and `background_engine`. A hosted engine also needs Web marked for hosted engines.
2. Starts `start_run` with `isolated: true`:
   - the instructions are only `research_instructions` (how to work, the topic, and the titles of its earlier
     findings, fenced) plus the plugin tools' line;
   - the conversation sent is only the research message;
   - there is no identity, date, context, blueprint recall or mood;
   - `tools` is `research_tools` (`web__web_search`, `web__web_fetch`), and `own_tools` the run's own `save_finding`,
     handled in `engine_tools` and kept with the reply like `set_mood`;
   - `max_plugin_calls` is the budget's `web_requests_per_run`;
   - `reads_nothing_private` keeps the run's outside-sending tools from being refused for what it read, since it holds
     nothing private.
3. The web's text taints the run as usual, but the run has no change to make, so nothing becomes a proposal.
4. `save_finding` keeps at most three findings a run, and proposes at most one `next_topic` as an interest, made by the
   engine with the web as its source.
5. The run's `applied` lines name each finding, so the digest lists them, and the maintenance loop's
   `note_finding_mood` leaves the mood mildly curious.

The identity lines tell the engine when to propose an interest, and to mention a finding only when it bears on what
the user asks.

#### The page

- A proposed interest is listed in the Inbox too (see [The Inbox](#the-inbox)).
- Settings → Assistant → Interests (`src/web/interests/InterestSettings.tsx`) lists each interest with its state, who
  made it, why and its findings.
- Each has Accept… (a dialog showing the exact topic as an editable field and what it is sent to), Pause and Drop.
- Below them: Add an interest… and Most accepted at once.

### Still to come

What [doc 4](4-merge-with-x-context.md) still plans for the assistant.

| From doc 4 | Still to do |
| --- | --- |
| the rest of step 10 | a measured comparison on a real model (the owner's local model with the X-Fitness, X-Budget and X-Media-Tracker servers) |
| | previewing a feed's items without following it |
| | SmartHarness's native delegation |
| step 9's eval | recorded assistant jobs replayed against SmartHarness with a hosted engine as the baseline; nothing records jobs yet |
