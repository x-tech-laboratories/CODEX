// This device's own identity and its settings alone, kept in a table that never syncs, which every part of CODEX
// reads: the id runs and local MCP servers are recorded under, the models chosen for declared engines, and the
// devices that can run background work.

// ── Imports ──────────────────────────────────────────────────────────────────

import { asc, eq } from "@x-tech-laboratories/x-app/drizzle";
import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

import { drizzle_of, new_id } from "./feature.ts";
import type { BackgroundDevice } from "./jobs/model.ts";
import { background_devices, job_device } from "./jobs/schema.ts";

// ── Devices ──────────────────────────────────────────────────────────────────

const device_id_key = "device_id";

// This device's own id, made once and kept in its own table, never synced.
export function device_id_of(database: SqlDatabase): string {
  const db = drizzle_of(database);
  const kept = db.select({ value: job_device.value }).from(job_device).where(eq(job_device.key, device_id_key)).get()?.value;
  if (kept) return kept;
  const id = new_id();
  db.insert(job_device).values({ key: device_id_key, value: id }).onConflictDoNothing().run();
  return db.select({ value: job_device.value }).from(job_device).where(eq(job_device.key, device_id_key)).get()!.value;
}

// A setting of this device alone, never synced, such as a model chosen over the one its configuration declares; empty when unset.
export function device_value(database: SqlDatabase, key: string): string {
  return drizzle_of(database).select({ value: job_device.value }).from(job_device).where(eq(job_device.key, key)).get()?.value ?? "";
}

// Sets a setting of this device alone; an empty value removes it.
export function set_device_value(database: SqlDatabase, key: string, value: string): void {
  const db = drizzle_of(database);
  if (!value) db.delete(job_device).where(eq(job_device.key, key)).run();
  else db.insert(job_device).values({ key, value }).onConflictDoUpdate({ target: job_device.key, set: { value } }).run();
}

export function list_devices(database: SqlDatabase): BackgroundDevice[] {
  return drizzle_of(database)
    .select()
    .from(background_devices)
    .orderBy(asc(background_devices.name), asc(background_devices.id))
    .all()
    .map((row) => ({ ...row, kind: row.kind === "server" ? "server" : "desktop" }));
}
