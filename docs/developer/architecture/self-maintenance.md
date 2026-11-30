# Self-maintenance

[How CODEX is put together](../architecture.md) › [The assistant](assistant.md)

CODEX's own upkeep runs as built-in background jobs: refreshing items, keeping the search index and its vectors up to
date, making and tidying graph links, suggesting links, researching interests and writing a daily digest. The user can
turn each on or off and budget it, but not remove it.

**Code:** `src/shared/maintenance/` (`model.ts`, `loop.ts`, `jobs.ts`, `research.ts`), `src/shared/policy/policy.ts`,
`src/web/jobs/BackgroundSettings.tsx`. Built 2026-11-27 on [doc 4](../../4-merge-with-x-context.md)'s step 7.

```mermaid
flowchart TD
  Tick["Tick every tick_minutes"] --> Paused{"Paused?"}
  Paused -- yes --> Skip["Nothing"]
  Paused -- no --> Each["Each job on,<br/>for this device"]
  Each --> Budget{"Budget left?"}
  Budget -- no --> Noted["Noted in<br/>maintenance_checks"]
  Budget -- yes --> Check{"Cheap check:<br/>work to do?"}
  Check -- no --> Noted
  Check -- yes --> Run["Run, aborts at<br/>seconds_per_run"]
  Run --> Kept["job_runs: done,<br/>error or gave_way"]
  Kept --> Digest["Daily digest<br/>in the Inbox"]
```

## The built-in jobs

Nine jobs live in `model.ts`, apart from the jobs the assistant makes.

| Job                             | Where         | What it does                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `refresh` Refresh items       | chosen device | `refresh_items` for every context, through the assistant host's call so History and every page hear of it. Runs every `refresh_minutes` minutes on a clock of its own (`every_minutes`), which `run_due_jobs` looks at each minute instead of the tick. The desktop's "Items gone" notice hears its report through `on_refreshed`.                  |
| `index` Refresh the index     | every device  | `sync_documents` with at most `items_per_run` items' text read from their apps (`get_item_texts` for an app read through the item calls). Its check, `count_out_of_step`, compares the store's documents with the index without asking any app.                                                                                                       |
| `embed` Embed documents       | every device  | `embed_pending` with at most `items_per_run` pieces. Its check counts pieces without a vector from the embedder in use, leaving out those it may not be sent.                                                                                                                                                                                             |
| `rules` Links from rules      | chosen device | `run_rules` for the documents waiting in the index's `changed` table under `rules`.                                                                                                                                                                                                                                                                     |
| `similarity` Similar items    | chosen device | `propose_similar` for the items waiting under `similarity`.                                                                                                                                                                                                                                                                                               |
| `tidy` Tidy the graph         | chosen device | Ends (sets `valid_until`, never deletes) open links touching an item whose app no longer has it (`status` `missing`). Proposes `same_as` between accepted entities of one kind sharing a name or other name (made by the rule `same_name`), never twice and never once rejected. No model call.                                                     |
| `suggest` Suggest links       | chosen device | The only model job, off until turned on. For contexts holding items whose `context_mark` changed since it last ran on them (`maintenance_contexts`), longest waiting first: a background `start_run` shaped like Suggest links (its message, tools, instructions and closing note), in one conversation per context named "Suggest links (background)". |
| `research` Research interests | chosen device | Off until turned on; calls a model. For the accepted interest researched longest ago, an isolated background run (see [Curiosity](curiosity.md)) in the conversation `research-<interest id>`, within its model calls and tokens a day and `web_requests_per_run`.                                                                                           |
| `digest` Daily digest         | chosen device | Once a day, plain lines (`digest_lines`) of what each job applied and proposed since the last digest, failures, budgets used up, and how much waits in the Inbox. Kept as the run's `applied`, listed in the Inbox as kind `digest` until set aside. Nothing to say, no entry.                                                                          |

The index and its vectors are never synced, so every device keeps its own: `index` and `embed` run on every device,
the rest only on the chosen one.

## Runs, checks and budgets

| Kept in                                   | Synced | Holds                                                                                                                                           |
| ----------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `job_runs`, under `maintenance:<key>` | yes    | each run with `items`; let go after 30 days                                                                                                   |
| `maintenance_checks`                    | yes    | per job and device: when it last looked, the day, how many looks found nothing that day, the last reason and what part of the budget is used up |
| setting `maintenance.jobs`              | yes    | each job's `on` and budget where the user changed them                                                                                        |

- `job_on` and `budget_of` read `maintenance.jobs`. A value outside `budget_bounds` falls back to the default.
- Calls: `list_maintenance_jobs` (read) and the page-only `set_maintenance_job(key, { on?, budget? })`.

## The loop

`keep_maintaining(host)` in `loop.ts` registers the device and looks each minute whether `background.tick_minutes`
have passed. A tick (`tick()`) does nothing while paused. Otherwise:

1. Takes each job in order that is on and this device's.
2. Waits first while a reply the user waits for is being written (`has_live_runs`), and gives up at a pause.
3. `run_maintenance_job` checks the budget: runs a day, and for `suggest` model calls (counted as rounds) and tokens a
   day. The budget is counted on this device for `index` and `embed`, and on every device together for the rest.
4. Runs the job's cheap check, which makes no model call and asks no app. Nothing to do, a reason such as no embedder,
   or a used-up budget is only noted in `maintenance_checks`, with no run.
5. A job with work runs with a signal that aborts at `seconds_per_run`, when background work is paused (looked at every
   two seconds) and when the loop stops.
6. The run is kept as `done`, `error` (listed in the Inbox, opening Settings) or `gave_way`, with what it applied and
   proposed. A run that used the day's budget notes that at once, for Settings and the digest.

## The action policy holds

In `jobs.ts`:

- The rules' links, and the ending of links a rule or similarity made, are CODEX's own derived data, made and ended as
  the rules always did.
- Ending a link the user, a program or an engine made is `close_graph_link`. That call has a level under the action
  policy, though it is never offered to an engine (`maintenance_api` in `policy/policy.ts`, listed in Settings →
  Action policy after the engine's calls).

| Level of `close_graph_link` | What the job does                                               |
| ----------------------------- | --------------------------------------------------------------- |
| `background`                | applies it and lists it in the run                              |
| `restricted`                | leaves it, and the run says so                                  |
| any other                     | proposes it, once, in the conversation "Background maintenance" |

- A waiting or rejected proposal for that link stops another.
- "Background maintenance" (`maintenance`, in Global) is marked as a background job's, so it is never the pane's
  default. Approving or rejecting there is recorded.
- Similarity, `same_as` and Suggest links make proposals by nature.
- No job changes another app.
- Suggest links runs at presence `background` under the same screen and taint rules as any run.

## Hosted engines

- `background_engine` lets Suggest links run only when the engine in use is local (the hosting test of
  [Engines](engines.md), a Tailscale address counting as hosted), unless `background.hosted` is on.
- Otherwise the job is skipped, with the reason shown in Settings.
- On a hosted engine, the source and tool marks and the hosted log apply as in any run.

## Settings

In `src/web/jobs/BackgroundSettings.tsx`, under Settings → Assistant:

- **Background work:** the pause, the device, how often to look, and the hosted switch.
- **Maintenance:** each job's row with its state, where it runs, and what it last did or why it last did nothing. Its
  dialog holds the switch, each part of its budget with today's use, the last run and the last skip.
- **The assistant's jobs:** their switch and caps.
