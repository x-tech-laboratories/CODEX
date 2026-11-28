// The desktop app's window: Electron's main process, which shows CODEX, keeps its tray with the contexts to open, and
// leaves the work to this computer's daemon or to the CODEX server chosen under Settings → Connections.

import * as electron from "electron";
import { run_desktop } from "@x-tech-laboratories/x-app/app/desktop";

import { app } from "../app.ts";
import { first_window_size } from "../shared/desktop.ts";
import { route_of_link } from "../shared/links.ts";
import { tray_rows } from "./tray_menu.ts";

run_desktop(app, electron, { main_dir: import.meta.dirname, default_size: first_window_size, route_of_link, tray: tray_rows });
