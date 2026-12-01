# Planner measurement: can a small local model write a checked plan?

The planner alone, measured 2026-11-28 to 2026-11-30 (doc 3, "Plan schema and fresh context", step 3). Each request went
to the model with the planner's instructions (`planner_instructions`, about 1,400 tokens with twelve specialists) and
the one tool `set_plan`, forced with `tool_choice: required`; `check_plan` judged the plan; a refused plan got one
repair turn with every problem. A kept plan was also checked against the shape its request calls for (the specialists
it must use, `ask_user` where the user must choose, an answer alone where there is no work). Script:
`scripts/plan_eval.ts`; 8 requests, 3 rounds, temperature 0.2, llama.cpp b12649 with `--jinja`, context 8,192.

## Results

| Model | Kept at once | Kept after repair | Refused after repair | Kept with the right shape | Seconds per call |
| --- | --- | --- | --- | --- | --- |
| Ternary-Bonsai-2-9B Q2_0 (whole on the GPU) | 6 / 24 | 11 / 24 | 7 / 24 | 17 / 17 | 3–17 |
| Inkling-2-Mini UD-Q2_K_XL (CPU, then partly on the GPU) | 12 / 24 | 8 / 24 | 4 / 24 | 17 / 20 | 75–190 |

Per request (kept at once / after repair / refused):

| Request | Shape | Bonsai 9B | Inkling-2-Mini |
| --- | --- | --- | --- |
| thanks | no work | 3 / 0 / 0 | 3 / 0 / 0 |
| lookup | one lookup | 0 / 3 / 0 | 3 / 0 / 0 |
| two_reads | parallel reads | 0 / 3 / 0 | 1 / 1 / 1 |
| note_to_tasks | read, extract, loop over items | 1 / 1 / 1 | 0 / 3 / 0 |
| if_overspent | condition on a number | 0 / 0 / 3 | 1 / 0 / 2 |
| which_book | must ask the user | 0 / 0 / 3 | 0 / 2 / 1 |
| each_context | loop or plan later | 0 / 3 / 0 | 1 / 2 / 0 |
| no_mail | no specialist can do it | 2 / 1 / 0 | 3 / 0 / 0 |

Both models wrote a plan on every attempt but one, and every plan the checker kept used the right specialists, waited
only for what it read, and put independent reads in the first wave. The repair turn fixed most problems: a plan
refused once was kept on its second try 11 times in 18 for Bonsai and 8 in 12 for Inkling.

## The mistakes

| Mistake | Bonsai, first try | Inkling, first try | Repair fixes it? |
| --- | --- | --- | --- |
| No answer step at the end | 13 | 1 | Yes |
| A field read inside a list (`add.id` of a `for_each` step, `items.title`) | 0 | 5 | Yes |
| `ask_user` written as a specialist (`"agent": "ask_user"`) | 4 | 0 | No |
| A yes/no field compared with `"yes"` instead of `true` | 2 | 1 | No: 5 refusals after repair between them |
| `sum` with its list in `args` instead of `list` | 0 | 3 | Mostly |
| `gives` missing, or on an `ask_user` step | 3 | 1 | Mostly |
| The `ask_user` answer read as a field it does not have (`which.book`) | 0 | 2 | Yes |

The refusals that survive repair are all one of two things the model believes and the checker does not accept:
yes/no written as `"yes"`, and `ask_user` as a specialist. Both are cheap to absorb.

Inkling's three no_mail plans all searched the contexts for the landlord and drafted the email with a `think` step
for the user to send, instead of only saying no mail specialist exists. That is arguably the better plan; the
request's expected shape (an answer alone) was too strict.

## What to change before the executor

1. **Add the answer step when a plan leaves it out**: an `answer` reading every step's output, "answer the user's
   request from what was found". Bonsai's commonest mistake, and nothing is lost by it.
2. **Accept `"yes"` and `"no"` for yes/no values** in `when` and `filter`, read as `true` and `false`.
3. **Read `"agent": "ask_user"` as an `ask_user` step** with its `task` as the question, and say in the planner's
   instructions that `ask_user` is a kind of step, not a specialist.
4. **Accept a computation's list in `args`** when `list` is missing and `args` holds one list reference.
5. **Say in the instructions** that a `for_each` step's output is a list, read whole (`save`), never as `save.id`.

Counted from the recorded plans, not rerun: with 1–3 alone, Bonsai's first try would have been kept 20 times in 24
instead of 6, and Inkling's 14 instead of 12; after repair, one Bonsai plan and two Inkling plans would still have
been refused. The count assumes a plan whose only problems those fixes absorb is then kept.

## After the fixes (2026-11-30)

Fixes 1–5 built: `mend_plan` adds a missing answer step, reads `"agent": "ask_user"` as a question, drops `gives` from
a question and points later references at its `answer`, and reads a list op's parts from `args`; a yes/no value takes
`"yes"` and `"no"`, kept as `true` and `false`; the planner's instructions say what `ask_user` is, that a yes/no value
is `true` or `false`, and that a `for_each` step's output is read whole. `check_plan` says what it mended, and the
script records it. Bonsai 9B again, same requests, rounds and settings:

| Run | Kept at once | Kept after repair | Refused after repair | Kept with the right shape |
| --- | --- | --- | --- | --- |
| Before the fixes | 6 / 24 | 11 / 24 | 7 / 24 | 17 / 17 |
| After the fixes | 15 / 24 | 7 / 24 | 2 / 24 | 21 / 22 |

Mended in the 24 attempts: 15 missing answer steps and 4 questions written as specialists. which_book, refused all
three times before, was kept at once every time; note_to_tasks and two_reads were kept at once every time.

What is left is one slip: an `agent` or `think` step with no `gives` (12 first tries), and each later step reading it
then fails with "gives nothing to read" (7 more). The repair turn fixed most; after it, Bonsai twice wrote
`"agent": "think"`. Mending those the same way is the next cheap step: a step with no `gives` gives
`{ "result": "text" }`, read whole, and `"agent": "think"` is read as a `think` step. The one wrong shape was no_mail
planned with a `mail` specialist that is not offered, then a drafted email, as Inkling did.

## Model choice

Bonsai 9B fits the 4 GB card whole and answers a planner call in seconds; Inkling-2-Mini is the better planner (twice
the first-try rate, a sensible draft for no_mail) but takes two to three minutes a call on this machine even partly on
the GPU, which is too slow for planning every turn. Planning on Bonsai with the fixes above is the next measurement;
Inkling stays the model for `think` and `answer` steps if the executor's runs show it needs to be.

## Limits

Eight requests, three rounds, one temperature: a first look, not a benchmark. No conversation history was given, so
follow-up requests ("and the other one?") are untested. The 4B models of the earlier evals are no longer on this
machine; Bonsai 9B stood in for them. Inkling's first round and the start of its second ran on the CPU while the
NVIDIA driver and library disagreed (fixed by a reboot); its plans are unaffected, only its times.
