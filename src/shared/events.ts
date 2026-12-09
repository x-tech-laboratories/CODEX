// In-process event bus for CODEX and source-app refresh events that can wake event-triggered background jobs.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

// ── Types ────────────────────────────────────────────────────────────────────

export const source_app_events = ["item_appeared", "item_changed", "item_missing"] as const;
export type SourceAppEvent = (typeof source_app_events)[number];

export const codex_events = ["conversation_ended", "entry_added", "entry_changed", "proposal_decided"] as const;
export type CodexEvent = (typeof codex_events)[number];

export type JobEventSource = "source_app" | "codex";
export type JobEventKind = SourceAppEvent | CodexEvent;

export interface AppEvent {
  source: JobEventSource;
  event: JobEventKind;
  collector?: string;
  node_id?: string;
  entry_type?: string;
  ref_id?: string;
  detail?: string;
  at?: string;
}

export type AppEventListener = (database: SqlDatabase, event: AppEvent) => void;

// ── Bus ──────────────────────────────────────────────────────────────────────

const listeners = new Set<AppEventListener>();

export function on_app_event(listener: AppEventListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function emit_app_event(database: SqlDatabase, event: AppEvent): void {
  for (const listener of listeners) {
    try {
      listener(database, event);
    } catch {
      // Event listeners never break the originating write.
    }
  }
}
