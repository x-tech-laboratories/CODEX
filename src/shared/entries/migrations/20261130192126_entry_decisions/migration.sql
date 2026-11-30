CREATE TABLE `entry_decisions` (
	`id` text PRIMARY KEY,
	`target` text NOT NULL,
	`target_id` text NOT NULL,
	`made_by` text NOT NULL,
	`rule` text DEFAULT '' NOT NULL,
	`engine` text DEFAULT '' NOT NULL,
	`model` text DEFAULT '' NOT NULL,
	`decision` text NOT NULL,
	`decided_at` text NOT NULL
);
