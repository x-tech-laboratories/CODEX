CREATE TABLE `entries` (
	`id` text PRIMARY KEY,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`status` text NOT NULL,
	`made_by` text NOT NULL,
	`rule` text DEFAULT '' NOT NULL,
	`engine` text DEFAULT '' NOT NULL,
	`model` text DEFAULT '' NOT NULL,
	`evidence_ref` text DEFAULT '' NOT NULL,
	`evidence_excerpt` text DEFAULT '' NOT NULL,
	`sources` text DEFAULT '[]' NOT NULL,
	`created_at` text NOT NULL,
	`changed_at` text NOT NULL,
	`decided_at` text DEFAULT '' NOT NULL,
	`retired_at` text DEFAULT '' NOT NULL,
	`is_fixed` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `entry_attributes` (
	`id` text PRIMARY KEY,
	`entry_id` text NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `entry_links` (
	`id` text PRIMARY KEY,
	`from_id` text NOT NULL,
	`to_id` text NOT NULL,
	`type` text NOT NULL,
	`label` text DEFAULT '' NOT NULL,
	`status` text NOT NULL,
	`made_by` text NOT NULL,
	`rule` text DEFAULT '' NOT NULL,
	`engine` text DEFAULT '' NOT NULL,
	`model` text DEFAULT '' NOT NULL,
	`evidence_ref` text DEFAULT '' NOT NULL,
	`evidence_excerpt` text DEFAULT '' NOT NULL,
	`sources` text DEFAULT '[]' NOT NULL,
	`valid_from` text DEFAULT '' NOT NULL,
	`valid_until` text DEFAULT '' NOT NULL,
	`recorded_at` text NOT NULL,
	`decided_at` text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `entry_references` (
	`id` text PRIMARY KEY,
	`entry_id` text NOT NULL,
	`item_id` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`found` integer,
	`checked_at` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `entries_by_type` ON `entries` (`type`);--> statement-breakpoint
CREATE INDEX `entries_by_status` ON `entries` (`status`);--> statement-breakpoint
CREATE INDEX `entry_attributes_by_entry` ON `entry_attributes` (`entry_id`);--> statement-breakpoint
CREATE INDEX `entry_links_by_from` ON `entry_links` (`from_id`);--> statement-breakpoint
CREATE INDEX `entry_links_by_to` ON `entry_links` (`to_id`);--> statement-breakpoint
CREATE INDEX `entry_links_by_status` ON `entry_links` (`status`);--> statement-breakpoint
CREATE INDEX `entry_references_by_entry` ON `entry_references` (`entry_id`);--> statement-breakpoint
CREATE INDEX `entry_references_by_item` ON `entry_references` (`item_id`);