DROP INDEX `graph_entities_by_status`;--> statement-breakpoint
DROP INDEX `graph_links_by_from`;--> statement-breakpoint
DROP INDEX `graph_links_by_to`;--> statement-breakpoint
DROP INDEX `graph_links_by_status`;--> statement-breakpoint
DROP TABLE `graph_decisions`;--> statement-breakpoint
DROP TABLE `graph_entities`;--> statement-breakpoint
DROP TABLE `graph_links`;--> statement-breakpoint
-- The versions History kept of the old graph's entities and links, whose kinds are gone.
DROP TABLE IF EXISTS `entity_history_versions`;--> statement-breakpoint
DROP TABLE IF EXISTS `entity_history_versions_pending`;--> statement-breakpoint
DROP TABLE IF EXISTS `link_history_versions`;--> statement-breakpoint
DROP TABLE IF EXISTS `link_history_versions_pending`;
