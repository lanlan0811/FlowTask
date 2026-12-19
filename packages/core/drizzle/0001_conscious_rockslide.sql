CREATE TABLE `cognitive_checkpoints` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`cycle_id` text,
	`revision` integer NOT NULL,
	`reason` text NOT NULL,
	`state` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `cognitive_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`cycle_id`) REFERENCES `cognitive_cycles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `cognitive_checkpoints_session_created_idx` ON `cognitive_checkpoints` (`session_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `cognitive_cycles` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`seq` integer NOT NULL,
	`trigger_kind` text NOT NULL,
	`trigger_key` text NOT NULL,
	`trigger_detail` text,
	`attempt` integer DEFAULT 1 NOT NULL,
	`perception` text NOT NULL,
	`evaluation` text NOT NULL,
	`inner_loop` text NOT NULL,
	`decision` text,
	`decision_id` text,
	`action` text,
	`verify` text NOT NULL,
	`status` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `cognitive_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cognitive_cycles_session_seq_unique` ON `cognitive_cycles` (`session_id`,`seq`);--> statement-breakpoint
CREATE UNIQUE INDEX `cognitive_cycles_session_trigger_unique` ON `cognitive_cycles` (`session_id`,`trigger_key`);--> statement-breakpoint
CREATE INDEX `cognitive_cycles_session_created_idx` ON `cognitive_cycles` (`session_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `cognitive_decisions` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`cycle_id` text NOT NULL,
	`decision` text NOT NULL,
	`reason_code` text NOT NULL,
	`reason` text NOT NULL,
	`task_id` text,
	`action` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `cognitive_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`cycle_id`) REFERENCES `cognitive_cycles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cognitive_decisions_idempotency_unique` ON `cognitive_decisions` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `cognitive_decisions_session_created_idx` ON `cognitive_decisions` (`session_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `cognitive_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`root_task_id` text NOT NULL,
	`status` text DEFAULT 'created' NOT NULL,
	`policy` text NOT NULL,
	`objective` text NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`started_at` text,
	`ended_at` text,
	`last_cycle_at` text
);
--> statement-breakpoint
CREATE INDEX `cognitive_sessions_root_idx` ON `cognitive_sessions` (`root_task_id`);--> statement-breakpoint
CREATE INDEX `cognitive_sessions_status_idx` ON `cognitive_sessions` (`status`);--> statement-breakpoint
CREATE INDEX `cognitive_sessions_created_idx` ON `cognitive_sessions` (`created_at`);--> statement-breakpoint
CREATE TABLE `cognitive_signals` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`cycle_id` text,
	`kind` text NOT NULL,
	`value` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `cognitive_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`cycle_id`) REFERENCES `cognitive_cycles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `cognitive_signals_session_created_idx` ON `cognitive_signals` (`session_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `cognitive_signals_kind_idx` ON `cognitive_signals` (`session_id`,`kind`);--> statement-breakpoint
CREATE TABLE `cognitive_states` (
	`session_id` text PRIMARY KEY NOT NULL,
	`revision` integer NOT NULL,
	`state` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `cognitive_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
