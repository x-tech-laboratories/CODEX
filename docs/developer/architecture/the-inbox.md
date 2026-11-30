# The Inbox

[How CODEX is put together](../architecture.md) › [The assistant](assistant.md)

One list of everything waiting for the user's decision, gathered from the other features. It keeps nothing of its own.

**Code:** `src/shared/inbox/`, `src/web/inbox/`.

```mermaid
flowchart LR
  Policy["Policy proposals"] --> Inbox["list_inbox"]
  Graph["Graph proposals"] --> Inbox
  Blue["Blueprint proposals"] --> Inbox
  Int["Proposed interests"] --> Inbox
  Runs["Failed or limited runs"] --> Inbox
  Digest["Daily digest"] --> Inbox
  Inbox --> Page["Inbox page"]
  Page --> Decide["Feature's own<br/>page-only call"]
  Inbox --> Count["Sidebar and<br/>tray count"]
```

## What it lists

`list_inbox()` gives these, newest first. `get_inbox_count()` counts them.

| Entry                                                          | Comes from                                            |
| -------------------------------------------------------------- | ----------------------------------------------------- |
| a waiting proposal of the policy                               | the action policy, with its evidence and conversation |
| a proposed graph link or entity                                | the knowledge graph                                   |
| a proposed blueprint or blueprint change                       | blueprints                                            |
| a proposed interest (kind `interest`, carrying the interest) | curiosity                                             |
| a job run that ended in an error or at a limit, not set aside  | jobs and maintenance                                  |
| a daily digest, not set aside                                  | the `digest` maintenance job                        |

Each entry has plain words, who made it, the conversation and job it came from, and the route that opens it.

A mood never makes an entry (a test holds it).

## Deciding

The **Inbox** page decides in place through the features' own page-only calls:

| Call                                                           | Decides                            |
| -------------------------------------------------------------- | ---------------------------------- |
| `resolve_proposal`                                           | a policy proposal                  |
| `accept_graph_proposals`, `reject_graph_proposals`         | graph links and entities           |
| `accept_blueprint_proposals`, `reject_blueprint_proposals` | blueprints and their changes       |
| `set_interest_state`                                         | an interest (Drop sets it dropped) |
| `dismiss_job_runs`                                           | a run or digest set aside          |

- Ticked entries can be decided together after a confirmation.
- An interest has no tick box and is never decided with others. Its **Accept…** opens the interests' own dialog
  (`open_topic_dialog`), showing the exact topic as an editable field, and calls `accept_interest` from there.

## The count

- The sidebar's Inbox entry carries the count in its label.
- The tray has an Inbox row and a tooltip with it.
