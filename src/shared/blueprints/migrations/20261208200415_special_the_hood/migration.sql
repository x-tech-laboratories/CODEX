DELETE FROM `items` WHERE `collector` = 'blueprint';--> statement-breakpoint
DROP INDEX `blueprints_by_status`;--> statement-breakpoint
DROP TABLE `blueprints`;--> statement-breakpoint
DROP TABLE IF EXISTS `blueprint_history_versions`;--> statement-breakpoint
DROP TABLE IF EXISTS `blueprint_history_versions_pending`;
