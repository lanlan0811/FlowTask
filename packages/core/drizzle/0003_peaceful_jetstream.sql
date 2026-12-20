ALTER TABLE `cognitive_sessions` ADD `origin` text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE `cognitive_sessions` ADD `trigger_tool` text;--> statement-breakpoint
ALTER TABLE `cognitive_sessions` ADD `trigger_client` text;--> statement-breakpoint
ALTER TABLE `cognitive_sessions` ADD `triggered_at` text;--> statement-breakpoint
CREATE UNIQUE INDEX `cognitive_sessions_active_auto_unique` ON `cognitive_sessions` (`root_task_id`) WHERE origin = 'mcp-auto' AND status IN ('created', 'running', 'waiting');