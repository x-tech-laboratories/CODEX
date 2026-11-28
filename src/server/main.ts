// Starts the CODEX web server on the database the config names, with CODEX's own work beside the calls.

import { run_server } from "@x-tech-laboratories/x-app/app/server";

import { app } from "../app.ts";
import { codex_services } from "./services.ts";

// A server reads no declarations unless CODEX_DECLARED_FILE names a file, as the NixOS module's are the desktop's.
await run_server(app, { web_folder: new URL("../../out/web", import.meta.url), services: codex_services, env: { CODEX_DECLARED_FILE: "", ...process.env } });
