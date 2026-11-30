# The SmartHarness engine

[How CODEX is put together](../architecture.md) › [The assistant](assistant.md)

An experimental engine that works each message as SmartHarness's task tree, one narrow step per model call. It uses
only CODEX's tools, under the same policy, and keeps nothing of its own.

**Code:** `src/server/engines/smartharness.ts`, `src/server/engines/tool_bridge.ts`, `stubs/node-llama-cpp`

Built 2026-11-27 on doc 4's step 9.

```mermaid
flowchart LR
  Run["CODEX run"] --> Tree["TaskTreeRun<br/>no knowledge store"]
  Tree -- "harness_model" --> Client["make_openai client"]
  Client --> Endpoint[("llama.cpp / Ollama")]
  Tree -- "mcp__codex__name" --> Bridge["tool_bridge.ts<br/>MCP on 127.0.0.1"]
  Bridge -- "call" --> Run
  Run --> Policy["Action policy,<br/>screen, hosted log"]
  Tree -. "refused" .-> Builtins["no_builtin_toolbox"]
```

| Piece  | CODEX gives it                                           | SmartHarness's own, not used          |
| ------ | -------------------------------------------------------- | ------------------------------------- |
| Model  | `harness_model` over `make_openai`                   | GGUF via `node-llama-cpp` (stubbed) |
| Tools  | the run's offered tools through the `codex` MCP server | web, file and test tools              |
| Memory | none (`null`)                                          | knowledge store, skills, agents       |

## The plugin and its settings

`codex.smartharness` is bundled by `load_collectors` beside the two direct engines and is off until its row is turned
on (`enabled_by_default: false`). It provides the engine `smartharness`, labelled SmartHarness. Its settings:

- endpoint and model, as for `codex.openai`;
- context size;
- the longest step (`max_tokens`, at most half the context);
- levels of subtasks, most tasks and tool calls a task, each held within what SmartHarness accepts (`harness_limits`);
- the tools offered;
- an API key command, read for each run as for the others.

`is_local()` is `is_local_endpoint` of its endpoint.

## Loading SmartHarness

SmartHarness is loaded on first use:

- The package (`@x-tech-laboratories/smartharness`, a git dependency pinned to a commit, with its `dist/` committed) is
  imported by `run`, so CODEX starts without loading it. A failed import is an error saying it is not installed.
- Its dependency `node-llama-cpp` is overridden by the stub in `stubs/node-llama-cpp` (root dependency
  `file:./stubs/node-llama-cpp`, override `$node-llama-cpp`), which throws if loaded. The harness imports it only to
  run a GGUF file, which this engine never asks.
- So CODEX's install grows by about 9 MB and 70 packages, rather than the 775 MB of llama.cpp builds (linux x64 with
  its CUDA and Vulkan builds).
- `package.json` also lists SmartHarness's own runtime dependencies (`@modelcontextprotocol/sdk` 1.x, `sqlite-vec`,
  `yaml`). The nix builds prune with importNpmLock's patched lock and copy each linked dependency out of its store
  path, and prune keeps only what a root package names.

## The model

The model is CODEX's `ChatModel` from `make_openai` (the `codex.openai` client), adapted by `harness_model` to
SmartHarness's `ChatModel`:

- messages and tool calls are converted both ways;
- `tool_choice: "none"` sends no tools;
- a step's `response_format.schema` is sent as the request's `json_schema`, which `openai_request` puts in
  `response_format: { type: "json_schema" }` for llama.cpp's server and Ollama to hold as a grammar;
- each completion's usage is a `usage` event, so every model call is a round to a background job's limits.

## The run

The run is SmartHarness's exported `TaskTreeRun`, not `executeTaskTree`, which always builds SmartHarness's own toolbox
and knowledge store from its settings. It is given:

- **request:** the newest user message;
- **`instructions`:** CODEX's instructions, followed by as many earlier turns as fit, newest kept first and each
  shortened to 1,500 characters (`harness_input`). Both take at most 40% of the context at 2.5 characters a token.
  Instructions alone over that are an error asking for a larger context; a notice says when turns are left out;
- **knowledge store:** none (`null`), so it recalls, records and queues nothing;
- **agents:** none;
- **mode** `auto`, **trust** `user` (CODEX's policy lowers a tainted run itself);
- file writes and tests off, `confirmActions` off and no clarification callback, so a question the tree would ask
  becomes a stated assumption;
- the abort signal.

A subclass returns no skills for any task, so no guide file under the user's config folder is read, and no search
results, so its automatic web search never runs.

## Tools through one MCP server

Tools reach the tree only as one MCP server, `codex` (`tool_bridge.ts`):

1. The run's offered tools (`offered_tools` with the plugin's tool set) are served by `@modelcontextprotocol/server` on
   `127.0.0.1`, at a port the system picks.
2. The server sits behind a bearer token of 32 random bytes made for the run, refuses any other path, and is closed
   when the run ends.
3. SmartHarness names the tools `mcp__codex__<name>` and offers them to tasks that act.
4. Each call goes through the run's `call`, so the action policy, fencing, tainting, screening and the hosted log apply
   as for every engine. It is streamed as `tool_call` and `tool_result` events, the call reaching the run's record
   before the policy decides it.

In place of SmartHarness's toolbox the run gets a stand-in with no tools (`no_builtin_toolbox`) that refuses any name
(`web_search` finds nothing), so its web, file and test tools are never offered and cannot run. Two tests hold this:

- one fails if any model request offers a tool not in the run's list;
- another checks that the model naming each built-in runs nothing.

## Events

- Each step's label (`Task 1.2 · Deciding`) and what it streams are `reasoning`, so the Thinking row shows the tree
  working; a reasoning model's own thinking is too.
- The answer is one `text` and `done`, after a `notice` saying how many tasks met their deliverable and how many model
  calls it took.
- A stop is "Stopped.".
- A model failure is put in plain words by `explain_failure`, with keys hidden; SmartHarness's own refusals are said as
  they are.
