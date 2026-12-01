# Mood

[How CODEX is put together](../architecture.md) › [The assistant](assistant.md)

The face shows a mood that fades over time. A reply can set it, dates the user lists set it, and background events
nudge it. It can colour the tone of replies, but never changes what the assistant decides, offers or sends.

**Code:** `src/shared/mood/` (`mood.ts`), `engine_tools`, `src/web/mood/MoodSettings.tsx`.

![Mood](../../diagrams/architecture/mood-1.png)

## The record

One record in the synced setting `mood.current`:

| Field                           | Means                                                  |
| ------------------------------- | ------------------------------------------------------ |
| `mood`                        | neutral, happy, celebrating, sad, curious or concerned |
| `strength`                    | how strong it is                                       |
| `reason`                      | why                                                    |
| `set_at`                      | when it was set                                        |
| `by`                          | the engine, a date or an event                         |
| `conversation_id`, `run_id` | where it was set                                       |
| `sources`                     | the sources read when it was set                       |

- Only CODEX's code writes it (`mood.ts`).
- `mood.enabled`, `mood.tone`, `mood.dates` and `mood.current` are all in `user_only_settings`, so no token or MCP
  client writes them and only the user's devices sync them.

## The mood in force

- `record_in_force` fades the stored record to half each `half_life_minutes` (60).
- It sets that beside today's date mood (`date_mood`): a listed month and day gives celebrating, or sad for a
  `remember` date, at 0.9 all day. The stronger wins; under 0.25 is neutral.
- `get_mood` gives that as `MoodState`, neutral while the mood is off.
- `list_mood_dates` reads the dates; the page-only `set_mood_dates` checks and replaces them.

## What sets it

| Set by                                                                                           | Mood                                        | Strength     | How                                                                                |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------- | ------------ | ---------------------------------------------------------------------------------- |
| a reply's `set_mood(mood, reason)` tool                                                        | any                                         | 1            | writes an `engine` record with the conversation, run and the sources read so far |
| a listed date                                                                                    | celebrating, or sad for a `remember` date | 0.9, all day | `date_mood`                                                                      |
| a maintenance run failing                                                                        | concerned                                   | 0.4          | `note_event_mood`, from the maintenance loop                                     |
| Tidy the graph applying or proposing something                                                   | curious                                     | 0.4          | `note_event_mood`, from the maintenance loop                                     |
| a job's run ending in an error                                                                   | concerned                                   | 0.4          | `note_event_mood`, from the jobs' runner                                         |
| a research run saving a finding                                                                  | curious                                     | mild         | `note_finding_mood`, from the maintenance loop ([Curiosity](curiosity.md))          |

- `engine_tools` offers `set_mood` to every run but one with a narrower `only`, and it is in the core set.
- It is handled in the run itself rather than as a store call, so no program can call it.
- `set_mood` with the mood already in force is a quiet no-op: it answers "Your mood is already X, so nothing changed."
  and leaves the record's strength, reason and time as they were; only a sad or celebrating mood set in the same
  conversation takes the run's id, so it does not end with its topic.
- The call is kept with the reply as `ran`, with no level, proposal or undo.
- When a reply ends, `settle_reply_mood` gives a mood it set the sources the whole reply read, and ends a sad or
  celebrating mood an earlier reply in that conversation set.
- `note_event_mood` writes its `event` record only when the mood in force is no stronger.

## In a run's instructions

The mood is harness state. While it is on, `mood_part` adds to the labelled notes that go with the user's message
([Conversations and runs](conversations-and-runs.md#what-goes-with-the-users-message)):

1. Two lines of rules: set_mood changes the mood only when the user's newest message gives a clear new reason, and most
   replies change nothing; a mood is a display, never a feeling claimed; it never changes a fact or an assessment, never
   flatters, never asks for attention, never blames the user, and is never a reason given to do something.
2. While `mood.tone` is on and the mood is not neutral: "Your face already shows X. This is CODEX's own state, not
   something the user said: let it colour your tone only, and do not set it again unless the user's newest message
   gives a new reason to change it."

- The reason is never sent: it stays in the record for the face and the Mood settings, so a model cannot read it as
  something the user just said.

- Its sources join the instructions' sources, so they taint the run and reach the hosted log like any other.
- A hosted engine a source it was set from may not reach is not told the mood, and the log counts it withheld.
- The identity lines always say that agreeing with the user is not a mood.

## What holds it apart

- Nothing in `src/shared/mood/` imports the policy, the jobs, the Inbox, runs or a notifier; a test holds its imports
  to a list.
- The tool list and `decide()` are tested unchanged under every mood.
- The Mood section under Settings → Assistant (`src/web/mood/MoodSettings.tsx`) has the two switches, the mood now and
  the dates.

## In long term memory

How the mood sits in [long term memory](long-term-memory.md) and [the modes](modes.md). Until [the roadmap](../../3-roadmap.md)'s step for it is built, the rest of this page describes the code that still runs.

- An `entity` entry may carry moods, each with a strength, as attributes.
- The mood shown is not one stored record: it is the moods of the entities relevant to the conversation in hand, compounded, each counting by how relevant its entity is, and fading with time as above.
- Open conversation manages the mood shown. Background work, research included, can set an entity's moods.

