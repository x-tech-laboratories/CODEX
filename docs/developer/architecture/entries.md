# Entries

[How CODEX is put together](../architecture.md)

An entry is something CODEX itself knows or does: short, typed and linked to other entries. The tasks, notes, files and
emails it is about stay in their own apps; an entry references them by id and never copies them. Entries are the
store of [long term memory](long-term-memory.md), step 1 of [its plan](../../5-long-term-memory.md).

**Code:** `src/shared/entries/` (`schema.ts`, `types.ts`, `records.ts`, `reading.ts`, `writing.ts`, `history.ts`,
`store.ts`), `src/shared/policy/policy.ts`, `summaries.ts`, `undo.ts`, `src/shared/privacy/results.ts`. Built
2026-11-30. The Graph page and a context's Graph view draw them ([The knowledge graph](the-knowledge-graph.md)).

![Entries](../../diagrams/architecture/entries-1.png)

The feature sits in the second layer, beside contexts (`tests/shared/layers.test.ts`), so every feature that registers
a type can import it. Its own code imports only `src/shared/` helpers and other features' `model.ts` and `schema.ts`.

## The tables

Four synced tables (`schema.ts`).

| Table                | Holds                                                                                                                                                       |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entries`          | An entry's type, title (at most 200 characters), a Markdown body (at most `longest_entry_body`, 2,000 characters), its attributes as one JSON object (`attributes`), the common columns, `retired_at` and `is_fixed` |
| `entry_links`      | A typed link between two entries (`about`, `related_to`, `part_of`, `depends_on`, `same_as`), an optional label, the common columns, `valid_from` and `valid_until` |
| `entry_references` | An entry, an item id such as `x-tasks:<id>`, a few words (at most 200 characters) on what the item is to the entry, `found`, `checked_at` and `restates` |
| `entry_decisions`  | Each accept and reject the user made of a proposed entry or link, with who made what was decided (`made_by`, `rule`, `engine`, `model`); kept when the entry or link goes, a log outside memory |

- **Attributes are one JSON object** in the column `attributes`, declared to sync as a map column
  (`synced_tables(entries_tables, { map_columns: entries_map_columns })` in `store.ts`). X-App's sync engine keeps a
  version of each top-level key of a map column and merges each key on its own, so two devices changing different
  attributes of one entry both keep their change, and a key one removes goes on the other. Keys are written in order,
  so every device writes the same text.
- **The body cap** is enforced on every write, so an entry says what items are for and never grows into a copy of them.
- **A reference** does not need the item to be in `items` or in any context. The reference check sets `found` and
  `checked_at`, and the restatement check `restates`, what of the item the entry's body repeats. The reference check also
  asks a connection that answers the item calls about its items CODEX keeps no pointer to; the restatement check looks
  only at items CODEX keeps. Any other reference stays not checked ([Self-maintenance](self-maintenance.md#the-built-in-jobs)).
- **A link** that stops being true is closed by setting `valid_until`. `remove_entry_link` deletes only the user's own
  link, or a program's own while it waits; one another maker made is kept as rejected.
- **A fixed entry** (`is_fixed`) is one CODEX makes under an id every device gives alike (`ensure_fixed_entry`), such as
  the user's own entity later. It cannot be removed, and it is never proposed, so never rejected.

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
- `change_entry` sets attributes key by key, a key given as `null` removed, and checks what results as a whole.
- `list_entry_types` gives each type's shape as JSON Schema (`z.toJSONSchema`).
- Step 1 registers `note`, with no attributes beyond the common ones; step 4 gives it its checks, its recall and the
  Notes page (below). Step 2 registers `context` from the contexts feature
  ([Contexts and items](contexts-and-items.md)). Step 3 registers `entity` from the graph feature
  ([The knowledge graph](the-knowledge-graph.md#entities)). Step 5 registers `guidance` from the guidance feature
  ([Guidance](guidance.md)). Later steps register `blueprint`, `interest`, `job` and `summary` from their own features.
- A type may name its own calls (`own_calls`), as `context` does. The generic `add_entry`, `change_entry`,
  `retire_entry`, `restore_entry`, `remove_entry`, `add_entry_reference` and `remove_entry_reference` then refuse its
  entries, naming those calls, so the feature's rules cannot be bypassed; links to and from them are made as to any
  entry. `set_entry_attributes`, `insert_entry` and `delete_entry_rows` (`writing.ts`) are what such a feature writes
  with.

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
- An entry of a type and title already in use is refused; the caller changes that one instead.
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
| `list_entries(filter?, limit?)`                      | By type and status, or by context (`context_id`, with `include_beneath` for the contexts under it): entries with an accepted, open `part_of` link to it; rejected and retired left out unless asked |
| `get_entry(id)`                                      | One entry with its links, of any status, open or closed, and its references                               |
| `search_entries(query, type?, limit?)`               | Every word in the title or body, in any case, by plain SQL; `search_index` finds entries by words and meaning too |
| `list_entry_proposals(type?, limit?, after?)`        | What waits, entries then links, a page at a time                                                          |
| `add_entry(type, title, body?, attributes?, evidence?)` | Adds one                                                                                               |
| `change_entry(id, changes)`                          | Title, body, attributes                                                                                   |
| `retire_entry(id)`, `restore_entry(id)`            | Takes one out of use, kept with its links and references, and back                                        |
| `remove_entry(id)`                                   | Removes one with its attributes, links and references                                                     |
| `link_entries(from, to, type, label?, valid_from?, evidence?)` | Links two                                                                                     |
| `unlink_entries(id, until?)`                         | Closes a link                                                                                             |
| `remove_entry_link(id)`                              | Removes a link: the user's own goes, another maker's is kept as rejected; removing a `same_as` link undoes a join |
| `add_entry_reference(entry_id, item_id, note?)`      | References an item; adding one already there changes its words                                            |
| `remove_entry_reference(id)`                         | Removes a reference                                                                                       |
| `accept_entry_proposals(ids)`, `reject_entry_proposals(ids)` | Page-only                                                                                       |
| `list_entry_decision_counts()`                       | How many proposals the user accepted and rejected, by who made them                                       |

After every write, links and references whose entry is gone (such as one removed on another device) go too; an
entry's attributes go with its row.

## Engines

Every call but the two page-only ones, `remove_entry_link` and `list_entry_decision_counts` is offered to engines,
through the graph's specialist (`ask_graph`, whose guidance is `own_guidance.memory` and `own_guidance.graph` in
`prompts.json`). The graph draws the entries, so its specialist is theirs ([The knowledge graph](the-knowledge-graph.md#engines-and-the-graph)).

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

An entries change made at `auto` or approved can be undone from the conversation, as a context's can
([Tools and the action policy](tools-and-the-action-policy.md#undo)). `undo.ts` notes the entry versions History made
beside the context versions, with `kind: "entry"` on each step.

- Undoing restores each entry's version before, or removes an entry the change made.
- A link is kept in both its entries' versions, so undoing it restores both.
- A version with the same rows counts as unchanged, such as one an undo of a later change restored.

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

Entries are one History kind, `entry` (`entries/history.ts`), except contexts, which keep the kind `context` with their
memberships ([Contexts and items](contexts-and-items.md#history-and-undo)). A version holds the entry's row with its attributes, every
link touching it and its references. A version kept while attributes were rows of the old table `entry_attributes`
holds them beside the row, and is restored with them folded into the column. So a removed entry comes back with all of them, each link only while the entry
at its other end exists. An entity is an entry like the rest, kept under this kind.

## Sync

The four tables sync as rows like the rest, `attributes` key by key as a map column. Two devices changing different
attributes of one entry both keep their change. A removal on one device takes the entry's attributes, links and
references along on the other.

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

## Note

A `note` entry says what a group of items is for, where each is found and how they relate, and references them. It
holds nothing of what an item says, its state or a date its app holds ([Long term memory](long-term-memory.md)).

- **Its checks.** The maintenance jobs `references` and `restatements` mark each reference whose item is gone from its
  app, and each whose entry's body repeats the item's state, a date or a run of its words; the digest says what they
  flagged ([Self-maintenance](self-maintenance.md#the-built-in-jobs)).
- **Recall.** At the start of each run, the accepted entries of every type but `context` that match the user's message
  go with it, leaving out the guidance that applies in the open context, which the instructions hold already ([Conversations and runs](conversations-and-runs.md#recall-from-long-term-memory)).
- **The boundary** is stated once, `memory.boundary` in `prompts.json`, and filled into every prompt that writes
  entries: the conversation's own calls, the graph specialist's guidance (`own_guidance.memory`) and the recalled
  entries.
- **The Notes page** (`src/web/notes/NotesPage.tsx`, at `#/notes`, which `#/memory` still opens) lists the notes,
  retired ones when asked, beside the Graph page's side panel (`NodePanel.tsx`). For a note the panel adds Change (title and body), Retire or Bring back, and
  Remove, and under its references, each with Missing, Not checked or Restates and what it repeats, Remove and a form
  to reference an item by its id, found through the search index or typed.
