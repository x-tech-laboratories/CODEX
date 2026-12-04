# Idea: unified X-Tasks-style UI

> [!NOTE]
> An idea to review, not a plan. Pairs with [Modular core and swappable organizer plugins](plugin-organizers.md) and supersedes the current multi-page sidebar layout.

**Goal.** Replace CODEX's cluttered multi-page sidebar with X-Tasks's clean, unified architecture — **"X-Tasks without the task bits"**: one big hierarchical list of everything (contexts and filed items of every kind), all taggable with custom hierarchical tags, filtered by sidebar tag groups and rule tags, and viewable as **List**, **Table**, **Kanban**, **Cards**, or **Graph** — while keeping the right-hand side pane free for the AI Assistant.

## Why change the current UI

Today `src/web/pages.tsx` puts nine separate top-level pages in the sidebar (`Search`, `Inbox`, `Notes`, `Graph`, `Blueprints`, `Guidance`, `Jobs`, `History`, `Working memory`) plus a separate `NodeTree` underneath. That scatters related views across different pages, gives AI-specific tools the same weight as everyday browsing, and makes it harder to slice the same data in different ways.

## Core model: "X-Tasks without the task bits"

Every context and filed item (tasks, notes, emails, bookmarks/URLs, files, apps, chat rooms, RSS feeds/articles, TV series, movies, games) lives in **one unified hierarchy**:

- **No forced task fields.** Items do not have completion checkboxes, due dates, recurrence, priorities, or timers by default. When an item *is* a task from X-Tasks, its task fields appear as kind-specific metadata rather than cluttering bookmarks, movies, or notes.
- **Custom hierarchical tags and tag groups.** Users can create tag groups and nested tags (for example `Area / Work / X-Tech`, `Status / Watching`, `Topic / Homelab`) and apply them to any context or item.
- **Kind and source as first-class attributes.** Every item carries its `kind`, `source` (collector), parent context(s), URL/deep link, timestamps, and source-specific attributes, all usable for filtering, grouping, and sorting.

## Sidebar: hierarchical filters and saved views

Modeled directly on X-Tasks's sidebar:

- **Top views:**
  - **All** — the full hierarchical tree of everything.
  - **Inbox** — unfiled items and organizer proposals waiting for triage.
  - **History** — audit log and one-click Undo.
- **Tag groups and nested tags:** collapsible tree of custom tags; clicking any tag filters the main panel to matching items (preserving hierarchy or flattening as chosen).
- **Rule tags (saved smart views):** sidebar entries backed by declarative predicates over tags and attributes, enabling virtually any custom view without hardcoding pages:
  - `kind = email AND tag = finance`
  - `source = x-media-tracker AND attr.status = watching`
  - `kind = bookmark AND url contains "github.com"`
  - `unfiled = true`
- **Plugin pages (optional):** organizer plugins (e.g., Rules, or AI's Blueprints / Guidance / Working Memory) can contribute a compact collapsible section or settings tab, and disappear completely when disabled.

## Main panel: five switchable views

Any sidebar view (All, Inbox, a tag, or a rule tag) can be displayed in **five main views**, with the chosen view mode, grouping, sort, and columns saved per view:

| View | Best for |
| --- | --- |
| **List** | Default collapsible hierarchical outline of contexts and nested items, with kind icons, tag pills, inline quick-add, and drag-and-drop reparenting. |
| **Table** | Dense structured browsing with configurable columns (title, kind, source, context path, tags, updated, custom attributes) and multi-column sorting. |
| **Kanban (Board)** | Columns grouped by a tag group, `kind`, `source`, or attribute, with drag-and-drop between columns to re-tag or update attributes. |
| **Cards** | Visual grid of rich cards — cover art/thumbnails for movies, TV, games, bookmarks, and files; preview snippets for notes and emails. |
| **Graph** | Interactive relationship graph scoped to the current filtered slice (contexts, multi-parent clones, and explicit links), replacing the standalone Graph page. |

A top toolbar in the main panel provides the **view switcher**, **ad-hoc filter/search bar** (combining FTS5 search with attribute/tag filters), and **sort/group controls**.

## Item details without clashing with the AI side pane

In X-Tasks, clicking a task opens a right-hand details pane. In CODEX, the right-hand side pane is where the optional **AI Assistant** conversation lives, so item details should not fight for that slot.

**Recommended pattern: main-panel page switching**

- Clicking an item or context switches the main panel to its **Detail view** (full metadata, notes/summary, deep-link launch button, parent contexts/clones, tags, linked items, and history).
- A **Back** button at the top (plus `Esc` and browser back/forward history, matching X-Tasks's `back_navigation.ts`) returns to the exact previous view, filter, and scroll position.
- The AI Assistant stays open beside the detail view and automatically inherits the open item/context as its active focus.

**Optional complement: quick-peek popup**

- A lightweight popover/modal (e.g. via keyboard shortcut or quick-edit icon) can handle fast edits — adding tags, moving to a context, or opening an external link — without leaving the List, Table, Kanban, Cards, or Graph view.

## Data model additions needed when taking this up

1. **Tag groups & hierarchical tags** in the core store (`tag_groups`, `tags` with `parent_id`, and `item_tags` / `context_tags`), mirroring X-Tasks's tag model.
2. **Rule tags** (saved filter expressions over `tags`, `kind`, `source`, `context`, `unfiled`, and `attributes`).
3. **Per-view layout persistence** (`list | table | kanban | cards | graph`, group-by field, sort order, visible columns) keyed by sidebar view ID.
4. **Unified view rows** so contexts and filed items share a single filterable, taggable, renderable shape across all five views.
