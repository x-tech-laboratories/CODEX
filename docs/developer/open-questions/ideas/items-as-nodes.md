# Idea: external items as nodes

> [!NOTE]
> An idea and migration blueprint to review before schema changes. Builds on the unified tree (where `contexts` merged into `entries`) and the [Unified X-Tasks-style UI](unified-ui.md).

**Goal.** Unify **Nodes** (`entries`) and **External Items** (`items` + `filed_items`) into one universal **Node** model: an external item is simply a regular node (or entity) carrying an `external` attribute (`collector`, `source_id`, `kind`, `uri`, etc.). Everything in CODEX becomes a node — taggable, linkable in the graph, nestable in the tree, and viewable through a single detail page.

## Why unify items into nodes

Today CODEX maintains two parallel worlds for things shown in the same list:

- **Nodes (`entries` + `entry_parents`):** owned by CODEX (`note`, `entity`, `guidance`, `job`, `blueprint`), with typed graph links (`entry_links`), multi-parent cloning (`entry_parents`), and a rich `NodePage`.
- **Items (`items` + `filed_items`):** external pointers (`x-tasks`, `links`, `email`, etc.) filed under nodes, with a separate `ItemDetailPage`, a `target_kind: "node" | "item"` split in `tag_assignments`, and no direct participation in `entry_links` or child nesting.

Unifying them gives:

1. **One mental model:** everything is a node. Native nodes are authored in CODEX; external nodes carry an `external` source pointer and open back in their home app.
2. **First-class graph & tree participation:** an external task, email, book, or web link can hold typed links (`about`, `depends_on`, `related_to`, `same_as`) to people/projects/notes, and can even have child notes or sub-items nested under it.
3. **One multi-parent table:** `filed_items` and `entry_parents` collapse into `entry_parents` (with optional `note` and `via` columns for per-parent context and followed feeds).
4. **One tagging target & one detail page:** `tag_assignments` drops the `target_kind` split (`entry_id` only), and `ItemDetailPage` folds into `NodePage` (showing the external link/source header and synced metadata whenever `external` is present).

## Core design: owned vs. cached fields

The key boundary is keeping **CODEX-owned fields** separate from **collector-owned snapshot fields** so a collector refresh never overwrites user work and never floods sync with noise:

| Layer | Fields | Owner | Synced? |
| --- | --- | --- | --- |
| **Identity & CODEX content (`entries`)** | `id`, `type` (e.g. `item`, `note`, `entity`), `title`, `body` (user notes), `attributes.external` (`{ collector, source_id, kind, uri }`), `sources` (`[collector]`), `status`, `retired_at` | User / CODEX | Yes |
| **Placement (`entry_parents`)** | `child_id`, `parent_id`, `position`, `is_home`, `note` (why it sits under this parent), `via` (feed id when brought by a followed feed) | User / feed | Yes |
| **Volatile collector cache (`item_snapshots` or local columns)** | `snippet`, `external_status`, `detail` JSON, `seen_at`, `found`, `checked_at`, `restates` | Collector | Local cache (updated on refresh; only updates synced `title` when changed) |

### Key behaviors

- **Deterministic IDs:** an external node keeps its deterministic ID (`${collector}:${source_id}`) so re-filing or feed refreshes resolve to the exact same node across devices without duplicates.
- **Privacy screening:** `entries.sources` already tracks which collectors' content an entry carries; setting `sources: [collector]` on external nodes preserves hosted-engine privacy screening automatically.
- **Graph clarity:** `GraphPanel` gets a simple toggle (e.g. `Show external items`, off by default when a view has many feed items) so large followed feeds never drown out the curated knowledge graph, while still allowing any external node to be linked and inspected in the graph.
- **Deletion / disappearance upstream:** if a collector reports an item as gone, its cached `external_status` becomes `"missing"` (and `found = 0`), while the user's CODEX `body`, tags, and links remain intact until retired/removed.

## Interests as research-enabled nodes

`src/shared/interests/` currently duplicates most of `entries` (`topic`, `reason`, `state`, `made_by`, `engine`, `model`, `sources`) and then creates a separate `context_id` node under *"The assistant's interests"* just to hold findings (which in turn use a synthetic `codex.findings` collector).

Instead, **any node can opt into background research** via node attributes:

- `research_enabled: boolean` — toggleable on any node's `NodePage` (paused = `false`, active = `true`).
- `research_query?: string` — optional explicit search query (defaults to the node's `title`, preserving user consent over the exact text sent to a search engine).
- `researched_at?: string` — timestamp of the last research run.

Benefits:

- **Turn any existing topic/project node into a researched interest** with one switch — findings land directly under *that* node instead of a separate hidden context.
- **Unified Inbox & lifecycle:** assistant-proposed interests are just proposed nodes (`status: "proposed"`, `research_enabled: true`) in the same Inbox; pausing flips `research_enabled = false` without losing the node or its findings; dropping retires the node.
- **No synthetic `codex.findings` collector:** findings become ordinary child nodes with source links.

## Phased migration plan

1. **Phase 1 — Schema & dual-read migration (`src/shared/`):**
   - Register the `item` entry type (or allow `external` attribute on any entry type, including `entity`) and add `note` / `via` to `entry_parents`.
   - Add a one-time idempotent migration converting existing `items` + `filed_items` rows into `entries` + `entry_parents` + local snapshot rows, and migrating `tag_assignments` with `target_kind = "item"` to point at the unified entry ID.
   - Keep existing store RPCs (`add_item`, `move_item`, `remove_item`, `list_filed_items`) working as thin wrappers over the unified node store during transition so collectors, MCP tools, and assistant specialists stay green.
2. **Phase 2 — Unified tags, rules & graph:**
   - Simplify `tag_assignments` and rule evaluation (`src/shared/tags/`) to operate on one `NodeSubject` shape.
   - Allow `entry_links` to connect any two nodes (native or external), and add the `Show external items` toggle to `GraphPanel`.
3. **Phase 3 — Unified UI (`src/web/`):**
   - Fold `ItemDetailPage` into `NodePage` (render source badge, external `Open` link, and synced `detail` facts when `external` is set, alongside editable `Body`, `Beneath`, `Links`, and `Tags`).
   - Simplify `UnifiedPage` / `model.ts` (remove `UnifiedEntry` dual-shape plumbing).
   - Keep `+ New` cleanly offering `Note`, `Entity`, and `External link / item` (all creating nodes).
