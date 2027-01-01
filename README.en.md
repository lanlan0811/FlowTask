<p align="center">
  <img src="apps/desktop/resources/icon.png" alt="FlowTask icon" width="112">
</p>

<h1 align="center">简程 FlowTask</h1>

<p align="center"><strong>A local-first Vibe Coding task orchestration hub</strong></p>

<p align="center">
  <a href="README.md">简体中文</a> | <strong>English</strong>
</p>

<p align="center">
  <a href="https://github.com/lanlan0811/FlowTask/actions/workflows/ci.yml"><img src="https://github.com/lanlan0811/FlowTask/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="https://github.com/lanlan0811/FlowTask/releases/latest"><img src="https://img.shields.io/github/v/release/lanlan0811/FlowTask?label=release" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0078D6" alt="Platform: Windows 10/11 x64">
  <br>
  <img src="https://img.shields.io/badge/Electron-45.8.2-47848F?logo=electron&logoColor=white" alt="Electron 45.8.2">
  <img src="https://img.shields.io/badge/TypeScript-5.9.3-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5.9.3">
  <img src="https://img.shields.io/badge/React-19.3.1-61DAFB?logo=react&logoColor=20232A" alt="React 19.3.1">
  <img src="https://img.shields.io/badge/Vite-8.4.4-646CFF?logo=vite&logoColor=white" alt="Vite 8.4.4">
  <br>
  <img src="https://img.shields.io/badge/Tailwind%20CSS-4.3.5-06B6D4?logo=tailwindcss&logoColor=white" alt="Tailwind CSS 4.3.5">
  <img src="https://img.shields.io/badge/React%20Flow-13.1.0-FF0072" alt="React Flow 13.1.0">
  <img src="https://img.shields.io/badge/better--sqlite3-13.2.0-003B57?logo=sqlite&logoColor=white" alt="better-sqlite3 13.2.0">
  <img src="https://img.shields.io/badge/Drizzle%20ORM-0.45.4-C5F74F?logo=drizzle&logoColor=black" alt="Drizzle ORM 0.45.4">
  <img src="https://img.shields.io/badge/Fastify-5.12.10-000000?logo=fastify&logoColor=white" alt="Fastify 5.12.10">
</p>

FlowTask is a local-first task orchestration hub for Windows desktops. It connects “idea → requirements → task tree → external AI execution → two-tier acceptance → issue closure → delivery gate” into one auditable, rollback-capable, traceable chain: you own the goals, decisions, and acceptance, while external AIs such as Trae CN, DSH, and Codex fetch tasks, report progress, and submit results through MCP.

FlowTask does not bundle a model and does not depend on the cloud: business data is stored in local SQLite, and every write from external AI passes through the same domain rules, audit trail, and invocation logs. Key decisions such as finalization, manual review, and delivery policy are left to you in the desktop UI.

> **v2.7.5 custom install directory**: the Windows first-time installer now offers “Default install / Custom install”, allowing you to type or browse for an installation directory. The default path follows the current-user/all-users choice, and invalid paths disable installation with an explanation. Updates, repairs, and silent installs keep their existing directory and `/D=` semantics. Tasks, settings, plugins, and local data are preserved, REST/MCP/database/updater IPC contracts are unchanged, and Android Mobile 1.0.0 remains compatible. See the [release notes](release/release-2.7.5.md).

## How it works

```text
Idea
  → Brainstorming: propose → review → finalize → generate tasks
    → Task tree: requirements / acceptance criteria / dependencies / ordering / progress / evidence
      → External AI (Trae CN / DSH / Codex): fetch tasks and report via MCP
        → Two-tier acceptance: task level + issue level; failures automatically create issues and close the loop
          → FCVM delivery gate: current snapshot + real commands + review + manual review
```

## Core capabilities

### Task tree and scheduling

- The task tree is the single work structure. Sibling order is determined solely by `position`; tasks with unmet dependencies and their subtrees are skipped, and `blockDeep` runs the task itself before entering its child tasks.
- A task with acceptance criteria can be completed only when all criteria pass and no open issues remain; only in-progress tasks can report live progress from 0–99, and progress does not affect scheduling or acceptance.
- You can also save a task subtree as a template and apply it, or preview Markdown lists / indented outlines and batch-decompose them into tasks; a parse failure writes no tasks.
- The templates page includes five read-only virtual templates (Research & Review, Feature Delivery, Bug Fix Loop, Review & Security Hardening, Release Checklist) with search, source filtering, stage previews, and preselected application. Built-in templates never write to the database and cannot be renamed or deleted; your own templates remain separately manageable.

### Appearance and wallpaper

- Settings → Appearance switches between system, light, and dark themes and six built-in palettes. Glass works in both themes, can be disabled, and offers 0–32px blur (default 16px).
- In light mode you can pick a bundled wallpaper from `wallpaper/` or import a local file without modifying the original. PNG, JPEG, WebP, AVIF, GIF, BMP, ICO, TIFF, HEIC, SVG, and MP4 videos up to 50 MiB are accepted. MP4 files are not transcoded: after container checks and real decoding they are stored unchanged, limited to 120 seconds, a 3840-pixel longest edge, and 60 fps. Videos play silently and loop; hidden windows, low memory, or reduced-motion preferences fall back to the cover. Damaged, oversized, encrypted, externally referenced, or unsupported files are rejected.
- Wallpapers apply only in light mode and the selection is preserved when switching to dark. The shared brainstorming canvas keeps its paper/charcoal surfaces and existing geometry. Preferences live only in the local `config.json`; see [Desktop appearance](docs/appearance.md).
- Settings → Mobile access can revoke a device and permanently delete local records for revoked or expired devices. Active devices must be revoked first. Deleting a record does not remotely wipe the phone or remove existing audit logs.

### Two-tier acceptance and human boundaries

- Task-level acceptance and issue-level acceptance. A failed submission automatically creates an issue for each failed criterion; after issues are fixed and verified, task-level acceptance must be submitted again.
- Criteria that require manual review can only be marked as passed in the UI; `fatal` / `serious` issues cannot be self-verified by AI; external REST / MCP callers cannot forge manual acceptance.
- Every acceptance submission and issue verification is an immutable record that is also audited, so failures and their fixes remain traceable.

### Brainstorming workbench

- On the React Flow canvas and in the outline, turn ideas into requirements, acceptance points, constraints, and risks. The four stages (Idea → Clarify → Structure → Finalized) are advanced by a human, and “drift” from the latest version is computed separately.
- Rounds and copyable stage prompts; proposal review / edit-then-adopt / rejection reasons; atomic subtree adoption; voting; similar-node merging; soft delete with single-step undo; version comparison; fork; and bidirectional traceability.
- Readiness is checked before finalization, and the finalized snapshot is immutable. Task generation is reproducible from the snapshot, persisted batches and `requestKey` are idempotent, and you can jump from a task back to its source brainstorm or from a requirement to the task status of every batch.
- When the user has explicitly stated a seed idea, external AI can call `manage_brainstorms(action=create)` to create one storm with an accepted user-seed root. After that it can only query and propose; it cannot adopt, reject, edit, finalize, vote, merge, move, delete, undo, or generate tasks. Prompts are generated locally without calling a model.
- Since 2.5.3, the “Integrations & Settings → DSH Plugin” page lets you install or update the DSH plugin bundled with the installer in one click, with no manual directory copying; installation is performed by the official DSH Desktop plugin CLI and verified by reading back the result. FlowTask first copies the plugin to an independent content-addressed directory under `%LOCALAPPDATA%\FlowTask\dsh-plugin`, so the DSH profile's local `link:` no longer points into the FlowTask installation directory; legacy links are migrated by reinstalling. During a FlowTask update, the installer temporarily renames the old executable so DSH's MCP stdio auto-reconnect cannot keep relaunching an old process that locks the installation directory; rollback and interrupted-update recovery restore the original name. The one-time pairing code and the configuration on the Settings page can be copied directly to the system clipboard with the copy button, after which you connect using the pairing code. The “FlowTask Brainstorm” panel in DSH reuses the full canvas workbench; the desktop and DSH sides sync in real time through optimistic revision concurrency and a same-origin bridge, and neither disconnections nor conflicts cause silent overwrites.
- Since 2.5.4, the brainstorming canvas expands left and right according to parent-child relationships into a readable mind map: the root node is centered, branches are allotted space according to full subtree height, dedicated left and right connection points use smooth curves, filtering does not reorder nodes, and manually dragged coordinates are preserved. The canvas uses neutral paper white / charcoal black, branch accent colors, and a dedicated, readable initial viewport, and fixes the search icon overlapping the text; the desktop app and the DSH plugin share the same implementation. Since 2.6.3, the DSH plugin declares neither `engines.dsh` nor a DSH peer version range, so it can load on any DSH version under DSH's rules (verified in this release on `0.4.0-alpha.2`).

### FCVM cognition and delivery gate

- FCVM (FlowTask Cognitive Virtual Machine): the inner loop is a read-only projection of task facts; the outer loop continuously perceives, evaluates, and writes cognitive advice following `PERCEIVE → EVALUATE → DECIDE → CONTROL → VERIFY`. States, cycles, decisions, signals, and checkpoints can be persisted, recovered, and traced without changing the task state machine or the human acceptance boundary.
- When “Automatically trigger FCVM when AI operates tasks via MCP” is enabled in Settings (on by default) and the root task is in auto mode, successful task-related MCP writes automatically register a job, create or reuse a session, and asynchronously start the first round. Sessions that are paused, terminated, manually taken over, or in manual mode are not automatically preempted or resumed.
- The delivery gate is enforced automatically by default: top-level root tasks automatically install the default development policy, and once tasks meet their completion conditions, a validation is created against the current code / task snapshot. Mandatory checks such as task tree completeness, acceptance and evidence coverage, issue closure, AI requirement coverage review, and AI code review must all validly pass; bugfix tasks additionally require a regression command and a regression report.
- FCVM permits completion only when every mandatory check passes on the current snapshot; changes to code, tasks, or policy immediately invalidate an old PASS. The absence of a single bound workspace, an unconfigured Runner command, a changed snapshot, or a stale PASS are all explicit blockers, with database triggers providing a fail-closed backstop.
- The Runner executes only trusted commands that the desktop user explicitly configures in the policy: arguments never pass through a shell, the working directory must lie inside the bound workspace, and commands run with the current OS user's privileges. It is controlled execution and validation, not a malicious-code sandbox, and it does not replace human review.

For detailed rules, see [Delivery Gate](docs/delivery-gate.md), [FCVM Architecture](docs/fcvm-architecture.md), and [FCVM Auto-Trigger V2](docs/fcvm-auto-trigger-v2.md).

### Evidence, Git, and audited rollback

- The evidence timeline supports notes, links, and file attachments; attachments can only be added through the desktop UI, are capped at 25MB per file, are copied into the data directory, and record SHA-256, size, and MIME type.
- The task tree inherits its Git repository binding and runs read-only commands only via `execFile('git', ...)`, recording commit metadata and never going through a shell.
- All writes are audited with source (ui / rest / mcp), actor, action, summary, and optional snapshot. Task-related operations save aggregate snapshots that can be previewed as diffs and rolled back from the Logs page; rollbacks that conflict with the current state are rejected. Evidence, Git, logs, acceptance submissions, and issue verification records are facts and are not part of rollback.

### Desktop experience and auto-update

- Tray, due-date reminders, API token view / rotation, local port, data directory and instant backup, and sidebar activity counts; the sidebar counts only pending / in-progress tasks, unarchived brainstorms, and unfinished cognitive sessions, and hides a count when it is 0.
- Auto-update: after startup and every 24 hours, it probes GitHub and GitCode Releases concurrently, takes the highest stable version among reachable sources, chooses a download source by response latency, and falls back on failure; it verifies SHA-256 both after download and before launching the installer, and cross-checks hashes between the two sources. In Settings you can switch the update source or disable automatic checks.
- Resources → Skills shows the built-in `flowtask` Skill with a focusable table of contents, full raw copying, and deterministic `flowtask-skill.zip` download from the same source used by one-click installation on the MCP page. The page is read-only and accepts no arbitrary file or save path.
- The startup page adds a depth tilt of at most 5° inside the main frame with background parallax; leaving, cancelling, blurring, hiding, reduced motion, startup failure, or recovery resets it. The 5° effect never applies to failure prompts or normal work pages.
- The Windows installer uses a WPF liquid-glass shell around the embedded NSIS engine: preparing, installing, complete, and failed states; closing is blocked during installation; real stages, exit code, public log location, retry, and optional launch are shown. Installation, upgrade, uninstall, shortcuts, process shutdown, MCP bridge protection, and data retention remain owned by NSIS.

## Mind maps

### FCVM Cognitive Virtual Machine

<p align="center">
  <a href="docs/diagrams/fcvm-mindmap.en.svg"><img src="docs/diagrams/fcvm-mindmap.en.svg" alt="FCVM Cognitive Virtual Machine mind map: positioning, read-only inner-loop projection, five-stage outer loop, auto-trigger V2, state and persistence, hard boundaries" width="100%"></a>
</p>

### FCVM Delivery Gate

<p align="center">
  <a href="docs/diagrams/fcvm-delivery-gate-mindmap.en.svg"><img src="docs/diagrams/fcvm-delivery-gate-mindmap.en.svg" alt="FCVM Delivery Gate mind map: positioning, policy, checks, snapshots and invalidation, lifecycle, evidence and remediation loop" width="100%"></a>
</p>

Click an image to view the original SVG. For the complete rules, see [FCVM Architecture](docs/fcvm-architecture.md), [FCVM Auto-Trigger V2](docs/fcvm-auto-trigger-v2.md), and [Delivery Gate](docs/delivery-gate.md).

## Quick start

### Install on Windows

Windows 10/11 x64. Go to [GitHub Releases](https://github.com/lanlan0811/FlowTask/releases/latest) to download the latest installer, `FlowTask-<version>-x64.exe`; [GitCode Release](https://gitcode.com/lan0811/flowtask/releases) publishes installers, `.sha256` files, and full release notes in sync.

Run the setup wizard and choose an installation location as needed. You can verify the installer hash with the `.sha256` file for the same version. On first launch, the data directory and API token are generated on this machine; auto-update is enabled by default and can be switched to another update source or turned off in Settings.

The current setup wizard shows preparing, installing, complete, or failed state; a fresh install defaults to the current user and also offers all users, with a “Default install / Custom install” directory choice. `/S`, `/D=`, `/currentuser`, `/allusers`, and updater arguments are forwarded faithfully to the embedded NSIS, and silent mode shows no window.

### Run from source

Requirements: Node.js >= 22.12, npm >= 10, and Windows 10/11; Git-related features require a local `git` installation.

```bash
npm install
npm run dev
```

`npm install` prepares Electron and checks `better-sqlite3`'s N-API prebuilt binaries through `scripts/setup-native.cjs`; both tests and development use Electron's bundled Node.

## Connect external AI

FlowTask provides local REST and MCP (stdio / Streamable HTTP). MCP exposes a fixed set of 8 tools:

| Tool | Purpose |
| --- | --- |
| `get_next_task` | Read the next executable task and its path (read-only) |
| `query_tasks` | `detail` / `tree` / `list` queries |
| `manage_tasks` | `create` / `update` / `move` / `set_dependencies` / `update_criteria` / `report_progress` |
| `submit_acceptance` | Submit task-level acceptance; failures automatically create issues |
| `manage_issues` | `list` / `get` / `create` / `verify` |
| `record_evidence` | `note` / `link` / `git_commit` |
| `manage_brainstorms` | `list` / `get` / `create` (only when the user supplied a seed) / `propose_nodes` (external callers can only propose afterward) |
| `manage_delivery_gate` | `get_request` / `start_validation` / `submit_check_result` / `submit_review` / `get_status` (submit evidence and read status only) |

Recommended call order: `get_next_task` → read task details and acceptance criteria → `manage_tasks(in_progress)` → `report_progress` continuously during execution → `record_evidence` → `submit_acceptance`; after fixing and verifying issues created by a failed acceptance, submit acceptance again. Once task-level acceptance is complete, continue delivery validation according to the `deliveryGate` in the receipt — task completion does not equal delivery completion. For the full guide, see [MCP Tool Reference](docs/mcp-tools.md).

FlowTask MCP tools must be called strictly in series: one call per round, wait for its result before sending the next; parallel, batched, or loop-flooded calls are forbidden. The server also applies single-flight protection per HTTP session or stdio bridge instance: a new call while one is in flight fails immediately with `CONCURRENT_CALL_REJECTED`, without queueing or entering the handler. After a rejection, timeout, or transient failure, wait and verify with a read-only query before retrying; never duplicate create operations.

On the desktop “MCP Configuration” page you can generate both `stdio` and Streamable HTTP configurations and connect Trae CN, DSH, Codex (ChatGPT), and their `flowtask` Skill with one click:

The MCP page also provides a copyable “setup prompt for other external AI”, generated for the current transport and free of tokens, configuration secrets, or executable paths. To inspect or save the Skill document, open Resources → Skills to copy the raw Markdown, save `flowtask-skill.zip`, or use one-click installation on the MCP page.

| Agent | MCP configuration | Skill |
| --- | --- | --- |
| Trae CN | `%APPDATA%\Trae CN\User\mcp.json` | `%USERPROFILE%\.trae-cn\skills\flowtask\SKILL.md` |
| DSH | `%DSH_HOME%\profiles\desktop\cordis.patch.yml` (`DSH_HOME` defaults to `%USERPROFILE%\.dsh`) | `%USERPROFILE%\.dsh\skills\flowtask\SKILL.md` |
| Codex (ChatGPT) | `%CODEX_HOME%\config.toml` (defaults to `%USERPROFILE%\.codex`) | `%CODEX_HOME%\skills\flowtask\SKILL.md` |

One-click setup updates only FlowTask's own entries and preserves other MCP servers and custom configuration; when a safe partial update is not possible, it reports a conflict and writes nothing. After writing or installing, start a new conversation as prompted on the page, and fully exit and restart the corresponding client if necessary.

- `stdio`: the Electron executable with `ELECTRON_RUN_AS_NODE=1` starts the bridge process. The configuration itself does not contain the token; the bridge reads `config.json` from `FLOWTASK_DATA_DIR` and then calls the main process over local REST.
- Streamable HTTP: `http://127.0.0.1:<actual port>/mcp` with a Bearer token in the request header. The actual port depends on the running instance; check `server.json` or the settings page.

## Data and security

- **Data stays on this machine**: the data directory defaults to Electron `userData` and can be overridden with `FLOWTASK_DATA_DIR`; the current version uses only `flowtask-v2.db`, `config.json`, `server.json`, `artifacts/`, `backups/`, and `updates/`, and does not read, write, or migrate old-version databases or files. If migrations are pending at startup, a consistency backup is made first and migrations then run inside a transaction.
- **Local APIs require authentication**: REST / MCP listen only on `127.0.0.1`; apart from `GET /health`, `/api/*` and `/mcp` require `Authorization: Bearer <token>` (`x-flowtask-token` is also accepted). The token is generated on first launch and can be viewed, copied, and rotated on the settings page; rotation invalidates the old token immediately.
- **Electron security baseline**: `contextIsolation`, `sandbox`, and CSP are enabled while `nodeIntegration` is disabled; only allowlisted IPC is exposed, with parameter schema validation and source-window checks; arbitrary navigation and webview attachment are blocked, external links are restricted to http/https and handed to the system browser; permission requests from the renderer are denied.
- **Input and execution boundaries**: cross-boundary IPC, REST, and MCP inputs are uniformly validated with Zod, and request / response sizes are limited; Git is invoked only through fixed read-only subcommands; the updater accesses only allowlisted HTTPS domains, expected Release paths, and asset names, and refuses installation when a hash does not match.
- **Observable calls**: all writes are audited; REST / MCP calls record source, tool / route, client, duration, and result; the Logs page supports filtering and cursor pagination, and request-header tokens are never logged.

## Development and testing

| Command | Description |
| --- | --- |
| `npm run dev` | Build workspace packages and start the Electron + Vite development environment |
| `npm run lint` | Full ESLint check (0 warnings) |
| `npm run typecheck` | Build workspace types, then strictly typecheck each package |
| `npm test` | Vitest domain / service / contract tests (real SQLite, Git, and child processes) |
| `npm run test:e2e` | Build, then run Playwright Electron E2E |
| `npm run build` | Build all packages and the desktop app |
| `npm run package:win` | Build and package the Windows WPF-shell + embedded-NSIS installer into `apps/desktop/release/` |

- Unit tests use real temporary SQLite databases, real temporary Git repositories, and a real child-process Runner, covering scheduling, acceptance, brainstorming, audit rollback, FCVM, the delivery gate, and auto-update.
- Contract tests use Fastify inject, the official MCP SDK client, real Streamable HTTP connections, and a stdio subprocess smoke test launched with the Electron executable.
- Electron E2E walks the full loop: build a tree → batch decomposition → templates → external REST / MCP writes → acceptance and issue closure → brainstorming and generation → FCVM / delivery gate → auto-update → one-click MCP configuration.
- On every push to `main`, CI runs lint, typecheck, `npm audit --omit=dev --audit-level=high`, unit tests, Electron E2E, and build in sequence. `npm run package:win` produces `FlowTask-<version>-x64.exe`.

For details, see [Development and Testing](docs/development.md).

## Repository layout

```text
package.json                 # npm workspaces and root scripts
apps/desktop/                # Electron main / preload / React renderer
packages/contracts/          # Zod contracts, DTOs, IPC channels, error codes
packages/core/               # SQLite/Drizzle, domain services, scheduling, audit rollback, delivery gate
packages/api/                # Fastify REST, the 8 MCP tools, Streamable HTTP
packages/mcp-stdio/          # stdio bridge process (single-file CJS)
scripts/                     # install and release helper scripts
docs/                        # architecture, domain rules, and design documents
e2e/                         # Playwright for Electron E2E
release/                     # release-<version>.md release notes
.github/workflows/           # CI and Release workflows
```

## Documentation

| Document | Contents |
| --- | --- |
| [Architecture](docs/architecture.md) | Processes and call chains, data directory, external interfaces, security baseline, auto-update |
| [Domain Rules](docs/domain-rules.md) | Task tree, state machines, acceptance, brainstorming, evidence, audit, gate rules |
| [Brainstorming Design](docs/brainstorm.md) | Stages, drafts and versions, rounds, proposal workbench, generation and traceability |
| [DSH Plugin and Canvas Bridge Design](docs/dsh-plugin-architecture.md) | One-click install and pairing, shared workbench, revision sync, and security boundaries |
| [MCP Tool Reference](docs/mcp-tools.md) | The 8 tools, recommended workflow, transports, authentication, and errors |
| [FCVM Architecture](docs/fcvm-architecture.md) | Dual-loop architecture, state machines, and design boundaries |
| [FCVM Auto-Trigger V2](docs/fcvm-auto-trigger-v2.md) | Automatic orchestration, control ownership, recovery, idempotency, and limitations |
| [Delivery Gate](docs/delivery-gate.md) | Policies, checks, snapshots, Runner, lifecycle, and validation |
| [Desktop Appearance](docs/appearance.md) | Wallpaper, glass, palettes, format matrix, storage, and verification |
| [Development and Testing](docs/development.md) | Environment, scripts, test layers, development conventions, and release process |

Full release notes are available on [Releases](https://github.com/lanlan0811/FlowTask/releases), and each version's notes are also stored in the repository's `release/` directory.

## Release

Version numbers are maintained consistently in `package.json` and in every workspace. Before each release, write the release notes to `release/release-<version>.md`. CI runs after a push to `main`; once everything passes, `.github/workflows/release.yml` validates the release notes, builds the Windows NSIS installer and SHA-256 checksum file, and creates the GitHub Release, while also syncing the installer, checksum file, and full notes to the GitCode Release. For the exact process, see [Development and Testing](docs/development.md).

## License

This project is open source under the [MIT License](LICENSE).
