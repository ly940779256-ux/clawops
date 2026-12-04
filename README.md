# ClawOps

OpenClaw 云端运维托管平台：本地部署、云端运维。实例与模型 Key 始终留在用户端，
故障由独立边车守护，每次修复沉淀为病例，让下一次诊断更准。

团队接手的单一入口是 [ClawOps 项目主手册](docs/ClawOps-项目主手册.md)；三份原始
产品、赛制与设计资料保存在 [`docs/source`](docs/source/)，架构决策见
[ADR 0001](docs/decisions/0001-sidecar-guardian-and-case-library.md)。

私有 GitHub 仓库：<https://github.com/ly940779256-ux/clawops>


## 架构

```text
OpenClaw Gateway 18790
  └ clawops-agent 插件       只做钩子转发，不碰云端和模型
       │ 127.0.0.1:18791
       ▼
clawops-sidecar 边车         守护环、采集、脱敏、Pi 诊断、修复、自检、快照
       │ 上行事件 / 轮询 + ack
       ▼
cloud-server 4100            检测、状态机、病例库、规则蒸馏、审计
       ▲
响应式控制台 :5173 / 极简确认深链
```

插件住在 Gateway 进程里，Gateway 死掉它也会死。边车是独立进程，所以
“Gateway 起不来”这类故障仍然可修——这是 v2 架构存在的理由。

## 当前实现状态

| 能力 | 状态 |
|---|---|
| 共享契约 v2（事件、指纹、命令、状态机、动作、病例、规则） | 完成 |
| 契约模拟器（全部 API + 命令通道 + 病例库 + 规则蒸馏 + 4 场景） | 完成并验收 |
| 插件真实钩子（工具、子 agent、模型、渠道） | 完成，6 类钩子 |
| 边车（守护环、探针、渠道探测、ack、FIFO outbox、快照） | 完成 |
| Pi 本地诊断（真实 DeepSeek + 模板降级） | 完成 |
| 四条修复 runbook 与自检 | 完成 |
| 云端业务 API（SQLite、状态机、租约、病例、规则、审计） | 完成 |
| 响应式控制台与极简确认深链 | 完成，桌面/平板/手机实测 |
| 单元/集成测试与 CI | 67+ 测试，控制台 18 测试，GitHub Actions |
| 真实故障接线 | 渠道、配置、技能、子 agent 四场景完成 |
| 消息、Cron/队列、资源、升级、依赖五类扩展检测 | 已实现 `notified → recovered` 通知闭环 |
| OpenClaw 隔离环境包、测试镜像、Docker 兜底 | 完成 |

真实链路已经是：正式插件 → 边车 → 真实云端 → 控制台确认 → 边车修复。
模拟器仍用于离线演示与契约回归。五类扩展检测只发布诊断和恢复通知，不自动补发、
补跑、清理或升级，也不生成虚假修复病例。场景验收细节见
[验收记录](docs/验收记录-2026-12-04.md)。

## 目录

```text
apps/agent-plugin       OpenClaw 伴侣插件：真实钩子转发
apps/sidecar            用户端守护进程：诊断、修复、自检、快照、渠道探测
apps/cloud-server       云端业务 API 与 SQLite
apps/console            响应式控制台与极简确认深链
packages/contract       三端共享契约、故障指纹、模板与校验
tools/mock-server       完整契约模拟器
tools/e2e               真实 OpenClaw 故障演练
tools/env               隔离 OpenClaw 环境与故障开关
tools/fixtures          可复现故障测试镜像与测试插件
docs                    主手册、ADR、架构图、演示脚本、验收记录
```

## 快速启动

要求：Node.js >= 22.19、OpenClaw `2026.12.1`、npm。

```powershell
npm install
npm run typecheck
npm test
npm run dev:mock
```

另开终端启动真实云端和控制台：

```powershell
npm run dev:cloud      # 4100
npm run dev:console    # 5173
```

再启动隔离实例。插件会自动拉起边车，并把云端地址传给它：

```powershell
.\tools\env\up.ps1 -Reset
```

启动后：

- 控制台：http://127.0.0.1:5173
- 真实云端：http://127.0.0.1:4100
- 隔离 OpenClaw：http://127.0.0.1:18790
- 边车：http://127.0.0.1:18791/health
- 独立配置：`tools/env/runtime/state/openclaw.json`

环境包不会读写默认的 `~/.openclaw`，也不会注册 Windows 服务。

### 触发演示场景

```powershell
.\tools\env\inject.ps1 1   # 模拟渠道掉线
.\tools\env\inject.ps1 2   # 模拟配置改坏 / Gateway 失联
.\tools\env\inject.ps1 3   # 模拟技能崩溃循环
.\tools\env\inject.ps1 4   # 模拟子 agent 卡死
```

这些开关驱动模拟器闭环。真实 OpenClaw 故障用：

```bash
node tools/e2e/run.mjs all --cloud-url http://127.0.0.1:4100 --require-cloud
```

场景与验收结果见 [验收记录](docs/验收记录-2026-12-04.md)。

## 契约模拟器 API

| 方法 | 路径 |
|---|---|
| POST | `/api/events` |
| GET | `/api/instances` |
| GET | `/api/instances/:id/events?limit=50` |
| GET | `/api/tasks?status=` |
| GET | `/api/tasks/:id` |
| POST | `/api/tasks/:id/confirm` |
| POST | `/api/tasks/:id/reject` |
| GET | `/api/audit?instance_id=&limit=100` |
| GET | `/api/commands/pending?instance_id=` |
| POST | `/api/commands/:taskId/ack` |
| GET | `/api/cases?fingerprint=&kind=` |
| GET | `/api/cases/similar?fingerprint=` |
| GET | `/api/cases/:id` |
| GET | `/api/rules?stage=` |
| GET | `/api/stats` |
| POST | `/demo/play?scenario=1..4` |

## 其他命令

```powershell
npm run dev:cloud           # 真实云端，4100
npm run dev:console         # 控制台，5173
npm run dev:sidecar         # 手动启动边车（插件也会自动拉起）
npm run typecheck
npm test
```

## Docker 兜底

Docker 兜底只覆盖云端与模拟器。边车不容器化：它必须跑在用户机器上，
否则无法守护用户的 Gateway。

镜像使用 Azure Linux Node 24、非 root 用户和两阶段构建；编译器、Dev Container
工具链及其他平台的 SQLite 预编译文件不会进入运行镜像。镜像内包含契约 v2 的
`cases` 与 `rules` 表结构，`mock-server` 启动即可返回 56 条种子病例。

已获仓库访问权限的成员拉取：

```bash
gh auth token | docker login ghcr.io -u <github-user> --password-stdin
docker compose pull
docker compose up -d
docker compose down
```

没有 `gh` 时，使用具备 `read:packages` 权限的 GitHub PAT 登录 GHCR。

云端镜像已包含完整业务 API；当前 manifest 为
`sha256:6fbbe47d078bbaf41890a7806c0997d6a2349464dcccfc24bce1511842c39735`。

## 异常 OpenClaw 测试镜像

测试专用镜像位于 `tools/fixtures/openclaw-test`，与正式插件、边车和主链路完全
隔离。镜像本身始终是正常实例：

```text
ghcr.io/ly940779256-ux/clawops/openclaw-test:2026.12.1
```

部署后通过注入脚本制造故障：

```powershell
docker compose -f .\tools\fixtures\openclaw-test\compose.yml up -d
.\tools\fixtures\openclaw-test\inject.ps1 1
```

每次重启容器都会从干净种子恢复。镜像约 2.99 GB，包含官方 OpenClaw、DeepSeek
个人配置种子、飞书插件和测试驱动。测试 Key 在私有镜像层中，演示结束后必须轮换，
禁止公开该镜像。场景 3、4 使用确定性测试遥测，不是真实模型故障。

驱动已随镜像重建为契约 v2（fault 事件 + 诊断/修复命令 + ack），
分块续传后的 digest 为
`sha256:8175c0982131dd255eb83098c064f91fda6d55535db753d5164e8dde9910ad2c`。
大层上传超时时，可使用 `tools/oci-chunked-push.mjs` 按 4 MiB 分块并断点续传，
用法见该目录 README。

## 相关文档

- [项目主手册](docs/ClawOps-项目主手册.md)
- 架构决策：[边车与病例库](docs/decisions/0001-sidecar-guardian-and-case-library.md)、[边车诊断使用 Pi](docs/decisions/0002-use-pi-for-sidecar-agent.md)
- [架构图](docs/architecture.svg)
- [90 秒与 30 秒演示脚本](docs/demo-scripts.md)
- [诊断模板](docs/diagnosis-templates.md)
- [海报](docs/poster.svg)
- [环境包说明](tools/env/README.md)
