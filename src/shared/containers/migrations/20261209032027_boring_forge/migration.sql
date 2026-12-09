CREATE TABLE `routing_pending_moves` (
	`id` text PRIMARY KEY,
	`item_id` text NOT NULL,
	`rule_id` text NOT NULL,
	`target_node_id` text NOT NULL,
	`collector` text NOT NULL,
	`external_container_id` text DEFAULT '' NOT NULL,
	`external_label` text DEFAULT '' NOT NULL,
	`reason` text DEFAULT 'preview' NOT NULL,
	`competing_rule_ids` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`error` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`decided_at` text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `routing_rules` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`condition_json` text NOT NULL,
	`target_node_id` text NOT NULL,
	`mode` text DEFAULT 'preview' NOT NULL,
	`sync_external` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `routing_pending_moves_by_status` ON `routing_pending_moves` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `routing_pending_moves_by_item` ON `routing_pending_moves` (`item_id`,`status`);--> statement-breakpoint
CREATE INDEX `routing_rules_by_position` ON `routing_rules` (`position`,`id`);--> statement-breakpoint
CREATE INDEX `routing_rules_by_target` ON `routing_rules` (`target_node_id`);