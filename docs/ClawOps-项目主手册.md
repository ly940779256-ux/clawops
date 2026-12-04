# ClawOps 项目主手册

> OpenClaw（龙虾）云端运维托管平台
>
> 定位：本地部署，云端运维。边车守护，病例自进化。
>
> 版本：2026-12-03 · 契约 v2 · 赛前准备版
>
> 架构决策见 [ADR 0001](decisions/0001-sidecar-guardian-and-case-library.md)。

本文是团队接手项目时的单一入口。原始输入仍完整保存在 [`docs/source`](source/)，
用于追溯措辞和评审依据。

## 0. 先读这里

### 0.1 一句话产品

普通用户不会修 OpenClaw。ClawOps 在用户机器上放一个独立守护进程（边车），
在云端发现龙虾的故障，用非技术用户能懂的语言解释原因；用户确认后，修复在边车
里执行并自检，全过程留下可查审计。每次修复都会变成一条病例，让下一次诊断更准。

### 0.2 三条不可违反的边界

1. **实例、日志原文和模型 Key 留在用户端。** 云端只接收脱敏后的指纹、证据摘要
   与结果，不调用用户模型，不保存聊天原文。
2. **修复必须先确认。** 检测、诊断、检索可以自动进行；有副作用的动作必须由
   用户确认，边车只执行被确认的指令。
3. **不修改 OpenClaw 源码。** 插件与边车通过官方插件钩子、Gateway 协议和
   文件系统只读观察接入。

### 0.3 当前阶段

赛前工程底座已完成并整体升级到契约 v2，现场任务 T03–T18 尚未开工：

- 共享契约 v2、故障指纹、命令通道、病例与规则类型已完成。
- 模拟器已实现完整新闭环：检测 → 边车诊断（含历史病例证据）→ 确认 →
  边车执行 → 自检 → 病例入库 → 规则蒸馏，四场景验收通过。
- 边车骨架已可运行：守护环、心跳、Gateway 探针、命令轮询、ack、outbox、
  模板诊断与检索证据、配置快照；修复执行器是 T07 的挂载点。
- 插件已降级为薄转发层；真实钩子注册属于 T04。
- 云端只有 schema v2 和 `/health`，业务 API 属于 T08–T11。
- 控制台、真实采集、真实修复和真实故障接线属于现场任务。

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
  → 边车采集、脱敏、判定指纹
  → 云端检测、建任务
  → 边车拉取诊断指令，检索历史病例，生成人话卡片
  → 手机/控制台让用户确认
  → 边车执行修复并自检
  → repair_result 入库为病例；命中阈值时蒸馏出规则
  → 下次同类故障的卡片更准、置信度更高
```

### 1.3 差异化

| 已有方案 | 主要能力 | 缺口 |
|---|---|---|
| OpenClaw 托管/VPS | 让进程持续运行 | 不了解“行为异常”，普通用户仍不会修 |
| 可观测性面板 | 展示指标与日志 | 面向开发者，没有确认与修复闭环 |
| 自愈脚本 | 自动重启、自动修复 | 缺少用户授权、跨端控制与可解释审计 |
| 本项目 | 独立边车守护 + 人话诊断 + 确认 + 修复自检 + 病例自进化 | 24 小时黑客松 MVP，不追求完整生产化 |

### 1.4 市场背景摘要

产品调研覆盖了 OpenClaw Cloud、Kimi Claw、百度 DuClaw、MyClaw.ai、KiloClaw
等托管形态，以及 ClawMetry、openclaw-observability-plugin、clawlens 等可观测项目。
结论是：基础设施托管和监控面板已有供给，但“面向普通用户、经过确认的修复闭环”
仍是明确空白。完整市场信息见产品调研原始文档。

## 2. 架构

### 2.1 三端一进程

```text
用户机器                                    云端
┌──────────────────────────────┐            ┌────────────────────────┐
│ OpenClaw Gateway  18790      │            │ cloud-server  4100     │
│   └ clawops-agent 插件        │            │  检测 / 任务 / 病例库   │
│        │ 钩子转发（仅本地）    │            │  规则蒸馏 / 审计        │
│        ▼                      │  上行事件   │                        │
│ clawops-sidecar  18791  ──────┼───────────▶│  POST /api/events      │
│   守护环 / 采集 / 脱敏         │  长轮询     │  GET /commands/pending │
│   本地诊断 / 修复 / 自检       │◀───────────│  POST /commands/:id/ack│
│   快照 / outbox               │            └───────────┬────────────┘
└──────────────────────────────┘                        │
                                            控制台 5173 / 手机确认页
```

关键点：**插件只做眼睛，边车才是手和心脏。** Gateway 死掉时插件会随之消失，
边车不会，所以它才能修复“Gateway 起不来”这一类故障。

### 2.2 端口

| 服务 | 端口 |
|---|---|
| cloud-server | 4100 |
| console（Vite） | 5173，代理 `/api` 到 4100 |
| mock-server | 4200 |
| 隔离 OpenClaw 演示 Gateway | 18790 |
| sidecar 本地接收（插件 → 边车） | 18791 |

### 2.3 Monorepo 结构

```text
clawops/
├── package.json
├── packages/contract/          # 三端共享类型、指纹、模板、示例数据
├── apps/
│   ├── agent-plugin/           # 用户端薄插件：钩子转发
│   ├── sidecar/                # 用户端守护进程（新）
│   ├── cloud-server/           # 云端 API 与存储
│   └── console/                # 控制台（T12 待实现）
├── tools/
│   ├── mock-server/            # 契约模拟器（完整新闭环）
│   ├── env/                    # 隔离环境与故障开关
│   └── fixtures/               # 可复现故障测试镜像
├── docs/                       # 主手册、ADR、架构图、海报、演示脚本、原始资料
├── Dockerfile
└── docker-compose.yml
```

### 2.4 为什么是边车

- 修复器不能住在被修复的进程里。场景 2 的 Gateway 已经退出，插件没有机会执行。
- 模型 Key 只进边车，不进插件进程，减少被 hook 数据带出的面。
- 诊断、修复、快照、outbox 都需要独立生命周期和独立状态目录。
- 线程不是进程：`worker_threads` 同样随宿主退出，不能承担守护职责。

## 3. 冻结契约 v2

契约是开工时三线并行的前提。事件类型、命令、状态机、API 路径和卡片字段不得
单方面修改。确需修改时，同时更新契约包、模拟器和所有使用方，并在群里发出 diff。
v2 与 v1 不兼容，v1 的事件类型已全部移除。

### 3.1 上行事件

`POST /api/events`，统一信封：

```json
{
  "instance_id": "demo-01",
  "boot_id": "3f6c2a1e-...",
  "seq": 42,
  "ts": 1764444000,
  "severity": "info | warn | critical",
  "source": "plugin | sidecar",
  "type": "heartbeat | fault | diag_result | repair_result | guardian | usage",
  "payload": {}
}
```

`boot_id` 是边车每次重建状态目录时生成的新代际标识，`seq` 在同一代际内单调
递增并在本地持久化。云端先按 `boot_id` 判断代际：代际变化时重置 `last_seq`，
否则 `seq` 不大于已收到值时丢弃。这样边车重装或状态丢失后不会被误判为重复上报。

各类型 payload：

| type | 字段 |
|---|---|
| `heartbeat` | `gateway_ok`、`plugin_connected`、`channels: {name, ok}[]`、`active_sessions`、`sidecar: {pid, version, uptime_sec, restarts, outbox_depth, last_fault_ts}` |
| `fault` | `signature`（见 3.2）、`evidence: string[]`、`occurrences`、`window_sec`、`attributes` |
| `diag_result` | `task_id`、`card`、`engine: "agent" \| "retrieval" \| "template"`、`evidence`、`elapsed_ms`、`model` |
| `repair_result` | `task_id`、`action`、`ok`、`detail`、`verification`、`elapsed_ms` |
| `guardian` | `stage`、`detail`、`attributes` |
| `usage` | `model`、`input_tokens`、`output_tokens`、`estimated_cost_usd` |

`guardian.stage` 取值为 `started | gateway_down | gateway_recovered | plugin_lost | snapshot_created | gave_up | stopped`。

`verification`：

```json
{
  "ok": true,
  "checks": [{ "name": "Gateway 健康", "ok": true, "detail": "/healthz 返回 200" }],
  "gateway_ok": true,
  "elapsed_ms": 2400
}
```

`ok && verification.ok` 同时成立才算修复成功。

### 3.2 故障指纹

```json
{
  "fingerprint": "channel:feishu:token-expired",
  "kind": "channel | config | gateway_down | skill_loop | subagent",
  "subject": "feishu",
  "detail": "飞书授权 token 已过期"
}
```

`fingerprint` 由 `fingerprintFor(kind, subject, reason)` 生成，格式为
`{kind}:{slug(subject)}:{slug(reason)}`，三端共用同一个函数。`detail` 与
`evidence` 由边车脱敏后才允许出端。

### 3.3 任务状态机

```text
detected → diagnosing → pending_confirm → confirmed → executing → succeeded | failed
pending_confirm → cancelled
```

其他转移一律返回 `409`。`pending_confirm` 超过 30 分钟自动取消。同一实例同一
指纹已有未结束任务时不重复创建。

### 3.4 修复动作

| action | 用户可见名称 | 参数 | 默认对应 kind |
|---|---|---|---|
| `reconnect_channel` | 重新授权并重连渠道 | `{ channel }` | `channel` |
| `rollback_config` | 回滚到最近可用配置并重启 | `{}` | `config`、`gateway_down` |
| `disable_skill` | 禁用异常技能 | `{ skill }` | `skill_loop` |
| `kill_subagent` | 终止卡死的后台任务 | `{ subagent_id }` | `subagent` |

### 3.5 命令通道

边车长轮询 `GET /api/commands/pending?instance_id=`，返回最早待办命令或 `null`：

```json
{
  "kind": "diagnose",
  "command_id": "cmd-1a2b",
  "task_id": "t-9f3c",
  "signature": { "fingerprint": "...", "kind": "channel", "subject": "feishu", "detail": "..." },
  "deadline_ts": 1764444060
}
```

```json
{
  "kind": "repair",
  "command_id": "cmd-4d5e",
  "task_id": "t-9f3c",
  "action": "reconnect_channel",
  "action_params": { "channel": "飞书" },
  "signature": { "...": "..." },
  "deadline_ts": 1764444300
}
```

边车必须先 `POST /api/commands/:taskId/ack`（body 带 `command_id`）再执行。
轮询本身不改变状态，因此命令可重复投递；重复 ack 返回 `409`。
`diagnose` 命令在任务 `diagnosing` 时下发，`repair` 命令在 `executing` 时下发。

### 3.6 诊断卡片与证据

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

`risk` 只允许 `low | medium | high`。前端只渲染卡片，不自行推断原因。

```json
{
  "sample_size": 37,
  "success_rate": 0.9189,
  "case_ids": ["case-1a2b", "case-3c4d"],
  "matched_rule_id": "rule-9f8e",
  "confidence": "high"
}
```

置信度：样本 ≥ 5 且成功率 ≥ 0.8 为 `high`；样本 ≥ 2 为 `medium`；其余 `low`。
`low` 时应使用模板诊断并如实标注 `engine: "template"`。

### 3.7 病例与规则

`CaseRecord` 在每次修复结束（成功或失败）时写入，字段包括 `case_id`、
`signature`、`task_id`、`action`、`engine`、`outcome`、`verification_ok`、
`elapsed_ms`、`created_ts`。

`CaseCoach` 按指纹聚合：

```json
{
  "fingerprint": "channel:feishu:token-expired",
  "sample_size": 37,
  "success_rate": 0.9189,
  "best_action": "reconnect_channel",
  "case_ids": ["..."],
  "updated_ts": 1764444000
}
```

`DetectionRule` 的 `stage` 为 `draft | shadow | active | retired`。蒸馏阈值：

| 条件 | 结果 |
|---|---|
| 同指纹 + 同动作样本 ≥ 3 且成功率 ≥ 0.9 | 生成 `draft` 规则 |
| `draft` 样本 ≥ 5 且成功率 ≥ 0.9 | 晋升 `active` |
| 成功率跌破阈值 | 人工或后续任务降级为 `retired` |

`shadow` 预留给并行对比，本期不实现。每次生成与晋升都写审计。

### 3.8 前端 API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/instances` | 实例、动态在线状态、渠道、边车状态、待确认数 |
| GET | `/api/instances/:id/events?limit=50` | 事件倒序 |
| GET | `/api/tasks?status=` | 任务列表，可过滤，含卡片与证据 |
| GET | `/api/tasks/:id` | 单任务 + 关联审计 + 关联病例 + coach |
| POST | `/api/tasks/:id/confirm` | 仅 `pending_confirm`；写审计后进入执行 |
| POST | `/api/tasks/:id/reject` | 仅 `pending_confirm`；取消并写审计 |
| GET | `/api/audit?instance_id=&limit=100` | 审计倒序 |
| GET | `/api/cases?fingerprint=&kind=&limit=` | 病例列表 |
| GET | `/api/cases/similar?fingerprint=&limit=` | `{coach, rule, cases}`，边车诊断使用 |
| GET | `/api/cases/:id` | 单条病例 |
| GET | `/api/rules?stage=` | 规则列表 |
| GET | `/api/stats` | 病例总量、成功率、规则分布 |

边车专用：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/commands/pending?instance_id=` | 最早待办命令或 `null` |
| POST | `/api/commands/:taskId/ack` | 认领命令，body `{command_id}` |

状态冲突返回 `409`，参数错误 `400`，资源不存在 `404`。

## 4. 云端设计

### 4.1 数据表

```sql
CREATE TABLE instances (
  instance_id TEXT PRIMARY KEY,
  last_heartbeat_ts INTEGER,
  status TEXT NOT NULL DEFAULT 'online',
  channels_json TEXT NOT NULL DEFAULT '[]',
  sidecar_json TEXT,
  boot_id TEXT,
  last_seq INTEGER NOT NULL DEFAULT 0,
  created_ts INTEGER NOT NULL
);
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  instance_id TEXT NOT NULL,
  type TEXT NOT NULL,
  severity TEXT NOT NULL,
  source TEXT NOT NULL,
  seq INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE TABLE tasks (
  task_id TEXT PRIMARY KEY,
  instance_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  signature_json TEXT NOT NULL,
  status TEXT NOT NULL,
  card_json TEXT,
  evidence_json TEXT,
  verification_json TEXT,
  result_detail TEXT,
  created_ts INTEGER NOT NULL,
  updated_ts INTEGER NOT NULL
);
CREATE TABLE cases (
  case_id TEXT PRIMARY KEY,
  instance_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  signature_json TEXT NOT NULL,
  action TEXT NOT NULL,
  outcome TEXT NOT NULL,
  verification_ok INTEGER NOT NULL,
  elapsed_ms INTEGER NOT NULL,
  created_ts INTEGER NOT NULL
);
CREATE TABLE rules (
  rule_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  fingerprint TEXT,
  action TEXT NOT NULL,
  stage TEXT NOT NULL,
  sample_size INTEGER NOT NULL DEFAULT 0,
  success_rate REAL,
  created_ts INTEGER NOT NULL,
  promoted_ts INTEGER,
  note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE audit_logs (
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
`events (instance_id, seq)` 唯一索引用于上行去重。

### 4.2 检测规则

| 规则 | 条件 | 任务 |
|---|---|---|
| R1 渠道异常 | `fault.kind = channel` | `reconnect_channel` |
| R2 配置错误 | `fault.kind = config` | `rollback_config` |
| R3 进程失联 | `fault.kind = gateway_down` | `rollback_config` |
| R4 技能崩溃循环 | `kind = skill_loop` 且 `occurrences ≥ 5`、`window_sec ≤ 120` | `disable_skill` |
| R5 子 agent 卡死 | `kind = subagent` 且 `spawned_sec_ago ≥ 300`、`tokens_since_spawn > 0` | `kill_subagent` |

同一实例同一指纹已有未结束任务时不重复创建。

### 4.3 病例库与自进化

- 修复结束写病例；病例是云端唯一允许长期保留的用户侧数据。
- 诊断时按指纹取 coach 与最近病例，作为 `evidence` 返回给边车。
- 蒸馏规则只是候选，必须经过样本阈值；`active` 规则可被 `retired`。
- 自进化不训练模型，不做无门禁的规则上线。云端永远不接收日志原文与模型 Key。

### 4.4 审计

每个任务至少包含：

```text
detect → diagnose → confirm/reject → execute → result
```

修复成功时追加 `case`（病例入库），规则变化时追加 `rule`。边车生命周期写
`guardian`。AI 诊断额外记录 `ai_usage`，包含模型、token 数和估算金额。

## 5. 边车

### 5.1 进程模型

- 独立进程，由插件首次启动时以 detached 子进程拉起，状态目录
  `~/.clawops/sidecar/`（可用 `CLAWOPS_STATE_DIR` 覆盖）。
- 插件 → 边车走本地 HTTP（默认 `127.0.0.1:18791`），只监听回环地址。
- 边车 → 云端走 HTTP；不可达时写 `outbox.jsonl`，恢复后按序补发。
- 边车不读取用户聊天内容；只采集健康状态、工具调用元数据与脱敏错误摘要。

### 5.2 循环

| 循环 | 默认周期 | 作用 |
|---|---|---|
| 心跳 | 10 秒 | 上报 `heartbeat`，含边车自身状态 |
| Gateway 探针 | 5 秒 | 探 `/healthz`；ok → down 时上报 `guardian` + `fault` |
| 命令轮询 | 2 秒（有活时 250 毫秒） | 取命令、ack、执行、回报 |
| outbox 重放 | 每次上报成功后 | 按序补发失败事件 |

`seq`、`boot_id`、重启次数和 `last_fault_ts` 持久化在 `runtime.json`。
状态目录被删除后 `boot_id` 会重新生成，云端据此重置去重窗口。

### 5.3 诊断

1. 取 `diagnose` 命令并 ack。
2. `GET /api/cases/similar?fingerprint=` 拉取 coach 与 rule。
3. AI 可用时用用户自己的 Key 生成卡片；不可用或输出非法时静默降级模板。
4. 上报 `diag_result`，`engine` 必须如实标注 `agent | retrieval | template`。

当前骨架只实现第 2、4 步与模板卡片；AI 诊断属于 T06。

### 5.4 修复与快照

- 修复前创建配置快照，保留最近 5 份，落在 `~/.clawops/sidecar/snapshots/`。
- 只执行白名单内的四个动作，参数来自被用户确认的卡片。
- 执行后必须自检：Gateway 健康、渠道连通、技能已禁用、子任务已退出。
  自检结果写入 `verification`，`ok` 与 `verification.ok` 同时成立才算成功。
- 修复失败时回报 `ok=false`，必要时用快照回滚并再次自检。

当前骨架只实现快照与自检失败路径；四个 runbook 属于 T07。

### 5.5 脱敏与 outbox

`apps/sidecar/src/redact.ts` 是出端唯一闸门：

- 命中 `sk-*`、`Bearer`、`api_key/token/secret/password` 的值替换为 `[redacted]`。
- Windows 与 POSIX 绝对路径替换为 `[path]`。
- 单行截断到 200 字符，最多 5 条证据。

outbox 为 JSONL，逐行一条事件，按入队顺序重放；重放成功后重写文件。

### 5.6 配置

| 环境变量 | 默认值 |
|---|---|
| `CLAWOPS_CLOUD_URL` | `http://127.0.0.1:4200` |
| `CLAWOPS_SIDECAR_URL` | `http://127.0.0.1:18791` |
| `CLAWOPS_GATEWAY_URL` | `http://127.0.0.1:18790` |
| `CLAWOPS_INSTANCE_ID` | `demo-01` |
| `CLAWOPS_STATE_DIR` | `~/.clawops/sidecar` |
| `CLAWOPS_OPENCLAW_CONFIG` | `~/.openclaw/openclaw.json` |
| `CLAWOPS_HEARTBEAT_MS` | `10000` |
| `CLAWOPS_PROBE_MS` | `5000` |
| `CLAWOPS_POLL_MS` | `2000` |

## 6. 插件

### 6.1 配置

```json5
{
  "plugins": {
    "entries": {
      "clawops-agent": {
        "enabled": true,
        "config": {
          "sidecarUrl": "http://127.0.0.1:18791",
          "instanceId": "demo-01",
          "reportEnabled": true,
          "hookTimeoutMs": 1500
        },
        "hooks": { "allowConversationAccess": true }
      }
    }
  }
}
```

插件不持有 `cloudUrl`，也不持有模型 Key。它把每个钩子事件 `POST` 到
`{sidecarUrl}/hooks/:hook`，超时 1.5 秒后丢弃，永不阻塞 Gateway。

### 6.2 采集

插件负责转发以下钩子，内容只进边车、不出端：

- `plugin_loaded` / `plugin_heartbeat`：证明插件存活，驱动 `plugin_connected`。
- `before_tool_call` / `after_tool_call`：工具名、调用 ID、结果、错误摘要。
- `subagent_spawned` / `subagent_ended`：子任务生命周期与 token 增量。
- `llm_output`：token 用量，用于 `usage` 事件。

钩子的真实注册方式依赖官方插件 API，属于 T04；当前骨架只发送存活事件。

## 7. 控制台与确认页

### 7.1 菜单

```text
🦞 ClawOps
├── 总览          /
├── 任务中心      /tasks
├── 审计日志      /audit
├── 病例库        /cases
└── 实例管理      /instances
```

手机确认页为独立路由 `/confirm/:taskId`，不显示菜单。所有页面每 5 秒轮询。

### 7.2 页面要求

- **总览**：实例状态条、边车状态、当前告警、最近 20 条事件。
- **任务中心**：待确认 / 进行中 / 历史；卡片展示标题、原因、影响、建议、
  风险、动作名称、置信度与历史成功率。
- **病例库**：按指纹聚合的样本量与成功率、规则阶段（draft/active/retired）。
- **审计**：时间、实例、类型、摘要、详情抽屉；AI 记录显示 engine、token、金额。
- **实例管理**：渠道健康、边车版本与重启次数、接入信息、确认页二维码。
- **确认页**：大字号诊断卡片，两个至少 56px 高的按钮，明示“修复会在你的机器上执行”。

## 8. 模拟器与环境包

### 8.1 契约模拟器

模拟器位于 `tools/mock-server`，数据存内存，已实现全部前端 API、命令通道、
病例库、规则蒸馏和四场景状态流转。

```bash
npm run dev:mock
```

演示开关：

```text
POST /demo/play?scenario=1..4
```

模拟器扮演边车一侧：注入故障 → 约 1.2 秒 ack 诊断命令并回卡片（带病例证据）
→ 等待确认 → 约 1.5 秒回修复结果与自检 → 病例入库。同时开关只允许场景 1–4，
重复触发未结束场景返回 `409`。

种子数据包含 37 条飞书渠道历史病例（34 次成功），因此场景 1 的卡片会显示
“参考 37 个历史病例、成功率 91.9%”。

### 8.2 隔离 OpenClaw 环境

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
- 自动挂载并启用本地 `clawops-agent` 插件，配置指向边车 18791。
- 不注册 Windows 计划任务或登录启动项。

边车单独启动：

```bash
CLAWOPS_GATEWAY_URL=http://127.0.0.1:18790 npm run dev:sidecar
```

当前四个故障开关驱动模拟器闭环。真实故障接线依赖 T03–T07 和 T13–T16，
不能在赛前演示中冒充已完成。

### 8.3 异常 OpenClaw 测试镜像

`tools/fixtures/openclaw-test` 提供一个**始终正常启动**的测试实例，故障在部署后
通过脚本注入：

```text
ghcr.io/ly940779256-ux/clawops/openclaw-test:2026.12.1
```

正确复现顺序：

```text
正常容器启动 → 健康检查通过 → 执行 inject → 变坏
→ 测试驱动上报 fault → mock cloud 检测 → 边车诊断动作 → 确认 → 修复结果
```

镜像基于官方 OpenClaw `2026.12.1`，使用构建时生成的 Linux 个人配置种子，不复制
Windows 的会话、插件二进制或绝对路径。每次重启容器都会从干净种子恢复。

- 场景 1：运行时把飞书凭据改坏，Gateway 仍可运行。
- 场景 2：运行时写入非法 JSON 并停止 Gateway，产生真实配置故障。
- 场景 3、4：测试驱动按契约上报确定性故障遥测。
- 正式插件、边车、云端和模拟器均未修改。
- 测试镜像包含私有模型 Key，必须在黑客松后轮换且不得公开。
- 镜像已随契约 v2 重建（驱动发送 `fault` 事件并认领 `diagnose`/`repair` 命令），
  digest `sha256:3632920c5cf57e8044f5230ede8cd715932923e4f9c8d77465fb9ce6d9ad324b`。

### 8.4 Docker 兜底

私有 GHCR 镜像：

```text
ghcr.io/ly940779256-ux/clawops/cloud-server:latest
ghcr.io/ly940779256-ux/clawops/mock-server:latest
```

```bash
gh auth token | docker login ghcr.io -u <github-user> --password-stdin
docker compose pull
docker compose up -d
docker compose down
```

仓库成员也可在本地构建：`docker compose up --build -d`。

边车**不在** Docker 兜底范围内：它必须跑在用户机器上，才能守护用户的 Gateway。

两个镜像已按契约 v2 重新构建并推送（manifest
`sha256:4afc822d4a562c46555472f5551cf1012e495c2ab821c8a06d2fb8f4bc7360da`），
首启建表包含 `cases` 与 `rules`。云端当前只实现 `/health`，完整业务 API 属于
T08–T11。

## 9. 24 小时黑客松执行

### 9.1 MVP

- 边车：守护环、钩子采集、脱敏、本地诊断（含病例证据）、4 条 runbook、自检、outbox。
- 插件：五类钩子真实转发。
- 云端管理平面：接入、存储、5 类检测、状态机、命令通道、审计、病例库、规则蒸馏。
- 用户界面：状态控制台、诊断卡片（含置信度）、确认按钮、审计页、病例库、手机确认页。
- 至少 2 个（目标 4 个）故障场景真实可演示，其中场景 2 必须真实体现“Gateway 死了也能修”。

明确不做：多租户计费、完整 skill 归因、OTel、真实推送、登录权限系统、模型微调。

### 9.2 现场任务

| 编号 | 任务 | 验收 | 工时 | 依赖 |
|---|---|---|---|---|
| T03 | 边车守护与传输 | 心跳、outbox、命令轮询、ack、快照全部可用 | 2h | 骨架 |
| T04 | 插件钩子转发 | 五类钩子按契约到达边车，不阻塞 Gateway | 2h | 环境包 |
| T05 | 边车故障判定 | 钩子数据生成合法指纹，四类故障可上报 | 3h | T03/T04 |
| T06 | 本地 AI 诊断 | 用户 Key 生成卡片；检索证据；AI 失败静默降级 | 3h | T03 |
| T07 | 修复执行器 | 4 条 runbook 可执行、快照回滚、自检通过 | 3h | T03 |
| T08 | 云端接入存储 | 事件去重落库、实例/任务/病例/审计可查 | 3h | 模拟器 |
| T09 | 检测与状态机 | 5 类规则、命令分发、30 分钟超时取消 | 3h | 模拟器 |
| T10 | 病例库与蒸馏 | coach 聚合、draft/active 晋升、`/api/cases` `/api/rules` | 2h | T08/T09 |
| T11 | 前端 API | 契约 3.8 全部接口与 confirm/reject | 2h | 模拟器 |
| T12 | 控制台前端 | 五页闭环、响应式、二维码 | 4h | 模拟器 |
| T13 | 场景 1 渠道掉线 | 全链路真实跑通并录屏 | 1h | T03–T07/T09/T12 |
| T14 | 场景 2 配置与进程 | Gateway 已死，边车仍能回滚并重启 | 1.5h | 同上 |
| T15 | 场景 3 技能循环 | 禁用技能，卡片含技能名与次数 | 1h | 同上 |
| T16 | 场景 4 子 agent | kill 子 agent，卡片含 token 消耗 | 1h | 同上 |
| T17 | 演示物料 | 90/30 秒脚本、海报、架构图、README | 3h | 无 |
| T18 | 兜底与录屏 | 断网完整演示、手机热点确认 | 2h | T12 |

### 9.3 时间线

| 阶段 | 重点 |
|---|---|
| H0–H8 | T03–T11 并行；每小时同步；契约变更发 diff |
| H8–H12 | T13–T16 场景接线与 T18 兜底 |
| H12–H16 | 联调修 bug，功能冻结 |
| H16–H20 | 至少 3 次彩排，含断网版 |
| H20–H24 | 缓冲、修复、提前 30 分钟提交 |

H12 后不加功能。任务超期 50% 立即降级，保 4 个场景中的至少 2 个真实可演示。
场景 2 是边车价值的最强证据，优先级高于场景 3、4。

### 9.4 认领规则

- 现场任务在看板认领；赛前准备项不进入看板。
- 同一时刻每人只持有一个主线任务。
- 卡住超过 30 分钟标红，空闲成员优先支援。
- T12 可拆桌面控制台/手机确认页；T07 可按 runbook 拆成并行任务。
- H12 起联调全员参与。

## 10. 赛前准备验收

| 项目 | 状态 |
|---|---|
| 契约 v2（事件、指纹、命令、状态机、动作、病例、规则） | 完成 |
| 契约模拟器（全部 API、命令通道、病例库、规则蒸馏、4 场景） | 完成并验收 |
| 边车骨架（守护环、心跳、探针、轮询、ack、outbox、快照、模板诊断） | 完成，真实跑通检测与诊断 |
| 插件薄转发层 | 完成，钩子注册待 T04 |
| OpenClaw 隔离环境包 | 完成，18790 可用，配置指向边车 |
| 4 个故障开关 | 完成，驱动模拟器闭环 |
| 5 套诊断模板 | 完成 |
| 90/30 秒演示脚本、海报、架构图、README | 完成并渲染检查 |
| 云端 Docker 兜底 | 完成，两个容器 healthy |
| 测试镜像驱动 | 完成，镜像已重建为契约 v2 |
| 真实 OpenClaw 故障接线 | 不属于赛前准备，现场 T13–T16 |

验收命令：

```powershell
npm run typecheck
npm run dev:mock       # 终端 1
.\tools\env\inject.ps1 1
npm run dev:sidecar    # 可选：验证真实边车链路
.\tools\env\up.ps1     # 终端 2
```

## 11. 演示方法

### 11.1 90 秒故事

1. 龙虾很好用，但普通用户不会修；守护它的是独立边车，不是插件。
2. 注入渠道故障。
3. 云端告警，手机出现人话诊断，附带历史病例成功率。
4. 用户点确认，边车执行并自检，实例恢复绿色。
5. 打开审计，说明每一步都可追溯；这次修复又变成一条病例。

详细逐字稿见 [演示脚本](demo-scripts.md)，视觉材料见 [架构图](architecture.svg)
和 [海报](poster.svg)。

### 11.2 演示前检查

- 模拟器或云端可访问，数据库与进程正常。
- 隔离实例 18790 健康，插件状态 loaded；边车 `/health` 返回 ok。
- 手机和笔记本在同一网络或热点。
- 关闭通知和无关窗口。
- 准备断网录屏。
- 确认 AI 不可用时模板能立即接管，置信度显示为 low。

## 12. 协作与交付

### 12.1 仓库约定

- `main` 始终保持可运行。
- 使用 `task/T03-sidecar-transport` 这类短分支。
- 提交格式：`feat(mock): add reject transition audit`。
- 合并前运行 `npm run typecheck`；涉及模拟器必须跑四场景。
- 一个提交只做一件事，不提交密钥、运行态或个人绝对路径。

完整规则见 [CONTRIBUTING](../CONTRIBUTING.md)。

### 12.2 共享资料

- 原始产品调研：`docs/source/OpenClaw云端运维托管平台_产品构想与调研报告.docx`
- 原始实施方案：`docs/source/云端运维托管平台_24小时黑客松实施方案.docx`
- 原始详细设计：`docs/source/云端运维托管平台_详细设计文档.md`
- 架构决策：`docs/decisions/`
- 契约代码：`packages/contract/src/`
- 模拟器：`tools/mock-server/src/index.ts`
- 边车：`apps/sidecar/src/`
- 环境包：`tools/env/`

远端仓库：<https://github.com/ly940779256-ux/clawops>（私有）。

成员由仓库管理员在 GitHub Settings → Collaborators 中邀请。至少在产品文档公开范围
确定前保持仓库私有。

## 13. 非目标

- 用户注册、登录、多租户与权限系统。
- 真实计费、支付与商业发布。
- WebSocket 服务端实时推送。
- 飞书/微信真实推送故障通知（确认页二维码替代）。
- 完整 skill 级归因算法。
- 模型微调、云端保存日志原文或模型 Key。
- 无门禁的规则自动上线。
- OTel、Prometheus 等完整可观测链路。

任何新增功能先对照本清单。超过 MVP 的想法记录到后续路线，不进入 24 小时范围。
