-- The type becomes what the attributes make it: a container or item missing what marks it is given that first, then the column is worked out by SQLite and never written.
UPDATE `entries` SET `attributes` = json_set(`attributes`, '$.bindings', json('[]')) WHERE `type` = 'container' AND json_type(`attributes`, '$.bindings') IS NOT 'array';--> statement-breakpoint
UPDATE `entries` SET `attributes` = json_set(`attributes`, '$.external', json_object('collector', CASE WHEN instr(`id`, ':') > 0 THEN substr(`id`, 1, instr(`id`, ':') - 1) ELSE '' END, 'source_id', substr(`id`, instr(`id`, ':') + 1), 'kind', 'link')) WHERE `type` = 'item' AND json_type(`attributes`, '$.external') IS NOT 'object';--> statement-breakpoint
DROP VIEW IF EXISTS `node_tree`;--> statement-breakpoint
DROP INDEX IF EXISTS `entries_by_type`;--> statement-breakpoint
ALTER TABLE `entries` DROP COLUMN `type`;--> statement-breakpoint
ALTER TABLE `entries` ADD `type` text GENERATED ALWAYS AS (CASE WHEN json_type(attributes, '$.job') IS NOT NULL AND json_type(attributes, '$.job') <> 'null' THEN 'job' WHEN json_type(attributes, '$.blueprint') IS NOT NULL AND json_type(attributes, '$.blueprint') <> 'null' THEN 'blueprint' WHEN json_type(attributes, '$.guidance') IS NOT NULL AND json_type(attributes, '$.guidance') <> 'null' THEN 'guidance' WHEN json_type(attributes, '$.entity') IS NOT NULL AND json_type(attributes, '$.entity') <> 'null' THEN 'entity' WHEN json_type(attributes, '$.field') IS NOT NULL AND json_type(attributes, '$.field') <> 'null' THEN 'field' WHEN json_type(attributes, '$.bindings') = 'array' THEN 'container' WHEN json_type(attributes, '$.external') = 'object' THEN 'item' ELSE 'note' END) VIRTUAL NOT NULL;--> statement-breakpoint
CREATE INDEX `entries_by_type` ON `entries` (`type`);--> statement-breakpoint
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
