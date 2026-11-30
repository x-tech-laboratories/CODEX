# Contexts and items

[How CODEX is put together](../architecture.md)

A context is an entry of type `context` in [long term memory](long-term-memory.md): a node in a tree of projects and
areas, rooted at Global. An item is a pointer to one thing in another app, holding only what that app last said about
it. Contexts hold items, each with a note; other entries belong to a context by a `part_of` link.

**Code:** `src/shared/contexts/` (`schema.ts`, `tree.ts`, `model.ts`, `records.ts`, `transfer.ts`, migrations),
`src/shared/history/store.ts` (the `context` kind), `src/shared/policy/undo.ts`, `tests/shared/contexts/`,
`tests/shared/history/global_context.test.ts`. Built on [entries](entries.md) 2026-11-30.

## A context is an entry

The contexts feature registers the entry type `context` (`register_entry_type` in `records.ts`) and keeps the tree's
rules. Each context is one row of `entries`:

| Part of the context | Where it is kept                                                                 |
| ------------------- | -------------------------------------------------------------------------------- |
| Its id              | The entry's id; Global's is the fixed id `global`                                |
| Its name            | The entry's title                                                                |
| Its purpose         | The entry's body, empty until the purpose is asked for                           |
| Its parent          | The attribute `parent_id`; Global has none                                       |
| Its place among its siblings | The attribute `position`                                                |
| Archived            | The attribute `archived`                                                         |
| How the assistant works in it | [Guidance](guidance.md) entries part_of it, not an attribute; notes kept in the attribute `notes` before are left unused |
| How its page shows its items | The attributes `view` and `card_places`                                 |
| The group its children were made from | The attribute `seeded_from`, such as an X-Tasks filter group   |

- **The tree is these attributes, not links.** A context's parent is a value on it, so moving one is one write, and
  sync merges it like any other attribute.
- **Attributes are one map column** (`entries.attributes`), each key merged on its own by sync, so two devices changing
  different attributes of one context, or its name on one and its archived flag on the other, both keep their change.
- **Every attribute may be missing**, as a key not yet synced is, and reads as its default: a context with no parent
  reads as under Global.
- **Entries belong to a context** by an accepted, open `part_of` link to its entry, and may belong to several.
  `list_entries` takes `context_id`, and `include_beneath` for the contexts under it too.

### Reading the tree

`tree.ts` gives the view `context_tree`, one row per context entry, reading its attributes from `entries.attributes`
with `json_extract`, in the columns the tree is read in: `id`,
`parent_id`, `name`, `position`, `is_archived` and `created_at`; its SQL still gives the unused `notes`, which `tree.ts` leaves out. Global's `parent_id` is null, and any other
context with none reads as under Global. Search's tree, scopes, jobs, blueprints, guidance, the graph, conversations
and the item calls read contexts through it. Nothing writes to it.

### Writing the tree

Only the context calls write a context, each keeping its name, arguments, result, policy level and summary:
`add_context`, `rename_context`, `set_context_archived`, `move_context`, `remove_context`,
`set_context_view`, `set_card_places`, the feed calls and `import_contexts`.

- A context is accepted whoever makes it, made by `user` at the page, or by the `engine` or `program` that called.
- Names need not be unique: two contexts of the same name may sit in different places.
- `remove_context` removes the context and every one inside it, with their memberships, feeds, attributes and links,
  and the guidance entries part_of them and of no other context.
- A context's guidance is written with `set_context_notes` or `set_guidance` from the guidance feature
  ([Guidance](guidance.md)); `get_context` no longer gives notes.

**The generic entry calls refuse a `context` entry.** `add_entry`, `change_entry`, `retire_entry`, `restore_entry`,
`remove_entry`, `add_entry_reference` and `remove_entry_reference` say to use the context calls instead
(`own_calls` on the type, `guard_own_calls` in `entries/types.ts`), so one root, no cycle and the order among siblings
cannot be bypassed. `link_entries` and `unlink_entries` take a context like any entry. The action policy lists no level
for a refused call and type, such as `add_entry:context`.

## The tables

| Table             | Holds                                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `entries`         | The contexts, as above                                                                                                            |
| `items`         | One row per thing in another app, keeping only what the collector last said: title, snippet, where it opens, a state and a few facts. |
| `context_items` | Which contexts hold which items, with a note each, by the context's entry id.                                                        |
| `context_feeds` | The groups in another app a context follows, such as an X-Tasks tag, by the context's entry id.                                      |

An item's id is the collector's id plus the source's own id, such as `x-tasks:<task id>` or `email:<Message-ID>`. Two
devices adding the same item therefore make the same row, and sync merges them.

The migration `context_entries` drops the foreign keys from `context_items` and `context_feeds` to the old `contexts`
table and makes the view; the step `context_tree_attributes` remakes the view to read the attributes column. The old `contexts`, `context_views` and `context_seeds` tables stay in the database, unsynced
and unused by the code. The source holds no code that carries their rows over: the owner copies them once with a
script kept outside the repository, through `import_contexts`. A new store starts with Global alone.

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

- The fixed entry `global` of type `context` (`global_context_id` in `model.ts`), made with `ensure_fixed_entry`.
- Named "Global" until the user renames it.
- Every other context sits under it.
- The page's pane and tree fall back to it when nothing else is open.

### How calls treat it

| Call                                                           | With Global                                                                                                                      |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `move_context`, `remove_context`, `set_context_archived` | Refuse it with a plain message                                                                                                   |
| `remove_entry` and the other generic entry calls             | Refuse it, as a fixed entry and as a context                                                                                     |
| `rename_context`, `set_context_notes`                      | Take it like any context; guidance for Global applies everywhere                                                                                                        |
| `add_context`, `move_context` with a null parent           | Put the context directly under Global                                                                                            |
| Any call that took `context_id: null` for "no context"       | Still takes null, which means Global (`context_or_global`), so tokens, MCP clients and engines made before it keep working     |

### Global as the catch-all

- Conversations and blueprints made with no context are Global's.
- Any item can be added to it.
- Where Global stands for everything, `scope_of` turns it into null. Search, the graph and its proposals, and
  `refresh_items` then cover everything kept.
- Inside any other context, the scope stays that context and those under it.
- A blueprint in Global applies everywhere.
- Guidance part_of Global goes into the instructions of every conversation, wherever it was started (see
  [Conversations and runs](conversations-and-runs.md)).

### `ensure_global`

`ensure_global` (`records.ts`) runs on every open and every write, and writes only what is out of place:

1. It makes Global with `ensure_fixed_entry` when it is missing, and keeps it accepted, in use and fixed.
2. It keeps Global with no parent and unarchived.
3. It puts under Global every other context with no parent, a parent that is no context, or caught in a cycle.
4. It gives Global a membership of every conversation and blueprint in no context that is not deleted.

### Global under sync

Every device converges on one Global, one tree and one membership each, with no cycle:

1. The fixed id makes every device's Global the same entry, merged column by column by the sync engine, and its
   attributes key by key.
2. A context with no parent, or whose parent was removed on another device, is put under Global, writing the same
   value, `global`, on every device.
3. Two devices moving two contexts under each other make a cycle once their changes meet. Every context of the cycle
   is put under Global, the same ones on every device.
4. The membership keys are the context and the item, so two devices adding the same make the same membership.
5. Global's own parent is always none, so no cycle reaches it.

This is tested in `tests/shared/history/global_context.test.ts`.

History's install gives Global a first version with the id `first_seen:global`, the same on every device.

## History and undo

A context keeps its History kind, `context`, rather than the entries' kind `entry`, which leaves contexts out:

- A version holds the context's entry, its attributes but `view` and `card_places`, its memberships and feeds, the
  entry links touching it, and its row as `context_tree` reads it (`contexts`), which the History page
  and the item calls show.
- Moving a card or switching the view leaves no version.
- Restoring a version puts back the entry, those attributes, the memberships and feeds, and each link that is gone
  while both its ends exist; a link still there is left as it is.
- Restoring keeps the context's `view` and `card_places` as they are now.
- A version kept while attributes were rows of `entry_attributes` holds them beside the entry, and is restored with them
  folded into its attributes.
- A version kept before contexts were entries, holding only the old `contexts` row, is restored as the entry it now is.

Undo (`policy/undo.ts`) keeps its two kinds, `context` and `entry`: a context change by the assistant is noted and
undone through the `context` kind as before, parents before what sits inside them, and a context it made is removed
with `remove_context`. A context's links are left out when undo checks whether it changed since.

## Export and import

`export_contexts` writes each context as a row of the columns `context_tree` reads, with its view and the group its
children were made from as `context_views` and `context_seeds` rows, the shape files had before contexts were entries.
`import_contexts` reads both, making each context under its id or setting it to the file's, through `put_context`.
Importing the same file again changes nothing.
