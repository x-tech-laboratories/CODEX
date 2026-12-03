# Tools and the action policy

[How CODEX is put together](README.md) › [The assistant](assistant.md)

The assistant's tools are CODEX's own calls. Reads run at once; every change has a level the user sets, and asks
first until the user sets another. Every change it makes can be undone from the page.

**Code:** `src/shared/policy/` (`policy.ts`, `undo.ts`), `src/shared/conversations/results.ts`,
`src/shared/page_api.ts`

![Tools and the action policy](../diagrams/architecture/tools-and-the-action-policy-1.png)

## Which calls are tools

The tools are the contexts feature's calls (contexts, items, collectors and feeds, `move_item` and
`add_item_to_contexts` among them), built from their api specs, less export, import and the card layout calls
(`src/shared/policy/policy.ts`). The policy's own calls and the conversations' are never offered.

**Named for nodes.** The tree's calls an engine is shown are named for nodes: the walk reads `list_nodes`,
`list_node_items` and `get_node_path`, and `add_node`, `rename_node`, `move_node`, `archive_node`, `remove_node` and
`merge_nodes` ([The tree and its items](contexts-and-items.md#writing-the-tree)). The calls named for contexts they stand
for (`hidden_from_engines`: `list_contexts`, `get_context`, `add_context`, `rename_context`, `move_context`,
`set_context_archived`, `remove_context`) stay offered, so tokens, MCP clients, the page and an engine that names one keep
working, but no engine is shown them, in the full set, the core set or a specialist's. Each of `node_call_aliases` is the
same change as the call it stands for: it has that call's level, summary and undo, and the policy page lists only the
call named for contexts. `merge_nodes` is new and has a level of its own.

**Errors that teach.** A call a model reaches for that cannot do what it wants says which call can:

- `change_entry` with a place in its attributes (`parent_id`, `position` and the like) is refused, naming `move_node`,
  `add_node_parent` and `merge_nodes`;
- `link_entries` with `same_as` between two nodes that are not both entities is refused, naming `merge_nodes` and
  `move_node`; a `part_of` link names `move_node`;
- a tool that does not exist, named as if it merged, moved or walked the tree, such as `merge_contexts`, is answered
  with the call that does (`no_such_tool_text`).

## Reads

- A read runs at once.
- What it gives back is fenced, unless it is only CODEX's own words (`list_collectors`, `list_entry_types`,
  `list_blueprints`, `list_interests`, `list_jobs`, `list_job_runs`) or holds no other app's text once screened.
  `list_nodes`, `get_node_path`, `list_contexts`, `list_guidance`, `get_guidance` and `get_context` are all screened
  against `entry.sources` for hosted engines (withholding sourced entries that may not be sent, and fencing/tainting
  when untrusted sources pass through); `list_node_items` is screened item by item like `get_context`.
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
| `background` | as auto; the only level at which a background run, with nobody present, makes the change by itself; at any lower level its change waits as a proposal |

A change to entries has a level per entry type, kept under the call and the type, such as `add_entry:note` or
`link_entries:entity` ([Entries](entries.md#the-action-policy)). When `rename_node`, `archive_node`, `remove_node` or
`merge_nodes` targets a non-`note` entry (such as `entity` or `guidance`), the policy enforces the stricter of the node
call's level and that entry type's corresponding level (`change_entry:<type>`, `retire_entry:<type>` or
`remove_entry:<type>`). An entity and its links are written this way too
([The knowledge graph](the-knowledge-graph.md#who-decides)); the blueprints' and the interests' proposing calls
(`proposing_calls`) are the only changes that run without a level, since what they make waits for the user anyway.

Once a run has read outside content, every change it asks for becomes a proposal, whatever its level.

A proposal kept before the graph moved onto the entries may carry the reason `drop`, for a link the assistant asked
to drop; approving one whose call is no longer offered says so.

## Approving and rejecting

1. Approving (`resolve_proposal`) runs the call through the store as the page would, so History records it.
2. It adds an event to the conversation saying the user approved it and what came back.
3. Rejecting adds an event saying so.
4. The engine reads those events at the start of the user's next message.
5. A plain yes or no the user types at the page, right after a reply that staged proposals, approves or rejects those
   proposals the same way; typed by a token or an MCP client it decides nothing
   ([Conversations and runs](conversations-and-runs.md#what-a-reply-leaves-waiting)).

`resolve_proposal`, `set_action_level`, `set_source_mark`, `undo_change`, `import_contexts`, `restore_item_version` and
other sensitive calls answer only the page. Each feature marks them `page_only: true` inline on its `api` spec (X-App
`api_spec`), with the shared refusal text `page_only_refusal` in `src/shared/page_api.ts`, so:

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
  and an excerpt of what came back only when every one of those sources is marked for hosted engines;
- `seen`: the sources whose content the run had in front of it, in its instructions or through a read.

The card folds it under "Why, and from what". Its "From" line names only `seen`, and is left out when that is empty.

## Undo

Every applied change, approved or made at auto, keeps an `undo` on its tool call (`policy/undo.ts`): the nodes History
recorded it touching, each by the version it made and the version before (none for one it made), with its summary. Each
step says `kind: "entry"`; a step of no kind is a context's from before contexts became nodes, which cannot be undone.

| Call                                   | What it does                                                                                                                                 | Notes                                              |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `list_change_undos(conversation_id)` | says for each change whether it can still be undone                                                                                          | read                                               |
| `undo_change(message_id, call_id)`   | restores each version before, a parent before what sits under it, or removes a node the change made; marks the call undone and adds an event saying so | page-only like `resolve_proposal`; never offered |

A change cannot be undone:

- once a context or entry it touched has changed since (its own rows; a link to a context does not count, and a
  version with the same rows, such as one an undo of a later change restored, counts as unchanged);
- once History has pruned a version it needs;
- when it touched nothing History keeps, such as a refresh or an external plugin tool call, which the row says instead of offering Undo.
- `undo_of_change` filters History versions by this device's `sync_state.site` so peer-synced versions arriving during a run are never swept into a call's undo steps.
