CREATE TABLE `pass_changes` (
	`id` text PRIMARY KEY,
	`run_id` text DEFAULT '' NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`node_id` text NOT NULL,
	`before_branch` text NOT NULL,
	`after_branch` text NOT NULL,
	`undo_data` text NOT NULL,
	`applied_at` text NOT NULL,
	`undone_at` text DEFAULT '' NOT NULL
);
