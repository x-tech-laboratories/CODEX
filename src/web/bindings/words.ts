// How bindings are said on the page: their directions, the state of their last sync and what a sync did.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { Tone } from "@x-tech-laboratories/x-app/web/react/badges";

import type { Binding, BindingDirection, BindingStatus } from "../../shared/contexts/model.ts";

// ── Words ────────────────────────────────────────────────────────────────────

export const direction_labels: Record<BindingDirection, string> = {
  pull: "← Pull: bring its items in",
  push: "→ Push: place the node's items there",
  both: "⇄ Both ways",
};

export const direction_short: Record<BindingDirection, string> = { pull: "← Pull", push: "→ Push", both: "⇄ Both" };

export const direction_tones: Record<BindingDirection, Tone> = { pull: "info", push: "warn", both: "good" };

// A binding's state as the table shows, filters and groups it: its last sync's, or "never" before its first.
export type SyncState = Exclude<BindingStatus, ""> | "never";

export const sync_states: SyncState[] = ["ok", "partial", "failed", "never"];

export const state_labels: Record<SyncState, [text: string, tone: Tone]> = {
  ok: ["Synced", "good"],
  partial: ["With problems", "warn"],
  failed: ["Failed", "bad"],
  never: ["Not synced", "none"],
};

export function state_of(binding: Binding): SyncState {
  return binding.last_status === "" ? "never" : binding.last_status;
}

// What a binding's last sync did, in a line.
export function binding_report_text(binding: Binding): string {
  if (binding.last_status === "") return "Not synced yet.";
  if (binding.last_status === "failed") return binding.last_error;
  const { joined, left, placed, problems } = binding.last_report;
  const parts = [...(joined || left ? [`${joined} joined, ${left} left`] : []), ...(placed ? [`${placed} placed`] : [])];
  const said = parts.length > 0 ? `${parts.join(", ")}.` : "Nothing changed.";
  return problems.length > 0 ? `${said} ${problems.join(" ")}` : said;
}

// A time CODEX keeps as text, as seconds since 1970 for Age; null for none.
export function epoch_of(iso: string): number | null {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
}
