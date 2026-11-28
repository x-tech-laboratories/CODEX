// Where the assistant's runs live: set once by the host the store runs in, the web server or the desktop daemon, so a
// run started by a call can outlive that call, change data through the store's own calls and stream to open pages.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import type { Caller } from "../caller.ts";
import { host_part } from "../host.ts";
import type { ConversationEvent } from "./model.ts";

// ── Host ─────────────────────────────────────────────────────────────────────

export interface AssistantHost {
  database: () => SqlDatabase;
  // Runs one of the store's calls as the page would, so it is recorded in History and announced like any other.
  call: (method: string, args: unknown[], caller?: Caller) => Promise<unknown>;
  // Tells open pages and devices the conversation's own rows changed.
  announce: () => void;
  // Streams a run's progress to open pages.
  emit: (event: ConversationEvent) => void;
}

export function assistant_host(): AssistantHost {
  return host_part("assistant", "The assistant runs");
}
