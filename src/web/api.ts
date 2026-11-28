// The page's one way to the data, whichever host it runs on, a watch every view reloads on when anything changed, here
// or on another page or device, and calls run with their failure shown as a toast.

// ── Imports ──────────────────────────────────────────────────────────────────

import { calls as base_calls, data_watch, page_hooks, set_page_api } from "@x-tech-laboratories/x-app/app/web/page";
import { describe_error } from "@x-tech-laboratories/x-app/web/errors";
import { toast } from "@x-tech-laboratories/x-app/web/react/toasts";

import type { ConversationEvent } from "../shared/conversations/model.ts";
import { conversation_event } from "../shared/page_api.ts";
import type { ContextMethods } from "../shared/store.ts";

// ── Api ──────────────────────────────────────────────────────────────────────

// The base app's page api, which bumps data_watch after each write this page makes and each change from elsewhere,
// typed with CODEX's calls.
export { data_watch, set_page_api };

export const { calls, page, use_data, use_settings } = page_hooks<ContextMethods>();

// Runs as a reply being written moves on, wherever it runs; returns the function that stops listening.
export function on_conversation(listener: (event: ConversationEvent) => void): () => void {
  return page().on_event?.(conversation_event, (data) => listener(data as ConversationEvent)) ?? (() => undefined);
}

// Saves one setting, such as set_setting("refresh_minutes", 30).
export async function set_setting(key: string, value: unknown): Promise<void> {
  await base_calls().set_setting!(key as never, value as never);
}

// ── Failures ─────────────────────────────────────────────────────────────────

// Shows anything thrown as a toast.
export function show_error(error: unknown): void {
  toast(describe_error(error), { tone: "bad" });
}

// Runs a call and shows its failure as a toast, giving undefined back then.
export async function attempt<Result>(work: () => Promise<Result>, done?: string): Promise<Result | undefined> {
  try {
    const result = await work();
    if (done) toast(done, { tone: "good" });
    return result;
  } catch (error) {
    show_error(error);
    return undefined;
  }
}

// Whether a call that answers nothing went through, its failure shown as a toast.
export async function succeeds(work: () => Promise<unknown>, done?: string): Promise<boolean> {
  try {
    await work();
    if (done) toast(done, { tone: "good" });
    return true;
  } catch (error) {
    show_error(error);
    return false;
  }
}
