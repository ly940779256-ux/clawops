# Changelog

All notable changes to ClawOps are recorded here. The project follows semantic
versioning; pre-1.0 releases may change contracts between minor versions.

## [Unreleased]

### Added

- One-click Windows onboarding: the Onboard page downloads a personalized
  `clawops-onboard-<instance>.cmd` containing the instance ID and one-time
  token. It installs the connector, patches the plugin, restarts the Gateway,
  deletes itself, and the page tracks the instance coming online. The manual
  command remains available as a fallback.

### Changed

- `install.ps1` uses `CLAWOPS_INSTANCE_ID` and `CLAWOPS_INSTANCE_TOKEN` when the
  one-click script provides them, and restarts the Gateway automatically even
  when onboarding fails, so a stopped Gateway does not stay down.
  `CLAWOPS_NO_RESTART=1` opts out of the restart.

### Fixed

- `rollback_config` falls back to `last-good.json` when no distinct snapshot is
  available, and starts the Gateway from a valid configuration instead of
  failing with "no usable snapshot".
- A recovery event now also closes tasks waiting for confirmation, so a stale
  card cannot pin the instance status after the Gateway is healthy again.
- The onboarding installer stops the Gateway before applying the plugin config
  and verifies the persisted value, avoiding a false failure when the live
  Gateway cannot apply the patch.
- A historical failed repair no longer pins an otherwise healthy instance to
  `critical`; only open tasks and live probes affect instance status.
- Plugin installation now stops the Gateway first and retries up to three times,
  because OpenClaw requires exclusive offline state ownership for
  `plugins install`. The installer restarts the Gateway afterwards.
- The connector ships a compiled `apps/agent-plugin/dist/index.js` and installs
  the plugin as a copy instead of a link. Package installs cannot use the
  TypeScript source fallback, and linked plugin entries failed OpenClaw's
  directory boundary checks.
- The connector archive materializes hard links and excludes workspace symlinks,
  because OpenClaw rejects hardlinked extension entries during install.

## [0.2.0] — 2026-12-05

The first formal MVP release. ClawOps runs as a shared cloud control plane with
local sidecars: accounts own their instances, repairs require confirmation, and
model keys, chats, configuration, and snapshots never leave the user's machine.

### Added

- Shared-cloud onboarding: signup/login, per-user instances, one-time instance
  tokens with rotation, and an onboarding wizard that serves the connector
  bundle from the cloud.
- Responsive, bilingual console (Chinese/English, persisted preference) with
  overview, tasks, audit, cases, instances, and onboarding pages.
- Inline confirmation on the tasks and instances pages; detection, diagnosis,
  confirmation, repair, verification, and case writing are fully audited.
- Independent sidecar with guardian loop, active Gateway/config/channel probes,
  durable FIFO outbox, command acks, health snapshots, and post-repair checks.
- Local diagnosis through Pi with the user's own model credentials and an honest
  template fallback when the model is unavailable.
- 14 typed OpenClaw plugin hooks covering tools, sub-agents, model usage,
  messaging, agent runs, and Cron lifecycles.
- Ten fault kinds: four confirmed-repair scenarios plus five extended monitors
  (`notified → recovered`) and one explicit non-goal.
- Case library, success-rate statistics, rule distillation, and audit queries.
- Contract v2 package, mock cloud simulator, isolated OpenClaw environment,
  real-fault drills under `tools/e2e`, and private test images.

### Changed

- Confirmation now happens only inside the console: the standalone
  `/confirm/:taskId` page and the QR code entry were removed.
- Workspace versions are unified at `0.2.0`; `/health` and `/api/meta` report
  the release version.
- Console error copy no longer references the removed confirmation link.

### Fixed

- Sidecar test fixtures now use the OS temp directory, so a clean checkout (CI)
  runs the full suite without a pre-created `data/` directory.

### Security

- Request bodies on `/api/*` are capped at 256 KB.
- Login and signup are throttled per client address (and per username for
  login); rejected attempts receive `429` with `Retry-After`.
- Case payloads returned to instances no longer include `instance_id` or
  `task_id`. Shared case statistics remain cross-account by design and are
  documented in the README and `SECURITY.md`.
- Pre-release audit completed; findings and accepted risks are recorded in
  `docs/审计记录-2026-12-05.md`.

### Compatibility

- OpenClaw `2026.12.1`, Node.js `>= 22.19.0`, contract v2.
- SQLite schema migrates automatically from earlier 0.1.x data directories.

[0.2.0]: https://github.com/ly940779256-ux/clawops/releases/tag/v0.2.0
