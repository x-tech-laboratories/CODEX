# The pane

[How CODEX is put together](../architecture.md) › [The assistant](assistant.md)

The Assistant pane on the right holds the conversations of the open context: RoboBuddy's face and mood at its head, a
switcher between conversations, and each reply with its thinking, tool calls and proposal cards. It also adds an
Assistant category to Settings.

**Code:** `src/web/assistant/` (`Mascot.tsx`, `mascot.ts`, `selection.ts`, `CallTree.tsx`), `src/web/privacy/`

## The pane itself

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

| Part      | Shows                                              | Code                          |
| --------- | -------------------------------------------------- | ----------------------------- |
| Head      | the face, the mood and why, the engine and model   | `Mascot.tsx`, `mascot.ts` |
| Switcher  | the context's conversations, then background jobs' | `selection.ts`              |
| Reply     | text, thinking, notices, errors                    | `use_conversation`          |
| Call tree | tool calls and asks where they were made           | `CallTree.tsx`              |

## The head

- **RoboBuddy's face** (`Mascot.tsx`, moods in `mascot.ts`), all faces RoboBuddy's own:

  | State                                               | Face                                                                                                           |
  | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
  | no engine or no store                               | asleep                                                                                                         |
  | a reply is being written                            | thinking                                                                                                       |
  | a reply just ended, while the mood is on            | happy or sad for three seconds                                                                                 |
  | otherwise, the assistant's mood through `face_of` | neutral as RoboBuddy's `default`; happy; celebrating as `laughing`; sad; curious; concerned as `worried` |
- **A button** whose hover text and tapped popover say the mood and why (`mood_summary`).
- **The engine and model** answering. The pane's head badges the engine local or hosted.
- **The switcher:** the title of the conversation shown, opening a menu of:

  - the context's conversations (Global's when no other is open), with when each was used and which are being written;
  - Rename, New conversation, and a menu to move it, add it to more contexts, copy its link or delete it, asking first;
  - a background job's conversations (each summary's `job`), listed last under a Background jobs heading.

## Which conversation shows

- The pane shows the context's most recently used conversation that is not a job's, unless one was picked or asked for.
- `selection.ts`: an item's title, a search hit, or a `#/conversation/<id>` route (which a
  `codex://conversation/<id>` link opens) go to a context holding it and open the pane on it.
- New conversation leaves the box sending to a new one.
- `use_conversation` loads the one shown and lays the streamed events over it until the kept answer arrives.
- A reply keeps being written while the user looks at another.

## Tool calls in a reply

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

## Thinking

- While a reasoning model thinks, a folded Thinking… row opens to about ten lines of its thinking.
- It scrolls and follows the newest text unless the user has scrolled up, and never hands its scroll on to the
  messages.
- Each stretch stays where it happened (`reply_parts` places it among the text and calls), folded under Thinking once
  the reply ends and after a reload.
- A specialist's stretches show among its calls in the ask's detail.

## While a specialist works

- Its ask's row is picked until the reader picks another or closes it.
- The row says "Asking the <label></label> specialist…" with the time so far.
- The detail shows an indeterminate X-App `ProgressBar`.
- Its thinking and text so far stream in among its calls (`nested_parts`, the text after the thinking before each call).
- The page keeps the text in the live run's `specialists`, by the ask's id, and drops it once the kept answer arrives.

## Following new content

- The messages, and each Thinking box, follow new content only while the reader is at their bottom (X-App's
  `use_follow_tail` in `web/react/following`).
- Only scrolling up lets go; content growing or the box's own scroll never does.
- Once let go, nothing moves the reader until they come back to the bottom or press **Jump to latest**.
- Another conversation opens at its end.

## Notices and errors

- A reply's notices show as banners above it.
- An error says what happened in plain words, with the raw detail under Details.

## Settings

Settings gains an Assistant category:

| Section                | Holds                                                                                                 |
| ---------------------- | ----------------------------------------------------------------------------------------------------- |
| Engine                 | which engine answers, whether it is local or hosted, and each engine plugin's own settings in its row |
| Action policy          | each change's level, the two riskier levels badged                                                    |
| Sent to hosted engines | the log                                                                                               |

Each collector's row under Plugins holds its two marks, explained in plain words (`src/web/privacy/`).
