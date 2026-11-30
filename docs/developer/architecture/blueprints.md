# Blueprints

[How CODEX is put together](../architecture.md) › [The assistant](assistant.md)

A blueprint is a workflow the user teaches the assistant: a title, when it applies, and steps in Markdown. It is kept
as an item in contexts, recalled automatically when a message matches, and only ever proposed by the assistant or by
other programs until the user accepts it.

**Code:** `src/shared/blueprints/` (`schema.ts`, `records.ts`, `collector.ts`, `history.ts`, `recall.ts`, `diff.ts`),
`src/shared/search/search.ts`, `src/shared/privacy/results.ts`, `src/web/blueprints/`

Built 2026-11-26 on doc 4's "Blueprints".

## Tables

Three synced tables (`schema.ts`):

![Blueprints: Tables](../../diagrams/architecture/blueprints-1.png)

| Table                 | Holds                                                                                                                                                                                                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `blueprints`        | a title, `applies_when`, a Markdown `body`, a `status` (`proposed`, `active` or `retired`), `made_by` (`user`, `engine` or `program`, with the engine and model), the `sources` the run that wrote it had read, and the conversation it was proposed in |
| `blueprint_changes` | a proposed new version with its reason: `waiting`, `accepted` or `rejected`                                                                                                                                                                                             |
| `blueprint_uses`    | each run given it, kept apart so a use leaves no version in History                                                                                                                                                                                                           |

## A blueprint is an item

As a conversation is (`records.ts`):

- `items` holds `blueprint:<id>` from the internal `blueprint` collector (`codex.blueprints`, `collector.ts`, never
  listed under Plugins and without marks).
- Its item has kind `blueprint`, its title, `applies_when` as the snippet, `codex://blueprint/<id>` as where it opens,
  its status when not active, and in its detail the uses and, for one carrying sources, those sources.
- **Its memberships say where it applies:** a context and those inside it, or, in Global, everywhere.
- `remove_item` refuses to take it out of its last context. `place_blueprint` moves it, to Global for null.
- A removed context deletes the blueprints no other context holds.
- History keeps its row and memberships (`history.ts`).
- The item calls answer for it as kind `blueprint`.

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

- The index holds each blueprint as an item document of its own (title, applies when, body, notes), held in its
  contexts or none, with its sources.
- The instructions also ask the engine to offer to save or amend a blueprint when the user has just taught it rules or
  an order of steps.

## The page

`src/web/blueprints/`:

- **The Blueprints page** (`#/blueprints`): what waits, those that apply everywhere and those in contexts, and **New
  blueprint**.
- **A blueprint in the workspace** (`#/blueprint/<id>`): its fields (the title, "applies when" and the body in X-App's
  `RichText`), Save (Save and make active for a proposed one), where it applies, Retire or Bring back, Delete and
  History.
- **`BlueprintProposalCard`:** the whole text of a new one, or a line diff (`diff.ts`) of a change, with Accept and
  Reject. Shown on both pages and under its conversation in the pane.
- **The pane's ⋮ menu** has **Save as blueprint**.
- **A context's menu** has **New blueprint…**, and its items list blueprints with their own icon.

## Planned: long term memory

Decided 2026-11-30 in [doc 5](../../5-long-term-memory.md) and not built yet. This page describes what runs today; this section says what the decision changes here.

- A blueprint becomes an entry of type `blueprint`, with "applies when", its steps and whether it is retired as attributes.
- It stops being an item: the `blueprint:<id>` item and the internal `blueprint` collector go. Where it applies is a `part_of` link to a context, Global for everywhere.
- Recall at the start of a run widens from blueprints to entries of every type.
- Uses of a blueprint stay a log outside memory. The Blueprints page stays, as a view over those entries.
- Existing blueprints are carried over once, by a one-off script run against the owner's database and kept out of the repository.
