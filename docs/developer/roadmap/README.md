# Roadmap

Order and status of the assistant's work. The harness's own roadmap, including the eval loop and model choice, is SmartHarness's `docs/3-roadmap.md`.

## Merge with X-Context

X-Context was a separate application whose code became CODEX's skeleton on 2026-11-26; its repository no longer exists. Doc 4, "Order of work", comes first from 2026-11-26. The mail work below is frozen: mail moves to an application of its own (doc 4, decision 9).

## Long term memory

Decided by the owner on 2026-11-30 and first in line, before what is left of doc 4. Everything CODEX keeps becomes a
typed entry, each a node of one tree of ever more specific subjects; items stay pointers filed under the nodes, outside
memory and off the graph. The architecture is
[Long term memory](../architecture/long-term-memory.md); [doc 5](../decisions/long-term-memory.md) records the decisions.

### Order of work

Each step is a pull request that leaves the app working.

| Step | What                                                                                                                         | Status                |
| ---- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| 1    | The `entries` feature: the three tables, the type registry, the calls, History, sync, the policy levels                     | built 2026-11-30      |
| 2    | `context` as an entry, so every later type can belong to one                                                               | built 2026-11-30      |
| 3    | `entity` and links on entries; the graph views read entries; item nodes, rule and similarity links and Suggest links removed | built 2026-11-30      |
| 4    | `note` (then named `memory`) with references, the reference and restatement checks, and recall widened to entries          | built 2026-11-30      |
| 5    | `guidance` as entries                                                                                                      | built 2026-11-30      |
| 6    | One tree of nodes: contexts and entries one thing, every entry a node under a home parent and any clones' parents; one filing relation replacing kept items and references; the tree in the sidebar and one outline page for every node | built 2026-11-30      |
| 7    | The tree at work: recall that walks the tree in code and walk calls for the model; an unfiled tray; checks on the tree's shape; background work that files and narrows by itself, with an undo; a background pass reviewed as one list; one table of nodes in place of the per-type pages | not started           |
| 8    | `blueprint` as entries, no longer items                                                                                    | not started           |
| 9    | `interest` as entries                                                                                                      | not started           |
| 10   | `job` as entries, then event triggers                                                                                      | not started           |
| 11   | Conversation summaries: one for each action conversation, one for each sitting of the global conversation                                                         | not started           |
| 12   | Background questions that fill memory from items no entry references                                                         | not started           |
| 13   | The fixed `user` and `codex` entries and the standing knowledge at the start of every run                                 | not started           |
| 14   | Each architecture page rewritten around its entry type as its step lands; README and `AGENTS.md` brought in line           | with each step        |

#### Step 6: one tree of nodes

Built 2026-11-30 ([Long term memory](../architecture/long-term-memory.md), [Entries](../architecture/entries.md),
[The tree and its items](../architecture/contexts-and-items.md)). The type `context` is gone: every context became
a `note` with the same id and its place in the tree, its kept items items filed under it, each `part_of` link a parent
row, and each reference a filed item, by forward migration steps tested on a store of the old shape. The tree lives in
the sidebar; the main area is the open node's outline page, the same for every type, a type adding its own widget.
Smallest readings taken where the owner had not decided, for the owner to confirm or change:

- A node has one home parent, which its breadcrumb follows, and may be cloned under others, as in Trilium; the parents
  are not equal.
- The page calls a node by its type's name (a note, a guidance node) and the whole "the Tree"; the calls keep their
  names from contexts (`list_contexts`, `move_context` and the rest) so tokens, MCP clients and engines keep working,
  and gain `add_node_parent` and `remove_node_parent`.
- A link of type `part_of` is refused; where an entry belongs is its place in the tree. Proposed and closed `part_of`
  links of the old store stay as they were, read by nothing.
- Removing a node removes those whose home is beneath it, but for one also under a parent outside, which stays there.
- A retired node shows in the tree as archived; archiving stays an attribute any node may carry.
- Recall at a node covers what is beneath it, through clones too, and what sits directly under Global; the Guidance
  page offers the notes of the tree as its places; the item calls tell other apps of the notes as contexts.
- Global is never listed by `list_entries`; a note made by the tree's calls need not have a unique title, one made by
  `add_entry` still must.

#### Step 7: the tree at work

Not started. What the owner described with the tree and left for after it:

- **Recall that walks the tree in code**, from the open node up and down, and calls for the model to walk it a level at
  a time, in place of matching every entry by words and meaning.
- **An unfiled tray**: items and entries that sit directly under Global and belong further down, offered for filing.
- **Checks on the tree's shape**, such as a node with too many children, a clone that duplicates its home, or a
  branch with nothing filed in it.
- **Background work that files and narrows by itself**, such as making "Test on Monday" beneath "JavaScript class" and
  moving three items into it, each with an undo.
- **A background pass reviewed as one list** (D14's third screen): what was "Made", to undo if wrong, then what is
  "Waiting for you", every row that changes the tree showing the branch before and after.
- **One table of nodes** (D14's fourth screen): long term memory at scale as one table filtered by flags, type and
  shape, with a side panel that edits in place. The Notes, Guidance, Blueprints, Jobs and Interests pages become this
  table filtered by type, each type adding its columns through the same registry its node page widget uses.

### Existing data

- The graph's entities, links and decisions are dropped.
- Contexts, guidance, blueprints, interests and jobs are carried into entries once, by a one-off script run against the
  owner's database and kept out of the repository, since the owner is the only user. The source holds no migration code
  for old rows.
- The tree of nodes (step 6) carries the store over by migration steps in the source: contexts become notes, kept
  items and references become filed items, `part_of` links become parent rows.
- What goes from the code: the `graph_*` tables, `rules.ts`, `similarity.ts` as a maker of links, Suggest links, the
  `entity:<id>` search documents, and the blueprint collector with its `blueprint:<id>` items.

### Open questions

Gaps found in the design on 2026-11-30, for the owner to action. Each keeps its number. Decided the same day and in
the architecture: D1 to D4, D6, D7, D10 to D13 and D17; D16 was settled by moving the plan here; D5, D8 and D9 were
settled by the modes, below. D20, names colliding, was decided the same day and built: long term memory is the whole
system, the general type `memory` became `note` with its Notes page, and "context" kept only the entry type, the
model's token window becoming its window and what a conversation or mode holds while it works its working memory
([Entries](../architecture/entries.md#upgrading), [Modes and the loop](../architecture/modes.md#working-memory)).
Remove a row when it is settled and write the outcome into the architecture.

Built: references to apps that answer the item calls without a kept item (D6), on 2026-11-30, when collectors and MCP
servers became connections: the reference check asks a connection's `get_items`
([Self-maintenance](../architecture/self-maintenance.md#the-built-in-jobs)).

Decided but not built: refresh of every referenced item (D7) comes with step 10; the limits on summaries (D13) with step 11; the limits on background questions
and their switch (D10) with step 12; the hosted switch for the `user` entry, research permissions and the budgets
(D11, D12) with step 13.

Decided 2026-11-30, D14, the page: (1) a node's page is an outline: breadcrumb and name, the body as a card of its own,
what is beneath it, the items filed here, its links; (2) the tree has no page of its own and lives in the sidebar; (3) a
background pass is reviewed as one list, "Made" (undo if wrong) then "Waiting for you", every row that changes the tree
showing the branch before and after; (4) long term memory at scale is a table with filters (flags, type, shape) and a
side panel that edits in place. One generic node UI serves every type, a type adding a widget or a column. 1 and 2 are
built in step 6; 3 and 4 come with step 7.

#### Design gaps

| #   | Deficiency                                                                                                                                                                                                                                         | Proposal                                                                                                                                                                              |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D15 | **No measure of whether recall works.** Widening recall to every type is the riskiest change for answer quality, and nothing records what a good recall is.                                                                                          | A small recorded set of questions with the entries each should bring in, run before and after step 3.                                                                                  |

#### Process

| #   | Deficiency                                                                                                                                                              | Proposal                                                                                                                   |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| D18 | **The one-off migration script is untested and unversioned.** It runs once against the only database, while other devices may still sync the old tables.                 | Back up first, update every device before running it, try it on a copy, and keep the script with the backup.               |
| D19 | **The long term memory page has no drawing**, unlike the other architecture pages.                                                                                                        | A draw.io drawing of entries, links, references and items, exported to PNG.                                                |

## Modes and the loop

Decided by the owner on 2026-11-30, from the notes `context-modes.md` and `agentic-loop-idea.md`. The architecture is
[Modes and the loop](../architecture/modes.md). It comes after long term memory's steps, and before any other
work on working memory or the open questions above.

### Decisions

| Question                                             | Decision                                                                                                                                  |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| The modes                                            | background, open conversation and action, each with its own behaviour, memory access and instructions                                     |
| How a mode is chosen                                 | by the user in the page, or by activity: the window in front, the time since the user's last input, or both, as the user sets and the host has; the idle time is the user's to set |
| Open conversation                                    | one global conversation                                                                                                                   |
| A context's conversations                            | action mode, one for one piece of work, like a session in a coding assistant                                                              |
| Recent events and what was floated                   | kept outside long term memory                                                                                                             |
| Background research                                  | may read long term memory; the model is guided not to reveal what is sensitive; the user permits which entries, or none                   |
| Whether background mode acts                         | no: acting is changing something outside CODEX or sending anything out; a permission for it may be looked at again later                  |
| What background mode may change                      | what is inside CODEX: entries of every type under the action policy, and what is floated; updating long term memory is not acting          |
| The sandbox                                          | for tools the model writes itself and plugins that run code; a call to another app has nothing to sandbox                                 |
| Mood                                                 | background research can set it; an entity may carry moods with strengths, and the mood shown compounds those relevant to the conversation, weighted by relevance and fading with time |
| Where the loop lives                                 | in CODEX's harness, for every engine; an engine answers single calls and runs no loop of its own |
| The loop                                             | think and plan, act, observe and review, repeated until the goal is met or attempts run out, verified throughout; open conversation thinks, reads or writes memory and replies, with no plan or verification; background runs every step but never acts outside CODEX; action runs the whole loop |

### What exists already

| Part of the design                         | What runs today                                                                                              |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Action mode's plan                         | plan-first runs: a plan the harness parses and executes, with a task list ("Planning", below)                |
| Permission checked by the harness          | the action policy and its levels                                                                             |
| A summary keeping the useful part of output | specialists, which answer the orchestrator in place of raw tool output; rolling compaction                   |
| Background work, one device, giving way    | jobs and maintenance                                                                                         |
| The window in front                        | the desktop daemon is told it, for notifications                                                             |
| Mood                                       | one stored record that fades, set by replies, dates and events                                               |

### Order of work

Not started. Each step is a pull request that leaves the app working.

1. The mode as a thing a run has: chosen by the page or by activity, with instructions and memory access for each;
   settings for the idle time and for which signal to go by.
2. The one global conversation, and Global's existing conversations moved under it or into contexts.
3. The log of recent events and the queue of floated things; open conversation bringing up what was floated.
4. Background mode held to not acting: its runs offered no call that changes another app or sends anything out, and
   every call that changes what is inside CODEX.
5. Background review of memory: pruning, merging, linking and adding. A write is made by itself only at the
   `background` level; the rest wait, and one pass's proposals are floated together as one review.
6. Research reading long term memory under the user's permissions.
7. The loop's goal, verification and attempts in action mode, on top of plan-first runs; then in the other modes.
   With it, the order for gathering information in Think's instructions (plan-first runs already have the
   question to the user); background questions are floated instead.
8. Moods as attributes of entities, and the shown mood compounded from them.

### Open questions

None. M1 to M7 were decided 2026-11-30 and are in the architecture.

## Fold in SmartHarness

Decided by the owner on 2026-11-30, with the loop moving into CODEX's harness. CODEX's design stays the reference:
SmartHarness brings only what adds to it, each part ported into a CODEX feature on the entries store, with tests. Today
the [SmartHarness engine](../architecture/the-smartharness-engine.md) borrows only its task tree.

### What comes across

| Step | What                                                                                                                                                             | Where it lands                                      |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| 1    | The eval bench and the recall benchmark: fixed task sets scored without a model, repeated runs, one run compared with another, recall scored against known answers | CODEX's own loop and recall; covers D15             |
| 2    | Checks that use no model: a cited URL, version or date found in no evidence, a claimed change no tool made, listed items left out                                  | the loop's verification                             |
| 3    | Check a step's result against what it was to deliver, revise once, and split it into smaller steps when it still fails                                            | the loop's Observe and review                       |
| 4    | Narrow steps for a small local model: one goal a call (decide, gather, write, check, revise), the choice held by a grammar                                        | an option of the loop, chosen by the engine         |
| 5    | Splitting in code: a request over "every" or "each" of what a tool listed becomes one step a group, joined without the model                                     | the loop's Think and plan                           |
| 6    | The prompt rules its evals proved, such as working arithmetic out step by step and searching when a request names outside facts                                   | `prompts.json`                                      |
| 7    | Checks on researched facts, with staleness and confidence: a fact stating what its source lacks is dropped, sources expire, stale ones are researched again      | research, as attributes of the entries it writes    |
| 8    | Comparing two at a time with a fixed verdict (same, contradicts, different), the contradicted one set aside                                                       | background review of memory (the modes' step 5)     |
| 9    | Fitting a call's input by the model's own token count, the largest earlier results condensed first                                                                | the engines' fitting                                |
| 10   | The machine probe: folders, mounts, installed programs and services, read with no model                                                                            | entries marked as probed                            |
| 11   | The SmartHarness engine plugin, the package and the `node-llama-cpp` stub removed                                                                                | after steps 2 to 5                                  |

Steps 2 to 5 are built with the loop (step 7 of "Modes and the loop"). The evals measure CODEX and never decide its
design: the two were split on 2026-11-24 because eval scores on a small model and usefulness to the owner kept
holding each other back.

### What stays behind

| SmartHarness                                                         | Why                                                                          |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| The knowledge store: topics, facts, memory stores, episodes, its graph | long term memory is the entries; a store of web facts is not what it is for  |
| The task tree as the planner                                         | one loop, CODEX's; steps 3 to 5 carry its ideas                              |
| Agents as Markdown files                                             | specialists, one a plugin                                                    |
| `CODEX.md`, `AGENTS.md` and skill folders                           | `guidance` entries                                                           |
| The `answer`, `draft` and `execute` modes and `confirm_actions`  | the modes and the action policy                                              |
| Loading a model file, auto size, a separate background model         | engines are plugins over an endpoint                                         |
| Slash commands, resuming a run after a crash, the file and test tools | left out for now                                                             |

## Left from the merge plan

What [the merge plan](../decisions/merge-with-x-context.md)'s order of work left undone.

| What                                                                                                                              | Status      |
| --------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| A measured comparison of specialists against one flat tool list on a real local model, with the X-Fitness, X-Budget and X-Media-Tracker servers | not started |
| Previewing a feed's items without following it                                                                                    | not started |
| Recording assistant jobs so they can be replayed and scored; nothing records jobs yet (the bench comes with step 1 of "Fold in SmartHarness") | not started |

## Background runs: from the first assistant chat

Three ideas from the first design chat that the merged store does not have yet (2026-11-30, [first assistant chat review](../done/research-first-assistant-chat.md)). They build on the jobs runner (doc 1, "Jobs and background runs"). Item 2 is built; 1 and 3 are not started.

1. **Runs woken by a change:** a job schedule of kind `on_change`. A change reported in the job's context (by a collector, or in the index's `changed` table) makes the job due after a short debounce, under the same daily caps and the same `only_when_changed` mark. **Validation:** a change to an item in a watched context starts one run within the debounce, not at the next half-hour slot; a burst of changes starts one run; the caps still hold.
2. **Summary of dropped turns (built 2026-11-30, as rolling compaction; doc 1, "Rolling compaction"):** before whole turns are dropped from a conversation that does not fit, fold them into a running summary kept with the conversation. Rebuild the summary only when more turns drop, and show it as a notice like the other shortenings. Job conversations come first, since they grow run after run. **Validation:** on a long job conversation, the answer still uses a fact that appears only in dropped turns, and the token cost per run stays flat.
3. **Triage engine (measure first):** an optional small engine that answers a grammar-forced yes or no ("does this change need a run?") before a background run starts. Build it only if run records show many runs after a changed mark that ended with nothing applied or proposed. **Validation:** the share of empty runs falls, and no run the user later approves is skipped.

## Planning

Found 2026-11-28 from two planning tests in conversations with inkling-2-mini (the Trilium note to X-Tasks request,
asked once plainly and once with draft planning rules in the message). Asked plainly, the model's whole thinking was
"Answer plainly", it named a wrong tool mid-answer, it looped by re-reading instead of once per task, and its
answer stopped mid-sentence. Given the rules, it kept to the step lines and used only offered tools, but its
duplicate check fed nothing and its `runs` fields disagreed with its briefs. Two runs, one request: weak evidence.

### Prompt changes (not built)

1. **Brevity covers answers, not plans.** The identity line "Answer plainly and briefly" (`conversation.identity` in `prompts/prompts.json`) is
   echoed in the model's thinking as a reason not to plan. Proposed: "Answer plainly in Markdown. Keep answers brief,
   but when a request needs several steps, plan them fully before acting."
2. **"Add it to contexts" said once.** Every read-only source app's `ask_` description ends with "ask ask_contexts to
   add what it reports to contexts" (`collector_description` in `specialists.ts`), and `sources.connected_with_specialists` says it again,
   so it reads as the default next step. Say it once, as an option for when the user wants to keep what was found.
3. **Planning rules as their own block**, offered only to a run with more than one `ask_` tool: one line per step
   (tool, action, inputs from earlier steps, named output, read or change, once or for each item, what it waits for),
   then STOP, ASK USER and DONE WHEN lines. Rules: only offered tools, and a step no offered tool can do goes under
   ASK USER and ends the plan; each brief carries every value it needs; "for each item" is the only loop, never a
   re-read; a read that needs only the request starts at once; changes to one app batch when its tool takes a list;
   a step that filters by an earlier output names it in its inputs; DONE WHEN is a check, not a recap. Draft text is
   in the 2026-11-28 conversations.
4. **One copy of the `ask_` rule.** `conversation.with_specialists` and `plugins.asks` both explain `ask_` tools;
   drop the second when the first is present.

**How to test:** put 1 and 3 behind a setting each and run the same requests several rounds per combination, with
requests of different shapes (one step, parallel reads, a loop over items, a step that must ask the user). Measure
how much of the instructions each part takes, since the 4B model's window is 6,144 tokens.

### Plan schema and a fresh window (built behind Plan first)

A plan the harness parses into calls, so the harness rather than the model drives specialist calls, loops over items
and parallel steps, every model call starts with a fresh window, and the task list (`task_list.ts`) becomes its
rendering. Design in [Plans](../architecture/plans.md); it supersedes prompt change 3's step lines, whose rules become
the planner's instructions for `set_plan`. In order:

1. ~~Parser and checker~~ (built 2026-11-28: `check_plan`, `plan_waves`, `step_tokens` and `shape_schema` in
   `conversations/plan.ts`, with tests built from the two planning tests' plans and the insurance example).
2. ~~Fresh-call builders~~ (built 2026-11-30 in `conversations/plan_run.ts`; tests hold each call to what the
   [Plans](../architecture/plans.md) table gives it: the brief alone, a think step's values, the answer's findings).
3. ~~Measure the planner alone~~ (done 2026-11-30, [planner measurement](../done/research-planner-measurement.md)):
   Bonsai 9B kept 6 / 24 plans at once and 17 after repair, Inkling-2-Mini 12 and 20, every kept plan of the right
   shape but Inkling's no_mail. The five fixes it named are built (`mend_plan`, yes/no words, the planner's
   instructions): Bonsai then kept 15 / 24 at once and 22 after repair, 2 refused. A step with no `gives` and
   `"agent": "think"` are mended too since (2026-11-30); not measured again yet.
4. ~~Executor~~ (built 2026-11-30: `for_each`, `when`, `compute`, `stop_if_empty`, `on_fail`, questions that pause the
   plan, later plans; [Plans](../architecture/plans.md)). Built since (2026-11-30): steps of one wave at once on an engine that
   allows it, a waiting plan kept across restarts, `waiting` and `failed` in the task list, values cut to fit a call.
   Built since: a call's fixed part counted in its size, a record of each plan run kept with the reply; direct `call`
   steps dropped, since every app is reached through its specialist.
5. **Plan-first runs behind a setting** (built 2026-11-30, **Plan first**, on by default). Left: compare it with the
   orchestrator loop on the same requests, live, on Inkling-2-Mini and a small model.

## Reactive assistant

### Status

All landed and unit-tested with fake models/servers only. **Never tried live:** a real mailbox, a real IMAP server, the real model drafting a reply, or the Inbox in the Electron window (typechecked only). The first live run may show differences.

- Durable `events`/`actions` queues; scheduler with reactive before maintenance; handler registry, `notify`, `post_event`/`events`/`actions`/`resolve_action`.
- Maildir connector + parser; triage (header heuristics, then one schema-constrained call).
- Inbox page, tray entry, desktop notification.
- Trust taint (external runs can't act, write, test, call MCP, fetch pages or read files).
- Events as task trees: `email.draft`, `user.request`.
- IMAP connector (read-only, password from a command; fake-server tests only).
- `queue_request` daemon method (window may call it; no button yet).
- Mail outcomes, sender rules checked before the triage model, ignore-rule proposals, lexical draft checks (2026-11-07; see "Self-improving domains" steps 1 and 3).

Today: mail arrives → automatic mail dropped without the model → rest summarised and ranked → mail awaiting reply gets a drafted reply → all land in the Inbox to read, mark done or dismiss. Nothing is sent; no event run changes anything.

### Remaining work (in order)

1. **Look at it running:** real window + Maildir/IMAP account + real model; check Inbox layout, notification, tray, draft quality and length. Cheapest way to find what tests can't.
2. **Request box in the Inbox:** input for `queue_request` and a way to show a result beside its request.
3. **Act with approval:** an approved `draft`/`result` action can carry out a change (send reply via a user-named mail command, file an item, write a note). Approval names the exact change; the executing step runs with `user` trust and only that tool. File changes are staged as a diff and the old file is backed up before applying (doc 2, "Verified self-authored skills", Staged, not written).
4. **Learned rules:** ~~record approvals/rejections per event class and sender; skip triage for always-ignored senders~~ (built for mail: `mail_outcomes`, `mail_sender_rules`, ignore-rule proposals after repeated dismissals; doc 1, "Reactive assistant"); promote reliable classes up the ladder.
5. **Entities and commitments:** structured facts in the world model (see Core structure ideas, item 3), filled from mail and user requests, with lifecycle and an overdue sweep as a rule.
6. **Goal-driven idle jobs:** replace the fixed research/index/learn/consolidate chain with jobs chosen by what the store says is stale or upcoming, each with a budget.
7. **More sources:** calendar and a file watcher first (they feed commitments and meeting pre-research).
8. **Upkeep:** prune finished events and old actions; mail settings page; coalesce a large mailbox backlog instead of one message per pass; clean up resumable checkpoints left by stopped event runs.

### Known limits

- One model/lock: events are handled serially; a draft run holds the model for the whole tree, so a foreground request waits until the next stop check, and the event is retried from the start.
- A 6,144-token window can't hold a long thread; only one message body (≤4,000 chars) is used.
- Triage/drafting rely on a small model; the taint limits a fooled model to a wrong summary or poor draft that the user reads first.
- IMAP: one folder per account, new-mail check at most every 2 min, TLS on the given port only (no STARTTLS).
- ~~`write_file` can rewrite Codex's own instructions~~ Closed (2026-11-07): `writeFile` (`core/tools.ts`) refuses paths inside `.codex/`, files named `CODEX.md` or `AGENTS.md`, and anything under `configDirectory()`, with a test for each (doc 1, "Shared machinery", Tools). `/init` writes through the harness, not the tool, so it is unaffected. Cost: the user edits those files by hand.
- Possible tool-call injection, unconfirmed: `textToolCalls` (`core/toolStage.ts`) runs `<tool_call>` text in the model's reply as real calls to known tools, so a user run whose model copies a fetched page containing that text could call a tool the page chose. Event runs are already blocked by the trust taint. Test: a fake page with an embedded `write_file` call, read in a user run; if it fires, accept text calls only before any untrusted text is echoed, or only when the reply is nothing but calls.

## Mascot

Built: see doc 1, "Mascot emotions". Still open:

1. Try other placements (top bar, an empty workbench, the answer area) once the sidebar one has been lived with.
2. Map more states to moods (clarification waiting, background research, unreachable daemon, cancelling, waking): see doc 2, "Mascot: more moods".
3. Mood from content: one enum-schema call at the end of a run or on an event (doc 2, "Mascot: more moods"). Check by hand on a sample of runs that the mood fits the reply, and time the extra call. Compare with the no-call alternative there (mood computed from drive levels and recent outcomes) once drives exist.

## Persona and conversation (open for debate)

Doc 2, "How should it talk to the user?". Nothing decided; settle the open points there before building.

1. **Decide:** which stages get a persona, whether mood may tint its tone, and how many conversation turns a request sees.
2. **Persona eval:** run `evals/tasks.json` with and without a short persona on the final-answer stage over repeated rounds; keep it only if the pass rate holds, and rate tone by hand.
3. **Follow-up eval:** add two- and three-turn tasks whose later turns need the earlier ones, and measure them with turns carried forward against standalone runs.

## Speech output

1. Browser-only Kokoro (`kokoro-js`) demo feeding `speakVisemes`.
2. Optional Chatterbox server backend for machines with ≥ ~8 GB VRAM.
3. First re-verify licences, versions and memory figures (the research was written from memory).

## Self-improving domains: mail slice first

Design and rationale in doc 2 ("Self-improving domains"). Build one domain end to end before generalising; mail first, because connectors, triage, drafting and the Inbox's approve/reject signal already exist. Shares work with Core structure ideas item 3 (mail pack) and Reactive assistant items 4 and 6.

Status (2026-11-07): steps 1 and 3 built (doc 1, "Reactive assistant": `mail_outcomes`, `mail_sender_rules`, draft checks, rule proposals); unit-tested only, never run on real mail.

1. ~~**Record outcomes:** store each mail event's triage class and draft beside what the user then did (approved, rejected, edited and sent, ignored). This is the success signal and the past-case set.~~ Built. Remains: edits are not captured (`edited_draft`/`edit_distance` stay null until the window can return an edited draft, which needs Reactive assistant item 3); the window's only answers are Done and Dismiss, and Dismiss may mean "seen, not useful" as well as "should not have been shown", so agreement is a noisy signal until a clearer choice exists.
2. **Mail memory scope:** memories and lessons tagged with the domain, recalled for mail runs beside the shared store.
3. ~~**Mail validators:** non-LLM checks for drafts (recipient and subject match the thread, no date or name absent from the thread) and for triage (class consistent with the learned sender rules).~~ Built (`core/mailChecks.ts`). Triage consistency is a replay count (`rule_conflicts`) rather than a live check, since a matching rule now decides before the model. Remains: measure the draft checks' false-positive rate on real drafts; a user-facing rules page (rules are edited over the socket or in SQLite today); a general rule engine only if the rules move the agreement number.
4. **Reflection job:** reads recent rejected or heavily edited outcomes and proposes one change (rule, instruction line, memory, validator).
5. **Replay gate:** test the proposed change on the stored mail cases against the current setup; keep only if better and nothing that passed breaks, otherwise send to the Inbox. Keep a log of kept changes with score and origin, and a way to roll one back.
6. **Scheduler:** add goal-driven jobs and a per-domain budget beside the reactive and maintenance classes in `core/scheduler.ts`.

**Validation:** over a few weeks of real mail, track triage agreement with the user's actions and draft edit distance, before and after kept changes. The agreement number is `summary.agreement` from the daemon call `{"method": "mail_outcomes", "params": {"since": <epoch seconds>}}`, or in SQLite: `SELECT mail_class, SUM(resolution IN ('approved','done')) AS kept, SUM(resolution = 'rejected') AS dismissed FROM mail_outcomes WHERE mail_class != 'ignore' AND triaged_at >= <epoch seconds> GROUP BY mail_class` (agreement = kept / (kept + dismissed)). Mail triage ignored has no user answer, so it is not in the number. Check that a deliberately wrong change is rejected by the replay gate. If mail improves, generalise the shape to calendar and tasks; if it doesn't, find out whether the signal, the reflection or the gate is at fault before adding domains.

## Projects

Design in doc 2 ("Projects above domains"). After the mail slice's outcome recording and scheduler steps, which projects reuse.

1. **Records:** `projects` (goal, metric, status) and project tasks (prompt, deliverable, `depends_on`, due date, status, result), linked to topics, facts and entities by graph edges; created by hand from the interfaces or CLI.
2. **Refuse goals as tasks:** a task needs a checkable deliverable; one without is kept as a goal.
3. **Scheduler:** ready project tasks (dependencies done) become goal-driven jobs; working one is one task-tree run whose result is stored on the task.
4. **Project memory scope:** move the `project` memory store from folder keys to project keys, folder as one optional link.
5. **Model-proposed tasks:** the model suggests a few next tasks into the Inbox; the user accepts, edits or rejects; record those decisions as the project's signal.

**Validation:** first project: fitness, mostly research tasks. Check that ready tasks get worked in idle time without blocking foreground runs, that results are recalled in later project tasks, and the share of proposed tasks the user accepts.
