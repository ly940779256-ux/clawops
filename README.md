<p align="center">
  <strong>简体中文</strong> ·
  <a href="./README.en.md">English</a>
</p>

<p align="center">
  <a href="#快速开始">
    <img src="./docs/poster.svg" alt="ClawOps：龙虾坏了，不用自己修" width="100%">
  </a>
</p>

<h1 align="center">ClawOps</h1>

<h3 align="center">会解释、会修复、会留下证据的 OpenClaw 运维伙伴</h3>

<p align="center">
  本地部署，云端运维。独立边车在 Gateway 之外守护实例，<br>
  故障用普通人能懂的话解释；用户确认后执行修复并自检，全过程可审计。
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
  <a href="#快速开始">快速开始</a> ·
  <a href="#工作原理">工作原理</a> ·
  <a href="#故障覆盖">故障覆盖</a> ·
  <a href="#真实验收">真实验收</a> ·
  <a href="#安全与隐私">安全边界</a> ·
  <a href="#文档">文档</a>
</p>

**当前状态：MVP。** ClawOps 采用云端共享模式：一个云端控制面同时服务多个用户，每只龙虾仍在本机运行并通过实例令牌出站接入；模型 Key、聊天原文与完整配置留在用户端。首个正式版本为 [v0.2.0](https://github.com/ly940779256-ux/clawops/releases/tag/v0.2.0)，变更见 [CHANGELOG](CHANGELOG.md)。

## 为什么需要 ClawOps

普通用户不需要理解 Gateway 退出、JSON 损坏、OAuth 失效或工具循环。ClawOps 把“发现、解释、授权、修复、验证、复盘”收进一个完整闭环。

| 故障发生时 | 传统方式 | ClawOps |
|---|---|---|
| OpenClaw 突然不可用 | 让用户翻日志、猜配置 | 边车独立探测，用人话给出原因与影响 |
| 需要执行修复 | 自动脚本直接改系统 | 用户确认后才下发白名单动作，修完再自检 |
| 同类问题再次出现 | 每次都从零排查 | 病例库检索历史成功率，沉淀可复用规则 |
| 出错后追责 | 只有零散日志 | 检测、诊断、确认、执行、结果全程审计 |

## 核心能力

| 模块 | 能力 |
|---|---|
| **账号与接入** | 注册登录、实例归属、一次性令牌与令牌轮换，以及普通用户接入向导 |
| **OpenClaw 插件** | 14 个 typed hooks，覆盖工具、子 agent、模型调用、消息收发、agent run 与 Cron 生命周期；只向本机边车转发元数据 |
| **独立边车** | Gateway、配置、渠道主动探测；带实例令牌出站，脱敏、持久化 outbox、命令 ack、健康快照与修复后自检 |
| **受控修复** | 渠道重连、配置回滚重启、禁用技能、终止子 agent 四条 runbook，全部要求用户确认 |
| **本地诊断** | Pi agent + 用户自己的模型凭据；无 Key、超时或输出不合契约时如实降级为模板 |
| **云端管理面** | SQLite 事件、任务状态机、命令租约与重投、病例聚合、规则蒸馏、审计查询 |
| **响应式控制台** | 中英双语可即时切换并记住偏好；总览、任务、审计、病例、实例适配桌面与手机，待确认任务在任务中心与实例页直接处理 |
| **可复现验收** | 契约模拟器、隔离 OpenClaw 环境、真实故障驱动和私有测试镜像 |

## 界面预览

<p align="center">
  <img src="./docs/screenshots/console-tasks-zh.png" alt="ClawOps 中文任务中心：飞书渠道掉线诊断卡片，显示历史病例、成功率与置信度" width="100%">
</p>

<p align="center">
  <sub>中文界面：任务中心、诊断卡片、历史成功率与确认入口。截图为离线模拟器数据。</sub>
</p>

## 工作原理

<p align="center">
  <a href="./docs/clawops-business-modules.html">
    <img src="./docs/architecture.svg" alt="ClawOps 业务模块架构：核心故障闭环、五类扩展监测、授权与病例学习" width="100%">
  </a>
</p>

```text
检测 → 人话诊断 → 用户确认 → 边车修复 → 自检 → 病例与审计
```

1. **插件采集。** 正式插件把 OpenClaw hook 元数据转发给本机边车，不访问云端，也不持有模型 Key。
2. **边车判断。** 边车独立计算故障指纹、脱敏证据并维护 FIFO outbox；Gateway 退出后仍能工作。
3. **云端建任务。** 真实云端执行检测规则、去重、任务状态机和命令租约。
4. **用户确认。** 任务中心与实例页展示原因、影响、建议动作、风险和历史成功率，并就地确认。
5. **修复与自检。** 边车只执行允许的动作，完成后探测配置、Gateway、渠道或子 agent 的终态。
6. **沉淀病例。** 成功与失败都入库，用于检索、置信度统计和规则蒸馏，不训练模型。

## 故障覆盖

| 模式 | 故障类型 | 行为 |
|---|---|---|
| **确认后自动修复** | `channel`、`config`、`gateway_down`、`skill_loop`、`subagent` | 执行对应 runbook，并以独立自检结果判定成功或失败 |
| **通知与恢复监测** | `message_delivery`、`automation`、`resource`、`upgrade`、`dependency` | 产生诊断与 `notified → recovered` 状态，不自动补发、补跑、清理或升级 |

扩展监测不会制造虚假修复病例。完整检测阈值与证据字段见[项目主手册](docs/ClawOps-项目主手册.md#42-故障检测矩阵)。

## 快速开始

### 环境要求

| 依赖 | 版本 |
|---|---|
| Node.js | `>= 22.19.0` |
| OpenClaw | `2026.12.1` |
| npm | 随 Node.js 安装 |
| 系统 | Windows 11（当前验收环境）；macOS / Linux 提供 Bash 环境脚本 |

```bash
npm install
```

### 启动平台

分别打开两个终端：

```powershell
# 终端 1：真实云端
npm run dev:cloud

# 终端 2：响应式控制台
npm run dev:console
```

打开 <http://127.0.0.1:5173>，首次使用时创建账号。右上角可随时切换中文 / English，也可直接访问 `/?lang=en`。

### 接入 OpenClaw

1. 登录后进入 **接入**，填写实例名称并创建接入身份。
2. 点击 **下载一键接入脚本**，把 `clawops-onboard-<id>.cmd` 放到运行 OpenClaw 的电脑上双击。脚本会自动下载接入包、安装插件与边车、写入令牌并重启 Gateway，运行结束后删除自身。
3. 页面会自动轮询实例状态，心跳出现后通常 15 秒内变为在线。
4. 需要手动控制时，展开 **手动接入** 复制命令；Gateway 使用非默认端口时，在命令末尾追加 `-GatewayPort <端口>`。

> [!IMPORTANT]
> 接入令牌只显示一次，丢失后可在“接入”页面重置。重置会立即使旧令牌失效。
> 安装器由云平台按实例令牌直接下发，用户无需克隆源码仓库。

| 服务 | 地址 |
|---|---|
| 控制台与登录 | <http://127.0.0.1:5173> |
| 云端 API | <http://127.0.0.1:4100> |
| 用户 Gateway | <http://127.0.0.1:18789> |
| 边车健康检查 | <http://127.0.0.1:18791/health> |

<details>
<summary><strong>离线模拟器与故障注入</strong></summary>

```powershell
npm run dev:mock
.\tools\env\up.ps1 -Reset -CloudUrl http://127.0.0.1:4200
.\tools\env\inject.ps1 1
.\tools\env\inject.ps1 5 -Local   # 停掉本机真实 Gateway
```

模拟场景编号为 `1–5`。场景 1–4 和默认的场景 5 只驱动模拟器；场景 5 加 `-Local` 才会停掉本机真实 Gateway。真实链路固定使用 `4100`，离线演示使用 `4200`，不要混用两套状态。
</details>

<details>
<summary><strong>Docker 与私有 GHCR 镜像</strong></summary>

```bash
gh auth token | docker login ghcr.io -u <github-user> --password-stdin
docker compose pull
docker compose up -d
```

镜像：

```text
ghcr.io/ly940779256-ux/clawops/cloud-server:latest
ghcr.io/ly940779256-ux/clawops/mock-server:latest
```

当前 manifest digest：

```text
sha256:244782ae2af9c33924c3218d810869ab4efd3e4bda3b89fcb3a8cf35440065e3
```

Docker 只覆盖云端与模拟器，边车必须运行在用户机器上。
</details>

## 真实验收

以下任务均由正式插件、真实边车和真实云端产生，不是模拟器数据：

| 场景 | 任务 | 结果 |
|---|---|---|
| 渠道失效 | `t-2fc76ef3` / `t-66de86f8` | 飞书修复闭环成功；测试飞书 E2E 检测成功 |
| 配置损坏 / Gateway 失联 | `t-b1b26327` | 配置回滚、校验、重启与健康检查成功 |
| 技能崩溃循环 | `t-5d1da03c` | 禁用技能、配置读回与自检成功 |
| 子 agent 卡死 | `t-e3ecff4a` | 终止运行并确认 Gateway 健康 |

另有 5 类扩展监测在官方 OpenClaw 容器中完成真实破坏与恢复验证。完整任务链、证据和已知限制见[验收记录](docs/验收记录-2026-12-04.md)。

## 工程与质量

```bash
npm run typecheck   # 六个 workspace
npm test            # 控制台 19 项 + 后端/边车 63 项
npm run build       # 控制台生产构建
npm audit           # 依赖审计
```

- CI 在 `windows-latest` 上执行类型检查、测试、控制台构建与脚本语法检查。
- 契约变更必须同步 `packages/contract`、云端、模拟器、边车与文档。
- 真实故障驱动位于 [`tools/e2e`](tools/e2e/README.md)，默认使用测试飞书渠道；不会触碰演示实例。

## 安全与隐私

- **数据留在用户端。** 模型 Key、聊天原文、完整配置与快照不上传；出端字段经过白名单和正则脱敏。
- **修复必须确认。** 检测和诊断可自动进行，有副作用的动作只能来自用户确认的卡片。
- **病例不做训练。** “自进化”指历史检索、成功率统计和规则蒸馏，不更新模型权重。
- **病例统计跨账号共享。** 故障指纹、建议动作、结果与成功率用于改进所有账号的诊断，但不包含模型 Key、聊天原文、配置或快照；实例 ID 与任务 ID 不会下发到其它实例。病例明细列表仍按账号隔离。
- **接入已鉴权，公网尚未加固。** 控制台使用 HttpOnly 会话 Cookie，边车使用按实例签发、只存哈希的 Bearer 令牌；跨用户数据和任务确认均校验归属。
- **尚无 TLS、SSO 和限流。** MVP 阶段未内置这些能力；对外部署前需在反向代理层补齐 TLS 与限流，静态控制台还需要配置 SPA fallback。
- **测试镜像含私有 Key。** `openclaw-test` 必须保持私有，赛后轮换模型 Key，禁止公开镜像或凭据。

## 项目状态与路线

| 状态 | 内容 |
|---|---|
| **当前形态** | MVP：云端共享控制面 + 本机边车，实例与任务按用户隔离 |
| **当前版本** | v0.2.0（2026-12-05），首个正式发布版本，含发布前安全审计 |
| **已完成** | 账号登录、实例接入向导、一次性令牌、按用户隔离、真实修复闭环、响应式控制台、测试与私有镜像 |
| **后续加固** | 安装器代码签名与自动升级、TLS/SSO/限流、持续看护与单实例锁、静态部署 SPA fallback |
| **已知边界** | 渠道凭据真正过期时需用户重新授权；部分升级链路仍需非 host-managed 环境验收 |

## 参与贡献

仓库保持私有，由管理员邀请协作者。开始修改前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)；提交使用 `<type>(<scope>): <summary>`，合并前运行类型检查与测试。

不要提交模型 Key、渠道凭据、运行态、个人绝对路径或生成目录。

## 文档

| 文档 | 内容 |
|---|---|
| [项目主手册](docs/ClawOps-项目主手册.md) | 产品、契约、架构、检测、修复与运维细节 |
| [发布审计记录](docs/审计记录-2026-12-05.md) | v0.2.0 发布前的审计范围、发现与处置 |
| [安全策略](SECURITY.md) | 安全模型、报告方式与已知边界 |
| [变更日志](CHANGELOG.md) | 版本变更与兼容性说明 |
| [真实验收记录](docs/验收记录-2026-12-04.md) | 四场景、扩展监测、任务证据与限制 |
| [本机接入脚本](tools/onboard/README.md) | 安装插件、写入实例身份并连接云端 |
| [真实故障驱动](tools/e2e/README.md) | 可重复的 OpenClaw 故障演练 |
| [隔离环境说明](tools/env/README.md) | 演示实例、插件安装与故障开关 |
| [架构决策 0001](docs/decisions/0001-sidecar-guardian-and-case-library.md) | 为什么需要独立边车与病例库 |
| [架构决策 0002](docs/decisions/0002-use-pi-for-sidecar-agent.md) | 为什么边车诊断使用 Pi |
| [协作约定](CONTRIBUTING.md) | 分支、提交、测试与数据边界 |

## 使用许可

本仓库为私有项目，当前不提供开源许可证。未经授权，请勿复制、分发或公开部署。

<p align="center">
  <sub>ClawOps · Local-first OpenClaw operations with confirmations, verification, and evidence.</sub>
</p>
