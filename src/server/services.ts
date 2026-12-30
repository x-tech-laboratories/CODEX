// What CODEX runs beside its calls on every host, the web server and the desktop daemon alike, as X-App
// starts and stops it: the collectors, the declared configuration, the refreshes, the search index, the maintenance
// and the assistant's jobs, the assistant itself, and on the desktop the notifications.

// ── Imports ──────────────────────────────────────────────────────────────────

import { existsSync, readFileSync, renameSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { Notifier } from "@x-tech-laboratories/x-app/agent/desktop_notify";
import { backup_schedule_key } from "@x-tech-laboratories/x-app/app/define";
import { read_desktop_settings } from "@x-tech-laboratories/x-app/app/protocol";
import type { DaemonToolsOf } from "@x-tech-laboratories/x-app";
import type { HostContext } from "@x-tech-laboratories/x-app/app/services";
import { read_backup_schedule } from "@x-tech-laboratories/x-app/backups";
import { read_setting, write_setting } from "@x-tech-laboratories/x-app/settings";

import type { RefreshReport } from "../shared/contexts/model.ts";
import { set_bookmark_bridge_emitter } from "../shared/containers/bookmarks_bridge.ts";
import { stop_all_runs } from "../shared/conversations/run.ts";
import type { JobRun } from "../shared/jobs/model.ts";
import { keep_running_jobs } from "../shared/jobs/runner.ts";
import { keep_maintaining } from "../shared/maintenance/loop.ts";
import { conversation_event } from "../shared/page_api.ts";
import { keep_indexing } from "../shared/search/indexer.ts";
import { open_index } from "../shared/search/index_tables.ts";
import { desktop_settings } from "../shared/settings.ts";
import { after_index_change, start_assistant } from "../shared/store.ts";
import { load_collectors } from "./collectors/index.ts";
import { keep_declared } from "./declared.ts";

// ── Moving in ────────────────────────────────────────────────────────────────

// An older CODEX kept this host's backup schedule in a file beside the database; it moves into the base app's
// setting, which never syncs, once.
export function move_backup_schedule(context: Pick<HostContext, "database" | "profile">): void {
  const file = join(context.profile, "backup-schedule.json");
  if (!existsSync(file)) return;
  if (read_setting(context.database(), backup_schedule_key) === undefined) write_setting(context.database(), backup_schedule_key, read_backup_schedule(JSON.parse(readFileSync(file, "utf8"))));
  renameSync(file, `${file}.moved`);
}

// ── Notifications ────────────────────────────────────────────────────────────

// What a finished run left waiting, in a line, or nothing when it left nothing.
export function waiting_words(run: JobRun): string {
  if (run.outcome === "error") return `“${run.title}” failed: ${run.note}`;
  if (run.outcome === "limit") return `“${run.title}” stopped at a limit.`;
  if (run.proposed.length > 0) return `“${run.title}” proposed ${run.proposed.length === 1 ? "a change" : `${run.proposed.length} changes`} for you to decide.`;
  return "";
}

interface Notices {
  on_refresh_report?: (report: RefreshReport) => void;
  on_job_finished?: (run: JobRun) => void;
}

// The desktop tells the user when items vanished from their apps, and when a job left something waiting while no
// window is in front, each as this computer's settings allow; a server shows none.
function desktop_notices(context: HostContext): Notices {
  if (context.kind !== "desktop") return {};
  const notifier = new Notifier({ app_name: "CODEX", icons: context.icon_path ? { app: context.icon_path } : {}, on_error: (message) => console.error(message) });
  const desktop_file = join(context.profile, "desktop.json");
  const settings = () => read_desktop_settings(existsSync(desktop_file) ? JSON.parse(readFileSync(desktop_file, "utf8")) : null, desktop_settings);
  return {
    on_refresh_report: (report) => {
      if (report.missing === 0 || !settings().notify_missing) return;
      const items = report.missing === 1 ? "An item is" : `${report.missing} items are`;
      void notifier.show({ key: "missing", title: "Items gone", body: `${items} no longer in its app; it is marked missing in its contexts.`, icon: "app" });
    },
    on_job_finished: (run) => {
      const words = waiting_words(run);
      if (!words || context.window_in_front() || !settings().notify_inbox) return;
      void notifier.show({ key: "inbox", title: "Waiting in the Inbox", body: words, url: "codex://inbox", icon: "app" });
    },
  };
}

// ── Services ─────────────────────────────────────────────────────────────────

// This host as background work records it: the user's chosen device for jobs is kept under these names.
export function device_of(kind: HostContext["kind"]): string {
  return kind === "server" ? `server on ${hostname()}` : `CODEX on ${hostname()}`;
}

// A server reads no declarations unless CODEX_DECLARED_FILE names a file, as the NixOS module's are the desktop's.
const declared_file_of = ({ kind, declared_file }: HostContext): string => (kind === "server" ? (process.env.CODEX_DECLARED_FILE ?? "") : declared_file);

export async function codex_services({ context, calls_as }: Pick<DaemonToolsOf<Record<never, never>>, "context" | "calls_as">) {
  const { database, announce } = context;
  const device = device_of(context.kind);
  const notices = desktop_notices(context);
  move_backup_schedule(context);

  // Replies run here, beside the database, and stream to every page as they are written.
  start_assistant({ database, announce, calls_as, emit: (event) => context.emit(conversation_event, event) });
  // Push Firefox bookmark move commands over the SSE event stream for immediate execution by the extension.
  set_bookmark_bridge_emitter((command) => context.emit("codex:bookmark_command", command));

  await load_collectors(context.plugins_folder, context.kind === "desktop");
  // What this computer's configuration declares, read again when its file changes.
  const declared = keep_declared(declared_file_of(context), database, () => announce());
  void declared.reload();

  // A file of its own beside the database, never synced or backed up, and rebuilt from the store if it is deleted.
  const index = context.side_database("index");
  open_index(index);
  const indexing = keep_indexing({ database, index: () => index });
  // This device's own index and embeddings, and, on the device chosen for background work, the graph's upkeep and the digest.
  const maintaining = keep_maintaining({ database, index: () => index, device, kind: context.kind, now: () => Date.now(), on_change: () => after_index_change(database()), ...(notices.on_refresh_report ? { on_refreshed: notices.on_refresh_report } : {}) });
  // The assistant's jobs run only once the user chose this device as the one that does.
  const jobs = keep_running_jobs({ database, device, now: () => Date.now(), ...(notices.on_job_finished ? { on_finished: notices.on_job_finished } : {}) });

  return {
    // No run writes into the data a restore is about to replace.
    before_restore: () => stop_all_runs(),
    stop: async () => {
      set_bookmark_bridge_emitter(null);
      stop_all_runs();
      declared.stop();
      await jobs.stop();
      await maintaining.stop();
      await indexing.stop();
    },
  };
}
