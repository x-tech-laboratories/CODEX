CREATE TABLE `conversation_compactions` (
	`id` text PRIMARY KEY,
	`conversation_id` text NOT NULL,
	`summary` text NOT NULL,
	`through_id` text NOT NULL,
	`through_at` text NOT NULL,
	`previous_id` text DEFAULT '' NOT NULL,
	`folded` integer DEFAULT 0 NOT NULL,
	`sources` text DEFAULT '["*"]' NOT NULL,
	`engine` text DEFAULT '' NOT NULL,
	`model` text DEFAULT '' NOT NULL,
	`input_tokens` integer DEFAULT 0 NOT NULL,
	`output_tokens` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `conversation_compactions_by_conversation` ON `conversation_compactions` (`conversation_id`,`through_at`);