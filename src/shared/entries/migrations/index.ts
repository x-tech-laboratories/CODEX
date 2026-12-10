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
  },
  {
    "name": "20261130233231_nodes",
    "statements": [
      "CREATE TABLE `entry_parents` (\n\t`child_id` text NOT NULL,\n\t`parent_id` text NOT NULL,\n\t`position` real DEFAULT 0 NOT NULL,\n\t`is_home` integer DEFAULT 0 NOT NULL,\n\t`added_at` text NOT NULL,\n\tCONSTRAINT `entry_parents_pk` PRIMARY KEY(`child_id`, `parent_id`)\n);",
      "CREATE INDEX `entry_parents_by_parent` ON `entry_parents` (`parent_id`);",
      "-- Each context's place in the tree, kept in its attributes, becomes its home row.\nINSERT OR IGNORE INTO `entry_parents` (`child_id`, `parent_id`, `position`, `is_home`, `added_at`)\n  SELECT `id`, COALESCE(json_extract(`attributes`, '$.parent_id'), 'global'), CAST(COALESCE(json_extract(`attributes`, '$.position'), 0) AS REAL), 1, `created_at`\n  FROM `entries` WHERE `type` = 'context' AND `id` <> 'global';",
      "-- Each accepted, open part_of link becomes a parent row: an entry's oldest one its home when it has none yet, the rest clones.\nINSERT OR IGNORE INTO `entry_parents` (`child_id`, `parent_id`, `position`, `is_home`, `added_at`)\n  SELECT `from_id`, `to_id`, 0,\n    CASE WHEN `rank` = 1 AND NOT EXISTS (SELECT 1 FROM `entry_parents` AS `home` WHERE `home`.`child_id` = `part`.`from_id` AND `home`.`is_home` = 1) THEN 1 ELSE 0 END,\n    `recorded_at`\n  FROM (\n    SELECT `from_id`, `to_id`, `recorded_at`, ROW_NUMBER() OVER (PARTITION BY `from_id` ORDER BY `recorded_at`, `id`) AS `rank`\n    FROM `entry_links`\n    WHERE `type` = 'part_of' AND `status` = 'accepted' AND (`valid_until` = '' OR `valid_until` > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))\n      AND `from_id` <> `to_id` AND `from_id` <> 'global'\n      AND `from_id` IN (SELECT `id` FROM `entries`) AND `to_id` IN (SELECT `id` FROM `entries`)\n  ) AS `part`;",
      "DELETE FROM `entry_links` WHERE `type` = 'part_of' AND EXISTS (SELECT 1 FROM `entry_parents` WHERE `child_id` = `entry_links`.`from_id` AND `parent_id` = `entry_links`.`to_id`);",
      "-- Every other entry sits directly under Global, as one part of no context was Global's own.\nINSERT OR IGNORE INTO `entry_parents` (`child_id`, `parent_id`, `position`, `is_home`, `added_at`)\n  SELECT `id`, 'global', 0, 1, `created_at` FROM `entries`\n  WHERE `id` <> 'global' AND `id` NOT IN (SELECT `child_id` FROM `entry_parents` WHERE `is_home` = 1);",
      "-- A context is a note from here on, its place in the tree kept in the rows above rather than its attributes.\nUPDATE `entries` SET `type` = 'note', `attributes` = json_remove(`attributes`, '$.parent_id', '$.position') WHERE `type` = 'context';",
      "-- Each reference becomes an item filed under its entry, with its words and what the checks last found.\nINSERT OR IGNORE INTO `filed_items` (`node_id`, `item_id`, `note`, `position`, `added_at`, `found`, `checked_at`, `restates`)\n  SELECT `entry_id`, `item_id`, `note`, 0, `created_at`, `found`, `checked_at`, `restates` FROM `entry_references`;",
      "DROP INDEX `entry_references_by_entry`;",
      "DROP INDEX `entry_references_by_item`;",
      "DROP TABLE `entry_references`;",
      "-- The tree as callers read it: each node with its home parent and place, Global at the root with none, and any node\n-- whose home row is missing, as one not yet synced, under Global; a retired node reads as archived.\nCREATE VIEW `node_tree` AS\n  SELECT\n    `entry`.`id` AS `id`,\n    CASE WHEN `entry`.`id` = 'global' THEN NULL\n      ELSE COALESCE((SELECT `parent_id` FROM `entry_parents` WHERE `child_id` = `entry`.`id` AND `is_home` = 1 ORDER BY `parent_id` LIMIT 1), 'global') END AS `parent_id`,\n    `entry`.`title` AS `name`,\n    CAST(COALESCE((SELECT `position` FROM `entry_parents` WHERE `child_id` = `entry`.`id` AND `is_home` = 1 ORDER BY `parent_id` LIMIT 1), 0) AS REAL) AS `position`,\n    CASE WHEN `entry`.`id` = 'global' THEN 0\n      WHEN `entry`.`retired_at` <> '' OR COALESCE(json_extract(`entry`.`attributes`, '$.archived'), 0) THEN 1 ELSE 0 END AS `is_archived`,\n    `entry`.`type` AS `type`,\n    `entry`.`status` AS `status`,\n    `entry`.`created_at` AS `created_at`\n  FROM `entries` AS `entry`\n  WHERE `entry`.`status` <> 'rejected';"
    ]
  },
  {
    "name": "20261207191451_volatile_wild_child",
    "statements": [
      "ALTER TABLE `entry_parents` ADD `note` text DEFAULT '' NOT NULL;",
      "ALTER TABLE `entry_parents` ADD `via` text DEFAULT '' NOT NULL;"
    ]
  },
  {
    "name": "20261209164709_wandering_doorman",
    "statements": [
      "ALTER TABLE `entry_parents` ADD `found` integer;",
      "ALTER TABLE `entry_parents` ADD `checked_at` text DEFAULT '' NOT NULL;",
      "ALTER TABLE `entry_parents` ADD `restates` text DEFAULT '' NOT NULL;;",
      "UPDATE `entry_parents` SET `found` = `f`.`found`, `checked_at` = `f`.`checked_at`, `restates` = `f`.`restates` FROM `filed_items` AS `f` WHERE `f`.`item_id` = `entry_parents`.`child_id` AND `f`.`node_id` = `entry_parents`.`parent_id`;"
    ]
  },
  {
    "name": "20261210000100_item_places",
    "statements": [
      "-- Every filed item becomes an item node in its places: a node for each item filed without one, then its place under each node holding it, the first filed its home when it has none, and filed_items goes.\nINSERT OR IGNORE INTO `entries` (`id`, `type`, `title`, `body`, `attributes`, `status`, `made_by`, `engine`, `model`, `sources`, `created_at`, `changed_at`, `retired_at`, `is_fixed`)\nSELECT `f`.`item_id`, 'item', substr(COALESCE(NULLIF(`i`.`title`, ''), `f`.`item_id`), 1, 200), '',\n  json_object('external', json_object('collector', COALESCE(`i`.`collector`, CASE WHEN instr(`f`.`item_id`, ':') > 0 THEN substr(`f`.`item_id`, 1, instr(`f`.`item_id`, ':') - 1) ELSE '' END), 'source_id', COALESCE(`i`.`source_id`, substr(`f`.`item_id`, instr(`f`.`item_id`, ':') + 1)), 'kind', COALESCE(`i`.`kind`, 'link'))),\n  'accepted', 'user', '', '', '[]', min(`f`.`added_at`), min(`f`.`added_at`), '', 0\nFROM `filed_items` AS `f` LEFT JOIN `items` AS `i` ON `i`.`id` = `f`.`item_id`\nWHERE NOT EXISTS (SELECT 1 FROM `entries` AS `e` WHERE `e`.`id` = `f`.`item_id`) AND NOT (COALESCE(`i`.`collector`, '') = 'conversation' AND COALESCE(`i`.`status`, '') = 'missing')\nGROUP BY `f`.`item_id`;",
      "INSERT OR IGNORE INTO `entry_parents` (`child_id`, `parent_id`, `position`, `is_home`, `added_at`, `note`, `via`, `found`, `checked_at`, `restates`)\nSELECT `f`.`item_id`, `f`.`node_id`, 0,\n  CASE WHEN EXISTS (SELECT 1 FROM `entry_parents` AS `p` WHERE `p`.`child_id` = `f`.`item_id` AND `p`.`is_home` = 1) THEN 0\n    WHEN `f`.`node_id` = (SELECT `g`.`node_id` FROM `filed_items` AS `g` WHERE `g`.`item_id` = `f`.`item_id` AND EXISTS (SELECT 1 FROM `entries` AS `n` WHERE `n`.`id` = `g`.`node_id`) ORDER BY `g`.`added_at`, `g`.`node_id` LIMIT 1) THEN 1 ELSE 0 END,\n  `f`.`added_at`, `f`.`note`, `f`.`via`, `f`.`found`, `f`.`checked_at`, `f`.`restates`\nFROM `filed_items` AS `f`\nWHERE EXISTS (SELECT 1 FROM `entries` AS `c` WHERE `c`.`id` = `f`.`item_id`) AND EXISTS (SELECT 1 FROM `entries` AS `n` WHERE `n`.`id` = `f`.`node_id`);",
      "DROP TABLE IF EXISTS `filed_items`;"
    ]
  },
  {
    "name": "20261210002518_yielding_molecule_man",
    "statements": [
      "-- The type becomes what the attributes make it: a container or item missing what marks it is given that first, then the column is worked out by SQLite and never written.\nUPDATE `entries` SET `attributes` = json_set(`attributes`, '$.bindings', json('[]')) WHERE `type` = 'container' AND json_type(`attributes`, '$.bindings') IS NOT 'array';",
      "UPDATE `entries` SET `attributes` = json_set(`attributes`, '$.external', json_object('collector', CASE WHEN instr(`id`, ':') > 0 THEN substr(`id`, 1, instr(`id`, ':') - 1) ELSE '' END, 'source_id', substr(`id`, instr(`id`, ':') + 1), 'kind', 'link')) WHERE `type` = 'item' AND json_type(`attributes`, '$.external') IS NOT 'object';",
      "DROP VIEW IF EXISTS `node_tree`;",
      "DROP INDEX IF EXISTS `entries_by_type`;",
      "ALTER TABLE `entries` DROP COLUMN `type`;",
      "ALTER TABLE `entries` ADD `type` text GENERATED ALWAYS AS (CASE WHEN json_type(attributes, '$.job') IS NOT NULL AND json_type(attributes, '$.job') <> 'null' THEN 'job' WHEN json_type(attributes, '$.blueprint') IS NOT NULL AND json_type(attributes, '$.blueprint') <> 'null' THEN 'blueprint' WHEN json_type(attributes, '$.guidance') IS NOT NULL AND json_type(attributes, '$.guidance') <> 'null' THEN 'guidance' WHEN json_type(attributes, '$.entity') IS NOT NULL AND json_type(attributes, '$.entity') <> 'null' THEN 'entity' WHEN json_type(attributes, '$.field') IS NOT NULL AND json_type(attributes, '$.field') <> 'null' THEN 'field' WHEN json_type(attributes, '$.bindings') = 'array' THEN 'container' WHEN json_type(attributes, '$.external') = 'object' THEN 'item' ELSE 'note' END) VIRTUAL NOT NULL;",
      "CREATE INDEX `entries_by_type` ON `entries` (`type`);",
      "CREATE VIEW `node_tree` AS\n  SELECT\n    `entry`.`id` AS `id`,\n    CASE WHEN `entry`.`id` = 'global' THEN NULL\n      ELSE COALESCE((SELECT `parent_id` FROM `entry_parents` WHERE `child_id` = `entry`.`id` AND `is_home` = 1 ORDER BY `parent_id` LIMIT 1), 'global') END AS `parent_id`,\n    `entry`.`title` AS `name`,\n    CAST(COALESCE((SELECT `position` FROM `entry_parents` WHERE `child_id` = `entry`.`id` AND `is_home` = 1 ORDER BY `parent_id` LIMIT 1), 0) AS REAL) AS `position`,\n    CASE WHEN `entry`.`id` = 'global' THEN 0\n      WHEN `entry`.`retired_at` <> '' OR COALESCE(json_extract(`entry`.`attributes`, '$.archived'), 0) THEN 1 ELSE 0 END AS `is_archived`,\n    `entry`.`type` AS `type`,\n    `entry`.`status` AS `status`,\n    `entry`.`created_at` AS `created_at`\n  FROM `entries` AS `entry`\n  WHERE `entry`.`status` <> 'rejected';"
    ]
  }
];
