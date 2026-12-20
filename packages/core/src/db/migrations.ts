// 该文件由 drizzle-kit 生成的 0000_sad_hemingway.sql 内嵌而来。
// 修改 schema 后请重新运行 npm run db:generate 并同步本文件。
export const INITIAL_MIGRATION_SQL: readonly string[] = [
  "CREATE TABLE `acceptance_criteria` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`task_id` text NOT NULL,\n\t`content` text NOT NULL,\n\t`status` text DEFAULT 'pending' NOT NULL,\n\t`require_manual_review` integer DEFAULT false NOT NULL,\n\t`position` integer DEFAULT 0 NOT NULL,\n\t`created_at` text NOT NULL,\n\t`updated_at` text NOT NULL,\n\tFOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade\n);",
  "CREATE INDEX `acceptance_criteria_task_idx` ON `acceptance_criteria` (`task_id`);",
  "CREATE INDEX `acceptance_criteria_task_status_idx` ON `acceptance_criteria` (`task_id`,`status`);",
  "CREATE INDEX `acceptance_criteria_position_idx` ON `acceptance_criteria` (`task_id`,`position`);",
  "CREATE TABLE `acceptance_submissions` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`task_id` text NOT NULL,\n\t`passed` integer NOT NULL,\n\t`mode` text NOT NULL,\n\t`notes` text,\n\t`criteria_results` text NOT NULL,\n\t`source` text NOT NULL,\n\t`created_at` text NOT NULL,\n\tFOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade\n);",
  "CREATE INDEX `acceptance_submissions_task_idx` ON `acceptance_submissions` (`task_id`,`created_at`);",
  "CREATE INDEX `acceptance_submissions_created_idx` ON `acceptance_submissions` (`created_at`);",
  "CREATE TABLE `artifacts` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`original_name` text NOT NULL,\n\t`mime` text NOT NULL,\n\t`size` integer NOT NULL,\n\t`sha256` text NOT NULL,\n\t`relative_path` text NOT NULL,\n\t`created_at` text NOT NULL\n);",
  "CREATE TABLE `audit_logs` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`entity_type` text NOT NULL,\n\t`entity_id` text NOT NULL,\n\t`action` text NOT NULL,\n\t`source` text NOT NULL,\n\t`actor` text NOT NULL,\n\t`before` text,\n\t`after` text,\n\t`summary` text NOT NULL,\n\t`created_at` text NOT NULL\n);",
  "CREATE INDEX `audit_logs_created_idx` ON `audit_logs` (`created_at`,`id`);",
  "CREATE INDEX `audit_logs_entity_idx` ON `audit_logs` (`entity_type`,`entity_id`);",
  "CREATE INDEX `audit_logs_action_idx` ON `audit_logs` (`action`);",
  "CREATE INDEX `audit_logs_source_idx` ON `audit_logs` (`source`);",
  "CREATE TABLE `brainstorm_nodes` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`brainstorm_id` text NOT NULL,\n\t`parent_id` text,\n\t`type` text NOT NULL,\n\t`content` text NOT NULL,\n\t`status` text DEFAULT 'proposed' NOT NULL,\n\t`source` text NOT NULL,\n\t`position_x` real,\n\t`position_y` real,\n\t`created_at` text NOT NULL,\n\t`updated_at` text NOT NULL,\n\tFOREIGN KEY (`brainstorm_id`) REFERENCES `brainstorms`(`id`) ON UPDATE no action ON DELETE cascade,\n\tFOREIGN KEY (`parent_id`) REFERENCES `brainstorm_nodes`(`id`) ON UPDATE no action ON DELETE set null\n);",
  "CREATE INDEX `brainstorm_nodes_brainstorm_idx` ON `brainstorm_nodes` (`brainstorm_id`);",
  "CREATE INDEX `brainstorm_nodes_parent_idx` ON `brainstorm_nodes` (`parent_id`);",
  "CREATE INDEX `brainstorm_nodes_status_idx` ON `brainstorm_nodes` (`brainstorm_id`,`status`);",
  "CREATE TABLE `brainstorm_task_links` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`brainstorm_id` text NOT NULL,\n\t`version_id` text NOT NULL,\n\t`node_id` text NOT NULL,\n\t`task_id` text NOT NULL,\n\t`created_at` text NOT NULL,\n\tFOREIGN KEY (`brainstorm_id`) REFERENCES `brainstorms`(`id`) ON UPDATE no action ON DELETE cascade,\n\tFOREIGN KEY (`version_id`) REFERENCES `brainstorm_versions`(`id`) ON UPDATE no action ON DELETE cascade,\n\tFOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade\n);",
  "CREATE INDEX `brainstorm_task_links_brainstorm_idx` ON `brainstorm_task_links` (`brainstorm_id`);",
  "CREATE INDEX `brainstorm_task_links_task_idx` ON `brainstorm_task_links` (`task_id`);",
  "CREATE INDEX `brainstorm_task_links_version_idx` ON `brainstorm_task_links` (`version_id`);",
  "CREATE TABLE `brainstorm_versions` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`brainstorm_id` text NOT NULL,\n\t`version_no` integer NOT NULL,\n\t`snapshot` text NOT NULL,\n\t`note` text,\n\t`created_at` text NOT NULL,\n\tFOREIGN KEY (`brainstorm_id`) REFERENCES `brainstorms`(`id`) ON UPDATE no action ON DELETE cascade\n);",
  "CREATE UNIQUE INDEX `brainstorm_versions_brainstorm_version_unique` ON `brainstorm_versions` (`brainstorm_id`,`version_no`);",
  "CREATE INDEX `brainstorm_versions_brainstorm_idx` ON `brainstorm_versions` (`brainstorm_id`);",
  "CREATE TABLE `brainstorms` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`title` text NOT NULL,\n\t`seed_idea` text NOT NULL,\n\t`stage` text DEFAULT 'idea' NOT NULL,\n\t`status` text DEFAULT 'active' NOT NULL,\n\t`forked_from_version_id` text,\n\t`created_at` text NOT NULL,\n\t`updated_at` text NOT NULL\n);",
  "CREATE INDEX `brainstorms_status_idx` ON `brainstorms` (`status`);",
  "CREATE INDEX `brainstorms_created_idx` ON `brainstorms` (`created_at`);",
  "CREATE TABLE `evidence` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`task_id` text NOT NULL,\n\t`issue_id` text,\n\t`criterion_id` text,\n\t`kind` text NOT NULL,\n\t`title` text NOT NULL,\n\t`content` text NOT NULL,\n\t`artifact_id` text,\n\t`source` text NOT NULL,\n\t`created_at` text NOT NULL,\n\tFOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade,\n\tFOREIGN KEY (`issue_id`) REFERENCES `issues`(`id`) ON UPDATE no action ON DELETE set null,\n\tFOREIGN KEY (`criterion_id`) REFERENCES `acceptance_criteria`(`id`) ON UPDATE no action ON DELETE set null,\n\tFOREIGN KEY (`artifact_id`) REFERENCES `artifacts`(`id`) ON UPDATE no action ON DELETE set null\n);",
  "CREATE INDEX `evidence_task_idx` ON `evidence` (`task_id`,`created_at`);",
  "CREATE INDEX `evidence_issue_idx` ON `evidence` (`issue_id`);",
  "CREATE INDEX `evidence_criterion_idx` ON `evidence` (`criterion_id`);",
  "CREATE INDEX `evidence_artifact_idx` ON `evidence` (`artifact_id`);",
  "CREATE TABLE `git_repos` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`task_id` text NOT NULL,\n\t`path` text NOT NULL,\n\t`created_at` text NOT NULL,\n\tFOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade\n);",
  "CREATE UNIQUE INDEX `git_repos_task_id_unique` ON `git_repos` (`task_id`);",
  "CREATE INDEX `git_repos_task_idx` ON `git_repos` (`task_id`);",
  "CREATE TABLE `integration_logs` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`kind` text NOT NULL,\n\t`tool_or_route` text NOT NULL,\n\t`client` text NOT NULL,\n\t`duration_ms` integer NOT NULL,\n\t`ok` integer NOT NULL,\n\t`error_code` text,\n\t`request_summary` text NOT NULL,\n\t`created_at` text NOT NULL\n);",
  "CREATE INDEX `integration_logs_created_idx` ON `integration_logs` (`created_at`,`id`);",
  "CREATE INDEX `integration_logs_kind_idx` ON `integration_logs` (`kind`);",
  "CREATE INDEX `integration_logs_ok_idx` ON `integration_logs` (`ok`);",
  "CREATE INDEX `integration_logs_route_idx` ON `integration_logs` (`tool_or_route`);",
  "CREATE TABLE `issue_criteria` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`issue_id` text NOT NULL,\n\t`content` text NOT NULL,\n\t`status` text DEFAULT 'pending' NOT NULL,\n\t`position` integer DEFAULT 0 NOT NULL,\n\tFOREIGN KEY (`issue_id`) REFERENCES `issues`(`id`) ON UPDATE no action ON DELETE cascade\n);",
  "CREATE INDEX `issue_criteria_issue_idx` ON `issue_criteria` (`issue_id`,`position`);",
  "CREATE TABLE `issue_verifications` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`issue_id` text NOT NULL,\n\t`passed` integer NOT NULL,\n\t`mode` text NOT NULL,\n\t`notes` text,\n\t`results` text NOT NULL,\n\t`source` text NOT NULL,\n\t`created_at` text NOT NULL,\n\tFOREIGN KEY (`issue_id`) REFERENCES `issues`(`id`) ON UPDATE no action ON DELETE cascade\n);",
  "CREATE INDEX `issue_verifications_issue_idx` ON `issue_verifications` (`issue_id`,`created_at`);",
  "CREATE TABLE `issues` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`task_id` text NOT NULL,\n\t`title` text NOT NULL,\n\t`description` text DEFAULT '' NOT NULL,\n\t`severity` text DEFAULT 'normal' NOT NULL,\n\t`status` text DEFAULT 'open' NOT NULL,\n\t`acceptance_mode` text DEFAULT 'ai_self' NOT NULL,\n\t`created_at` text NOT NULL,\n\t`updated_at` text NOT NULL,\n\t`resolved_at` text,\n\tFOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade\n);",
  "CREATE INDEX `issues_task_idx` ON `issues` (`task_id`);",
  "CREATE INDEX `issues_status_idx` ON `issues` (`status`);",
  "CREATE INDEX `issues_severity_idx` ON `issues` (`severity`);",
  "CREATE INDEX `issues_created_idx` ON `issues` (`created_at`);",
  "CREATE TABLE `notification_logs` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`task_id` text NOT NULL,\n\t`kind` text DEFAULT 'due' NOT NULL,\n\t`due_at` text NOT NULL,\n\t`fired_at` text NOT NULL\n);",
  "CREATE UNIQUE INDEX `notification_logs_task_due_unique` ON `notification_logs` (`task_id`,`due_at`);",
  "CREATE INDEX `notification_logs_fired_idx` ON `notification_logs` (`fired_at`);",
  "CREATE INDEX `notification_logs_task_idx` ON `notification_logs` (`task_id`);",
  "CREATE TABLE `settings` (\n\t`key` text PRIMARY KEY NOT NULL,\n\t`value` text NOT NULL\n);",
  "CREATE TABLE `task_dependencies` (\n\t`task_id` text NOT NULL,\n\t`depends_on_task_id` text NOT NULL,\n\tPRIMARY KEY(`task_id`, `depends_on_task_id`),\n\tFOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade,\n\tFOREIGN KEY (`depends_on_task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade\n);",
  "CREATE INDEX `task_dependencies_depends_on_idx` ON `task_dependencies` (`depends_on_task_id`);",
  "CREATE TABLE `task_git_commits` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`task_id` text NOT NULL,\n\t`sha` text NOT NULL,\n\t`branch` text NOT NULL,\n\t`subject` text NOT NULL,\n\t`author` text NOT NULL,\n\t`committed_at` text NOT NULL,\n\t`files_changed` integer NOT NULL,\n\t`insertions` integer NOT NULL,\n\t`deletions` integer NOT NULL,\n\t`source` text NOT NULL,\n\t`created_at` text NOT NULL,\n\tFOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade\n);",
  "CREATE UNIQUE INDEX `task_git_commits_task_sha_unique` ON `task_git_commits` (`task_id`,`sha`);",
  "CREATE INDEX `task_git_commits_task_idx` ON `task_git_commits` (`task_id`,`committed_at`);",
  "CREATE TABLE `task_templates` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`name` text NOT NULL,\n\t`description` text DEFAULT '' NOT NULL,\n\t`definition` text NOT NULL,\n\t`created_at` text NOT NULL,\n\t`updated_at` text NOT NULL\n);",
  "CREATE INDEX `task_templates_updated_idx` ON `task_templates` (`updated_at`);",
  "CREATE TABLE `tasks` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`parent_id` text,\n\t`title` text NOT NULL,\n\t`description` text DEFAULT '' NOT NULL,\n\t`status` text DEFAULT 'pending' NOT NULL,\n\t`priority` text DEFAULT 'medium' NOT NULL,\n\t`due_at` text,\n\t`block_deep` integer DEFAULT false NOT NULL,\n\t`position` integer DEFAULT 0 NOT NULL,\n\t`tags` text DEFAULT '[]' NOT NULL,\n\t`started_at` text,\n\t`completed_at` text,\n\t`created_at` text NOT NULL,\n\t`updated_at` text NOT NULL,\n\tFOREIGN KEY (`parent_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action\n);",
  "CREATE INDEX `tasks_parent_position_idx` ON `tasks` (`parent_id`,`position`);",
  "CREATE INDEX `tasks_status_idx` ON `tasks` (`status`);",
  "CREATE INDEX `tasks_due_at_idx` ON `tasks` (`due_at`);",
  "CREATE INDEX `tasks_priority_idx` ON `tasks` (`priority`);",
  "CREATE INDEX `tasks_created_at_idx` ON `tasks` (`created_at`);",
]

// 由 drizzle-kit 生成的 0001_conscious_rockslide.sql 内嵌而来。
export const COGNITIVE_MIGRATION_SQL: readonly string[] = [
  "CREATE TABLE `cognitive_checkpoints` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`session_id` text NOT NULL,\n\t`cycle_id` text,\n\t`revision` integer NOT NULL,\n\t`reason` text NOT NULL,\n\t`state` text NOT NULL,\n\t`created_at` text NOT NULL,\n\tFOREIGN KEY (`session_id`) REFERENCES `cognitive_sessions`(`id`) ON UPDATE no action ON DELETE cascade,\n\tFOREIGN KEY (`cycle_id`) REFERENCES `cognitive_cycles`(`id`) ON UPDATE no action ON DELETE cascade\n);",
  "CREATE INDEX `cognitive_checkpoints_session_created_idx` ON `cognitive_checkpoints` (`session_id`,`created_at`);",
  "CREATE TABLE `cognitive_cycles` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`session_id` text NOT NULL,\n\t`seq` integer NOT NULL,\n\t`trigger_kind` text NOT NULL,\n\t`trigger_key` text NOT NULL,\n\t`trigger_detail` text,\n\t`attempt` integer DEFAULT 1 NOT NULL,\n\t`perception` text NOT NULL,\n\t`evaluation` text NOT NULL,\n\t`inner_loop` text NOT NULL,\n\t`decision` text,\n\t`decision_id` text,\n\t`action` text,\n\t`verify` text NOT NULL,\n\t`status` text NOT NULL,\n\t`started_at` text NOT NULL,\n\t`finished_at` text NOT NULL,\n\t`created_at` text NOT NULL,\n\tFOREIGN KEY (`session_id`) REFERENCES `cognitive_sessions`(`id`) ON UPDATE no action ON DELETE cascade\n);",
  "CREATE UNIQUE INDEX `cognitive_cycles_session_seq_unique` ON `cognitive_cycles` (`session_id`,`seq`);",
  "CREATE UNIQUE INDEX `cognitive_cycles_session_trigger_unique` ON `cognitive_cycles` (`session_id`,`trigger_key`);",
  "CREATE INDEX `cognitive_cycles_session_created_idx` ON `cognitive_cycles` (`session_id`,`created_at`);",
  "CREATE TABLE `cognitive_decisions` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`session_id` text NOT NULL,\n\t`cycle_id` text NOT NULL,\n\t`decision` text NOT NULL,\n\t`reason_code` text NOT NULL,\n\t`reason` text NOT NULL,\n\t`task_id` text,\n\t`action` text NOT NULL,\n\t`idempotency_key` text NOT NULL,\n\t`created_at` text NOT NULL,\n\tFOREIGN KEY (`session_id`) REFERENCES `cognitive_sessions`(`id`) ON UPDATE no action ON DELETE cascade,\n\tFOREIGN KEY (`cycle_id`) REFERENCES `cognitive_cycles`(`id`) ON UPDATE no action ON DELETE cascade\n);",
  "CREATE UNIQUE INDEX `cognitive_decisions_idempotency_unique` ON `cognitive_decisions` (`idempotency_key`);",
  "CREATE INDEX `cognitive_decisions_session_created_idx` ON `cognitive_decisions` (`session_id`,`created_at`);",
  "CREATE TABLE `cognitive_sessions` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`root_task_id` text NOT NULL,\n\t`status` text DEFAULT 'created' NOT NULL,\n\t`policy` text NOT NULL,\n\t`objective` text NOT NULL,\n\t`revision` integer DEFAULT 0 NOT NULL,\n\t`created_at` text NOT NULL,\n\t`updated_at` text NOT NULL,\n\t`started_at` text,\n\t`ended_at` text,\n\t`last_cycle_at` text\n);",
  "CREATE INDEX `cognitive_sessions_root_idx` ON `cognitive_sessions` (`root_task_id`);",
  "CREATE INDEX `cognitive_sessions_status_idx` ON `cognitive_sessions` (`status`);",
  "CREATE INDEX `cognitive_sessions_created_idx` ON `cognitive_sessions` (`created_at`);",
  "CREATE TABLE `cognitive_signals` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`session_id` text NOT NULL,\n\t`cycle_id` text,\n\t`kind` text NOT NULL,\n\t`value` text NOT NULL,\n\t`created_at` text NOT NULL,\n\tFOREIGN KEY (`session_id`) REFERENCES `cognitive_sessions`(`id`) ON UPDATE no action ON DELETE cascade,\n\tFOREIGN KEY (`cycle_id`) REFERENCES `cognitive_cycles`(`id`) ON UPDATE no action ON DELETE cascade\n);",
  "CREATE INDEX `cognitive_signals_session_created_idx` ON `cognitive_signals` (`session_id`,`created_at`);",
  "CREATE INDEX `cognitive_signals_kind_idx` ON `cognitive_signals` (`session_id`,`kind`);",
  "CREATE TABLE `cognitive_states` (\n\t`session_id` text PRIMARY KEY NOT NULL,\n\t`revision` integer NOT NULL,\n\t`state` text NOT NULL,\n\t`updated_at` text NOT NULL,\n\tFOREIGN KEY (`session_id`) REFERENCES `cognitive_sessions`(`id`) ON UPDATE no action ON DELETE cascade\n);"
]

// 由 drizzle-kit 生成的 0002_strong_deathbird.sql 内嵌而来。
export const TASK_PROGRESS_MIGRATION_SQL: readonly string[] = [
  "ALTER TABLE `tasks` ADD `progress_percent` integer;",
  "ALTER TABLE `tasks` ADD `progress_note` text;",
  "ALTER TABLE `tasks` ADD `progress_updated_at` text;"
]

// 由 drizzle-kit 生成的 0003_peaceful_jetstream.sql 内嵌而来。
export const COGNITIVE_AUTO_TRIGGER_MIGRATION_SQL: readonly string[] = [
  "ALTER TABLE `cognitive_sessions` ADD `origin` text DEFAULT 'manual' NOT NULL;",
  "ALTER TABLE `cognitive_sessions` ADD `trigger_tool` text;",
  "ALTER TABLE `cognitive_sessions` ADD `trigger_client` text;",
  "ALTER TABLE `cognitive_sessions` ADD `triggered_at` text;",
  "CREATE UNIQUE INDEX `cognitive_sessions_active_auto_unique` ON `cognitive_sessions` (`root_task_id`) WHERE origin = 'mcp-auto' AND status IN ('created', 'running', 'waiting');"
]

// 由 drizzle-kit 生成的 0004_careless_gargoyle.sql 内嵌而来；末尾增加 COMPLETE 防御触发器。
export const DELIVERY_GATE_MIGRATION_SQL: readonly string[] = [
  "CREATE TABLE `delivery_gate_checks` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`run_id` text NOT NULL,\n\t`check_key` text NOT NULL,\n\t`title` text NOT NULL,\n\t`required` integer NOT NULL,\n\t`kind` text NOT NULL,\n\t`status` text NOT NULL,\n\t`evidence_type` text,\n\t`exit_code` integer,\n\t`started_at` text,\n\t`completed_at` text,\n\t`summary` text,\n\t`details` text,\n\t`position` integer DEFAULT 0 NOT NULL,\n\t`revision` integer DEFAULT 0 NOT NULL,\n\tFOREIGN KEY (`run_id`) REFERENCES `delivery_gate_runs`(`id`) ON UPDATE no action ON DELETE cascade\n);",
  "CREATE UNIQUE INDEX `delivery_gate_checks_run_key_unique` ON `delivery_gate_checks` (`run_id`,`check_key`);",
  "CREATE INDEX `delivery_gate_checks_run_position_idx` ON `delivery_gate_checks` (`run_id`,`position`);",
  "CREATE TABLE `delivery_gate_configs` (\n\t`root_task_id` text PRIMARY KEY NOT NULL,\n\t`profile` text NOT NULL,\n\t`enforced` integer NOT NULL,\n\t`policy_version` integer NOT NULL,\n\t`policy_json` text NOT NULL,\n\t`created_at` text NOT NULL,\n\t`updated_at` text NOT NULL\n);",
  "CREATE INDEX `delivery_gate_configs_updated_idx` ON `delivery_gate_configs` (`updated_at`);",
  "CREATE TABLE `delivery_gate_evidence` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`run_id` text NOT NULL,\n\t`check_id` text,\n\t`source` text NOT NULL,\n\t`evidence_type` text NOT NULL,\n\t`snapshot_hash` text NOT NULL,\n\t`content` text NOT NULL,\n\t`content_hash` text NOT NULL,\n\t`created_at` text NOT NULL,\n\t`valid` integer DEFAULT true NOT NULL,\n\t`invalidated_at` text,\n\t`invalidated_reason` text,\n\t`created_by` text,\n\t`idempotency_key` text,\n\tFOREIGN KEY (`run_id`) REFERENCES `delivery_gate_runs`(`id`) ON UPDATE no action ON DELETE cascade,\n\tFOREIGN KEY (`check_id`) REFERENCES `delivery_gate_checks`(`id`) ON UPDATE no action ON DELETE set null\n);",
  "CREATE UNIQUE INDEX `delivery_gate_evidence_run_idempotency_unique` ON `delivery_gate_evidence` (`run_id`,`idempotency_key`);",
  "CREATE INDEX `delivery_gate_evidence_run_created_idx` ON `delivery_gate_evidence` (`run_id`,`created_at`);",
  "CREATE INDEX `delivery_gate_evidence_check_idx` ON `delivery_gate_evidence` (`check_id`);",
  "CREATE INDEX `delivery_gate_evidence_snapshot_idx` ON `delivery_gate_evidence` (`snapshot_hash`);",
  "CREATE TABLE `delivery_gate_repairs` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`run_id` text NOT NULL,\n\t`check_id` text NOT NULL,\n\t`root_task_id` text NOT NULL,\n\t`target_task_id` text,\n\t`issue_id` text,\n\t`failed_evidence_id` text,\n\t`file_paths` text DEFAULT '[]' NOT NULL,\n\t`description` text NOT NULL,\n\t`was_task_created` integer DEFAULT false NOT NULL,\n\t`created_at` text NOT NULL,\n\tFOREIGN KEY (`run_id`) REFERENCES `delivery_gate_runs`(`id`) ON UPDATE no action ON DELETE cascade,\n\tFOREIGN KEY (`check_id`) REFERENCES `delivery_gate_checks`(`id`) ON UPDATE no action ON DELETE cascade\n);",
  "CREATE UNIQUE INDEX `delivery_gate_repairs_run_check_unique` ON `delivery_gate_repairs` (`run_id`,`check_id`);",
  "CREATE INDEX `delivery_gate_repairs_root_idx` ON `delivery_gate_repairs` (`root_task_id`,`created_at`);",
  "CREATE TABLE `delivery_gate_runner_executions` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`run_id` text NOT NULL,\n\t`check_id` text NOT NULL,\n\t`snapshot_hash` text NOT NULL,\n\t`command_fingerprint` text NOT NULL,\n\t`status` text NOT NULL,\n\t`exit_code` integer,\n\t`timed_out` integer DEFAULT false NOT NULL,\n\t`cancelled` integer DEFAULT false NOT NULL,\n\t`stdout_hash` text,\n\t`stderr_hash` text,\n\t`stdout_bytes` integer DEFAULT 0 NOT NULL,\n\t`stderr_bytes` integer DEFAULT 0 NOT NULL,\n\t`output_location` text,\n\t`environment` text NOT NULL,\n\t`error_summary` text,\n\t`started_at` text NOT NULL,\n\t`completed_at` text,\n\t`created_at` text NOT NULL,\n\tFOREIGN KEY (`run_id`) REFERENCES `delivery_gate_runs`(`id`) ON UPDATE no action ON DELETE cascade,\n\tFOREIGN KEY (`check_id`) REFERENCES `delivery_gate_checks`(`id`) ON UPDATE no action ON DELETE cascade\n);",
  "CREATE INDEX `delivery_gate_executions_run_idx` ON `delivery_gate_runner_executions` (`run_id`,`started_at`);",
  "CREATE INDEX `delivery_gate_executions_check_idx` ON `delivery_gate_runner_executions` (`check_id`);",
  "CREATE TABLE `delivery_gate_runs` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`root_task_id` text NOT NULL,\n\t`session_id` text,\n\t`status` text NOT NULL,\n\t`outcome` text,\n\t`profile` text NOT NULL,\n\t`snapshot_hash` text NOT NULL,\n\t`snapshot_json` text NOT NULL,\n\t`policy_version` integer NOT NULL,\n\t`policy_json` text NOT NULL,\n\t`policy_hash` text NOT NULL,\n\t`attempt` integer NOT NULL,\n\t`revision` integer DEFAULT 0 NOT NULL,\n\t`created_at` text NOT NULL,\n\t`started_at` text,\n\t`completed_at` text,\n\t`invalidated_at` text,\n\t`invalidation_reason` text\n);",
  "CREATE UNIQUE INDEX `delivery_gate_runs_root_attempt_unique` ON `delivery_gate_runs` (`root_task_id`,`attempt`);",
  "CREATE UNIQUE INDEX `delivery_gate_runs_root_open_unique` ON `delivery_gate_runs` (`root_task_id`) WHERE \"delivery_gate_runs\".\"status\" IN ('pending', 'requested', 'validating', 'repair_required', 'blocked');",
  "CREATE INDEX `delivery_gate_runs_root_created_idx` ON `delivery_gate_runs` (`root_task_id`,`created_at`);",
  "CREATE INDEX `delivery_gate_runs_snapshot_idx` ON `delivery_gate_runs` (`snapshot_hash`);",
  "CREATE TRIGGER `cognitive_sessions_delivery_gate_guard`\nBEFORE UPDATE OF `status` ON `cognitive_sessions`\nWHEN NEW.`status` = 'completed' AND OLD.`status` <> 'completed'\n  AND EXISTS (\n    SELECT 1 FROM `delivery_gate_configs` c\n    WHERE c.`root_task_id` = NEW.`root_task_id` AND c.`enforced` = 1\n  )\n  AND NOT EXISTS (\n    SELECT 1 FROM `delivery_gate_runs` r\n    WHERE r.`root_task_id` = NEW.`root_task_id`\n      AND r.`status` = 'passed'\n      AND r.`invalidated_at` IS NULL\n      AND r.`policy_version` = (\n        SELECT c.`policy_version` FROM `delivery_gate_configs` c\n        WHERE c.`root_task_id` = NEW.`root_task_id`\n      )\n      AND r.`attempt` = (\n        SELECT MAX(r2.`attempt`) FROM `delivery_gate_runs` r2\n        WHERE r2.`root_task_id` = NEW.`root_task_id`\n      )\n  )\nBEGIN\n  SELECT RAISE(ABORT, 'DELIVERY_GATE_REQUIRED');\nEND;"
]

export const MIGRATIONS = [
  { id: '0000_init', statements: INITIAL_MIGRATION_SQL },
  { id: '0001_cognitive', statements: COGNITIVE_MIGRATION_SQL },
  { id: '0002_task_progress', statements: TASK_PROGRESS_MIGRATION_SQL },
  { id: '0003_cognitive_auto_trigger', statements: COGNITIVE_AUTO_TRIGGER_MIGRATION_SQL },
  { id: '0004_delivery_gate', statements: DELIVERY_GATE_MIGRATION_SQL }
] as const
