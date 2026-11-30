# Rolling compaction

[How CODEX is put together](../architecture.md) › [The assistant](assistant.md)

A long conversation's oldest turns are folded into a rolling summary kept with it. Between folds, the history a run
replays stays byte for byte the same from turn to turn, so a model that keeps the prompt it read before (a local
server's KV cache, Anthropic's prompt cache) reads it again from its cache. Nothing folded is lost.

**Code:** `src/shared/conversations/compaction.ts`, `prompts.compaction` in `src/shared/prompts/prompts.json`. Built
2026-11-30 (doc 3, "Background runs", item 2).

![Rolling compaction](../../diagrams/architecture/rolling-compaction-1.png)

## When it folds

- Before the reply, inside the run, while it holds the conversation's one run (`prepare_history`). So:
  - no other run writes there meanwhile;
  - a live conversation still makes a background run give way, and its fold stops with it;
  - the reply that crosses the mark already reads the summary.
- A job's runs go through `start_run` too, so its conversation, which grows run after run, folds the same way.
- An isolated run never folds.

## The marks

The engine's `history_room(request)` is the room (see [Engines](engines.md)). Both marks are under **Settings →
Assistant → Engine**.

| Mark | Default | Means |
| ------- | ------- | ----- |
| `fold_at_percent` (synced) | 70 | folding starts when the summary and the turns pass this share of the room |
| `fold_to_percent` | 40, at least five points lower | folding goes on until what is left, with the summary, is within this |
| `summary_cap` | 15% of the room, within 1,200 and 12,000 characters | the summary's length asked for |

- The oldest whole turns are folded: a user's message and every reply before the next.
- The turn holding the newest user message is never folded.
- An engine without `history_room` never folds.

## The summariser

The summariser is the conversation's own engine, asked with the summarising prompt alone (`prompts.compaction`): no
identity, context, blueprint or mood, and no message kept in the conversation.

1. It is given the summary so far and the turns being folded, as screened for that engine.
2. It is asked for fixed sections, keeping what still matters and never inventing:
   - the user's goals;
   - decisions made;
   - facts and exact identifiers;
   - the user's preferences and rules;
   - open questions and pending work.
3. What would not fit one request goes in pieces, each kept as it is summarised.

**Failure:** a summary over 1.5 times its cap, an error or no answer. The history stays as the last piece kept it, the
loop's fitting cuts the rest as before, and a notice says so.

## Lasting facts

Lasting facts go through the action policy, never straight in.

| Offered | How |
| ------- | --- |
| `propose_blueprint` | always a proposal |
| `set_guidance` | for a line added to the guidance given everywhere (target `global`), at the user's levels for guidance entries, with the run's presence and taint |

What it proposed lands in the conversation, and a notice says what was proposed or kept.

## What is kept

The synced table `conversation_compactions` holds one row per fold:

| Field | Holds |
| ----- | ----- |
| summary | the summary |
| `through_id`, `through_at` | the last message folded |
| the fold it built on | the earlier row |
| turns | how many turns it took in |
| sources | those of the summary before it, and of every folded turn whose text the engine was sent |
| engine, model, tokens | who wrote it and what it took; the tokens also count toward the run's |

Deleting a conversation deletes its folds. Its messages are never changed.

## Privacy

- A run uses the furthest-reaching fold whose every source its engine may be sent (`usable_compaction`).
- A hosted engine is never sent a fold built from a source not marked for it. It replays the turns after an earlier
  fold, screened as `screened_turns` withholds answers, and folds them itself, with a notice.
- A local engine afterwards takes the furthest-reaching fold, which may be that hosted one, with less detail.

See [Sources: privacy and trust](sources-privacy-and-trust.md).

## Reading back

`list_earlier_messages(id, query?, offset?, limit?)` lists the messages a conversation's latest summary covers, word
for word, or those holding every word of a query, a page at a time.

- A run reading a summary is offered the same call for its own conversation: in the core set too, never to a
  specialist.
- It is screened with the run's screen. A withheld message is searched by the line standing for it.
- What it reads can taint the run.

## In the pane

A rule after each fold's last message shows "Earlier messages summarised", opening to the summary. See
[The pane](the-pane.md).
