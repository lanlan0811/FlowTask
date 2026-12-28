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

// v2.4.4：默认强制方接、策略来源与 fail-closed COMPLETE 保护。
// 只有桌面用户显式保存的非强制自定义策略（enforced=0）可以放行；缺少策略时
// 不再因“没有启用门禁”而放行，直接 SQL 更新 cognitive_sessions 同样会被拒绝。
export const DELIVERY_GATE_AUTO_ENFORCEMENT_MIGRATION_SQL: readonly string[] = [
  "ALTER TABLE `delivery_gate_configs` ADD `policy_origin` text DEFAULT 'user' NOT NULL;",
  "ALTER TABLE `delivery_gate_configs` ADD `workspace_source` text DEFAULT 'user' NOT NULL;",
  "DROP TRIGGER IF EXISTS `cognitive_sessions_delivery_gate_guard`;",
  [
    'CREATE TRIGGER `cognitive_sessions_delivery_gate_guard`',
    'BEFORE UPDATE OF `status` ON `cognitive_sessions`',
    "WHEN NEW.`status` = 'completed' AND OLD.`status` <> 'completed'",
    '  AND NOT EXISTS (',
    '    SELECT 1 FROM `delivery_gate_configs` c',
    '    WHERE c.`root_task_id` = (',
    '      WITH RECURSIVE ancestors(id, parent_id) AS (',
    '        SELECT t.id, t.parent_id FROM tasks t WHERE t.id = NEW.`root_task_id`',
    '        UNION ALL',
    '        SELECT p.id, p.parent_id FROM tasks p JOIN ancestors a ON p.id = a.parent_id',
    '      )',
    '      SELECT id FROM ancestors WHERE parent_id IS NULL LIMIT 1',
    '    ) AND c.`enforced` = 0',
    '  )',
    '  AND NOT EXISTS (',
    '    SELECT 1 FROM `delivery_gate_runs` r',
    '    JOIN `delivery_gate_configs` c ON c.`root_task_id` = r.`root_task_id`',
    '    WHERE c.`root_task_id` = (',
    '      WITH RECURSIVE ancestors(id, parent_id) AS (',
    '        SELECT t.id, t.parent_id FROM tasks t WHERE t.id = NEW.`root_task_id`',
    '        UNION ALL',
    '        SELECT p.id, p.parent_id FROM tasks p JOIN ancestors a ON p.id = a.parent_id',
    '      )',
    '      SELECT id FROM ancestors WHERE parent_id IS NULL LIMIT 1',
    '    )',
    "      AND r.`status` = 'passed'",
    '      AND r.`invalidated_at` IS NULL',
    '      AND r.`policy_version` = c.`policy_version`',
    '      AND r.`attempt` = (',
    '        SELECT MAX(r2.`attempt`) FROM `delivery_gate_runs` r2',
    '        WHERE r2.`root_task_id` = c.`root_task_id`',
    '      )',
    '  )',
    'BEGIN',
    "  SELECT RAISE(ABORT, 'DELIVERY_GATE_REQUIRED');",
    'END;'
  ].join('\n')
]

// FCVM 自动触发 V2：显式授权/控制权/目标周期与持久化触发作业。
// 旧会话的 controller 由创建来源回填；v1 下会被隐式永久跳过的根显式标为
// manual，升级后不静默恢复自动化，用户可在桌面端主动恢复。
export const COGNITIVE_AUTOMATION_V2_MIGRATION_SQL: readonly string[] = [
  "ALTER TABLE `cognitive_sessions` ADD `controller` text DEFAULT 'user' NOT NULL;",
  'ALTER TABLE `cognitive_sessions` ADD `goal_epoch` integer DEFAULT 1 NOT NULL;',
  "UPDATE `cognitive_sessions` SET `controller` = 'auto' WHERE `origin` = 'mcp-auto';",
  [
    'CREATE TABLE `cognitive_root_controls` (',
    '  `root_task_id` text PRIMARY KEY NOT NULL,',
    "  `mode` text DEFAULT 'auto' NOT NULL,",
    '  `goal_epoch` integer DEFAULT 1 NOT NULL,',
    "  `goal_phase` text DEFAULT 'active' NOT NULL,",
    '  `auto_attempts` integer DEFAULT 0 NOT NULL,',
    '  `failure_count` integer DEFAULT 0 NOT NULL,',
    '  `backoff_until` text,',
    '  `rearmed_at` text,',
    '  `updated_at` text NOT NULL,',
    '  `updated_by_source` text,',
    '  `updated_by_actor` text',
    ');'
  ].join('\n'),
  [
    'CREATE TABLE `cognitive_trigger_outbox` (',
    '  `id` text PRIMARY KEY NOT NULL,',
    '  `batch_id` text NOT NULL,',
    '  `event_id` text NOT NULL,',
    '  `task_ids` text NOT NULL,',
    '  `cause` text NOT NULL,',
    '  `action` text NOT NULL,',
    '  `actor` text,',
    '  `created_at` text NOT NULL,',
    "  `status` text DEFAULT 'pending' NOT NULL,",
    '  `consumed_at` text',
    ');'
  ].join('\n'),
  'CREATE UNIQUE INDEX `cognitive_trigger_outbox_event_unique` ON `cognitive_trigger_outbox` (`event_id`);',
  'CREATE INDEX `cognitive_trigger_outbox_status_created_idx` ON `cognitive_trigger_outbox` (`status`,`created_at`);',
  'CREATE INDEX `cognitive_trigger_outbox_batch_idx` ON `cognitive_trigger_outbox` (`batch_id`);',
  [
    'CREATE TABLE `cognitive_automation_jobs` (',
    '  `id` text PRIMARY KEY NOT NULL,',
    '  `root_task_id` text,',
    '  `task_id` text,',
    '  `batch_id` text,',
    '  `intent_key` text NOT NULL,',
    '  `cause` text NOT NULL,',
    '  `action` text,',
    '  `actor_source` text,',
    '  `actor_client` text,',
    "  `status` text DEFAULT 'queued' NOT NULL,",
    '  `outcome` text,',
    '  `reason_code` text,',
    '  `detail` text,',
    '  `session_id` text,',
    '  `goal_epoch` integer,',
    '  `attempts` integer DEFAULT 0 NOT NULL,',
    '  `max_attempts` integer DEFAULT 5 NOT NULL,',
    '  `next_attempt_at` text,',
    '  `lease_until` text,',
    '  `created_at` text NOT NULL,',
    '  `updated_at` text NOT NULL,',
    '  `finished_at` text',
    ');'
  ].join('\n'),
  'CREATE UNIQUE INDEX `cognitive_automation_jobs_intent_unique` ON `cognitive_automation_jobs` (`intent_key`);',
  'CREATE INDEX `cognitive_automation_jobs_root_created_idx` ON `cognitive_automation_jobs` (`root_task_id`,`created_at`);',
  'CREATE INDEX `cognitive_automation_jobs_status_next_idx` ON `cognitive_automation_jobs` (`status`,`next_attempt_at`);',
  [
    'INSERT INTO `cognitive_root_controls`',
    '  (`root_task_id`, `mode`, `goal_epoch`, `goal_phase`, `auto_attempts`, `failure_count`, `backoff_until`, `rearmed_at`, `updated_at`, `updated_by_source`, `updated_by_actor`)',
    'SELECT r.`root_task_id`,',
    "  CASE WHEN r.`origin` = 'mcp-auto' AND r.`status` IN ('created','running','waiting') THEN 'auto' ELSE 'manual' END,",
    '  1,',
    "  CASE WHEN NOT EXISTS (SELECT 1 FROM `tasks` t WHERE t.`id` = r.`root_task_id`) THEN 'inactive' ELSE 'active' END,",
    '  0, 0, NULL, NULL,',
    "  strftime('%Y-%m-%dT%H:%M:%fZ','now'), 'migration', 'cognition-v2'",
    'FROM (',
    '  SELECT `root_task_id`, `origin`, `status`,',
    '    ROW_NUMBER() OVER (PARTITION BY `root_task_id` ORDER BY `created_at` DESC, `id` DESC) AS rn',
    '  FROM `cognitive_sessions`',
    ') r WHERE r.rn = 1;'
  ].join('\n')
]

// 头脑风暴第一批：稳定顺序、生成批次与真实更新时间排序。
export const BRAINSTORM_FOUNDATION_MIGRATION_SQL: readonly string[] = [
  'ALTER TABLE `brainstorm_nodes` ADD `sort_order` integer DEFAULT 0 NOT NULL;',
  [
    'UPDATE `brainstorm_nodes` SET `sort_order` = (',
    '  SELECT COUNT(*) FROM `brainstorm_nodes` AS b',
    '  WHERE b.`brainstorm_id` = `brainstorm_nodes`.`brainstorm_id`',
    '    AND (b.`parent_id` = `brainstorm_nodes`.`parent_id` OR (b.`parent_id` IS NULL AND `brainstorm_nodes`.`parent_id` IS NULL))',
    '    AND (b.`created_at` < `brainstorm_nodes`.`created_at` OR (b.`created_at` = `brainstorm_nodes`.`created_at` AND b.`id` < `brainstorm_nodes`.`id`))',
    ');'
  ].join('\n'),
  'CREATE INDEX `brainstorms_updated_idx` ON `brainstorms` (`updated_at`,`id`);',
  [
    'CREATE TABLE `brainstorm_generations` (',
    '  `id` text PRIMARY KEY NOT NULL,',
    '  `brainstorm_id` text NOT NULL,',
    '  `version_id` text NOT NULL,',
    '  `parent_task_id` text,',
    '  `request_key` text,',
    "  `options_json` text DEFAULT '{}' NOT NULL,",
    "  `root_task_ids_json` text DEFAULT '[]' NOT NULL,",
    "  `created_task_ids_json` text DEFAULT '[]' NOT NULL,",
    '  `created_at` text NOT NULL,',
    '  `created_by_source` text NOT NULL,',
    '  `created_by_actor` text NOT NULL,',
    '  FOREIGN KEY (`brainstorm_id`) REFERENCES `brainstorms`(`id`) ON DELETE cascade,',
    '  FOREIGN KEY (`version_id`) REFERENCES `brainstorm_versions`(`id`) ON DELETE cascade',
    ');'
  ].join('\n'),
  'CREATE UNIQUE INDEX `brainstorm_generations_request_unique` ON `brainstorm_generations` (`brainstorm_id`,`request_key`) WHERE `request_key` IS NOT NULL;',
  'CREATE INDEX `brainstorm_generations_lookup_idx` ON `brainstorm_generations` (`brainstorm_id`,`version_id`,`parent_task_id`);',
  'CREATE INDEX `brainstorm_generations_created_idx` ON `brainstorm_generations` (`brainstorm_id`,`created_at`);',
  [
    'CREATE TABLE `brainstorm_generation_tasks` (',
    '  `generation_id` text NOT NULL,',
    '  `task_id` text NOT NULL,',
    "  `role` text NOT NULL,",
    '  PRIMARY KEY (`generation_id`,`task_id`),',
    '  FOREIGN KEY (`generation_id`) REFERENCES `brainstorm_generations`(`id`) ON DELETE cascade,',
    '  FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE cascade',
    ');'
  ].join('\n'),
  'CREATE INDEX `brainstorm_generation_tasks_task_idx` ON `brainstorm_generation_tasks` (`task_id`);',
  'ALTER TABLE `brainstorm_task_links` ADD `generation_id` text REFERENCES `brainstorm_generations`(`id`) ON DELETE set null;',
  'CREATE INDEX `brainstorm_task_links_generation_idx` ON `brainstorm_task_links` (`generation_id`);'
]

// 头脑风暴第二批：主持轮次、提议批次与拒绝理由。
export const BRAINSTORM_COLLABORATION_MIGRATION_SQL: readonly string[] = [
  [
    'CREATE TABLE `brainstorm_rounds` (',
    '  `id` text PRIMARY KEY NOT NULL,',
    '  `brainstorm_id` text NOT NULL,',
    '  `round_no` integer NOT NULL,',
    '  `lens` text NOT NULL,',
    '  `title` text NOT NULL,',
    '  `prompt` text NOT NULL,',
    '  `created_at` text NOT NULL,',
    '  `closed_at` text,',
    '  FOREIGN KEY (`brainstorm_id`) REFERENCES `brainstorms`(`id`) ON DELETE cascade',
    ');'
  ].join('\n'),
  'CREATE UNIQUE INDEX `brainstorm_rounds_no_unique` ON `brainstorm_rounds` (`brainstorm_id`,`round_no`);',
  'CREATE UNIQUE INDEX `brainstorm_rounds_open_unique` ON `brainstorm_rounds` (`brainstorm_id`) WHERE `closed_at` IS NULL;',
  'CREATE INDEX `brainstorm_rounds_brainstorm_idx` ON `brainstorm_rounds` (`brainstorm_id`,`created_at`);',
  'ALTER TABLE `brainstorm_nodes` ADD `round_id` text REFERENCES `brainstorm_rounds`(`id`) ON DELETE set null;',
  'ALTER TABLE `brainstorm_nodes` ADD `proposal_batch_id` text;',
  'ALTER TABLE `brainstorm_nodes` ADD `rejection_reason` text;',
  'CREATE INDEX `brainstorm_nodes_round_idx` ON `brainstorm_nodes` (`round_id`);'
]

// 头脑风暴第三批：投票、合并、软删除与单步撤销。
export const BRAINSTORM_TRACEABILITY_MIGRATION_SQL: readonly string[] = [
  'ALTER TABLE `brainstorm_nodes` ADD `vote_count` integer DEFAULT 0 NOT NULL;',
  'ALTER TABLE `brainstorm_nodes` ADD `merged_into_id` text REFERENCES `brainstorm_nodes`(`id`) ON DELETE set null;',
  'ALTER TABLE `brainstorm_nodes` ADD `deleted_at` text;',
  'CREATE INDEX `brainstorm_nodes_live_idx` ON `brainstorm_nodes` (`brainstorm_id`,`deleted_at`);',
  [
    'CREATE TABLE `brainstorm_undo` (',
    '  `brainstorm_id` text PRIMARY KEY NOT NULL,',
    '  `action` text NOT NULL,',
    '  `summary` text NOT NULL,',
    '  `payload_json` text NOT NULL,',
    '  `created_at` text NOT NULL,',
    '  FOREIGN KEY (`brainstorm_id`) REFERENCES `brainstorms`(`id`) ON DELETE cascade',
    ');'
  ].join('\n')
]

// DSH 画布桥：头脑风暴修订令牌与已配对客户端。
export const DSH_BRAINSTORM_BRIDGE_MIGRATION_SQL: readonly string[] = [
  'ALTER TABLE `brainstorms` ADD `revision` integer DEFAULT 0 NOT NULL;',
  [
    'CREATE TABLE `dsh_bridge_clients` (',
    '  `id` text PRIMARY KEY NOT NULL,',
    '  `label` text NOT NULL,',
    '  `token_hash` text NOT NULL,',
    '  `created_at` text NOT NULL,',
    '  `last_seen_at` text,',
    '  `revoked_at` text',
    ');'
  ].join('\n'),
  'CREATE UNIQUE INDEX `dsh_bridge_clients_token_unique` ON `dsh_bridge_clients` (`token_hash`);',
  'CREATE INDEX `dsh_bridge_clients_created_idx` ON `dsh_bridge_clients` (`created_at`);'
]

// 整条头脑风暴软删除：已归档、进行中均可由桌面 UI 删除，历史行与任务链接保留。
export const BRAINSTORM_SOFT_DELETE_MIGRATION_SQL: readonly string[] = [
  'ALTER TABLE `brainstorms` ADD `deleted_at` text;'
]

// 通用通知日志：在保留全部旧到期记录的前提下，允许 FCVM 升级等非 due 通知落库。
export const NOTIFICATION_HISTORY_MIGRATION_SQL: readonly string[] = [
  [
    'CREATE TABLE `notification_logs_next` (',
    '  `id` text PRIMARY KEY NOT NULL,',
    '  `task_id` text NOT NULL,',
    '  `session_id` text,',
    "  `kind` text DEFAULT 'due' NOT NULL,",
    '  `title` text NOT NULL,',
    '  `body` text NOT NULL,',
    '  `due_at` text,',
    '  `fired_at` text NOT NULL,',
    '  `source_event_id` text',
    ');'
  ].join('\n'),
  [
    'INSERT INTO `notification_logs_next` (`id`, `task_id`, `session_id`, `kind`, `title`, `body`, `due_at`, `fired_at`, `source_event_id`)',
    "SELECT n.`id`, n.`task_id`, NULL, 'due', '简程 FlowTask', '任务到期：' || COALESCE(t.`title`, '已删除任务'), n.`due_at`, n.`fired_at`, NULL",
    'FROM `notification_logs` n LEFT JOIN `tasks` t ON t.`id` = n.`task_id`;'
  ].join('\n'),
  'DROP TABLE `notification_logs`;',
  'ALTER TABLE `notification_logs_next` RENAME TO `notification_logs`;',
  'CREATE UNIQUE INDEX `notification_logs_task_due_unique` ON `notification_logs` (`task_id`,`due_at`);',
  'CREATE UNIQUE INDEX `notification_logs_source_event_unique` ON `notification_logs` (`source_event_id`);',
  'CREATE INDEX `notification_logs_fired_idx` ON `notification_logs` (`fired_at`);',
  'CREATE INDEX `notification_logs_task_idx` ON `notification_logs` (`task_id`);',
  'CREATE INDEX `notification_logs_kind_fired_idx` ON `notification_logs` (`kind`,`fired_at`);'
]

// v2.6.4：交付门禁终态锁与完成周期。只给已有配置补默认值并回填当前终态，
// 不在迁移中创建运行；门禁恢复由 Core 在启动协调时重新计算快照。
export const DELIVERY_GATE_TERMINAL_LATCH_MIGRATION_SQL: readonly string[] = [
  'ALTER TABLE `delivery_gate_configs` ADD `completion_epoch` integer DEFAULT 0 NOT NULL;',
  'ALTER TABLE `delivery_gate_configs` ADD `observed_work_ready` integer DEFAULT false NOT NULL;',
  'ALTER TABLE `delivery_gate_configs` ADD `terminal_latch_epoch` integer;',
  'ALTER TABLE `delivery_gate_configs` ADD `terminal_latch_run_id` text;',
  'ALTER TABLE `delivery_gate_configs` ADD `terminal_latch_reason` text;',
  'ALTER TABLE `delivery_gate_runs` ADD `cancelled_at` text;',
  [
    "UPDATE `delivery_gate_runs` SET `cancelled_at` = COALESCE(`completed_at`, `created_at`)",
    "WHERE `status` = 'blocked' AND EXISTS (",
    '  SELECT 1 FROM `delivery_gate_checks` c',
    '  WHERE c.`run_id` = `delivery_gate_runs`.`id`',
    "    AND c.`status` = 'blocked' AND c.`summary` = '验证被用户取消'",
    ');'
  ].join('\n'),
  [
    'UPDATE `delivery_gate_configs` SET',
    '  `terminal_latch_epoch` = `completion_epoch`,',
    "  `terminal_latch_reason` = 'passed',",
    '  `terminal_latch_run_id` = (SELECT r.`id` FROM `delivery_gate_runs` r WHERE r.`root_task_id` = `delivery_gate_configs`.`root_task_id` ORDER BY r.`attempt` DESC, r.`created_at` DESC LIMIT 1)',
    'WHERE (SELECT r.`status` FROM `delivery_gate_runs` r WHERE r.`root_task_id` = `delivery_gate_configs`.`root_task_id` ORDER BY r.`attempt` DESC, r.`created_at` DESC LIMIT 1) = \'passed\';'
  ].join('\n'),
  [
    'UPDATE `delivery_gate_configs` SET',
    '  `terminal_latch_epoch` = `completion_epoch`,',
    "  `terminal_latch_reason` = 'cancelled',",
    '  `terminal_latch_run_id` = (SELECT r.`id` FROM `delivery_gate_runs` r WHERE r.`root_task_id` = `delivery_gate_configs`.`root_task_id` ORDER BY r.`attempt` DESC, r.`created_at` DESC LIMIT 1)',
    "WHERE (SELECT r.`status` FROM `delivery_gate_runs` r WHERE r.`root_task_id` = `delivery_gate_configs`.`root_task_id` ORDER BY r.`attempt` DESC, r.`created_at` DESC LIMIT 1) = 'blocked'",
    '  AND EXISTS (SELECT 1 FROM `delivery_gate_checks` c WHERE c.`run_id` = (SELECT r.`id` FROM `delivery_gate_runs` r WHERE r.`root_task_id` = `delivery_gate_configs`.`root_task_id` ORDER BY r.`attempt` DESC, r.`created_at` DESC LIMIT 1) AND c.`summary` = \'验证被用户取消\');'
  ].join('\n'),
  // v2.6.4 的一次性 FCVM 重试预算升级：仅升级非终态且完全沿用旧默认策略的会话。
  // 不动状态、已用次数、下一次重试时间与暂停/升级标记，也不补发已错过的重试。
  [
    'UPDATE `cognitive_sessions` SET `policy` = json_set(`policy`, \'$.maxRetriesPerTask\', 5)',
    "WHERE `status` IN ('created', 'running', 'waiting', 'paused', 'escalated')",
    "  AND json_valid(`policy`)",
    "  AND json_extract(`policy`, '$.maxRetriesPerTask') = 3",
    "  AND json_extract(`policy`, '$.retryBaseDelayMs') = 60000",
    "  AND json_extract(`policy`, '$.stallThresholdMs') = 900000",
    "  AND json_extract(`policy`, '$.maxCyclesPerSession') = 1000;"
  ].join('\n')
]

// 移动端可信审计需要持久化稳定设备 ID；旧行保持 NULL。source 为已有 text 列，无需约束迁移。
export const MOBILE_AUDIT_DEVICE_ID_MIGRATION_SQL: readonly string[] = [
  'ALTER TABLE `audit_logs` ADD `device_id` text;',
  'CREATE INDEX `audit_logs_device_idx` ON `audit_logs` (`device_id`);'
]

// M2-02：任务与问题的真实持久化修订号。旧行统一从 1 起算，后续仅由 Core 事务内写入递增。
export const TASK_ISSUE_REVISIONS_MIGRATION_SQL: readonly string[] = [
  'ALTER TABLE `tasks` ADD `revision` integer DEFAULT 1 NOT NULL CHECK (`revision` >= 1);',
  'ALTER TABLE `issues` ADD `revision` integer DEFAULT 1 NOT NULL CHECK (`revision` >= 1);'
]

// M2-03：移动幂等成功结果独立表，不进入业务表/任务回滚快照。
export const MOBILE_IDEMPOTENCY_MIGRATION_SQL: readonly string[] = [
  [
    'CREATE TABLE `mobile_idempotency` (',
    '  `device_id` text NOT NULL,',
    '  `method` text NOT NULL,',
    '  `path` text NOT NULL,',
    '  `idempotency_key` text NOT NULL,',
    '  `request_hash` text NOT NULL,',
    '  `status_code` integer NOT NULL,',
    '  `response_json` text NOT NULL,',
    '  `created_at` text NOT NULL,',
    '  `expires_at` text NOT NULL,',
    '  PRIMARY KEY(`device_id`, `method`, `path`, `idempotency_key`)',
    ');'
  ].join('\n'),
  'CREATE INDEX `mobile_idempotency_expires_idx` ON `mobile_idempotency` (`expires_at`);'
]

export const MIGRATIONS = [
  { id: '0000_init', statements: INITIAL_MIGRATION_SQL },
  { id: '0001_cognitive', statements: COGNITIVE_MIGRATION_SQL },
  { id: '0002_task_progress', statements: TASK_PROGRESS_MIGRATION_SQL },
  { id: '0003_cognitive_auto_trigger', statements: COGNITIVE_AUTO_TRIGGER_MIGRATION_SQL },
  { id: '0004_delivery_gate', statements: DELIVERY_GATE_MIGRATION_SQL },
  { id: '0005_delivery_gate_auto_enforcement', statements: DELIVERY_GATE_AUTO_ENFORCEMENT_MIGRATION_SQL },
  { id: '0006_cognitive_automation_v2', statements: COGNITIVE_AUTOMATION_V2_MIGRATION_SQL },
  { id: '0007_brainstorm_foundations', statements: BRAINSTORM_FOUNDATION_MIGRATION_SQL },
  { id: '0008_brainstorm_collaboration', statements: BRAINSTORM_COLLABORATION_MIGRATION_SQL },
  { id: '0009_brainstorm_traceability', statements: BRAINSTORM_TRACEABILITY_MIGRATION_SQL },
  { id: '0010_dsh_brainstorm_bridge', statements: DSH_BRAINSTORM_BRIDGE_MIGRATION_SQL },
  { id: '0011_brainstorm_soft_delete', statements: BRAINSTORM_SOFT_DELETE_MIGRATION_SQL },
  { id: '0012_notification_history', statements: NOTIFICATION_HISTORY_MIGRATION_SQL },
  { id: '0013_delivery_gate_terminal_latch', statements: DELIVERY_GATE_TERMINAL_LATCH_MIGRATION_SQL },
  { id: '0014_mobile_audit_device_id', statements: MOBILE_AUDIT_DEVICE_ID_MIGRATION_SQL },
  { id: '0015_task_issue_revisions', statements: TASK_ISSUE_REVISIONS_MIGRATION_SQL },
  { id: '0016_mobile_idempotency', statements: MOBILE_IDEMPOTENCY_MIGRATION_SQL }
] as const
