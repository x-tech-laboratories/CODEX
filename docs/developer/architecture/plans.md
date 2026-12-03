# Plans

[How CODEX is put together](README.md) › [The assistant](assistant.md)

A plan is a list of steps the model writes and the harness runs: the harness checks it, makes every call, holds every
value, loops over items and shows the steps as the tasks in working memory. One-shot planning (`plan_engine`, under
**Plan first**) was built 2026-11-28 to 2026-11-30. The [step-at-a-time working-memory harness](#step-at-a-time-working-memory-harness)
(`harness_mode: "step"`) and [working memory](#working-memory) were built 2026-12-01 to 2026-12-03, selectable via the
synced `harness_mode` setting (`"step" | "plan" | "direct"`).

**Code:** `src/shared/conversations/harness.ts` (step-at-a-time harness engine, `tree_read`, direct-tool `map_items`),
`harness_verify.ts` (deterministic selector, verifier, compact view), `harness_templates.ts` (phased task-tree
templates), `working_memory.ts` (task tree, notes, facts, persisted datasets/cursors), `plan.ts` / `plan_run.ts` /
`plan_state.ts` (one-shot planner), and prompts under `harness` and `plan` in `src/shared/prompts/prompts.json`.

## How a plan-first run goes

A plan-first reply first asks the engine for a plan of steps, then carries each step out with a fresh, narrow model
call, and answers last from what the steps found.

**When it applies:** with the synced setting `plan_first` on (on unless false; Settings → Assistant → Engine → **Plan
first**), a conversation's reply that is neither a background job's, isolated, kept to named tools, nor running on
`codex.smartharness` (which runs its own task-tree planner) runs through `plan_engine` (`conversations/plan_run.ts`).

- `plan_engine` wraps the engine the settings name and makes every model call a fresh call of it.
- `drive` records and streams its events as it does any engine's.
- Every specialist call still goes through the run's tools and the action policy.

![How a plan-first run goes](../diagrams/architecture/plans-1.png)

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
| `agent`    | calls its `ask_` tool with the brief alone (`plan_step`: no user's message pinned, no working memory for the specialist) and the step's shape as the JSON to end its answer with. The last JSON object in the answer is read into the shape (`conform`), or, failing that, read out of it by a fresh call |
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

- An engine may say how many tokens its model reads (`window_tokens`); direct engines give their window size.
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

**Working memory.** The plan's steps are written as the tasks in working memory (`set_working_tasks`, each step keeping its id while its text stays in place), so the pane and the Working memory page show them as `doing` while they run, `waiting` for the question asked, `done`,
`failed` with why in the note, and `skipped` for a step whose condition did not hold or that the plan ended before.

**Record.** The reply keeps a record of each plan it ran (`plan` on the message, `PlanRecord` in `model.ts`), sent by
the plan engine as `plan` events and kept by `drive`.

- Why each plan was made: the user's message, a replan, a later plan, or a plan carried on after the user's answer.
- What the checker mended in it.
- Each step's kind, specialist, text, status, note, and start and end times.

It holds the steps' own words, never the values they found. A reply written without a plan has none.

**No direct calls.** A plan has no `call` steps: every app and part of CODEX is reached through its specialist, and a
step written as a `call` is refused as a step of no known kind.

## Why this shape

The orchestrator used to plan in its head and keep a flat task list of steps in prose. Two planning tests with
inkling-2-mini on 2026-11-28 showed what prose plans get wrong: a tool named wrongly mid-plan, a loop written as a
re-read, a duplicate check whose result fed nothing, and "once" or "for each" fields that disagreed with the briefs.

- **JSON, as the arguments of a `set_plan` tool.** Native tool calls already work on these models (93 of 93 calls native, [tool-calling review](../done/research-tool-calling-and-delegation-review.md), F1), and grammar-constrained decoding can force the shape. A DSL or pseudocode would need its own parser and grammar, in a language the model has never seen. The pane and the answer may still show a plan as one line per step.
- **A flat list of steps with ids.** Nesting comes only from `for_each` over one step and from `plan` steps, so a small model never writes a tree.
- **Typed outputs.** Each step declares what it gives. Without them the harness cannot check a reference, loop over a list or test a condition; the outside example reviewed on 2026-11-28 read `s1.premium` in its prose and `s1.monthly_premium` in its condition, and nothing could say which was right.
- **The harness owns retries, order and read-or-change.** The model never chooses attempt counts, never declares whether a step changes something (the tool's own `changes` flag says, as for the action policy), and order follows from the references.
- **Every model call starts fresh, and the harness holds the state** (below).

## A fresh window for every call

Outside a plan a specialist already starts fresh (its instructions, one user turn holding the user's message and the brief, and its own tools; `specialist_request` in `specialists.ts`), but the orchestrator carries everything: identity, the open context's listings, sources, recalled blueprints, mood, the open task list, every earlier user message and answer (`screened_turns` in `run.ts`), and every `ask_` result as the run goes. That one crowded context is where the planning happens. Under a plan no call carries another's work: each is built afresh from only what it needs, step outputs are kept by the harness, and a reference is how a value reaches a call.

| Call | Gets | Never gets |
| --- | --- | --- |
| Planner | The user's message, the last few answers clipped short, the specialists' labels with one line each, recalled blueprints, Global's notes, and an open plan with each step's status | Tool results, item content, tools' full schemas |
| `agent` step | The specialist's instructions and tools, and its brief with the references filled in | The user's message, other steps' outputs it does not read, the task list |
| `think` step | Its instruction, the values it reads and the shape to answer in | Tools, the conversation, the context's listings |
| `compute` step | No model runs | — |
| `answer` step | The user's message, the values it reads, one line per step saying done, skipped or failed and why, identity and mood | Outputs it does not read |
| Replan | The goal, the plan with statuses and short notes, the failure | What the outputs hold |

What follows from it:

- **Plan every turn.** The planner takes the place of the orchestrator's first round, so a plan of one `answer` step costs what a direct reply costs now, and a lookup is three small calls (planner, `agent`, `answer`) instead of two growing ones. Plans of one or two steps are the common case; nothing has to decide whether to plan.
- **A brief carries no user message.** Decided 2026-11-28: a specialist in a plan sees its brief alone, so the brief must hold every name, id and date it needs, and the checker can see whether it does. The planner may still pass the user's own words on with `{{request}}`; the harness never adds them. This ends the repeated text of finding F7 ([tool-calling review](../done/research-tool-calling-and-delegation-review.md)). The orchestrator loop, kept as the fallback, still pins the user's message for its specialists.
- **The plan is fixed before outside data is read.** The planner sees the user's words, CODEX's own text and the earlier answers, never a specialist's result; a result reaches only the steps that read it, and a replan sees statuses and failures, not content. That is an earlier recommendation ("fix the plan before untrusted mail is read") by construction, and lets taint be worked out per call from the values it was given instead of for the whole run from its first untrusted read.
- **Each call fits by construction.** The checker sizes every step's call before values go in (`step_tokens`, the planner's budget), and the executor sizes it again with them; a step whose values would not fit runs `for_each` over pages instead, so no call is cut down after the fact.
- **The plan's record keeps pointers, not content.** CODEX never keeps an item's content as its own, so the plan kept with the conversation holds ids, numbers, dates, statuses and short notes; text read from items lives in memory for the run only, and a reply that resumes later runs again the reads whose text it needs.
- **Specialists in a plan keep no working memory.** `for_each` does the paging a specialist's working memory does (#73), and each step is one bounded action. The orchestrator loop and the specialists' task lists stay as the fallback when a plan is refused twice.

## The schema

Each step has an `id` (letters, digits and `_`, unique in the plan) and exactly one of these keys:

| Key | What the harness does |
| --- | --- |
| `agent` | Calls the specialist with that label (`car` for `ask_car`) with `task`, its references filled in. A label not offered is an error. |
| `think` | Makes one model call with a fresh window: the instruction and only the values named in `from` or referenced in it. For extracting, comparing or judging text already in hand; no tools. |
| `compute` | Works out a value in code with no model (below). |
| `ask_user` | Asks the user the question, pauses the plan, and gives `{ "answer": "text" }`, read as `step.answer`. |
| `plan` | When reached, plans the rest of a goal from the values in `from` and puts the new steps in its place (lazy planning). The last step of a plan. |
| `answer` | Writes the reply to the user from the values in `from`. The last step of a plan. |

Any step may also carry:

- `gives`: the output's shape, written as an example (below). Needed by `agent`, `think` and `compute`; the other kinds take none.
- `from`: values the step reads that are not referenced in its text, such as the inputs of a `think` or `answer`.
- `depends_on`: optional ids to wait for. The harness adds every step a step references and rejects a dependency on itself or a later step; `depends_on` is needed only for order with no data between, such as one change that must follow another.
- `for_each`: a reference to a list. The step runs once per item, with `{{item.field}}` for the item's values; its output is the list of each run's output.
- `parallel`: at most this many runs of a `for_each` at once. Defaults: reads 4, changes 1.
- `when`: a condition (below). When it is false the step is skipped.
- `stop_if_empty`: a field of the step's own output; when it is empty, the plan stops there and the answer says why.
- `on_fail`: `stop` (the default), `skip`, `ask_user` or `replan`.

**Output shapes.** `gives` is an object whose values are `text`, `number`, `date`, `yes/no`, or a one-item list such as `[{ "id": "text", "title": "text" }]` for a list of that shape. The harness turns it into a JSON Schema and has a specialist or `think` step give its final answer in that shape, through structured output where the engine has it and a checked parse with one repair turn where it does not. Values from a specialist stay outside data: a value filled into a later brief goes inside the untrusted fence.

**References.** `{{step.field}}` or `{{step.field.sub}}` inside `task`, `think`, `ask_user`, `plan` and `answer`; `{{item.field}}` inside a `for_each` step; `{{request}}` for the user's message. Inside `from`, `for_each`, `when` and a computation's arguments a reference is written bare (`s1.monthly_premium`); a bare step id reads its whole output. A reference may name only an earlier step, so the list's order is always one the steps can run in and a plan can hold no cycle. A list is read whole or gone through with `for_each`, never by a field inside it.

**Batch or per item.** A `for_each` step runs per item. A step whose text references the whole list (`{{found.tasks}}`) runs once with the list, so a plan cannot say "for each" while its brief sends the batch.

**Conditions.** `when` is `{ "field": <reference>, "op": <op>, "value": <value> }`, or `{ "all": [...] }` or `{ "any": [...] }` of them. Ops: `eq`, `ne`, `gt`, `gte`, `lt`, `lte` (numbers and dates), `contains` (text or list), `empty` and `not_empty` (no value). The checker rejects a field that is not a declared output and an op that does not fit its type. A threshold lives only in `when`, never also in the step's prose.

**Skipped and failed steps.** A skipped step counts as finished with no output: a step that depends on it still runs, a reference to its output reads as empty (an empty list, empty text, no number), and a `when` on it sees `empty`. A failed step with `on_fail: skip` is treated the same; with `stop` the plan ends and the answer says what was done, what failed and why; `ask_user` asks how to go on; `replan` hands the plan so far, with the failure, back to the planner once.

**Retries.** Set by the harness by step kind, never by the plan: a tool or specialist call is not repeated unchanged (`give_up_line`); a `think` step whose answer fails its shape gets one repair turn, and may later be sampled several times with a vote (MAKER, [task-decomposition research](../done/research-task-decomposition-harnesses.md)).

**Compute ops.** Arithmetic takes `args`, each a reference or written out: `add`, `subtract`, `multiply` and `divide` two numbers, `round` a number to a number of places, `days_between` two dates (`"2026-12-25"`). List ops name their parts, so a field name is never read as a reference: `count` a `list`; `sum`, `min` and `max` a number `field` over a `list`; `filter` a `list` by `where`, a condition on a field of its items; `difference` the items of a `list` whose `key` matches no item of `other`. The op's result fixes the step's `gives`: one field, a number for arithmetic and counts, a list of the same items for `filter` and `difference`. Arithmetic and comparisons cost no model call and cannot be wrong. Matching by exact field value is brittle for text such as titles; a fuzzy match stays a `think` step.

## Checks before it runs

Built 2026-11-28 (`check_plan` in `conversations/plan.ts`, its words under `plan` in `prompts/prompts.json`). The plan is checked whole before any step runs, and every problem goes back at once in plain words, with one repair turn: ids unique and not `item` or `request`; one kind per step and no field that kind cannot have (so a stray `after` is caught); each `agent` a label offered, the offered ones named; every reference to an earlier step and a field its output declares; `for_each` on a list, and a `for_each` step reading its item (else it is a batch written as a loop); `parallel` only with `for_each`; `when` fields declared, ops fitting their shapes and values fitting the op; a computation's arguments fitting its op and its `gives` fitting its result; `stop_if_empty` on a field the step gives; at most 40 steps; `plan` steps nested at most 3 deep (EffGen's cap, same research); the plan ending with one `answer` or `plan` step and having no other; and, given a budget, each step's call fitting before values go in. It also works out each step's dependencies and its wave, the steps that may run together.

## Order, waiting and working memory

Steps run wave by wave (`plan_waves`). Steps in one wave may run at once on an engine that allows it; with one local model behind one lock they run one after another in any order, so "parallel" means independent, not simultaneous. A change waits for approval as any change does, and its step shows `waiting`; a step that depends on it waits too. The plan's record keeps each step's status and its output's pointers, so a reply that stops short carries on from the open step, as the task list does now.

The tasks in working memory are the plan's rendering: each step a task whose text is its task or instruction and whose note is a short form of its output, with `waiting` and `failed` added to the statuses. The pane and the reminders keep working.

A blueprint can carry a plan whose references include `{{request.<slot>}}`; one `think` step fills the slots from the request, so a known shape runs as a fixed pipeline with no planning. A plan that ran well can be offered as a blueprint.

The code goes in `conversations/plan.ts` beside `working_memory.ts`, since the orchestrator holding the `ask_` tools is CODEX's `run.ts`; SmartHarness's `decompose` is separate. Its prompt text goes in `prompts/prompts.json`.

## Examples

The Trilium note to X-Tasks request from the tests:

```json
{ "steps": [
  { "id": "note", "agent": "trilium", "task": "Read the Trilium note with id 12345. Give its title and full content.",
    "gives": { "title": "text", "content": "text" } },
  { "id": "existing", "agent": "x_tasks", "task": "List every open task with its id and title.",
    "gives": { "tasks": [{ "id": "text", "title": "text" }] } },
  { "id": "found", "think": "List each task in the note that is not already in X-Tasks.",
    "from": ["note.content", "existing.tasks"],
    "gives": { "tasks": [{ "title": "text", "details": "text" }] }, "stop_if_empty": "tasks" },
  { "id": "save", "agent": "x_tasks", "for_each": "found.tasks",
    "task": "Add this task to X-Tasks: {{item.title}}. Details: {{item.details}}", "gives": { "id": "text" } },
  { "id": "reply", "answer": "Say which tasks were added and which were already there.", "from": ["save", "existing.tasks"] }
] }
```

The insurance example reviewed on 2026-11-28, rewritten:

```json
{ "steps": [
  { "id": "s1", "agent": "car", "task": "Give the auto insurance renewal date and monthly premium.",
    "gives": { "renewal_date": "date", "monthly_premium": "number" } },
  { "id": "s2", "agent": "finances", "task": "Give this month's discretionary budget headroom.",
    "gives": { "headroom": "number" } },
  { "id": "s3", "compute": "subtract", "args": ["s2.headroom", "s1.monthly_premium"],
    "when": { "field": "s1.monthly_premium", "op": "gt", "value": 150 }, "gives": { "left": "number" } },
  { "id": "s4", "answer": "Say when the insurance renews and whether action is needed.",
    "from": ["s1.renewal_date", "s1.monthly_premium", "s3.left"] }
] }
```

## What real models showed

- **The planner alone** ([planner measurement](../done/research-planner-measurement.md), 2026-11-28 to 2026-11-30): of
  24 plans each, Bonsai 9B had 6 kept at once and 17 after repair, Inkling-2-Mini 12 and 20. After the five fixes the
  measurement named, Bonsai had 15 kept at once and 22 after repair.
- **In a conversation** (2026-11-30, Qwen 4B at 12,288 tokens, asked to tidy a messy tree): the plan was refused twice
  on the shapes of its `gives`, and the reply fell back to the engine's own loop.

## Step-at-a-time working-memory harness

Built 2026-12-03 (`harness_engine` in `src/shared/conversations/harness.ts`, enabled when `harness_mode` is `"step"`).
Instead of asking a small local model to emit an entire multi-step plan in one JSON document, the harness keeps the
mutable task tree, facts, and datasets in [working memory](#working-memory) and makes one narrow, fresh-context micro-call
at a time.

**How a step-mode run goes:**

1. **Deterministic top-level selector (`fast_route` in `harness_verify.ts`).** Strips any `[CODEX harness notes ...]`
   wrapper (`strip_harness_notes`), then decides in code:
   - Open tasks, waiting proposals, or `"carry on"` → `resume` the step loop directly.
   - Short greeting/thanks with no open tasks → `fast_answer` (1 fresh no-tool call, 0 classifier calls).
   - Everything else → `classify` via one `choose_route` micro-call (`answer`, `ask`, `single`, or `work`), with enum
     validation and immediate stop on capture (`stop_when`).
   - Two deterministic safety promotions keep small models from short-circuiting: personal lookup questions routed to
     `ask` promote to `work` (`should_search_before_asking`), and multi-specialist or conditional-action requests routed
     to `single` promote to `work` (`should_use_work_loop`).
2. **Settled-proposal cleanup & phased templates.** If `settle_awaiting` already resolved waiting proposals before the
   turn runs, the harness closes `waiting` tasks cleanly so write specialists are never re-run against already-applied
   changes. When starting with empty working memory on a recognized multi-phase job (`harness_templates.ts`:
   `tree_reorganization` or `inbox_triage`), the harness seeds an ordered, typed task tree.
3. **Decider loop (`next_action`, up to 16 steps).** Each step runs a fresh single-tool call over `compact_memory_view`
   choosing one atomic action: `add_tasks` (with optional `expect: "read" | "write" | "map"` and `parent_id` for
   splitting), `run_agent`, `map_items`, `ask_user`, or `finish`.
   - **Loop guards:** Nudges once if `finish` is called with zero steps run, nudges once per open `todo` task before
     accepting `finish`, nudges once on generic `"What next?"` follow-up questions, and breaks out after 3 consecutive
     verification failures on the same specialist.
4. **Lightweight `tree_read` virtual specialist with auto-grounding.** Offered alongside `ask_*` specialists with only 4
   read-only tools (`list_nodes`, `list_node_items`, `get_node_path`, `search_index`; ~900 tokens, `max_rounds: 10`).
   Tool results are intercepted in code to automatically record discovered `node_<name>` UUIDs into `working_memory.facts`
   and exact `{ context_id, context_name, item_id, title }` arrays from `list_node_items` into stored datasets.
5. **Code-driven `map_items` with persisted cursors.** Iterates over a stored list dataset in code (up to 80 items) with
   a fresh context per item, persisting the resume `cursor` in working memory after each item so approval pauses or
   multi-turn continuations resume mid-list with zero duplicates. Supports two modes:
   - **Direct-tool mode (`apply_tool`):** offers only `[apply_tool, skip_item]` under CODEX's action policy (e.g.
     `move_item`, `x_tasks__add_task`), injecting `working_memory.facts` and retrying within 3 rounds on malformed args.
   - **Specialist or `give_item_result` mode:** delegates each item to a named specialist or extracts a per-item result.
6. **Deterministic post-step verification (`verify_step_outcome`).** Checks every step in code before marking a task
   `done`: pauses immediately when proposals are staged (`waiting`), rejects `expect: "write"` steps that made zero
   mutations/proposals, catches hallucinated write claims with zero mutating calls, and checks `map_items` coverage.
7. **Fresh final answer.** Synthesizes the user-facing reply with a single no-tool call from the final working memory
   and step summaries.

**Measured on the deterministic eval bench (`evals/bench/`, 2026-12-03):**

On `Ternary-Bonsai-2-9B-Q2_0.gguf` (2.56 GB, 2,962 MiB VRAM at 16,384-token window, `--cache-type-k q8_0 --cache-type-v q8_0 -fa on --reasoning-budget 0`) across the 13 standard scenarios (`fast_path`, `lookup`, `cross_app`, `map_items`, `ambiguity`, `approval`, `memory`, `long_horizon`):

| Mode | Passed | Mean score | Categories at 100% |
| --- | :---: | :---: | :---: |
| `direct` | 9/13 (69%) | 80% | 4/8 |
| `step` (initial) | 7/13 (54%) | 76% | 3/8 |
| `step` (upgraded) | 11/13 (85%) | 93% | 7/8 |

For local `llama-server` runs with this harness, low temperature (`--temp 0.1 --top-p 0.9 --repeat-penalty 1.05`) reduces
tool-call variance on small quantized models.

**Still open from the original design:** per-specialist private subtrees inside working memory (step 3 of the roadmap)
and full multi-phase completion on the 55-item `messy_tree` stress benchmark on 2-bit 9B models.

## Working memory

Built 2026-12-01, the first step of the planner track on [the roadmap](../roadmap/README.md): the state the plan above
is built on. It took the task list's place in every run on 2026-12-01 (below).

**Code:** `src/shared/conversations/working_memory.ts`, its words under `working_memory` in
`src/shared/prompts/prompts.json`, and the calls in `conversations/store.ts`.

**What it holds.** Each conversation keeps one, as JSON in its `working_memory` column, so it syncs with the
conversation:

- **Tasks**, as a tree: each with an id (`t1`, `t2`…), the task it sits beneath or none at the top, its text, a status
  (six: todo, doing, waiting, done, failed, skipped), an optional typed expectation (`read`, `write`, `map`), and a short note.
- **Notes and decisions** beside the tree, each with an id (`n1`, `n2`…), a kind (`note` or `decision`) and its text.
- **Facts** (`facts`): exact key-value strings (node UUIDs, counts, paths) persisted across turns so small models never
  lose identifiers.
- **Datasets** (`datasets`): named item lists with a resume `cursor` so code-driven `map_items` resumes mid-list across
  approval pauses or follow-up turns.

Ids are never used twice in a conversation, even after a removal or a clear. Limits: 80 tasks, 6 levels, 40 notes, 48
facts, 8 datasets (80 items each); a task's text is cut to 200 characters, its note to 300, a note to 500, a fact to 240.

**Atomic calls.** Each changes one thing and gives back the whole state, so the caller always sees where the work
stands. A refused change says why in plain words, naming the ids that do exist.

| Call                      | What it does                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------ |
| `get_working_memory`      | reads it                                                                                         |
| `add_working_task`        | adds a task beneath a parent or at the top, last among its siblings or right after the one named |
| `change_working_task`     | changes a task's text, status or note, or moves it with everything beneath it                    |
| `set_working_task_status` | sets a status, with a note if given                                                              |
| `remove_working_task`     | removes a task with everything beneath it                                                        |
| `add_working_note`, `change_working_note`, `remove_working_note` | the same for notes and decisions                                       |
| `clear_working_memory`    | empties it, keeping the numbering                                                                |

They are store calls, so the page, the REST API and MCP have them. `get_conversation` carries the state too.

**The page.** **Working memory** in the sidebar (`#/working-memory/<conversation id>`,
`src/web/assistant/WorkingMemoryPage.tsx`) shows one conversation's working memory whole: the task tree on X-App's
`Tree`, each task with its status, id and note; the notes and decisions; and, folded, the text the model reads. It
follows every change as it is kept, and changes nothing. With no conversation named it shows the one used last, with a
picker of the others. The Assistant pane shows it above the message box with a link here, once it holds anything.

**As text.** `working_memory_text` writes it as the model will read it: the tree indented by level, one line a task
with its id, status and note, then the notes and decisions with their ids. This is the block every call of the main model
carries.

**In every call.** Since 2026-12-01 working memory replaces the task list in runs and specialists ([Working memory in a
run](conversations-and-runs.md#working-memory-in-a-run)): every message carries the whole block with the user's
words, the model changes it with `write_task` and `write_note`, a change per call, and a plan's steps are written into
it as tasks. Two tools rather than one for each kind of change: on a 12,288-token window five tools (about 450 tokens
more than `set_task_list`) pushed a tool result out of the tidy-up in `small_window.test.ts`, which then read it again;
two (about 100 more) do not. The two tools took the orchestrator's request in `orchestrator_size.test.ts` from 4,538 to
about 4,630 tokens, so its guard against sliding back, a share of the 7,001 tokens it cost before specialists, rose from
65% to 67% (decided 2026-12-01).

Open questions on plans and working memory live in [Open questions](../open-questions/README.md).
