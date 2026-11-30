# Sources: privacy and trust

[How CODEX is put together](../architecture.md) › [The assistant](assistant.md)

Each source has two switches: whether a hosted engine may see its items, and whether its text is trusted. A run
screens everything it reads against them, and the settings that control this can be changed only from CODEX's own
page.

**Code:** `src/shared/privacy/` (`screen.ts`, `results.ts`), `src/shared/page_api.ts`,
`src/shared/conversations/task_list.ts`, `src/shared/conversations/plan_run.ts`

![Sources: privacy and trust](../../diagrams/architecture/sources-privacy-and-trust-1.png)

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

## The task list

A conversation keeps the assistant's task list for the job in hand (`conversations/task_list.ts`, the `task_list`
column): its steps in order, each with its status and a short note of what was decided.

| Status      | Means                         |
| ----------- | ----------------------------- |
| `todo`    | to do                         |
| `doing`   | under way                     |
| `waiting` | waiting for the user's answer |
| `done`    | finished                      |
| `failed`  | did not work                  |
| `skipped` | skipped                       |

- A run neither isolated nor kept to a few named tools is offered `set_task_list`, which replaces the list through
  `set_conversation_task_list` and gives it back.
- A specialist it asks keeps the same list, told in its instructions how to work through it and what it holds so far.
- A run starts with any list an earlier reply left open in its instructions.
- After each of its other calls the run is told where the list stands, or, a few calls into a job with none, to write
  one.
- Every run's and specialist's instructions say to work one step at a time, and to decide on one entry of a list before
  reading the next.
- A reply that stops short with steps open says to send "carry on".
- The pane shows the list above the message box, with Clear.

## Plan-first runs

A plan-first reply first asks the engine for a plan of steps, then carries each step out with a fresh, narrow model
call, and answers last from what the steps found.

Built 2026-11-30 on doc 2, "How does it plan a job?".

**When it applies:** with the synced setting `plan_first` on (on unless false; Settings → Assistant → Engine → **Plan
first**), a conversation's reply that is neither a background job's, isolated nor kept to named tools runs through
`plan_engine` (`conversations/plan_run.ts`).

- `plan_engine` wraps the engine the settings name and makes every model call a fresh call of it.
- `drive` records and streams its events as it does any engine's.
- Every specialist call still goes through the run's tools and the action policy.

![Sources: privacy and trust: Plan-first runs](../../diagrams/architecture/sources-privacy-and-trust-2.png)

**1. Plan.** The engine is asked with:

- `planner_instructions`: the run's `ask_` tools as labels, each with its description's first sentence;
- today, and the last four turns cut to 400 characters;
- the user's message alone as the conversation;
- `set_plan` as its only tool.

`check_plan` mends and checks what it sends. `mend_plan` puts right a missing answer step, a question or think step
written as a specialist, a step with no `gives`, `gives` on a question, and a list op's parts in `args`. A refused plan
goes back as the tool's error, so the repair is the engine's own next round, at most three. With no plan kept, or no
`ask_` tools offered, the reply runs the engine's own loop, with a notice.

**2. Steps** run in order, each kept as a task-list entry (`show`).

| Step         | How it runs                                                                                                                                                                                                                                                                                                |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent`    | calls its `ask_` tool with the brief alone (`plan_step`: no user's message pinned, no task list for the specialist) and the step's shape as the JSON to end its answer with. The last JSON object in the answer is read into the shape (`conform`), or, failing that, read out of it by a fresh call |
| `think`    | a fresh call with only its instruction and the values it reads, answering through a `give` tool whose schema is the step's shape                                                                                                                                                                         |
| `compute`  | runs in code                                                                                                                                                                                                                                                                                               |
| `plan`     | plans the rest from its values, at most three plans deep                                                                                                                                                                                                                                                   |
| `ask_user` | ends the reply with its question and keeps the plan (see below)                                                                                                                                                                                                                                            |
| `answer`   | the last step (see Ends)                                                                                                                                                                                                                                                                                   |

- A step whose `when` does not hold is skipped, its value read as empty.
- `for_each` runs a step once per item; its output is the list of theirs.
- A reference in a step's text is named, not filled in (`“note.title”`). The values it reads go below it inside the
  untrusted fence, so text from other apps never mixes with the step's own words.
- The user's own words go in as written, through `{{request}}`.

**3. Ends.** The `answer` step is a fresh call with `answer_instructions` (identity, today, mood), no tools, the user's
message, one line per step on what it came to, and the values it reads.

| Ending                                                                      | What happens                                        |
| --------------------------------------------------------------------------- | --------------------------------------------------- |
| `stop_if_empty`, or a failed step with `on_fail` `stop` (the default) | the plan ends there and answers from what was found |
| `on_fail` `skip`                                                        | the step is read as empty                           |
| `on_fail` `ask_user`                                                    | the reply answers asking how to go on               |
| `on_fail` `replan`                                                      | it plans once more from the steps' statuses         |

An `ask_user` step keeps the plan, the values found, where it stopped and each step's status in the conversation's
`plan_state` column (`conversations/plan_state.ts`). The column syncs with the conversation and is cleared when the
user answers, so the user's next message there is the answer and carries the plan on, even after a restart.

**Size.** Each step's call is sized before it runs.

- An engine may say how many tokens its model reads (`context_tokens`); direct engines give their context size.
- The run's tools say how many characters a specialist's call takes before its brief (`fixed_chars`): its instructions
  and the tools the direct loop would offer it at that size.
- A step's values get the room its call has left once that, its own words and a reply's 512 tokens are counted, at
  most 1,500 tokens (`value_budget_tokens`). Each value is cut to its share, with a line in the call saying how much
  was left out and a notice to the user naming the references cut.
- A step with under 100 tokens left fails, saying how many it would need. The answer is always written, told only what
  each step came to when no values fit.

**At once.** An engine may say how many calls it takes at once (`concurrent_calls`).

- Hosted direct engines say 4; an engine on this computer or the user's network says nothing and is asked one at a
  time.
- Steps next to each other in a plan with the same wave, so none reads another's output, run together up to that
  number, never two for one specialist (changes to one app go one at a time).
- A `for_each` step runs its items a few at a time only when the plan gives `parallel`.
- Their events interleave in the reply as they come.

**Task list.** The pane shows the plan's steps as `doing` while they run, `waiting` for the question asked, `done`,
`failed` with why in the note, and `skipped` for a step whose condition did not hold or that the plan ended before.

**Record.** The reply keeps a record of each plan it ran (`plan` on the message, `PlanRecord` in `model.ts`), sent by
the plan engine as `plan` events and kept by `drive`.

- Why each plan was made: the user's message, a replan, a later plan, or a plan carried on after the user's answer.
- What the checker mended in it.
- Each step's kind, specialist, text, status, note, and start and end times.

It holds the steps' own words, never the values they found. A reply written without a plan has none.

**No direct calls.** A plan has no `call` steps: every app and part of CODEX is reached through its specialist, and a
step written as a `call` is refused as a step of no known kind.
