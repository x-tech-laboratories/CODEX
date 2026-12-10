// Written by x-app-bundle-migrations from the migration folders beside it; run it again after drizzle-kit generate.

import type { DrizzleMigration } from "@x-tech-laboratories/x-app/drizzle";

export const migrations: DrizzleMigration[] = [
  {
    "name": "20261125061610_start",
    "statements": [
      "CREATE TABLE `context_items` (\n\t`context_id` text NOT NULL,\n\t`item_id` text NOT NULL,\n\t`note` text DEFAULT '' NOT NULL,\n\t`position` real DEFAULT 0 NOT NULL,\n\t`added_at` text NOT NULL,\n\tCONSTRAINT `context_items_pk` PRIMARY KEY(`context_id`, `item_id`),\n\tCONSTRAINT `fk_context_items_context_id_contexts_id_fk` FOREIGN KEY (`context_id`) REFERENCES `contexts`(`id`) ON DELETE CASCADE,\n\tCONSTRAINT `fk_context_items_item_id_items_id_fk` FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON DELETE CASCADE\n);",
      "CREATE TABLE `contexts` (\n\t`id` text PRIMARY KEY,\n\t`parent_id` text,\n\t`name` text NOT NULL,\n\t`notes` text DEFAULT '' NOT NULL,\n\t`position` real DEFAULT 0 NOT NULL,\n\t`is_archived` integer DEFAULT 0 NOT NULL,\n\t`created_at` text NOT NULL\n);",
      "CREATE TABLE `items` (\n\t`id` text PRIMARY KEY,\n\t`collector` text NOT NULL,\n\t`source_id` text NOT NULL,\n\t`kind` text NOT NULL,\n\t`title` text NOT NULL,\n\t`snippet` text DEFAULT '' NOT NULL,\n\t`uri` text DEFAULT '' NOT NULL,\n\t`status` text DEFAULT '' NOT NULL,\n\t`detail` text DEFAULT '{}' NOT NULL,\n\t`seen_at` text DEFAULT '' NOT NULL,\n\t`created_at` text NOT NULL\n);",
      "CREATE INDEX `context_items_by_item` ON `context_items` (`item_id`);",
      "CREATE INDEX `contexts_by_parent` ON `contexts` (`parent_id`);",
      "CREATE INDEX `items_by_collector` ON `items` (`collector`);"
    ]
  },
  {
    "name": "20261125063525_feeds",
    "statements": [
      "CREATE TABLE `context_feeds` (\n\t`context_id` text NOT NULL,\n\t`collector` text NOT NULL,\n\t`feed_id` text NOT NULL,\n\t`label` text NOT NULL,\n\t`added_at` text NOT NULL,\n\tCONSTRAINT `context_feeds_pk` PRIMARY KEY(`context_id`, `collector`, `feed_id`),\n\tCONSTRAINT `fk_context_feeds_context_id_contexts_id_fk` FOREIGN KEY (`context_id`) REFERENCES `contexts`(`id`) ON DELETE CASCADE\n);",
      "ALTER TABLE `context_items` ADD `via` text DEFAULT '' NOT NULL;"
    ]
  },
  {
    "name": "20261125071226_card_views",
    "statements": [
      "CREATE TABLE `context_views` (\n\t`context_id` text PRIMARY KEY,\n\t`view` text DEFAULT 'list' NOT NULL,\n\t`card_places` text DEFAULT '[]' NOT NULL,\n\tCONSTRAINT `fk_context_views_context_id_contexts_id_fk` FOREIGN KEY (`context_id`) REFERENCES `contexts`(`id`) ON DELETE CASCADE\n);"
    ]
  },
  {
    "name": "20261125085054_feed_groups",
    "statements": [
      "CREATE TABLE `context_seeds` (\n\t`context_id` text PRIMARY KEY,\n\t`collector` text NOT NULL,\n\t`group_id` text NOT NULL,\n\t`label` text NOT NULL,\n\t`added_at` text NOT NULL,\n\tCONSTRAINT `fk_context_seeds_context_id_contexts_id_fk` FOREIGN KEY (`context_id`) REFERENCES `contexts`(`id`) ON DELETE CASCADE\n);"
    ]
  },
  {
    "name": "20261127152615_global",
    "statements": [
      "-- Global, the root context every other sits under, made once with a fixed id so every device makes the same row.\nINSERT OR IGNORE INTO `contexts` (`id`, `parent_id`, `name`, `notes`, `position`, `is_archived`, `created_at`) VALUES ('global', NULL, 'Global', '', 0, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));",
      "UPDATE `contexts` SET `parent_id` = NULL, `is_archived` = 0 WHERE `id` = 'global';",
      "UPDATE `contexts` SET `parent_id` = 'global' WHERE `parent_id` IS NULL AND `id` <> 'global';",
      "INSERT OR IGNORE INTO `context_items` (`context_id`, `item_id`, `note`, `position`, `added_at`, `via`)\n  SELECT 'global', `id`, '', 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), '' FROM `items`\n  WHERE `collector` IN ('conversation', 'blueprint') AND `status` <> 'missing' AND `id` NOT IN (SELECT `item_id` FROM `context_items`);"
    ]
  },
  {
    "name": "20261130181232_context_entries",
    "statements": [
      "PRAGMA foreign_keys=OFF;",
      "CREATE TABLE `__new_context_feeds` (\n\t`context_id` text NOT NULL,\n\t`collector` text NOT NULL,\n\t`feed_id` text NOT NULL,\n\t`label` text NOT NULL,\n\t`added_at` text NOT NULL,\n\tCONSTRAINT `context_feeds_pk` PRIMARY KEY(`context_id`, `collector`, `feed_id`)\n);",
      "INSERT INTO `__new_context_feeds`(`context_id`, `collector`, `feed_id`, `label`, `added_at`) SELECT `context_id`, `collector`, `feed_id`, `label`, `added_at` FROM `context_feeds`;",
      "DROP TABLE `context_feeds`;",
      "ALTER TABLE `__new_context_feeds` RENAME TO `context_feeds`;",
      "PRAGMA foreign_keys=ON;",
      "PRAGMA foreign_keys=OFF;",
      "CREATE TABLE `__new_context_items` (\n\t`context_id` text NOT NULL,\n\t`item_id` text NOT NULL,\n\t`note` text DEFAULT '' NOT NULL,\n\t`position` real DEFAULT 0 NOT NULL,\n\t`added_at` text NOT NULL,\n\t`via` text DEFAULT '' NOT NULL,\n\tCONSTRAINT `context_items_pk` PRIMARY KEY(`context_id`, `item_id`),\n\tCONSTRAINT `fk_context_items_item_id_items_id_fk` FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON DELETE CASCADE\n);",
      "INSERT INTO `__new_context_items`(`context_id`, `item_id`, `note`, `position`, `added_at`, `via`) SELECT `context_id`, `item_id`, `note`, `position`, `added_at`, `via` FROM `context_items`;",
      "DROP TABLE `context_items`;",
      "ALTER TABLE `__new_context_items` RENAME TO `context_items`;",
      "PRAGMA foreign_keys=ON;",
      "CREATE INDEX `context_items_by_item` ON `context_items` (`item_id`);",
      "-- Contexts are entries of type `context` from here on; the old `contexts`, `context_views` and `context_seeds` tables stay in the database, unused, for the owner's one-off copy.\nCREATE VIEW `context_tree` AS\n  SELECT\n    `entry`.`id` AS `id`,\n    CASE WHEN `entry`.`id` = 'global' THEN NULL\n      ELSE COALESCE((SELECT json_extract(`value`, '$') FROM `entry_attributes` WHERE `id` = `entry`.`id` || ':parent_id'), 'global') END AS `parent_id`,\n    `entry`.`title` AS `name`,\n    COALESCE((SELECT json_extract(`value`, '$') FROM `entry_attributes` WHERE `id` = `entry`.`id` || ':notes'), '') AS `notes`,\n    CAST(COALESCE((SELECT json_extract(`value`, '$') FROM `entry_attributes` WHERE `id` = `entry`.`id` || ':position'), 0) AS REAL) AS `position`,\n    CASE WHEN `entry`.`id` = 'global' THEN 0\n      ELSE COALESCE((SELECT json_extract(`value`, '$') FROM `entry_attributes` WHERE `id` = `entry`.`id` || ':archived'), 0) END AS `is_archived`,\n    `entry`.`created_at` AS `created_at`\n  FROM `entries` AS `entry`\n  WHERE `entry`.`type` = 'context';"
    ]
  },
  {
    "name": "20261130183314_context_tree_attributes",
    "statements": [
      "-- The tree reads each context's attributes from the entries' JSON column `attributes`, which replaces the table `entry_attributes`.\nDROP VIEW IF EXISTS `context_tree`;",
      "CREATE VIEW `context_tree` AS\n  SELECT\n    `entry`.`id` AS `id`,\n    CASE WHEN `entry`.`id` = 'global' THEN NULL\n      ELSE COALESCE(json_extract(`entry`.`attributes`, '$.parent_id'), 'global') END AS `parent_id`,\n    `entry`.`title` AS `name`,\n    COALESCE(json_extract(`entry`.`attributes`, '$.notes'), '') AS `notes`,\n    CAST(COALESCE(json_extract(`entry`.`attributes`, '$.position'), 0) AS REAL) AS `position`,\n    CASE WHEN `entry`.`id` = 'global' THEN 0\n      ELSE COALESCE(json_extract(`entry`.`attributes`, '$.archived'), 0) END AS `is_archived`,\n    `entry`.`created_at` AS `created_at`\n  FROM `entries` AS `entry`\n  WHERE `entry`.`type` = 'context';"
    ]
  },
  {
    "name": "20261130233229_filed_items",
    "statements": [
      "CREATE TABLE `filed_items` (\n\t`node_id` text NOT NULL,\n\t`item_id` text NOT NULL,\n\t`note` text DEFAULT '' NOT NULL,\n\t`position` real DEFAULT 0 NOT NULL,\n\t`added_at` text NOT NULL,\n\t`via` text DEFAULT '' NOT NULL,\n\t`found` integer,\n\t`checked_at` text DEFAULT '' NOT NULL,\n\t`restates` text DEFAULT '' NOT NULL,\n\tCONSTRAINT `filed_items_pk` PRIMARY KEY(`node_id`, `item_id`)\n);",
      "-- Each item a context kept becomes an item filed under the node that context is now, with its note, place and feed.\nINSERT OR IGNORE INTO `filed_items` (`node_id`, `item_id`, `note`, `position`, `added_at`, `via`)\n  SELECT `context_id`, `item_id`, `note`, `position`, `added_at`, `via` FROM `context_items`;",
      "DROP INDEX `context_items_by_item`;",
      "CREATE INDEX `filed_items_by_item` ON `filed_items` (`item_id`);",
      "DROP TABLE `context_items`;",
      "-- The tree is read through the view `node_tree`, which the entries' step `nodes` makes beside the parents' table.\nDROP VIEW IF EXISTS `context_tree`;"
    ]
  },
  {
    "name": "20261209054815_bindings",
    "statements": [
      "CREATE TABLE `binding_runs` (\n\t`context_id` text NOT NULL,\n\t`collector` text NOT NULL,\n\t`feed_id` text NOT NULL,\n\t`synced_at` text NOT NULL,\n\t`status` text NOT NULL,\n\t`error` text DEFAULT '' NOT NULL,\n\t`report` text DEFAULT '{}' NOT NULL,\n\tCONSTRAINT `binding_runs_pk` PRIMARY KEY(`context_id`, `collector`, `feed_id`)\n);",
      "ALTER TABLE `context_feeds` ADD `direction` text DEFAULT 'pull' NOT NULL;"
    ]
  },
  {
    "name": "20261210000043_clean_robin_chapel",
    "statements": [
      "-- filed_items is dropped by the entries step that moves its rows into entry_parents, which runs after every contexts step.\nSELECT 1;"
    ]
  }
];
