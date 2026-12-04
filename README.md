# ClawOps

**OpenClaw 云端运维托管平台：本地部署，云端运维；边车守护，病例自进化。**

**Local-first OpenClaw operations with an independent guardian, confirmed repairs, and a case library.**

`契约 v2` · `OpenClaw 2026.12.1` · `Node.js >=22.19` · `测试 53 + 18` · `CI success` · `四场景修复 + 五类监测`

**文档导航 / Documentation**

[项目主手册](docs/ClawOps-项目主手册.md) · [真实验收记录](docs/验收记录-2026-12-04.md) · [架构决策](docs/decisions/) · [协作约定](CONTRIBUTING.md) · [English](#english)

私有仓库：<https://github.com/ly940779256-ux/clawops>

## 中文

### 项目定位

ClawOps 面向不会自行排查 OpenClaw 故障的用户：在用户机器上运行独立边车，发现异常后用非技术语言解释原因；用户在控制台或手机确认后，边车执行修复并自检，云端保留完整审计。每次修复结果沉淀为病例，用于后续检索、置信度统计与规则蒸馏，而不是训练模型。

### 当前状态

真实主链路已经贯通：**正式插件 → 独立边车 → 真实云端 → 响应式控制台确认 → 边车修复与自检 → 病例及审计入库**。

- 渠道失效、配置损坏 / Gateway 失联、技能崩溃循环、子 agent 卡死四个场景均已完成真实环境修复闭环验收。
- 消息投递、Cron/队列、资源、升级和关键依赖五类扩展检测已接入 `notified → recovered` 通知闭环；这些场景不自动执行修复。
- 后端与单元测试 `53/53`、控制台测试 `18/18` 通过；六个 workspace 类型检查通过，CI 状态为 `success`。
- 契约模拟器继续用于离线演示与契约回归，不与真实链路混用。

任务编号、诊断证据、自检结果及限制以 [2026-12-04 验收记录](docs/验收记录-2026-12-04.md) 为准。

### 核心能力

- **正式插件：14 个 OpenClaw typed hooks。** 覆盖工具、子 agent、模型调用、消息收发、agent 运行和 Cron 生命周期；只向本机边车转发元数据，不直接访问云端或模型，不持有模型 Key，也不阻塞 Gateway。`cloudUrl` 仅在拉起边车时作为启动配置传递。
- **独立边车。** Gateway / 配置 / 渠道探测，故障指纹与脱敏，FIFO 持久化 outbox，命令轮询与 ack，last-known-good 配置快照，以及渠道重连、配置回滚重启、禁用技能、终止子 agent 4 条修复 runbook 和修复后自检。
- **五类扩展监测。** 对消息投递、Cron/队列、资源、升级和依赖异常生成诊断与恢复通知；不自动补发、补跑、清理或升级，不写入虚假修复病例。
- **本地 Pi 诊断。** 使用用户端凭据，默认 `deepseek-flash`；无 Key、超时或输出不合契约时降级为模板卡片，并如实标记 `engine=template`。
- **真实云端。** SQLite 持久化事件、实例与任务，执行任务状态机、命令租约和重投、病例聚合、规则蒸馏及审计。
- **响应式控制台。** 总览、任务、审计、病例、实例全部页面适配桌面、平板和手机；`/confirm/:taskId` 提供无菜单的极简确认深链。375 / 768 / 1440 宽度已逐页验证。

### 架构

```text
用户机器                                                云端 / 管理平面
┌────────────────────────────────────┐                ┌─────────────────────────┐
│ OpenClaw Gateway :18790            │                │ cloud-server :4100      │
│   └ clawops-agent（14 个钩子转发）   │                │ SQLite / 状态机 / 租约   │
│        │ 仅本机元数据               │                │ 病例 / 规则 / 审计       │
│        ▼                           │   脱敏事件      │                         │
│ clawops-sidecar :18791（仅回环）    │ ─────────────▶ │ 命令轮询 + ack           │
│   探测 / outbox / Pi 诊断           │ ◀───────────── │                         │
│   快照 / 4 条 runbook / 自检        │                └────────────┬────────────┘
└────────────────────────────────────┘                             │
                                                        响应式控制台 :5173
                                                        全部管理页 + 极简确认深链
```

插件随 Gateway 生命周期结束，边车则是独立进程；因此 Gateway 已退出时，配置回滚、重启和自检仍可执行。边车必须运行在用户机器上，不纳入云端容器。

### 数据与信任边界

- **模型 Key、聊天与日志原文不出端。** 边车只上传白名单字段、脱敏故障指纹、证据摘要和结构化结果；完整配置与快照仅保存在本地。
- **修复必须先确认。** 检测、诊断和病例检索可自动执行；有副作用的动作只能来自用户确认的卡片，并受动作白名单约束。
- **扩展监测只通知。** 消息、Cron/队列、资源、升级和依赖异常采用 `notified → recovered` 闭环，不自动补发、补跑、清理或升级，也不生成虚假修复病例。
- **病例库不做模型训练。** 病例只保存脱敏指纹、诊断 / 修复结果及相关结构化摘要；“自进化”指检索、统计和规则蒸馏，不更新模型权重。
- **无鉴权，仅限本机或可信局域网。** 云端和确认页不能直接暴露公网；边车无鉴权且只监听 `127.0.0.1`，不得暴露到局域网。
- **测试镜像含私有模型 Key。** 必须保持私有、禁止公开，并在赛后轮换该 Key；不要从镜像层、日志或运行态目录提取并提交凭据。

### 快速启动

要求：**Node.js `>=22.19.0`、OpenClaw `2026.12.1`、npm**。在仓库根目录安装依赖：

```powershell
npm install
```

分别开启两个终端，启动真实云端和控制台：

```powershell
npm run dev:cloud      # http://127.0.0.1:4100
npm run dev:console    # http://127.0.0.1:5173
```

第三个终端启动隔离 OpenClaw。脚本默认连接 4100，安装正式插件，并由插件自动拉起边车：

```powershell
.\tools\env\up.ps1 -Reset
```

入口：控制台 `http://127.0.0.1:5173`，隔离 Gateway `http://127.0.0.1:18790`，边车健康检查 `http://127.0.0.1:18791/health`。隔离状态位于 `tools/env/runtime`，不读写默认 `~/.openclaw`，也不注册 Windows 服务；`-Reset` 会重建该隔离环境。

#### 离线模拟器

模拟器使用内存数据和种子病例，仅用于离线演示与契约回归：

```powershell
npm run dev:mock       # http://127.0.0.1:4200
.\tools\env\up.ps1 -Reset -CloudUrl http://127.0.0.1:4200
.\tools\env\inject.ps1 1   # 场景编号 1–4
```

真实云端演练使用 4100；模拟器演练显式传入 4200，避免混用两套状态。

### 真实故障演练

确保真实云端运行在 4100。以下命令会创建一次性 OpenClaw 环境，使用正式插件、真实边车与真实云端，不修改 `tools/env/runtime` 演示实例。

触发四个真实故障并要求云端检测到任务：

```bash
node tools/e2e/run.mjs all --cloud-url http://127.0.0.1:4100 --require-cloud
```

执行“确认 → 修复 → 自检”的完整闭环：

```bash
node tools/e2e/run.mjs skill-loop --cloud-url http://127.0.0.1:4100 --require-cloud --confirm
node tools/e2e/run.mjs subagent-stuck --cloud-url http://127.0.0.1:4100 --require-cloud --confirm --wait-seconds 340
```

子 agent 场景需要越过 300 秒检测阈值。演练中的模型回复由脚本端点提供；工具执行、子 agent 管理、正式钩子、边车修复与自检均走真实 OpenClaw / ClawOps 代码。参数与故障原理见 [演练说明](tools/e2e/README.md)。

### 测试与验收

```powershell
npm run typecheck
npm test
```

`npm test` 包含 53 个后端 / 单元测试和 18 个控制台测试。GitHub Actions 执行类型检查与同一测试入口，当前 CI 为 `success`。四场景修复、五类扩展监测、控制台响应式检查、真实 Pi 调用与模板降级证据见 [验收记录](docs/验收记录-2026-12-04.md)。

### GHCR 镜像

私有 GHCR 镜像：

```text
ghcr.io/ly940779256-ux/clawops/cloud-server:latest
ghcr.io/ly940779256-ux/clawops/mock-server:latest
```

云端镜像 manifest digest：

```text
sha256:f4b31963b4eb44b149bbbccc87b668765d16371c7879e0b330afca3c74e7ecce
```

有仓库与 Package 读取权限的成员可运行：

```bash
gh auth token | docker login ghcr.io -u <github-user> --password-stdin
docker compose pull
docker compose up -d
docker compose down
```

没有 `gh` 时，可使用具有 `read:packages` 权限的 GitHub PAT。Docker 兜底只覆盖云端与模拟器，边车仍在用户机器运行。

测试专用镜像：

```text
ghcr.io/ly940779256-ux/clawops/openclaw-test:2026.12.1
```

该镜像为**私有镜像**，镜像层含私有 DeepSeek 模型 Key，**禁止公开，赛后必须轮换 Key**。容器启动时为正常实例，故障由注入脚本产生；其用途与 `tools/e2e` 的正式插件真实故障演练不同。

### 协作者指南

- 仓库保持私有，由管理员邀请协作者；从短分支开发，提交使用 `<type>(<scope>): <summary>`。
- 合并前运行 `npm run typecheck` 与 `npm test`；契约变更须同步 `packages/contract`、模拟器、所有使用方和文档。
- 不提交模型 Key、渠道凭据、运行态、个人绝对路径或生成目录；演示种子不得写入真实私有凭据。
- 新增采集字段先经过数据边界审查；新增修复动作必须保留确认、白名单、自检和审计。

完整流程见 [CONTRIBUTING.md](CONTRIBUTING.md)。

### 已知限制与路线图

当前产品与部署限制：

- 渠道凭据真正过期且配置未变化时，没有可恢复的新凭据，用户必须到对应渠道重新授权；已验收的是凭据被改坏后恢复最近可用配置。
- 暂停态子 agent 被 `sessions.abort` 终止后，不保证触发 `subagent_ended`；边车会避免重复告警，但内存记录可能保留到重启或后续生命周期事件。
- `reply_dispatch` 在 agent run 启动前被阻断时，`chat.abort` 可能成功返回但不发射 `run_stopped`，该路径不能宣称已自动恢复。
- host-managed 安装会在写入前拒绝升级；升级失败、回滚与 SDK 不兼容目前只有快照和规则测试，仍需在非 host-managed 环境做真实验收。
- 控制台静态部署必须配置 SPA fallback，使 `/tasks`、`/cases`、`/confirm/:taskId` 等深链回到应用入口；Vite 开发模式已验证。
- 插件自动拉起边车依赖随环境包传入的绝对 `sidecarEntry`；正式安装器需随插件分发边车或提供固定安装路径。
- 当前无登录、多租户与公网安全边界；生产化路线需先补鉴权与部署加固。边车崩溃后的持续看护、单实例锁和更完整的生命周期清理也属于后续加固。

**后续演示执行：**断网彩排、手机热点确认与录屏（T18）是接下来的演示准备工作，不表示上述功能代码或四场景真实闭环未完成。

### 文档索引

- [项目主手册](docs/ClawOps-项目主手册.md)：产品、契约、架构、检测与运维细节
- [真实场景验收记录](docs/验收记录-2026-12-04.md)：四场景修复、五类扩展监测、自检、测试与限制
- ADR：[边车与病例库](docs/decisions/0001-sidecar-guardian-and-case-library.md) · [边车诊断使用 Pi](docs/decisions/0002-use-pi-for-sidecar-agent.md)
- [架构图](docs/architecture.svg) · [诊断模板](docs/diagnosis-templates.md) · [演示脚本](docs/demo-scripts.md)
- [隔离环境说明](tools/env/README.md) · [真实故障演练说明](tools/e2e/README.md)
- [协作者指南](CONTRIBUTING.md)

## English

### Project positioning

ClawOps is a local-first cloud operations platform for OpenClaw. An independent sidecar detects faults and explains them in plain language. After explicit user confirmation, it repairs the instance, verifies recovery, and records an auditable case. “Self-improvement” means case retrieval, confidence statistics, and rule distillation—not model training.

### Current status

The real end-to-end path is operational: **ClawOps plugin → sidecar → real cloud → responsive console confirmation → repair and self-check → case and audit records**. Channel failure, corrupt configuration / Gateway loss, skill crash loops, and stuck sub-agents have all passed real closed-loop repair acceptance. Message delivery, Cron/queue, resource, upgrade, and dependency monitoring use a separate `notified → recovered` loop without automatic remediation. Current checks are `53/53` backend and unit tests, `18/18` console tests, typechecking across six workspaces, and `CI success`. The contract simulator remains a separate offline demo and regression tool.

### Core capabilities

- **ClawOps plugin:** 14 OpenClaw typed hooks covering tools, sub-agents, model calls, message delivery, agent runs, and Cron lifecycles. It forwards metadata only to the local sidecar, does not call the cloud or a model directly, holds no model key, and does not block the Gateway. `cloudUrl` is used only as startup configuration passed to the sidecar.
- **Independent sidecar:** Gateway, configuration, and channel probes; a persistent FIFO outbox; polling and acks; last-known-good snapshots; four repair runbooks for channel reconnection, configuration rollback and restart, skill disabling, and sub-agent termination; post-repair checks.
- **Five extended monitors:** message delivery, Cron/queue, resource, upgrade, and dependency diagnostics with recovery notifications. They never automatically resend, rerun, clean, or upgrade, and do not create false repair cases.
- **Local Pi diagnosis:** `deepseek-flash` by default, with honest template fallback when credentials are absent, a call times out, or output is invalid.
- **Real cloud:** SQLite-backed task state machine, command leases and redelivery, cases, rules, and audit logs.
- **Responsive console:** every management page supports desktop, tablet, and mobile layouts; `/confirm/:taskId` is a minimal confirmation deep link. Layouts were checked at 375, 768, and 1440 pixels.

### Architecture

The plugin lives inside the Gateway and only forwards hook metadata. The sidecar is a separate process on the user's machine, so it can restore configuration and restart a stopped Gateway. Only redacted events cross to the SQLite cloud service on port 4100; the console on port 5173 provides all management pages and the confirmation deep link. The sidecar listens on loopback only and is not containerized with the cloud.

### Data and trust boundaries

- Model keys, chat content, and raw logs stay on the user's device; only allowlisted, redacted fingerprints, evidence summaries, and structured outcomes are uploaded. Full configuration snapshots remain local.
- Every side-effecting repair requires user confirmation and an allowlisted action.
- Extended monitors only publish diagnostics and recovery notifications; they do not automatically remediate or create repair cases.
- Cases contain redacted fingerprints, outcomes, and structured summaries only; they are not used for model training.
- Cloud and confirmation APIs have no authentication and are restricted to localhost or a trusted LAN. The unauthenticated sidecar must never be exposed beyond loopback.
- The test image contains a private model key: keep it private, never publish it, and rotate the key after the event.

### Quick start

Prerequisites are **Node.js `>=22.19.0`**, **OpenClaw `2026.12.1`**, and npm. Run `npm install`, then `npm run dev:cloud` on port 4100 and `npm run dev:console` on port 5173 in separate terminals. Start the isolated instance with `.\tools\env\up.ps1 -Reset`; the plugin automatically starts the sidecar and the default cloud target is 4100. The exact commands and endpoints are listed in [快速启动](#快速启动).

For the offline simulator, run `npm run dev:mock` on port 4200 and start the environment with `-CloudUrl http://127.0.0.1:4200`. Use `.\tools\env\inject.ps1 1` through scenario 4 for simulated loops; do not mix simulator state with the real cloud.

### Real fault drills

Use the three commands in [真实故障演练](#真实故障演练): `all --cloud-url http://127.0.0.1:4100 --require-cloud` for four-scenario detection, and the full `skill-loop` and `subagent-stuck` commands with `--confirm`; the latter uses `--wait-seconds 340` to pass the 300-second threshold. Drills create disposable environments and leave the demo instance untouched. Model replies are scripted, while tools, sub-agent management, hooks, repair, and self-checks use the real OpenClaw / ClawOps paths.

### Tests and acceptance

Run `npm run typecheck` and `npm test`. The test entry covers 53 backend / unit tests plus 18 console tests; CI is `success`. See the [acceptance record](docs/验收记录-2026-12-04.md) for four repair scenarios, five extended monitors, responsive checks, real Pi diagnosis, and template fallback.

### GHCR images

The private packages are `ghcr.io/ly940779256-ux/clawops/cloud-server:latest` and `ghcr.io/ly940779256-ux/clawops/mock-server:latest`. The cloud image manifest digest is:

```text
sha256:f4b31963b4eb44b149bbbccc87b668765d16371c7879e0b330afca3c74e7ecce
```

Authenticate to GHCR, then use `docker compose pull` and `docker compose up -d` as shown above. Docker covers only cloud and mock services, not the user-side sidecar.

The private test image is `ghcr.io/ly940779256-ux/clawops/openclaw-test:2026.12.1`. Its layers contain a private DeepSeek key: **never make it public and rotate the key after the event**.

### Contributor guide

Use short branches and `<type>(<scope>): <summary>` commits. Run typechecking and tests before merging. Contract changes must update the contract package, simulator, consumers, and documentation together. Never commit credentials, runtime state, personal absolute paths, or generated directories. New collectors require a data-boundary review; new repair actions require confirmation, allowlisting, self-checks, and audit records. See [CONTRIBUTING.md](CONTRIBUTING.md).

### Known limitations and roadmap

- A genuinely expired channel credential cannot be restored when configuration is unchanged; the user must reauthorize the channel.
- Aborting a paused sub-agent does not guarantee `subagent_ended`; duplicate alerts are suppressed, but in-memory state can linger until restart or a later lifecycle event.
- When `reply_dispatch` is blocked before an agent run starts, `chat.abort` can return success without emitting `run_stopped`; this path must not be reported as automatically recovered.
- Host-managed installations reject updates before writing. Upgrade failure, rollback, and SDK incompatibility currently have snapshot and rule tests only; real acceptance still requires a non-host-managed environment.
- Static console hosting requires SPA fallback for deep links; Vite development mode is already verified.
- Automatic startup relies on an absolute `sidecarEntry`; production packaging must distribute the sidecar with the plugin or provide a fixed installation path.
- Authentication, public-deployment hardening, continuous sidecar supervision, a single-instance lock, and fuller lifecycle cleanup remain hardening work.

Offline rehearsals, mobile-hotspot confirmation, and recording (T18) are upcoming demonstration activities, not unfinished product code or incomplete scenario loops.

### Documentation index

Start with the [project handbook](docs/ClawOps-项目主手册.md), [acceptance record](docs/验收记录-2026-12-04.md), [sidecar ADR](docs/decisions/0001-sidecar-guardian-and-case-library.md), [Pi ADR](docs/decisions/0002-use-pi-for-sidecar-agent.md), [drill guide](tools/e2e/README.md), and [contributor guide](CONTRIBUTING.md). Chinese documents are the canonical detailed reference.
