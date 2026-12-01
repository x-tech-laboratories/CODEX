# The Inbox

[How CODEX is put together](../architecture.md) › [The assistant](assistant.md)

One list of everything waiting for the user's decision, gathered from the other features. It keeps nothing of its own.

**Code:** `src/shared/inbox/`, `src/web/inbox/`.

![The Inbox](../../diagrams/architecture/the-inbox-1.png)

## What it lists

`list_inbox()` gives these, newest first. `get_inbox_count()` counts them.

| Entry                                                          | Comes from                                            |
| -------------------------------------------------------------- | ----------------------------------------------------- |
| a waiting proposal of the policy                               | the action policy, with its evidence and conversation |
| an entry or a link between entries a program or a rule proposed (kinds `entry` and `link`), such as a proposed entity or a join the tidy job proposed; opening it opens the Graph page on it | the entries (`list_entry_proposals`)                  |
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
| `accept_entry_proposals`, `reject_entry_proposals`         | proposed entries and links         |
| `accept_blueprint_proposals`, `reject_blueprint_proposals` | blueprints and their changes       |
| `set_interest_state`                                         | an interest (Drop sets it dropped) |
| `dismiss_job_runs`                                           | a run or digest set aside          |

- Ticked entries can be decided together after a confirmation.
- A plain yes or no typed at CODEX's own page, in the conversation that staged policy proposals, decides those
  proposals through `resolve_proposal` too, and no others; the same words from a token or an MCP client decide nothing ([Conversations and runs](conversations-and-runs.md#what-a-reply-leaves-waiting)).
- An interest has no tick box and is never decided with others. Its **Accept…** opens the interests' own dialog
  (`open_topic_dialog`), showing the exact topic as an editable field, and calls `accept_interest` from there.

## The count

- The sidebar's Inbox entry carries the count in its label.
- The tray has an Inbox row and a tooltip with it.
