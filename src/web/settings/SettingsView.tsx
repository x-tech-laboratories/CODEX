// CODEX's Settings page, as the base app draws it with CODEX's sections, for views and tests that show it alone.

import { SettingsView as BaseSettingsView } from "@x-tech-laboratories/x-app/app/web/settings_page";

import { app_pages } from "../pages.tsx";

export function SettingsView() {
  return <BaseSettingsView pages={app_pages} />;
}
