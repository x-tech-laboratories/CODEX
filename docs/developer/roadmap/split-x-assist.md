# Split Plan: CODEX (Hub & Programmable Sorter) and X-Assist (AI & Harness)

> [!IMPORTANT]
> **Status:** Architecture and key decisions settled on **2026-12-30** (see [Decisions](../decisions/README.md)). Ready for implementation.

## 1. Summary & Motivation

CODEX has grown into two distinct, full-sized applications inside one repository:

1. **CODEX (Information Hub, Programmable Sorter & MCP Broker)** — ~11.5k LOC `src/shared/` + ~7.4k LOC `src/web/`. Daily-driver infrastructure for contexts, nodes, generic human+AI guidance, tags, container routing, deterministic rules, sandboxed cross-app code processors, knowledge graph, local FTS5+vector search, History, and read/write MCP connections to other X-Apps.
2. **X-Assist (AI Assistant, Step Harness & Eval Workbench)** — ~14.5k LOC `src/shared/` + ~4.4k LOC `src/web/` + `evals/` + `models/`. Rapidly evolving agentic workbench for conversations, step-at-a-time harness, working memory, specialists, Modes/Loop, SmartHarness fold-in, engines, Action Policy & Inbox, Privacy screening & hosted log, Blueprints, scheduled Jobs, Mood (RoboBuddy), Curiosity/Interests, and Web tools.

Splitting them lets CODEX stay lightweight, fast, and rock-solid across all devices while X-Assist iterates rapidly on the harness, Modes/Loop, and evals on the GPU host—while keeping both apps **fully decoupled** (either works standalone) and seamlessly paired through a single MCP connection (`X-Assist → CODEX → everything else`).

---

## 2. Settled Decisions (2026-12-30)

1. **Split into two X-Apps:** **CODEX** remains the Hub / Linking / Context Management & Programmable Sorter X-App. All AI, harness, assistant, and eval components move into a new X-App named **X-Assist** (`id: "x-assist"`, `env_prefix: "X_ASSIST"`, link scheme `x-assist://`, token prefix `xa`, separate server/peer/local-MCP ports—check sibling X-Apps before picking final port numbers).
2. **Generic `guidance` in CODEX; `blueprints` in X-Assist:**
   - Context guidance in CODEX is made **generic for humans and AI alike** (like descriptions, conventions, and tags on contexts/nodes/linking), exposed over MCP so X-Assist and any other AI client (Claude, Antigravity, etc.) reads it automatically.
   - AI-specific tool/specialist instructions and **Blueprints** (taught multi-step LLM workflows requiring judgment and cross-app orchestration) move to **X-Assist**.
3. **Deterministic Rules Engine & Custom Code Processors in CODEX:**
   - CODEX unifies/evolves its existing `tags` (Rule Tags), `containers` (routing rules + pending moves), and `maintenance`'s `file` job into a first-class **Deterministic Rules Engine** (similar to Ultimate Bookmarks Manager / X-Tasks) that can file, tag, catalog, and relocate items **both inside CODEX and in external apps** (e.g., moving matching emails to an X-Mail folder).
   - For deterministic cross-app transformations that declarative rules cannot express (e.g., extracting fields from an invoice into a Trilium note and an X-Budget line item), CODEX supports **sandboxed Custom Code Processors** that call connected apps' MCP tools with zero LLM cost.
   - X-Assist can graduate repeatable patterns by proposing new deterministic rules or custom code processors into CODEX over MCP.
4. **CODEX as Writable MCP Broker, Decoupled Both Ways:**
   - CODEX holds read/write MCP connections to external X-Apps (X-Mail, X-Tasks, X-Budget, Trilium, etc.) and brokers their tools over CODEX's MCP server with **per-source namespaces**.
   - Paired mode uses a single connection: `X-Assist → CODEX → everything else`.
   - Standalone mode works in both directions: CODEX runs completely without X-Assist, and X-Assist retains its own MCP client (`@x-tech-laboratories/x-app/mcp_servers`) so it can connect directly to any MCP server without CODEX.
5. **Security guarantees preserved across the split:**
   - Rules and custom code processors submitted to CODEX over MCP land as **proposed / pending approval at CODEX's own page** before they can run—an MCP token can never auto-activate a rule or script.
   - CODEX exposes brokered tools with clear per-source namespaces (e.g. `x-mail`, `x-tasks`, `x-budget`), so X-Assist's Action Policy, untrusted-content tainting, hosted-engine screening, and hosted log continue to enforce per-source rules.

---

## 3. Target Architecture

![CODEX and X-Assist: the external apps and sources, the parts of each app and the MCP connections between them](../diagrams/split-x-assist.png)

---

## 4. Feature Ownership & Exact Coupling Audit

### 4.1 Stays in CODEX

| Feature (`src/shared/` & `src/web/`) | Target Role in CODEX | Exact Coupling to Remove / Adapt |
| --- | --- | --- |
| `contexts` | Tree of contexts/nodes, Global root, item pointers | Remove `conversation_collector` imports in `contexts/missing.ts` & `contexts/records.ts` |
| `entries` | Typed nodes (`note`, `item`, `entity`, generic `guidance`), links, references | Remove `conversation_collector` import in `entries/records.ts`; drop AI-only entry types (`blueprint`, `job`, `interest`) |
| `guidance` *(generic subset)* | Human + AI context descriptions, conventions, linking docs | Strip AI prompt/tool-guidance framing; keep generic context & linking docs exposed via MCP |
| `tags` | Hierarchical Tag Groups & Rule Tags | Feeds into Deterministic Rules Engine |
| `containers` | Container nodes, routing rules, pending moves | Unify/evolve with `tags` Rule Tags & `file` maintenance into the **Deterministic Rules Engine** |
| `rules` + `processors` *(new/evolved)* | Deterministic Rules Engine (CODEX + external apps) & Sandboxed Custom Code Processors | Page-only approval for MCP-proposed rules & scripts |
| `unified` (`src/web/unified/`) | Primary X-Tasks-style hub view (`All`) | Strip any assistant-pane hooks |
| `graph` | Knowledge graph view, entity links, rule-based proposals | Remove `conversation_messages` import in `graph/records.ts` |
| `search` & `embedders` | Per-device FTS5 + local vector search index | Remove `conversations`, `engines` (`is_hosted`), and `privacy` imports in `search/search.ts`, `search/embedding.ts`, `search/documents.ts` (keep local embedders only, or simple per-source flag) |
| `collectors` + `sources` + `mcp` | Read/write MCP connections to source apps, 4 item calls, **MCP Broker** | Remove `engines` and AI `tools` plugin coupling in `collectors/host.ts` & `collectors/tool_plugins.ts`; expose connected app tools over CODEX's MCP server with per-source namespaces |
| `items` | Exposes CODEX's own nodes/entries via the 4 item calls | Remove `conversations` and `blueprints` branches in `items/store.ts`; keep generic `guidance` |
| `history` | Undo & version history for contexts/entries | Already clean |
| `declared` | NixOS declarative config | Remove `engines`/`tools` declarations; keep collectors, embedders, MCP source connections |
| `maintenance` *(deterministic subset)* | `refresh`, `index`, `embed`, `references`, `restatements`, `tidy`, `file` (all `uses_model: false` jobs) | Remove `research`, model/token budgets, and `policy`/`conversations` coupling; route pending changes to CODEX's Routing/Proposals review view |
| `extensions/firefox/` | Browser collector extension | Stays in CODEX |

**Dependencies to remove from `CODEX/package.json` after split:** `@anthropic-ai/sdk`, `openai`, `@x-tech-laboratories/robobuddy`.

### 4.2 Moves to X-Assist

| Feature (`src/shared/`, `src/web/`, `src/server/`) | Role in X-Assist | Adaptation Needed |
| --- | --- | --- |
| `conversations` + `web/assistant` | Chat, step-at-a-time harness, working memory, specialists, rolling compaction, future Modes/Loop | Replace direct imports of CODEX's `contexts`, `entries`, `search`, `graph` with MCP calls to CODEX (plus a `codex` specialist and optional CODEX context picker in UI) |
| `engines` (+ `server/engines`) | Anthropic, OpenAI-compatible, local GGUF, SmartHarness engine (until fold-in completes) | Self-contained in X-Assist |
| `policy` | 4-level Action Policy (`restricted`, `proposal`, `auto`, `background`) & proposal queue | Proposals wrap MCP tool calls (including CODEX calls and CODEX-brokered app tools) |
| `privacy` | Hosted-engine screening, untrusted-content tainting, hosted log | Keyed by MCP server + brokered source namespace (e.g. `codex/x-mail`) so per-app trust & hosted marks still work |
| `inbox` | Unified approval & review queue for proposals, blueprints, interests, failed runs, digests | Cleanly AI-only (remove CODEX entry/link proposal branches) |
| `jobs` | Scheduled & event-triggered assistant runs | Own table in X-Assist store; references CODEX node URIs when scoped |
| `blueprints` | Taught multi-step AI workflows recalled into runs | Own table + lightweight local recall in X-Assist |
| `guidance` *(AI subset)* | Tool/plugin/specialist instructions (combined with MCP server instructions) | Context guidance is fetched from CODEX over MCP when connected |
| `interests` | Curiosity topics & budgeted web research | Saves findings locally in X-Assist or files them into CODEX via MCP |
| `mood` | RoboBuddy face & fading mood state | Self-contained in X-Assist |
| `tools` (+ `server/tools`) | Bundled tool plugins (Web search/fetch) | Self-contained in X-Assist |
| `mcp` | MCP client (`@x-tech-laboratories/x-app/mcp_servers`) | Connects to CODEX as one MCP server (getting CODEX + brokered apps) and/or directly to standalone MCP servers |
| `prompts` | All model-facing prompt templates (`prompts.json`) | Self-contained in X-Assist |
| `maintenance` *(AI subset)* | `research`, `digest`, future Modes/Loop background memory review | Operates on CODEX over MCP within daily model/token budgets |
| `evals/` & `models/` | 14-scenario eval bench, `messy_tree`, local GGUFs | Moves completely to X-Assist; bench tests against a fixture CODEX MCP server |

---

## 5. CODEX ↔ X-Assist MCP Contract

When X-Assist connects to CODEX over MCP:

| Capability | CODEX MCP Calls | Notes |
| --- | --- | --- |
| **Tree & nodes** | `list_contexts`, `get_context`, `list_entries`, `get_entry`, `add_entry`, `change_entry`, `move_entry`, `add_item`, `tag_*` | Replaces direct DB access in `conversations`/harness; CODEX `History` records all writes |
| **Search** | `search` (FTS5 + vector fused, scoped to node + descendants) | X-Assist delegates knowledge search to CODEX instead of maintaining a duplicate index |
| **Generic guidance** | `list_guidance`, `get_guidance`, `set_guidance` | Human+AI context descriptions and linking conventions |
| **Graph & links** | `list_links`, `link_entries`, `unlink_entries` | Graph specialist & background review |
| **Rules & processors** | `list_rules`, `propose_rule`, `list_processors`, `propose_processor` | External MCP submissions always create *proposed* rules/scripts requiring page-only approval in CODEX |
| **Brokered app tools** | Namespaced tools from CODEX's connected apps (e.g. `broker_<source>__<tool>` or equivalent per-source prefix) | Preserves source identity so X-Assist's Action Policy & Privacy screening enforce per-app trust/hosted marks |
| **Deep links** | `codex://context/<id>`, `codex://entry/<id>`, `x-assist://conversation/<id>` | Cross-app navigation between CODEX and X-Assist |

---

## 6. Staged Implementation Plan

Execute in small, green-CI stages so CODEX never breaks:

1. **Stage 1 — Scaffold `X-Assist` repository** (sibling directory `../X-Assist`, standard X-App layout: `src/shared/`, `src/web/`, `src/server/`, `src/daemon/`, `src/main/`, `nix/`, `config/`, `tests/`, `docs/`). Verify `npm run typecheck && npm test && npm run lint` on empty X-App skeleton.
2. **Stage 2 — Add MCP Broker & generic guidance surface in CODEX** so CODEX exposes:
   - Its existing tree/entries/tags/search/graph/guidance calls cleanly over MCP.
   - Connected source apps' tools over CODEX's MCP server with per-source namespaces.
3. **Stage 3 — Port AI features into `X-Assist`:**
   - Move `prompts`, `engines`, `tools`, `privacy`, `mcp`, `mood`, `policy`, `blueprints`, `interests`, `jobs`, `conversations` (step harness, working memory, specialists, compaction), `inbox`, AI `maintenance`, `evals/`, and `models/` into `X-Assist`.
   - Rewire `conversations`/harness/specialists to call CODEX via MCP (with a fixture CODEX MCP server in tests and `evals/bench/`).
   - Add per-namespace privacy/policy handling for brokered tools from CODEX.
   - Verify `npm run typecheck && npm test && npm run lint` and `evals/bench/`.
4. **Stage 4 — Prune AI features from `CODEX`:**
   - Remove moved AI features from `CODEX/src/shared/`, `CODEX/src/web/`, `CODEX/src/server/`, `CODEX/tests/`, `CODEX/evals/`, `CODEX/models/`.
   - Sever the remaining hub-to-AI imports listed in Section 4.1.
   - Clean up `CODEX/src/shared/store.ts`, `CODEX/tests/shared/layers.test.ts`, `CODEX/src/app.tsx`, `CODEX/src/web/views.tsx`, and `CODEX/package.json`.
   - Verify `npm run typecheck && npm test && npm run lint` and update `CODEX/docs/`.
5. **Stage 5 — Build out CODEX's Programmable Sorter** (Deterministic Rules Engine unifying `tags` Rule Tags + `containers` routing + external app actions, plus sandboxed Custom Code Processors with page-only approval).
6. **Stage 6 — Continue AI roadmap in `X-Assist`** (Modes & Loop, remaining SmartHarness fold-in, real-model evals).
