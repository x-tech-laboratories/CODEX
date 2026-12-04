# Idea: modular core and swappable organizer plugins

> [!NOTE]
> An idea to review, not a plan. Connects the contextual link manager core with [Modes](modes.md), [Self-maintenance](../../architecture/self-maintenance.md), and [Dreaming state](dreaming-state.md).

**Goal.** Make CODEX's primary function a fast, standalone **contextual link manager** — one place to file, tag, view, and search pointers to tasks, notes, emails, bookmarks/URLs, files, apps, chat rooms, RSS feeds/articles, TV series, movies, and games — and decouple intelligence/automation into **swappable organizer plugins** (such as a deterministic rule-based auto-organizer or the AI assistant).

## Core vs. organizer plugins

CODEX's store (`src/shared/store.ts`) already separates data/collectors from the assistant, which calls the core store through the same `bind_methods()` API as the web UI. Formalizing that split gives three clean layers:

| Layer | Responsibility | Examples |
| --- | --- | --- |
| **Core contextual link manager** *(always on, zero AI)* | Context tree, unified entries, items, custom tags/filters, views (list, table, kanban, cards, graph), FTS5 search, History/Undo, Inbox triage queue, sync | `contexts`, `entries`, `items`, `sources`, `search`, `graph`, `history`, `inbox` |
| **Collector plugins** *(data sources)* | Bring items into CODEX from external apps and services | `X-Tasks`, `Trilium`, `Files`, `Firefox bookmarks`, plus future `X-Mail`, `X-Media-Tracker`, RSS, chat rooms, desktop apps, plain URLs |
| **Organizer plugins** *(swappable / composable automation)* | React to item/context events, organize or triage items, and optionally contribute UI pages or side panes | **Rule-Based Auto-Organizer**, **AI Assistant** |

## Swappable organizer plugins

### 1. Rule-Based Auto-Organizer plugin (zero LLM, deterministic)

- Declarative match → action rules evaluated on item ingest/refresh or on demand:
  - `kind = email` AND `subject contains "invoice"` → file under `Taxes 2026`
  - `kind = bookmark` AND `url matches "github.com/x-tech-laboratories/*"` → file under `X-Tech`
  - `collector = x-media-tracker` AND `status = playing` → file under `Currently Playing`
- Actions can auto-apply (recorded in History with one-click Undo) or stage as proposals in the Inbox for review.
- Zero GPU/RAM cost, instant execution, 100% predictable.
- Contributes a **Rules** page to the sidebar.

### 2. AI Assistant plugin (optional)

- Contributes the **Assistant side pane**, step harness, working memory, blueprints, guidance, curiosity research, engine settings, and [Dreaming state](dreaming-state.md).
- When disabled, all AI UI (side pane, Blueprints, Guidance, Working Memory, Engine settings) is hidden cleanly and CODEX runs purely as a contextual link manager.

### Composable modes

Because both plugins share the same core hooks (`on_item_added`, `on_item_refreshed`, `on_context_changed`) and write/proposal API, the user can run:

1. **Core only:** pure manual contextual link manager with unified search and views.
2. **Core + Rules:** fast, zero-AI auto-organization.
3. **Core + AI:** conversational/agentic assistant.
4. **Core + Rules + AI:** rules handle the obvious 80% deterministically at zero token cost; AI handles ambiguous items, natural-language queries, and overnight dreaming.

## Coupling points to tidy when taking this up

- **Maintenance split:** separate core upkeep (`refresh`, `index`) from AI upkeep (`embed`, `research`, `digest`).
- **Inbox as a core primitive:** keep Inbox triage/proposals usable by any organizer plugin (rules or AI), not hardcoded to assistant runs.
- **Plugin UI slots:** allow organizer plugins to register sidebar routes/nav items, settings panels, and an optional right-hand side pane (such as the AI Assistant).
- **Decouple `after_index_change`:** replace direct `assistant_host().announce()` calls with a general store event emitter.
