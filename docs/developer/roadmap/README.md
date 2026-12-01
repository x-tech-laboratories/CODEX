# Roadmap

What is still to build, in the order the owner set on 2026-12-01: the planner and working memory, then the tree at
work, then the modes, then the fold-in of SmartHarness. What is built is in [the architecture](../architecture/README.md),
what was decided in [the decisions](../decisions/README.md), and what is not decided in
[the open questions](../open-questions/README.md). Each step is a pull request that leaves the app working; when one
lands, its row leaves this page and its architecture page says what was built.

## 1. The planner and working memory

Decided 2026-11-30 after a 4B model's plan, written in one go, was refused twice ([Plans](../architecture/plans.md)).
Not started. The order below is proposed, not the owner's.

| Step | What                                                                                                                                                          |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Working memory as state the harness holds for a conversation: a task tree, notes and decisions, changed by atomic calls (add, change, remove, set a status or a note), each answering with the updated state |
| 2    | That state put into every call of the main model as the same block, in place of the task list                                                                 |
| 3    | The plan built on it a step at a time until the model is satisfied, checked on each change, then executed from the tree by the executor that exists           |
| 4    | Guidance from the harness at specific steps, each one question over the state, such as "does this need a tool call from your set? If so, add it"             |
| 5    | A specialist's own space in the tree: it sees the step it was given, the steps above it and what is beneath, and changes only that                            |
| 6    | The working memory page: the full tree, always, with everything that is happening, live                                                                       |
| 7    | Splitting: a step the model cannot do is broken into smaller steps beneath it, and the harness drops a level and works on those                               |
| 8    | Chunking: work reviewed and written in parts, so one instruction runs over each part when the whole is too big for the window                                |
| 9    | The selector at the top, from [the owner's sketch](../open-questions/ideas/behaviour-tree.md): refuse or ask one question; resume what waits; answer a simple request in one turn; otherwise the long run with budgets, a gate on risky changes, and verify or plan again |

**Before starting:** three rows of [the open questions](../open-questions/README.md) shape this track: what the main model
sees of a specialist's space, where the working memory page comes in the order, and how long a background change can
be undone.

**How to measure:** the messy-tree eval (`evals/messy_tree/`) before and after each step, on Qwen 4B at 12,288 tokens
and on Inkling-2-Mini: items in the right place, calls made, tokens read and written.

## 2. Long term memory

Steps 1 to 6 are built ([Long term memory](../architecture/long-term-memory.md)).

| Step | What                                                                                                                         | Status                |
| ---- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| 7    | The tree at work: recall that walks the tree in code and walk calls for the model; an unfiled tray; checks on the tree's shape; background work that files and narrows by itself, with an undo; a background pass reviewed as one list; one table of nodes in place of the per-type pages | not started           |
| 8    | `blueprint` as entries, no longer items                                                                                    | not started           |
| 9    | `interest` as entries                                                                                                      | not started           |
| 10   | `job` as entries, then event triggers                                                                                      | not started           |
| 11   | Conversation summaries: one for each action conversation, one for each sitting of the global conversation                                                         | not started           |
| 12   | Background questions that fill memory from items no entry references                                                         | not started           |
| 13   | The fixed `user` and `codex` entries and the standing knowledge at the start of every run                                 | not started           |
| 14   | Each architecture page rewritten around its entry type as its step lands; README and `AGENTS.md` brought in line           | with each step        |
| 7    | Checks on researched facts, with staleness and confidence: a fact stating what its source lacks is dropped, sources expire, stale ones are researched again      | research, as attributes of the entries it writes    |
| 8    | Comparing two at a time with a fixed verdict (same, contradicts, different), the contradicted one set aside                                                       | background review of memory (the modes' step 5)     |
| 9    | Fitting a call's input by the model's own token count, the largest earlier results condensed first                                                                | the engines' fitting                                |
| 10   | The machine probe: folders, mounts, installed programs and services, read with no model                                                                            | entries marked as probed                            |
| 11   | The SmartHarness engine plugin, the package and the `node-llama-cpp` stub removed                                                                                | after steps 2 to 5                                  |

### Step 7: the tree at work

What the owner described with the tree and left for after it:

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

## 3. Modes and the loop

Decided 2026-11-30 ([Modes and the loop](../architecture/modes.md)); not started.

1. The mode as a thing a run has: chosen by the user with a toggle in the page, or by activity, with instructions and memory access for each;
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

**What exists already:**

| Part of the design                         | What runs today                                                                                              |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Action mode's plan                         | plan-first runs: a plan the harness parses and executes, with a task list ([Plans](../architecture/plans.md))                |
| Permission checked by the harness          | the action policy and its levels                                                                             |
| A summary keeping the useful part of output | specialists, which answer the orchestrator in place of raw tool output; rolling compaction                   |
| Background work, one device, giving way    | jobs and maintenance                                                                                         |
| The window in front                        | the desktop daemon is told it, for notifications                                                             |
| Mood                                       | one stored record that fades, set by replies, dates and events                                               |

## 4. Fold in SmartHarness

Decided 2026-11-30, with the loop moving into CODEX's harness. CODEX's design stays the reference: SmartHarness brings
only what adds to it, each part ported into a CODEX feature, with tests. Until step 11 the
[SmartHarness engine](../architecture/the-smartharness-engine.md) still borrows its task tree.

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

## 5. Smaller items

In no order; each can be taken alone.

| What                                                                                                                              | From                              |
| --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| A measured comparison of specialists against one flat tool list on a real local model, with the X-Fitness, X-Budget and X-Media-Tracker servers | the merge plan                    |
| Previewing a feed's items without following it                                                                                    | the merge plan                    |
| Recording assistant jobs so they can be replayed and scored; nothing records jobs yet (the bench comes with step 1 of "Fold in SmartHarness") | the merge plan                    |
| Runs woken by a change: a job schedule of kind `on_change`, due a short while after a change in the node it watches, under the same daily caps | the first assistant design chat |
| A triage engine, only if run records show many empty runs: a small model answering yes or no to "does this change need a run?" before a background run starts | the first assistant design chat |
| "Answer plainly and briefly" in the identity line is echoed by small models as a reason not to plan; say that brevity covers answers, not plans | the planning tests of 2026-11-28 |
| The harness flowchart redrawn where pull request #140 changed it: the specialists offered, how a run ends, where a call goes, approvals and the mood | the fixes of 2026-11-30 |
| The four drawings on the [architecture reference](../architecture/overview.md) redrawn for the tree of nodes                      | the documentation review          |
| The architecture pages' remaining mentions of "doc 1" and "doc 4" replaced by links                                               | the documentation review          |
| A Claude-subscription engine through its command-line client                                                                      | the merge plan                    |
| Tools the engine writes: a script saved by proposal, read by the user before its first use, run in a sandbox where it can call only CODEX's tools | the merge plan |
| MCP servers that ask for OAuth, and their prompts and resources; today only tools, with a bearer token at most                    | the merge plan                    |
| Drives: levels that drift and move with events, and start a job when they cross a threshold                                       | the merge plan                    |

## 6. To measure on a real model

Most of what is built has run only against a scripted engine in tests. Runs with Inkling-2-Mini and Qwen 4B on
2026-11-30 showed tool calls, specialists, moods and plans working end to end and led to the fixes of that day. Still
not measured:

| What                                                                                                             | How                                                   |
| ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| The messy-tree eval after the fixes of 2026-11-30                                                                | `evals/messy_tree/run.ts` on Qwen 4B and Inkling    |
| Whether recall brings in the right entries (D15)                                                                 | a recorded set of questions with the entries each should bring in |
| Plan-first runs against the direct loop on the same requests                                                     | the same requests, live, both ways                    |
| How a model keeps to a background job's instruction with nobody to ask, and the rounds and tokens real jobs need | a few real jobs, their run records                    |
| How well a model proposes entities and links                                                                     | a sample of proposals read by hand                    |
| Writing, amending and following a blueprint                                                                      | one taught workflow, run twice                        |
| Researching an interest, and keeping personal details out of a proposed topic                                    | one accepted interest                                 |
| A real MCP server's tools through a specialist                                                                   | the X-Fitness, X-Budget and X-Media-Tracker servers   |
| Any hosted model                                                                                                 | one conversation each way, with the hosted log read   |
| Search's meaning rule on a larger set, and the embedder's query prefix                                           | a labelled set of queries                             |

## 7. Known limits

Limits of what is built, carried from the list kept with the merge plan (2026-11-27) where they still apply. They have
not each been checked again since the tree of nodes.

- A job the engine asked for and the user approved is recorded as made by the user.
- A background run applies only `background`-level changes and proposes the rest; a `restricted` change is refused,
  not proposed.
- "Every so many" schedules count from the last run or check, and times of day are in the local time of the device
  that runs jobs.
- The server sends no notifications; only the desktop daemon does.
- The device that does background work is named in a synced setting; two devices starting at once with none chosen can
  each name itself before they sync, and both may work until then.
- Every device keeps its own search index and embeds with its own embedder.
- A pass after a write reads up to 50 items' text from their apps outside any budget, so search finds a change at once.
- The digest is written at the first look of a day that finds something to say; it is not held for a time of day.
- Likely duplicate entities are found by a shared name only.
- A connection's kinds are read when its tools are listed, not on each refresh.
- A local MCP server added before 2026-11-27 recorded no device, and starts nowhere until the user moves it to one.
- Undo covers nodes: an item row a change made stays, as items always do.
- Blueprint recall by words uses an English stop list, so a blueprint in another language matches by meaning only.
- A date's mood is read in the local time of the device answering.
- A research run's tools are the Web plugin's alone.
- Devices must be updated together: one still on an older shape of the store can sync deletions the others do not expect.
