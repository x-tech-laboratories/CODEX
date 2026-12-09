CREATE TABLE `binding_runs` (
	`context_id` text NOT NULL,
	`collector` text NOT NULL,
	`feed_id` text NOT NULL,
	`synced_at` text NOT NULL,
	`status` text NOT NULL,
	`error` text DEFAULT '' NOT NULL,
	`report` text DEFAULT '{}' NOT NULL,
	CONSTRAINT `binding_runs_pk` PRIMARY KEY(`context_id`, `collector`, `feed_id`)
);
--> statement-breakpoint
ALTER TABLE `context_feeds` ADD `direction` text DEFAULT 'pull' NOT NULL;