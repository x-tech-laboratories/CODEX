PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_tag_assignments` (
	`target_id` text NOT NULL,
	`tag_id` text NOT NULL,
	CONSTRAINT `tag_assignments_pk` PRIMARY KEY(`target_id`, `tag_id`),
	CONSTRAINT `fk_tag_assignments_tag_id_tags_id_fk` FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
INSERT OR IGNORE INTO `__new_tag_assignments`(`target_id`, `tag_id`) SELECT `target_id`, `tag_id` FROM `tag_assignments`;--> statement-breakpoint
DROP TABLE `tag_assignments`;--> statement-breakpoint
ALTER TABLE `__new_tag_assignments` RENAME TO `tag_assignments`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `tag_assignments_by_tag` ON `tag_assignments` (`tag_id`);--> statement-breakpoint
CREATE INDEX `tag_assignments_by_target` ON `tag_assignments` (`target_id`);