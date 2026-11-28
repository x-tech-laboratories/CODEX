// What the tray shows above the base app's Show, Quit and Quit completely, worked out apart from Electron: the Inbox
// with how many things wait in it, and the top-level contexts to open.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { TrayTools } from "@x-tech-laboratories/x-app/app/desktop";
import { tray_groups, type TrayRow } from "@x-tech-laboratories/x-app/electron/tray";

import type { ContextSummary } from "../shared/contexts/model.ts";

// ── Shapes ───────────────────────────────────────────────────────────────────

export interface TrayState {
  contexts: ContextSummary[];
  // How many things wait for the user in the Inbox.
  waiting: number;
}

// How many contexts the menu lists.
const most_contexts = 8;

// ── Menu ─────────────────────────────────────────────────────────────────────

// The Inbox with how many things wait, then the top-level contexts in their order, each opening the window on it.
export function tray_view(state: TrayState, open: (route: string) => void): { tooltip: string; rows: TrayRow[] } {
  const inbox: TrayRow = { kind: "item", label: state.waiting > 0 ? `Inbox (${state.waiting} waiting)` : "Inbox", run: () => open("#/inbox") };
  const context_rows = state.contexts
    .filter((context) => context.parent_id === null)
    .slice(0, most_contexts)
    .map((context): TrayRow => ({ kind: "item", label: context.name, run: () => open(`#/context/${context.id}`) }));
  return {
    tooltip: state.waiting > 0 ? `CODEX · ${state.waiting} waiting in the Inbox` : "CODEX",
    rows: tray_groups([inbox], context_rows),
  };
}

// The rows read from the daemon the window works on.
export async function tray_rows({ call, open }: TrayTools): Promise<{ tooltip: string; rows: TrayRow[] }> {
  const [contexts, waiting] = await Promise.all([call("list_contexts"), call("get_inbox_count")]);
  return tray_view({ contexts: contexts as ContextSummary[], waiting: Number(waiting) || 0 }, open);
}
