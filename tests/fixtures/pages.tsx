// CODEX's page, whole or its Settings alone, as X-App draws it from the manifest.

import { AppView } from "@x-tech-laboratories/x-app/app/web/app_page";
import { manifest_pages } from "@x-tech-laboratories/x-app/app/web/manifest_page";
import { SettingsView as BaseSettingsView } from "@x-tech-laboratories/x-app/app/web/settings_page";

import manifest from "../../src/app.tsx";
import { app } from "./store.ts";

export const app_pages = manifest_pages(manifest, app);

export const App = () => <AppView pages={app_pages} />;

export const SettingsView = () => <BaseSettingsView pages={app_pages} />;
