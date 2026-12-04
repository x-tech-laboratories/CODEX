CREATE TABLE `tag_assignments` (
	`target_kind` text NOT NULL,
	`target_id` text NOT NULL,
	`tag_id` text NOT NULL,
	CONSTRAINT `tag_assignments_pk` PRIMARY KEY(`target_kind`, `target_id`, `tag_id`),
	CONSTRAINT `fk_tag_assignments_tag_id_tags_id_fk` FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `tag_groups` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`created_at` text NOT NULL,
	`position` real DEFAULT 0 NOT NULL,
	`is_single_choice` integer DEFAULT 0 NOT NULL,
	`is_rule` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `tags` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`created_at` text NOT NULL,
	`group_id` text NOT NULL,
	`parent_id` text,
	`position` real DEFAULT 0 NOT NULL,
	`rule` text,
	`color` text,
	`icon` text,
	`shows_on_rows` integer DEFAULT 1 NOT NULL,
	CONSTRAINT `fk_tags_group_id_tag_groups_id_fk` FOREIGN KEY (`group_id`) REFERENCES `tag_groups`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `tag_assignments_by_tag` ON `tag_assignments` (`tag_id`);--> statement-breakpoint
CREATE INDEX `tag_assignments_by_target` ON `tag_assignments` (`target_kind`,`target_id`);--> statement-breakpoint
CREATE INDEX `tags_by_group` ON `tags` (`group_id`);--> statement-breakpoint
CREATE INDEX `tags_by_parent` ON `tags` (`parent_id`);