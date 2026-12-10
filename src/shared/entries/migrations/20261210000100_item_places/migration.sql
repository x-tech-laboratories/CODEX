-- Every filed item becomes an item node in its places: a node for each item filed without one, then its place under each node holding it, the first filed its home when it has none, and filed_items goes.
INSERT OR IGNORE INTO `entries` (`id`, `type`, `title`, `body`, `attributes`, `status`, `made_by`, `engine`, `model`, `sources`, `created_at`, `changed_at`, `retired_at`, `is_fixed`)
SELECT `f`.`item_id`, 'item', substr(COALESCE(NULLIF(`i`.`title`, ''), `f`.`item_id`), 1, 200), '',
  json_object('external', json_object('collector', COALESCE(`i`.`collector`, CASE WHEN instr(`f`.`item_id`, ':') > 0 THEN substr(`f`.`item_id`, 1, instr(`f`.`item_id`, ':') - 1) ELSE '' END), 'source_id', COALESCE(`i`.`source_id`, substr(`f`.`item_id`, instr(`f`.`item_id`, ':') + 1)), 'kind', COALESCE(`i`.`kind`, 'link'))),
  'accepted', 'user', '', '', '[]', min(`f`.`added_at`), min(`f`.`added_at`), '', 0
FROM `filed_items` AS `f` LEFT JOIN `items` AS `i` ON `i`.`id` = `f`.`item_id`
WHERE NOT EXISTS (SELECT 1 FROM `entries` AS `e` WHERE `e`.`id` = `f`.`item_id`) AND NOT (COALESCE(`i`.`collector`, '') = 'conversation' AND COALESCE(`i`.`status`, '') = 'missing')
GROUP BY `f`.`item_id`;--> statement-breakpoint
INSERT OR IGNORE INTO `entry_parents` (`child_id`, `parent_id`, `position`, `is_home`, `added_at`, `note`, `via`, `found`, `checked_at`, `restates`)
SELECT `f`.`item_id`, `f`.`node_id`, 0,
  CASE WHEN EXISTS (SELECT 1 FROM `entry_parents` AS `p` WHERE `p`.`child_id` = `f`.`item_id` AND `p`.`is_home` = 1) THEN 0
    WHEN `f`.`node_id` = (SELECT `g`.`node_id` FROM `filed_items` AS `g` WHERE `g`.`item_id` = `f`.`item_id` AND EXISTS (SELECT 1 FROM `entries` AS `n` WHERE `n`.`id` = `g`.`node_id`) ORDER BY `g`.`added_at`, `g`.`node_id` LIMIT 1) THEN 1 ELSE 0 END,
  `f`.`added_at`, `f`.`note`, `f`.`via`, `f`.`found`, `f`.`checked_at`, `f`.`restates`
FROM `filed_items` AS `f`
WHERE EXISTS (SELECT 1 FROM `entries` AS `c` WHERE `c`.`id` = `f`.`item_id`) AND EXISTS (SELECT 1 FROM `entries` AS `n` WHERE `n`.`id` = `f`.`node_id`);--> statement-breakpoint
DROP TABLE IF EXISTS `filed_items`;
