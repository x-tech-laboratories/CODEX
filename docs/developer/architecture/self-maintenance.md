# Self-maintenance

[How CODEX is put together](../architecture.md) › [The assistant](assistant.md)

CODEX's own upkeep runs as built-in background jobs: refreshing items, keeping the search index and its vectors up to
date, checking what long term memory references, proposing to join entities that look like one, researching interests
and writing a daily digest. The user can
turn each on or off and budget it, but not remove it.

**Code:** `src/shared/maintenance/` (`model.ts`, `loop.ts`, `jobs.ts`, `memory_checks.ts`, `tidy_job.ts`, `research.ts`), `src/shared/policy/policy.ts`,
`src/web/jobs/BackgroundSettings.tsx`. Built 2026-11-27 on [doc 4](../../4-merge-with-x-context.md)'s step 7.

![Self-maintenance](../../diagrams/architecture/self-maintenance-1.png)

## The built-in jobs

Eight jobs live in `model.ts`, apart from the jobs the assistant makes.

| Job                             | Where         | What it does                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `refresh` Refresh items       | chosen device | `refresh_items` for every context, through the assistant host's call so History and every page hear of it. Runs every `refresh_minutes` minutes on a clock of its own (`every_minutes`), which `run_due_jobs` looks at each minute instead of the tick. The desktop's "Items gone" notice hears its report through `on_refreshed`.                  |
| `index` Refresh the index     | every device  | `sync_documents` with at most `items_per_run` items' text read from their apps (`get_item_texts` for a connection answering the item calls). Its check, `count_out_of_step`, compares the store's documents with the index without asking any app.                                                                                                       |
| `embed` Embed documents       | every device  | `embed_pending` with at most `items_per_run` pieces. Its check counts pieces without a vector from the embedder in use, leaving out those it may not be sent.                                                                                                                                                                                             |
| `references` Check references | chosen device | The reference check (`memory_checks.ts`): for each reference of an entry in use and not rejected, `found` is 1 when CODEX keeps the item and its last refresh did not mark it missing, 0 when it did, For an item CODEX keeps no pointer to whose collector is a connection answering the item calls on this device, it asks that app's `get_items`: 1 when the app gives the item back, 0 when it leaves it out; each such reference at most once each `refresh_minutes` (remembered in memory, so asking writes nothing), and an app that cannot answer leaves it as it was, named in the run's note. Any other reference stays empty with no `checked_at` and is reported as not checked. A reference is written only when `found` changes, so History keeps a version only then. What it flagged goes in the run's `applied`, so the digest says it. No model call. |
| `restatements` Check restatements | chosen device | The restatement check (`memory_checks.ts`): for each reference to an item CODEX keeps, `restated` compares the entry's body with the item's state, the dates in what its app gave (`YYYY-MM-DD`) and its text (its snippet and what this device's index read from its app), and writes what the body repeats into the reference's `restates`: the state as a whole word, each date, and the first run of at least `copied_words` (8) words in a row, whole. Empty when it repeats nothing; written only when that changes. A reference to any other item is not compared. No model call. |
| `tidy` Tidy the graph         | chosen device | Proposes `same_as` between two accepted entities of one kind sharing a name or other name, such as two devices made apart: an entry link made by the rule `same_name` under an id every device gives alike (`same_name_link_id`), waiting for the user, never twice and never once rejected ([Joining entities](the-knowledge-graph.md#joining-entities)). No model call. |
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
3. `run_maintenance_job` checks the budget: runs a day, and for `research` model calls (counted as rounds) and tokens a
   day. The budget is counted on this device for `index` and `embed`, and on every device together for the rest.
4. Runs the job's cheap check, which makes no model call and asks no app. Nothing to do, a reason such as no embedder,
   or a used-up budget is only noted in `maintenance_checks`, with no run.
5. A job with work runs with a signal that aborts at `seconds_per_run`, when background work is paused (looked at every
   two seconds) and when the loop stops.
6. The run is kept as `done`, `error` (listed in the Inbox, opening Settings) or `gave_way`, with what it applied and
   proposed. A run that used the day's budget notes that at once, for Settings and the digest.

## The action policy holds

- Joining entities that share a name is only proposed: the link waits for the user, who accepts or rejects it from the
  Inbox or the graph.
- Research saves what it learns as findings in a context of its own ([Curiosity](curiosity.md)).
- No job changes another app.
- The jobs that made links between items from rules and from similarity, and Suggest links in the background, were
  removed with item links when the graph moved onto the entries ([The knowledge graph](the-knowledge-graph.md)). Their
  rows in `maintenance.jobs` are ignored, and the migration step `drop_suggest_contexts` drops the table that kept what
  Suggest links last saw of each context.
- The conversation "Background maintenance" (`maintenance`, in Global) holds what background maintenance proposed
  before then; it is marked as a background job's, so it is never the pane's default.

## Hosted engines

- `background_engine` lets research run only when the engine in use is local (the hosting test of
  [Engines](engines.md), a Tailscale address counting as hosted), unless `background.hosted` is on.
- Otherwise the job is skipped, with the reason shown in Settings.
- On a hosted engine, the source and tool marks and the hosted log apply as in any run.

## Settings

In `src/web/jobs/BackgroundSettings.tsx`, under Settings → Assistant:

- **Background work:** the pause, the device, how often to look, and the hosted switch.
- **Maintenance:** each job's row with its state, where it runs, and what it last did or why it last did nothing. Its
  dialog holds the switch, each part of its budget with today's use, the last run and the last skip.
- **The assistant's jobs:** their switch and caps.
