// Written by x-app-bundle-migrations from the migration folders beside it; run it again after drizzle-kit generate.

import type { DrizzleMigration } from "@x-tech-laboratories/x-app/drizzle";

export const migrations: DrizzleMigration[] = [
  {
    "name": "20261130175323_start",
    "statements": [
      "CREATE TABLE `entries` (\n\t`id` text PRIMARY KEY,\n\t`type` text NOT NULL,\n\t`title` text NOT NULL,\n\t`body` text DEFAULT '' NOT NULL,\n\t`status` text NOT NULL,\n\t`made_by` text NOT NULL,\n\t`rule` text DEFAULT '' NOT NULL,\n\t`engine` text DEFAULT '' NOT NULL,\n\t`model` text DEFAULT '' NOT NULL,\n\t`evidence_ref` text DEFAULT '' NOT NULL,\n\t`evidence_excerpt` text DEFAULT '' NOT NULL,\n\t`sources` text DEFAULT '[]' NOT NULL,\n\t`created_at` text NOT NULL,\n\t`changed_at` text NOT NULL,\n\t`decided_at` text DEFAULT '' NOT NULL,\n\t`retired_at` text DEFAULT '' NOT NULL,\n\t`is_fixed` integer DEFAULT 0 NOT NULL\n);",
      "CREATE TABLE `entry_attributes` (\n\t`id` text PRIMARY KEY,\n\t`entry_id` text NOT NULL,\n\t`key` text NOT NULL,\n\t`value` text NOT NULL\n);",
      "CREATE TABLE `entry_links` (\n\t`id` text PRIMARY KEY,\n\t`from_id` text NOT NULL,\n\t`to_id` text NOT NULL,\n\t`type` text NOT NULL,\n\t`label` text DEFAULT '' NOT NULL,\n\t`status` text NOT NULL,\n\t`made_by` text NOT NULL,\n\t`rule` text DEFAULT '' NOT NULL,\n\t`engine` text DEFAULT '' NOT NULL,\n\t`model` text DEFAULT '' NOT NULL,\n\t`evidence_ref` text DEFAULT '' NOT NULL,\n\t`evidence_excerpt` text DEFAULT '' NOT NULL,\n\t`sources` text DEFAULT '[]' NOT NULL,\n\t`valid_from` text DEFAULT '' NOT NULL,\n\t`valid_until` text DEFAULT '' NOT NULL,\n\t`recorded_at` text NOT NULL,\n\t`decided_at` text DEFAULT '' NOT NULL\n);",
      "CREATE TABLE `entry_references` (\n\t`id` text PRIMARY KEY,\n\t`entry_id` text NOT NULL,\n\t`item_id` text NOT NULL,\n\t`note` text DEFAULT '' NOT NULL,\n\t`found` integer,\n\t`checked_at` text DEFAULT '' NOT NULL,\n\t`created_at` text NOT NULL\n);",
      "CREATE INDEX `entries_by_type` ON `entries` (`type`);",
      "CREATE INDEX `entries_by_status` ON `entries` (`status`);",
      "CREATE INDEX `entry_attributes_by_entry` ON `entry_attributes` (`entry_id`);",
      "CREATE INDEX `entry_links_by_from` ON `entry_links` (`from_id`);",
      "CREATE INDEX `entry_links_by_to` ON `entry_links` (`to_id`);",
      "CREATE INDEX `entry_links_by_status` ON `entry_links` (`status`);",
      "CREATE INDEX `entry_references_by_entry` ON `entry_references` (`entry_id`);",
      "CREATE INDEX `entry_references_by_item` ON `entry_references` (`item_id`);"
    ]
  },
  {
    "name": "20261130183300_attributes_column",
    "statements": [
      "ALTER TABLE `entries` ADD `attributes` text DEFAULT '{}' NOT NULL;",
      "-- Each entry's attribute rows become one JSON object in its new column, keys in order.\nUPDATE `entries` SET `attributes` = (\n  SELECT json_group_object(`key`, CASE WHEN json_valid(`value`) THEN json(`value`) ELSE NULL END)\n  FROM (SELECT `key`, `value` FROM `entry_attributes` WHERE `entry_id` = `entries`.`id` ORDER BY `key`)\n) WHERE `id` IN (SELECT `entry_id` FROM `entry_attributes`);",
      "DROP INDEX `entry_attributes_by_entry`;",
      "DROP TABLE `entry_attributes`;"
    ]
  },
  {
    "name": "20261130192126_entry_decisions",
    "statements": [
      "CREATE TABLE `entry_decisions` (\n\t`id` text PRIMARY KEY,\n\t`target` text NOT NULL,\n\t`target_id` text NOT NULL,\n\t`made_by` text NOT NULL,\n\t`rule` text DEFAULT '' NOT NULL,\n\t`engine` text DEFAULT '' NOT NULL,\n\t`model` text DEFAULT '' NOT NULL,\n\t`decision` text NOT NULL,\n\t`decided_at` text NOT NULL\n);"
    ]
  },
  {
    "name": "20261130215214_reference_restates",
    "statements": [
      "ALTER TABLE `entry_references` ADD `restates` text DEFAULT '' NOT NULL;"
    ]
  }
];
