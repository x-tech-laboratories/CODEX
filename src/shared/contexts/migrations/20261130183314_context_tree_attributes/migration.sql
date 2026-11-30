-- The tree reads each context's attributes from the entries' JSON column `attributes`, which replaces the table `entry_attributes`.
DROP VIEW IF EXISTS `context_tree`;--> statement-breakpoint
CREATE VIEW `context_tree` AS
  SELECT
    `entry`.`id` AS `id`,
    CASE WHEN `entry`.`id` = 'global' THEN NULL
      ELSE COALESCE(json_extract(`entry`.`attributes`, '$.parent_id'), 'global') END AS `parent_id`,
    `entry`.`title` AS `name`,
    COALESCE(json_extract(`entry`.`attributes`, '$.notes'), '') AS `notes`,
    CAST(COALESCE(json_extract(`entry`.`attributes`, '$.position'), 0) AS REAL) AS `position`,
    CASE WHEN `entry`.`id` = 'global' THEN 0
      ELSE COALESCE(json_extract(`entry`.`attributes`, '$.archived'), 0) END AS `is_archived`,
    `entry`.`created_at` AS `created_at`
  FROM `entries` AS `entry`
  WHERE `entry`.`type` = 'context';
