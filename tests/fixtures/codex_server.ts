// CODEX's web server as X-App's base app builds it, on a throwaway database, accounts and sync, for tests that call
// it over HTTP: sign-in, the call table, OpenAPI, MCP and the server's backups.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { FastifyInstance } from "fastify";
import { build_server } from "@x-tech-laboratories/x-app/app/server";
import type { BackupMethods } from "@x-tech-laboratories/x-app/backup_protocol";
import { AccountStore } from "@x-tech-laboratories/x-app/server/account_store";
import { EventStream } from "@x-tech-laboratories/x-app/server/events";
import type { OwnerPassword } from "@x-tech-laboratories/x-app/server/passwords";
import { file_sync_storage } from "@x-tech-laboratories/x-app/sync_file_storage";
import { create_sync_peer } from "@x-tech-laboratories/x-app/sync_peer";

import { app } from "../../src/app.ts";
import { conversation_event } from "../../src/shared/page_api.ts";
import { start_assistant } from "./store.ts";

export interface CodexServerOptions {
  database: DatabaseSync;
  // The owner's password hash, as the accounts file gives it.
  owner_password: OwnerPassword;
  web_folder?: string;
  backups?: BackupMethods;
  changes?: EventStream;
}

const no_backups: BackupMethods = {
  list_backups: async () => [],
  create_backup: async () => ({ name: "codex-test.db", taken_at: new Date().toISOString(), size_bytes: 0, is_automatic: false }),
  restore_backup: async () => undefined,
  remove_backup: async () => undefined,
  get_backup_schedule: () => ({ automatic: true, to_keep: 14 }),
  set_backup_schedule: () => undefined,
};

export async function build_codex_server(options: CodexServerOptions): Promise<FastifyInstance> {
  const accounts = new AccountStore({ database: new DatabaseSync(":memory:"), app_name: app.name, token_prefix: "cx", owner_password: options.owner_password });
  const sync = create_sync_peer({
    app: app.id,
    engine: app.sync_engine,
    database: () => options.database,
    storage: file_sync_storage({ file: join(mkdtempSync(join(tmpdir(), "codex-peers-")), "sync-peers.json"), back_up_before_replace: async () => undefined }),
    device_name: "CODEX test server",
    addresses: () => [],
  });
  const changes = options.changes ?? new EventStream();
  // Replies run beside the database and stream to every page, as CODEX's services start them on a real server.
  if (!options.changes) start_assistant({ database: () => options.database, announce: () => changes.announce_change(), emit: (event) => changes.send(JSON.stringify(event), { event: conversation_event }) });
  return build_server(app, {
    database: () => options.database,
    accounts,
    web_folder: options.web_folder ?? "/nonexistent",
    sync,
    changes,
    backup_methods: options.backups ?? no_backups,
  });
}
