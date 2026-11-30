# Curiosity

[How CODEX is put together](../architecture.md) › [The assistant](assistant.md)

The assistant can keep interests of its own: topics it would like to read about on the public web. It only proposes
them; the user accepts, pauses or drops each. Research runs on an accepted interest hold none of the user's data and
save what they find as items in a context of their own.

**Code:** `src/shared/interests/`, `src/shared/maintenance/research.ts`, `src/web/interests/InterestSettings.tsx`.

![Curiosity](../../diagrams/architecture/curiosity-1.png)

## Interests

The synced table `interests` holds:

| Column                        | Means                                 |
| ----------------------------- | ------------------------------------- |
| `topic`                     | what to read about                    |
| `reason`                    | why                                   |
| `state`                     | proposed, accepted, paused or dropped |
| `made_by`, engine and model | who made it                           |
| `conversation_id`           | where it was proposed                 |
| `sources`                   | what its proposing run had read       |
| `context_id`                | the context of its findings           |
| `researched_at`             | when it was last researched           |

## Calls

| Call                                | What it does                                           | Notes                                                                                                                                                                           |
| ----------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `propose_interest(topic, reason)` | proposes an interest                                   | one of `proposing_calls`; offered to engines (and in the core set) and to programs; only ever proposes; a topic already listed, a dropped one included, is not proposed again |
| `list_interests`                  | lists interests                                        | offered too, screened by each interest's sources (`screen_interests`)                                                                                                         |
| `add_interest`                    | the user's own, accepted as typed                      | page-only                                                                                                                                                                       |
| `accept_interest(id, topic)`      | accepts, with the topic as the user read and edited it | page-only                                                                                                                                                                       |
| `set_interest_state`              | paused, dropped or proposed                            | page-only                                                                                                                                                                       |
| `set_max_interests`               | the most accepted at once                              | page-only                                                                                                                                                                       |

The cap (`interests.max_accepted`, 5) and the findings' root context (`interests.context`) are `user_only_settings`.

## Findings

A finding is an item of CODEX's own: collector `codex.findings`, kind `finding`. The internal `findings_plugin`
answers for it from its own row, and `add_item` refuses it.

| Part of the item | Holds                                                                                                           |
| ---------------- | --------------------------------------------------------------------------------------------------------------- |
| title            | its title                                                                                                       |
| snippet          | its text                                                                                                        |
| uri              | its first address                                                                                               |
| `detail`       | the interest, topic, addresses, date, run, and `sources` holding the Web plugin's source (`finding_source`) |

- `item_sources` gives a finding that source as well as its own. So the context listing in the instructions, the tool
  results, search documents and graph nodes fence it as the web's text, and keep it from a hosted engine while Web is
  unmarked.
- `save_finding` puts it in the interest's context inside "The assistant's interests", each made when first needed
  (`findings_context`).

## A research run

The `research` maintenance job (`maintenance/research.ts`):

1. Checks for an accepted interest, the Web plugin's `web__web_search` turned on (offered only with a search
   endpoint), and `background_engine`. A hosted engine also needs Web marked for hosted engines.
2. Starts `start_run` with `isolated: true`:
   - the instructions are only `research_instructions` (how to work, the topic, and the titles of its earlier
     findings, fenced) plus the plugin tools' line;
   - the conversation sent is only the research message;
   - there is no identity, date, context, blueprint recall or mood;
   - `tools` is `research_tools` (`web__web_search`, `web__web_fetch`), and `own_tools` the run's own `save_finding`,
     handled in `engine_tools` and kept with the reply like `set_mood`;
   - `max_plugin_calls` is the budget's `web_requests_per_run`;
   - `reads_nothing_private` keeps the run's outside-sending tools from being refused for what it read, since it holds
     nothing private.
3. The web's text taints the run as usual, but the run has no change to make, so nothing becomes a proposal.
4. `save_finding` keeps at most three findings a run, and proposes at most one `next_topic` as an interest, made by the
   engine with the web as its source.
5. The run's `applied` lines name each finding, so the digest lists them, and the maintenance loop's
   `note_finding_mood` leaves the mood mildly curious.

The identity lines tell the engine when to propose an interest, and to mention a finding only when it bears on what
the user asks.

## The page

- A proposed interest is listed in the Inbox too (see [The Inbox](the-inbox.md)).
- Settings → Assistant → Interests (`src/web/interests/InterestSettings.tsx`) lists each interest with its state, who
  made it, why and its findings.
- Each has Accept… (a dialog showing the exact topic as an editable field and what it is sent to), Pause and Drop.
- Below them: Add an interest… and Most accepted at once.

## In long term memory

How this part sits in [long term memory](long-term-memory.md). Until [the roadmap](../../3-roadmap.md)'s step for it is built, the rest of this page describes the code that still runs.

- An interest is an entry of type `interest`, with its reason, state and when it was last researched as attributes.
- Research may read long term memory: the model is guided not to reveal what is sensitive, and the user's permissions say which entries research may use, or that it may use none.
- A finding is an item: it is text from the web, so it is referenced by entries and never one itself.
