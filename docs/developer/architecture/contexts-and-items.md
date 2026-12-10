# The tree and its items

[How CODEX is put together](README.md)

Everything CODEX keeps is a node of one tree: every entry of [long term memory](long-term-memory.md), whatever its
type, with Global at the root and ever more specific subjects beneath broader ones. An item is a pointer to one thing in
another app, holding only what that app last said about it, filed under the nodes it belongs to. This page is the tree's
rules, the filing of items and the page that shows them; [Entries](entries.md) is the store of the nodes themselves.

**Code:** `src/shared/contexts/` (`schema.ts`, `tree.ts`, `model.ts`, `records.ts`, `feeds.ts`, `transfer.ts`,
migrations), `src/shared/entries/parents.ts`, `src/web/contexts/` (`NodeTree.tsx`, `NodePage.tsx`, `node_types.tsx`),
`tests/shared/contexts/`, `tests/shared/history/global_context.test.ts`. Built 2026-11-30; contexts became notes of the
tree the same day.

![Long term memory](../diagrams/architecture/long-term-memory-1.png)

## The tree

Every entry is a node. Its place is its rows in `entry_parents`:

| Part of a node        | Where it is kept                                                                                          |
| --------------------- | --------------------------------------------------------------------------------------------------------- |
| Its id, type and name | The entry's id, type and title; Global is the fixed note `global`                                         |
| What it is for        | The entry's body                                                                                           |
| Its home parent       | Its one row with `is_home` 1; its breadcrumb follows it; Global has none                                   |
| Its place among its siblings | That row's `position`                                                                              |
| A second parent       | A row with `is_home` 0, a clone: one node shown in both places                                              |
| Archived              | The attribute `archived`; a retired node reads as archived too                                             |
| How its page shows its items | The attributes `view` and `card_places`                                                             |
| The group its children were made from | The attribute `seeded_from`, such as an X-Tasks filter group                               |

- **A type says what a node can do, never where it may sit.** Any type may have nodes of any type beneath it: a job
  beneath the note it watches, a note beneath a guidance node.
- **One home, any clones, no cycle.** A node sits under a second parent only where it genuinely belongs in both; what is
  beneath it shows in both places, and recall and guidance reach it from either.
- **The node is the only grouping.** What contexts were, projects and areas of life, are notes that have children.
- **A row is keyed by the child and the parent**, so a move is a write of rows, and two devices filing the same node
  under the same parent make one row.

### Reading the tree

`tree.ts` gives the view `node_tree`, one row per entry not rejected, in the columns the tree is read in: `id`, its home
`parent_id`, `name`, `position`, `is_archived`, `type`, `status` and `created_at`. Global's `parent_id` is null, and any
node whose home row is missing, as one not yet synced, reads as under Global. Search, scopes, jobs, blueprints,
guidance, the graph, conversations and the item calls read the tree through it, and what is beneath a node, through
clones too, through `with_beneath` in `parents.ts`. Nothing writes to the view.

**One level at a time.** A model with a small window walks the tree with three reads (`nodes.ts`), each answering a
page at a time, at most 50 and 20 when no limit is given (`node_page`), with the total and `next_offset` when there is
more:

| Call                                           | What it gives                                                                                                  |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `list_nodes(parent_id?, offset?, limit?)`      | The nodes directly beneath one, Global when left out, home and clones alike (a clone marked `clone`), each with its id, name, type, how many nodes sit beneath it, how many items are filed under it and, when its body carries no sources, its first line |
| `list_node_items(id, offset?, limit?)`         | The items filed directly under one node, newest first, each with its id, app, kind, title, state, its note and how many other nodes hold it |
| `get_node_path(id)`                            | The path from Global down to the node along its home parents, each step's id, name and type                   |

The run asking a model keeps these three even when CODEX's other calls go to specialists, and the instructions tell it
to look before answering a question about the user's own tree.

### Writing the tree

An engine is shown the calls named for nodes; the calls named for contexts they stand for keep working for tokens, MCP
clients, the page and any engine that names one, but are hidden from an engine's tool list
([Tools and the action policy](tools-and-the-action-policy.md#which-calls-are-tools)). Each has its policy level and
summary:

| Call                                             | What it does                                                                                              |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `list_contexts(include_archived?)`               | Every node with its home parent, place, type, clones' parents (`also_under`) and how many items are filed under it |
| `get_context(id)`                                | One node whole: its body, its parents, the items filed under it with what the checks found, its feeds and view |
| `add_context(name, parent_id?)`                  | Adds a note under the node given, or directly under Global; titles need not be unique                    |
| `rename_context`, `set_context_archived`         | Renames a node, Global included; archives one, never Global                                               |
| `move_context(id, parent_id, position?)`         | Moves a node's home, what is beneath it with it; a node it was cloned under becomes its home              |
| `add_node_parent(id, parent_id)`                 | Puts a node under a second parent, as a clone                                                             |
| `remove_node_parent(id, parent_id)`              | Takes a clone away; a home is changed by moving                                                           |
| `remove_context(id)`                             | Removes a node and those whose home is beneath it, but for one also under a parent outside, which stays there |
| `set_context_view`, `set_card_places`, the feed calls, `import_contexts`, `export_contexts` | As before, on any node                           |
| `add_node`, `rename_node`, `move_node`, `archive_node`, `remove_node` | The same as `add_context`, `rename_context`, `move_context`, `set_context_archived` and `remove_context`, at their levels |
| `merge_nodes(id, into_id)`                       | Merges one node into another as one change: the nodes beneath it (homes and clones), the items filed under it with their notes, the feeds it follows, its `entry_links` (repointed, dropping duplicates and self-links) and its body (enforcing the body cap, appended with its sources) go to the other, then it is removed; History undoes it whole |

- `merge_nodes` refuses Global, a node into itself, a node into one beneath it and a node CODEX keeps.
- `import_contexts` is page-only.
- Nothing goes under itself or anything beneath it, through homes or clones; such a move or clone is refused in plain
  words.
- `add_entry` puts any entry under the `parent_id` it is given, and the generic entry calls change, retire and remove
  nodes of every type ([Entries](entries.md)).
- At the page or from an engine (through the action policy), `add_node` / `add_context` creates an accepted note and
  records `maker`/sources; from a `program` (token or MCP), it creates a `proposed` note, and programs can rename,
  archive, move, clone, merge or remove only their own still-proposed nodes, matching [Entries](entries.md#who-decides).

## Items and what is filed where

| Table           | Holds                                                                                                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `items`         | One row per thing in another app, keeping only what the collector last said: title, snippet, where it opens, a state and a few facts.                                  |
| `context_feeds` | A node's bindings: the groups or containers in another app it is tied to, such as an X-Tasks tag or a Files folder, by the node's id, each with its direction.                |
| `binding_runs`  | How each binding last synced on this device: when, ok, partial or failed, the error and its counts. Not synced and not in History.                                     |

An item's id is the collector's id plus the source's own id, such as `x-tasks:<task id>` or `email:<Message-ID>`. Two
devices adding the same item therefore make the same row, and sync merges them.

- **One relation.** An item filed under a node is its item node's row in `entry_parents` under that node, with a few
  words on what it is to the node, the feed that brought it, `found`, `checked_at` and `restates`. Filing an item by
  hand (`add_item`, `add_item_to_contexts`, `add_entry_reference`) or through a binding places the item node there,
  made first from what its collector said or from its id; its first place is its home and the others clones. Taken
  from its last node it stays in the tree under Global, like any node. The entries' step `item_places` moved every row
  of the old `filed_items` there and dropped it.
- **The item need not be kept.** An item filed by its id alone, with no row in `items`, shows by its id and stays not
  checked; refresh covers the items CODEX keeps a pointer to.
- **What the checks found** is kept on the filed row: `found` (missing when 0), `checked_at`, and `restates`, what of the
  item the node's body repeats ([Self-maintenance](self-maintenance.md#the-built-in-jobs)).
- Taking an item out from under a node leaves its row in `items`, so History can put a removed node back with its
  items.

### Conversations are items

A conversation with the assistant is an item of kind `conversation`, kept by CODEX itself rather than another app (see
[Conversations and runs](conversations-and-runs.md)). `move_item` moves it between nodes, `remove_item` refuses to take
it out from under its last node, and `delete_conversation` deletes it instead.

## Global

Global is the root of the tree and the catch-all: the fixed note `global` (`global_context_id` in `model.ts`), named
"Global" until the user renames it. It is open whenever nothing else is, and where it stands for everything, search and
the graph cover everything.

| Call                                                           | With Global                                                                                                                      |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `move_context`, `remove_context`, `set_context_archived`, `add_node_parent` | Refuse it with a plain message                                                                                      |
| `remove_entry` and the other generic entry calls             | Refuse to remove it, as a fixed entry; `list_entries` never lists it                                                             |
| `rename_context`, `set_context_notes`                      | Take it like any node; guidance directly under Global applies everywhere                                                         |
| `add_context`, `add_entry`, `move_context` with a null parent | Put the node directly under Global                                                                                           |
| Any call that took `context_id: null` for "no context"       | Still takes null, which means Global (`context_or_global`), so tokens, MCP clients and engines made before it keep working     |

- Conversations and blueprints made with no node are Global's.
- Where Global stands for everything, `scope_of` turns it into null. Search, the graph and `refresh_items` then cover
  everything kept.
- A blueprint and guidance directly under Global apply everywhere.

### `ensure_tree`

`ensure_tree` (`records.ts`) runs on every open and every write, and writes only what is out of place:

1. It makes Global with `ensure_fixed_entry` when it is missing, and keeps it accepted, in use, fixed and unarchived.
2. It takes in what a device not yet updated syncs: an entry of the old type `context` becomes a note, and a `parent_id`
   and `position` in an entry's attributes become its home row and leave the attributes.
3. It keeps Global under nothing, and takes away a row under a node that is gone or under itself.
4. It gives a node with no home its first clone's parent, or Global; of a node with two homes, as two devices' moves
   leave, it keeps the newest.
5. It puts every node of a cycle of homes under Global, and takes away a clone that would close a cycle.
6. It files under Global every conversation and blueprint filed under no node that is not deleted.

### The tree under sync

Every device converges on one Global and one tree with no cycle: the fixed id makes every device's Global the same
entry; a row's key is its child and parent, so the same filing is one row; and every choice `ensure_tree` makes depends
only on the rows, which every device holds alike once synced, so each makes the same one. This is tested in
`tests/shared/history/global_context.test.ts`.

## History and undo

A node's versions are kept under the History kind `entry` ([Entries](entries.md#history)): its entry, its rows in the
tree, the items filed under it, its feeds and its links, without its view and card places, so moving a card keeps no
version. Removing a node removes the nodes whose home is beneath it, and restoring it brings them back with it.

The versions contexts kept before they became notes stay under the kind `context`, which keeps no new ones. Restoring
one puts the note back as the context was: its home from the parent it kept, its memberships as filed items, its feeds,
and each of its links that is gone. Undo of a change noted under that kind is refused; History keeps its versions to
restore by hand.

## The page

The tree has no page of its own: it lives in the sidebar, and the main area shows the open node.

- **The sidebar's tree** (`NodeTree.tsx`, on X-App's `Tree`) holds every node of every type, each with its type's dot
  and the count of items filed under it. A clone shows again, in italics, as an "also here" row under its second
  parent. Dragging a row onto or beside another moves its home; a node's menu adds a note beneath it, notes from another
  app, a blueprint or a job, renames it, puts it under a second parent ("Also put under…"), archives it or deletes it;
  a clone's menu takes it out from under that parent.
- **A node's page** (`NodePage.tsx`, at `#/context/<id>`, the route contexts had; `#/context` alone and `#/overview`
  open Global) is one outline for every type: its breadcrumb along its home and its name, its type and the parents it
  is cloned under; its body as a card of its own, read as Markdown and edited in place; what its type adds; **Beneath**,
  the nodes beneath it at any depth, each unfolding to the items filed under it; **Items filed here**, as a list, cards,
  cards by kind or the graph, each with Missing, Not checked or Restates as the checks found; its jobs; and **Links**
  last. "Add beneath" makes a node of any type under it; "File an item" files one from another app.
- **What a type adds** is registered, never written into the page: a type calls `register_node_type` (`node_types.tsx`)
  with a widget for the node page, such as a guidance node's kind and an entity's kind and other names, and the columns
  it will add to one table of nodes. The Notes, Guidance, Blueprints, Jobs and Interests pages stay views over nodes of
  their type until that table replaces them ([roadmap step 7](../roadmap/README.md#step-7-the-tree-at-work)).
- **Search** has a page of its own in the sidebar, where the first page had its search box.
- `codex://context/<id>` links open a node's page as they opened a context's.

## Export and import

`export_contexts` writes each node as a row of the columns contexts had, with its home parent and place, its view and
the group its children were made from as `context_views` and `context_seeds` rows, and each filed item as a
`context_items` row, the shape files had before. `import_contexts` reads both: a node it names that is here is set to
the file's, and one that is not comes in as a note. Importing the same file again changes nothing.

## Upgrading

The contexts' step `filed_items` makes `filed_items`, copies every row of `context_items` into it with its note, place
and feed, drops `context_items` and the view `context_tree`. The entries' step `nodes`, which runs after it, makes the
parent rows, turns contexts into notes and references into filed items, and makes the view `node_tree`
([Entries](entries.md#upgrading)). The old `contexts`, `context_views` and `context_seeds` tables stay in the database,
unsynced and unused. This is tested in `tests/shared/contexts/nodes_migration.test.ts` on a store built in the old shape,
the owner's size among them: 47 contexts and 2,750 kept items.

### A device not yet updated

Sync carries rows of the tables both devices know and leaves out the rest, so until every device is updated:

- **It keeps its own tree as it was.** The steps run with sync's triggers off, so an updated device sends nothing of
  its own conversion; the old device still reads its contexts from their attributes and its items from `context_items`.
- **What it files does not reach updated devices, nor theirs it.** Its rows of `context_items` and `entry_references`
  are of tables updated devices no longer have, and their `filed_items` and `entry_parents` rows of tables it does not
  have; each side leaves the other's out.
- **What it changes of an entry does reach them.** A rename, a body or an archived flag merges as before. A context it
  makes, or a move it makes, arrives as an entry of type `context` or a `parent_id` in the attributes, which
  `ensure_tree` takes in as a note in that place and sends back as a change. The old device then sees that context as a
  `note` with no parent of its own, under Global, a type it does not know, until it updates.
- **Update every device** before relying on the tree; then each converges on the same one.

## Bindings

A binding ties a node to a group or container in another app: an X-Tasks tag, a Files folder, a Firefox bookmark
folder. It is a row of `context_feeds`, named by its node, collector and external id joined with `|`, which is the id
`list_bindings` gives.

- **Direction.** `pull` files the group's items under the node now and on every refresh, and lets them leave when they
  leave the group, unless the user filed them by hand or gave them a note; `filed_items.via` says which binding
  brought each. `push` places items filed under the node into the container, moving them there in their app, when the
  binding is synced or a routing rule files them there. `both` does each. Any node can bind in any direction the
  collector allows: pulling needs its `feeds`, pushing its `containers.place`.
- **Calls.** `list_bindings`, `list_binding_targets`, `add_binding`, `update_bindings` and `remove_bindings` belong to
  the contexts feature, which owns pulling; `sync_bindings` and `preview_binding_sync` belong to the containers
  feature, which owns placing items in other apps. Adding a binding that pulls pulls straight away.
- **Removing.** `remove_bindings`, and `update_bindings` turning pull off or moving a binding to another node, let the
  items it brought leave its node, unless `keep_items`, when they stay as filed by hand.
- **Last sync.** Every pull, by refresh or by `sync_bindings`, and every push by `sync_bindings`, writes the binding's
  row in `binding_runs`. It is kept apart from `context_feeds` because that table is synced and watched by History,
  and a refresh every half hour would make a version each time.
- **Before bindings had a table** a container kept them in its `bindings` attribute. The containers feature moves any
  it finds, from an old database or a device not yet updated, into `context_feeds` when the store opens and after each
  write.
- **The page.** The Bindings page lists every binding in X-App's `DataTable`, grouped by node; a node's page shows its
  own in the same table. Drag a row onto another node's group to move the binding there.
