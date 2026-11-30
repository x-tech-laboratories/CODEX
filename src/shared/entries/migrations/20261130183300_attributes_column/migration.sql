ALTER TABLE `entries` ADD `attributes` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
-- Each entry's attribute rows become one JSON object in its new column, keys in order.
UPDATE `entries` SET `attributes` = (
  SELECT json_group_object(`key`, CASE WHEN json_valid(`value`) THEN json(`value`) ELSE NULL END)
  FROM (SELECT `key`, `value` FROM `entry_attributes` WHERE `entry_id` = `entries`.`id` ORDER BY `key`)
) WHERE `id` IN (SELECT `entry_id` FROM `entry_attributes`);--> statement-breakpoint
DROP INDEX `entry_attributes_by_entry`;--> statement-breakpoint
DROP TABLE `entry_attributes`;
