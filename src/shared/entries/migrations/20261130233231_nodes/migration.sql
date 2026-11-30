CREATE TABLE `entry_parents` (
	`child_id` text NOT NULL,
	`parent_id` text NOT NULL,
	`position` real DEFAULT 0 NOT NULL,
	`is_home` integer DEFAULT 0 NOT NULL,
	`added_at` text NOT NULL,
	CONSTRAINT `entry_parents_pk` PRIMARY KEY(`child_id`, `parent_id`)
);
--> statement-breakpoint
CREATE INDEX `entry_parents_by_parent` ON `entry_parents` (`parent_id`);--> statement-breakpoint
-- Each context's place in the tree, kept in its attributes, becomes its home row.
INSERT OR IGNORE INTO `entry_parents` (`child_id`, `parent_id`, `position`, `is_home`, `added_at`)
  SELECT `id`, COALESCE(json_extract(`attributes`, '$.parent_id'), 'global'), CAST(COALESCE(json_extract(`attributes`, '$.position'), 0) AS REAL), 1, `created_at`
  FROM `entries` WHERE `type` = 'context' AND `id` <> 'global';--> statement-breakpoint
-- Each accepted, open part_of link becomes a parent row: an entry's oldest one its home when it has none yet, the rest clones.
INSERT OR IGNORE INTO `entry_parents` (`child_id`, `parent_id`, `position`, `is_home`, `added_at`)
  SELECT `from_id`, `to_id`, 0,
    CASE WHEN `rank` = 1 AND NOT EXISTS (SELECT 1 FROM `entry_parents` AS `home` WHERE `home`.`child_id` = `part`.`from_id` AND `home`.`is_home` = 1) THEN 1 ELSE 0 END,
    `recorded_at`
  FROM (
    SELECT `from_id`, `to_id`, `recorded_at`, ROW_NUMBER() OVER (PARTITION BY `from_id` ORDER BY `recorded_at`, `id`) AS `rank`
    FROM `entry_links`
    WHERE `type` = 'part_of' AND `status` = 'accepted' AND (`valid_until` = '' OR `valid_until` > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      AND `from_id` <> `to_id` AND `from_id` <> 'global'
      AND `from_id` IN (SELECT `id` FROM `entries`) AND `to_id` IN (SELECT `id` FROM `entries`)
  ) AS `part`;--> statement-breakpoint
DELETE FROM `entry_links` WHERE `type` = 'part_of' AND EXISTS (SELECT 1 FROM `entry_parents` WHERE `child_id` = `entry_links`.`from_id` AND `parent_id` = `entry_links`.`to_id`);--> statement-breakpoint
-- Every other entry sits directly under Global, as one part of no context was Global's own.
INSERT OR IGNORE INTO `entry_parents` (`child_id`, `parent_id`, `position`, `is_home`, `added_at`)
  SELECT `id`, 'global', 0, 1, `created_at` FROM `entries`
  WHERE `id` <> 'global' AND `id` NOT IN (SELECT `child_id` FROM `entry_parents` WHERE `is_home` = 1);--> statement-breakpoint
-- A context is a note from here on, its place in the tree kept in the rows above rather than its attributes.
UPDATE `entries` SET `type` = 'note', `attributes` = json_remove(`attributes`, '$.parent_id', '$.position') WHERE `type` = 'context';--> statement-breakpoint
-- Each reference becomes an item filed under its entry, with its words and what the checks last found.
INSERT OR IGNORE INTO `filed_items` (`node_id`, `item_id`, `note`, `position`, `added_at`, `found`, `checked_at`, `restates`)
  SELECT `entry_id`, `item_id`, `note`, 0, `created_at`, `found`, `checked_at`, `restates` FROM `entry_references`;--> statement-breakpoint
DROP INDEX `entry_references_by_entry`;--> statement-breakpoint
DROP INDEX `entry_references_by_item`;--> statement-breakpoint
DROP TABLE `entry_references`;--> statement-breakpoint
-- The tree as callers read it: each node with its home parent and place, Global at the root with none, and any node
-- whose home row is missing, as one not yet synced, under Global; a retired node reads as archived.
CREATE VIEW `node_tree` AS
  SELECT
    `entry`.`id` AS `id`,
    CASE WHEN `entry`.`id` = 'global' THEN NULL
      ELSE COALESCE((SELECT `parent_id` FROM `entry_parents` WHERE `child_id` = `entry`.`id` AND `is_home` = 1 ORDER BY `parent_id` LIMIT 1), 'global') END AS `parent_id`,
    `entry`.`title` AS `name`,
    CAST(COALESCE((SELECT `position` FROM `entry_parents` WHERE `child_id` = `entry`.`id` AND `is_home` = 1 ORDER BY `parent_id` LIMIT 1), 0) AS REAL) AS `position`,
    CASE WHEN `entry`.`id` = 'global' THEN 0
      WHEN `entry`.`retired_at` <> '' OR COALESCE(json_extract(`entry`.`attributes`, '$.archived'), 0) THEN 1 ELSE 0 END AS `is_archived`,
    `entry`.`type` AS `type`,
    `entry`.`status` AS `status`,
    `entry`.`created_at` AS `created_at`
  FROM `entries` AS `entry`
  WHERE `entry`.`status` <> 'rejected';
