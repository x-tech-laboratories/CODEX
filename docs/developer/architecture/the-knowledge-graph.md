# The knowledge graph

[How CODEX is put together](README.md)

The graph is a drawing of [long term memory](long-term-memory.md): its nodes are the [entries](entries.md) of every type
and its links are the links between entries. Items are never drawn: an entry references the items it is about, and the
side panel opens them in their apps. The graph feature registers the `entity` type, joins two entities found to be one,
and reads entries for drawing; every write is an entries call.

**Code:** `src/shared/graph/` (`entity.ts`, `records.ts`, `reading.ts`, `store.ts`), `src/shared/entries/`,
`src/shared/policy/policy.ts`, `src/shared/maintenance/tidy_job.ts`, `src/web/graph/`

![The knowledge graph](../diagrams/architecture/the-knowledge-graph-1.png)

Built 2026-11-26 from the [merge plan](../done/merge-with-x-context.md) ("Knowledge graph"), and moved onto the entries on
2026-11-30, step 3 of [the long term memory plan](../roadmap/README.md#2-long-term-memory).

## Entities

An entity is an entry of type `entity`: a person, organisation, topic, place or other thing the user's items are about
(`entity.ts`).

| Attribute     | Holds                                                     |
| ------------- | --------------------------------------------------------- |
| `kind`        | `person`, `organisation`, `topic`, `place` or `other`     |
| `other_names` | The other names it goes by, a list; empty unless given    |

- The shape keeps any other attribute as given, so an attribute a later version adds, such as the moods an entity
  carries ([Mood](mood.md)), survives a write from a device that does not know it yet.
- Its title is its name and its body a short note on it. An entity never says what an item contains, whether a task is
  done or a date its app holds.
- The type registers an identity with the entries (`identity` in `entries/types.ts`): its group is its kind, its names
  its title and other names. Two entities of one kind sharing a name, in any case and spacing, are the same.

### Adding one already known

`add_entry` for an entity looks for one of the same kind already known by its title or any of its other names.

| Caller                | One in use is known                  | One waits                     | One was rejected               |
| --------------------- | ------------------------------------ | ----------------------------- | ------------------------------ |
| The user at the page  | Refused, naming it: rename or join   | Accepted instead              | Accepted instead               |
| An engine             | Its id is given back                 | Its id is given back          | Refused, never proposed again  |
| A program             | Its id is given back                 | Its id is given back          | Refused, never proposed again  |

A change of title, or of kind, is refused when another entity of that kind in use already has the title. Nothing is
joined on a name alone: one of another kind is another entity.

## Links

Links are `entry_links`: `about`, `related_to`, `depends_on` and `same_as`, with an optional label, who made it, its
evidence, its status, its sources and when it held ([Entries](entries.md#the-tables)). Every link joins two entries.
Where an entry belongs is not a link but its place in the tree ([The tree and its items](contexts-and-items.md)); a
`part_of` link is refused, and one kept from before the tree is read by nothing.

| Call                                    | What it does                                                                                         |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `link_entries(from, to, type, ...)`     | Links two entries                                                                                    |
| `unlink_entries(id, until?)`            | Closes a link that stopped being true, keeping it as what was once so                                |
| `remove_entry_link(id)`                 | The user's own link goes, and a program's own while it waits; one another maker made is kept as rejected, so it is never made or proposed again |
| `accept_entry_proposals(ids)`, `reject_entry_proposals(ids)` | Page-only; accepting a link accepts the proposed entries at its ends, rejecting an entry rejects the links proposed to it |

## Joining entities

Two entities found to be one are joined by an accepted, open `same_as` link between them (`join_entities(first,
second)`, which refuses anything but two entities).

- Nothing is merged. Removing the link (`remove_entry_link`) undoes the join; a join another maker made is then kept as
  rejected.
- Reads (`read_joins` in `records.ts`) treat a joined group as its earliest-made entity, carrying the others' names,
  sources and links. `link_entries` refuses a `same_as` link between entries that are not both entities, saying that
  `merge_nodes` merges two nodes; one kept from before joins nothing.
- From a program the join is only proposed, like every program's link.
- The "Tidy the graph" maintenance job proposes joining two accepted entities of one kind that share a name, such as two
  devices made apart ([Self-maintenance](self-maintenance.md)). Its proposal is a link made by the rule `same_name`,
  under an id every device gives alike, waiting for the user.

## Who decides

Writes follow [the entries' rules](entries.md#who-decides) and nothing else.

| Caller                                      | Writes                                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------ |
| The user at the page                        | Accepted at once, made by `user`                                                           |
| An engine                                   | Under the action policy, per call and entry type: `add_entry:entity`, `change_entry:entity`, `link_entries:entity`, `unlink_entries:entity` and the rest, each starting at proposal ([Tools and the action policy](tools-and-the-action-policy.md)) |
| A program (a token, or either MCP endpoint) | Proposed, made by `program`; one already waiting is given back, one the user rejected is refused |

- A rejected proposal stays as a rejected row, so the same entity or link is never made again by an engine or a
  program.
- Each accept and reject the user makes of a proposal is kept in `entry_decisions`, by who made what was decided, even
  when the entry or link goes. `list_entry_decision_counts` totals them per maker: the signal later work learns from,
  kept outside memory.

## Reading

Reading is in `reading.ts`.

| Call                                | What it gives                                                                                                                                                                                                                                 |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_graph(context_id?, filter?)`   | For a node: it, every node beneath it through clones too, and the entries linked to those. For Global or none: every node in use, but archived ones. With the links among them and the `structure` (each node to the nodes beneath it by their homes, drawn but not links) |
| `get_node_links(id)`                | Every link of an entry of any status, open or closed, with the entry at its other end and which way it points, and the items filed under it with what CODEX keeps of each (title, kind, collector, address); a joined entity reads as its group |
| `list_entry_proposals(type?, ...)`  | What waits, entries then links ([Entries](entries.md#calls))                                                                                                                                                                                 |

`get_graph`'s filter:

- takes entry types, link types, statuses (accepted and proposed by default) and closed links;
- shows an accepted entry whatever statuses are asked for, so the ends of what is proposed show; any other only in a
  status asked for, and a retired one never;
- caps the nodes at 300 (up to 5000), contexts first, then by link count;
- says how many entries and links were not shown.

## Engines and the graph

The tree's specialist, `ask_tree`, holds every entries call an engine is offered, beside the tree's own calls: `list_entry_types`,
`list_entries`, `get_entry`, `search_entries`, `list_entry_proposals`, `add_entry`, `change_entry`, `retire_entry`,
`restore_entry`, `remove_entry`, `link_entries`, `unlink_entries`, `add_entry_reference` and
`remove_entry_reference` ([Specialists](specialists.md)).

- Its prompt (`own_guidance.tree`, `own_guidance.memory` and `own_guidance.links` in `prompts.json`) states the boundary, filled in from
  `memory.boundary`: an entry never says what an item says, whether a task is done, or a date or schedule its app
  holds; it references the item instead and reads it from its app when acting on it. It says to
  search before adding, that adding an entity gives back the one already known, and that each write follows the action
  policy for its type.
- It is given the user's linking guidance whole, as its user guidance; a run without specialists is given it shortened
  ([Guidance](guidance.md)).
- Deciding proposals, removing a link, joining by `join_entities` and the log of decisions are never offered to an
  engine. Its joins are `same_as` links made with `link_entries`.
- The core set for a small model holds `search_entries`, `get_entry`, `add_entry`, `link_entries` and
  `unlink_entries`.

### Screening for a hosted engine

The entries' reads are screened by `sources` (`privacy/results.ts`): an entry carrying a source not marked "May be sent
to a hosted engine" is withheld whole, and a link on its own sources and those of the entry at either end
([Entries](entries.md#screening-for-a-hosted-engine)). A joined entity carries the sources of every entity in its
group. The search index's entry documents carry the entry's sources, so `search_index` withholds them alike.

## Entries in search

Every node in use and not rejected is a document of the search index (`entry:<id>`): its title, its type, an entity's
other names and its body. It is placed under its parents, home and clones, so `search_index` finds it beneath those
and the nodes above them, and carries the entry's sources ([The search index](the-search-index.md)). There are no
documents of kind `context` any more; a node that was a context is found as an entry.

## The views

`src/web/graph/` draws the graph with X-App's `GraphView` (on force-graph), every colour from Halon's tokens.

### How it is drawn

| Node or line                | Drawn as                                                    |
| --------------------------- | ----------------------------------------------------------- |
| Contexts                    | Squares in the accent                                       |
| Entities                    | Hexagons, coloured by kind                                  |
| Every other type            | Circles, by type in the chart series                        |
| Proposed entries            | Faded                                                       |
| Proposed links              | Dashed                                                      |
| Where the contexts sit      | Grey lines labelled "holds"                                 |

### Where it shows

- The same `GraphPanel` is a context's **Graph** view (`set_context_view` takes `graph`), with a switch to show
  everything.
- It is also the **Graph** page in the sidebar (`#/graph`, or `#/graph/<entry id>` to open on an entry, as an entity's
  `codex://entity/<id>` link does), with a box that finds an entry by name and centres on it.
- Filters choose one entry type, one link type, and accepted or proposed. A filter change keeps the last drawing until
  the next arrives.

### The side panel (`NodePanel`)

The selected entry shows beside the drawing:

- its type, title and body, and for a context a button opening its page;
- Accept and Reject while it is proposed;
- its links, with who made each and its evidence, and Accept and Reject on proposals, Close and Remove;
- the items it references, each opening where it opens anywhere else: a conversation in the pane, a blueprint on its
  page, any other item in its own app, marked Missing, Not checked or Restates (with what it repeats) by the reference
  and restatement checks ([Self-maintenance](self-maintenance.md#the-built-in-jobs));
- a link to another entry, picked through `search_index`;
- for an entity: Rename (its name and other names), Remove, Join with another and Undo join;
- for a note: Change (title and body), Retire or Bring back, Remove, and Remove on each reference with a form to
  reference an item; the Notes page shows the same panel beside its list ([Entries](entries.md#note)).

A selected link shows its two ends with the same buttons. Activating a context's node opens its page; any other entry
shows in the panel.

### Other controls

- **Proposals** lists every entry and link waiting, with its evidence and maker, and accepts or rejects a ticked
  selection after asking.
- **New entity…** adds one by hand, by kind and name.
