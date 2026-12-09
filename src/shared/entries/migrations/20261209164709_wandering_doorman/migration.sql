ALTER TABLE `entry_parents` ADD `found` integer;--> statement-breakpoint
ALTER TABLE `entry_parents` ADD `checked_at` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `entry_parents` ADD `restates` text DEFAULT '' NOT NULL;;--> statement-breakpoint
UPDATE `entry_parents` SET `found` = `f`.`found`, `checked_at` = `f`.`checked_at`, `restates` = `f`.`restates` FROM `filed_items` AS `f` WHERE `f`.`item_id` = `entry_parents`.`child_id` AND `f`.`node_id` = `entry_parents`.`parent_id`;