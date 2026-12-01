# Guidance

[How CODEX is put together](../architecture.md) › [The assistant](assistant.md)

What the user wants the assistant to follow, kept in [long term memory](long-term-memory.md) as entries of type
`guidance` and read and written in one place. The Guidance page, a context's page and Plugins are views over the same
entries, never copies.

**Code:** `src/shared/guidance/` (`entry.ts`, `model.ts`, `store.ts`), `src/shared/policy/policy.ts`, `summaries.ts`,
`src/shared/prompts/prompts.json`, `src/web/guidance/GuidancePage.tsx`, `GuidanceField.tsx`. Built 2026-11-30; guidance
became entries the same day, step 5 of [the roadmap](../../3-roadmap.md#long-term-memory).

![Guidance](../../diagrams/architecture/guidance-1.png)

## The entry type

`entry.ts` registers `guidance` with the entries ([Entries](entries.md#types)).

| Attribute | Values                                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `kind`    | `instruction` (how the assistant should work; the default) or `convention` (how things are named, formatted and organised, which the user follows too) |
| `target`  | `general` (the default), `linking`, or `plugin:` and a source: a collector's id, or `tool:` and a tool plugin's key              |

- Where a guidance node applies is its place in the tree, never an attribute: at each of its parents, home and clones,
  and everything beneath them. One directly under Global applies everywhere.
- Its body is the text, at most the entries' body cap of 2,000 characters.
- An instruction and a convention apply and load the same way; only the kind tells them apart.
- Removing a node removes the guidance whose home is beneath it, but for guidance also under a parent outside, which
  stays there (`remove_node` in `entries/writing.ts`). History keeps each, and restoring the node brings it back.

## Places

A place is a target and a kind. The page and the calls name the target as before (`parse_target` in `model.ts`).

| Target            | Its entries                                                                 | Reaches                                                                                                     |
| ----------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `global`          | target `general`, directly under Global                                     | every conversation's instructions, cut past 1,500 characters                                                |
| `context:<id>`    | target `general`, directly under that node                                  | the instructions of conversations at it and the nodes beneath it, cut the same way                         |
| `linking`         | target `linking`, directly under Global                                     | the graph's specialist whole; a run's own instructions shortened to 300 characters, as plugin guidance is |
| `plugin:<source>` | target `plugin:<source>`, directly under Global                             | that app's or plugin's specialist whole, the run shortened ([Specialists](specialists.md))                  |

- A place's text is the bodies of its accepted entries in use, oldest first, joined by a blank line.
- A place holds at most 4,000 characters (`longest_guidance`). `set_guidance` keeps it in as many entries as the body
  cap needs, split between paragraphs where it can (`guidance_parts`).
- Linking and plugin guidance under a node other than Global applies in runs there, but the page lists only the
  places above. The places of kind `context:<id>` the page lists are the notes of the tree.
- Blueprints stay blueprints ([Blueprints](blueprints.md)); the Guidance page lists them as the workflows.

## Calls

| Call                                                | What it does                                                                                                                                                                                                                  | Notes                                                                                                                         |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `list_guidance()`                                   | every place: everywhere; the notes of the tree in tree order with their depth; linking; every source app that can be read and every tool plugin running (those with none yet included); any source no longer running that still has some; the conventions everywhere and of every place that has some; the blueprints that are not proposed | read; the user's own text, taints nothing (`own_reads`)                                                                       |
| `get_guidance(target, kind?)`                       | one place whole, with the ids of the entries holding it                                                                                                                                                                       | read; taints nothing (`own_reads`)                                                                                            |
| `set_guidance(target, guidance, reason?, kind?)`    | replaces one place's text: its entries take the parts in order, new ones are added under the place's node (Global for every target but a node), and those left over are removed; empty text takes it away | `page_only`, so tokens and MCP clients are refused; the assistant reaches it under the action policy                          |
| `set_context_notes(id, notes)`                      | a node's instructions, as `set_guidance` with `context:<id>`, kept under the name the page and the model used before                                                                                                         | `page_only`; under the action policy as `set_guidance`                                                                        |
| `set_plugin_guidance(source, guidance)`             | one source's instructions, whether it is running or not                                                                                                                                                                       | `page_only`; not offered to engines                                                                                           |

- Every write goes through the entries' own calls (`add_entry` with its `parent_id`, `change_entry`, `remove_entry`) as
  the caller in hand, so the user's are made by `user` and the assistant's by `engine`, carrying the run's sources.
- `set_guidance` refuses text that changes nothing, a node that does not exist, and a source neither running nor
  with guidance.
- The entries' generic calls take guidance nodes too, so the assistant may also add one with `add_entry` under a node,
  or move one there; it then shows in that node's place. On a node's page a guidance node shows beneath it, and its own
  page adds its kind, which can be changed there, and what it is for.

## The assistant

- `list_guidance`, `get_guidance`, `set_guidance` and `set_context_notes` are offered to engines (`offered_api` in
  `policy.ts`).
- `set_guidance` and `set_context_notes` have no level of their own (`guidance_calls`). Each takes the strictest of the
  entries' levels for guidance (`<call>:guidance`) over the changes it would make (`guidance_writes` in `store.ts`):
  `add_entry` and `link_entries` for a new entry, `change_entry` for a changed one, `remove_entry` for one left over.
  Every one starts at `proposal`.
- They are `sourced_calls`, so a run passes them its engine, model and the sources it had read.

| Situation                                                | `set_guidance`                                                                  |
| -------------------------------------------------------- | ------------------------------------------------------------------------------- |
| a level `proposal`                                       | waits in the Inbox; applied when approved, the event recorded in its conversation |
| every level `auto` or above, user present                | applied at once, with an undo                                                   |
| in the background, or after the run read outside content | waits, whatever the level                                                       |

- Its summary names the place in words (`summaries.ts`).
- `set_guidance` and `set_context_notes` are in the small models' core set.

## In a run

- The instructions give the general guidance that applies in the open context: what applies everywhere as the
  standing guidance, then what the open context and those above it under Global add, the furthest first
  (`general_guidance_in`). In Global the first alone. Each place's conventions follow its instructions under a line
  saying what they are (`guidance.conventions` in `prompts.json`).
- Linking and plugin guidance that applies in the open context goes to their specialists whole and to the run shortened
  (`linking_guidance_of`, `plugin_guidance_by_source`, `with_user_guidance`).
- Recall never brings in a guidance entry that applies in the open context, since the instructions hold it
  (`applying_guidance_ids`, used by `recall.ts`). One that applies elsewhere is recalled like any entry.

## With specialists

- The calls are `ask_guidance`'s, together with the blueprints' four, so one specialist picks among every place a rule
  can go.
- It is told (`specialists.own_guidance.guidance` in `prompts.json`) to read a place first, keep what is there, add
  only what the user said, pick the narrowest place and the kind, leave a step-by-step workflow to a blueprint, and
  change nothing but name the choices when the place is unclear.
- The run's own instructions (`conversation.own_calls` and `with_specialists`) tell it to save a standing rule,
  preference or convention, or a clarifying answer that will hold next time, to the right place, and to ask the user
  where when unsure.

## History

- Guidance entries are versioned as History kind `entry`, each with its links ([Entries](entries.md#history)). Any
  change, from the page, an approval or the assistant, can be restored from History.
- An auto change can be undone from its conversation, as any entries change can.

## In the Inbox

- A waiting `set_guidance` proposal carries `guidance` on its entry: the target, the kind, its label, the text as it
  reads now and as it would, and why.
- The Inbox shows the lines kept, added and taken away (`BodyDiff`, as for a blueprint change), with a link to the
  place on the Guidance page.

## The page

**Guidance** in the sidebar (`src/web/guidance/GuidancePage.tsx`, route `#/guidance/<target>`, or
`#/guidance/convention/<target>` for a place's conventions) has these sections:

| Section          | Shows                                                                                   |
| ---------------- | --------------------------------------------------------------------------------------- |
| Global           | the instructions given everywhere                                                       |
| Contexts         | each context's, indented by depth; an empty one says "No guidance yet." with **Add**   |
| Linking          | the linking guidance                                                                    |
| Apps and plugins | each app's and plugin's guidance                                                        |
| Conventions      | the conventions everywhere, then each place that has some                               |
| Workflows        | each blueprint by title and when it applies, opening its page                           |

- Each place is an X-App `RichText` (`GuidanceEditor`), saved through `set_guidance` a moment after typing stops and
  when left.
- Each links back to its context, the graph or Plugins.
- A route naming a place scrolls to it and marks it.
- A context's page has a Guidance section (`PlaceGuidance`) and each source under Plugins a guidance field
  (`GuidanceField`), each editing the same place and linking to it with **Open in Guidance**.
- Adding a convention to a context or a source that has none is done by the assistant or the entries' calls; the page
  lists a place's conventions once it has some.

## Upgrading

Guidance was kept outside the entries before: a context's notes in its attribute `notes` (and before that the old
`contexts` table), each source's in the setting `plugin_guidance`, and the linking guidance in the setting
`linking_guidance`. These are left in the database, unused, and the History kind `guidance` that versioned the two
settings is gone. The owner copies them into entries once with a script kept outside the repository; the source holds
no migration code for them.
