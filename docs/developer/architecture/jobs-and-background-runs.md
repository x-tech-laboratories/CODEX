# Jobs and background runs

[How CODEX is put together](README.md) › [The assistant](assistant.md)

The assistant's own triggered background work: each job is an entry of type `job` in the tree whose instruction runs on
a time schedule or an event trigger, answered in a conversation of its own with nobody present, within limits on rounds,
tokens and runs a day. Only one device runs them.

**Code:** `src/shared/jobs/` (`entry.ts`, `schedule.ts`, `schema.ts`, `records.ts`, `runner.ts`, `store.ts`),
`src/shared/events.ts`, `src/shared/caller.ts`, `src/web/jobs/` (`JobDialog.tsx`, `JobsPage.tsx`, `node_widget.tsx`, `BackgroundSettings.tsx`).
Built 2026-11-26 from the [merge plan](../done/merge-with-x-context.md); moved onto `entries` (type `job`) with event triggers on 2026-12-08 (roadmap step 10).

![Jobs and background runs](../diagrams/architecture/jobs-and-background-runs-1.png)

## Tables

Jobs themselves live in `entries` (`type = "job"`) and `entry_parents`, with companion run/device/trigger tables (`schema.ts`):

| Table                  | Synced                    | Holds                                                                                                                                                                                                                                                                                         |
| ---------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entries` (`job`)      | yes, versioned in History | title, `body` (truncated instruction), `attributes` (`instruction`, `schedule`, `only_when_changed`, `max_rounds`, `max_tokens`, `max_runs_per_day`, `is_on`, `conversation_id`), `made_by`; home parent in `entry_parents` says where it works (Global for everywhere) |
| `job_runs`           | yes                       | when; the device by name; engine; model; rounds; tokens; what it applied and proposed in plain words; its `outcome`; a note; the conversation and run; the context mark it saw; when it was set aside; for a maintenance job's run, how many things it handled                              |
| `background_devices` | yes                       | each desktop daemon or server that can run background work: the id it made for itself, its name and kind, as it last said when it started                                                                                                                                                     |
| `job_device`         | no, this device's alone   | this device's own id                                                                                                                                                                                                                                                                          |
| `job_checks`         | no, this device's alone   | when a job was last found unchanged here                                                                                                                                                                                                                                                      |
| `job_events`         | no, this device's alone   | pending event-trigger wakeups coalesced per job until the runner picks them up                                                                                                                                                                                                                |

A schedule/trigger is one of:

- `{ kind: "every", every, unit }`
- `{ kind: "at", time, weekdays }`
- `{ kind: "once", at }` (ISO-8601 date-time, runs once at or after `at`)
- `{ kind: "event", source, event, filter? }` (`source: "source_app"` with `item_appeared`, `item_changed`, `item_missing`; or `source: "codex"` with `conversation_ended`, `entry_added`, `entry_changed`, `proposal_decided`; optional `filter: { collector?, node_id?, entry_type? }`)

A run's `outcome` is `running`, `done`, `error`, `limit` or `gave_way`.

## Settings

All are synced and among `user_only_settings`.

| Setting                     | Means                                         | Default                        |
| --------------------------- | --------------------------------------------- | ------------------------------ |
| `backgrou96%nd.enabled`   | the assistant's jobs run                      | off                            |
| `background.daily_runs`   | runs a day, every job together                | 24                             |
| `background.daily_tokens` | tokens a day, every job together              | 200,000                        |
| `background.paused`       | all background work paused                    | off                            |
| `background.device`       | the device that runs background work          | empty until a device registers |
| `background.tick_minutes` | how often maintenance looks for work          | 30                             |
| `background.hosted`       | background model work may use a hosted engine | off                            |

## One device does the work

Built 2026-11-27.

- `register_device` (`records.ts`) is called by `keep_maintaining` as the server or the daemon starts. It records the
  device and, when `background.device` is empty, names it. So the first desktop app or server to start is the one;
  another starting later leaves the choice alone.
- `runs_here` compares the setting with this device's own id. Only that device runs the assistant's jobs, the
  maintenance jobs that write synced data, and the refresh of the items (the maintenance job `refresh`).
- None of them runs while `background.paused` is on.
- The user changes the device with the page-only `set_background_device(device_id)`.

## Calls

| Call                       | What it does                                           | Notes                                                                      |
| -------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------- |
| `list_jobs(context_id?)` | lists jobs                                             | read; offered to engines as CODEX's own words, not fenced                  |
| `get_job`                | one job with its runs                                  | read                                                                       |
| `list_job_runs`          | lists runs                                             | read; `list_job_runs(null)` leaves the maintenance jobs' runs out        |
| `get_background_state`   | the switches, caps, today's use and whether a job runs | read                                                                       |
| `add_job(fields)`        | adds a job                                             | offered to engines; a job a program adds through a token or MCP starts off |
| `change_job(id, fields)` | changes a job                                          | offered to engines                                                         |
| `remove_job`             | removes a job                                          | offered to engines                                                         |
| `dismiss_job_runs(ids)`  | sets runs aside                                        |                                                                            |
| `set_job_on`             | turns a job on or off                                  | page-only                                                                  |
| `run_job_now`            | runs a job at once                                     | page-only                                                                  |
| `set_background_device`  | picks the device for background work                   | page-only                                                                  |

- `counted_today` counts the maintenance jobs' runs only against their own budgets.
- The engine's `add_job`, `change_job` and `remove_job` are changes at `proposal` until the user sets another level.
  Their summaries say the job in plain words (`describe_schedule`).
- A change the engine applies itself runs as the `engine` caller (`caller.ts`), which `add_job` records as its maker.

## The runner

`runner.ts` is started by the server and the daemon with `keep_running_jobs`: a check every 30 seconds, with the clock
passed in. It does nothing unless the assistant's jobs are on, background work is not paused and this device runs it.

Each check:

1. Takes the first job that is on and due. Due uses X-App's `cron` with a 5-minute floor: "every" counts from its last
   run or check, "at" takes the latest slot at or before now on a chosen weekday. Either way it is due once, however
   much was missed.
2. Holds it within its runs a day and the global caps (`counted_today`: every device's runs since local midnight, a run
   that gave way not counting).
3. Waits while a live reply is being written (`has_live_runs`).
4. For a job that runs only on change, hashes its context, the contexts inside it and what they hold, its own
   conversation left out (`context_mark`). The same mark as its last run or check is noted in `job_checks` and makes no
   engine call.
5. Makes or finds the job's conversation, named after it in its context.
6. Calls `start_run` with the instruction as the message, presence `background` and its limits.

## Limits and giving way

- Rounds go to the engine as `request.limits.max_rounds`, which the direct loop honours.
- The run stops itself past its rounds, or once its tokens reach the job's limit (lowered to what today's token cap
  leaves), ending with a plain note.
- One job runs at a time. Run now answers why not when it cannot.
- A live run, or the user writing in the job's conversation, makes a background run give way (`give_way`). It stops,
  is recorded as `gave_way` and runs again at its next check.
- The run's end (`on_end` in `RunOptions`) records what it applied (calls applied at the background level, with their
  undo summary) and what it proposed.

## Desktop notifications

- The daemon is told whether a window is in front (`set_window_in_front`, from the main process on focus and blur).
- When a finished run proposed something, failed or stopped at a limit while no window is in front, it shows a
  notification keyed `inbox` linking `codex://inbox`, unless the device's `notify_inbox` is off.
- `notify_missing` does the same for missing items.
- Both are in Settings → This device → Notifications.

## The page

- The **Jobs** page (`#/jobs`, and `#/jobs/<id>` for one job's runs): whether background work runs here, then every job
  as a row of the nodes table locked to the job attribute, with its schedule, an on switch and Run now. `#/jobs/<id>`
  adds that job's latest run, runs and device above the table, with Change, History and Remove.
- A context's jobs, under its guidance.
- The job dialog (`JobDialog.tsx`).
- Settings → Assistant → The assistant's jobs (`BackgroundSettings.tsx`).

## In long term memory

Built 2026-12-08 (roadmap step 10):

- A job is an entry of type `job` whose `prepare` and `removed` hooks in `src/shared/jobs/entry.ts` let the generic entry calls write it under its rules (an instruction required and mirrored as its body, a program's job starting off, its queued events cleared on removal), versioned under unified `entry_history`, and rendered on `NodePage` / `NodesTablePage` via `src/web/jobs/node_widget.tsx`.
- Its trigger is a repeating schedule (`every`, `at`), a one-shot time (`once`), or an event (`event` from `source_app` at refresh or `codex` internal writes/runs/proposals), queued per device in `job_events` and run by `runner.ts` within the same daily caps and one-at-a-time rules.
- Where a job works is its home parent in `entry_parents`, directly under Global for everywhere.
- The built-in maintenance jobs remain code, not entries.
