CREATE TABLE `filed_items` (
	`node_id` text NOT NULL,
	`item_id` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`position` real DEFAULT 0 NOT NULL,
	`added_at` text NOT NULL,
	`via` text DEFAULT '' NOT NULL,
	`found` integer,
	`checked_at` text DEFAULT '' NOT NULL,
	`restates` text DEFAULT '' NOT NULL,
	CONSTRAINT `filed_items_pk` PRIMARY KEY(`node_id`, `item_id`)
);
--> statement-breakpoint
-- Each item a context kept becomes an item filed under the node that context is now, with its note, place and feed.
INSERT OR IGNORE INTO `filed_items` (`node_id`, `item_id`, `note`, `position`, `added_at`, `via`)
  SELECT `context_id`, `item_id`, `note`, `position`, `added_at`, `via` FROM `context_items`;--> statement-breakpoint
DROP INDEX `context_items_by_item`;--> statement-breakpoint
CREATE INDEX `filed_items_by_item` ON `filed_items` (`item_id`);--> statement-breakpoint
DROP TABLE `context_items`;--> statement-breakpoint
-- The tree is read through the view `node_tree`, which the entries' step `nodes` makes beside the parents' table.
DROP VIEW IF EXISTS `context_tree`;
