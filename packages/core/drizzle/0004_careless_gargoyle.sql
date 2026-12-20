CREATE TABLE `delivery_gate_checks` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`check_key` text NOT NULL,
	`title` text NOT NULL,
	`required` integer NOT NULL,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`evidence_type` text,
	`exit_code` integer,
	`started_at` text,
	`completed_at` text,
	`summary` text,
	`details` text,
	`position` integer DEFAULT 0 NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `delivery_gate_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `delivery_gate_checks_run_key_unique` ON `delivery_gate_checks` (`run_id`,`check_key`);--> statement-breakpoint
CREATE INDEX `delivery_gate_checks_run_position_idx` ON `delivery_gate_checks` (`run_id`,`position`);--> statement-breakpoint
CREATE TABLE `delivery_gate_configs` (
	`root_task_id` text PRIMARY KEY NOT NULL,
	`profile` text NOT NULL,
	`enforced` integer NOT NULL,
	`policy_version` integer NOT NULL,
	`policy_json` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `delivery_gate_configs_updated_idx` ON `delivery_gate_configs` (`updated_at`);--> statement-breakpoint
CREATE TABLE `delivery_gate_evidence` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`check_id` text,
	`source` text NOT NULL,
	`evidence_type` text NOT NULL,
	`snapshot_hash` text NOT NULL,
	`content` text NOT NULL,
	`content_hash` text NOT NULL,
	`created_at` text NOT NULL,
	`valid` integer DEFAULT true NOT NULL,
	`invalidated_at` text,
	`invalidated_reason` text,
	`created_by` text,
	`idempotency_key` text,
	FOREIGN KEY (`run_id`) REFERENCES `delivery_gate_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`check_id`) REFERENCES `delivery_gate_checks`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `delivery_gate_evidence_run_idempotency_unique` ON `delivery_gate_evidence` (`run_id`,`idempotency_key`);--> statement-breakpoint
CREATE INDEX `delivery_gate_evidence_run_created_idx` ON `delivery_gate_evidence` (`run_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `delivery_gate_evidence_check_idx` ON `delivery_gate_evidence` (`check_id`);--> statement-breakpoint
CREATE INDEX `delivery_gate_evidence_snapshot_idx` ON `delivery_gate_evidence` (`snapshot_hash`);--> statement-breakpoint
CREATE TABLE `delivery_gate_repairs` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`check_id` text NOT NULL,
	`root_task_id` text NOT NULL,
	`target_task_id` text,
	`issue_id` text,
	`failed_evidence_id` text,
	`file_paths` text DEFAULT '[]' NOT NULL,
	`description` text NOT NULL,
	`was_task_created` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `delivery_gate_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`check_id`) REFERENCES `delivery_gate_checks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `delivery_gate_repairs_run_check_unique` ON `delivery_gate_repairs` (`run_id`,`check_id`);--> statement-breakpoint
CREATE INDEX `delivery_gate_repairs_root_idx` ON `delivery_gate_repairs` (`root_task_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `delivery_gate_runner_executions` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`check_id` text NOT NULL,
	`snapshot_hash` text NOT NULL,
	`command_fingerprint` text NOT NULL,
	`status` text NOT NULL,
	`exit_code` integer,
	`timed_out` integer DEFAULT false NOT NULL,
	`cancelled` integer DEFAULT false NOT NULL,
	`stdout_hash` text,
	`stderr_hash` text,
	`stdout_bytes` integer DEFAULT 0 NOT NULL,
	`stderr_bytes` integer DEFAULT 0 NOT NULL,
	`output_location` text,
	`environment` text NOT NULL,
	`error_summary` text,
	`started_at` text NOT NULL,
	`completed_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `delivery_gate_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`check_id`) REFERENCES `delivery_gate_checks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `delivery_gate_executions_run_idx` ON `delivery_gate_runner_executions` (`run_id`,`started_at`);--> statement-breakpoint
CREATE INDEX `delivery_gate_executions_check_idx` ON `delivery_gate_runner_executions` (`check_id`);--> statement-breakpoint
CREATE TABLE `delivery_gate_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`root_task_id` text NOT NULL,
	`session_id` text,
	`status` text NOT NULL,
	`outcome` text,
	`profile` text NOT NULL,
	`snapshot_hash` text NOT NULL,
	`snapshot_json` text NOT NULL,
	`policy_version` integer NOT NULL,
	`policy_json` text NOT NULL,
	`policy_hash` text NOT NULL,
	`attempt` integer NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`started_at` text,
	`completed_at` text,
	`invalidated_at` text,
	`invalidation_reason` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `delivery_gate_runs_root_attempt_unique` ON `delivery_gate_runs` (`root_task_id`,`attempt`);--> statement-breakpoint
CREATE UNIQUE INDEX `delivery_gate_runs_root_open_unique` ON `delivery_gate_runs` (`root_task_id`) WHERE "delivery_gate_runs"."status" IN ('pending', 'requested', 'validating', 'repair_required', 'blocked');--> statement-breakpoint
CREATE INDEX `delivery_gate_runs_root_created_idx` ON `delivery_gate_runs` (`root_task_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `delivery_gate_runs_snapshot_idx` ON `delivery_gate_runs` (`snapshot_hash`);--> statement-breakpoint
CREATE TRIGGER `cognitive_sessions_delivery_gate_guard`
BEFORE UPDATE OF `status` ON `cognitive_sessions`
WHEN NEW.`status` = 'completed' AND OLD.`status` <> 'completed'
  AND EXISTS (
    SELECT 1 FROM `delivery_gate_configs` c
    WHERE c.`root_task_id` = NEW.`root_task_id` AND c.`enforced` = 1
  )
  AND NOT EXISTS (
    SELECT 1 FROM `delivery_gate_runs` r
    WHERE r.`root_task_id` = NEW.`root_task_id`
      AND r.`status` = 'passed'
      AND r.`invalidated_at` IS NULL
      AND r.`policy_version` = (
        SELECT c.`policy_version` FROM `delivery_gate_configs` c
        WHERE c.`root_task_id` = NEW.`root_task_id`
      )
      AND r.`attempt` = (
        SELECT MAX(r2.`attempt`) FROM `delivery_gate_runs` r2
        WHERE r2.`root_task_id` = NEW.`root_task_id`
      )
  )
BEGIN
  SELECT RAISE(ABORT, 'DELIVERY_GATE_REQUIRED');
END;
