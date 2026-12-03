# Engines

[How CODEX is put together](README.md) › [The assistant](assistant.md)

An engine is a plugin that turns a conversation and a set of tools into a streamed reply. It never touches the store,
MCP or the settings itself: every tool call goes back through CODEX.

**Code:** `src/shared/engines/engine.ts`, `src/shared/engines/direct.ts`, `src/shared/engines/fitting.ts`,
`src/shared/engines/store.ts`, `src/server/engines/`, `src/web/engines/`

![Engines](../diagrams/architecture/engines-1.png)

## The engine contract

An engine is an X-App plugin providing an `engine`, beside the collectors in the same plugin host. It has a label, a
`model()`, and `run(request, signal)`, which gives back an async iterable of events.

| Event             | What it carries                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------ |
| text              | the reply's words                                                                          |
| reasoning         | a reasoning model's thinking: shown while it streams, kept with the reply, never sent back |
| notice            | a note for the user, such as their message shortened to fit                                |
| tool call being written | a call the model is still writing: its id, its name and the end of its arguments so far (see below) |
| tool call dropped | a call told as being written that will not arrive under that id                          |
| tool call started | the call                                                                                   |
| tool result       | its result                                                                                 |
| usage             | what the request cost                                                                      |
| done              | the final text                                                                             |
| error             | a plain message, with the raw `detail` behind it                                         |

The request holds:

- CODEX's instructions;
- the conversation so far, as user and assistant turns;
- the tools: their definitions, a `core` set of the same calls for a small window, and a `call(name, args)`.

Today each bundled engine still runs its own tool loop (`direct.ts`, or SmartHarness's task tree), routing every tool
call through CODEX's `call`; moving the loop into CODEX's harness is on [the roadmap](../roadmap/README.md). The
`engine` setting names the one that answers, by the id it is provided under.

## The bundled engines

Both bundled engines (`src/server/engines/`) run on one direct loop (`src/shared/engines/direct.ts`), ported from the
pre-merge assistant. The loop:

- streams each round;
- gives up after 20 rounds, with a last round offered no tools;
- fails a reply that repeats itself.

| Engine              | Reaches                          | Notes                                                                                                      |
| ------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `codex.anthropic` | Claude, through the official SDK | never sends a temperature; never asks for thinking, so streams no reasoning; turns a refusal into an error |
| `codex.openai`    | any OpenAI-compatible endpoint   | streams a reasoning model's `reasoning_content` as reasoning                                             |

Each plugin's settings hold its model, window size, the tools offered and an API key command. The command's first
line of output is the key; it is read for each run and kept nowhere. The engines need Node, so they are bundled where
the store runs, by `load_collectors`, and never in the page.

The window size, the tokens the model reads at once, is the setting `window_size`. It was `context_size` until
2026-11-30: a value stored or declared under that key is read as `window_size` unless that has one of its own
(`with_renamed_settings` in `engines/manifests.ts`), and the next write of the plugins' settings keeps it under the new
key, after which a device not yet updated reads its default context size until it updates.

## Calls being written

A slow model can take a long while to write a tool call's arguments. So the page does not look stuck meanwhile, the
direct loop (`CallsBeingWritten` in `direct.ts`) tells each call as it is written:

- Each chat model reports a call's pieces through the request's `on_tool_call`, the call whole so far each time:
  `codex.openai` from `delta.tool_calls`, `codex.anthropic` from a `tool_use` block's `input_json_delta`.
- The loop sends a `tool_call_writing` event once the call has a name, then at most every 250 ms
  (`writing_interval_in_milliseconds`), the last of it told even while the stream goes quiet.
- Each event carries the id the finished call will have, the name, the last 2,000 characters of the arguments
  (`writing_tail_chars`) and their whole length.
- When the completion ends, a call told under an id it did not finish under, or one that never came, gets a
  `tool_call_dropped`. A failed or stopped stream drops every call still being written before its error.
- A call whose arguments do not parse still arrives as the finished call, with its error result as before.
- `without_key` hides the engine's key in the arguments, and a key's first characters at their end while it is being
  written.

These events are for showing alone: nothing keeps them, logs them or sends them to a model. `codex.smartharness`
does not send them, since its task tree makes its calls through its own bridge.

## Fitting a request into the window

`src/shared/engines/fitting.ts` runs before every round.

**The room for the conversation** is the window size, less:

- the instructions;
- the tool definitions as sent;
- a reserve for the reply: the most wanted, 4,096 tokens, or a quarter of the window, never under 512;
- a margin: 5%, at least 256 tokens.

**Estimating tokens:**

- 2.5 characters a token until the engine reports what a request cost.
- From then on, the estimate follows what that engine, endpoint and model report: a smaller ratio is taken at once, a
  larger one moves it halfway, and it is used at 92% of the ratio so followed.
- A request refused as too large counts at 90% of what it measured (or a quarter fewer characters a token when the
  engine does not say), so it is fitted tighter at once and loosens again as reports show room.
- The estimate is kept in memory while the store runs. Engine settings are the user's alone, so it is not written
  there.

**When the conversation does not fit,** these steps are taken in order until it does:

1. Tool results of earlier rounds are blanked, oldest first. Each becomes a line naming its tool and call id and, when
   `read_tool_result` is offered, how to read it again with that tool.
2. Over-long earlier messages are shortened in their middle, longest first and alike, each keeping at least 1,500
   characters, with the same marker.
3. Whole turns go, oldest first, with one line added to the instructions saying so.
4. The latest round's tool results go.
5. The newest user message is shortened in its middle, with a marker saying how much, for that request alone.

The reply asked for is the most wanted, capped by what is left.

**When nothing is sent:** below 512 tokens left, or when the newest message would keep under 200 characters. The user
is told to raise the window size or start a new conversation.

**When the engine still refuses:** a request refused as too large is fitted again once, with the size the engine
counted (or a quarter fewer characters a token). The loop tells the user, as notices, what was shortened and what was
left out. The stored messages never change, so an over-long message cannot keep a conversation failing.

**Fitting is the last resort.** A long conversation's oldest turns are folded into its summary before fitting would be
needed (see [Rolling compaction](rolling-compaction.md)).

### What the request holds

The loop sends, in order (`request_messages`):

1. The instructions, as a system message.
2. The summary, as a second system message, when there is one.
3. The turns.
4. The user's newest message, with what holds for it alone put before it under a line saying CODEX wrote it
   (`request.volatile`: today's date, the blueprints recalled, the mood and working memory).

Every leading system message counts as fixed.

| Engine | How it sends the system messages |
| ------ | -------------------------------- |
| `codex.openai` | merges the leading system messages into one, instructions first, since many local models' templates take a system message only first |
| `codex.anthropic` | sends each as a block of `system`, with four `cache_control` breakpoints (below) |

`codex.anthropic`'s breakpoints:

- after the instructions (the tools render before them);
- after the summary;
- on the message before the user's newest;
- on the last message.

So each round and each later turn reads what it shares with the one before from the cache. Its usage counts the cached
and cache-written tokens as input, so calibration sees the whole prompt.

**`history_room(request)`:** each direct engine gives the characters left for the summary and the turns, once the
margin, the reply's reserve, the instructions, the tools it would offer and the volatile part are counted, at the
calibrated ratio.

## Tools offered: the core set

The engine offers the core set (`core_tools` in `policy.ts`) when either:

- every offered call's definition and the instructions would take half the window or more (estimated as
  `fitting.ts` does); or
- the plugin's **Tools offered** is **Core set**.

Otherwise it offers every offered call. The core set holds, each with a one-line description and its fields'
descriptions left out:

- the tree's walk reads `list_nodes`, `list_node_items` and `get_node_path`, and `get_item` and `search_index`;
- the source reads `search_collector` and `get_source_item`;
- `add_item` and ten other changes, `move_node` and `merge_nodes` among them;
- the entries' `search_entries`, `get_entry`, `add_entry`, `link_entries` and `unlink_entries`;
- `get_blueprint` and the blueprints' two proposing calls;
- `propose_interest` (with `set_mood` offered alongside `core_tools` by `tool_offer.ts`).

The core set is the same calls under the same policy. A test holds it to a written list, as it does the whole set.

## Failures

`src/server/engines/errors.ts`, on X-App's `explain_endpoint_failure`, puts failures in plain words, with the raw text
as `detail` shown under Details:

- an endpoint that cannot be reached or does not answer in time (named by host and port only);
- a request too large;
- an unknown model;
- a refused key;
- rate limiting;
- a key command that failed (never what it printed);
- a reply cut off at its limit, or one that spent it all thinking;
- anything else: the engine could not answer, with the raw text behind Details.

Text shaped like an API key, and the key itself, never reach a message.

## Choosing the model

The `engines` feature (`src/shared/engines/store.ts`) has no tables. An `Engine` may give `list_models(signal)`, which
`codex.openai` and `codex.smartharness` do with X-App's `list_endpoint_models` (`endpoint_models`):

- `GET <endpoint>/models` (OpenAI's own when the endpoint is empty);
- the key read as for a run (`plugin_key`) and sent only as a bearer token;
- five seconds at most, at most 500 ids.

Each model keeps a `state` when the server says one: a llama.cpp router's `status` (`{ value: "loaded" | "loading" | "unloaded" | "failed" }`, or a plain word), or a `loaded` switch; empty otherwise.

Any failure gives an empty list with a plain `problem` naming the endpoint by host and port, never the key: unreachable,
a refused key, another status, an answer not `{ data: [{ id }] }`, an empty list, or a key command that fails.

| Call                                   | What it does                                         | Notes                                                                                                                                                                  |
| -------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_engine_models(plugin_id)`      | the list, with the model in use and the declared one | open to tokens like `get_assistant_status`; no engine is offered it                                                                                                  |
| `set_engine_model(plugin_id, model)` | sets the model: one line of at most 200 characters   | page-only; kept in the engine's synced settings for the user's own engine, or on this device for a declared one (see [Declared configuration](declared-configuration.md)) |

The page writes the user's own engine's model through its plugin host (`choose_model`), as every other plugin
setting, so the records it writes whole keep it.

**On the page:**

- Settings shows the engines' rows with `EngineSettings` (`src/web/engines/`), laid out as X-App `PluginSettings` but
  with Model as an X-App `ComboField` over the list, kept on Enter, a pick or leaving the field.
- A declared engine's row shows its model the same way, with a button back to the declared one.
- The pane's head (`PaneModel`) shows a compact `Select` of the list beside the engine when there is one, and the model
  as text when not.
- While the chosen model is listed as not loaded (or was just chosen where the server does not say), the head says the
  first reply may take a minute or more to load it.
- The list is asked when the model changes and when a reply ends, not on every change.
- Each kept answer records its engine and model, which the transcript shows under it.
