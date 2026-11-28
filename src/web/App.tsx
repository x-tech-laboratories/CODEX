// CODEX's whole page in the base app's shell: sign-in in a browser, the sidebar, the pages and the Assistant.

import { AppView } from "@x-tech-laboratories/x-app/app/web/app_page";

import { app_pages } from "./pages.tsx";

export function App() {
  return <AppView pages={app_pages} />;
}
