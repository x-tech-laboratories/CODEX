# Modes and the loop

[How CODEX is put together](README.md) › [The assistant](assistant.md)

> **Design spec — not yet built.** Decided 2026-11-30; tracked on [the roadmap](../roadmap/README.md#3-modes-and-the-loop).
> For what runs today, see [Conversations and runs](conversations-and-runs.md), [Plans](plans.md), [Jobs and background runs](jobs-and-background-runs.md) and [Tools and the action policy](tools-and-the-action-policy.md).

CODEX works in one of three modes, each with its own behaviour, access to memory and instructions. Every mode runs
the same loop of thinking, acting and reviewing, with the steps a mode has no use for left out.

**Code:** not built as modes yet. [The roadmap](../roadmap/README.md) says what exists; the parts that do
(conversations, plan-first runs, jobs, the action policy) are on their own pages.

![Modes and the loop](../diagrams/architecture/modes-1.png)

[The harness, step by step](harness-flow.md) draws the whole loop and every mode as one flowchart.

## The three modes

| Mode                  | When                                                                    | Memory it works with                                                    | What it does                                                                                                           |
| --------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **Background**        | CODEX is not being used                                                 | mainly [long term memory](long-term-memory.md)                          | reviews recent events and long term memory, answers scheduled jobs and outside events, floats what the user should hear        |
| **Open conversation** | CODEX is in focus and the user wants to talk, with no particular work   | long term memory and the one global conversation                        | converses, brings up what was floated, keeps the mood, updates memory, and starts action mode when work comes out of it |
| **Action**            | the user has given a task, in a node's conversation                     | the conversation's own goal, plan and results, with long term memory recalled | works a task to a verified end, directed by the user, partly on its own or fully on its own                       |

- The user switches mode in the page, or CODEX switches by what the user is doing. Two signals tell it: whether its
  window is in front, and how long it has been since the user's last input. The user sets the idle time, and whether
  CODEX goes by the idle time, the window, or both; a host with only one signal uses that one.
- A mode belongs to a device: the desktop can be in a conversation while the server does background work.

### Background

- Reviews recent events.
- Reviews long term memory: prunes what is stale or wrong, merges and links what belongs together, adds what is missing, and
  researches.
- Summarises each sitting of the global conversation, and each action conversation that has ended
  ([Long term memory](long-term-memory.md#filling-ltm)).
- Answers scheduled jobs and outside events ([Jobs and background runs](jobs-and-background-runs.md)).
- Floats what is relevant to the user: at once, in the page or by a notification, or at the next open conversation.
- **It does not act.** Acting means changing something outside CODEX: an item in another app, or anything sent out.
  That is never done in the background; it is floated for the user to take up in a conversation.
- **What is inside CODEX it may change:** entries of every type (notes, links, jobs, moods and the rest), and the
  queue of floated things. So updating long term memory is a change the policy governs, but it is not acting.
- **A background write is made by itself only at the `background` level** of the action policy, which the user sets
  for each entry type ([Tools and the action policy](tools-and-the-action-policy.md)). At `auto` or `proposal` it
  waits as a proposal: `auto` covers changes made while the user is there to see and undo them, and nobody is there in
  the background. Every type starts at proposal, so the background writes nothing by itself until the user raises a
  type.
- **After outside content, a write always waits.** A run that has read the web, as research does, has every write
  turned into a proposal, whatever the level. So what research adds to memory is always put to the user.
- **Waiting changes are floated together.** The proposals of one background pass reach the user as one review, such as
  "12 changes to long term memory to look over", not one at a time.
- A job that watches a task in another app can read the task and float a reminder; it cannot complete or change the
  task.
- **Research may read long term memory.** The model is guided not to reveal what is sensitive, and the user's
  permissions say which entries research may use, or that it may use none.
- Research and other background work can set moods ([Mood](mood.md)), by the same rules: a mood is an attribute of an
  entity, so setting one is a write to that entry.

### Open conversation

- There is one global conversation. It is not a node's, and it goes on from one sitting to the next. A sitting is a
  stretch of talk between idle gaps; when one ends, background mode writes its summary into long term memory.
- It reviews recent memory when the talk calls for it.
- It brings up what the background floated: recent events; changes to memory (something found by research, something
  linked or pruned); and what jobs and outside events did or want said, such as a reminder.
- It manages the mood shown.
- It updates the nodes of the tree as the user says things, for later prompts.
- When the talk produces work, or the user gives an instruction, it starts action mode.

### Action

- Each node's conversations are action mode: one conversation for one piece of work, as a session is in a coding
  assistant. A node holds as many as the user starts.
- It works a task the user assigned, with the user directing each step, partly on its own, or fully on its own, as the
  action policy's levels allow.
- It sets an end goal, makes a plan, decides how the result will be verified, and works until verification passes.

## The loop

Every run is the same loop, and CODEX's harness owns it under every engine: an engine answers one call at a time and
runs no loop of its own, so the goal, the checks, the permissions and the steps a mode runs are the same whichever
model answers.

- **It repeats until** the goal is met, or its attempts are used up. When they are, it fails and tells the user what
  could not be done.
- **Verification runs throughout**, by a deterministic check wherever one exists and by the model only where none
  does.

| Step                 | What happens                                                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Think and plan**   | settle the goal and the next steps                                                                                                               |
| **Act**              | as the step needs: a tool call; a check of permission, made by the harness and not the model wherever it can be; a run in a sandbox, for a tool the model wrote itself or a plugin that runs code (a call to another app over MCP has nothing to sandbox); a summary that keeps only the useful part of the output |
| **Observe and review** | look at what came back, check it against the goal, and go round again or stop                                                                    |

A mode drops the steps it has no use for:

| Mode              | Steps it runs                                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------------- |
| Open conversation | think, a read or write of memory when the talk needs one, and the reply; no plan and no verification, since each is another call to the model before the user is answered. When the talk starts an action, action mode runs the whole loop |
| Background        | every step, except that Act never changes anything outside CODEX or sends anything out                                 |
| Action            | the whole loop                                                                                                        |

### Gathering information

Gathering is part of the loop and not a stage of its own: the model finds in Think that it needs something, and gets
it in Act.

| Kind                                 | Who decides | When                                                                                                    |
| ------------------------------------ | ----------- | ------------------------------------------------------------------------------------------------------- |
| Recall from long term memory         | the harness | before the first Think of every run: it searches the entries for what the user said and puts the matches with the user's message |
| A deeper look in long term memory    | the model   | in Act, as a call that searches or reads entries, when what was recalled is not enough                  |
| Reading an item or searching the web | the model   | in Act, as a tool call through a specialist, its permission checked by the harness                      |
| A question to the user               | the model   | in Act, as a step that stops the run until the user answers; a step that fails may also fall back to one |

The instructions for Think give the order to try them in:

1. Use what recall brought in.
2. Look in long term memory or read the items, which costs the user nothing.
3. Search the web, only for what is not personal to the user.
4. Ask the user, only for what the user alone knows, or where a wrong guess would lead to an action that cannot be
   undone.

Background mode has no user to ask: its question is floated to the next open conversation, and the run does not wait.

## Working memory

Working memory is what a mode holds while it works, apart from long term memory. A run's
model reads it, with the instructions and what recall brings, within its window, the tokens it reads at once:

| Mode              | Its working memory                                                             |
| ----------------- | ------------------------------------------------------------------------------ |
| Background        | the job or event in hand, and nothing kept between runs                        |
| Open conversation | the global conversation                                                        |
| Action            | the conversation's goal, plan, verification and results so far                 |

## Kept outside long term memory

- **Recent events:** a log of what happened in CODEX and in the apps it watches, which background mode reviews and job
  triggers read.
- **What was floated:** a queue of things waiting to be shown or said to the user, each marked for now or for the next
  open conversation.

Both are short lived, so neither is an entry.

## Mood

An entity may carry moods, each with a strength: a friend's birthday carries celebration, someone who died carries
sadness. The mood shown to the user is those of the entities relevant to the conversation in hand, compounded: each
entity's moods count by how relevant the entity is, and a mood fades with time as it does today ([Mood](mood.md)).
