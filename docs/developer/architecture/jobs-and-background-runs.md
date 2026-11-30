# Jobs and background runs

[How CODEX is put together](../architecture.md) › [The assistant](assistant.md)

The assistant's own recurring work: each job is an instruction sent on a schedule, answered in a conversation of its
own with nobody present, within limits on rounds, tokens and runs a day. Only one device runs them.

**Code:** `src/shared/jobs/` (`schema.ts`, `records.ts`, `runner.ts`), `src/shared/caller.ts`, `src/web/jobs/`
(`JobDialog.tsx`, `BackgroundSettings.tsx`). Built 2026-11-26 on [doc 4](../../4-merge-with-x-context.md)'s decision 8.

![Jobs and background runs](../../diagrams/architecture/jobs-and-background-runs-1.png)

## Tables

| Table                  | Synced                    | Holds                                                                                                                                                                                                                                                                                         |
| ---------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `jobs`               | yes, versioned in History | a title; the `instruction` each run sends; a `context_id` or none; a `schedule` as JSON; `only_when_changed`; the limits `max_rounds`, `max_tokens` and `max_runs_per_day`; `is_on`; `made_by` (`user`, `engine` or `program`); the conversation its runs are kept in |
| `job_runs`           | yes                       | when; the device by name; engine; model; rounds; tokens; what it applied and proposed in plain words; its `outcome`; a note; the conversation and run; the context mark it saw; when it was set aside; for a maintenance job's run, how many things it handled                              |
| `background_devices` | yes                       | each desktop daemon or server that can run background work: the id it made for itself, its name and kind, as it last said when it started                                                                                                                                                     |
| `job_device`         | no, this device's alone   | this device's own id                                                                                                                                                                                                                                                                          |
| `job_checks`         | no, this device's alone   | when a job was last found unchanged here                                                                                                                                                                                                                                                      |

A schedule is one of:

- `{ kind: "every", every, unit }`
- `{ kind: "at", time, weekdays }`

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

- The **Jobs** page (`#/jobs`, and `#/jobs/<id>` for one job's runs): each job's schedule, next turn, latest run and
  device, an on switch, Run now, Change, History and Remove.
- A context's jobs, under its guidance.
- The job dialog (`JobDialog.tsx`).
- Settings → Assistant → The assistant's jobs (`BackgroundSettings.tsx`).

## In long term memory

How this part sits in [long term memory](long-term-memory.md). Until [the roadmap](../../3-roadmap.md)'s step for it is built, the rest of this page describes the code that still runs.

- A job is an entry of type `job`: its instruction, one trigger, "only when changed", its limits and whether it is on.
- A trigger is a time (once at a date and time, or repeating) or an event: a source and an event from it, with an optional filter.
- Event sources: a source app as seen at refresh (an item appeared, changed or went missing, narrowed to a collector, a context or the items an entry references), and CODEX itself (a conversation ended, an entry was added or changed, a proposal was decided).
- A job links to the entries it is about, so its run starts with them recalled.
- The context a job belongs to is its `part_of` link, not an attribute.
- A job runs in background mode, which does not act ([Modes and the loop](modes.md)): its run reads, changes what is inside CODEX (entries of every type, under the action policy) and floats what the user should hear or decide. It changes nothing in another app and sends nothing out.
- The runner, the limits, giving way, the one device that does background work and `job_runs` are as described above. The built-in maintenance jobs are code, not entries.
