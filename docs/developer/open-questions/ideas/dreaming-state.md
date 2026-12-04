# Idea: dreaming state

> [!NOTE]
> An idea to review, not a plan. Connects [Modes](modes.md) (Background Mode) with [Self-maintenance](../../architecture/self-maintenance.md).

**Goal.** Separate interactive responsiveness from deep overnight maintenance. During the day, CODEX answers with a small, fast, GPU-resident model (for example `bonsai-9b` in ~3 GiB VRAM at ~35 tok/s). When the user is away or asleep, CODEX enters a **dreaming state**: it swaps to a larger, slower hybrid GPU+CPU model (for example a MoE model like `Qwen3-30B-A3B` with experts offloaded to system RAM) where token latency does not matter, uses that stronger reasoning to tidy memory, catch errors, and validate facts online, and hands back a short morning digest.

## Why two model profiles

A 4 GiB GPU forces a trade-off between speed and depth:

| Profile | When it runs | Model shape | Priority |
| --- | --- | --- | --- |
| **Interactive** | Active conversation / daytime | Small dense or ternary model, 100% GPU-resident (`bonsai-9b`, ~3 GiB VRAM) | Low latency, instant tool routing |
| **Dreaming** | Idle stretches / scheduled quiet hours | Larger MoE model, hybrid GPU+CPU (`Qwen3-30B-A3B`, `-ot ".ffn_.*_exps.=CPU"`) | Higher reasoning quality, overnight throughput |

Today CODEX's background jobs (`research`, scheduled jobs) reuse the same active engine as interactive chat. Adding an optional **dreaming engine profile** (separate endpoint/model, or a model swap on a `llama-server` router) lets overnight work benefit from a much stronger local model without slowing down daytime replies or hitting hosted APIs.

## Lifecycle and preemption

1. **Entering the dreaming state:** Triggered when either:
   - the clock is inside a configured quiet window (for example `00:00`–`06:30`), or
   - no foreground conversation has run for an idle threshold (for example 45 minutes), and the user has not paused background work.
   - A manual **Dream now** / **Pause** control lives under Settings → Assistant → Background work.
2. **Safe model swap (never double-load VRAM):** Before the dreaming model loads, the interactive model is unloaded (or switched via `llama-server`'s router API) so two models never compete for 4 GiB VRAM.
3. **Instant wake-up (`gave_way`):** The moment a foreground conversation starts, CODEX's `on_foreground_run` hook (`src/shared/conversations/run.ts`) aborts the active dreaming step immediately as `gave_way` (without burning the daily budget), saves its checkpoint, and switches back to the fast interactive model.

## What CODEX does while dreaming

Dreaming runs as an ordered sequence of small, budgeted, checkpointed passes — each reading a bounded slice of work and never modifying external apps:

1. **Daily conversation & working-memory harvest**
   - Reads the day's finished conversations and working-memory notes/decisions that have not been reviewed yet.
   - Extracts durable user preferences, project updates, or decisions into candidate `memory` or `guidance` entries, staged as proposals in the Inbox (never silently applied).
2. **Error correction & contradiction audit**
   - Inspects broken references and restated-content flags already produced by `references` and `restatements` (`src/shared/maintenance/memory_checks.ts`).
   - Checks entries within the **same node/project** for direct factual contradictions (conflicting dates, numbers, or statuses) and stages a concise resolution proposal with side-by-side citations.
   - Runs deterministic grounding checks (`harness_verify.ts`: uncited URLs, unsupported dates/versions) over stored findings to catch stale or ungrounded claims.
3. **Online fact validation & curiosity research**
   - Re-checks aging findings whose sources have expired, and runs the existing `research` job for accepted `interests` using the stronger dreaming model for cleaner synthesis.
   - All fetched pages and search snippets pass through `untrusted_block` (`remove_instructions`), and findings stay isolated in their research context.
4. **Morning digest ("What I dreamed about")**
   - Collates the night's work into one short Inbox digest: facts verified, contradictions or memory updates proposed, new findings saved, and any budget caps hit — ready to surface naturally on the next open conversation (as sketched in [Modes](modes.md)).

## Explicit anti-goals (lessons learned)

- **No aggressive automatic topic linking.** Earlier semantic consolidation linked unrelated topics together and created cleanup noise in the graph. Dreaming must **not** run broad fuzzy-similarity auto-linking across unrelated nodes. Any proposed link or merge must require high-precision evidence (shared external ID, exact alias, or explicit co-reference in a user note) and must always wait in the Inbox.
- **No Inbox flooding.** Cap total proposals staged per dreaming session (for example, at most 5–10) so morning review takes seconds rather than becoming a chore.
- **No silent mutations to external apps.** The action policy holds identically to interactive and background runs.

## Safety, budgets, and checkpoints

- **Budgets:** Per-night caps on wall-clock time, model calls, tokens, web requests, and staged proposals — reusing `maintenance.jobs` budget bounds (`src/shared/maintenance/model.ts`).
- **Checkpoints:** Each pass persists a cursor (last reviewed conversation/entry timestamp or ID) so an interrupted or preempted run resumes from the next item rather than repeating completed work.
- **Local-only by default:** Like `research`, dreaming runs only on a local engine unless the user explicitly enables hosted background runs (`background.hosted`).

## How it maps onto CODEX today

| Piece | Existing CODEX foundation | What dreaming adds |
| --- | --- | --- |
| Loop & scheduling | `src/shared/maintenance/loop.ts`, `src/shared/jobs/` | Quiet-hours / idle-threshold trigger and pass ordering |
| Preemption | `on_foreground_run`, `give_way`, `wait_for_background_yield` (`run.ts`) | Aborts active dreaming pass immediately when user chats |
| Model selection | `codex.openai` + `list_engine_models` (`llama-server` router states) | Separate dreaming model/endpoint setting + swap lifecycle |
| Safety & grounding | Action policy, Inbox proposals, `untrusted_block`, `harness_verify.ts` | Nightly proposal cap + contradiction/grounding audit passes |
| Morning summary | `digest` maintenance job (`src/shared/maintenance/jobs.ts`) | Dedicated dreaming summary section in the Inbox digest |
| Face / UI | `src/shared/mood/`, `Mascot.tsx` | Optional sleepy/dreaming face state ([More states on the face](face-states.md)) |

## Open questions to settle before building

1. **Model swapping mechanism:** Use `llama-server`'s router mode (single server that loads/unloads models on demand, already supported by CODEX's `list_engine_models` loaded/unloaded state), or have CODEX manage/signal an external `llama-server` service?
2. **Schedule vs idle:** Should dreaming run only during scheduled overnight quiet hours, or also during long daytime idle stretches (which would incur a ~5–10 s model swap if the user returns mid-dream)?
3. **Nightly proposal cap:** What default cap (for example 5 or 10 proposals per night) feels useful without cluttering the Inbox?
4. **Scope of contradiction checks:** Restrict contradiction checks strictly to entries under the same node/project, or also include Global guidance/memory?
