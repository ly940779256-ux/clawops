<p align="center">
  <a href="./README.md">简体中文</a> ·
  <strong>English</strong>
</p>

<p align="center">
  <a href="#quick-start">
    <img src="./docs/poster-en.svg" alt="ClawOps: OpenClaw breaks. You shouldn't have to." width="100%">
  </a>
</p>

<h1 align="center">ClawOps</h1>

<h3 align="center">OpenClaw operations that explain, repair, and leave evidence</h3>

<p align="center">
  Local-first by design. An independent sidecar watches the instance from outside the Gateway,<br>
  explains failures in plain language, and repairs only after user approval — then verifies the result.
</p>

<p align="center">
  <a href="https://github.com/ly940779256-ux/clawops/actions/workflows/ci.yml">
    <img alt="CI" src="https://github.com/ly940779256-ux/clawops/actions/workflows/ci.yml/badge.svg?branch=main&style=flat-square">
  </a>
  <img alt="MVP" src="https://img.shields.io/badge/status-MVP-FF7A45?style=flat-square">
  <img alt="Release v0.2.0" src="https://img.shields.io/badge/release-v0.2.0-FF7A45?style=flat-square">
  <img alt="OpenClaw 2026.12.1" src="https://img.shields.io/badge/OpenClaw-2026.12.1-FF7A45?style=flat-square">
  <img alt="Node.js 22.19+" src="https://img.shields.io/badge/Node.js-%E2%89%A522.19-339933?style=flat-square&logo=nodedotjs&logoColor=white">
  <img alt="82 tests passing" src="https://img.shields.io/badge/tests-82%2F82-2EA44F?style=flat-square">
  <img alt="Contract v2" src="https://img.shields.io/badge/contract-v2-071421?style=flat-square">
  <img alt="Local-first" src="https://img.shields.io/badge/design-local--first-0B6E99?style=flat-square">
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#fault-coverage">Fault coverage</a> ·
  <a href="#verified-in-the-real-world">Verification</a> ·
  <a href="#security-and-privacy">Security</a> ·
  <a href="#documentation">Docs</a>
</p>

**Status: MVP.** ClawOps runs as a shared cloud: one control plane serves many users, while every OpenClaw stays on its own machine and connects out with an instance token; model keys, raw chats, and full configuration remain local. The first formal release is [v0.2.0](https://github.com/ly940779256-ux/clawops/releases/tag/v0.2.0); see the [CHANGELOG](CHANGELOG.md).

## Why ClawOps

OpenClaw users should not need to diagnose Gateway exits, corrupt JSON, expired OAuth credentials, or tool loops themselves. ClawOps turns detection, explanation, approval, repair, verification, and learning into one auditable loop.

| When something breaks | Without ClawOps | With ClawOps |
|---|---|---|
| OpenClaw stops responding | Dig through logs and guess | Independent probes explain cause and impact in plain language |
| A repair is required | Automation changes the system immediately | A user approves an allowlisted action; the sidecar verifies afterward |
| The same fault returns | Start investigation from zero | Cases retrieve prior outcomes and distill reusable rules |
| An incident needs review | Scattered logs | Detection, diagnosis, approval, execution, and result are fully audited |

## Core capabilities

| Layer | What it provides |
|---|---|
| **Accounts and onboarding** | Signup, login, instance ownership, one-time tokens and rotation, plus an end-user onboarding wizard |
| **OpenClaw plugin** | 14 typed hooks across tools, sub-agents, model calls, messaging, agent runs, and Cron lifecycles; metadata goes only to the local sidecar |
| **Independent sidecar** | Authenticated outbound access with a per-instance token; active Gateway, config, and channel probes; redaction; durable FIFO outbox; command acks; healthy snapshots; post-repair verification |
| **Confirmed repairs** | Four runbooks for channel reconnect, config rollback and restart, skill disablement, and sub-agent termination — all require user approval |
| **Local diagnosis** | Pi agent with the user's own model credentials; honest template fallback when the model is unavailable or invalid |
| **Cloud control plane** | SQLite events, task state machine, command leases and redelivery, case aggregation, rule distillation, and audit APIs |
| **Responsive console** | Instant Chinese/English switching with persisted preference; desktop and mobile pages for overview, tasks, audits, cases, and instances, where pending repairs are approved in place |
| **Reproducible validation** | Contract simulator, isolated OpenClaw environment, real-fault drills, and private test images |

## Product preview

<p align="center">
  <img src="./docs/screenshots/console-tasks-en.png" alt="ClawOps English task center showing a Feishu channel diagnostic card with historical cases, success rate, and confidence" width="100%">
</p>

<p align="center">
  <sub>English interface: task center, diagnosis card, historical success rate, and approval entry. Screenshot uses offline simulator data.</sub>
</p>

## How it works

<p align="center">
  <a href="./docs/clawops-business-modules.en.html">
    <img src="./docs/architecture.en.svg" alt="ClawOps business module architecture: core repair loop, five extended monitors, authorization, and case learning" width="100%">
  </a>
</p>

```text
Detect → Explain → Approve → Repair → Verify → Case + Audit
```

1. **Collect locally.** The plugin forwards hook metadata to the sidecar. It never calls the cloud or holds a model key.
2. **Judge independently.** The sidecar fingerprints faults, redacts evidence, and maintains a durable FIFO outbox. It survives Gateway exits.
3. **Open a task in the cloud.** The cloud applies detection rules, deduplication, the task state machine, and command leases.
4. **Ask the user.** The task center and instances pages show cause, impact, recommendation, risk, and historical success rate, and confirm right there.
5. **Repair and verify.** The sidecar executes only an allowlisted action and then checks the real terminal state.
6. **Record a case.** Success and failure both become cases for retrieval, confidence scoring, and rule distillation — not model training.

## Fault coverage

| Mode | Fault types | Behavior |
|---|---|---|
| **Approve, then repair** | `channel`, `config`, `gateway_down`, `skill_loop`, `subagent` | Executes the matching runbook and accepts success only when independent verification passes |
| **Notify and recover** | `message_delivery`, `automation`, `resource`, `upgrade`, `dependency` | Emits diagnosis and a `notified → recovered` lifecycle; never automatically resends, reruns, cleans, or upgrades |

Extended monitoring does not fabricate repair cases. Detection thresholds and evidence fields are documented in the [project handbook](docs/ClawOps-项目主手册.md).

## Quick start

### Requirements

| Dependency | Version |
|---|---|
| Node.js | `>= 22.19.0` |
| OpenClaw | `2026.12.1` |
| npm | Included with Node.js |
| OS | Windows 11 is the current acceptance environment; Bash environment scripts are available for macOS / Linux |

```bash
npm install
```

### Start the platform

Open two terminals:

```powershell
# Terminal 1: real cloud service
npm run dev:cloud

# Terminal 2: responsive console
npm run dev:console
```

Open <http://127.0.0.1:5173> and create an account on first use. Switch between Chinese and English from the top-right control, or open `/?lang=en` directly.

### Connect OpenClaw

1. Sign in, open **Onboard**, and create an instance.
2. Click **Download one-click script** and double-click `clawops-onboard-<id>.cmd` on the OpenClaw machine. It downloads the connector, installs the plugin and sidecar, writes the token, restarts the Gateway, and then deletes itself.
3. The page polls the instance and it normally becomes online within 15 seconds.
4. Expand **Manual onboarding** to copy the command instead; add `-GatewayPort <port>` when the Gateway uses a non-default port.

> [!IMPORTANT]
> The instance token is shown once. Rotate it from the Onboard page if lost; rotation invalidates the old token immediately.
> The cloud serves the connector directly after authenticating the instance token; users do not need the source repository.

| Service | URL |
|---|---|
| Console and login | <http://127.0.0.1:5173> |
| Cloud API | <http://127.0.0.1:4100> |
| User Gateway | <http://127.0.0.1:18789> |
| Sidecar health | <http://127.0.0.1:18791/health> |

<details>
<summary><strong>Offline simulator and fault injection</strong></summary>

```powershell
npm run dev:mock
.\tools\env\up.ps1 -Reset -CloudUrl http://127.0.0.1:4200
.\tools\env\inject.ps1 1
.\tools\env\inject.ps1 5 -Local   # stop the real local Gateway
```

Scenarios are numbered `1–5`. Scenarios 1–4 and scenario 5 without `-Local` drive the simulator only; `-Local` makes scenario 5 stop the real local Gateway. Keep the real cloud on `4100` and the simulator on `4200`; never mix their state.
</details>

<details>
<summary><strong>Docker and private GHCR images</strong></summary>

```bash
gh auth token | docker login ghcr.io -u <github-user> --password-stdin
docker compose pull
docker compose up -d
```

```text
ghcr.io/ly940779256-ux/clawops/cloud-server:latest
ghcr.io/ly940779256-ux/clawops/mock-server:latest
sha256:244782ae2af9c33924c3218d810869ab4efd3e4bda3b89fcb3a8cf35440065e3
```

Docker covers the cloud service and simulator only. The sidecar always runs on the user's machine.
</details>

## Verified in the real world

These tasks were produced by the real plugin, real sidecar, and real cloud service — not simulator data:

| Scenario | Task | Result |
|---|---|---|
| Channel failure | `t-2fc76ef3` / `t-66de86f8` | Feishu repair loop succeeded; test-Feishu E2E detection succeeded |
| Corrupt config / Gateway loss | `t-b1b26327` | Rollback, validation, restart, and health check succeeded |
| Skill crash loop | `t-5d1da03c` | Skill disabled, config read back, verification passed |
| Stuck sub-agent | `t-e3ecff4a` | Run terminated and Gateway health confirmed |

Five additional monitors were validated against real breakage and recovery in the official OpenClaw container. Full task chains, evidence, and limitations are in the [acceptance record](docs/验收记录-2026-12-04.md).

## Engineering and quality

```bash
npm run typecheck   # six workspaces
npm test            # 19 console + 63 backend tests
npm run build       # production console build
npm audit           # dependency audit
```

- CI runs typechecking, tests, the console production build, and script syntax checks on `windows-latest`.
- Contract changes must update `packages/contract`, cloud, simulator, sidecar, and documentation together.
- Real-fault drills live in [`tools/e2e`](tools/e2e/README.md) and default to the test Feishu channel without touching the demo instance.

## Security and privacy

- **Data stays local.** Model keys, raw chats, full configuration, and snapshots never leave the machine. Egress uses allowlisted fields and redaction.
- **Repairs require confirmation.** Detection and diagnosis can run automatically; only user-approved cards can trigger side effects.
- **Cases are not training data.** “Self-improvement” means retrieval, success-rate statistics, and rule distillation — not model weights.
- **Case statistics are shared across accounts.** Fingerprints, recommended actions, outcomes, and success rates improve diagnosis for every account, but never include model keys, raw chats, configuration, or snapshots. Instance and task identifiers are stripped from payloads sent to other instances; case detail listings remain isolated per account.
- **Access is authenticated; public hardening is not complete.** The console uses an HttpOnly session cookie, while each sidecar uses a hashed, per-instance Bearer token. Cross-user data and task confirmation enforce ownership.
- **TLS, SSO, and rate limiting are not built in yet.** Add TLS and rate limiting at the reverse proxy layer before exposing the MVP publicly; static console hosting also needs SPA fallback.
- **Test images contain a private key.** Keep `openclaw-test` private, rotate the model key after the event, and never publish the image or credentials.

## Status and roadmap

| Status | Scope |
|---|---|
| **Current shape** | MVP: a shared cloud control plane plus local sidecars, with instances and tasks isolated per user |
| **Current release** | v0.2.0 (2026-12-05), the first formal release, with a pre-release security audit |
| **Complete** | Account login, onboarding wizard, one-time tokens, per-user isolation, real repair loops, responsive console, tests, private images |
| **Next hardening** | Signed installer and auto-update, TLS/SSO/rate limiting, continuous supervision and single-instance lock, static-hosting SPA fallback |
| **Known boundaries** | A genuinely expired channel credential requires user reauthorization; some upgrade paths still need non-host-managed acceptance |

## Contributing

The repository remains private and access is granted by invitation. Read [CONTRIBUTING.md](CONTRIBUTING.md) before changing code. Use `<type>(<scope>): <summary>` commits and run typechecking and tests before merging.

Never commit model keys, channel credentials, runtime state, personal absolute paths, or generated directories.

## Documentation

| Document | Contents |
|---|---|
| [Project handbook](docs/ClawOps-项目主手册.md) | Product, contracts, architecture, detection, repair, and operations |
| [Release audit record](docs/审计记录-2026-12-05.md) | Audit scope, findings, and fixes before v0.2.0 |
| [Security policy](SECURITY.md) | Security model, reporting, and known boundaries |
| [Changelog](CHANGELOG.md) | Version history and compatibility notes |
| [Acceptance record](docs/验收记录-2026-12-04.md) | Four scenarios, extended monitors, task evidence, and limitations |
| [Onboarding connector](tools/onboard/README.md) | Install the plugin, bind instance identity, and connect to the cloud |
| [Real-fault drills](tools/e2e/README.md) | Reproducible OpenClaw fault scenarios |
| [Isolated environment](tools/env/README.md) | Demo instance, plugin installation, and fault switches |
| [ADR 0001](docs/decisions/0001-sidecar-guardian-and-case-library.md) | Why the sidecar and case library exist |
| [ADR 0002](docs/decisions/0002-use-pi-for-sidecar-agent.md) | Why sidecar diagnosis uses Pi |
| [Contributing guide](CONTRIBUTING.md) | Branch, commit, test, and data-boundary rules |

## License

This repository is private and does not currently provide an open-source license. Do not copy, redistribute, or deploy it publicly without authorization.

<p align="center">
  <sub>ClawOps · Local-first OpenClaw operations with confirmations, verification, and evidence.</sub>
</p>
