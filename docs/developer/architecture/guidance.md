# Guidance

[How CODEX is put together](../architecture.md) › [The assistant](assistant.md)

Everything the user writes about how the assistant should work, read and written in one place. Each piece is kept
where it takes effect; the Guidance page, a context's page and Plugins are portals into one store, never copies.

**Code:** `src/shared/guidance/` (`model.ts`, `history.ts`), `src/shared/policy/policy.ts`, `summaries.ts`,
`src/shared/prompts/prompts.json`, `src/web/guidance/GuidancePage.tsx`. Built 2026-11-30.

![Guidance](../../diagrams/architecture/guidance-1.png)

## Targets

A target names each piece (`parse_target` in `model.ts`).

| Target              | Kept in                                                                                 | Reaches                                                                                                                                                 |
| ------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `global`          | Global's `notes`                                                                      | every conversation's instructions, cut past 1,500 characters                                                                                            |
| `context:<id>`    | that context's `notes`                                                                | its conversations' instructions, cut the same way                                                                                                       |
| `linking`         | the synced, user-only setting `linking_guidance` (Markdown, at most 4,000 characters) | the graph's specialist and Suggest links, foreground and background, whole; a run's own instructions shortened to 300 characters, as plugin guidance is |
| `plugin:<source>` | `plugin_guidance` by source (a collector's id, or `tool:` and a tool plugin's key)  | that app's or plugin's specialist whole, the run shortened ([Specialists](specialists.md))                                                                 |

- Linking guidance is a setting of its own rather than a reserved key in `plugin_guidance`. That setting is keyed by
  source, and every reader of it (the specialists, the run's guidance part, the dialogs under Plugins) would have to
  skip the key.
- Blueprints stay blueprints ([Blueprints](blueprints.md)); the Guidance page lists them as the workflows.

## Calls

| Call                                        | What it does                                                                                                                                                                                                                                                      | Notes                                                                                                                                |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `list_guidance()`                         | every piece: Global; the contexts in tree order with their depth; linking; every source app that can be read and every tool plugin running (those with none yet included); any source no longer running that still has some; the blueprints that are not proposed | read; the user's own text, taints nothing (`own_reads`)                                                                            |
| `get_guidance(target)`                    | one piece, whole                                                                                                                                                                                                                                                  | read; taints nothing (`own_reads`)                                                                                                 |
| `set_guidance(target, guidance, reason?)` | replaces one, writing the same field (`set_context_notes` for notes, the settings for the rest); empty text takes it away                                                                                                                                       | `page_only`, so tokens and MCP clients are refused, like `set_plugin_guidance`; the assistant reaches it under the action policy |

`set_guidance` refuses text that changes nothing, a context that does not exist, and a source neither running nor with
guidance.

## The assistant

- The three calls are offered to engines (`offered_api` in `policy.ts`).
- `set_guidance` is a change with a level, at `proposal` until the user sets one. So it is not one of the
  `proposing_calls`, which have no level and always wait.

| Situation                                                | `set_guidance`                                                                  |
| -------------------------------------------------------- | --------------------------------------------------------------------------------- |
| level `proposal`                                       | waits in the Inbox; applied when approved, the event recorded in its conversation |
| level `auto`, user present                             | applied at once, with an undo                                                     |
| in the background, or after the run read outside content | waits, whatever the level                                                         |

- Its summary names the guidance in words (`summaries.ts`).
- `set_guidance` is in the small models' core set.

## With specialists

- The calls are `ask_guidance`'s, together with the blueprints' four, so one specialist picks among every place a rule
  can go.
- It is told (`specialists.own_guidance.guidance` in `prompts.json`) to read a target first, keep what is there, add
  only what the user said, pick the narrowest place, leave a step-by-step workflow to a blueprint, and change nothing
  but name the choices when the place is unclear.
- The run's own instructions (`conversation.own_calls` and `with_specialists`) tell it to save a standing rule or
  preference, or a clarifying answer that will hold next time, to the right place, and to ask the user where when
  unsure.

## History

- Context notes are versioned with their contexts.
- The two guidance settings are versioned as History kind `guidance` (`guidance/history.ts`), watching only those two
  rows of `settings` by key. So any change, from the page, an approval or the assistant, can be restored from History.
- An auto change to a context's notes can be undone from its conversation; one to a setting is restored from History.

## In the Inbox

- A waiting `set_guidance` proposal carries `guidance` on its entry: the target, its label, the text as it reads now
  and as it would, and why.
- The Inbox shows the lines kept, added and taken away (`BodyDiff`, as for a blueprint change), with a link to the
  entry on the Guidance page.

## The page

**Guidance** in the sidebar (`src/web/guidance/GuidancePage.tsx`, route `#/guidance/<target>`) has these sections:

| Section          | Shows                                                                      |
| ---------------- | -------------------------------------------------------------------------- |
| Global           | Global's notes                                                             |
| The contexts     | indented by depth; an empty one says "No guidance yet." with **Add** |
| Linking          | the linking guidance                                                       |
| Apps and plugins | each app's and plugin's guidance                                           |
| Workflows        | each blueprint by title and when it applies, opening its page              |

- Each entry is an X-App `RichText`, saved through `set_guidance` a moment after typing stops and when left.
- Each links back to its context, the graph or Plugins.
- A route naming a target scrolls to that entry and marks it.
- A context's Notes section and each guidance field under Plugins link to their entry with **Open in Guidance**.

## In long term memory

How this part sits in [long term memory](long-term-memory.md). Until [the roadmap](../../3-roadmap.md)'s step for it is built, the rest of this page describes the code that still runs.

- Each piece of guidance is an entry of type `guidance`.
- Which context it applies in is its `part_of` link to that context, as for every entry type: it applies there and in the contexts beneath, and linked to Global it applies everywhere. No attribute holds a context.
- Its target attribute says only what a link cannot: general, linking, or a named plugin.
- Its kind is instruction (how the assistant should work) or convention (how things are named, formatted and organised, which the user follows too). Both apply and load the same way.
- The Guidance page is a view over those entries, with conventions in a section of their own.
- The assistant's change to guidance is a write under the action policy like any other entry's, starting at proposal.
