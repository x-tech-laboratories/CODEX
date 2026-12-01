# Open questions

What is not decided yet, in one place, and the ideas waiting to be looked at. What is decided is in
[the decisions](../decisions/), what is built in [the architecture](../architecture/README.md), and the order of work on
[the roadmap](../roadmap/README.md). Remove a row when it is settled and write the outcome where it belongs.

## Open

| Question                                                                                         | About                | What would settle it                                                         |
| ------------------------------------------------------------------------------------------------ | -------------------- | ---------------------------------------------------------------------------- |
| Does recall work? Nothing records what a good recall is (D15).                    | Long term memory     | A recorded set of questions with the entries each should bring in            |
| Is a node's second parent a home and clones, as built, and what does removing one parent mean?   | The tree             | The owner's word; built as Trilium's clones                                  |
| How far does recall reach beyond the open node and what is beneath it?                           | The tree             | The owner's word, then the recall measure above                              |
| How long can a change made in the background be undone?                                          | Background work      | The owner's word                                                             |
| What does the interface call a node?                                                             | The page             | The owner's word                                                             |
| What does the main model see of a specialist's space in the plan: one line, or all of it?        | [Plans](../architecture/plans.md) | The owner's word; written as one line                           |
| How much of the plan can a small window carry on every call, and what is shown when it cannot?   | [Plans](../architecture/plans.md) | Measuring it on a 4B model                                      |
| Does the model or the harness choose a step's kind, such as `compute` or `for_each`?           | [Plans](../architecture/plans.md) | Trying both when the planner is built                           |
| Does the working memory page come early, so the rest can be watched being built, or sixth as the roadmap has it? | [The roadmap](../roadmap/README.md) | The owner's word, before the first track starts |
| What do the item calls lack for X-Tasks: feeds, tag paths, parent ids?                           | Connections          | Comparing the bundled X-Tasks collector with the standard's calls            |
| Is the assistant's persona the user's own text to edit in Settings?                              | Conversations        | The owner's word                                                             |

## Ideas to review

Each is a note or a proposal, not a plan. One is taken up by moving it to the roadmap.

| Idea                                                                        | From                                             |
| --------------------------------------------------------------------------- | ------------------------------------------------ |
| [Modes](ideas/modes.md)                                                     | the owner's note; mostly built, see [Modes and the loop](../architecture/modes.md) |
| [The agentic loop](ideas/agentic-loop.md)                                   | the owner's note; mostly built                   |
| [A behaviour tree as the top-level selector](ideas/behaviour-tree.md)       | the owner's sketch; not built                    |
| [Autonomy that learns from approvals](ideas/learned-autonomy.md)            | the pre-merge reactive assistant                 |
| [Commitments with a lifecycle](ideas/commitments.md)                        | the pre-merge reactive assistant                 |
| [Self-improving domains](ideas/self-improving-domains.md)                   | a pre-merge design                               |
| [The assistant proposes a project's next tasks](ideas/project-tasks.md)     | a pre-merge design, after projects became nodes  |
| [Choose a specialist without a model call](ideas/specialist-classifier.md)  | a proposal with one experiment behind it         |
| [More states on the face](ideas/face-states.md)                             | a pre-merge proposal                             |
| [Speech output](ideas/speech-output.md)                                     | research from memory, to be checked              |
