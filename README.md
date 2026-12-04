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

## 赛前基础已就绪（契约 v2）

| 赛前准备项 | 状态 |
|---|---|
| 共享契约 v2（事件、指纹、命令、状态机、动作、病例、规则） | 完成 |
| 契约模拟器（全部 API + 命令通道 + 病例库 + 规则蒸馏 + 4 场景） | 完成并验收 |
| 边车骨架（守护环、心跳、探针、轮询、ack、FIFO outbox、快照、模板诊断） | 完成，真实跑通检测与诊断 |
| Pi 本地诊断 agent 骨架（空工具、模型目录、护栏） | 完成，真实模型调用待 T06 |
| 回归测试与 CI（outbox、状态机、租约、脱敏、迁移） | 19 个测试通过，GitHub Actions 已配置 |
| 插件薄转发层 | 完成，真实钩子注册待 T04 |
| OpenClaw 隔离环境包（固定版本、插件挂载、4 个故障开关） | 完成 |
| 5 类人话诊断模板 | 完成 |
| 90 秒 / 30 秒演示脚本、海报、架构图、README | 完成 |
| 云端 Docker 兜底骨架 | 完成，两个容器已实际构建并通过 healthy 检查 |

现场主线 T03–T18 尚未实现：真实钩子采集、边车故障判定、本地 AI 诊断、
修复 runbook、云端业务 API、控制台页面和真实 OpenClaw 故障接线不在本次赛前
准备范围内。

## 目录

```text
apps/agent-plugin       OpenClaw 伴侣插件：钩子转发薄层
apps/sidecar            用户端守护进程：诊断、修复、自检、快照
apps/cloud-server       云端骨架（健康检查 + 契约 v2 SQLite schema）
packages/contract       三端共享契约、故障指纹、模板与示例数据
tools/mock-server       完整契约模拟器
tools/env               隔离 OpenClaw 环境与故障开关
tools/fixtures          可复现故障测试镜像
docs                    主手册、ADR、架构图、演示脚本、诊断文案例
```

## 快速启动

要求：Node.js >= 22.19、OpenClaw `2026.12.1`、npm。

```powershell
npm install
npm run typecheck
npm test
npm run dev:mock
```

另开一个终端启动隔离实例：

```powershell
.\tools\env\up.ps1 -Reset
```

可选：启动真实边车，验证“探针 → 上报 → 诊断”链路：

```powershell
$env:CLAWOPS_GATEWAY_URL = "http://127.0.0.1:18790"
npm run dev:sidecar
```

启动后：

- 模拟器：http://127.0.0.1:4200
- 隔离 OpenClaw：http://127.0.0.1:18790
- 边车：http://127.0.0.1:18791/health
- 独立配置：`tools/env/runtime/state/openclaw.json`

环境包不会读写默认的 `~/.openclaw`，也不会注册 Windows 服务。

### 触发演示场景

```powershell
.\tools\env\inject.ps1 1   # 渠道掉线
.\tools\env\inject.ps1 2   # 配置改坏 / Gateway 失联
.\tools\env\inject.ps1 3   # 技能崩溃循环
.\tools\env\inject.ps1 4   # 子 agent 卡死
```

场景约 1.2 秒后进入待确认，卡片带历史病例证据；确认后约 1.5 秒完成修复与自检，
并把本次修复写入病例库。赛前阶段开关驱动的是完整模拟器流程，真实 OpenClaw
故障接线属于 T13–T16。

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
npm run dev:cloud      # 云端骨架，4100
npm run dev:sidecar    # 边车，18791
npm run typecheck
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

> **镜像状态：** `cloud-server:latest` 与 `mock-server:latest` 已按契约 v2 重新构建并
> 推送（manifest `sha256:45bbf416dd4696a4a380dc4681b835dec8fdbd9b4285414de2cf169de8d9c657`），
> 首启建表包含 `cases` 与 `rules`。云端骨架当前只暴露 `/health`，业务 API 属于
> T08–T11。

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
