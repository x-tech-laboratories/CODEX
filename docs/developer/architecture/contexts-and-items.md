# Contexts and items

[How CODEX is put together](../architecture.md)

A context is a node in a tree of projects and areas, rooted at Global. An item is a pointer to one thing in another
app, holding only what that app last said about it. Contexts hold items, each with a note.

**Code:** `src/shared/contexts/` (`schema.ts`, `model.ts`, `records.ts`, migrations), `tests/global_context.test.ts`

![Contexts and items](../../diagrams/architecture/contexts-and-items-1.png)

## The tables

`src/shared/contexts/` holds three tables (`schema.ts`), written once as a Drizzle schema with drizzle-kit's migrations
beside it.

| Table             | Holds                                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `contexts`      | The tree, by `parent_id` and `position`, with notes and an archived flag. Its root is [Global](#global).                           |
| `items`         | One row per thing in another app, keeping only what the collector last said: title, snippet, where it opens, a state and a few facts. |
| `context_items` | Which contexts hold which items, with a note each.                                                                                    |

An item's id is the collector's id plus the source's own id, such as `x-tasks:<task id>` or `email:<Message-ID>`. Two
devices adding the same item therefore make the same row, and sync merges them.

## Conversations are items

A conversation with the assistant is an item of kind `conversation`, kept by CODEX itself rather than another app (see
[Conversations and runs](conversations-and-runs.md)).

| Call                     | What it does                                                                           |
| ------------------------ | -------------------------------------------------------------------------------------- |
| `add_item_to_contexts` | Puts any kept item in more contexts                                                    |
| `move_item`            | Moves an item between contexts, with its note                                          |
| `remove_item`          | Takes an item out of a context; refuses to take a conversation out of its last context |
| `delete_conversation`  | Deletes a conversation, in place of removing it from its last context                  |

Taking an item out of a context leaves its row, so History can put a deleted context back with its items.

## Global

Global is the root of the tree and the catch-all. It is open whenever nothing else is, and where it stands for
everything, search and the graph cover everything.

### What it is

- A `contexts` row with the fixed id `global` (`global_context_id` in `src/shared/contexts/model.ts`).
- Named "Global" until the user renames it.
- Every other context sits under it.
- The page's pane and tree fall back to it when nothing else is open.

### How calls treat it

| Call                                                           | With Global                                                                                                                      |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `move_context`, `remove_context`, `set_context_archived` | Refuse it with a plain message                                                                                                   |
| `rename_context`, `set_context_notes`                      | Take it like any context                                                                                                         |
| `add_context`, `move_context` with a null parent           | Put the context directly under Global                                                                                            |
| Any call that took `context_id: null` for "no context"       | Still takes null, which now means Global (`context_or_global`), so tokens, MCP clients and engines made before it keep working |

### Global as the catch-all

- Conversations and blueprints made with no context are Global's.
- Any item can be added to it.
- Where Global stands for everything, `scope_of` turns it into null. Search, the graph and its proposals, and
  `refresh_items` then cover everything kept, as null did before.
- Inside any other context, the scope stays that context and those under it.
- A blueprint in Global applies everywhere.
- Global's notes go into the instructions of every conversation, wherever it was started (see
  [Conversations and runs](conversations-and-runs.md)).

### Making Global: the migration and `ensure_global`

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

### Global under sync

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

### Devices not yet updated

- A device not yet updated sees Global as an ordinary top-level context holding everything.
- Deleting Global there would delete everything under it on that device, and the deletion would sync.
- So every device should be updated. History can bring the contexts back, and `ensure_global` remakes an empty Global.

## Planned: long term memory

Decided 2026-11-30 in [doc 5](../../5-long-term-memory.md) and not built yet. This page describes what runs today; this section says what the decision changes here.

- A context becomes an entry of type `context` in the `entries` store, in place of a row of `contexts`. The owner confirmed this on 2026-11-30.
- The tree stays its parent, position and archived attributes, not links, so ordering and Global's fixed id work as they do now.
- Other entries belong to a context by a `part_of` link, and may belong to several.
- Items stay as they are here: pointers in `items`, shown in contexts through `context_items`. An item is never an entry and never a graph node; entries only reference items by id.
- A context's notes become `guidance` entries applying to it ([Guidance](guidance.md)).
- Existing contexts are carried over once, by a one-off script run against the owner's database and kept out of the repository.
