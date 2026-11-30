# Items for other apps

[How CODEX is put together](../architecture.md)

Like every X-app, CODEX answers the standard read-only item calls, so other apps can read its contexts, conversations
and entities. The tasks, notes and files it points to are not its items.

**Code:** `src/shared/items/`

```mermaid
flowchart LR
  Caller["Another app or assistant<br/>read-only token"] --> Calls["Item calls<br/>scheme codex"]
  Calls --> Ctx["context:#lt;id#gt;<br/>changes from History"]
  Calls --> Ent["entity:#lt;id#gt;<br/>changes from History"]
  Calls --> Conv["conversation:#lt;id#gt;<br/>changes from item_marks"]
```

## What it serves

`src/shared/items/` answers the Application Standard's item calls through X-App `item_calls`, scheme `codex`, for
CODEX's own things alone.

| Kind             | Id                    | Matched by search                                                                   | Text (`get_item_texts`) |
| ---------------- | --------------------- | ----------------------------------------------------------------------------------- | ------------------------- |
| `context`      | `context:<id>`      | Its name and notes                                                                  | Its notes, as Markdown    |
| `conversation` | `conversation:<id>` | Its title (its first message clipped, until named) and the notes on its memberships | None                      |
| `entity`       | `entity:<id>`       | Its name and other names                                                            | None                      |

- Each id is the kind and CODEX's id, since a conversation kept from before conversations were items has its context's
  id.
- `get_item_texts` also gives a blueprint's body as Markdown, dated as `get_items` dates them.
- `list_item_kinds` says `has_text` for those two kinds (contexts and blueprints) alone.

## The calls

| Call                  | How it answers                                                                                                                                                             |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_items`      | Matches every word of the query; titles that hold the query come first                                                                                                     |
| `get_items`         | Reads the rows as they are now                                                                                                                                             |
| `list_item_changes` | Contexts and entities from their History versions (`history_item_changes`), a context's version changing with its memberships; conversations from `item_marks` (below) |
| `get_item_texts`    | As in the table above                                                                                                                                                      |
| `list_item_kinds`   | The kinds, with `has_text`                                                                                                                                               |

### Conversation changes: `item_marks`

History does not keep conversations, so their changes come from `item_marks`:

- a table of this device's alone, never synced;
- holding what other apps were last told of each conversation (title, snippet, detail) and when that changed;
- brought up to date whenever these calls read conversations.

Dating:

- A new mark is dated by the conversation's own record.
- A changed or deleted one is dated by when it was first noticed, always later than any time given before. So a
  caller's moment misses nothing.

### A conversation never carries a message

- Its snippet names the contexts holding it.
- Its detail says when it was last used and how many messages it has.

## Who can call them

- The calls are in `context_api`, so REST, OpenAPI, the server's MCP and the desktop's local MCP serve them as reads.
- The server's sign-in is given `is_read_only`, so a read-only token makes them (and the other reads) over REST as over
  MCP.
- They are not in the policy's `offered_api`, so no engine is offered them.
- `route_of_link` opens `codex://entity/<id>` on the Graph page at that entity.
