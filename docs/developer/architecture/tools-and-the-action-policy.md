# Tools and the action policy

[How CODEX is put together](../architecture.md) › [The assistant](assistant.md)

The assistant's tools are CODEX's own calls. Reads run at once; every change has a level the user sets, and asks
first until the user sets another. Every change it makes can be undone from the page.

**Code:** `src/shared/policy/` (`policy.ts`, `undo.ts`), `src/shared/conversations/results.ts`,
`src/shared/page_api.ts`

```mermaid
flowchart TB
  Call["Engine asks for a call"] --> Kind{"Read or change?"}
  Kind -- "read" --> RunRead["Runs at once;<br/>screened and fenced"]
  Kind -- "change" --> Tainted{"Run read<br/>outside content?"}
  Tainted -- "yes" --> Proposal["Proposal:<br/>waits for the user"]
  Tainted -- "no" --> Level{"Level"}
  Level -- "restricted" --> Refused["Refused"]
  Level -- "proposal" --> Proposal
  Level -- "auto / background" --> Applied["Applied, with undo"]
  Proposal -- "approve" --> Applied
```

## Which calls are tools

The tools are the contexts feature's calls (contexts, items, collectors and feeds, `move_item` and
`add_item_to_contexts` among them), built from their api specs, less export, import and the card layout calls
(`src/shared/policy/policy.ts`). The policy's own calls and the conversations' are never offered.

## Reads

- A read runs at once.
- What it gives back is fenced, unless it is only the user's own words (`list_contexts`, `list_collectors`) or holds no
  other app's text once screened.
- Holding text from a source not marked trusted marks the run as having read outside content, as does such an item in
  the open context's instructions.

## Change levels

Every call that changes something has a level in the synced `action_policy` setting, `proposal` until the user sets
another:

| Level          | In a conversation                                                                                                |
| -------------- | ---------------------------------------------------------------------------------------------------------------- |
| `restricted` | refused; the engine is told it is not permitted                                                                  |
| `proposal`   | kept in `proposals` with a plain-words summary, for the user to approve or reject; the engine is told it waits |
| `auto`       | run, recorded on the call as made by the engine at auto                                                          |
| `background` | as auto; the only level a background job with nobody present may act on                                          |

Two rules override the level:

- Once a run has read outside content, every change it asks for becomes a proposal, whatever its level.
- A drop of a graph link (`propose_link_drop`, under [Engines and the graph](the-knowledge-graph.md#engines-and-the-graph)) is a proposal at
  every level, with reason `drop`.

## Approving and rejecting

1. Approving (`resolve_proposal`) runs the call through the store as the page would, so History records it.
2. It adds an event to the conversation saying the user approved it and what came back.
3. Rejecting adds an event saying so.
4. The engine reads those events at the start of the user's next message.

`resolve_proposal`, `set_action_level` and the privacy feature's `set_source_mark` answer only the page.
`page_only_methods` in `page_api.ts` marks their specs `page_only` (X-App `api_spec`), so:

- the server's sign-in refuses them to every bearer token;
- the daemon takes them over its socket from the window;
- neither MCP endpoint lists them;
- the OpenAPI document marks them `x-page-only`.

## Tool results

`src/shared/conversations/results.ts`. Each `ToolContext` keeps every call's whole result in memory for the life of the
run, by call id, with whether it was fenced, the sources it carried and whether it lowered the run.

- The call id is the engine's own, which `EngineTools.call` is handed, made unique; the direct loop also numbers
  repeated server ids apart.
- Nothing more is written to the store: the message keeps each call's result as the engine was shown it, as before.
- What is kept is the result after screening, so a hosted engine never gets back what it was not sent.

**Long results.** A result longer than `max_result_chars` (12,000) is shown cut, with this after the fence:

```
[Cut at 12,000 of 48,213 characters. For the rest call read_tool_result with call_id "…" and offset 12000, or call … again with narrower arguments.]
```

**`read_tool_result(call_id, offset?, length?)`:**

- is offered to every run and every specialist, in the full and the core set, with a one-line description;
- is not a store call and asks no level;
- gives a slice of at most 12,000 characters, fenced as the original was, and a line with the next offset or saying it
  is the end;
- lowers the run when the original did, and is noted as a read for proposal evidence;
- for an unknown id, is an error listing the ids kept.

A specialist's context keeps its own results, so it reads only its own calls'. The run asking it reads only its own
(the ask's answer among them).

## Evidence on a proposal

A proposal keeps its `evidence` (a JSON column):

- `asked_by`: the user's message that asked for it;
- the run;
- each read the run made before proposing, by its tool call's id, with its name and arguments, the sources it carried,
  and an excerpt of what came back only when every one of those sources is marked for hosted engines (as graph
  evidence is kept);
- `seen`: the sources whose content the run had in front of it, in its instructions or through a read.

The card folds it under "Why, and from what". Its "From" line names only `seen`, and is left out when that is empty.

## Undo

Every applied change, approved or made at auto, keeps an `undo` on its tool call (`policy/undo.ts`): the contexts
History recorded it touching, each by the version it made and the version before (none for a context it made), with
its summary.

| Call                                   | What it does                                                                                                                                 | Notes                                              |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `list_change_undos(conversation_id)` | says for each change whether it can still be undone                                                                                          | read                                               |
| `undo_change(message_id, call_id)`   | restores each version before, parent contexts first, or removes a context the change made; marks the call undone and adds an event saying so | page-only like `resolve_proposal`; never offered |

A change cannot be undone:

- once a context it touched has changed since (its own rows; a link to it does not count);
- once History has pruned a version it needs;
- when it touched nothing History keeps, such as a refresh, which the row says instead of offering Undo.
