PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_context_feeds` (
	`context_id` text NOT NULL,
	`collector` text NOT NULL,
	`feed_id` text NOT NULL,
	`label` text NOT NULL,
	`added_at` text NOT NULL,
	CONSTRAINT `context_feeds_pk` PRIMARY KEY(`context_id`, `collector`, `feed_id`)
);
--> statement-breakpoint
INSERT INTO `__new_context_feeds`(`context_id`, `collector`, `feed_id`, `label`, `added_at`) SELECT `context_id`, `collector`, `feed_id`, `label`, `added_at` FROM `context_feeds`;--> statement-breakpoint
DROP TABLE `context_feeds`;--> statement-breakpoint
ALTER TABLE `__new_context_feeds` RENAME TO `context_feeds`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_context_items` (
	`context_id` text NOT NULL,
	`item_id` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`position` real DEFAULT 0 NOT NULL,
	`added_at` text NOT NULL,
	`via` text DEFAULT '' NOT NULL,
	CONSTRAINT `context_items_pk` PRIMARY KEY(`context_id`, `item_id`),
	CONSTRAINT `fk_context_items_item_id_items_id_fk` FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
INSERT INTO `__new_context_items`(`context_id`, `item_id`, `note`, `position`, `added_at`, `via`) SELECT `context_id`, `item_id`, `note`, `position`, `added_at`, `via` FROM `context_items`;--> statement-breakpoint
DROP TABLE `context_items`;--> statement-breakpoint
ALTER TABLE `__new_context_items` RENAME TO `context_items`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `context_items_by_item` ON `context_items` (`item_id`);--> statement-breakpoint
-- Contexts are entries of type `context` from here on; the old `contexts`, `context_views` and `context_seeds` tables stay in the database, unused, for the owner's one-off copy.
CREATE VIEW `context_tree` AS
  SELECT
    `entry`.`id` AS `id`,
    CASE WHEN `entry`.`id` = 'global' THEN NULL
      ELSE COALESCE((SELECT json_extract(`value`, '$') FROM `entry_attributes` WHERE `id` = `entry`.`id` || ':parent_id'), 'global') END AS `parent_id`,
    `entry`.`title` AS `name`,
    COALESCE((SELECT json_extract(`value`, '$') FROM `entry_attributes` WHERE `id` = `entry`.`id` || ':notes'), '') AS `notes`,
    CAST(COALESCE((SELECT json_extract(`value`, '$') FROM `entry_attributes` WHERE `id` = `entry`.`id` || ':position'), 0) AS REAL) AS `position`,
    CASE WHEN `entry`.`id` = 'global' THEN 0
      ELSE COALESCE((SELECT json_extract(`value`, '$') FROM `entry_attributes` WHERE `id` = `entry`.`id` || ':archived'), 0) END AS `is_archived`,
    `entry`.`created_at` AS `created_at`
  FROM `entries` AS `entry`
  WHERE `entry`.`type` = 'context';
