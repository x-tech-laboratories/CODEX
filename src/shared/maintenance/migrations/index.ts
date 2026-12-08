// Written by x-app-bundle-migrations from the migration folders beside it; run it again after drizzle-kit generate.

import type { DrizzleMigration } from "@x-tech-laboratories/x-app/drizzle";

export const migrations: DrizzleMigration[] = [
  {
    "name": "20261126212018_start",
    "statements": [
      "CREATE TABLE `maintenance_checks` (\n\t`job` text NOT NULL,\n\t`device` text NOT NULL,\n\t`checked_at` text NOT NULL,\n\t`day` text NOT NULL,\n\t`skips` integer DEFAULT 0 NOT NULL,\n\t`skip_reason` text DEFAULT '' NOT NULL,\n\t`skipped_at` text DEFAULT '' NOT NULL,\n\t`used_up` text DEFAULT '' NOT NULL,\n\tCONSTRAINT `maintenance_checks_pk` PRIMARY KEY(`job`, `device`)\n);",
      "CREATE TABLE `maintenance_contexts` (\n\t`context_id` text PRIMARY KEY,\n\t`context_mark` text NOT NULL,\n\t`conversation_id` text DEFAULT '' NOT NULL,\n\t`suggested_at` text NOT NULL\n);"
    ]
  },
  {
    "name": "20261130192757_drop_suggest_contexts",
    "statements": [
      "DROP TABLE `maintenance_contexts`;"
    ]
  },
  {
    "name": "20261208183257_square_jackal",
    "statements": [
      "CREATE TABLE `pass_changes` (\n\t`id` text PRIMARY KEY,\n\t`run_id` text DEFAULT '' NOT NULL,\n\t`kind` text NOT NULL,\n\t`title` text NOT NULL,\n\t`node_id` text NOT NULL,\n\t`before_branch` text NOT NULL,\n\t`after_branch` text NOT NULL,\n\t`undo_data` text NOT NULL,\n\t`applied_at` text NOT NULL,\n\t`undone_at` text DEFAULT '' NOT NULL\n);"
    ]
  }
];
