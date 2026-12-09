// Written by x-app-bundle-migrations from the migration folders beside it; run it again after drizzle-kit generate.

import type { DrizzleMigration } from "@x-tech-laboratories/x-app/drizzle";

export const migrations: DrizzleMigration[] = [
  {
    "name": "20261209032027_boring_forge",
    "statements": [
      "CREATE TABLE `routing_pending_moves` (\n\t`id` text PRIMARY KEY,\n\t`item_id` text NOT NULL,\n\t`rule_id` text NOT NULL,\n\t`target_node_id` text NOT NULL,\n\t`collector` text NOT NULL,\n\t`external_container_id` text DEFAULT '' NOT NULL,\n\t`external_label` text DEFAULT '' NOT NULL,\n\t`reason` text DEFAULT 'preview' NOT NULL,\n\t`competing_rule_ids` text DEFAULT '[]' NOT NULL,\n\t`status` text DEFAULT 'pending' NOT NULL,\n\t`error` text DEFAULT '' NOT NULL,\n\t`created_at` text NOT NULL,\n\t`decided_at` text DEFAULT '' NOT NULL\n);",
      "CREATE TABLE `routing_rules` (\n\t`id` text PRIMARY KEY,\n\t`name` text NOT NULL,\n\t`position` integer DEFAULT 0 NOT NULL,\n\t`enabled` integer DEFAULT 1 NOT NULL,\n\t`condition_json` text NOT NULL,\n\t`target_node_id` text NOT NULL,\n\t`mode` text DEFAULT 'preview' NOT NULL,\n\t`sync_external` integer DEFAULT 1 NOT NULL,\n\t`created_at` text NOT NULL,\n\t`updated_at` text NOT NULL\n);",
      "CREATE INDEX `routing_pending_moves_by_status` ON `routing_pending_moves` (`status`,`created_at`);",
      "CREATE INDEX `routing_pending_moves_by_item` ON `routing_pending_moves` (`item_id`,`status`);",
      "CREATE INDEX `routing_rules_by_position` ON `routing_rules` (`position`,`id`);",
      "CREATE INDEX `routing_rules_by_target` ON `routing_rules` (`target_node_id`);"
    ]
  }
];
