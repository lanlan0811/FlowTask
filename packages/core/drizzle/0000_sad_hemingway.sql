CREATE TABLE `acceptance_criteria` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`content` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`require_manual_review` integer DEFAULT false NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `acceptance_criteria_task_idx` ON `acceptance_criteria` (`task_id`);--> statement-breakpoint
CREATE INDEX `acceptance_criteria_task_status_idx` ON `acceptance_criteria` (`task_id`,`status`);--> statement-breakpoint
CREATE INDEX `acceptance_criteria_position_idx` ON `acceptance_criteria` (`task_id`,`position`);--> statement-breakpoint
CREATE TABLE `acceptance_submissions` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`passed` integer NOT NULL,
	`mode` text NOT NULL,
	`notes` text,
	`criteria_results` text NOT NULL,
	`source` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `acceptance_submissions_task_idx` ON `acceptance_submissions` (`task_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `acceptance_submissions_created_idx` ON `acceptance_submissions` (`created_at`);--> statement-breakpoint
CREATE TABLE `artifacts` (
	`id` text PRIMARY KEY NOT NULL,
	`original_name` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`sha256` text NOT NULL,
	`relative_path` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`action` text NOT NULL,
	`source` text NOT NULL,
	`actor` text NOT NULL,
	`before` text,
	`after` text,
	`summary` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `audit_logs_created_idx` ON `audit_logs` (`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `audit_logs_entity_idx` ON `audit_logs` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `audit_logs_action_idx` ON `audit_logs` (`action`);--> statement-breakpoint
CREATE INDEX `audit_logs_source_idx` ON `audit_logs` (`source`);--> statement-breakpoint
CREATE TABLE `brainstorm_nodes` (
	`id` text PRIMARY KEY NOT NULL,
	`brainstorm_id` text NOT NULL,
	`parent_id` text,
	`type` text NOT NULL,
	`content` text NOT NULL,
	`status` text DEFAULT 'proposed' NOT NULL,
	`source` text NOT NULL,
	`position_x` real,
	`position_y` real,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`brainstorm_id`) REFERENCES `brainstorms`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`parent_id`) REFERENCES `brainstorm_nodes`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `brainstorm_nodes_brainstorm_idx` ON `brainstorm_nodes` (`brainstorm_id`);--> statement-breakpoint
CREATE INDEX `brainstorm_nodes_parent_idx` ON `brainstorm_nodes` (`parent_id`);--> statement-breakpoint
CREATE INDEX `brainstorm_nodes_status_idx` ON `brainstorm_nodes` (`brainstorm_id`,`status`);--> statement-breakpoint
CREATE TABLE `brainstorm_task_links` (
	`id` text PRIMARY KEY NOT NULL,
	`brainstorm_id` text NOT NULL,
	`version_id` text NOT NULL,
	`node_id` text NOT NULL,
	`task_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`brainstorm_id`) REFERENCES `brainstorms`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`version_id`) REFERENCES `brainstorm_versions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `brainstorm_task_links_brainstorm_idx` ON `brainstorm_task_links` (`brainstorm_id`);--> statement-breakpoint
CREATE INDEX `brainstorm_task_links_task_idx` ON `brainstorm_task_links` (`task_id`);--> statement-breakpoint
CREATE INDEX `brainstorm_task_links_version_idx` ON `brainstorm_task_links` (`version_id`);--> statement-breakpoint
CREATE TABLE `brainstorm_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`brainstorm_id` text NOT NULL,
	`version_no` integer NOT NULL,
	`snapshot` text NOT NULL,
	`note` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`brainstorm_id`) REFERENCES `brainstorms`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `brainstorm_versions_brainstorm_version_unique` ON `brainstorm_versions` (`brainstorm_id`,`version_no`);--> statement-breakpoint
CREATE INDEX `brainstorm_versions_brainstorm_idx` ON `brainstorm_versions` (`brainstorm_id`);--> statement-breakpoint
CREATE TABLE `brainstorms` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`seed_idea` text NOT NULL,
	`stage` text DEFAULT 'idea' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`forked_from_version_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `brainstorms_status_idx` ON `brainstorms` (`status`);--> statement-breakpoint
CREATE INDEX `brainstorms_created_idx` ON `brainstorms` (`created_at`);--> statement-breakpoint
CREATE TABLE `evidence` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`issue_id` text,
	`criterion_id` text,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`content` text NOT NULL,
	`artifact_id` text,
	`source` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`issue_id`) REFERENCES `issues`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`criterion_id`) REFERENCES `acceptance_criteria`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`artifact_id`) REFERENCES `artifacts`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `evidence_task_idx` ON `evidence` (`task_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `evidence_issue_idx` ON `evidence` (`issue_id`);--> statement-breakpoint
CREATE INDEX `evidence_criterion_idx` ON `evidence` (`criterion_id`);--> statement-breakpoint
CREATE INDEX `evidence_artifact_idx` ON `evidence` (`artifact_id`);--> statement-breakpoint
CREATE TABLE `git_repos` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`path` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `git_repos_task_id_unique` ON `git_repos` (`task_id`);--> statement-breakpoint
CREATE INDEX `git_repos_task_idx` ON `git_repos` (`task_id`);--> statement-breakpoint
CREATE TABLE `integration_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`tool_or_route` text NOT NULL,
	`client` text NOT NULL,
	`duration_ms` integer NOT NULL,
	`ok` integer NOT NULL,
	`error_code` text,
	`request_summary` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `integration_logs_created_idx` ON `integration_logs` (`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `integration_logs_kind_idx` ON `integration_logs` (`kind`);--> statement-breakpoint
CREATE INDEX `integration_logs_ok_idx` ON `integration_logs` (`ok`);--> statement-breakpoint
CREATE INDEX `integration_logs_route_idx` ON `integration_logs` (`tool_or_route`);--> statement-breakpoint
CREATE TABLE `issue_criteria` (
	`id` text PRIMARY KEY NOT NULL,
	`issue_id` text NOT NULL,
	`content` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`issue_id`) REFERENCES `issues`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `issue_criteria_issue_idx` ON `issue_criteria` (`issue_id`,`position`);--> statement-breakpoint
CREATE TABLE `issue_verifications` (
	`id` text PRIMARY KEY NOT NULL,
	`issue_id` text NOT NULL,
	`passed` integer NOT NULL,
	`mode` text NOT NULL,
	`notes` text,
	`results` text NOT NULL,
	`source` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`issue_id`) REFERENCES `issues`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `issue_verifications_issue_idx` ON `issue_verifications` (`issue_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `issues` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`severity` text DEFAULT 'normal' NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`acceptance_mode` text DEFAULT 'ai_self' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`resolved_at` text,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `issues_task_idx` ON `issues` (`task_id`);--> statement-breakpoint
CREATE INDEX `issues_status_idx` ON `issues` (`status`);--> statement-breakpoint
CREATE INDEX `issues_severity_idx` ON `issues` (`severity`);--> statement-breakpoint
CREATE INDEX `issues_created_idx` ON `issues` (`created_at`);--> statement-breakpoint
CREATE TABLE `notification_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`kind` text DEFAULT 'due' NOT NULL,
	`due_at` text NOT NULL,
	`fired_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notification_logs_task_due_unique` ON `notification_logs` (`task_id`,`due_at`);--> statement-breakpoint
CREATE INDEX `notification_logs_fired_idx` ON `notification_logs` (`fired_at`);--> statement-breakpoint
CREATE INDEX `notification_logs_task_idx` ON `notification_logs` (`task_id`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `task_dependencies` (
	`task_id` text NOT NULL,
	`depends_on_task_id` text NOT NULL,
	PRIMARY KEY(`task_id`, `depends_on_task_id`),
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`depends_on_task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `task_dependencies_depends_on_idx` ON `task_dependencies` (`depends_on_task_id`);--> statement-breakpoint
CREATE TABLE `task_git_commits` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`sha` text NOT NULL,
	`branch` text NOT NULL,
	`subject` text NOT NULL,
	`author` text NOT NULL,
	`committed_at` text NOT NULL,
	`files_changed` integer NOT NULL,
	`insertions` integer NOT NULL,
	`deletions` integer NOT NULL,
	`source` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `task_git_commits_task_sha_unique` ON `task_git_commits` (`task_id`,`sha`);--> statement-breakpoint
CREATE INDEX `task_git_commits_task_idx` ON `task_git_commits` (`task_id`,`committed_at`);--> statement-breakpoint
CREATE TABLE `task_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`definition` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `task_templates_updated_idx` ON `task_templates` (`updated_at`);--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`parent_id` text,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`priority` text DEFAULT 'medium' NOT NULL,
	`due_at` text,
	`block_deep` integer DEFAULT false NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	`started_at` text,
	`completed_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`parent_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `tasks_parent_position_idx` ON `tasks` (`parent_id`,`position`);--> statement-breakpoint
CREATE INDEX `tasks_status_idx` ON `tasks` (`status`);--> statement-breakpoint
CREATE INDEX `tasks_due_at_idx` ON `tasks` (`due_at`);--> statement-breakpoint
CREATE INDEX `tasks_priority_idx` ON `tasks` (`priority`);--> statement-breakpoint
CREATE INDEX `tasks_created_at_idx` ON `tasks` (`created_at`);