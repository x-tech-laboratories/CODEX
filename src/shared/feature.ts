// What each part of CODEX, such as its contexts or settings, brings to the one database every device keeps: its tables,
// which of them sync, and the calls the page makes on them.

// ── Imports ──────────────────────────────────────────────────────────────────

import { open_drizzle, type Drizzle } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

// ── Features ─────────────────────────────────────────────────────────────────

// A feature is the base app's: its migrations, synced tables, calls, specs, settings, histories and hooks.
export { define_feature, type Feature, type StoreMethod } from "@x-tech-laboratories/x-app/app/define";

// A new id that every device can make on its own without clashing.
export function new_id(): string {
  return crypto.randomUUID();
}

const drizzles = new WeakMap<SqlDatabase, Drizzle>();

// Typed queries on the connection given, made once per connection.
export function drizzle_of(database: SqlDatabase): Drizzle {
  let drizzle = drizzles.get(database);
  if (!drizzle) drizzles.set(database, (drizzle = open_drizzle(database)));
  return drizzle;
}
