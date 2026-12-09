# Container Nodes & Rule-Based Cross-App Auto-Sorting — Implementation Plan

**Status:** Ready to implement (Core = Phase 1; Dedicated Firefox Extension & additional write-back collectors = Phase 2)
**Created:** 2026-12-08

## 1. Goal

Introduce **container nodes** in CODEX: first-class tree nodes representing categories (e.g. PARA — Projects, Areas, Resources, Archives — or any nested hierarchy) that correlate containers across external apps (Firefox bookmark folders, filesystem directories, X-Tasks tags/filter groups, email folders, etc.) and enable **rule-based automatic sorting** managed centrally from CODEX.

Example workflow:
1. A container node `Fun` is bound to Firefox bookmark folder `Bookmarks Menu/Fun`, local folder `~/Files/Fun`, and X-Tasks tag `Fun`.
2. A routing rule says: `collector == "bookmarks"` AND `uri` contains `youtube.com` → target container `Fun`.
3. When a matching bookmark appears (or when routing runs), CODEX files the item under `Fun` and — if external sync is enabled — moves the bookmark into Firefox's `Fun` folder.

---

## 2. Confirmed Design Decisions

1. **Conflict policy (user-configurable setting):**
   - Setting `routing_conflict_policy`: `"priority"` | `"pause_for_review"` (default: `"pause_for_review"` or `"priority"` — expose clearly in Settings and on the Routing page).
   - For **single-home collectors** (where an item can only live in one external container, e.g. Files, Firefox bookmarks, IMAP folders):
     - `"priority"`: first matching rule in the ordered routing list wins.
     - `"pause_for_review"`: when 2+ rules match the same item, do not auto-move; place it in the pending review queue showing the competing rules so the user picks one.
   - For **multi-home collectors** (e.g. X-Tasks tags, Gmail labels) and for CODEX tree filing itself, multiple matching containers can apply simultaneously without conflict.
2. **Central ordered routing list:**
   - Sorting rules live in a central, ordered list (not scattered per container) so evaluation order and priority are explicit and easy to reorder.
   - Each container node's detail view still displays the rules that target it (read-through / quick link).
3. **Configurable apply mode per rule (preview → auto):**
   - Each rule has `mode: "preview" | "auto"` (default `"preview"` when creating a new rule).
   - Users can run a **dry-run preview** for a single rule or the entire list to inspect exact planned CODEX filings and external moves before flipping the rule to `"auto"`.
   - Rules in `"preview"` mode (and paused conflicts) write to a **Pending Moves** queue where moves can be approved or dismissed individually or in bulk.
4. **Phased rollout:**
   - **Phase 1 (Core — implement first):** `container` entry type, cross-app container bindings, central ordered routing rules, conflict policy setting, dry-run preview & pending moves queue, collector write-back hook (`Files` collector first), and UI.
   - **Phase 2 (Follow-up):** Dedicated CODEX Firefox WebExtension (for live `browser.bookmarks.move` + `bookmarks.onCreated`/`onMoved` push events, avoiding `places.sqlite` lock issues), plus X-Tasks and Email write-back.

---

## 3. Architecture & Exact Integration Points

### 3.1 `container` Entry Type (`src/shared/containers/`)

Create a new feature module `src/shared/containers/` following the pattern of `src/shared/blueprints/` and `src/shared/jobs/`:

- **`model.ts`** (page-safe types & constants; no `node:` or DOM imports):
  - `export const container_type = "container";`
  - `export type ContainerSyncDirection = "pull" | "push" | "both";`
  - `export type ContainerRole = "project" | "area" | "resource" | "archive" | "custom";` (optional PARA metadata, default `"custom"`).
  - `export interface ContainerBinding { id: string; collector: string; container_id: string; label: string; direction: ContainerSyncDirection; }`
  - `export interface ContainerAttributes { role: ContainerRole; bindings: ContainerBinding[]; }`
  - `export type RoutingRuleMode = "preview" | "auto";`
  - `export type RoutingConflictPolicy = "priority" | "pause_for_review";`
  - `export interface RoutingRule { id: string; name: string; position: number; enabled: boolean; condition: TagRule; target_node_id: string; mode: RoutingRuleMode; sync_external: boolean; created_at: string; updated_at: string; }`
  - `export type PendingMoveReason = "preview" | "conflict";`
  - `export type PendingMoveStatus = "pending" | "approved" | "dismissed" | "applied" | "failed";`
  - `export interface RoutingActionPreview { item_id: string; item_title: string; collector: string; rule_ids: string[]; target_node_ids: string[]; external_target?: { collector: string; container_id: string; label: string } | null; reason: PendingMoveReason | "auto"; conflict: boolean; }`
  - `export interface PendingMove { id: string; item_id: string; rule_id: string; target_node_id: string; collector: string; external_container_id: string; external_label: string; reason: PendingMoveReason; competing_rule_ids: string[]; status: PendingMoveStatus; error: string; created_at: string; decided_at: string; }`
- **`entry.ts`**:
  - Register `container_type` via `register_entry_type` (`src/shared/entries/types.ts`) with Zod `container_attributes` schema.
  - Decide whether `own_calls` should restrict generic writes or allow standard `move_context` / `change_entry` (note: keep tree drag-and-drop and renaming working smoothly — see `src/shared/contexts/records.ts` and `guard_node_write`).
- **Preset type tag (`src/shared/tags/model.ts` & `src/shared/tags/store.ts`):**
  - Add `preset_containers_tag_id = "type_container"` under `preset_types_group_id` so container nodes appear cleanly in the sidebar `Types` filter group.

### 3.2 Database Schema & Migrations (`src/shared/containers/schema.ts`, `drizzle.config.ts`)

Add Drizzle tables in `src/shared/containers/schema.ts` and generate SQL migrations:
1. **`routing_rules`**:
   - `id` (text PK)
   - `name` (text)
   - `position` (integer)
   - `enabled` (integer, 0/1)
   - `condition_json` (text — serialized `TagRule`)
   - `target_node_id` (text — container node id)
   - `mode` (text — `"preview"` | `"auto"`)
   - `sync_external` (integer, 0/1)
   - `created_at` (text), `updated_at` (text)
2. **`routing_pending_moves`**:
   - `id` (text PK)
   - `item_id` (text)
   - `rule_id` (text)
   - `target_node_id` (text)
   - `collector` (text)
   - `external_container_id` (text)
   - `external_label` (text)
   - `reason` (text — `"preview"` | `"conflict"`)
   - `competing_rule_ids` (text — JSON string array)
   - `status` (text — `"pending"` | `"approved"` | `"dismissed"` | `"applied"` | `"failed"`)
   - `error` (text)
   - `created_at` (text), `decided_at` (text)

> **Note on bindings vs. `context_feeds`:**
> Container bindings with `direction: "pull"` or `"both"` should stay in sync with `context_feeds` (or `sync_feeds` in `src/shared/contexts/feeds.ts` can read pull/both container bindings) so refreshing a container node pulls items from its bound external containers without duplicating feed sync logic.

### 3.3 Collector Write-Back Hook (`src/shared/collectors/collector.ts`)

Extend `Collector` with an optional external container placement capability:

```ts
export interface ExternalContainer {
  id: string;
  label: string;
  kind: string;
}

export interface CollectorContainers {
  // True when an item can only belong to one container in this app (e.g. filesystem, bookmarks, IMAP).
  single_home: boolean;
  // List available containers to bind to a container node (falls back to feeds.list when omitted).
  list?: () => Promise<ExternalContainer[]>;
  // Move/place an item into the target container; returns updated source_id/FoundItem if moving changes its id (e.g. file path).
  place: (source_id: string, container_id: string) => Promise<{ source_id?: string; item?: FoundItem } | void>;
}
```

- Add `containers?: CollectorContainers` to `Collector` and `can_place: boolean` + `single_home: boolean` to `CollectorSummary`.
- **First write-back collector — Files (`src/server/collectors/files.ts`):**
  - `list()`: list directories under configured `folders` (respecting `depth` and `skipped_folders`).
  - `feeds`: optionally also expose folder feeds so `pull`/`both` works for directories.
  - `place(source_id, target_dir)`: validate both `source_id` and `target_dir` sit inside configured allowed `folders` (security boundary!), refuse overwriting an existing file at the destination, move via `rename(source_id, join(target_dir, basename(source_id)))`, and return the new `source_id` + `FoundItem` so CODEX updates its item pointer cleanly.
  - Because moving a file changes its path (`source_id`), add a small helper in `src/shared/contexts/` (or `containers/engine.ts`) to re-key/update the item pointer in `items` and `filed_items` when `place()` returns a new `source_id`.

### 3.4 Routing Engine (`src/shared/containers/engine.ts`)

Reuse CODEX's existing `TagRule` evaluator (`src/shared/tags/rules.ts` or wherever `TagRule` is evaluated — inspect `src/shared/tags/` first):

1. **Evaluation (`preview_routing(database, options?)`):**
   - Inputs: optional `rule_id` (preview one rule) or all enabled rules ordered by `position ASC`, and optional `item_ids` (evaluate specific items, e.g. from an event, or all kept items).
   - For each item, find all matching enabled rules in order.
   - Determine whether the item's collector is `single_home` (from `CollectorSummary`, defaulting to `true` for safety if unknown).
   - Resolve target(s):
     - **Single-home collector with 2+ matching rules targeting different containers:**
       - If `routing_conflict_policy === "priority"`: pick the first matching rule.
       - If `routing_conflict_policy === "pause_for_review"`: mark as `conflict: true`, `reason: "conflict"`, recording all competing `rule_ids`.
     - **Single match or multi-home collector:** evaluate each matching rule with its own `mode` (`"preview"` vs `"auto"`).
   - Skip no-ops (items already filed under the target container AND already in the bound external container when `sync_external` is true).
   - Return `RoutingActionPreview[]` without mutating state.
2. **Execution (`run_routing(database, options?)`):**
   - Runs `preview_routing`.
   - For `"auto"` non-conflict actions:
     1. File the item under `target_node_id` in CODEX (idempotent).
     2. If `rule.sync_external` is true and the target container node has a `"push"` or `"both"` binding for `item.collector` and the collector implements `containers.place`, call `place(item.source_id, binding.container_id)`.
     3. Record history / activity.
   - For `"preview"` actions or `"conflict"` actions:
     - Upsert into `routing_pending_moves` (deduplicating open `pending` rows for the same `(item_id, rule_id, target_node_id)`).
3. **Pending Move Resolution:**
   - `approve_pending_move(database, move_id)` — executes the CODEX filing + optional external `place`, marks `status = "applied"` (or `"failed"` with `error`), and dismisses competing conflict rows for the same item if single-home.
   - `dismiss_pending_move(database, move_id)` — marks `status = "dismissed"`.
   - Bulk `approve_pending_moves` / `dismiss_pending_moves`.
4. **Event Bus Wiring (`src/shared/events.ts`):**
   - Subscribe to `item_appeared` and `item_changed` in `containers_feature` startup (guarding against re-entrant loops when routing itself updates an item).

### 3.5 Settings, Store, API & Page Wiring

- **`src/shared/settings.ts`**: add `routing_conflict_policy` (`"priority"` | `"pause_for_review"`, default `"pause_for_review"`) and `routing_auto_on_refresh` (boolean, default `true`).
- **`src/shared/store.ts`**: register `containers_feature` in `app.features`.
- **`src/shared/api_schemas.ts`** & **`src/shared/page_api.ts`**: expose container CRUD/binding methods, routing rule CRUD + reorder, `preview_routing`, `run_routing`, `list_pending_moves`, `approve_pending_move`, `dismiss_pending_move`, and `list_collector_containers`.
- Ensure MCP / `page_only` lists in tests (e.g. `tests/server/server.test.ts`) are updated for any new methods.

### 3.6 UI (`src/web/containers/` & `NodePage` / `pages.tsx`)

1. **Container Node Widget (`src/web/containers/node_widget.tsx`):**
   - Rendered on `NodePage` when `node.type === "container"` (following `src/web/blueprints/node_widget.tsx` and `src/web/jobs/node_widget.tsx`).
   - Shows PARA role selector (`Project` / `Area` / `Resource` / `Archive` / `Custom`).
   - Shows **Bound App Containers** list with "Add Binding" picker (select collector → pick external container from `list_collector_containers` → select direction `Pull` / `Push` / `Both`).
   - Shows **Inbound Routing Rules** targeting this container with a quick link to the Routing page.
2. **Container Creation:**
   - Allow creating a `Container` node from the tree/unified toolbar alongside `Note`, `Guidance`, etc.
3. **Routing Page (`src/web/containers/RoutingPage.tsx`):**
   - Add navigation entry in `src/web/pages.tsx`.
   - **Header / Controls:** Conflict policy selector (`Ordered priority` vs `Pause for review`), "Run Routing Now" button, "Add Rule" button.
   - **Ordered Rules List:**
     - Reorder controls (up/down or drag-and-drop).
     - Each rule shows: enabled toggle, name, condition summary, target container node, `Sync external` toggle, `Preview` / `Auto` mode toggle, **Preview** button (opens/shows dry-run matched items & planned moves for that rule), Edit (reusing the existing `TagRule` condition editor from `src/web/tags/TagDialogs.tsx`), Delete.
   - **Pending Moves Queue:**
     - Lists pending preview moves and paused conflicts (clearly badging conflicts and showing competing rules).
     - Approve / Dismiss per row and bulk Approve / Dismiss.

---

## 4. Implementation Sequence (Suggested PR Breakdown)

1. **PR 1 — Core data model, `container` entry type, collector write-back hook & Files write-back:**
   - `src/shared/containers/model.ts`, `entry.ts`, `schema.ts`, migrations, `store.ts` (container node + bindings CRUD).
   - `Collector.containers` interface + `Files` collector `containers.list` & `containers.place` with path-confinement security tests.
   - `type_container` preset tag.
2. **PR 2 — Central routing rules, conflict policy, dry-run preview, pending moves & event hook:**
   - `routing_rules` & `routing_pending_moves` store + `engine.ts` (`preview_routing`, `run_routing`, approve/dismiss, single-home vs multi-home conflict resolution, `item_appeared`/`item_changed` listener).
   - Settings (`routing_conflict_policy`, `routing_auto_on_refresh`), `api_schemas.ts`, `page_api.ts`.
   - Unit + integration tests covering priority vs pause-for-review, preview vs auto, idempotency, and end-to-end file move.
3. **PR 3 — UI (`Container` node widget + `RoutingPage`):**
   - `src/web/containers/node_widget.tsx`, `RoutingPage.tsx`, `RuleDialog.tsx` (reusing `TagRule` editor), `pages.tsx` route, `NodePage` integration.
   - Component tests in `tests/web/containers/`.

---

## 5. Phase 2 — Dedicated CODEX Firefox Extension & Additional Collectors

Build after Phase 1 is merged and stabilized:

1. **Dedicated CODEX Firefox WebExtension** (parallels the Thunderbird CODEX add-on):
   - Connects to local CODEX daemon/server with a token.
   - Streams `bookmarks.onCreated`, `bookmarks.onMoved`, `bookmarks.onChanged`, `bookmarks.onRemoved` into CODEX.
   - Exposes live folder listing + `browser.bookmarks.move(id, { parentId })` so the `bookmarks` collector supports `containers.place` without fighting Firefox's `places.sqlite` lock.
   - Toolbar / context menu: "File page into CODEX Container…".
   - Future: correlate Firefox Tab Groups and Multi-Account Containers with CODEX container nodes.
2. **X-Tasks write-back:**
   - Add `containers.place` (`single_home: false`) to the `x-tasks` collector in `src/shared/collectors/bundled.ts` using X-Tasks' `tag_task` API (requires a read/write token instead of read-only).
3. **Email write-back:**
   - Extend the Thunderbird CODEX add-on to accept folder-move commands keyed by `Message-ID`.

---

## 6. Repo Conventions & Verification Checklist

- **Style:** `snake_case` everywhere; plain one-line comments; Halon CSS classes; no `node:` or DOM imports inside `src/shared/`.
- **Untracked files:** Never touch or stage `CODEX/notes.txt`.
- **Direct pushes to `main` are blocked:** Always work on a feature branch and merge via PR after CI passes.
- **Commands to run before opening each PR:**
  - `npm run typecheck`
  - `npm run lint`
  - `npm run build`
  - `npx vitest run --config config/vitest.config.ts` (always pass `--config config/vitest.config.ts` so Halon CSS imports work)
- **Coverage thresholds (`config/vitest.config.ts`):** global V8 floors are `lines: 94`, `statements: 92`, `functions: 90`, `branches: 84`. Keep new modules well-covered so CI passes on the first try.
