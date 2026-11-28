// The desktop app's daemon: CODEX's calls, sync and backups on this computer's database, with CODEX's own work beside
// them. The window reaches it over a Unix socket with the same calls a browser makes to the web server.

import { run_daemon } from "@x-tech-laboratories/x-app/app/daemon";

import { app } from "../app.ts";
import { codex_services } from "../server/services.ts";

await run_daemon(app, process.env, { services: codex_services });
