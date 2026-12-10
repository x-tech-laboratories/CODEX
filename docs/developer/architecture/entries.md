# Entries

[How CODEX is put together](README.md)

An entry is something CODEX itself knows or does: short and typed, a node of one tree with a home parent, any nodes
beneath it and links to other entries. The tasks, notes, files and emails it is about stay in their own apps, filed
under it by id and never copied. Entries are the store of [long term memory](long-term-memory.md); the tree's rules and
the items are on [The tree and its items](contexts-and-items.md).

**Code:** `src/shared/entries/` (`schema.ts`, `types.ts`, `parents.ts`, `records.ts`, `reading.ts`, `writing.ts`,
`history.ts`, `store.ts`), `src/shared/policy/policy.ts`, `summaries.ts`, `undo.ts`, `src/shared/privacy/results.ts`.
Built 2026-11-30, made one tree of nodes the same day. The Graph page and a node's Graph view draw them ([The knowledge
graph](the-knowledge-graph.md)).

![Entries](../diagrams/architecture/entries-1.png)

The feature sits in the second layer, beside contexts (`tests/shared/layers.test.ts`), so every feature that registers
a type can import it. Its own code imports only same- or lower-layer modules plus shared `model.ts` and `manifests.ts`
files, never higher-layer `schema.ts` tables (message-evidence lookups are registered from `conversations/store.ts` via
`set_message_evidence_reader`).

## The tables

Four synced tables (`schema.ts`); an item filed under a node is its item node's row in `entry_parents`.

| Table                | Holds                                                                                                                                                       |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entries`          | An entry's type, title (at most 200 characters), a Markdown body (at most `longest_entry_body`, 2,000 characters), its attributes as one JSON object (`attributes`), the common columns, `retired_at` and `is_fixed` |
| `entry_parents`    | Where a node sits: `child_id`, `parent_id`, `position` among the parent's children, and `is_home`, 1 for the home row its breadcrumb follows and 0 for a clone; keyed by the child and the parent |
| `entry_links`      | A typed link between two entries (`about`, `related_to`, `depends_on`, `same_as`), an optional label, the common columns, `valid_from` and `valid_until`; a `part_of` link only kept from before the tree, read by nothing |
| `entry_decisions`  | Each accept and reject the user made of a proposed entry or link, with who made what was decided (`made_by`, `rule`, `engine`, `model`); kept when the entry or link goes, a log outside memory |

- **Attributes are one JSON object** in the column `attributes`, declared to sync as a map column
  (`synced_tables(entries_tables, { map_columns: entries_map_columns })` in `store.ts`). X-App's sync engine keeps a
  version of each top-level key of a map column and merges each key on its own, so two devices changing different
  attributes of one entry both keep their change, and a key one removes goes on the other. Keys are written in order,
  so every device writes the same text.
- **The body cap** is enforced on every write, so an entry says what items are for and never grows into a copy of them.
- **A node's place** is its rows in `entry_parents`: exactly one home row, any number of clone rows, no cycle, and
  Global, the fixed root, under nothing. `add_entry` puts a new entry under the `parent_id` given, or directly under
  Global; the contexts feature's calls move it and add or take away a clone, and its tidying keeps the rules whatever
  sync brings ([The tree and its items](contexts-and-items.md#the-tree)).
- **An item filed under a node** is its item node's row in `entry_parents`, read as `item_places` (`records.ts`), and
  does not need the item to be in `items`. The calls give
  it an id, the node's and the item's joined by a slash. The reference check sets `found` and `checked_at`, and the
  restatement check `restates`, what of the item the node's body repeats. The reference check also asks a connection
  that answers the item calls about its items CODEX keeps no pointer to; the restatement check looks only at items
  CODEX keeps. Any other stays not checked ([Self-maintenance](self-maintenance.md#the-built-in-jobs)).
- **A link** that stops being true is closed by setting `valid_until`. `remove_entry_link` deletes only the user's own
  link, or a program's own while it waits; one another maker made is kept as rejected. A link of type `part_of` is
  refused: where an entry belongs is its place in the tree.
- **A fixed entry** (`is_fixed`) is one CODEX makes under an id every device gives alike (`ensure_fixed_entry`), such as
  Global and, later, the user's own entity. It cannot be removed, and it is never proposed, so never rejected.

### The common columns

Entries and links carry these columns.

| Column                                | Meaning                                                                                       |
| ------------------------------------- | --------------------------------------------------------------------------------------------- |
| `status`                            | `proposed`, `accepted` or `rejected`                                                    |
| `made_by`                           | `user`, `rule`, `engine` or `program`, with the `rule`, or the `engine` and `model` |
| `evidence_ref`, `evidence_excerpt` | An `item:<id>` or `message:<id>` and a short excerpt                                      |
| `sources`                           | The collector ids whose content it carries, as JSON                                           |
| `created_at`, `changed_at`, `recorded_at`, `decided_at` | When it was made, changed and accepted or rejected                       |

## Types

A feature registers each type with `register_entry_type` (`types.ts`): a name, what the type is for, and the shape of
its attributes as a [Zod](https://zod.dev) schema. Adding a type never edits this feature.

- `add_entry` and `change_entry` check the attributes against the shape. An unknown type or attributes that do not
  fit are refused in plain words.
- **Every node carries the attributes the tree writes**, whatever its type (`node_attributes` in `types.ts`):
  `archived`, `view` and `card_places` for how its page shows its items, `seeded_from` for the group in another app its
  children were made from, and `notes`, guidance kept by contexts before it became guidance nodes, left unused. They are
  checked apart from the type's own.
- **A type says what a node can do, never where it may sit**: any type may have nodes of any type beneath it.
- `change_entry` sets attributes key by key, a key given as `null` removed, and checks what results as a whole.
- `list_entry_types` gives each type's shape as JSON Schema (`z.toJSONSchema`).
- `entries` registers `note`, the plain type, with no attributes of its own; Global is a note. The graph feature
  registers `entity` ([The knowledge graph](the-knowledge-graph.md#entities)) and the guidance feature `guidance`
  ([Guidance](guidance.md)). Later steps register `blueprint`, `interest`, `job` and `summary` from their own
  features. The type `context` was registered by the contexts feature until every context became a note
  ([Upgrading](#upgrading)).
- Every generic call takes every type. A type keeps its rules in hooks instead: `prepare` checks and shapes a node
  after its attributes are checked and before `add_entry` or `change_entry` writes it (a job's instruction is required
  and mirrored as its body; a blueprint needs when it applies and its steps), and `removed` clears what the type keeps
  beside the node as `remove_node` removes it (a job's queued events; a blueprint's changes and uses). A feature's own
  calls, such as `add_job`, remain as shortcuts.
- **Attribute groups.** An entity's, guidance's, job's and blueprint's own attributes are kept in a group under the
  type's name (`{entity: {kind, other_names}}`), so one node may carry several, such as a note that is also an entity;
  each group is checked against its type's shape (`checked_attributes`, `types.ts`). Callers may still give a type's own
  keys flat, which `folded_attributes` moves into its group, and `change_entry` changes a group key by key. Readers use
  `group_of` (`model.ts`). The migration step `group_flat_attributes` (`renames.ts`) moved the flat keys into groups,
  and runs again on open and after each sync for rows a device not yet updated sends flat. A container's attributes stay
  flat while its bindings move to their own table.
- **The attributes decide the type.** A node's `type` is the first attribute group it carries in deciding order (job,
  blueprint, guidance, entity, field), else a container when it has bindings, an item when it has an app pointer, or a
  note. SQLite works the column out itself (`type_from_attributes_sql`, `schema.ts`), as a generated column nothing
  writes and sync leaves out; `type_from_attributes` (`types.ts`) decides the same before a write, so a note given an
  entity's group becomes an entity and runs its `prepare`. A registered type is therefore an attribute group or one of
  note, container and item. Flat keys a device not yet updated sends read as a note until the tidying after sync moves
  them into the group their keys belong to.
- **Custom fields.** The user defines a field as a node carrying the built-in `field` group: its title is its name,
  and `{key, kind, choices, column}` say the key its values are kept under (made from the name once, kept when it is
  renamed), the kind of value (text, number, date, choice, yes_no or node), the choices and whether tables show it as
  a column. Any node keeps its values in the core attribute `custom` by key, checked against the field's definition
  by `check_custom` (`writing.ts`) and changed key by key. The attribute sheet adds, edits and removes them; the nodes
  table shows those marked as a column; search indexes their text.
- **Found by what they carry.** Jobs, blueprints, guidance and entities are found with `carries(group)` (`records.ts`),
  not by type, so a guidance node that is also an entity is in the graph as an entity, and a job that is also a
  blueprint is listed among both.
- **The attribute sheet** on a node's page (`src/web/contexts/AttributeSheet.tsx`) lists the groups the node carries,
  each removable, shows the widgets of those besides its type's, and adds another through the fields that group's
  `form` asks.
- Every create button opens one New dialog (`src/web/contexts/NewNodeDialog.tsx`): a title, where the node goes, its
  type, and the fields the type registers as `form` with `register_node_type` (an entity's kind, guidance's kind, a
  job's instruction and schedule, a blueprint's applies-when and steps). **From an app…** files an item instead. `set_entry_attributes`, `insert_entry`, `delete_entry_rows` and
  `remove_node` (`writing.ts`) are what a feature writes with.

## Who decides

The caller (`src/shared/caller.ts`) decides: `page`, unless the server's call route sees a bearer token or the call came
through MCP, which is a `program`; an engine's run calls as `engine`.

| Caller                                      | What it writes                                                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| The user at the page                        | Accepted at once, made by `user`. One of that type and title, or that link, waiting or once rejected, is accepted instead |
| An engine, through the action policy        | Accepted, made by `engine` with its engine and model, carrying the sources its run had read                         |
| A program (a token, or either MCP endpoint) | Proposed, made by `program`. One already waiting is given back; one the user rejected is refused                    |

- A program changes, retires, removes, links from or references only what it proposed while that still waits.
- A rejected proposal stays as a rejected row, so the same entry or link is never made again by an engine or a program.
- `accept_entry_proposals` and `reject_entry_proposals` are page-only. Accepting a link accepts the proposed entries at
  its ends; rejecting an entry rejects the links proposed to it.
- An entry of a type and title already in use is refused (scoped to siblings under the same home parent for `note` entries, and globally for other types); the caller changes that one instead.
- A type may register an identity (`identity` in `types.ts`): a group its entries are compared within and the names
  each goes by, such as an entity's kind, title and other names. An entry of the same group sharing a name is then the
  same one: the user is refused as above, and an engine or a program is given its id back instead of a second. A change
  of title is refused when another in use of that group has the title.
- Each accept and reject the user makes of a proposal, and each link of another maker the user removes, is kept in
  `entry_decisions`; `list_entry_decision_counts` totals them per maker.

## Calls

| Call                                                   | What it does                                                                                              |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `list_entry_types()`                                 | The types, each with its attributes' shape                                                                |
| `list_entries(filter?, limit?)`                      | By type and status, or by where in the tree (`context_id`: the nodes directly under it, home and clones alike; with `include_beneath` every node beneath it); rejected and retired left out unless asked, Global never listed |
| `get_entry(id)`                                      | One entry with its links, of any status, open or closed, and the items filed under it                     |
| `search_entries(query, type?, limit?)`               | Every word in the title or body, in any case, by plain SQL; `search_index` finds entries by words and meaning too |
| `list_entry_proposals(type?, limit?, after?)`        | What waits, entries then links, a page at a time                                                          |
| `add_entry(type, title, body?, attributes?, evidence?, parent_id?)` | Adds one under the node given, or directly under Global                                     |
| `change_entry(id, changes)`                          | Title, body, attributes                                                                                   |
| `retire_entry(id)`, `restore_entry(id)`            | Takes one out of use, kept in its place with its links and filed items and shown as archived, and back    |
| `remove_entry(id)`                                   | Removes one with its attributes, links and filed items, and every node whose home is beneath it but for one also under a parent outside, which stays there |
| `link_entries(from, to, type, label?, valid_from?, evidence?)` | Links two                                                                                     |
| `unlink_entries(id, until?)`                         | Closes a link                                                                                             |
| `remove_entry_link(id)`                              | Removes a link: the user's own goes, another maker's is kept as rejected; removing a `same_as` link undoes a join |
| `add_entry_reference(entry_id, item_id, note?)`      | Files an item under the entry by its id; filing one already there changes its words                       |
| `remove_entry_reference(id)`                         | Takes a filed item out, by the id `get_entry` gives it                                                    |
| `accept_entry_proposals(ids)`, `reject_entry_proposals(ids)` | Page-only                                                                                       |
| `list_entry_decision_counts()`                       | How many proposals the user accepted and rejected, by who made them                                       |

After every write, links, filed items, feeds and tree rows whose entry is gone (such as one removed on another device)
go too; an entry's attributes go with its row. Moving a node, a second parent and the tree's own rules are the
contexts feature's calls ([The tree and its items](contexts-and-items.md#writing-the-tree)).

## Engines

Every call but the two page-only ones, `remove_entry_link` and `list_entry_decision_counts` is offered to engines,
through the tree's specialist (`ask_tree`, whose guidance is `own_guidance.tree`, `own_guidance.memory` and
`own_guidance.links` in `prompts.json`). The graph draws the entries, so its specialist is theirs ([The knowledge graph](the-knowledge-graph.md#engines-and-the-graph)).

### The action policy

Each change has a level per entry type, kept in `action_policy` under `<call>:<type>`, such as `add_entry:note`
(`typed_calls` and `level_of` in `policy.ts`).

- The type comes from the call's arguments: the type given to `add_entry`, or the type of the entry the call names.
- Every level starts at `proposal`, the policy's default, `note` included.
- Settings lists one row per call and registered type that call takes, such as "Add entry (note)".
- Each change has a plain-words summary naming the entries (`summaries.ts`).
- A run that read outside content, or a background run, still waits whatever the level.

`add_entry`, `change_entry`, `link_entries` and `add_entry_reference` are `sourced_calls`. A run passes them the
engine, the model and the sources it had read, as it passes the proposing calls theirs, and what they write carries
those sources.

### Undo

A change to the tree made at `auto` or approved can be undone from the conversation
([Tools and the action policy](tools-and-the-action-policy.md#undo)). `undo.ts` notes the node versions History made,
with `kind: "entry"` on each step.

- Undoing restores each node's version before, a parent before what sits under it, or removes a node the change made.
- A link is kept in both its entries' versions, so undoing it restores both.
- A version with the same rows counts as unchanged, such as one an undo of a later change restored.
- A change noted before contexts became nodes, under the kind `context`, cannot be undone; History keeps its versions
  to restore by hand.

### Screening for a hosted engine

`list_entries`, `search_entries`, `get_entry` and `list_entry_proposals` count as outside content. Their results are
screened by `sources` (`privacy/results.ts`):

- an entry carrying a source not marked "May be sent to a hosted engine" is withheld whole;
- a link is withheld on its own sources and those of the entry at either end;
- an entry with no sources is the user's own and never taints a run.

`list_entry_types` gives back only CODEX's own words.

An evidence excerpt is kept as given. Entries sit below the privacy feature, so they rely on the entry or link being
withheld whole from a hosted engine instead.

## History

Every node is one History kind, `entry` (`entries/history.ts`). A version holds the entry's row with its attributes but
`view` and `card_places`, every link touching it, its rows in the tree, the items filed under it and its feeds. So a
removed node comes back with all of them, each link only while the entry at its other end exists, its place only while
its parent exists (else under Global), and with the nodes removed along with it beneath it (`parent_of`). Moving a card
or switching the view keeps no version, and restoring keeps them as they are now.

Versions kept before the tree are read too: one holding references has them come back as filed items, one holding
`part_of` links has them come back as its rows in the tree, and one kept while attributes were rows of the old table
`entry_attributes` has them folded into the column. The versions contexts kept under the kind `context` stay readable
and restorable, each restored as the note it is now ([The tree and its items](contexts-and-items.md#history-and-undo)).

## Sync

The four tables sync as rows like the rest, `attributes` key by key as a map column. Two devices changing different
attributes of one entry both keep their change. A removal on one device takes the entry's attributes, links, filed
items and tree rows along on the other. A tree row is keyed by its child and parent, so two devices filing the same
node under the same parent make one row; what two devices' moves leave out of place, two homes or a cycle, is put
right the same way on both ([The tree and its items](contexts-and-items.md#the-tree-under-sync)).

## Upgrading

The entries' step `attributes_column` adds the column, copies each entry's rows of `entry_attributes` into it, and drops
that table; the contexts' step `context_tree_attributes` makes the view `context_tree` read the column. Contexts'
steps run before the entries', so on a new store the view is made before `entries` exists, which SQLite allows.
This is tested in `tests/shared/entries/attributes_column.test.ts`. The entries' step `entry_decisions` adds the log of
decisions; the old graph's own decisions are dropped with its tables ([History](history.md)). The step
`reference_restates` adds the column `restates` to `entry_references`; sync's triggers are made again for it when the
store opens.

The general type was named `memory` until 2026-11-30. The entries' step after `reference_restates`
(`rename_entry_types` in `renames.ts`) renames each `memory` entry, and each version History kept of one, to `note`;
the policy's step after `evidence` (`policy/renames.ts`) moves each level kept under `<call>:memory` to `<call>:note`,
unless that has one of its own, and names `note` in each proposed entries change that named `memory`. Both run while
sync's triggers are off, so each device renames its own rows when it updates and sends nothing for it. A device not yet
updated still writes `memory`: an entry of it that sync brings is renamed when the store next opens or is written
(`rename_stray_entry_types`), a change sync sends on; a level under the old key is read under the new one
(`stored_levels`), and a call naming the old type reaches `note` (`renamed_entry_types` in `model.ts`). That device then
sees `note`, a type it does not know, until it updates. The search index's documents follow the entries on its next pass.
This is tested in `tests/shared/entries/note_rename.test.ts`.

The entries' step `nodes` makes the tree of nodes: it adds `entry_parents`; gives each context its home row from its
attributes `parent_id` and `position` (one with none under Global); turns each accepted, open `part_of` link into a
parent row, an entry's oldest its home when it has none and the rest clones, deleting the links it turned; puts every
other entry directly under Global; renames each `context` entry to `note`, taking `parent_id` and `position` out of its
attributes; copies each reference into `filed_items` with its words, `found`, `checked_at` and `restates`; drops
`entry_references`; and makes the view `node_tree`. It runs after the contexts' step `filed_items`, which made
`filed_items` from `context_items`. Both run while sync's and History's triggers are off, and the store's open puts the
triggers back on the new tables after the last step. This is tested in `tests/shared/contexts/nodes_migration.test.ts`,
on a store built in the old shape. The later step `item_places` gives each item filed without a node one, copies each
row of `filed_items` into `entry_parents` (its first filing its home when it has none) and drops `filed_items`. What a
device not yet updated sees is on [The tree and its items](contexts-and-items.md#a-device-not-yet-updated).

## Note

A `note` is a subject of the tree: it says what the items filed under it are for, where each is found and how they
relate, and holds narrower nodes beneath it. It holds nothing of what an item says, its state or a date its app holds
([Long term memory](long-term-memory.md)). Every context became a note.

- **Its checks.** The maintenance jobs `references` and `restatements` mark each reference whose item is gone from its
  app, and each whose entry's body repeats the item's state, a date or a run of its words; the digest says what they
  flagged ([Self-maintenance](self-maintenance.md#the-built-in-jobs)).
- **Recall.** At the start of each run, the accepted nodes beneath the open node and directly under Global that match
  the user's message go with it, leaving out the open node itself and the guidance that applies there, which the
  instructions hold already ([Conversations and runs](conversations-and-runs.md#recall-from-long-term-memory)).
- **The boundary** is stated once, `memory.boundary` in `prompts.json`, and filled into every prompt that writes
  entries: the conversation's own calls, the graph specialist's guidance (`own_guidance.memory`) and the recalled
  entries.
- **The Notes page** (`src/web/notes/NotesPage.tsx`, at `#/notes`, which `#/memory` still opens) lists the notes,
  retired ones when asked, beside the Graph page's side panel (`NodePanel.tsx`), until one table of nodes replaces it.
  A note's own page is the node page every type shares ([The tree and its items](contexts-and-items.md#the-page)). For a note the panel adds Change (title and body), Retire or Bring back, and
  Remove, and under its references, each with Missing, Not checked or Restates and what it repeats, Remove and a form
  to reference an item by its id, found through the search index or typed.
