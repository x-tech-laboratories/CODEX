# Idea: the assistant proposes a project's next tasks

A project is a node of the tree, with its goal and its measure as attributes and its tasks filed beneath it (decided
2026-11-30). The idea that remains from the pre-merge "Projects above domains":

- **Goals are not tasks.** "Lose weight" can never be marked done, so it is a goal with a measure and a date; a task
  has an output that can be checked.
- **The assistant proposes a few next tasks** for a project into the Inbox, and the user accepts, edits or rejects
  them. Those decisions, the tasks finished and the measure over time say how well it is going.
- **Ready tasks are picked up in idle time**, within a budget.

**Risks:** tasks shaped like goals that never finish; plans that look sensible and lead nowhere (the measure shows
it); health and similar data is sensitive, so it stays in the local store.

**Open before it could be built:** where the tasks live (in X-Tasks, pointed to from the node, as every other item
is); and breaking a goal into tasks is long-horizon planning, a small model's weakest skill, so it waits on the
planner built a step at a time ([Plans](../../architecture/plans.md)).
