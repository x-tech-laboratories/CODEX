// Links such as codex://context/<id>, which open the desktop app on that page from a notification or any other
// program, made and read by X-App's app links in CODEX's scheme.

// ── Imports ──────────────────────────────────────────────────────────────────

import { app_link as link_in, route_of_link as route_in } from "@x-tech-laboratories/x-app/app/links";

// ── Links ────────────────────────────────────────────────────────────────────

export const link_scheme = "codex";

// The link to a page, given its route such as "#/context/<id>".
export function app_link(route: string): string {
  return link_in(link_scheme, route);
}

// The page's route a link names, or null when the text is not one of CODEX's links; an entity's link,
// codex://entity/<id>, opens the Graph page on it.
export function route_of_link(text: string): string | null {
  const route = route_in(link_scheme, text);
  const entity = route && /^#\/entity\/([^/]+)$/i.exec(route)?.[1];
  return entity ? `#/graph/${encodeURIComponent(`entity:${entity}`)}` : route;
}
