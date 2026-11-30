# The search index

[How CODEX is put together](../architecture.md)

CODEX keeps a search index beside its data, finding by words at once and by meaning once an embedder is set up. It is
a cache: never synced, never backed up, and rebuilt whenever it is lost.

**Code:** `src/shared/search/` (`documents.ts`, `indexer.ts`, `search.ts`, `store.ts`), `src/shared/embedders/embedder.ts`,
`src/server/embedders/openai.ts`, `src/shared/conversations/activity.ts`

![The search index](../../diagrams/architecture/the-search-index-1.png)

## Where it lives

- A SQLite file of its own beside the store's database: `codex-index.db` in the desktop profile, `<database>-index.db`
  on the server.
- Never synced, never in backups, and rebuilt from the store and the sources whenever it is lost.
- It is a derived cache, so it is reached with plain SQL rather than through Drizzle, which FTS5 and vector blobs need.
- The server and the daemon open it and start `keep_indexing`.

## Documents

`documents.ts` makes one document for each of:

- every context: its name (its guidance is indexed as entries, below);
- every item some context holds: title, snippet, the user's notes on it. A conversation gives its title and notes
  alone, carrying no source;
- every user and assistant message, placed in the contexts holding its conversation;
- every entry in use and not rejected but contexts, which have documents of their own: its title, its type, an entity's
  other names and its body, placed in the contexts it has an accepted, open `part_of` link to and carrying the entry's
  sources (`entry:<id>`; see [Entries in search](the-knowledge-graph.md#entries-in-search)). A hit for one is of kind
  `entry`, its `item_kind` the entry's type. Recall matches a message against these documents' vectors by meaning
  ([Recall from long term memory](conversations-and-runs.md#recall-from-long-term-memory)), and the restatement check
  compares an entry with the text the index read from the items it references.

### Text from the items' apps

An item's text from its app comes from the collector's optional `content(source_ids)`. It is kept only in the index,
and read only when what its app said of the item (title, snippet, address, state, facts) changed, or, for an app read
through the item calls, its `changed_at`.

| Source                             | Text given                                                              |
| ---------------------------------- | ----------------------------------------------------------------------- |
| Files                              | Plain text and Markdown files up to 256 KB                              |
| X-Tasks                            | A task's notes                                                          |
| Trilium                            | A text note's words or a code note's text, through ETAPI                |
| An app read through the item calls | Its `get_item_texts` (256 KB at most, cut by the app), or its snippet |

## Change detection

`indexer.ts` hashes each document's text. A pass:

1. writes only documents whose hash changed: an FTS5 row, and overlapping pieces of 1200 characters with 200 of
   overlap, with no vectors;
2. updates where an unchanged one sits;
3. removes documents gone.

The index's step after `changed` drops that table, which noted what passes wrote for jobs that are gone.

When passes run:

- At start.
- A moment after any write (the search feature's `after_write`), embedding nothing and reading at most 50 items' text
  from their apps (`texts_after_write`).
- The maintenance jobs "Refresh the index" and "Embed documents" do the rest within their budgets, catching what came by
  sync (see [Self-maintenance](self-maintenance.md)).
- `index_now()` with no options still indexes and embeds everything, as Rebuild does.

## Embedders

Embedders are a third plugin provider beside `collector` and `engine`; tool plugins are a fourth (see
[Tool plugins](tool-plugins.md)). The contract is `src/shared/embedders/embedder.ts`:

| Member           | Meaning                                                |
| ---------------- | ------------------------------------------------------ |
| label            | Its name                                               |
| `model()`      | The model in use                                       |
| `dimensions()` | The vector's length                                    |
| `is_local()`   | Optional: whether it runs on this computer             |
| `embed(texts)` | Gives vectors                                          |
| `embed_query`  | Optional: embeds a search query (see [Search](#search)) |

The bundled embedder (`src/server/embedders/openai.ts`):

- posts to an OpenAI-compatible `/embeddings` endpoint, Ollama's on this computer by default;
- takes an optional key command.

The `embedder` setting names the one in use, none by default.

### Vectors

- Kept as Float32 blobs scaled to length one, tagged with the embedder and model.
- Vectors of any other embedder or model are let go, so changing either embeds everything again.
- Embedding runs in batches of 16 in the background.
- It waits while a reply is written (`conversations/activity.ts`), and calls nothing when no piece waits.
- A hosted embedder is never sent an item from a source not marked for hosted engines.

## Search

`search.ts` runs two searches and fuses them.

| Search  | How                                                                                                                                                                                         |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Words   | FTS5 by bm25: title weighted over text, every word as a prefix, any word when not all match                                                                                                 |
| Meaning | Cosine over the vectors, in process. The query is embedded by the same embedder, through its optional `embed_query`, which puts the bundled embedder's query prefix before a search alone |
| Fusion  | Each list's best 50, fused by reciprocal rank (k = 60)                                                                                                                                      |

### When a vector hit counts (`meaning_floor`)

A vector hit is judged against every document's score for the same query, so no model's scale matters.

| Rule                                | Threshold                                                                       |
| ----------------------------------- | ------------------------------------------------------------------------------- |
| The query matches by meaning at all | The best must stand 1.2 times the middle half's spread above the upper quartile |
| A hit counts                        | It must reach a quarter of the way from the upper quartile to the best          |
| Under eight documents               | A hit must reach three quarters of the way from the lowest                      |

`standing_out` (in `search.ts`) applies the same rule to the scores of other things compared with one, nearest first.
Nothing calls it yet: it is kept for grouping similar items for the background questions that fill long term memory.

### Ranking and scope

- A message's fused score counts 0.85 of an item's, context's or entry's.
- A context given scopes the search to that context and every context inside it.

## Calls

| Call                                         | What it does                                                                                                                                                                                                      |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_index(query, context_id?, limit?)` | Gives items, contexts, entries and messages with an excerpt and where each is. A message comes with the conversation it is in (its id and title) and that conversation's `codex://conversation/<id>` link as its `uri` |
| `get_index_state`                          | The counts, pending and withheld pieces, the embedder and the last problem                                                                                                                                        |
| `rebuild_index`                            | Starts again from nothing                                                                                                                                                                                         |

### The last problem

- Said in plain words. An embedder's failure names its endpoint by host and port and says what to do, written by
  X-App's `explain_endpoint_failure` from `endpoints`, as the engines' `explain_failure` is.
- Its raw text is `last_error_detail`.
- It is cleared as soon as a later attempt embeds a batch.
- A change to the `embedder` or `plugins` setting clears it, ends the embedding in hand, and the next pass tries the new
  settings.

### Who uses it

- The engine is offered `search_index`, screened by source like every other read (PR A's withholding and trust).
- The engine is never given the messages of the conversation it answers in.
- The first page's search uses it, gathering each conversation and its messages in one row.
- Settings → Index shows the state, the embedder and Rebuild.

## In long term memory

How this part sits in [long term memory](long-term-memory.md).

- The index is a cache outside long term memory. It covers item text, so items can be found and grouped, and holds a document for each entry.
- The graph never draws it.
