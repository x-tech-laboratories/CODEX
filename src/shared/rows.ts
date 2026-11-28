// A row History kept put back as it was, whatever table it is from: the columns the table still has, by name, so a
// version kept before a column was added or dropped still comes back.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { SqlDatabase } from "@x-tech-laboratories/x-app/sql";

// ── Rows ─────────────────────────────────────────────────────────────────────

export type Row = Record<string, unknown>;

export function insert_row(database: SqlDatabase, table: string, row: Row): void {
  const existing = new Set((database.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[]).map((column) => column.name));
  const columns = Object.keys(row).filter((column) => existing.has(column));
  database.prepare(`INSERT OR REPLACE INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(...(columns.map((column) => row[column]) as never[]));
}
