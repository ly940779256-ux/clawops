# ClawOps 项目主手册

> OpenClaw（龙虾）云端运维托管平台
>
> 定位：本地部署，云端运维。
>
> 版本：2026-12-03 · 赛前准备版

本文是团队接手项目时的单一入口。产品背景、赛制约束与技术实现被整理到一起，
避免在三份文档之间来回查找。原始输入仍完整保存在 [`docs/source`](source/)，
用于追溯措辞和评审依据。

## 0. 先读这里

### 0.1 一句话产品

普通用户不会修 OpenClaw。ClawOps 在云端发现龙虾的故障，用非技术用户能懂的
语言解释原因；用户确认后，修复动作在用户自己的机器上执行，全过程留下可查审计。

### 0.2 三条不可违反的边界

1. **实例和模型 Key 留在用户端。** 云端不调用用户模型，不接收 Key，不保存聊天原文。
2. **修复必须先确认。** 自动检测和诊断可以自动进行；有副作用的动作必须由用户确认。
3. **不修改 OpenClaw 源码。** 用户端能力通过官方插件和 Gateway 协议接入。

### 0.3 当前阶段

赛前工程底座已完成，现场任务 T03–T13 尚未开工：

- 共享契约与完整模拟器已完成并通过四场景验收。
- OpenClaw 2026.12.1 隔离环境与伴侣插件挂载点已完成。
- 云端骨架、SQLite 表结构和 Docker 兜底环境已完成。
- 控制台、真实事件采集、真实修复执行和真实故障接线属于现场任务。

## 1. 产品与用户价值

### 1.1 典型问题

OpenClaw 的故障往往长这样：

- API Key 过期或配置改坏，Gateway 起不来。
- 飞书、Telegram 等渠道授权失效，消息不再收发。
- cron 静默失败，用户以为任务还在运行。
- skill 连续报错，拖慢其他任务。
- 子 agent 卡死，持续消耗模型额度。

OpenClaw 已有 `doctor`、日志和健康检查，但它们面向能看懂技术细节的人。
普通用户缺的不是更多日志，而是“出了什么事、影响是什么、点一下能不能修好”。

### 1.2 产品闭环

```text
OpenClaw 故障
  → 用户端插件采集并本地诊断
  → 云端检测、建任务、人话卡片
  → 手机/控制台让用户确认
  → 用户端执行修复
  → 云端展示结果并留下完整审计
```

### 1.3 差异化

| 已有方案 | 主要能力 | 缺口 |
|---|---|---|
| OpenClaw 托管/VPS | 让进程持续运行 | 不了解“行为异常”，普通用户仍不会修 |
| 可观测性面板 | 展示指标与日志 | 面向开发者，没有确认与修复闭环 |
| 自愈脚本 | 自动重启、自动修复 | 缺少用户授权、跨端控制与可解释审计 |
| 本项目 | 检测 + 人话诊断 + 确认 + 修复 + 审计 | 24 小时黑客松 MVP，不追求完整生产化 |

### 1.4 市场背景摘要

产品调研覆盖了 OpenClaw Cloud、Kimi Claw、百度 DuClaw、MyClaw.ai、KiloClaw
等托管形态，以及 ClawMetry、openclaw-observability-plugin、clawlens 等可观测项目。
结论是：基础设施托管和监控面板已有供给，但“面向普通用户、经过确认的修复闭环”
仍是明确空白。完整市场信息见产品调研原始文档。

## 2. 技术选型与边界

### 2.1 固定技术栈

| 层 | 选型 |
|---|---|
| 语言 | TypeScript 5.x，Node.js ≥ 20 |
| 用户端 | OpenClaw 原生插件 |
| 云端 | Hono 4 + better-sqlite3，不使用 ORM |
| 前端 | React 18 + Vite 5 + Tailwind CSS 3 + shadcn/ui + react-router-dom 6 |
| 模拟器 | Hono，独立进程 |
| 包管理 | npm workspaces，不使用 pnpm/yarn |
| 通信 | HTTP JSON + 插件长轮询；不实现 WebSocket 服务端 |

### 2.2 端口

| 服务 | 端口 |
|---|---|
| cloud-server | 4100 |
| console（Vite） | 5173，代理 `/api` 到 4100 |
| mock-server | 4200 |
| 隔离 OpenClaw 演示 Gateway | 18790 |

### 2.3 Monorepo 结构

```text
clawops/
├── package.json
├── packages/contract/          # 三端共享类型与模拟数据
├── apps/
│   ├── agent-plugin/           # 用户端伴侣插件
│   ├── cloud-server/           # 云端 API 与存储
│   └── console/                # 控制台（T09 待实现）
├── tools/
│   ├── mock-server/            # 契约模拟器
│   └── env/                    # 隔离环境与故障开关
├── docs/                       # 主手册、架构、海报、演示脚本、原始资料
├── Dockerfile
└── docker-compose.yml
```

## 3. 冻结契约

契约是开工时三线并行的前提。事件类型、状态机、API 路径和诊断卡片字段不得
单方面修改。确需修改时，同时更新契约包、模拟器和所有使用方，并在群里发出 diff。

### 3.1 上行事件

`POST /api/events`

```json
{
  "instance_id": "demo-01",
  "type": "heartbeat | channel_error | startup_failure | tool_loop | subagent_stuck | diag_result | repair_result | usage",
  "ts": 1764444000,
  "severity": "info | warn | critical",
  "payload": {}
}
```

各类型 payload：

| type | 字段 |
|---|---|
| heartbeat | `channels: {name, ok}[]`, `active_sessions`, `gateway_ok` |
| channel_error | `channel`, `reason` |
| startup_failure | `doctor_output`, `config_path` |
| tool_loop | `skill`, `tool`, `fail_count`, `window_sec` |
| subagent_stuck | `subagent_id`, `spawned_sec_ago`, `tokens_since_spawn` |
| diag_result | `task_id`, `card`, `engine: "ai" \| "template"` |
| repair_result | `task_id`, `action`, `ok`, `detail` |
| usage | `model`, `input_tokens`, `output_tokens`, `estimated_cost_usd` |

### 3.2 任务状态机

```text
detected → diagnosing → pending_confirm → confirmed → executing → succeeded | failed
pending_confirm → cancelled
```

其他转移一律返回 `409`。`pending_confirm` 超过 30 分钟自动取消。

### 3.3 修复动作

| action | 用户可见名称 | 参数 |
|---|---|---|
| `reconnect_channel` | 重新授权并重连渠道 | `{ channel }` |
| `rollback_config` | 回滚到最近可用配置并重启 | `{}` |
| `disable_skill` | 禁用异常技能 | `{ skill }` |
| `kill_subagent` | 终止卡死的后台任务 | `{ subagent_id }` |

### 3.4 诊断卡片

```json
{
  "title": "你的飞书渠道掉线了",
  "reason": "授权 token 过期",
  "impact": "飞书消息无法收发",
  "suggestion": "重新授权即可恢复",
  "risk": "low",
  "action": "reconnect_channel",
  "action_params": { "channel": "飞书" }
}
```

`risk` 只允许 `low | medium | high`。前端只渲染，不自行推断原因。

### 3.5 前端 API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/instances` | 实例、动态在线状态、渠道、待确认数 |
| GET | `/api/instances/:id/events?limit=50` | 事件倒序 |
| GET | `/api/tasks?status=` | 任务列表，可过滤，含卡片 |
| GET | `/api/tasks/:id` | 单任务 + 关联审计 |
| POST | `/api/tasks/:id/confirm` | 仅 `pending_confirm`；写审计后进入执行 |
| POST | `/api/tasks/:id/reject` | 仅 `pending_confirm`；取消并写审计 |
| GET | `/api/audit?instance_id=&limit=100` | 审计倒序 |
| GET | `/api/commands/pending?instance_id=` | 插件长轮询，返回最早未下发任务或 `null` |

状态冲突返回 `409`，参数错误 `400`，资源不存在 `404`。

## 4. 云端设计

### 4.1 数据表

```sql
CREATE TABLE IF NOT EXISTS instances (
  instance_id TEXT PRIMARY KEY,
  last_heartbeat_ts INTEGER,
  status TEXT NOT NULL DEFAULT 'online',
  channels_json TEXT NOT NULL DEFAULT '[]',
  created_ts INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  instance_id TEXT NOT NULL,
  type TEXT NOT NULL,
  severity TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  task_id TEXT PRIMARY KEY,
  instance_id TEXT NOT NULL,
  scenario TEXT NOT NULL,
  status TEXT NOT NULL,
  card_json TEXT,
  result_detail TEXT,
  created_ts INTEGER NOT NULL,
  updated_ts INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  instance_id TEXT NOT NULL,
  task_id TEXT,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL,
  detail_json TEXT,
  ts INTEGER NOT NULL
);
```

心跳超过 30 秒时，实例状态在查询时动态判为 `offline`，不回写数据库。

### 4.2 检测规则

| 规则 | 条件 | 任务 |
|---|---|---|
| R1 渠道异常 | 收到 `channel_error` | channel / reconnect_channel |
| R2 配置错误 | 收到 `startup_failure` | config / rollback_config |
| R3 技能崩溃循环 | `tool_loop` 且失败 ≥ 5 次、窗口 ≤ 120 秒 | skill_loop / disable_skill |
| R4 子 agent 卡死 | 已运行 ≥ 300 秒且 token 仍增长 | subagent / kill_subagent |

同一实例同一场景已有未结束任务时不重复创建。

### 4.3 审计

每个任务至少包含：

```text
detect → diagnose → confirm/reject → execute → result
```

AI 诊断额外记录 `ai_usage`，包含模型、token 数和估算金额。审计是本产品最后一环，
字段必须可演示、可解释。

## 5. 用户端插件

### 5.1 配置

```json5
{
  "plugins": {
    "entries": {
      "clawops-agent": {
        "enabled": true,
        "config": {
          "cloudUrl": "http://127.0.0.1:4100",
          "instanceId": "demo-01",
          "reportEnabled": true
        },
        "hooks": { "allowConversationAccess": true }
      }
    }
  }
}
```

### 5.2 采集与执行

- `llm_output`：记录 token 用量并上报 `usage`。
- `before_tool_call` / `after_tool_call`：记录工具、调用 ID 和结果；同一 skill+tool
  在 120 秒内失败 5 次时上报 `tool_loop`。
- `subagent_spawned` / `subagent_ended`：记录生命周期，扫描超时且 token 增长的子任务。
- 定时服务：每 10 秒发送心跳；每 5 秒长轮询 `/api/commands/pending`。
- 上报失败进入 `~/.clawops/outbox.jsonl`，网络恢复后按序补发。

### 5.3 修复与安全

所有修复前先创建配置快照；快照保留最近 5 份。失败时回滚并回报
`repair_result.ok=false`。模型 Key、日志原文和完整配置文件不离开用户端。

## 6. 控制台与确认页

### 6.1 菜单

```text
🦞 ClawOps
├── 总览          /
├── 任务中心      /tasks
├── 审计日志      /audit
└── 实例管理      /instances
```

手机确认页为独立路由 `/confirm/:taskId`，不显示菜单。所有页面每 5 秒轮询。

### 6.2 页面要求

- **总览**：实例状态条、当前告警、最近 20 条事件。
- **任务中心**：待确认 / 进行中 / 历史；卡片必须展示标题、原因、影响、建议、
  风险、动作名称。
- **审计**：时间、实例、类型、摘要、详情抽屉；AI 记录显示 engine、token、金额。
- **实例管理**：渠道健康、接入信息、确认页二维码。
- **确认页**：大字号诊断卡片，两个至少 56px 高的按钮。

## 7. 模拟器与环境包

### 7.1 契约模拟器

模拟器位于 `tools/mock-server`，数据存内存，已实现全部前端 API 和四场景状态流转。

```bash
npm run dev:mock
```

演示开关：

```text
POST /demo/play?scenario=1..4
```

时序：故障 → 约 2 秒诊断卡片 → 等待确认 → 约 3 秒修复成功。
同时开关只允许场景 1–4，重复触发未结束场景返回 `409`。

### 7.2 隔离 OpenClaw 环境

```powershell
.\tools\env\up.ps1 -Reset
```

```bash
./tools/env/up.sh --reset
```

脚本特性：

- 固定 OpenClaw `2026.12.1`。
- 使用 `tools/env/runtime` 独立状态目录，不碰 `~/.openclaw`。
- Gateway 监听 18790，前台运行，Ctrl+C 停止。
- 自动挂载并启用本地 `clawops-agent` 插件。
- 不注册 Windows 计划任务或登录启动项。

当前四个故障开关驱动模拟器闭环。真实故障接线依赖 T03–T05 和 T10–T13，
不能在赛前演示中冒充已完成。

### 7.3 异常 OpenClaw 测试镜像

`tools/fixtures/openclaw-test` 提供与正式插件隔离的异常实例镜像：

```text
ghcr.io/ly940779256-ux/clawops-openclaw-test:scenario-1-channel
ghcr.io/ly940779256-ux/clawops-openclaw-test:scenario-2-config
ghcr.io/ly940779256-ux/clawops-openclaw-test:scenario-3-tool-loop
ghcr.io/ly940779256-ux/clawops-openclaw-test:scenario-4-subagent
```

四个标签指向同一 digest，不重复占用镜像层。镜像基于官方 OpenClaw
`2026.12.1`，使用构建时生成的 Linux 个人配置种子，不复制 Windows 的会话、
插件二进制或绝对路径。每个新容器都重置到干净状态。

- 场景 1：飞书使用故意无效的凭据，Gateway 仍可运行。
- 场景 2：运行时配置损坏，Gateway 启动失败。
- 场景 3、4：Gateway 健康，测试驱动按契约上报确定性异常遥测。
- 正式 `clawops-agent` 插件、云端和模拟器均未修改。
- 测试镜像包含私有模型 Key，必须在黑客松后轮换且不得公开。

### 7.4 Docker 兜底

私有 GHCR 镜像：

```text
ghcr.io/ly940779256-ux/clawops-cloud-server:latest
ghcr.io/ly940779256-ux/clawops-mock-server:latest
```

```bash
gh auth token | docker login ghcr.io -u <github-user> --password-stdin
docker compose pull
docker compose up -d
docker compose down
```

仓库成员也可在本地构建：`docker compose up --build -d`。

镜像约 301 MB，使用微软官方 MCR Azure Linux Node 24 运行时，不依赖 Docker Hub。
构建采用两阶段：编译阶段临时安装 Python/GCC，运行阶段只保留生产依赖和
`linux-x64` SQLite 原生模块，并以非 root 用户运行。两个服务已通过强制远端拉取和
`healthy` 检查。云端当前只实现 `/health` 和数据库表结构，完整业务 API 属于
T06–T08。

## 8. 24 小时黑客松执行

### 8.1 MVP

- 用户端伴侣插件：采集、心跳、4 条 runbook、本地诊断与模板降级。
- 云端管理平面：接入、存储、4 类检测、状态机、审计、API。
- 用户界面：状态控制台、诊断卡片、确认按钮、审计页、手机确认页。
- 至少 2 个（目标 4 个）故障场景真实可演示。

明确不做：多租户计费、完整 skill 归因、OTel、真实推送、登录权限系统。

### 8.2 现场任务

| 编号 | 任务 | 验收 | 工时 | 依赖 |
|---|---|---|---|---|
| T03 | 插件采集器 | 心跳和四类钩子事件按契约到达云端 | 3h | 环境包 |
| T04 | 修复执行器 | 4 条 runbook 均可执行并回报结果 | 3h | 环境包 |
| T05 | 本地 AI 诊断 | 用户 Key 生成卡片；AI 失败静默降级 | 2h | 环境包 |
| T06 | 云端接入存储 | 事件落库、实例/事件/审计可查 | 3h | 模拟器 |
| T07 | 检测与状态机 | 4 类规则和超时取消 | 3h | 模拟器 |
| T08 | 前端 API | 契约 4 全部接口与 confirm/reject | 2h | 模拟器 |
| T09 | 控制台前端 | 五页闭环、响应式、二维码 | 4h | 模拟器 |
| T10 | 场景 1 渠道掉线 | 全链路真实跑通并录屏 | 1h | T03/04/05/07/09 |
| T11 | 场景 2 配置改坏 | 回滚 + 重启，可再次回滚 | 1h | 同上 |
| T12 | 场景 3 技能循环 | 禁用技能，卡片含技能名与次数 | 1h | 同上 |
| T13 | 场景 4 子 agent | kill 子 agent，卡片含 token 消耗 | 1h | 同上 |
| T14 | 演示物料 | 90/30 秒脚本、海报、架构图、README | 3h | 无 |
| T15 | 兜底与录屏 | 断网完整演示、手机热点确认 | 2h | T09 |

### 8.3 时间线

| 阶段 | 重点 |
|---|---|
| H0–H8 | T03–T09 并行；每小时同步；契约变更发 diff |
| H8–H12 | T10–T13 场景接线与 T15 兜底 |
| H12–H16 | 联调修 bug，功能冻结 |
| H16–H20 | 至少 3 次彩排，含断网版 |
| H20–H24 | 缓冲、修复、提前 30 分钟提交 |

H12 后不加功能。任务超期 50% 立即降级，保 4 个场景中的至少 2 个真实可演示。

### 8.4 认领规则

- 现场任务在看板认领；赛前准备项不进入看板。
- 同一时刻每人只持有一个主线任务。
- 卡住超过 30 分钟标红，空闲成员优先支援。
- T09 可拆桌面控制台/手机确认页；T04 可按 runbook 拆成并行任务。
- H12 起联调全员参与。

## 9. 赛前准备验收

| 项目 | 状态 |
|---|---|
| 契约冻结 | 完成 |
| 契约模拟器（全部 API、4 场景、5 段审计） | 完成并验收 |
| OpenClaw 隔离环境包 | 完成，18790 HTTP 200，插件 loaded |
| 4 个故障开关 | 完成，驱动模拟器闭环 |
| 4 套诊断模板 | 完成 |
| 90/30 秒演示脚本、海报、架构图、README | 完成并渲染检查 |
| 云端 Docker 兜底 | 完成，两个容器 healthy |
| 真实 OpenClaw 故障接线 | 不属于赛前准备，现场 T10–T13 |

验收命令：

```powershell
npm run typecheck
npm run dev:mock       # 终端 1
.\tools\env\up.ps1     # 终端 2
.\tools\env\inject.ps1 1
```

## 10. 演示方法

### 10.1 90 秒故事

1. 龙虾很好用，但普通用户不会修。
2. 注入渠道故障。
3. 云端告警，手机出现人话诊断。
4. 用户点确认，修复下发，实例恢复绿色。
5. 打开审计，说明每一步都可追溯。

详细逐字稿见 [演示脚本](demo-scripts.md)，视觉材料见 [架构图](architecture.svg)
和 [海报](poster.svg)。

### 10.2 演示前检查

- 模拟器或云端可访问，数据库与进程正常。
- 隔离实例 18790 健康，插件状态 loaded。
- 手机和笔记本在同一网络或热点。
- 关闭通知和无关窗口。
- 准备断网录屏。
- 确认 AI 不可用时模板能立即接管。

## 11. 协作与交付

### 11.1 仓库约定

- `main` 始终保持可运行。
- 使用 `task/T03-collector` 这类短分支。
- 提交格式：`feat(mock): add reject transition audit`。
- 合并前运行 `npm run typecheck`；涉及模拟器必须跑四场景。
- 一个提交只做一件事，不提交密钥、运行态或个人绝对路径。

完整规则见 [CONTRIBUTING](../CONTRIBUTING.md)。

### 11.2 共享资料

- 原始产品调研：`docs/source/OpenClaw云端运维托管平台_产品构想与调研报告.docx`
- 原始实施方案：`docs/source/云端运维托管平台_24小时黑客松实施方案.docx`
- 原始详细设计：`docs/source/云端运维托管平台_详细设计文档.md`
- 契约代码：`packages/contract/src/`
- 模拟器：`tools/mock-server/src/index.ts`
- 环境包：`tools/env/`

远端仓库：<https://github.com/ly940779256-ux/clawops>（私有）。

成员由仓库管理员在 GitHub Settings → Collaborators 中邀请。至少在产品文档公开范围
确定前保持仓库私有。

## 12. 非目标

- 用户注册、登录、多租户与权限系统。
- 真实计费、支付与商业发布。
- WebSocket 服务端实时推送。
- 飞书/微信真实推送故障通知（确认页二维码替代）。
- 完整 skill 级归因算法。
- OTel、Prometheus 等完整可观测链路。

任何新增功能先对照本清单。超过 MVP 的想法记录到后续路线，不进入 24 小时范围。
