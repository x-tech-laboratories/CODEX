# Blueprints

[How CODEX is put together](README.md) › [The assistant](assistant.md)

A blueprint is a workflow the user teaches the assistant: a title, when it applies, and steps in Markdown. It is kept
as an entry of type `blueprint` in the tree, recalled automatically when a message matches, and only ever proposed by
the assistant or by other programs until the user accepts it.

**Code:** `src/shared/blueprints/` (`entry.ts`, `schema.ts`, `records.ts`, `store.ts`, `recall.ts`, `diff.ts`),
`src/shared/search/documents.ts`, `src/shared/privacy/results.ts`, `src/web/blueprints/` (`node_widget.tsx`, `BlueprintsPage.tsx`, `BlueprintView.tsx`, `ProposalCard.tsx`)

Built 2026-11-26 from the [merge plan](../done/merge-with-x-context.md) ("Blueprints"); moved onto `entries` (type `blueprint`) on 2026-12-08 (roadmap step 8).

## Tables

Blueprints themselves live in `entries` (`type = "blueprint"`) and `entry_parents`, with two synced companion tables (`schema.ts`):

| Table                 | Holds                                                                                                                                                                                                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entries` (`blueprint`) | title, `body` (`applies_when`), `attributes` (`applies_when`, `steps`, `conversation_id`), `status` (`proposed` or `accepted`), `retired_at`, `made_by`, `engine`, `model`, `sources` |
| `blueprint_changes` | a proposed new version with its reason: `waiting`, `accepted` or `rejected`                                                                                                                                                                                             |
| `blueprint_uses`    | each run given it, kept apart so a use leaves no version in History                                                                                                                                                                                                           |

## A blueprint is an entry

- **Its place in `entry_parents` says where it applies:** under a node and everything beneath it, or directly under Global to apply everywhere.
- `blueprint` registers `prepare` and `removed` hooks with `entries`, so the generic `add_entry`, `change_entry`, `remove_entry` and `move_context` write a blueprint under its own rules (when it applies and its steps are required; its changes and uses go with it); a program's blueprint is still only proposed.
- History keeps its versions under the unified `entry` kind (`entry_history`).
- The X-App `items` calls (`list_item_kinds`, `search_items`, `get_items`, `list_item_changes`, `get_item_texts`) still expose `blueprint` entries for external apps.

## Calls

| Call                                           | What it does                                                                                                                        | Notes                                                                                                |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `list_blueprints(context_id?, status?)`      | all; Global's, which apply everywhere, for null; or those applying in a context: its own, the contexts above it and the global ones | read                                                                                                 |
| `get_blueprint`                              | one blueprint                                                                                                                       | read                                                                                                 |
| `list_blueprint_proposals(conversation_id?)` | new ones and changes, each with its whole text, and a change with the blueprint as it reads                                         | read                                                                                                 |
| `add_blueprint`                              | adds one                                                                                                                            | the user's holds at once; from a token or MCP it only proposes, made by a program                    |
| `change_blueprint`                           | changes one                                                                                                                         | the user's holds at once and makes a proposed blueprint active; from a token or MCP it only proposes |
| `retire_blueprint`                           | retires one                                                                                                                         |                                                                                                      |
| `remove_blueprint`                           | removes one                                                                                                                         |                                                                                                      |
| `save_as_blueprint(conversation_id)`         | sends a message in that conversation asking the engine to propose one                                                               |                                                                                                      |
| `restore_blueprint`                          | brings a retired one back                                                                                                           | page-only                                                                                            |
| `place_blueprint`                            | moves it, to Global for null                                                                                                        | page-only                                                                                            |
| `accept_blueprint_proposals`                 | puts the text in place and clears its `sources`, so it is the user's own                                                          | page-only                                                                                            |
| `reject_blueprint_proposals`                 | deletes a proposed blueprint (History keeps it) or sets a change aside                                                              | page-only                                                                                            |

## What engines get

- **Offered:** `list_blueprints`, `get_blueprint`, `propose_blueprint` and `propose_blueprint_change`. The core set takes
  the last three.
- **Proposing calls** are in `proposing_calls`, so they run without approval and carry the engine, model, sources read
  and conversation, as the graph's do.
- **Screening.** Both reads are screened (`privacy/results.ts`):
  - a blueprint or change carrying a source not marked for hosted engines is withheld from one;
  - an active blueprint carries no source, so it is neither fenced nor tainting.
- Kept items are screened by `item_sources`, which gives a blueprint's item its sources as well as its collector.

## Recall

CODEX does this itself at the start of every run, before the engine is called (`recall.ts`):

1. **Candidates:** the active blueprints applying in the open context.
2. **By words:** two content words shared with the title and "applies when", stop words left out and endings such as
   -ing taken off; one when the message or the description has hardly any more.
3. **By meaning:** through `meaning_matches` in `search.ts`, each blueprint's vectors in the index, judged by
   `meaning_floor` against every document's score for the message.
4. **Fused** by reciprocal rank: at most three and 4,000 characters, the last cut short with a line naming
   `get_blueprint`.
5. **Placed:** their whole text goes after the instructions under "Blueprints to follow", unfenced, asking the engine to
   follow the steps in order and to say which it follows.
6. **Recorded:** the run keeps a notice per blueprint recalled and a use each.

- **The index** holds each active blueprint as an `entry` document (`entry:<id>`) alongside every other node, indexing its title, `applies_when`, and `steps`.
- The instructions also ask the engine to offer to save or amend a blueprint when the user has just taught it rules or
  an order of steps.

## The page

`src/web/blueprints/`:

- **The Blueprints page** (`#/blueprints`): what waits, then every blueprint as a row of the nodes table locked to the
  blueprint attribute (those that apply everywhere have Global as their path), and **New blueprint**.
- **A blueprint in the workspace** (`#/blueprint/<id>`): its fields (the title, "applies when" and the body in X-App's
  `RichText`), Save (Save and make active for a proposed one), where it applies, Retire or Bring back, Delete and
  History.
- **`BlueprintProposalCard`:** the whole text of a new one, or a line diff (`diff.ts`) of a change, with Accept and
  Reject. Shown on both pages and under its conversation in the pane.
- **The pane's ⋮ menu** has **Save as blueprint**.
- **A context's menu** has **New blueprint…**, and its items list blueprints with their own icon.

## In long term memory

Built 2026-12-08 (roadmap step 8):

- A blueprint is an entry of type `blueprint`, with `applies_when`, `steps`, and `conversation_id` as attributes and `entries.retired_at` for retirement.
- It is not an item. Where it applies is its place in `entry_parents`, at its parent and beneath, directly under Global for everywhere.
- `node_widget.tsx` registers its widget on `NodePage` and its `Applies when` / `Status` columns on `NodesTablePage`.
- Uses of a blueprint (`blueprint_uses`) and pending proposed edits (`blueprint_changes`) remain companion logs/proposals outside memory.
