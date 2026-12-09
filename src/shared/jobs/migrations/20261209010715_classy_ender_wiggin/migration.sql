CREATE TABLE `job_events` (
	`job_id` text PRIMARY KEY,
	`event` text NOT NULL,
	`queued_at` text NOT NULL
);
