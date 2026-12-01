# Sources: privacy and trust

[How CODEX is put together](README.md) › [The assistant](assistant.md)

Each source has two switches: whether a hosted engine may see its items, and whether its text is trusted. A run
screens everything it reads against them, and the settings that control this can be changed only from CODEX's own
page.

**Code:** `src/shared/privacy/` (`screen.ts`, `results.ts`), `src/shared/page_api.ts`,
`src/shared/conversations/working_memory.ts`, `src/shared/conversations/memory_tools.ts`, `src/shared/conversations/plan_run.ts`

![Sources: privacy and trust](../diagrams/architecture/sources-privacy-and-trust-1.png)

## The two marks

`src/shared/privacy/` gives each collector plugin two marks, both off until turned on:

| Mark               | Means                                                                  |
| ------------------ | ---------------------------------------------------------------------- |
| `send_to_hosted` | its items may reach a hosted engine                                    |
| `trusted`        | reading its items does not mark the run as having read outside content |

- They are kept by plugin id in the synced `source_marks` setting. The items of each connection that answers the item
  calls are kept by their own key, `codex.items/app.<id>` (see [Connections' items](collectors.md#connections-items)),
  apart from its tools' marks under `codex.mcp/mcp_<id>` ([Tool plugins](tool-plugins.md#connections)); a connection
  reached off this computer counts as sending its tools' arguments outside. Removing a connection removes its items'
  marks.
- They are set with `set_source_mark`, which answers only the page.

## Local or hosted

An `Engine` says whether it is local with `is_local()`; one that does not say is hosted.

- `codex.anthropic` is always hosted.
- `codex.openai` is local while its endpoint's host is loopback or a private-network address (X-App's
  `is_local_endpoint` in `endpoints`).

## The screen

Each run opens a screen (`privacy/screen.ts`) with the marks as they stand and whether its engine is hosted.

- The instructions and every offered read that can carry other apps' text pass through it. `privacy/results.ts` holds
  one screener per such call, and a test holds that list to the policy's.
- For a hosted engine, entries from a source without `send_to_hosted` are taken out: items, followed feeds, a context's
  source group, a collector's search or feeds, a refresh's problem line, and messages found by search.
- One line after the result says how many were withheld, of what (items, messages, feeds and so on), from which source
  and why.
- The screen notes what each read let through. Only a source without `trusted` marks the run as having read outside
  content; a result with none of it left is not fenced and lowers nothing.

## The hosted log

At the end of a hosted run, `hosted_sends` keeps its time, engine, model and the counts per source sent and withheld
(never the items). It is pruned to `hosted_log.keep_days`, 90 by default, and `list_hosted_sends` reads it for
Settings.

## Sources on messages and proposals

Each `conversation_messages` and `proposals` row has a `sources` column: a JSON list of the collector ids whose content
its run had read.

- It is the screen's included sources, which take in the sources of the earlier answers the run was replayed.
- A proposal adds the collector its arguments name, and the collector of an item it names by id, whose title its
  summary quotes.
- `["*"]`, the column's default, means not recorded, as on every row kept before 2026-11-26.
- The user's own messages are written with `[]` and are always theirs.

How the column is used:

- `turns_of` replaces, for a hosted engine, any answer or event carrying a source it may not be sent with one line
  saying so, and notes it on the run's screen for the log.
- An answer or event replayed whole counts as reading its sources again, so one that drew on a source not marked
  trusted taints the run as reading that source would.
- The index stores each document's sources, so `search_index` screens message hits the same way, and a hosted embedder
  is never sent them.

## Settings only the user may change

The settings that keep the user in charge are `user_only_settings` in `page_api.ts`: `action_policy`, `source_marks`,
`engine`, `embedder`, `hosted_log.keep_days`, `plugins`, `mcp_servers` (the connections) and `item_sources` (the apps
read over REST before connections, taken into `mcp_servers` when that is next written), among others. They are written
only from the page.

| Path        | How it is held                                                                                                                                                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API and MCP | `is_user_only_setting_write` is the rule CODEX gives X-App `page_only_calls`, so the server's sign-in refuses `set_setting` on any of them to every token, and both MCP endpoints refuse it, as they refuse the page-only calls |
| Sync        | the server's `register_sync_routes` takes a change to one of these rows (`device_only`) only from the user's own devices, a token the device sign-in made, and refuses the whole exchange, and any replace, to a program's token  |
| Backups     | see below                                                                                                                                                                                                                             |

Full tokens made before X-App 0.84.0 kept their kind cannot be told apart, and count as devices. Your account marks
each device's token, so an older program token can be revoked.

**Backups** honour the same rule:

- X-App's base app serves them at `/api/backups/<method>`, for an admin.
- It refuses its `user_only_backup_calls` (`restore_backup`, `remove_backup` and `set_backup_schedule`), by the route's
  decoded name, to every request not made by a session or the trusted proxy.
- So no token, an admin's or a device's included, can restore a crafted backup over the settings above, delete
  backups or schedule fewer kept.
- Listing, taking a backup and reading the schedule stay open to an admin's token.
- No backup call is in the api spec, so neither MCP endpoint offers one.
- The desktop daemon serves its backups only over its socket to the window.

## Working memory in a run

A conversation keeps the assistant's working memory (`conversations/working_memory.ts`, the `working_memory` column;
[Plans](plans.md#working-memory)): a tree of tasks, each with its status and a short note of what was decided, and
notes and decisions beside it.

| Status      | Means                         |
| ----------- | ----------------------------- |
| `todo`    | to do                         |
| `doing`   | under way                     |
| `waiting` | waiting for the user's answer |
| `done`    | finished                      |
| `failed`  | did not work                  |
| `skipped` | skipped                       |

- A run neither isolated nor kept to a few named tools is offered `write_task` and `write_note`
  (`conversations/memory_tools.ts`). Each call changes one thing through the store: without an id it adds a task, or a
  note (a `decision` with that kind); with an id it changes that task or note, or removes it with `remove`. It answers
  with the whole state and the task to work on now. One tool for tasks and one for notes rather than one for each
  change, since a small window pays for every tool it is offered.
- Every message of such a run carries the whole working memory as one block in the notes that go with the user's
  message (`memory_part`), empty or not, so the instructions stay the same and the model always sees where the work
  stands.
- A specialist it asks keeps the same working memory, told in its instructions how to work through it and what it holds
  so far. A plan's step keeps none.
- After each of its other calls the run is told which task it is on (`current_task`: the first under way or waiting
  with nothing open beneath it, else the first to do), or, a few calls into a job with no tasks, to add them.
- Every run's and specialist's instructions say to work one step at a time, and to decide on one entry of a list before
  reading the next.
- A reply that stops short with tasks open says to send "carry on".
- The pane shows it above the message box, each task indented beneath its parent, with a link to the Working memory
  page and Clear.
- A task list kept before working memory moves into it as top-level tasks when the store opens or a device on the older
  shape syncs one in (`adopt_task_lists`).

## Plan-first runs

A plan-first reply asks the engine for a plan of steps, runs each step as a fresh, narrow call, and answers last from
what the steps found. [Plans](plans.md) describes it. What matters for privacy: a value read from another app goes
into a later step's call inside the untrusted fence, and every specialist call still goes through the action policy.
