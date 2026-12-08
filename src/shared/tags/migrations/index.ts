// Written by x-app-bundle-migrations from the migration folders beside it; run it again after drizzle-kit generate.

import type { DrizzleMigration } from "@x-tech-laboratories/x-app/drizzle";

export const migrations: DrizzleMigration[] = [
  {
    "name": "20261204010122_amazing_enchantress",
    "statements": [
      "CREATE TABLE `tag_assignments` (\n\t`target_kind` text NOT NULL,\n\t`target_id` text NOT NULL,\n\t`tag_id` text NOT NULL,\n\tCONSTRAINT `tag_assignments_pk` PRIMARY KEY(`target_kind`, `target_id`, `tag_id`),\n\tCONSTRAINT `fk_tag_assignments_tag_id_tags_id_fk` FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON DELETE CASCADE\n);",
      "CREATE TABLE `tag_groups` (\n\t`id` text PRIMARY KEY,\n\t`name` text NOT NULL,\n\t`created_at` text NOT NULL,\n\t`position` real DEFAULT 0 NOT NULL,\n\t`is_single_choice` integer DEFAULT 0 NOT NULL,\n\t`is_rule` integer DEFAULT 0 NOT NULL\n);",
      "CREATE TABLE `tags` (\n\t`id` text PRIMARY KEY,\n\t`name` text NOT NULL,\n\t`created_at` text NOT NULL,\n\t`group_id` text NOT NULL,\n\t`parent_id` text,\n\t`position` real DEFAULT 0 NOT NULL,\n\t`rule` text,\n\t`color` text,\n\t`icon` text,\n\t`shows_on_rows` integer DEFAULT 1 NOT NULL,\n\tCONSTRAINT `fk_tags_group_id_tag_groups_id_fk` FOREIGN KEY (`group_id`) REFERENCES `tag_groups`(`id`) ON DELETE CASCADE\n);",
      "CREATE INDEX `tag_assignments_by_tag` ON `tag_assignments` (`tag_id`);",
      "CREATE INDEX `tag_assignments_by_target` ON `tag_assignments` (`target_kind`,`target_id`);",
      "CREATE INDEX `tags_by_group` ON `tags` (`group_id`);",
      "CREATE INDEX `tags_by_parent` ON `tags` (`parent_id`);"
    ]
  },
  {
    "name": "20261207191458_sudden_wind_dancer",
    "statements": [
      "PRAGMA foreign_keys=OFF;",
      "CREATE TABLE `__new_tag_assignments` (\n\t`target_id` text NOT NULL,\n\t`tag_id` text NOT NULL,\n\tCONSTRAINT `tag_assignments_pk` PRIMARY KEY(`target_id`, `tag_id`),\n\tCONSTRAINT `fk_tag_assignments_tag_id_tags_id_fk` FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON DELETE CASCADE\n);",
      "INSERT OR IGNORE INTO `__new_tag_assignments`(`target_id`, `tag_id`) SELECT `target_id`, `tag_id` FROM `tag_assignments`;",
      "DROP TABLE `tag_assignments`;",
      "ALTER TABLE `__new_tag_assignments` RENAME TO `tag_assignments`;",
      "PRAGMA foreign_keys=ON;",
      "CREATE INDEX `tag_assignments_by_tag` ON `tag_assignments` (`tag_id`);",
      "CREATE INDEX `tag_assignments_by_target` ON `tag_assignments` (`target_id`);"
    ]
  }
];
