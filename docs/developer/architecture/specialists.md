# Specialists

[How CODEX is put together](README.md) › [The assistant](assistant.md)

With many tools connected, a small model cannot read them all. Specialists split the work: the main assistant sees one
`ask_` tool per plugin, app or part of CODEX, and each ask runs the same engine afresh with only that part's tools.
Every safeguard of an ordinary run still applies inside a specialist.

**Code:** `src/shared/conversations/specialists.ts`, `src/shared/conversations/run.ts`, `direct.ts`,
`src/web/assistant/CallTree.tsx`, `tests/orchestrator_size.test.ts`

Built 2026-11-27 and 2026-11-28 from the [merge plan](../done/merge-with-x-context.md): tool plugins (MCP servers among them), the source apps' collectors
and then CODEX's own calls as specialists, each told how its part or app works. With specialists in use, the
orchestrator holds only `ask_` tools, the tree's three walk reads, `set_mood`, `write_task` and `write_note`. Since
2026-12-03 CODEX's own knowledge calls are split into `ask_tree` (nodes and filed items) and `ask_memory` (entries,
entities, and links) to keep each specialist's tool schema compact on small local windows; the step-at-a-time harness
also offers a 4-tool read-only `tree_read` virtual specialist.

## Why

- With the owner's MCP servers connected, every tool described is about 92,000 tokens. A gpt-oss-20b at 32,768 tokens
  got only the core set and could not use those apps at all.
- SmartHarness measured the same split on a 4B model: 0/66 tasks with one flat list of 116 tools, against 54/66 with
  specialists (SmartHarness "Agents" design).

![Specialists: Why](../diagrams/architecture/specialists-1.png)

## Plugin asks

When a run has a specialist host (every `start_run` does), `engine_tools` builds the `specialists` view:

1. It groups the plugin tools it would offer by plugin (`specialist_groups` in
   `src/shared/conversations/specialists.ts`): those turned on, and for a hosted engine only those of plugins marked for
   it.
2. It adds `specialists` to the `EngineTools`: the same definitions and core set, with each plugin's tools taken out
   and one `ask_<label>` tool per plugin put in, in both, whatever the tools' "Also offer to small models" switches say.
3. It adds `delegated`: the plugin tools' full definitions.

The `ask_` tool:

- **Name:** `ask_` and the label made safe (`ask_x_budget`), cut at 64 characters with a hash of the plugin's key when
  too long or taken, never one of CODEX's calls.
- **Argument:** `request`, which has one short description.
- **Description:** who answers; the plugin's own `description`, fenced unless `own_words`; up to 30 of its tools by
  name; whether some change something or send outside.
- The run's instructions say what `ask_` tools are.

## CODEX's own calls

In a run offered every call (no `only`), `engine_tools` also groups the offered calls by feature (`own_groups`, from
`own_specialists` in `specialists.ts`):

| Ask               | Calls                                                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `ask_tree`      | calls that read or change tree nodes and filed items: the tree's calls named for nodes, `merge_nodes`, `add_item` and the feeds included, `move_item`, and `search_index` |
| `ask_memory`    | every long-term memory entry, entity, reference, and link call (`list_entries`, `add_entry`, `update_entry`, `link_entries`, `unlink_entries`, etc.; see [The knowledge graph](the-knowledge-graph.md#engines-and-the-graph)) |
| `ask_guidance`  | the guidance's three calls and the blueprints' four (see [Guidance](guidance.md)); it was `ask_blueprints` until 2026-11-30 |
| `ask_interests` | the interests' calls                                                                                                       |
| `ask_jobs`      | the jobs' calls                                                                                                            |

- Every call an engine is shown is in exactly one; the calls named for contexts are hidden from every engine and from
  `ask_tree` alike. Once any source app has an ask, its three read calls are that app's specialist's and not the tree's.
- These five names are reserved, so a plugin labelled Tree or Memory gets a hashed name.
- Each ask's description names its calls, the first 7 of a part with more (`listed_own_calls`), and says when to use
  it. That is where the identity lines on
  remembering entries, proposing a blueprint or an interest went.
- Both `ask_tree` and `ask_memory` receive the user's linking guidance whole; `ask_tree`'s guidance explicitly requires
  exact node UUIDs from `list_nodes` on all node mutations.
- Its specialist's instructions say how its part works: proposals wait for the user, interests carry nothing personal,
  Global is the root, and an entry never says what an item contains, whether a task is done or a date its app holds.
- All their calls leave the `specialists` view and join `delegated`, but for `list_nodes`, `list_node_items` and
  `get_node_path` (`direct_tree_reads`), which stay with the orchestrator as well, so a plain read of the tree needs no
  specialist. The view holds the asks, those three and `set_mood`, which stays with the orchestrator since the mood is
  its own reply's.
- A source app's ask then says to have `ask_tree` add what it found.
- A run offered few calls, such as a research run, keeps CODEX's calls as they are and only its plugin and app asks.

## Instructions with specialists

`start_run` writes a second set of instructions for a conversation's run (`instructions_with_specialists` on the
`EngineRequest`). The engine uses it when it chooses the specialists view (`chosen_request` in `direct.ts`, used by the
direct loop and SmartHarness).

- **Keeps:** who CODEX is, the rules, the date, the guidance given everywhere and in the open context, its items, the source apps by id,
  recalled blueprints and the mood.
- **Adds:** once, that each `ask_` tool hands one request to a specialist that sees only the user's latest message and
  the request; the `ask_` descriptions no longer repeat it. And that the run reads the tree itself, one level at a time,
  and asks `ask_tree` to change it.
- **Leaves out:** the lines on the entries, blueprint and interest calls, the plugin tools' line, and the plugins' and
  apps' shortened guidance, which their specialists are given whole.

## Source apps

Each collector running that can search, resolve, read or list feeds gets an `ask_<label>` tool too (`collector_groups`).
CODEX's own conversations, blueprints and findings are left out. The collectors come from `open_collector_sources` in
`run.ts`, passed as the `ToolContext`'s `collectors`.

- **Name:** after the plugins' asks, so a plugin of the same label keeps its name and the app's takes the hash.
- **Group:** the read calls the app answers and the run is offered (`collector_reads`): `search_collector`,
  `get_source_item`, `get_source_content` and `list_binding_targets`. Nothing lists a group's items without binding to it.
- **Leaving the view.** Once any app has an ask, those calls leave the `specialists` view's full and core sets and join
  `delegated`, so the Automatic rule weighs them as it weighs plugin tools. With the view not chosen nothing changes.
- **Description:** what it can read; that it answers with each item's `source_id`, kind, title and details as
  `add_item` takes them; that it changes nothing.
- **Changes stay with the orchestrator:** `add_item`, `add_binding` and every other change. The orchestrator adds what
  the specialist reported.
- **The specialist's child context** has `only` those calls and `bound_collector` set, so their schemas lose
  `collector` and every call reads that app whatever it names. `add_item`, other calls and every `ask_` answer "There is
  no tool named …".
- **Same run, same rules.** Its reads go through the same `run` as the orchestrator's: screening by the app's own marks
  (`marked_alone` included), tainting through `brings_outside_content`, the reads kept as evidence.
- **Counting.** Its reads count toward `max_calls_here` like plugin tool calls.
- **Its answer** is noted as the app's source and lowers the run unless the app is marked trusted.
- **Hosted engines** get no ask for an app not marked for them.
- The run's instructions say to ask an app's specialist when offered one.

## An app with its MCP server

An app has one ask for its items and its server's tools together when:

- it is a connection that answers the item calls, whose tools are linked to its own collector `app.<id>`
  ([Collectors](collectors.md#connections-items)); or
- the declared configuration links an MCP server to a bespoke collector (`collector` on the server, under
  [Declared configuration](declared-configuration.md)).

- **Its group** takes every tool of that server turned on and offered (`tools_key`, `linked_keys`), beside the read calls
  with the collector bound. Those tools then get no `ask_` of their own.
- **The ask's description** lists the server's tools and says a change may wait for the user's approval.
- **The specialist's instructions** say it has both sets; that a change may wait and must then be reported as
  proposed; that it cannot add to contexts or follow feeds. They give the app's and then the server's guidance (fenced)
  and the plugin tools' line.
- **The server's tools** run through the same wrapper as any plugin tool's:
  - a change is a proposal at the default `proposal` level and whenever the run has read outside content;
  - it is refused at `restricted`;
  - an outside-sending tool is refused once the run has had a private source in front of it, unless the server is
    marked "May be used after reading private sources".
- **Hosted engines** are offered none they may not be sent. When the app itself may not be sent to one, the server's
  tools keep an ask of their own.
- **The ask's answer** lowers the run unless the app and the server are both marked trusted.
- **Without that field nothing links.** A server whose address or name matches an app's stays a plugin with its own
  ask, and the app's ask stays read-only.

## Whole reads

`get_source_content` (contexts feature) calls the collector's `read` for one item, live.

- It answers with the item's content, attributes and the contexts holding it. Nothing of it is stored.
- It is a read that brings outside content: screened like `get_source_item` (`screen_source_item`), fenced, kept as a
  read for evidence.
- It lowers the run unless the app is marked trusted.

## Guidance per plugin and app

Each group carries a `Guidance`: what the plugin or app says of how it works, then the user's.

| Part                 | Comes from                                                                                                      | Kept                                                                                                                                                      |
| -------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The author's         | `guidance` on a `ToolPlugin` or `Collector`; the author's own words when `own_words`, else fenced       | in the plugin                                                                                                                                             |
| An MCP server's      | its `instructions` from its initialize answer, fenced like its descriptions                                   | on its record (`instructions`, capped at 2,000 characters) when its tools are listed                                                                    |
| The bundled plugins' | X-Tasks, Trilium and Web give guidance of their own, written from what their code does                          | in the plugin                                                                                                                                             |
| The user's           | Markdown in each tool plugin's and source app's dialog under Plugins (`GuidanceField`, an X-App `RichText`) | as `guidance` entries with the target `plugin:<source>` (`set_guidance` or `set_plugin_guidance`, page-only, at most 4,000 characters), those that apply in the open context, conventions after ([Guidance](guidance.md)); holds where the two differ |

Where it goes:

- The specialist's instructions get both whole (`guidance_text`).
- The run's own instructions get each offered plugin's and app's shortened to 300 characters a part (`guidance_part`),
  whether or not the engine then chooses specialists, since that choice is made inside the engine.
- The `ask_` descriptions add none.
- The tree's specialist is also given the user's linking guidance whole (see [Guidance](guidance.md)).

## Choosing the view

`with_specialists` (`direct.ts`) gives the engine the `specialists` view or the plain one, by the engine's
**Specialists** setting. The setting is `specialists`, in all three engine manifests, so it can be declared like
`tool_set`.

| Value              | Specialists used                                                                                                                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auto` (default) | for a window of 32,768 tokens or less (`small_window`); above that, when `delegated`'s definitions (CODEX's own calls among them) and the instructions, estimated as for **Tools offered**, take half the context or more |
| `on`             | always                                                                                                                                                                                                                                |
| `off`            | never                                                                                                                                                                                                                                 |

- A small local model reads every prompt slowly (about 10 tokens a second on a laptop), so it always gets the shorter
  request. A large hosted one keeps CODEX's calls unless the plugins crowd it.
- **Measured.** On the laptop-like setup in `tests/orchestrator_size.test.ts` (32,768 tokens, core set, three servers of
  23 to 130 tools, X-Tasks, Trilium and Web), the instructions and tool definitions come to about 3,900 tokens, against
  7,000 when CODEX's calls went to the model directly.
- **On a 12,288-token window.** `tests/shared/conversations/small_window.test.ts` asks to tidy the messy tree of
  `evals/messy_tree` with a scripted model that has the tree's specialist list the tree, as the owner's 4B model did.
  Before the walk reads (2026-12-01) that took six requests and 102,720 characters: `list_contexts` gave the whole tree,
  which was dropped to fit the window and read again until the specialist gave up. Now the specialist lists the top
  level in one page and the same request takes four requests and about 70,000 characters; the run reading it itself
  with `list_nodes` takes two and about 27,000.
- **Tools offered** then picks the full or core set of the view chosen.
- The direct loop and the SmartHarness engine both call it before `offered_tools`. The `call` is the same either way.

## The specialist's run

Calling `ask_<label>` (`ask_specialist` in `run.ts`) runs the same engine afresh (`run_specialist`):

1. **Instructions:** it serves another assistant, has only that plugin's tools, answers briefly with what it found or
   did and plainly what it could not do, and asks no questions. Asked to list, find or read, it answers with exactly
   that data, as a plain list with the ids, names and counts the calls gave, and no opinion, assessment, advice or plan
   unless the request asks for one (`specialists.reads_only`). A specialist of CODEX's own is told it serves another
   assistant with CODEX's calls for its part, then how that part works.
2. **One user turn:** the user's own latest message unchanged under `user_request_label` (SmartHarness's
   `USER_REQUEST_LABEL`), then the request. No history, context, blueprint or mood.
3. **Tools:** from `engine_tools` on a child of the run's `ToolContext`:
   - `only` names that plugin's tools (or that part's calls of CODEX's, fully described), with a core set of the same
     calls briefly described: a call's first sentence or its line in the core set, its fields without their
     descriptions, a plugin's tool still fenced. **Tools offered** picks it for a small window as for the run;
   - `plugin_tools` are that plugin's;
   - no own tools and no specialist host.
4. **Everything else is missing.** Any other call, `set_mood`, other plugins' tools and every `ask_` tool answer "There
   is no tool named …". A specialist never asks another (depth 1). It still has `read_tool_result` for its own calls'
   results.
5. **Its answer.** Its final text comes back fenced as outside data. A failure or a stop comes back as an error saying
   the specialist could not finish, with what it wrote before, fenced.

## Safeguards inside

The child shares the run's screen, its list of reads, the user's message id and run id (proposal evidence), presence and
signal. So every call goes through the same wrapper:

- the action policy: a change is proposed at `proposal`, refused at `restricted`;
- fencing;
- the outside-sending refusal once anything private was in front of the run;
- the hosted log's tool rows and the hosted screening.

How it lowers runs and carries sources:

- The specialist's run starts lowered when the run asking was, and what it read lowers the run asking it.
- A plugin specialist's answer is noted on the screen as the plugin's source (`tool:<key>`), so the reply's `sources`,
  the hosted log's counts and later replays carry it. It lowers the run unless the plugin is marked trusted.
- A specialist of CODEX's own adds no source of its own. What it read was noted by its sources as it read it and lowers
  the run asking it the same way, and its answer comes back fenced.
- A hosted engine is offered no `ask_` tool for a plugin it is not offered.
- Its model's thinking is kept on the ask's call, as under [Conversations and runs](conversations-and-runs.md).

## Limits

| Limit                       | Value                                                                         |
| --------------------------- | ----------------------------------------------------------------------------- |
| Model rounds                | at most 8, fewer when a background job allows fewer (`specialist_limits`)   |
| Tool calls                  | 12: plugin tools or an app's reads (`max_calls_here`)                       |
| The run's plugin calls      | its calls count toward the run's `max_plugin_calls` (`used`)              |
| The run's rounds and tokens | its usage events add to them, so a background job's limits stop the whole run |
| Stopping                    | the run's abort signal stops it                                               |

- **Its instructions** name its limits. For a request larger than they allow, they say to do what fits and answer with
  what it did and what is left, as a ready-to-send follow-up request.
- **A partial result, not a failure.** One refused a call for its call limit, or ending in an error after using all its
  rounds, comes back as: a line saying which limit it hit and to ask again for the remainder or split it, then, fenced,
  its calls that ran with their arguments and what it wrote.
- **Bounded pieces.** The run's instructions with specialists say each ask is one bounded piece of a big job.
- **Giving up.** Both the run's instructions and every specialist's say to try one other way at most when a tool or
  specialist cannot help, then say plainly what was found, what failed and why, never repeating a call unchanged
  (`give_up_line`).

## The record

- The ask's `ToolCallRecord` holds its specialist's calls in `calls`, each with its outcome, proposal and result as for
  the run's own.
- Open pages hear each change as a `tool_result` event for the ask, and its thinking and text as they stream (see
  [Conversations and runs](conversations-and-runs.md)).
- The pane lists them as rows under the ask's row in the reply's call tree (`CallTree.tsx`), a proposal shown as the
  user decided it.
- **Undo.** A change a specialist of CODEX's own made is undone like the run's own: `list_change_undos` names it by its
  id path, the ask's call id and its own joined by `/` (`o1/specialist_6`), which `undo_change` takes, and its row
  offers Undo. A plugin tool's change cannot be undone anyway.

## SmartHarness

- SmartHarness gets the `ask_` tools as ordinary tools through its bridge.
- Native delegation would need SmartHarness to take agents and their tools from the caller instead of its own folders.
  CODEX would pass one agent per plugin (description and tool list as above), with that plugin's tools served on its own
  bridge, and SmartHarness's routing, re-routing and pinned request would replace the ask.
