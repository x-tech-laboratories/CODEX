// The Bindings page: every node's bindings to other apps in one table, opened filtered to a state such as failed.

// ── Imports ──────────────────────────────────────────────────────────────────

import { Icon } from "@x-tech-laboratories/x-app/web/react/icons";
import { PageHeading } from "@x-tech-laboratories/x-app/web/react/layout";
import { Link2 } from "lucide-react";

import { use_data } from "../api.ts";
import { BindingsTable } from "./BindingsTable.tsx";
import { sync_states, type SyncState } from "./words.ts";

// ── Page ─────────────────────────────────────────────────────────────────────

export function BindingsPage({ state = null }: { state?: string | null }) {
  const initial = sync_states.find((each) => each === state) ?? null;
  return (
    <>
      <PageHeading title="Bindings" icon={<Icon icon={Link2} />} subtitle="Nodes tied to groups and containers in other apps: what each pulls in or pushes out, and how its last sync went." />
      <BindingsTable key={initial ?? ""} initial_state={initial as SyncState | null} />
    </>
  );
}

// How many bindings failed when they last synced, beside Bindings.
export function use_failed_bindings(): number | null {
  return use_data((api) => api.list_bindings(null, null)).data?.filter((binding) => binding.last_status === "failed").length || null;
}
