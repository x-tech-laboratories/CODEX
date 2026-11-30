# The knowledge graph

[How CODEX is put together](../architecture.md)

CODEX keeps a graph of its contexts, items and the people, organisations, topics and places found in them, joined by
typed links. Rules make links at once; similarity, the assistant and other programs only propose, and the user decides.

**Code:** `src/shared/graph/` (`schema.ts`, `records.ts`, `reading.ts`, `rules.ts`, `similarity.ts`, `history.ts`),
`src/shared/caller.ts`, `src/shared/policy/policy.ts`, `src/web/graph/`

![The knowledge graph](../../diagrams/architecture/the-knowledge-graph-1.png)

Built 2026-11-26 on [doc 4](../../4-merge-with-x-context.md)'s "Knowledge graph".

## The tables

`src/shared/graph/` keeps three synced tables (`schema.ts`).

| Table               | Holds                                                                                                                                                                                   |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `graph_entities`  | A person, organisation, topic, place or other, with a name and other names (`alt_names`)                                                                                              |
| `graph_links`     | A typed link between two nodes, each end a kind (`context`, `item`, `entity`; a conversation is an item) and an id                                                                |
| `graph_decisions` | Each accept and reject, with who made what was decided. They stay when the link or entity goes. `list_graph_decision_counts` totals them per maker, the signal later work learns from |

### Link types

A link's `type` is one of `mentions`, `about`, `related_to`, `part_of`, `depends_on` and `same_as`, with an optional free
`label`.

### Columns both entities and links carry

| Column               | Meaning                                                                                                           |
| -------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `made_by`          | `user`, `rule`, `similarity`, `engine` or `program`, with the `rule`, or the `engine` and `model` |
| `evidence_ref`     | An `item:<id>` or `message:<id>`                                                                              |
| `evidence_excerpt` | An excerpt of the evidence                                                                                        |
| `status`           | `proposed`, `accepted` or `rejected`                                                                        |
| `sources`          | A list like the conversations'                                                                                    |

A link also has `valid_from` and `valid_until` (a link that stops being true is closed, never deleted) and
`recorded_at`.

## Who decides

| Made by                                                                      | Status                            | Notes                                                               |
| ---------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------- |
| The user at the page (`add_graph_link`, `add_entity`, `join_entities`) | Accepted at once                  |                                                                     |
| A rule                                                                       | Accepted at once                  |                                                                     |
| A program (a token on the server's API, or either MCP endpoint)              | Proposed, `made_by` `program` | One already waiting is given back; one the user rejected is refused |
| A `propose_*` call from a program with no engine behind it                 | Proposed                          | A program's too                                                     |
| An engine or similarity                                                      | Proposed                          | Only the user at the page accepts or rejects it                     |

- `bind_methods` takes the caller (`src/shared/caller.ts`): `page`, unless the server's call route sees a bearer token or
  the call came through MCP.
- `accept_graph_proposals` and `reject_graph_proposals` are page-only, like `resolve_proposal`.
- An engine is never offered `accept_graph_proposals`. It is offered `reject_graph_proposals` only as a proposal
  (`approval_only_calls` in `policy.ts`): each call it makes waits for the user whatever any level says, has no level of
  its own, and approving it rejects as the user.

### Rejections and cascades

- A rejected proposal stays as a rejected row, so the same two nodes are never proposed the same type of link again.
- Removing a link a rule, similarity or an engine made keeps it as rejected, for the same reason. The user's own link
  goes.
- Accepting a link accepts a proposed entity at its end.
- Rejecting an entity rejects the links proposed to it.

## Joining entities

Two entities found to be one are joined by an accepted `same_as` link (`join_entities`).

- Nothing is merged, and removing that link undoes it.
- Reads (`records.ts`, `read_joins`) treat a joined group as its earliest-made entity, carrying the others' names and
  links.
- Nothing is joined on a name alone. `propose_entity` gives back an entity of the same kind already known by that name
  (or one of its other names) instead of making a second, and refuses one the user rejected.
- Only a `same_as` link the user accepts joins two.

## Reading

Reading is in `reading.ts`.

| Call                                                  | What it gives                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_graph(context_id?, filter?)`                   | A context, every context inside it, the items they hold and the entities linked to those; or the whole graph (contexts not archived, the items they hold, conversations in no context and every entity). With the links among them and the `structure` (each context to its children and items, drawn but not links) |
| `get_node_links(node)`                              | Every link of a node of any status, with the node at its other end                                                                                                                                                                                                                                                     |
| `list_graph_proposals(context_id?, limit?, after?)` | What waits, links then entities; a page at a time when a limit or the id of the last one seen is given, with how many are `left`. An engine naming no limit gets one at a time (`engine_page_sizes` in the policy)                                                                                                 |
| `list_link_counts(context_id)`                      | Each held item's open links                                                                                                                                                                                                                                                                                            |

`get_graph`'s filter:

- takes node kinds or types, link types, statuses (accepted and proposed by default) and closed links;
- caps the nodes at 300 (up to 5000), contexts first, then by link count;
- says how many nodes and links were not shown.

## Writing

| Call                  | What it does                              |
| --------------------- | ----------------------------------------- |
| `change_graph_link` | Changes a link                            |
| `close_graph_link`  | Closes a link as what was once so         |
| `remove_graph_link` | Removes a link                            |
| `rename_entity`     | Renames an entity                         |
| `remove_entity`     | Removes an entity, taking its links along |

After every write, the feature removes any link whose end no longer exists: a removed context or entity, or a deleted
conversation. An item merely in no context keeps its links, which show again when it is back.

History keeps an entity with its links, and each link with what its ends were called (`graph/history.ts`). So a removed
entity comes back with its links, and a removed link while both ends exist.

## Links without a model

Two maintenance jobs make links with no model: one by rules, one by similarity.

### By rules ("Links from rules")

`rules.ts` runs for:

- the documents index passes wrote since it last ran;
- those whose text holds the address of one written, or whose parent it is;
- every document, when the index was empty.

So it runs only for what changed. Each rule makes accepted links with an id every device gives alike
(`rule:<rule>:<from>><to>`), so two devices make one link.

| Rule         | Finds                                                                                                                                                  | Makes                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| `links_to` | An item or context whose title, snippet, notes or text from its app holds another kept item's address exactly (trailing punctuation and slashes aside) | `related_to` labelled "links to" |
| `app_link` | A `codex://context/<id>`, `codex://conversation/<id>` or other app's item link (`scheme://kind/id`) to a context or item CODEX holds             | `related_to` labelled "links to" |
| `parent`   | An item whose app gives its parent in its detail (`parent`, which X-Tasks gives for a subtask)                                                       | `part_of` that parent            |

- A link a rule no longer finds is closed; one that comes back opens again.
- A link the user rejected, or one of that type someone else made, stands in its place.

### By similarity ("Similar items")

`similarity.ts` runs for the items given new vectors since it last ran:

1. The item's vectors are averaged and scaled to length one.
2. That is compared with every other item's.
3. Those standing clearly above what it scores against the rest become proposals. They are judged by search's
   `meaning_floor`, so the rule holds on any embedder's scale (`standing_out`).

The proposals are:

- `related_to` links labelled "similar", made by `similarity` with the embedder and model;
- at most three waiting per item;
- never between two items already linked in any way, or a pair once rejected.

### After a job

A job that made or closed links tells the maintenance host (`on_change`), which records History and announces the
change.

## Engines and the graph

### What engines are offered

| Call                                                        | How                | Notes                                                                                            |
| ----------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------ |
| `get_node_links`                                          | Read               | Screened; taints the run as outside content                                                      |
| `list_graph_proposals`                                    | Read               | Screened; taints the run as outside content                                                      |
| `propose_entity`, `propose_link`, `propose_link_drop` | Proposing calls    | Run without approval; not changes under the action policy (`proposing_calls` in `policy.ts`) |
| `reject_graph_proposals`                                  | Only as a proposal |                                                                                                  |

The core set takes all six.

### Evidence and sources

- The run passes the proposing calls the engine, the model and the sources it has read, which the proposal carries.
- Evidence names an item or a message.
- Its excerpt is kept only when every source it carries is marked "May be sent to a hosted engine", the mark under which
  the user lets that source's words leave this computer. Otherwise only the reference is kept.

### Screening for a hosted engine

For a hosted engine, `get_node_links` and `list_graph_proposals` withhold:

- a node carrying a source not marked for it, whole;
- each link whose own sources, or either end's, carry one;
- each proposed entity, on its own sources.

### Proposing a drop: `propose_link_drop(id, reason, evidence?)`

It asks for a link to go, and never changes the graph. It adds a proposal to the policy's `proposals`, in the run's
conversation:

- with reason `drop`;
- with the engine and model in its evidence (`proposed_by`);
- with a summary naming the link's ends, the reason and the evidence's excerpt (kept on the same marks as above).

| The link is    | Proposed as                                | Approving                                  |
| -------------- | ------------------------------------------ | ------------------------------------------ |
| Accepted       | `close_graph_link`                       | Closes it as what was once so              |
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

### Suggest links: `suggest_links(context_id)`

It starts a conversation in the context, named Suggest links, shaped so a small model can finish it.

| Part                         | What it holds                                                                                                                                                                       |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Instructions                 | The context's items (kind, title, snippet), as every run's do; also the context's entities and links so far (`graph_part`, screened by source and capped like the other listings) |
| Message                      | Propose from those; read at most three items for detail; propose dropping a listed link that is wrong (each link is listed with its id)                                             |
| Tools (`RunOptions.tools`) | Only `propose_entity`, `propose_link`, `propose_link_drop`, `get_item`, `search_index` and `list_graph_proposals`                                                       |
| Rounds                       | Six, the last without tools                                                                                                                                                         |
| Answer                       | Ends with a notice saying how many entities and links it proposed, and how many drops                                                                                               |

No background job proposes links yet.

## The views

`src/web/graph/` draws the graph with X-App's `GraphView` (on force-graph), every colour from Halon's tokens.

### How it is drawn

| Node or line                 | Drawn as               |
| ---------------------------- | ---------------------- |
| Contexts                     | Squares in the accent  |
| Items                        | Circles, by kind       |
| Entities                     | Hexagons               |
| Proposed links               | Dashed                 |
| Where contexts and items sit | Lines labelled "holds" |

### Where it shows

- The same `GraphPanel` is a context's **Graph** view (`set_context_view` takes `graph`), with a switch to show
  everything.
- It is also the **Graph** page in the sidebar (`#/graph`, or `#/graph/<node key>` to open on a node), with a box that
  finds a node by name and centres on it.
- Filters choose contexts, items and entities, one link type, and accepted or proposed links. A filter change keeps the
  last drawing until the next arrives.

### The side panel (`NodePanel`)

The selected node shows beside the drawing:

- what it is, and opening it;
- its links, with who made each and its evidence;
- Accept and Reject on proposals, Close and Remove;
- a link to another node, picked through `search_index`;
- for an entity: Rename, Remove, Join with another and Undo join.

A selected link shows its two ends with the same buttons.

### Other controls

- **Proposed links** lists what waits, with its evidence and maker, and accepts or rejects a ticked selection after
  asking.
- **New entity…** adds one by hand.
- On a context's page, **Suggest links** starts the run and opens the pane on it.
- Each linked item shows its count of links, which opens the Graph page on it.

### Entities in search

Entities are documents of the search index too (`entity:<id>`: their name, kind and other names). They are placed in
the contexts they are linked to, directly or through an item, so `search_index` finds them with their sources screened.

## Planned: long term memory

Decided 2026-11-30 in [doc 5](../../5-long-term-memory.md) and not built yet. This page describes what runs today; this section says what the decision changes here.

- The graph becomes a drawing of long term memory: its nodes are entries of every type, and its links join entries only.
- Item nodes go, with every link that has an item at an end.
- Links from rules (`links_to`, `app_link`, `parent`) and from similarity go, with Suggest links and the count of links on an item. Similarity is still computed, only to group items for the background questions that fill memory.
- An entity becomes an entry of type `entity`, keeping its kind and other names. `graph_links` gives way to `entry_links`, with the same link types, makers, statuses, evidence and sources.
- An entry's side panel lists the items it references, each opening in its app.
- The `entity:<id>` documents of the search index give way to entry documents.
- The entities, links and decisions kept today are dropped, not carried over (the owner's decision).
