# ClawOps 项目主手册

> OpenClaw（龙虾）云端运维托管平台
>
> 定位：本地部署，云端运维。边车守护，病例自进化。
>
> 版本：2026-12-04 · 契约 v2 · 赛前准备版
>
> 架构决策见 [ADR 0001](decisions/0001-sidecar-guardian-and-case-library.md)
> 和 [ADR 0002](decisions/0002-use-pi-for-sidecar-agent.md)。
> 本文是团队接手项目时的单一入口。原始输入完整保存在
> [`docs/source`](source/)，用于追溯措辞和评审依据。

---

## 目录

0. [先读这里](#0-先读这里)
1. [产品与用户价值](#1-产品与用户价值)
2. [架构](#2-架构)
3. [契约 v2](#3-契约-v2)
4. [云端设计](#4-云端设计)
5. [边车](#5-边车)
6. [插件](#6-插件)
7. [控制台与确认页](#7-控制台与确认页)
8. [模拟器与环境包](#8-模拟器与环境包)
9. [24 小时黑客松执行](#9-24-小时黑客松执行)
10. [赛前准备验收](#10-赛前准备验收)
11. [演示方法](#11-演示方法)
12. [协作与交付](#12-协作与交付)
13. [非目标](#13-非目标)
14. [附录](#14-附录)

---

## 0. 先读这里

### 0.1 一句话产品

普通用户不会修 OpenClaw。ClawOps 在用户机器上放一个独立守护进程（边车），
在云端发现龙虾的故障，用非技术用户能懂的语言解释原因；用户确认后，修复在边车
里执行并自检，全过程留下可查审计。每次修复都会变成一条病例，让下一次诊断更准。

### 0.2 三条不可违反的边界

1. **实例、日志原文和模型 Key 留在用户端。**
   云端只接收脱敏后的指纹、证据摘要与结果，不调用用户模型，不保存聊天原文。
2. **修复必须先确认。**
   检测、诊断、检索可以自动进行；有副作用的动作必须由用户确认，边车只执行
   被确认的指令。
3. **不修改 OpenClaw 源码。**
   插件与边车通过官方插件钩子、Gateway 协议和文件系统只读观察接入。

任何设计、演示或临时脚本违反其中一条，都按缺陷处理，不按“特殊情况”处理。

### 0.3 当前阶段

赛前工程底座已完成并整体升级到契约 v2；T03–T16 已实现，四类真实故障均已完成
“检测 → 诊断 → 确认 → 修复 → 自检 → 病例”闭环验收；消息、Cron/队列、资源、
升级和依赖五类扩展检测已接入 `notified → recovered` 通知与恢复闭环：

| 部分 | 状态 |
|---|---|
| 共享契约 v2（事件、指纹、命令、状态机、病例、规则） | 完成 |
| 契约模拟器（全部 API、命令通道、病例库、规则蒸馏、四场景） | 完成并验收 |
| 边车（守护环、心跳、探针、轮询、ack、FIFO outbox、快照、渠道探测） | 完成 |
| Pi 本地诊断（真实 DeepSeek 调用 + 模板降级） | 完成 |
| 真实插件钩子（工具、子 agent、模型用量、渠道发送） | 完成，14 个 typed hooks已注册 |
| 云端业务 API（SQLite、状态机、租约、病例、规则、审计） | 完成 |
| 响应式控制台与实例页内联确认 | 完成，桌面/平板/手机实测 |
| 真实故障接线 | 渠道、配置、技能、子 agent 四场景全部完成，见 [验收记录](验收记录-2026-12-04.md) |
| 消息、Cron/队列、资源、升级、依赖五类扩展检测 | 已实现 `notified → recovered` |
| 账号、实例接入与令牌鉴权 | 完成；浏览器会话 Cookie，边车按实例 Bearer 令牌，控制台按用户隔离 |
| 正式发布 v0.2.0（2026-12-05） | 首个正式版本；发布前完成安全审计，见 [审计记录](审计记录-2026-12-05.md) |
| 回归测试与 CI | 后端/单元 63、控制台 19，共 82 个独立测试；真实故障驱动见 `tools/e2e` |

**真实链路已经可演示**：用户登录 → 创建实例并领取一次性令牌 → 本机接入脚本
配置插件 → 边车持令牌上线 → 控制台确认 → 边车修复。模拟器仍用于离线演示与
契约回归，两者不得混为一谈。

### 0.4 快速导航

| 我想… | 看 |
|---|---|
| 知道某个故障是怎么被发现的 | [4.2 故障检测矩阵](#42-故障检测矩阵) |
| 改一个事件字段或接口 | [3. 契约 v2](#3-契约-v2)，改完同步模拟器 |
| 跑起来看效果 | [8.1 模拟器](#81-契约模拟器)、[8.2 隔离环境](#82-隔离-openclaw-环境) |
| 知道边车到底做什么 | [5. 边车](#5-边车) |
| 排查“任务卡住/事件丢失” | [5.10 边车故障排查](#510-边车故障排查)、[14.4 常见问题](#144-常见问题-faq) |
| 现场领任务 | [9.2 任务表](#92-现场任务) |
| 演示前检查 | [11.4 演示前检查](#114-演示前检查) |
| 知道哪些是模拟的 | [4.5 实现状态矩阵](#45-实现状态矩阵) |

---

## 1. 产品与用户价值

### 1.1 典型问题

OpenClaw 的故障往往长这样，括号里是当前设计能否发现：

| 用户看到的现象 | 真实原因 | 能否检测（v2） | 对应 `kind` |
|---|---|---|---|
| 龙虾不回消息了 | 飞书/Telegram 授权过期 | **已实现**（主动探测 + 发送结果） | `channel` |
| 龙虾启动不了 | 配置被改坏 | **已实现**（配置解析 + 快照回滚） | `config` |
| 什么都没了 | Gateway 进程退出了 | **已实现**（边车探针） | `gateway_down` |
| 任务越跑越慢 | 某个 skill 反复失败 | **已实现**（真实工具失败计数） | `skill_loop` |
| 额度莫名其妙没了 | 子 agent 卡死空转 | **已实现**（生命周期 + token 增量） | `subagent` |
| 定时任务没跑 | cron 静默失败 | **已实现**（通知与恢复闭环，不自动补跑） | `automation` |
| 账单突然变高 | Token 与成本突增 | **明确不纳入产品范围** | — |

五类原始故障与五类扩展故障均属于 MVP，检测方案见 4.2.2 与 4.2.7。

### 1.2 产品闭环

```text
① OpenClaw 故障
② 边车采集、脱敏、判定指纹
③ 云端检测、建任务
④ 边车拉取诊断指令，检索历史病例，生成人话卡片
⑤ 控制台让用户确认
⑥ 边车执行修复并自检
⑦ repair_result 入库为病例；命中阈值时蒸馏出规则
⑧ 下次同类故障的卡片更准、置信度更高
```

用户视角只有三步：**它告诉我出了什么事 → 我点确认 → 它修好了并留了记录**。

### 1.3 差异化

| 已有方案 | 主要能力 | 缺口 |
|---|---|---|
| OpenClaw 托管/VPS | 让进程持续运行 | 不了解“行为异常”，普通用户仍不会修 |
| 可观测性面板 | 展示指标与日志 | 面向开发者，没有确认与修复闭环 |
| 自愈脚本 | 自动重启、自动修复 | 缺少用户授权、跨端控制与可解释审计 |
| 本项目 | 独立边车守护 + 人话诊断 + 确认 + 修复自检 + 病例自进化 | 24 小时黑客松 MVP，不追求完整生产化 |

真正的差异点有两个，演示时必须讲出来：

1. **修复器不在被修的进程里。** Gateway 死了，边车还活着，所以场景 2 能修。
2. **每次修复都让系统变聪明。** 病例库与规则蒸馏让第 38 次故障比第 1 次更快更准。

### 1.4 市场背景摘要

产品调研覆盖了 OpenClaw Cloud、Kimi Claw、百度 DuClaw、MyClaw.ai、KiloClaw
等托管形态，以及 ClawMetry、openclaw-observability-plugin、clawlens 等可观测项目。
结论是：基础设施托管和监控面板已有供给，但“面向普通用户、经过确认的修复闭环”
仍是明确空白。完整市场信息见产品调研原始文档。

---

## 2. 架构

### 2.1 全貌

```text
用户机器                                          云端
┌───────────────────────────────────┐             ┌──────────────────────────┐
│ OpenClaw Gateway  :18790          │             │ cloud-server  :4100      │
│   └ clawops-agent 插件             │             │  事件接入 / 检测          │
│        │ 钩子转发（仅本地）          │             │  状态机 / 命令通道        │
│        ▼                           │  上行事件    │  病例库 / 规则蒸馏        │
│ clawops-sidecar  :18791            │ ──────────▶ │  审计 / 查询 API          │
│   守护环 / 采集 / 脱敏              │  命令+ack   │                          │
│   诊断 / 修复 / 自检 / 快照         │ ◀────────── │                          │
└───────────────────────────────────┘             └────────────┬─────────────┘
                                                                │
                                                   响应式控制台 :5173
```

MVP 采用**云端共享**部署：一个 `cloud-server` 与控制台同时服务多个账号，
实例、任务、病例与审计按用户隔离；用户机器上只运行 OpenClaw、插件与边车，
模型 Key 与聊天原文不出本机。

### 2.2 进程、端口与归属

| 进程 | 默认端口 | 跑在哪 | 绑定 | 职责 |
|---|---|---|---|---|
| `cloud-server` | 4100 | 云端/Docker | 所有网卡 | 检测、状态机、病例、审计、API |
| `console` | 5173 | 开发者机器 | 所有网卡 | 全功能响应式控制台 |
| `mock-server` | 4200 | 本地 | 所有网卡 | 契约模拟器，替代云端 |
| OpenClaw Gateway | 18790（环境包） / 18789（测试容器） | 用户机器 | 见环境脚本 | 龙虾本体 |
| `clawops-agent` 插件 | 无 | Gateway 进程内 | — | 钩子转发 |
| `clawops-sidecar` | 18791 | 用户机器 | **仅 127.0.0.1** | 守护、采集、诊断、修复 |

边车只监听回环地址：它接收的是本机插件的钩子，没有鉴权，绝不能暴露到局域网。

### 2.3 Monorepo 结构

```text
clawops/
├── package.json                 npm workspaces 根
├── tsconfig.base.json           strict + noUncheckedIndexedAccess
├── packages/contract/           三端共享：类型、指纹、模板、示例数据
├── apps/
│   ├── agent-plugin/            OpenClaw 插件（薄转发）
│   ├── sidecar/                 守护进程（诊断/修复/快照/outbox）
│   ├── cloud-server/            云端 API 与 SQLite
│   └── console/                 响应式控制台
├── tools/
│   ├── mock-server/             契约模拟器（完整新闭环）
│   ├── onboard/                 普通用户本机接入脚本
│   ├── env/                     隔离 OpenClaw 环境与故障开关
│   └── fixtures/openclaw-test/  可复现故障测试镜像
├── docs/
│   ├── ClawOps-项目主手册.md    本文
│   ├── decisions/               ADR
│   ├── diagnosis-templates.md   诊断模板与置信度
│   ├── demo-scripts.md          演示逐字稿
│   └── architecture.svg         架构图
├── Dockerfile                   云端 + 模拟器两阶段镜像
└── docker-compose.yml           本地兜底编排
```

### 2.4 为什么是边车

1. **修复器不能住在被修的进程里。** 场景 2 的 Gateway 已经退出，插件没有机会执行。
2. **模型 Key 只进边车。** 插件进程被 hook 数据包围，不应该同时持有 Key。
3. **生命周期独立。** 诊断、修复、快照、outbox 都需要在宿主死亡后继续工作。
4. **线程不是进程。** `worker_threads` 同样随宿主退出，不能承担守护职责。

插件首次启动时会检查边车健康，未运行时以 detached 子进程拉起。正式接入使用
`tools/onboard/sidecar-launcher.mjs`，由它通过随包分发的 `tsx` 启动 TypeScript
边车；云端地址、Gateway 地址、实例 ID 与实例令牌都由插件配置传入。崩溃后的
持续看护与单实例锁仍属于后续加固。

### 2.5 信任边界与数据流

| 数据 | 存放位置 | 是否出端 | 说明 |
|---|---|---|---|
| 聊天原文 | 用户机器 | **否** | 边车不读取会话内容 |
| 日志原文 | 用户机器 | **否** | 只抽取脱敏后的摘要行 |
| 模型 Key | 用户机器 | **否** | 只在边车与 OpenClaw 配置中 |
| 完整配置文件 | 用户机器 | **否** | 快照只落本地磁盘 |
| 故障指纹 | 云端 | 是 | `kind:subject:reason`，结构化 |
| 证据摘要 | 云端 | 是 | 最多 5 条，单条 ≤200 字符，已脱敏 |
| 诊断卡片 | 云端 | 是 | 面向用户的人话，不含原文 |
| 修复结果与自检 | 云端 | 是 | 结构化字段 |
| token 用量 | 云端 | 是 | 模型名、输入/输出计数、估算金额 |
| 病例与规则 | 云端 | 是 | 上述数据的聚合 |

脱敏是出端的唯一闸门，实现在 `apps/sidecar/src/redact.ts`，规则见 5.6。

### 2.6 一次故障的完整时序

```text
边车                     云端                          用户
 │                        │                             │
 │── heartbeat ──────────▶│                             │
 │── fault(signature) ───▶│ detect → task=diagnosing    │
 │◀────── diagnose 命令 ──│                             │
 │── ack ────────────────▶│                             │
 │◀── GET /cases/similar ─│（边车发起，取历史病例）        │
 │── diag_result ────────▶│ diagnosing → pending_confirm│
 │                        │──── 卡片（控制台/手机）─────▶│
 │                        │◀─────────── confirm ────────│
 │                        │ executing → repair 命令      │
 │◀────── repair 命令 ────│                             │
 │── ack ────────────────▶│                             │
 │  [快照 → 执行 → 自检]    │                             │
 │── repair_result ──────▶│ succeeded/failed            │
 │                        │ 写病例 → 蒸馏规则 → 审计      │
```

---

## 3. 契约 v2

契约是开工时三线并行的前提。事件类型、命令、状态机、API 路径和卡片字段不得
单方面修改。确需修改时，同时更新契约包、模拟器和所有使用方，并在群里发出 diff。
v2 与 v1 不兼容，v1 的事件类型已全部移除。

代码位置：`packages/contract/src/`，`npm run typecheck` 是三端共同的最低门槛。

### 3.1 事件信封

`POST /api/events`

```json
{
  "instance_id": "demo-01",
  "boot_id": "f93263e9-3a04-4240-8186-e3ac7082cb0e",
  "seq": 42,
  "ts": 1764444000,
  "severity": "warn",
  "source": "sidecar",
  "type": "fault",
  "payload": {}
}
```

| 字段 | 类型 | 规则 |
|---|---|---|
| `instance_id` | string | 非空；实例唯一标识 |
| `boot_id` | string | 非空；边车每次重建状态目录时生成的新代际 |
| `seq` | number | 同一 `boot_id` 内单调递增，边车持久化 |
| `ts` | number | Unix 秒 |
| `severity` | string | `info \| warn \| critical` |
| `source` | string | `plugin \| sidecar` |
| `type` | string | 七类之一，见 3.2 |
| `payload` | object | 非数组 |

**去重与代际。** 云端按 `(instance_id, boot_id)` 判断代际：`boot_id` 变化时重置
`last_seq`；同一代际内 `seq <= last_seq` 的事件丢弃，但接口仍返回 `200`
（`task_id` 为 `null`），便于边车安全重试。这样边车重装或状态丢失后不会被误判为
重复上报，也不会撞 `(instance_id, seq)` 唯一约束。

**校验失败**返回 `400 {"error": "..."}`，错误信息指出第一个不合法字段。
`fault` 事件缺少合法 `signature` 也按 400 处理。

### 3.2 七类事件

#### heartbeat（边车，每 10 秒）

```json
{
  "gateway_ok": true,
  "plugin_connected": true,
  "channels": [{ "name": "飞书", "ok": true }],
  "active_sessions": 1,
  "sidecar": {
    "pid": 24000,
    "version": "0.2.0",
    "uptime_sec": 3600,
    "restarts": 1,
    "outbox_depth": 0,
    "last_fault_ts": 1764443000
  }
}
```

边车据此刷新实例在线状态与边车快照；`gateway_ok=false` 时实例判为 `critical`。
`channels` 在 T04/T05 接入真实渠道状态前为空数组。

#### fault（边车或测试驱动）

```json
{
  "signature": {
    "fingerprint": "channel:feishu:token-expired",
    "kind": "channel",
    "subject": "feishu",
    "detail": "飞书授权 token 已过期"
  },
  "evidence": ["飞书 webhook 返回 401", "最近一次成功收发在 2 小时前"],
  "occurrences": 3,
  "window_sec": 60,
  "attributes": { "channel": "飞书" }
}
```

- `signature` 是故障的统一表达，见 3.3。
- `evidence` 必须已脱敏，≤5 条。
- `occurrences` / `window_sec` 给云端阈值判断用。
- `attributes` 是白名单抽取的结构化补充（渠道名、工具名、token 数等）。

#### recovery（边车）

```json
{
  "fingerprint": "message_delivery:m-1:dispatch-timeout",
  "detail": "回复已完成投递",
  "attributes": { "message_id": "m-1" }
}
```

仅通知任务收到同指纹恢复事件后从 `notified` 进入 `recovered`；诊断尚未结束时
收到恢复事件也会关闭任务。恢复事件不生成修复病例。

#### diag_result（边车）

```json
{
  "task_id": "t-9f3c",
  "card": {
    "title": "你的飞书渠道掉线了",
    "reason": "授权 token 过期",
    "impact": "飞书消息无法收发",
    "suggestion": "重新授权即可恢复",
    "risk": "low",
    "action": "reconnect_channel",
    "action_params": { "channel": "飞书" }
  },
  "engine": "retrieval",
  "evidence": {
    "sample_size": 37,
    "success_rate": 0.9189,
    "case_ids": ["case-1a2b", "case-3c4d"],
    "matched_rule_id": "rule-9f8e",
    "confidence": "high"
  },
  "elapsed_ms": 1180,
  "model": {
    "model": "deepseek-flash",
    "input_tokens": 820,
    "output_tokens": 160,
    "estimated_cost_usd": 0.0003
  }
}
```

`engine` 取 `agent | retrieval | template`，必须如实标注；`model` 在模板路径下为
`null`。云端只接受任务处于 `diagnosing` 时的结果。

#### repair_result（边车）

```json
{
  "task_id": "t-9f3c",
  "action": "reconnect_channel",
  "ok": true,
  "detail": "飞书渠道重新授权并重连成功",
  "verification": {
    "ok": true,
    "checks": [
      { "name": "渠道连通性", "ok": true, "detail": "webhook 返回 200" },
      { "name": "收发自检", "ok": true, "detail": "测试消息已送达" }
    ],
    "gateway_ok": true,
    "elapsed_ms": 2400
  },
  "elapsed_ms": 2400
}
```

判定规则：**`ok && verification.ok` 同时成立才算成功**，否则任务 `failed`。

#### guardian（边车）

```json
{
  "stage": "gateway_down",
  "detail": "fetch failed",
  "attributes": {}
}
```

`stage` 取值：`started | gateway_down | gateway_recovered | plugin_lost |
snapshot_created | gave_up | stopped`。守护事件只写审计，不直接建任务。

#### usage（边车）

```json
{
  "model": "deepseek-chat",
  "input_tokens": 820,
  "output_tokens": 160,
  "estimated_cost_usd": 0.0003
}
```

用于持续记录模型用量与估算成本，仅供审计展示；不进行 Token 或成本突增检测。

### 3.3 故障指纹

指纹是病例库的主键维度，三端共用 `fingerprintFor(kind, subject, reason)`：

```text
{kind}:{slug(subject)}:{slug(reason)}
```

`slug` 规则：去首尾空格 → 转小写 → 非字母/数字替换为 `-` → 去首尾 `-` →
截断 40 字符 → 空值回落 `unknown`。

| kind | subject 示例 | reason 示例 | 指纹 |
|---|---|---|---|
| `channel` | `feishu` | `token expired` | `channel:feishu:token-expired` |
| `config` | `openclaw.json` | `invalid json` | `config:openclaw-json:invalid-json` |
| `gateway_down` | `gateway` | `process exit` | `gateway_down:gateway:process-exit` |
| `skill_loop` | `daily-report` | `exec failed` | `skill_loop:daily-report:exec-failed` |
| `subagent` | `sub-demo-stuck` | `idle tokens` | `subagent:sub-demo-stuck:idle-tokens` |

`subject` 用稳定标识（`feishu`），不要用展示名（`飞书`）；展示名放
`attributes.channel` 或卡片参数里。否则改名会让历史病例失配。

### 3.4 任务状态机

```text
detected → diagnosing → pending_confirm → confirmed → executing → succeeded | failed
pending_confirm → cancelled
diagnosing → notified → recovered
diagnosing → recovered
```

| 状态 | 含义 | 谁推进 |
|---|---|---|
| `detected` | 云端检测到故障并建任务 | 云端（瞬时，立即进 `diagnosing`） |
| `diagnosing` | 已下发诊断命令 | 边车回 `diag_result`；租约耗尽转 `failed` |
| `pending_confirm` | 卡片已出，等用户 | 用户 confirm / reject |
| `confirmed` | 用户已确认（瞬时） | 云端（立即进 `executing`） |
| `executing` | 修复命令已可领取 | 边车回 `repair_result`；租约耗尽转 `failed` |
| `notified` | 仅通知诊断已发布，持续保留活动告警 | 同指纹 `recovery` 转 `recovered` |
| `succeeded` | 修复且自检通过 | 终态 |
| `recovered` | 扩展异常已观察到真实恢复信号 | 终态 |
| `failed` | 执行失败或自检未过 | 终态 |
| `cancelled` | 用户拒绝或 30 分钟超时 | 终态 |

规则：

- 非法转移一律 `409`。
- `pending_confirm` 超过 30 分钟自动取消，写 `reject` 审计。
- 诊断或修复命令超过租约会重投；最多 3 次，耗尽转 `failed` 并写 `result` 审计。
- 同一实例、同一指纹已有未结束任务时不重复创建（不是报错，是直接丢弃）。
- 任务记录里保存 `signature`、`evidence`、`verification`，前端只渲染。

### 3.5 修复动作

| action | 用户可见名称 | 参数 | 默认对应 kind | 风险 |
|---|---|---|---|---|
| `reconnect_channel` | 重新授权并重连渠道 | `{ channel }` | `channel` | low |
| `rollback_config` | 回滚到最近可用配置并重启 | `{}` | `config`、`gateway_down` | medium |
| `disable_skill` | 禁用异常技能 | `{ skill }` | `skill_loop` | medium |
| `kill_subagent` | 终止卡死的后台任务 | `{ subagent_id }` | `subagent` | high |
| `notify_only` | 仅通知，不执行修复 | `{}` | 五类扩展故障 | low |

映射常量在 `ACTION_FOR_KIND`（`packages/contract/src/tasks.ts`）。
边车只执行四个有副作用的修复动作，参数必须来自被用户确认的卡片；`notify_only`
只用于诊断卡，不进入修复命令通道。

### 3.6 命令通道

边车按“先诊断后修复”的顺序轮询 `GET /api/commands/pending?instance_id=`，
接口立即返回最早待办命令或 `null`。这是短轮询，不是服务端挂起的长连接。

诊断命令：

```json
{
  "kind": "diagnose",
  "command_id": "cmd-1a2b",
  "task_id": "t-9f3c",
  "signature": { "fingerprint": "...", "kind": "channel", "subject": "feishu", "detail": "..." },
  "deadline_ts": 1764444060
}
```

修复命令：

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

**生命周期**：

1. 首次下发时生成 `command_id` 和租约截止时间；同一租约内重复轮询返回同一个
   `command_id`，不会无限生成新 ID。
2. 边车必须 `POST /api/commands/:taskId/ack`，body 同时带 `command_id` 和
   `instance_id`。实例不匹配返回 `400`。
3. ack 成功后才允许执行；重复 ack、ID 不匹配、租约过期都返回 `409`。
4. 诊断租约 60 秒，修复租约 300 秒。到期未收到结果时按原 `command_id` 重投，
   并写 `redrive` 审计。
5. 每种命令最多尝试 3 次。耗尽后任务进入 `failed`，写 `result` 审计；
   不把未执行的命令伪装成修复病例。

诊断命令只在任务 `diagnosing` 时出现；修复命令只在 `executing` 时出现。
修复命令 ack 时写 `execute` 审计。`deadline_ts` 是租约到期的 Unix 秒，
模拟器可用 `CLAWOPS_DIAGNOSE_LEASE_SEC`、`CLAWOPS_REPAIR_LEASE_SEC` 和
`CLAWOPS_MAX_COMMAND_ATTEMPTS` 缩短验收时间。

### 3.7 诊断卡片与证据

卡片字段固定，前端只渲染不推断：

| 字段 | 类型 | 说明 |
|---|---|---|
| `title` | string | 一句话说发生了什么 |
| `reason` | string | 非技术原因 |
| `impact` | string | 对用户的影响 |
| `suggestion` | string | 建议怎么做 |
| `risk` | `low \| medium \| high` | 风险等级 |
| `action` | RepairAction | 修复动作 |
| `action_params` | object | 动作参数 |

证据字段：

| 字段 | 说明 |
|---|---|
| `sample_size` | 同指纹历史病例数 |
| `success_rate` | 历史成功率，无样本为 `null` |
| `case_ids` | 最近 5 条病例 id |
| `matched_rule_id` | 命中的 `active` 规则，无则 `null` |
| `confidence` | 见下表 |

| 条件 | confidence | 典型 engine |
|---|---|---|
| 样本 ≥ 5 且成功率 ≥ 0.8 | `high` | `retrieval` / `agent` |
| 样本 ≥ 2 | `medium` | `retrieval` |
| 其余 | `low` | `template` |

### 3.8 病例与规则

**病例**（每次修复结束写入，成功失败都写）：

```json
{
  "case_id": "case-1a2b",
  "signature": { "..." : "..." },
  "instance_id": "demo-01",
  "task_id": "t-9f3c",
  "card_title": "你的飞书渠道掉线了",
  "action": "reconnect_channel",
  "action_params": { "channel": "飞书" },
  "engine": "retrieval",
  "outcome": "succeeded",
  "verification_ok": true,
  "elapsed_ms": 2400,
  "created_ts": 1764444010
}
```

**聚合**（`CaseCoach`，按指纹）：

```json
{
  "fingerprint": "channel:feishu:token-expired",
  "sample_size": 37,
  "success_rate": 0.9189,
  "best_action": "reconnect_channel",
  "case_ids": ["..."],
  "updated_ts": 1764444010
}
```

**规则**（`DetectionRule`）：

```json
{
  "rule_id": "rule-9f8e",
  "kind": "channel",
  "fingerprint": "channel:feishu:token-expired",
  "action": "reconnect_channel",
  "stage": "active",
  "sample_size": 37,
  "success_rate": 0.9189,
  "created_ts": 1764357600,
  "promoted_ts": 1764400800,
  "note": "由 3 个同类病例自动总结"
}
```

阶段：`draft → shadow → active → retired`。晋升阈值（`RULE_PROMOTION`）：

| 条件 | 结果 |
|---|---|
| 同指纹 + 同动作样本 ≥ 3 且成功率 ≥ 0.9 | 生成 `draft` |
| `draft` 样本 ≥ 5 且成功率 ≥ 0.9 | 晋升 `active` |
| 成功率跌破阈值 | 降级 `retired`（T10 实现） |

`shadow` 预留给并行对比，本期不实现。每次生成与晋升都写 `rule` 审计。

### 3.9 前端 API

浏览器管理接口要求 `clawops_session` HttpOnly 会话 Cookie；边车事件、命令轮询、
ack 与病例检索要求实例 Bearer 令牌。账号 API 为 `/api/auth/signup`、`/login`、
`/logout`、`/me`，接入 API 为 `/api/onboarding/instances` 和 `/api/instances/:id/token`。公开的
`GET /install.ps1` 返回引导安装脚本；`GET /api/agent/connector.tar.gz` 要求实例
Bearer 令牌并下发版本匹配的接入包。错误码增加 `401` 未认证；其余为 `400` 参数错误、
`404` 资源不存在、`409` 状态冲突。用户只能读取和确认自己实例产生的数据。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/instances` | 实例列表：在线状态、渠道、边车快照、待确认数 |
| GET | `/api/instances/:id/events?limit=50` | 事件倒序，`limit` 1–500 |
| GET | `/api/tasks?status=` | 任务列表，按创建时间倒序 |
| GET | `/api/tasks/:id` | 单任务 + `audits` + `cases` + `coach` |
| POST | `/api/tasks/:id/confirm` | 仅 `pending_confirm`，写审计后进 `executing` |
| POST | `/api/tasks/:id/reject` | 仅 `pending_confirm`，取消并写审计 |
| GET | `/api/audit?instance_id=&limit=100` | 审计倒序 |
| GET | `/api/cases?fingerprint=&kind=&limit=50` | 病例列表 |
| GET | `/api/cases/similar?fingerprint=&limit=5` | `{coach, rule, cases}` |
| GET | `/api/cases/:id` | 单条病例 |
| GET | `/api/rules?stage=` | 规则列表，按晋升时间倒序 |
| GET | `/api/stats` | 病例总量、成功率、规则分布、任务/故障计数 |
| GET | `/api/commands/pending?instance_id=` | 边车专用，命令或 `null` |
| POST | `/api/commands/:taskId/ack` | 边车专用，body `{command_id, instance_id}` |

`/api/tasks/:id` 响应示例（截断）：

```json
{
  "task_id": "t-9f3c",
  "instance_id": "demo-01",
  "signature": { "...": "..." },
  "status": "pending_confirm",
  "card": { "...": "..." },
  "evidence": { "...": "..." },
  "audits": [{ "kind": "diagnose", "summary": "边车完成诊断：…", "ts": 1764444000 }],
  "cases": [],
  "coach": { "sample_size": 37, "success_rate": 0.9189, "best_action": "reconnect_channel" }
}
```

### 3.10 幂等与错误约定

| 场景 | 行为 |
|---|---|
| 重复上报同一 `(boot_id, seq)` | `200`，`task_id: null`，事件不入库 |
| 同一指纹已有活动任务 | `200`，`task_id: null` |
| 重复 ack 同一任务 | `409 command already acknowledged` |
| ack 时状态不符 | `409 task is not waiting for the sidecar` |
| `command_id` 与当前命令不匹配 | `409 command_id mismatch` |
| ack 时实例不属于任务 | `400 instance does not own this task` |
| 结果事件实例不属于任务 | `400 event instance does not own this task` |
| 结果动作与确认卡片不一致 | `400 repair action does not match the confirmed card` |
| ack 时租约已过期 | `409 command lease expired` |
| confirm/reject 非 `pending_confirm` | `409` |
| 演示场景已有活动任务 | `409 scenario already has an active task` |

---

## 4. 云端设计

### 4.1 数据表

`apps/cloud-server/src/migrate.ts`，SQLite（WAL），当前 schema 版本为 `3`。
密码使用随机 salt + `scrypt` 哈希；会话和实例令牌只保存 SHA-256 哈希。
实例通过 `user_id` 归属账号，控制台查询与任务确认都校验该归属。

```sql
CREATE TABLE users (
  user_id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  created_ts INTEGER NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  created_ts INTEGER NOT NULL,
  expires_ts INTEGER NOT NULL
);

CREATE TABLE instances (
  instance_id TEXT PRIMARY KEY,
  last_heartbeat_ts INTEGER,
  status TEXT NOT NULL DEFAULT 'online',
  channels_json TEXT NOT NULL DEFAULT '[]',
  sidecar_json TEXT,
  boot_id TEXT,
  last_seq INTEGER NOT NULL DEFAULT 0,
  created_ts INTEGER NOT NULL,
  user_id TEXT,
  display_name TEXT NOT NULL DEFAULT '',
  token_hash TEXT,
  token_rotated_ts INTEGER
);

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  instance_id TEXT NOT NULL,
  boot_id TEXT NOT NULL,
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
  fingerprint TEXT NOT NULL DEFAULT '',
  signature_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL,
  card_json TEXT,
  evidence_json TEXT,
  engine TEXT,
  verification_json TEXT,
  result_detail TEXT,
  diagnose_dispatched INTEGER NOT NULL DEFAULT 0,
  repair_dispatched INTEGER NOT NULL DEFAULT 0,
  diagnose_deadline_ts INTEGER,
  repair_deadline_ts INTEGER,
  diagnose_attempts INTEGER NOT NULL DEFAULT 0,
  repair_attempts INTEGER NOT NULL DEFAULT 0,
  diagnose_command_id TEXT,
  repair_command_id TEXT,
  created_ts INTEGER NOT NULL,
  updated_ts INTEGER NOT NULL
);

CREATE TABLE cases (
  case_id TEXT PRIMARY KEY,
  instance_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  signature_json TEXT NOT NULL,
  card_title TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  action_params_json TEXT NOT NULL DEFAULT '{}',
  engine TEXT NOT NULL DEFAULT 'template',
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

索引：

```sql
CREATE UNIQUE INDEX idx_events_instance_boot_seq ON events (instance_id, boot_id, seq);
CREATE UNIQUE INDEX idx_users_username ON users (username COLLATE NOCASE);
CREATE INDEX idx_sessions_user ON sessions (user_id);
CREATE INDEX idx_instances_user ON instances (user_id);
CREATE INDEX idx_tasks_status ON tasks (status);
CREATE INDEX idx_cases_fingerprint ON cases (fingerprint, created_ts);
CREATE INDEX idx_audit_task ON audit_logs (task_id, id);
```

注意：事件唯一索引必须带 `boot_id`。只按 `(instance_id, seq)` 会在边车换代后
撞唯一约束——这是 v2 验收时抓到的真实缺陷。

`apps/cloud-server/src/migrate.ts` 在事务中创建缺失表、补充旧列、清理旧事件重复键、
重建索引并设置 `user_version=2`，可以重复执行。不要只依赖
`CREATE TABLE IF NOT EXISTS` 来升级旧数据卷。迁移前建议备份 `clawops.sqlite`；
不需要保留旧演示数据时，也可以 `docker compose down -v` 后重建。

### 4.2 故障检测矩阵

#### 4.2.1 三路信号源

| 来源 | 机制 | 周期 | 负责方 | 能发现 |
|---|---|---|---|---|
| 主动探针 | `GET {gatewayUrl}/healthz`，2 秒超时 | 每 5 秒 | 边车 `guardian.ts:13` | 进程退出、端口不通、启动卡死 |
| 钩子遥测 | 插件把工具/子任务/模型事件转发到边车 | 事件驱动 | 插件 + 边车（T04/T05） | 技能循环、子 agent 卡死、渠道异常；模型用量仅记录审计 |
| 心跳缺失 | 查 `last_heartbeat_ts` | 查询时计算 | 云端（模拟器 `index.ts:163`） | 实例整体失联 |

边车负责“看见”，云端负责“定性 + 建任务”。边车在故障现场，云端有跨实例视角。

#### 4.2.2 五类故障的检测条件

| kind | 信号 | 触发条件 | 关键证据 | 动作 | 误报控制 | 实现状态 |
|---|---|---|---|---|---|---|
| `channel` | 渠道主动探测 + 出站发送结果 | `channels status --probe` 失败，或收到 `message_sent success=false` | 渠道名、probe 错误、发送错误 | `reconnect_channel` | 同指纹活动任务去重 + 60 秒窗口 | **已实现**，真实飞书验收 |
| `config` | 配置文件 JSON 解析 | 配置读取失败即成立 | 解析错误、配置路径 | `rollback_config` | 只在错误指纹变化时上报 | **已实现**，真实配置损坏验收 |
| `gateway_down` | 边车探针 | `/healthz` 非 2xx 或超时；首次失败或 ok→down 翻转 | 探针返回码/错误 | `rollback_config` | 只在状态翻转时上报，不重复刷 | **已实现**，端到端验收 |
| `skill_loop` | 工具失败计数 | 120 秒内同 skill+tool 失败 ≥5 次 | 技能名、工具名、次数、窗口 | `disable_skill` | 双阈值（次数 + 窗口） | **已实现**，真实工具失败验收 |
| `subagent` | 子任务生命周期 + token 增量 | 运行 ≥300 秒且 token 仍增长 | 子任务 id、时长、token | `kill_subagent` | 双条件（时长 + 消耗） | **已实现**，真实子 agent 验收 |

检测阈值在模拟器的 `detectFault()` 与真实云端的 `CloudStore.detect()` 中保持一致；
边车在钩子端做同样的窗口与 token 判定。可重复的故障驱动见 `tools/e2e`。

#### 4.2.3 在线状态与心跳缺失

- 心跳每 10 秒一次；`last_heartbeat_ts` 为空或超过 30 秒 → 查询时动态判
  `offline`，不回写数据库。
- `offline` 不建修复任务：进程都没了，修复也无从下发。
- 实例状态还会被故障严重度直接置位：`channel`/`skill_loop` → `warn`，
  `config`/`subagent`/`gateway_down` → `critical`。
- 健康心跳只负责更新在线状态、渠道与边车快照，**不能清除未结束或已失败的故障告警**。
  有活动任务时取活动故障的最高严重度；修复成功后才允许回到 `online`。
- 边车通过 `channels status --probe` 主动采集渠道健康；心跳只携带已解析的状态，
  空 `channels` 表示“未知”，不会覆盖已知渠道。

#### 4.2.4 检测算法（与模拟器一致）

```text
on event:
  if boot_id != instance.boot_id: reset last_seq
  if seq <= last_seq: drop (200, task_id=null)
  persist event; update instance from heartbeat/guardian

  if type == fault:
    instance.status = severityOf(kind)
    if kind == channel: mark that channel unhealthy
    if activeTask(instance, fingerprint): drop
    if not detect(kind, payload): drop      # 阈值判断
    create task(status=diagnosing, signature)
    audit(detect)

detect(kind, payload):
  channel | config | gateway_down → true
  skill_loop → occurrences >= 5 and window_sec <= 120
  subagent   → spawned_sec_ago >= 300 and tokens_since_spawn > 0
```

#### 4.2.5 去重、代际与超时

| 机制 | 键 | 效果 |
|---|---|---|
| 事件去重 | `(instance_id, boot_id, seq)` | 重复上报被丢弃，接口仍 200 |
| 代际重置 | `boot_id` 变化 | `last_seq` 归零，允许新代际从 1 开始 |
| 任务去重 | `(instance_id, fingerprint)` + 活动状态 | 同类故障只保留一个未结束任务 |
| 待确认超时 | `pending_confirm` 30 分钟 | 自动 `cancelled` + `reject` 审计 |
| 命令租约 | 诊断 60 秒、修复 300 秒，最多 3 次 | 到期按原 `command_id` 重投，耗尽转 `failed` |
| 离线判定 | `last_heartbeat_ts` > 30 秒 | 状态判 `offline`，不建任务 |

#### 4.2.6 当前检测能力边界

必须承认的边界，评审被问到时要直说：

1. **配置漂移**仍检测不了：快照在存，但没有 diff 与比对。
2. 扩展检测依赖官方钩子、健康快照和只读 CLI；宿主缺少某项能力时记为未知，
   不能把“没有数据”判成健康或故障。
3. 五类扩展场景只提供 `notified → recovered` 通知闭环，不自动补发、补跑、清理、
   升级或修改 Provider；有副作用的处置仍需单独确认。
4. 主动消息测试不向真实联系人发送；只有专用测试会话才允许端到端发消息验证。
5. T23 的断网与手机热点验收不能由单元测试或模拟器代替。
6. Token 与成本突增检测、告警和自动修复明确不纳入产品范围。

#### 4.2.7 扩展场景与检测方案

以下五类已纳入 MVP，**当前已实现检测、通知与恢复闭环**。
检测只使用结构化元数据、脱敏错误和本机只读指标；超时、次数与资源阈值均可配置，
不能使用单一固定阈值适配所有实例。扩展仍须遵守数据不出端、修复先确认、不修改
OpenClaw 源码三条边界。新故障诊断后进入 `notified`，同指纹恢复事件到达后进入
`recovered`；不生成修复命令，不写修复病例。

**消息无回复与渠道“假健康”**

数据源：[`message_received`、`model_call_started` / `model_call_ended`、
`message_sending`、`message_sent`、`agent_end`、`run_stopped`](https://docs.openclaw.ai/plugins/hooks/reference)，
只提取 `messageId`、`runId`、`sessionKey`、时间戳、调用/投递结果和脱敏错误，不提取正文。
[`openclaw health --json`](https://docs.openclaw.ai/cli/health) 提供投递队列告警，
[`openclaw channels status --probe`](https://docs.openclaw.ai/cli/channels) 提供账号级实时探测。

| 判定 | 条件 | 结果 |
|---|---|---|
| 接收后未调度 | 定向消息要求回复，超过接收宽限期仍无 `model_call_started`，且无已处理或有意抑制结果 | 上报消息身份、接收时间和最后停留阶段，不读取正文 |
| 模型调用失败 | 终态 `model_call_ended` 为失败，后续没有成功回退，且 `agent_end` 未形成有效回复 | 上报 provider/model、脱敏错误和重试次数 |
| 回复未进入发送 | `agent_end` 成功且应当回复，超过交付宽限期仍无 `message_sending` / `message_sent` | 判为生成到投递链路断裂，不归咎于模型 |
| 发送失败 | `message_sent` 返回失败 | 上报渠道、消息 ID 和脱敏后的投递错误 |
| 发送结果未知 | 已进入 `message_sending`，超过渠道确认时限仍无 `message_sent` | 记为“结果未知”，不能直接判为消息丢失 |
| 渠道“假健康” | 记录状态为运行中，但连续 2 次账号探测失败，或投递队列未解决告警的最老年龄超过阈值 | 区分渠道连接异常与队列阻塞 |

- 有意静默、策略取消、`deliverySuppressionReason`、用户 `run_stopped`、无需回复的群消息
  均不报警；缺少关联 ID 时记为未知，不按文本相似度拼接生命周期。
- 默认使用账号探测，不向真实联系人发测试消息；确需端到端测试时只能使用专用测试会话。
- 首期只诊断和通知，不自动补发，避免重复交付。

**配置漂移**

数据源：边车配置快照、结构化 diff、配置解析结果与 Gateway / 渠道健康。按快照记录
`snapshot_id`、`created_ts`、`config_hash`、`changed_fields` 与 `health_status`。

| 判定 | 条件 | 结果 |
|---|---|---|
| 配置变化 | `config_hash` 与上一快照不同 | 记录结构化 diff，不直接告警或回滚 |
| 异常漂移 | 配置变化后解析失败，或 Gateway / 渠道健康异常 | 展示变更字段与健康证据 |
| 配置回滚 | 用户选择 last-known-good 并确认 | 恢复快照，再验证配置解析与 Gateway 健康 |

- 只有配置解析且 Gateway 健康检查通过的快照才能成为 last-known-good。
- 只有 ClawOps 已确认的配置变更才能标记为已确认，其余变更一律记为未归因，不猜测是用户
  还是 agent 修改。
- 结构化 diff 只上传字段路径与脱敏后的值；密钥、token、密码等字段只记录“已变更”，不上传
  原值或新值。

**Cron、提醒与队列静默失败**

数据源：`cron_reconciled` / `cron_changed` + `cron runs` 执行历史。调度状态以
`cron_reconciled` 捕获的调度器为准，执行记录以 `cron runs` 为准；`cron_changed`
只作为重读提示，不当作有序增量日志。只采集 `job_id`、`enabled`、
`state.nextRunAtMs`、`state.lastRunStatus`、脱敏后的 `state.lastError`、
`deliveryStatus`、`deliverySuppressionReason` 和最近一次 `started` / `finished` 时间。

| 判定 | 条件 | 结果 |
|---|---|---|
| 执行失败 | 收到 `finished`，且 `state.lastRunStatus = "error"` | 上报脱敏后的 `state.lastError` |
| 漏跑 | `enabled = true`，超过 `state.nextRunAtMs` 与宽限期，仍无该时间点的 `started` / `finished` | 上报任务身份、预定时间与宽限期 |
| 提醒或结果未交付 | `deliveryStatus = "not-delivered"` | 单独判为投递失败，不算漏跑 |
| 自动化队列阻塞 | 持续出现 `cron: queue drain delayed` | 上报调度队列阶段、持续时间和脱敏存储错误 |
| 实例投递队列阻塞 | 健康快照存在未解决的投递队列告警且最老年龄超过阈值 | 只判实例/渠道队列风险，不算具体 job 漏跑 |

- Gateway 停止时 cron 状态记为未知，不报漏跑；禁用任务不报警。
- 机器休眠恢复后先经过宽限期再判定，避免把延迟唤醒误报为漏跑。
- `deliverySuppressionReason` 表示有意抑制时，不误报为投递失败。
- 首期只诊断和通知，不自动补跑或重新入队；后续任何补执行都必须经过用户确认。

**资源耗尽与性能退化**

数据源：边车本机只读采集 Gateway PID、RSS、状态卷剩余空间、SQLite WAL 文件大小、
探针耗时和 down/recovered 翻转；插件心跳只补充 Gateway `heapUsed` / `heapTotal` 元数据。
`openclaw health --json` 补充事件循环健康、启动阶段、插件诊断和会话存储状态。
远端节点只使用 `openclaw nodes status` 已提供的主机统计。

| 判定 | 条件 | 结果 |
|---|---|---|
| 磁盘压力 | 状态卷剩余空间低于配置阈值，连续 2 个采样周期成立 | 上报卷、剩余空间和关联 WAL 大小，不上传文件内容 |
| WAL 异常增长 | WAL 超过配置阈值且连续 3 个周期增长 | 判为 WAL 增长风险；不能直接认定数据库损坏 |
| 内存异常 | RSS/堆内存超过配置预算且连续 3 个周期增长，或出现明确 OOM 退出证据 | 区分持续增长风险与已发生的 OOM |
| 主线程或启动阻塞 | 健康快照的事件循环状态异常，或进程存活但探针连续超时；`status=starting` 超过启动宽限期 | 上报启动阶段、探针耗时和插件诊断摘要 |
| 崩溃循环 | 10 分钟内出现至少 3 次 down/recovered 翻转 | 合并为一个重启循环任务，不为每次翻转重复建单 |

- 备份、迁移、批量任务和机器休眠可能造成短时高占用，必须结合连续窗口与维护状态判断。
- 不直接修改数据库、不删除 WAL；清理、重启和回滚都复用确认流程，自检仍须验证业务恢复。

**升级与版本兼容失败**

数据源：[`openclaw update --dry-run`、`openclaw update status` 与更新运行记录`](https://docs.openclaw.ai/cli/update)，
以及 `openclaw --version`、`node --version`、`openclaw doctor --lint`、
[`openclaw plugins inspect --all --json`](https://docs.openclaw.ai/cli/plugins/inspect-and-diagnose)
和升级后的 `openclaw health --json`。更新记录中的阶段与结果优先于自行猜测原因。

| 判定 | 条件 | 结果 |
|---|---|---|
| 预检拒绝 | dry-run 或更新记录在任何写入前报告配置、数据库 Schema、插件路径或运行时预检失败 | 上报实际失败阶段和稳定诊断码，不执行升级 |
| 版本或 SDK 不兼容 | 目标版本要求与当前 Node 不匹配，或插件报告 `sdk-incompatible` / 核心与构建版本不匹配 | 标为版本兼容风险，不擅自升级或修改插件 |
| 升级后未就绪 | 已发生版本切换，但 Gateway 超过升级宽限期仍未 ready，或更新记录进入失败/回滚结果 | 同时记录目标版本、实际版本、健康状态和回滚结果 |
| 核心成功但插件退化 | 更新记录显示核心成功，插件维护或升级后健康快照存在加载失败 | 单独建插件兼容问题，不把核心升级误报为失败 |

- `--no-restart` 形成的待激活版本不是升级失败；用户主动固定版本和维护窗口也不报警。
- 升级前验证配置快照与备份可读，回滚必须经确认；数据库已迁移时不能简单回滚配置文件
  或旧程序了事，必须遵循对应更新的恢复记录。
- doctor 结构化解析只作为辅助，解析规则按版本维护，格式变化时保留未知而不是强行归类。

**关键依赖链路异常**

数据源：`model_call_started` / `model_call_ended` 的脱敏 provider/model、结果和错误码；
`plugins inspect --runtime --json` 与健康快照的插件状态；`nodes status` 的节点连接状态；
`channels status --probe` 的渠道结果；Gateway/Worker 结构化错误中的 DNS、TCP、TLS、
代理阶段。代理配置只记录是否存在及其作用进程，不采集凭据或完整 URL。

| 判定 | 条件 | 结果 |
|---|---|---|
| Provider 认证失败 | 最终调用持续返回 401/403，且没有成功回退 | 上报 provider/model 与认证阶段，不上报密钥 |
| 模型或请求不兼容 | 同一 provider/model 持续返回 400/404，排除 DNS/TLS 等前置连接失败 | 判为模型、参数或 Provider 契约问题 |
| 插件加载失败 | 已启用插件在运行时检查或健康快照中持续为错误，或出现 `sdk-incompatible` | 上报插件 ID、加载阶段和兼容诊断 |
| Worker 传输失败 | 节点宿主已连接，但 Worker 在执行前持续无法连接 Gateway | 与 Provider 故障分开，记录 Worker、DNS/代理阶段和脱敏错误 |
| 网络分段失败 | 在同一进程上下文按 DNS → TCP → TLS → HTTP 探测，取首个失败阶段 | 分别判为 DNS、连接、证书/CA 或应用层问题，避免错误归因 |

- 禁用插件、已成功的模型回退、单次已恢复错误和主动离线节点不报警。
- 首期只检测和定位，不修复 Provider 或渠道内部问题；重连、重启等动作仍须确认并做对应自检。

新增 kind 时必须同步：契约、模拟器、卡片模板、动作映射、文档，缺一不可。

### 4.3 病例库与自进化

#### 4.3.1 病例写入

每次 `repair_result` 进入终态（`succeeded` / `failed`）后写一条病例，包括失败
样本——失败样本是“这个修法不灵”的证据，不能丢。

```text
outcome = succeeded if ok && verification.ok else failed
verification_ok = verification.ok
elapsed_ms = verification.elapsed_ms
```

写病例后立刻写 `case` 审计，摘要包含当前成功率，便于演示时指出变化。

#### 4.3.2 coach 聚合算法

```text
matched = cases where fingerprint = f
sample_size = |matched|
success_rate = |matched where outcome=succeeded| / sample_size   # 无样本 null
best_action = 成功样本中出现次数最多的 action
case_ids = matched 按 created_ts 倒序取 5 个
updated_ts = 最近一条 created_ts
```

时间窗口、实例权重、样本衰减都**不做**：24 小时内全量统计足够，规则简单才可解释。

#### 4.3.3 规则蒸馏状态机

```text
（无规则）
   │ 同指纹 + 同动作样本 ≥3 且成功率 ≥0.9
   ▼
 draft ──样本 ≥5 且成功率 ≥0.9──▶ active ──成功率跌破──▶ retired
   │                                │
   └────── 人工否决 ────────────────┘
```

- 蒸馏在写病例之后触发，同一指纹 + 动作只保留一条规则，样本与成功率随病例滚动更新。
- `draft` 已经可以展示在病例库页面，但不参与诊断证据（`matched_rule_id` 只取
  `active`）。
- 每次创建/晋升写 `rule` 审计，摘要包含样本量与成功率——这是“它自己学会了”的
  可查证据。
- 回滚 = 把 `stage` 改 `retired`，历史病例不受影响。

#### 4.3.4 为什么不做模型训练

- 数据量：一个实例几周才几十条病例，训不出东西。
- 算力与时间：24 小时黑客松没有训练预算。
- 合规：聊天原文不出端，训练数据本身就不可得。

所以“自进化”的定义是**病例检索 + 置信度统计 + 规则蒸馏**，不是权重更新。
这个措辞在演示、文档、答辩里必须一致。

### 4.4 审计

审计类型（`audit_logs.kind`）：

| kind | 何时写 | 摘要示例 |
|---|---|---|
| `detect` | 建任务 | 检测到异常：渠道掉线 |
| `diagnose` | 收到 `diag_result` | 边车完成诊断：…（参考 37 个历史病例） |
| `confirm` | 用户确认 | 用户确认了修复方案 |
| `reject` | 用户拒绝或超时 | 任务超过 30 分钟未确认，已自动取消 |
| `execute` | 修复命令 ack | 边车已接管修复指令：重新授权并重连渠道 |
| `result` | 收到 `repair_result` 或命令耗尽 | 修复成功/失败：…（含自检或超时详情） |
| `redrive` | 命令租约到期重投 | 修复命令租约到期，第 N 次重投 |
| `case` | 病例入库 | 病例已入库：…（含最新成功率） |
| `rule` | 规则生成/晋升 | 云端从病例库总结出新规则：… |
| `ai_usage` | 收到 `usage` | 模型 … 使用 … tokens，估算 $… |
| `guardian` | 收到 `guardian` | 边车守护事件：gateway_down |
| `recovered` | 收到扩展异常恢复事件 | 异常已恢复：回复已完成投递 |

一个成功任务的最小审计链：

```text
detect → diagnose → confirm → execute → result → case
```

失败任务同样有 `result`；已执行过修复的失败也写 `case`（`outcome=failed`）。
命令重投耗尽而从未执行修复时只写 `result`，不伪造修复病例。

### 4.5 实现状态矩阵

| 能力 | 契约 | 模拟器 | 边车 | 真实云端 | 验收边界 |
|---|---|---|---|---|---|
| 事件上报与去重 | ✅ | ✅ | ✅ | ✅ | 单元与 HTTP 集成验证 |
| `gateway_down` 检测 | ✅ | ✅ | ✅ | ✅ | 真实进程验收见 T14 |
| 其余四类原始故障检测 | ✅ | ✅ | ✅ | ✅ | 真实钩子全链路见 T13/T15/T16 |
| 五类扩展故障检测 | ✅ | ✅ | ✅ | ✅ | `notified → recovered`，真实环境持续验收 |
| 诊断命令与 ack | ✅ | ✅ | ✅ | ✅ | 租约与实例归属测试 |
| 病例库与 coach | ✅ | ✅ | 只读 | ✅ | 通知类任务不写病例 |
| 规则蒸馏 | ✅ | ✅ | — | ✅ | 仅真实修复病例参与 |
| 修复执行 | ✅ | ✅ | ✅ | — | 四条 runbook 已实现，需实机验收 |
| 控制台 | — | 数据齐全 | — | ✅ | 含通知与恢复状态 |

“模拟器 ✅”只表示契约行为可运行、可验收，不替代 T13–T23 的真实 OpenClaw
故障、断网和手机热点验证。

---

## 5. 边车

### 5.1 进程模型与生命周期

- 独立 Node 进程，代码在 `apps/sidecar`。
- 目标：插件首次启动时以 `detached` 子进程拉起，独立于 Gateway 生命周期。
- 插件启动时探测 `/health`，未运行则以 detached 子进程拉起边车，日志写入
  `~/.clawops/sidecar/spawn.log`。崩溃后的持续看护与单实例锁仍属于后续加固。
- 状态目录默认 `~/.clawops/sidecar/`，可用 `CLAWOPS_STATE_DIR` 覆盖。
- 只监听 `127.0.0.1:18791`，无鉴权，不可暴露到局域网。
- 收到 `SIGINT`/`SIGTERM` 时先发一条 `guardian.stopped`，再退出。

### 5.2 循环与调度

| 循环 | 默认周期 | 行为 | 代码 |
|---|---|---|---|
| 心跳 | 10 秒 | 组装并上报 `heartbeat` | `sendHeartbeat()` |
| Gateway 探针 | 5 秒 | 探 `/healthz`，状态翻转时上报 `guardian` + `fault` | `probeLoop()` |
| 命令轮询 | 2 秒；有活时 250 毫秒 | 取命令 → ack → 执行 → 回报 | `commandLoop()` |
| 运行监控 | 30 秒 | 采集健康快照、资源、更新与依赖，上报 `fault` / `recovery` | `operationalLoop()` |
| outbox 重放 | 每次上报入队时 | 单通道按序补发；首个失败即停止 | `Uplink.flush()` |

循环之间不共享可变状态，唯一共享的是 `Uplink` 的序号与 outbox。

### 5.3 状态目录

```text
~/.clawops/sidecar/
├── runtime.json                { boot_id, seq, restarts, last_fault_ts }
├── outbox.jsonl                一行一个待补发事件
├── last-good.json              最近一次配置有效且所有渠道探测健康的完整配置
├── bad-channels.json           已确认失效的渠道配置指纹黑名单
└── snapshots/
    └── snapshot-1764444010000.json   最近 5 份配置快照
```

- `runtime.json` 在每次上报时持久化；删除它等于换一个新代际（新 `boot_id`）。
- `outbox.jsonl` 在补发成功后整体重写，不是追加式追加日志。
- 快照只存本地，不上传；内容完整，包含敏感字段，目录权限按用户默认。

### 5.4 诊断流程

```text
① 取 diagnose 命令 → ack（失败则下轮重试，不执行）
② GET /api/cases/similar?fingerprint=…
   ├─ 成功：得到 coach + rule
   └─ 失败：样本视为 0，不阻塞
③ 组装证据：sample_size / success_rate / case_ids / matched_rule_id / confidence
④ 生成卡片：
   ├─ AI 可用（T06）：用用户 Key 调模型，输出卡片 JSON
   └─ 降级：TEMPLATE_CARDS[kind](subject)
⑤ 上报 diag_result：engine 如实标注 agent / retrieval / template
```

①②③④⑤均已实现；AI 可用时走 Pi agent，否则走模板降级。
`model` 在降级路径下必须为 `null`。

#### 5.4.1 Pi agent 运行时

T06 使用官方 `@earendil-works/pi-agent-core` 和 `@earendil-works/pi-ai`
（固定 `1.8.0`），而不是另写一套模型循环。`apps/sidecar/src/agent.ts` 已完成
provider 注册、模型选择、系统提示词与工具护栏：

- `createPiDiagnosisAgent()` 创建空工具集 agent，`beforeToolCall` 默认拒绝任何工具。
- 系统提示词只允许输出契约卡片 JSON，不允许输出 Key 或复述原始日志。
- 默认 `CLAWOPS_MODEL_PROVIDER=deepseek`、`CLAWOPS_MODEL=deepseek-flash`；
  可选 `deepseek-v4-pro`。这些是 **Pi 模型目录的 ID**，不要沿用旧的
  `deepseek-chat` / `deepseek-reasoner`。
- 凭据由 Pi provider 从 `DEEPSEEK_API_KEY` 读取，只留在用户机器。
- Pi 不负责权限沙箱；回环监听、脱敏、确认、动作白名单、超时和审计都由 ClawOps
  自己执行。
- 当前已验证真实 DeepSeek 调用：`engine=agent`，模型 `deepseek-flash`，卡片经过
  白名单与风险校验，用量按 provider 的 cost 回传。无 Key、超时或非法输出时静默降级
  模板，`engine=template`。

详见 [ADR 0002](decisions/0002-use-pi-for-sidecar-agent.md)。

### 5.5 修复流程与快照

```text
取 repair 命令 → ack
 → 渠道修复优先选择 last-good.json；无健康快照时回退最近可用快照
 → 配置修复选择最近可用快照（排除已确认坏的渠道指纹）
 → 白名单校验 action       只允许四个动作
 → 执行 runbook：渠道重连 / 配置回滚重启 / 禁用技能 / 终止子任务
 → 自检：配置校验、Gateway 健康、渠道探测、技能读回、子任务退出
 → 上报 repair_result（ok 与 verification.ok 同时为真才算成功）
```

只有配置可解析且所有已配置渠道探测健康时，边车才刷新 `last-good.json`，避免把
较新的坏密钥快照误当成恢复源。渠道修复会等待最多约 20 秒的 `channels status --probe`
重试，避免热加载尚未完成时误判失败。修复失败会写入病例库，不伪造成功。
`notify_only` 不下发修复命令，因此也不会伪造修复结果或写入病例。

### 5.6 脱敏规则

`apps/sidecar/src/redact.ts`，出端唯一闸门：

| 规则 | 替换 |
|---|---|
| `sk-` 开头的长串 | `[redacted]` |
| `Bearer <token>` | `[redacted]` |
| `api_key/token/secret/password ... = ...` | `[redacted]` |
| Windows 绝对路径 `C:\...` | `[path]` |
| `/home/...`、`/Users/...` | `[path]` |

另外：连续空白压成一个空格，单行截断 200 字符，最多 5 条，空行丢弃。

脱敏是**白名单字段抽取 + 正则兜底**，不是“整段日志上传”。新增采集项时，先问
“这条会不会带出用户内容”，再决定字段。

### 5.7 outbox 语义

- 每次上报先把事件追加到内存队列和 `outbox.jsonl`，再尝试网络发送。
- 所有 `post()` 与 `flush()` 通过同一条 Promise 链串行执行，避免心跳、探针和命令
  并发写队列时相互覆盖。
- 每次只发送队首事件：成功后出队并重写文件；失败立即停止，后续事件绝不越过它。
- 边车重启时先读取 outbox，再发送新事件。即使云端已经收到、边车在确认前崩溃，
  重放产生的重复事件也会被云端 `(boot_id, seq)` 去重。
- 语义是**至少一次且保持顺序**：不会因为一次短暂断网而静默丢掉旧故障或旧结果。
- `heartbeat` 也走 outbox，与诊断、修复结果共用同一顺序通道。

### 5.8 本地 HTTP 接口

`GET /health`

```json
{
  "ok": true,
  "instance_id": "demo-01",
  "boot_id": "f93263e9-...",
  "gateway_ok": false,
  "plugin_connected": false,
  "seq": 17,
  "outbox_depth": 0,
  "restarts": 1,
  "uptime_sec": 46
}
```

`POST /hooks/:hook`

```json
{
  "hook": "before_tool_call",
  "instance_id": "demo-01",
  "ts": 1764444000000,
  "data": { "tool": "exec", "skill": "daily-report" }
}
```

响应 `{"ok": true, "hook": "...", "collected": true}`。边车已把钩子交给故障采集器；
`collected=true` 表示已消费元数据，不代表一定产生故障。非法 JSON 返回 `400`。
每次调用都会刷新 `plugin_connected`（60 秒窗口）。

### 5.9 配置项

| 环境变量 | 默认值 | 说明 |
|---|---|---|
| `CLAWOPS_CLOUD_URL` | `http://127.0.0.1:4200` | 云端或模拟器 |
| `CLAWOPS_SIDECAR_URL` | `http://127.0.0.1:18791` | 本地监听地址（取端口） |
| `CLAWOPS_GATEWAY_URL` | `http://127.0.0.1:18790` | 探针目标 |
| `CLAWOPS_INSTANCE_ID` | `demo-01` | 实例标识 |
| `CLAWOPS_STATE_DIR` | `~/.clawops/sidecar` | 状态目录 |
| `CLAWOPS_OPENCLAW_CONFIG` | `~/.openclaw/openclaw.json` | 快照源 |
| `CLAWOPS_HEARTBEAT_MS` | `10000` | 心跳周期 |
| `CLAWOPS_PROBE_MS` | `5000` | 探针周期 |
| `CLAWOPS_POLL_MS` | `2000` | 空闲轮询周期 |
| `CLAWOPS_MONITOR_MS` | `30000` | 资源、升级与依赖采样周期 |
| `CLAWOPS_DISK_FREE_MIN_BYTES` | `1073741824` | 状态卷剩余空间告警阈值 |
| `CLAWOPS_WAL_MAX_BYTES` | `1073741824` | SQLite WAL 增长告警阈值 |
| `CLAWOPS_MEMORY_MAX_BYTES` | `2147483648` | Gateway 内存预算 |
| `CLAWOPS_QUEUE_AGE_MAX_MS` | `300000` | 投递队列最老阻塞告警阈值 |
| `CLAWOPS_MESSAGE_DISPATCH_TIMEOUT_MS` | `15000` | 消息接收到模型调用的宽限期 |
| `CLAWOPS_MESSAGE_DELIVERY_TIMEOUT_MS` | `20000` | 运行结束到发送阶段的宽限期 |
| `CLAWOPS_MESSAGE_SEND_TIMEOUT_MS` | `15000` | 发送到终态回执的宽限期 |
| `CLAWOPS_CRON_GRACE_MS` | `300000` | Cron 漏跑与休眠恢复宽限期 |
| `CLAWOPS_MODEL_PROVIDER` | `deepseek` | Pi provider ID |
| `CLAWOPS_MODEL` | `deepseek-flash` | Pi 模型目录中的模型 ID |

Pi 还读取 provider 自己的凭据环境变量，例如 `DEEPSEEK_API_KEY`。ClawOps 配置不保存
模型 Key，也不会把 Key 写入事件、日志或病例。

没有配置文件，只有环境变量；这是刻意的最小化，避免再接一套配置解析。

### 5.10 边车故障排查

| 现象 | 最可能原因 | 处理 |
|---|---|---|
| 启动报 `EADDRINUSE 18791` | 已有边车在跑 | `netstat -ano \| grep 18791` 后结束旧进程 |
| `/health` 正常但 `gateway_ok=false` | `CLAWOPS_GATEWAY_URL` 指错，或 Gateway 没起 | 先用 curl 打 `{gateway}/healthz` |
| `plugin_connected` 一直 false | 插件未启用，或 `sidecarUrl` 配置不一致 | `openclaw plugins inspect clawops-agent --runtime --json` |
| `outbox_depth` 持续增长 | 云端不可达 / URL 错 | curl 云端 `/health`，检查 `CLAWOPS_CLOUD_URL` |
| 任务停在 `diagnosing` | 边车没轮询或 ack 失败 | 看边车日志与 `/api/commands/pending` 返回 |
| 任务停在 `executing` | 修复命令未被 ack，或 repair_result 没发出 | 同上，检查 ack 返回码 |
| 任务因租约耗尽失败 | 边车崩溃、ack 后未执行或结果未到达 | 查 `redrive` 审计与边车日志；修复后重建任务 |
| 事件“发了但云端没有” | 同代际 `seq` 重复（旧状态目录） | 删除 `runtime.json` 换代际，或检查 seq |
| 快照目录为空 | `OPENCLAW_CONFIG` 路径不存在 | 确认配置文件真实路径 |

---

## 6. 插件

### 6.1 配置与 schema

```json5
{
  "plugins": {
    "entries": {
      "clawops-agent": {
        "enabled": true,
        "config": {
          "sidecarUrl": "http://127.0.0.1:18791",
          "cloudUrl": "http://127.0.0.1:4100",
          "sidecarEntry": "/absolute/path/to/apps/sidecar/src/index.ts",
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

`schema` 在 `openclaw.plugin.json`：`sidecarUrl`、`instanceId` 必填。
`cloudUrl` 可选，自动拉起边车时注入 `CLAWOPS_CLOUD_URL`，缺省回退
`http://127.0.0.1:4100`；`sidecarEntry` 可选，但自动拉起时必须指向边车入口的绝对路径。
`reportEnabled` 默认 `true`，`hookTimeoutMs` 默认 1500（100–10000）。

插件正常钩子转发只访问本地边车，不直接访问云端；为自动拉起边车，可持有可选的
`cloudUrl` 与 `sidecarEntry`，仅在创建边车子进程时注入对应配置。插件不持有模型 Key。

### 6.2 钩子清单与载荷

| 钩子 | 当前是否发送 | 载荷要点 | 用途 |
|---|---|---|---|
| `plugin_loaded` | ✅ 启动时 | `version`、`pid` | 证明插件存活 |
| `plugin_heartbeat` | ✅ 每 30 秒 | `pid`、RSS、堆内存 | 存活与 Gateway 内存元数据 |
| `before_tool_call` / `after_tool_call` | ✅ | 工具名、参数键、调用 id、结果状态、耗时 | `skill_loop` 判定 |
| `subagent_spawned` / `subagent_ended` | ✅ | 子任务 id、运行 id、退出原因 | 子任务生命周期闭环 |
| `llm_output` | ✅ | 模型名、输入/输出 token | `usage` 事件与子任务消耗证据 |
| `message_received` / `message_sending` / `message_sent` | ✅ | 消息 id、运行 id、会话 id、投递结果 | 消息生命周期，不传正文 |
| `model_call_started` / `model_call_ended` | ✅ | Provider、模型、结果、脱敏错误 | 模型阶段与依赖异常 |
| `agent_end` / `run_stopped` | ✅ | 成功状态、运行 id、停止原因 | 区分失败、有意静默与用户停止 |
| `cron_reconciled` / `cron_changed` | ✅ | 调度快照、执行状态、投递状态 | Cron 失败、漏跑与恢复 |

载荷统一为 `HookEnvelope`：`{hook, instance_id, ts, data}`。

### 6.3 失败行为与边界

- 每次转发 1.5 秒超时，失败只记一条 warn，不重试、不阻塞、不落盘。
- 边车不可达时钩子直接丢弃：插件不能成为 Gateway 的故障源。
- 插件不做本地缓存与批量聚合，聚合在边车做。
- `reportEnabled=false` 时完全静默（连存活事件也不发）。

### 6.4 接入验收

1. 用 `openclaw plugins inspect clawops-agent --runtime --json` 检查 typed hooks 已注册。
2. 载荷只能包含工具/任务/消息 ID、结果状态、耗时、token 计数和脱敏错误。
3. **不得**传工具参数原文、消息正文、提醒正文或文件路径。
4. 用 `tools/env/up.ps1` 起隔离实例，`curl 127.0.0.1:18791/health` 应看到
   `plugin_connected: true`。
5. 钩子量可能很高，可在插件侧做 100ms 合并，但不能改变生命周期与恢复语义。

---

## 7. 控制台

控制台是**一套响应式 Web 应用**，桌面、平板和手机都能访问全部管理页面，
不存在“手机只能确认、桌面才能管理”的产品边界。

控制台支持中文与英文即时切换：右上角语言按钮覆盖登录页、主导航、任务、
审计、病例、实例和接入向导；选择写入 `localStorage` 并同步到
`?lang=zh|en`，刷新后保持。状态、风险、按钮、表单提示、API 错误、时间和
系统生成界面文案随语言变化。后端已记录的诊断卡片与审计摘要属于历史数据，
保留生成时的原文，不在浏览器端做机器翻译。

```text
🦞 ClawOps
├── 总览          /
├── 任务中心      /tasks
├── 审计日志      /audit
├── 病例库        /cases
└── 实例管理      /instances
```

任务中心与实例页都直接提供确认操作，控制台没有单独的确认页，也不需要扫码。

### 7.2 页面细节

- **总览**：实例状态条（online/warn/critical/offline）、边车版本与重启次数、
  当前告警、最近 20 条事件。
- **任务中心**：待确认 / 进行中 / 历史三段；卡片展示标题、原因、影响、建议、
  风险、动作名称、置信度、历史成功率。
- **审计日志**：时间、实例、类型、摘要、详情抽屉；`ai_usage` 显示模型与金额。
- **病例库**：按指纹聚合的样本量与成功率、最近病例、规则阶段
  （draft/active/retired）。
- **登录与账号**：注册、登录、退出；控制台 API 使用 HttpOnly 会话 Cookie。
- **接入向导**：创建归属当前用户的实例，一次性展示实例令牌和本机接入命令；支持下载内嵌令牌的一键 `.cmd`，自动安装插件、写入身份并重启 Gateway，运行后自删；同时保留手动命令与 `-GatewayPort`。
- **实例管理**：渠道健康、边车状态、接入信息；待确认任务就地确认或暂不处理。

### 7.3 响应式与移动端

- 所有管理页面都适配桌面、平板和手机，通过 CSS 响应式布局实现，不根据设备
  类型跳转到另一套应用。
- 桌面侧边栏在窄屏下改为抽屉或底部导航；宽表格改为卡片列表，避免横向滚动。
- 任务详情、病例详情和审计详情共用同一套组件，不维护移动端副本。
- 交互不依赖 hover，考虑安全区域和单手操作；主要按钮触控高度至少 56px。

### 7.4 轮询、状态与错误

- 所有页面每 5 秒轮询；不做 WebSocket。
- 状态色：`online` 绿、`warn` 黄、`critical` 红、`offline` 灰。
- 接口 `409` 视为“状态已变化”，刷新列表而不是弹错误。
- 任务详情里 `coach.success_rate` 为 `null` 时显示“暂无历史”，不要显示 0%。

### 7.5 确认操作的安全要求

- 必须展示完整卡片五要素与风险等级，不能只显示“确认修复”。
- 必须显示动作名称（如“回滚到最近可用配置并重启”），不能只显示 action 代号。
- 拒绝按钮与确认按钮同等显眼，不允许做成小字链接。
- 实例页与任务中心的确认调用同一接口，都受任务状态机保护，不提供静默确认。

---

## 8. 模拟器与环境包

### 8.1 契约模拟器

位置 `tools/mock-server`，内存存储，重启即恢复种子。

```bash
npm run dev:mock     # 4200
```

**种子数据**

| 指纹 | 病例数 | 成功数 | 成功率 |
|---|---|---|---|
| `channel:feishu:token-expired` | 37 | 34 | 91.9% |
| `config:openclaw-json:invalid-json` | 9 | 8 | 88.9% |
| `skill_loop:daily-report:exec-failed` | 6 | 5 | 83.3% |
| `subagent:sub-demo-stuck:idle-tokens` | 4 | 4 | 100% |

共 56 条病例、5 条 `active` 规则（含一条 `gateway_down` 级规则）。因此场景 1
的卡片天然显示“37 个历史病例、91.9%”。

**演示时序**

```text
POST /demo/play?scenario=N
  → 立即建任务（diagnosing），模拟器扮演边车
  → 1.2 秒后 ack + 回诊断卡片（带病例证据）
  → 用户 confirm → executing
  → 轮询 200ms 发现 executing → ack 修复命令
  → 1.5 秒后回 repair_result（ok=true + 自检）
  → 写病例、可能蒸馏规则
```

**边界行为**

- 场景 1–4，重复触发未结束的同指纹任务返回 `409`。
- 未知场景返回 `400`。
- `pending_confirm` 30 分钟自动取消。
- 每 10 秒给 `demo-01` 续心跳，避免演示时掉线。
- 所有接口无鉴权，仅本机使用。

### 8.2 隔离 OpenClaw 环境

```powershell
.\tools\env\up.ps1 -Reset
```

```bash
./tools/env/up.sh --reset
```

| 参数/变量 | 默认 | 说明 |
|---|---|---|
| `-Port` / `CLAWOPS_GATEWAY_PORT` | 18790 | Gateway 端口 |
| `-SidecarUrl` / `CLAWOPS_SIDECAR_URL` | `http://127.0.0.1:18791` | 插件指向的边车 |
| `-InstanceId` / `CLAWOPS_INSTANCE_ID` | demo-01 | 实例标识 |
| `-Reset` / `--reset` | 关 | 清空 `tools/env/runtime` |

脚本行为：

- 固定 OpenClaw `2026.12.1`，版本不符直接退出。
- 状态目录 `tools/env/runtime`，不碰 `~/.openclaw`。
- 首次运行 `onboard`，安装并启用本地 `clawops-agent` 插件。
- 不注册计划任务/登录启动项。
- 前台运行 Gateway，Ctrl+C 停止。

边车单独起：

```bash
CLAWOPS_GATEWAY_URL=http://127.0.0.1:18790 npm run dev:sidecar
```

### 8.3 异常 OpenClaw 测试镜像

```text
ghcr.io/ly940779256-ux/clawops/openclaw-test:2026.12.1
digest: sha256:8175c0982131dd255eb83098c064f91fda6d55535db753d5164e8dde9910ad2c
```

- 基于官方 OpenClaw `2026.12.1`，约 2.99 GB。
- 构建时注入 DeepSeek Key 与飞书插件，种子在 `/opt/clawops/seed`。
- 容器启动永远是正常实例；故障由注入脚本产生。
- 容器内 Gateway 端口 18789，映射到宿主 18800。
- 重启容器恢复干净种子。

| 场景 | 注入行为 | 结果 |
|---|---|---|
| 1 | 写入无效飞书凭据 | 渠道坏，Gateway 仍运行 |
| 2 | 备份配置、写非法 JSON、`pkill` Gateway | 真实启动失败，进程退出 |
| 3 | 写标记 + 驱动上报工具循环 | Gateway 正常，驱动发 `fault` |
| 4 | 写标记 + 驱动上报子任务卡死 | Gateway 正常，驱动发 `fault` |

驱动流程：`fault` → 等 `diagnose` 命令 → ack → `diag_result` → 等确认 →
`repair` 命令 → ack → `repair_result`（带 verification）。

重建命令（需要 DeepSeek Key，作为 BuildKit secret，不落仓库）：

```powershell
$keyFile = "$env:TEMP\deepseek-key.txt"
Set-Content -LiteralPath $keyFile -Value (Read-Host "DeepSeek API Key") -NoNewline
docker build --secret "id=deepseek_key,src=$keyFile" `
  -f .\tools\fixtures\openclaw-test\Dockerfile `
  -t ghcr.io/ly940779256-ux/clawops/openclaw-test:2026.12.1 .
docker push ghcr.io/ly940779256-ux/clawops/openclaw-test:2026.12.1
Remove-Item $keyFile
```

安全：镜像层内含 Key，**禁止公开**，演示结束后轮换。

### 8.4 Docker 兜底

```text
ghcr.io/ly940779256-ux/clawops/cloud-server:latest
ghcr.io/ly940779256-ux/clawops/mock-server:latest
manifest: sha256:244782ae2af9c33924c3218d810869ab4efd3e4bda3b89fcb3a8cf35440065e3
```

```bash
gh auth token | docker login ghcr.io -u <github-user> --password-stdin
docker compose pull
docker compose up -d
docker compose ps            # 两个 healthy
docker compose down
```

- 镜像约 305 MB，Azure Linux Node 24，两阶段构建，非 root。
- 云端首启建 v3 表；模拟器启动即可返回 56 条种子病例。
- `CLAWOPS_PUBLIC_URL` 决定接入命令里展示的云端地址，部署时必须改成用户可访问地址。
- HTTPS 部署设置 `CLAWOPS_SECURE_COOKIES=1`；关闭公开注册设置
  `CLAWOPS_SIGNUP_DISABLED=1`；独立控制台域名需要配置 `CLAWOPS_CORS_ORIGIN`。
- 边车**不在**兜底范围：必须跑在用户机器上。
- Git Bash 下 `docker run -e CLAWOPS_DATA_DIR=/data` 会被路径转换，需
  `MSYS_NO_PATHCONV=1`（compose 不受影响）。

### 8.5 联调矩阵

| 组合 | 验证什么 | 不能验证什么 |
|---|---|---|
| mock + `/demo/play` | 契约、状态机、命令通道、病例、规则、审计 | 真实采集与修复 |
| mock + 真实边车（`dev:sidecar`） | 探针检测、心跳、ack、诊断、outbox | 四类行为故障（无钩子） |
| mock + 测试镜像 | 注入故障、驱动上报、完整闭环 | 正式插件链路 |
| 云端 Docker + 控制台 | 镜像健康、真实 API 与响应式页面 | 用户机器上的边车与真实 Gateway |
| 隔离环境 + 正式插件 + 真实云端 | 登录、实例接入、真实钩子、检测、诊断、确认、修复、自检与病例闭环 | TLS、SSO、限流与公网部署加固 |

---

## 9. 24 小时黑客松执行

### 9.1 MVP

- 边车：守护环、钩子采集、脱敏、本地诊断（含病例证据）、4 条 runbook、自检、outbox。
- 插件：六类钩子真实转发。
- 云端管理平面：接入、存储、10 类检测、状态机、命令通道、审计、病例库、规则蒸馏，以及 `notified → recovered` 通知恢复闭环。
- 用户界面：全功能响应式控制台、诊断卡片（含置信度）、审计页、病例库、实例页内联确认，以及告警与恢复状态。
- 场景 1–4 修复演示与场景 5–9 扩展检测均属于 MVP 交付范围；**场景 2 必须真实**，扩展场景只通知、不伪造自动修复。

明确不做：多租户计费、SSO/RBAC、完整 skill 归因、OTel、真实推送、模型微调，
以及 4.2.7 的后续扩展场景。基础账号登录与按用户数据隔离已经实现。

### 9.2 现场任务

| 编号 | 任务 | 验收 | 工时 | 依赖 |
|---|---|---|---|---|
| T03 | 边车守护与传输 | FIFO outbox、命令轮询、ack、快照全部可用；插件能拉起边车 | 2h | 骨架 |
| T04 | 插件钩子转发 | 六类钩子按契约到达边车，不阻塞 Gateway | 2h | 环境包 |
| T05 | 边车故障判定 | 钩子数据生成合法指纹，四类故障可上报 | 3h | T03/T04 |
| T06 | 本地 AI 诊断 | 使用 Pi agent 与用户 Key 生成卡片；检索证据；失败静默降级 | 3h | T03 |
| T07 | 修复执行器 | 4 条 runbook 可执行、快照回滚、自检通过 | 3h | T03 |
| T08 | 云端接入存储 | 事件去重落库、实例/任务/病例/审计可查 | 3h | 模拟器 |
| T09 | 检测与状态机 | 10 类检测规则、`notified → recovered` 状态机、命令分发、30 分钟超时取消 | 3h | 模拟器 |
| T10 | 病例库与蒸馏 | coach 聚合、draft/active 晋升、`/api/cases` `/api/rules` | 2h | T08/T09 |
| T11 | 前端 API | 契约 3.9 全部接口与 confirm/reject | 2h | 模拟器 |
| T12 | 控制台前端 | 五页闭环、全部页面移动端适配、实例页内联确认 | 4h | 模拟器 |
| T13 | 场景 1 渠道掉线 | 全链路真实跑通并录屏 | 1h | T03–T07/T09/T12 |
| T14 | 场景 2 配置与进程 | Gateway 已死，边车仍能回滚并重启 | 1.5h | 同上 |
| T15 | 场景 3 技能循环 | 禁用技能，卡片含技能名与次数 | 1h | 同上 |
| T16 | 场景 4 子 agent | kill 子 agent，卡片含 token 消耗 | 1h | 同上 |
| T17 | 场景 5 消息无回复、渠道“假健康” | 真实 `chat.send` 无回复告警；正常 WebChat 回复不误报；启动前 abort 恢复路径待完善 | — | T04/T05/T09/T12 |
| T18 | 场景 6 Cron、提醒与队列静默失败 | 真实命令失败/成功、漏跑与投递判定；不自动补跑 | — | T04/T05/T09/T12 |
| T19 | 场景 7 资源耗尽与性能退化 | 磁盘、WAL、内存、事件循环与重启循环；真实 WAL 增长与恢复已验证 | — | T03/T09/T12 |
| T20 | 场景 8 升级与版本兼容失败 | dry-run、更新记录、Schema、SDK 与插件退化；非 host-managed 真实升级验收待完成 | — | T03/T09/T12 |
| T21 | 场景 9 Provider、插件、Worker 与网络依赖异常 | 分层错误归因；真实 Gateway 停止/重启闭环已验证 | — | T04/T05/T09/T12 |
| T22 | 演示物料 | 90/30 秒脚本、海报、架构图、README | 3h | 无 |
| T23 | 兜底与录屏 | 断网完整演示、手机热点确认 | 2h | T12 |

> T03–T16 已完成并做了真实环境验收，结果见
> [验收记录](验收记录-2026-12-04.md)；T17–T21 已实现并纳入 MVP，
> T22 的脚本、架构图与双语 README 已完成，T23 的断网彩排、手机热点确认与录屏仍待现场执行。

T17–T21 使用 `notify_only` 与 `notified → recovered` 通知闭环，不伪造修复成功；
具体已完成与待完成边界见[验收记录](验收记录-2026-12-04.md)。

### 9.3 时间线

| 阶段 | 重点 |
|---|---|
| H0–H8 | T03–T11 并行；每小时同步；契约变更发 diff |
| H8–H12 | T13–T16（场景 1–4）接线、T17–T21（场景 5–9）扩展检测与 T23 兜底 |
| H12–H16 | 联调修 bug，功能冻结 |
| H16–H20 | 至少 3 次彩排，含断网版 |
| H20–H24 | 缓冲、修复、提前 30 分钟提交 |

H12 后不加功能。任务超期 50% 立即降级，保场景 1–4 中的至少 2 个真实可演示，
并保留场景 5–9 的最小通知闭环。场景 2 是边车价值的最强证据，优先级高于场景 3、4。

### 9.4 认领与降级规则

- 现场任务在看板认领；赛前准备项不进入看板。
- 同一时刻每人只持有一个主线任务。
- 卡住超过 30 分钟标红，空闲成员优先支援。
- T12 可拆响应式控制台/实例页内联确认；T07 可按 runbook 拆成并行任务。
- H12 起联调全员参与。

---

## 10. 赛前准备验收

### 10.1 验收表

| 项目 | 状态 |
|---|---|
| 契约 v2（事件、指纹、命令、状态机、动作、病例、规则） | 完成 |
| 契约模拟器（全部 API、命令通道、病例库、规则蒸馏、4 场景） | 完成并验收 |
| 边车（守护环、心跳、探针、渠道探测、轮询、ack、FIFO outbox、快照） | 完成 |
| Pi 本地诊断（真实模型 + 模板降级） | 完成 |
| 插件真实钩子（工具、子 agent、模型、渠道） | 完成，14 个 typed hooks |
| 云端业务 API（SQLite、状态机、租约、病例、规则、审计） | 完成 |
| 响应式控制台与实例页内联确认 | 完成，375/768/1440 实测 |
| 消息、Cron/队列、资源、升级、依赖五类扩展检测 | 已实现 `notified → recovered` |
| 单元/集成测试与 CI | 后端/单元 63 测试；控制台 19 测试；GitHub Actions |
| OpenClaw 隔离环境包 | 完成，18790 可用，自动拉起边车 |
| 4 个故障开关 | 完成，驱动模拟器闭环 |
| 5 套诊断模板 | 完成 |
| 90/30 秒演示脚本、海报、架构图、README | 完成并渲染检查 |
| 云端 Docker 兜底 | 完成，v2 镜像已推送 |
| 测试镜像 | 完成，v2 驱动已重建推送 |
| 真实 OpenClaw 故障接线 | 四场景完成，见 [验收记录](验收记录-2026-12-04.md) |

### 10.2 命令速查

```powershell
npm run typecheck                 # 六个 workspace
npm test                          # 19 个控制台测试 + 63 个后端/单元测试
npm run build -w @clawops/console # 控制台生产构建
npm run dev:mock                  # 模拟器 4200
npm run dev:sidecar               # 边车 18791
.\tools\env\up.ps1 -Reset         # 隔离龙虾 18790 + 自动边车
.\tools\env\inject.ps1 1          # 注入模拟场景
.\tools\env\inject.ps1 5 -Local   # 停掉本机真实 Gateway（场景 5）
node tools/e2e/run.mjs all --cloud-url http://127.0.0.1:4100 --require-cloud
docker compose up -d              # 云端兜底 4100 + 模拟器 4200
```

### 10.3 验收用例

| # | 用例 | 步骤 | 期望 |
|---|---|---|---|
| 1 | 五场景闭环 | `POST /demo/play?scenario=1..5` → 等 1.8s → confirm → 等 2s | 状态 `succeeded`；审计含 detect/diagnose/confirm/execute/result/case |
| 2 | 诊断证据 | 场景 1 后查 `/api/tasks/:id` | `evidence.sample_size=37`，`success_rate≈0.919`，`confidence=high` |
| 3 | 命令通道 | 造新指纹 → 轮询 → 带实例 ID ack → 诊断 → 确认 → 轮询 → ack | 两次 ack 均 200；同一租约内 `command_id` 不变；修复命令只在 `executing` 出现 |
| 4 | ack 边界 | 重复 ack、错误实例、错误命令 ID、过期租约 | 分别返回 `409`、`400`、`409`、`409` |
| 5 | 事件去重 | 同 `boot_id` 重发同 `seq` | `200`，`task_id=null` |
| 6 | 代际重置 | 换 `boot_id`、`seq` 从 1 开始 | 事件被接受并建任务 |
| 7 | 非法载荷 | 发 v1 事件或缺 `verification` 的结果 | `400`，不触发 500 |
| 8 | 规则蒸馏 | 同一新指纹成功 5 次 | 第 3 次出 `draft`，第 5 次 `active` |
| 9 | 边车探针 | 边车指向不存在的 Gateway | 出现 `gateway_down` 故障与 `guardian` 审计 |
| 10 | outbox | 停云端 10 秒再恢复 | 按原顺序补齐；旧事件不被新事件越过，最终 outbox 归零 |
| 11 | 真实修复 | 确认渠道/配置/技能/子 agent 任务 | 对应 runbook 执行并自检通过；病例入库 |
| 12 | 活动告警保持 | 故障后发送健康心跳 | 未修复前仍为 `warn/critical`，成功修复后才回 `online` |
| 13 | 命令租约 | ack 后不返回结果，缩短租约至 1 秒 | 到期出现 `redrive`；达到次数上限后任务 `failed` |
| 14 | 跨实例结果 | 用另一实例的 ID 上报原任务结果 | `400`，原任务状态不变 |
| 15 | JSON 脱敏 | 输入 JSON token、JWT、URL 凭据与本地路径 | 全部替换为 `[redacted]` 或 `[path]` |
| 16 | 数据库迁移 | 在旧表结构上启动两次 | 自动补齐列和索引，重复执行不报错；唯一键含 `boot_id` |
| 17 | 真实渠道修复 | 坏飞书密钥 → 探测 → 确认 | 配置恢复、渠道 probe 通过、任务 succeeded |
| 18 | 真实配置修复 | 写坏 JSON + 停 Gateway → 确认 | 回滚快照、config validate、Gateway 200 |
| 19 | 真实技能循环 | `tools/e2e/run.mjs skill-loop --confirm` | 5 次真实工具失败 → 确认 → 技能禁用 → succeeded |
| 20 | 真实子 agent | `tools/e2e/run.mjs subagent-stuck --confirm` | 301 秒/token 增长 → 确认 → `sessions.abort` → succeeded |
| 21 | 场景 5：消息无回复与渠道“假健康” | 一次性 `reply_dispatch` 阻断真实 `chat.send`；随后执行 `chat.abort`；另发送正常 WebChat 可见回复 | 阻断时产生 `message_delivery` / `notified`；正常 WebChat 不误报；该 abort 路径无 `run_stopped`，保持未恢复并记录限制 |
| 22 | 场景 6：Cron、提醒与队列 | 真实自动化执行 `exit 7`，再改为 `exit 0` 并运行；另验证禁用任务、休眠宽限期和有意静默 | 失败产生 `automation` / `notified`；成功 finished 后恢复；禁用、休眠与有意静默不误报；不自动补跑 |
| 23 | 场景 7：资源与性能 | 独立测试 WAL 超过阈值并连续增长 3 个采样周期，再删除测试文件；内存、磁盘与事件循环使用连续窗口测试 | 产生 `resource` / `notified`；WAL 回落后恢复；单次波动不告警；不直接修改数据库或删除真实 WAL |
| 24 | 场景 8：升级与版本兼容 | 使用更新失败、SDK 不兼容快照做规则测试；在 host-managed 容器执行真实 update dry-run | 规则测试产生并恢复 `upgrade` 告警；dry-run 在写入前拒绝且无副作用；真实升级/回滚仍标记待验收，不记通过 |
| 25 | 场景 9：关键依赖链路 | 杀死容器 Gateway，保持同一边车进程，再重启 Gateway；Provider、Worker 与网络阶段分别验证归因 | 产生 `dependency` / `notified`；Gateway 恢复后同指纹关闭；不误归为 Provider；不生成修复病例 |

场景 5–9 还须共同满足：

- `notify_only` 诊断后进入 `notified`，不出现 repair 命令，confirm/reject 返回 `409`。
- 健康心跳不能清除活动告警；只有同指纹 `recovery` 才能转为 `recovered`。
- 通知闭环不写修复病例；没有真实恢复信号时不得伪造 `succeeded` 或 `recovered`。
- 告警恢复且不存在其他活动故障后，实例才允许回到 `online`。

真实环境的四场景任务、诊断引擎、自检证据及场景 5–9 的已完成/待完成边界见
[验收记录](验收记录-2026-12-04.md)。

---

## 11. 演示方法

### 11.1 90 秒故事

1. 龙虾很好用，但普通用户不会修；守护它的是独立边车，不是插件。
2. 注入渠道故障。
3. 云端告警，手机出现人话诊断，附带历史病例成功率。
4. 用户点确认，边车执行并自检，实例恢复绿色。
5. 打开审计，说明每一步都可追溯；这次修复又变成一条病例。

逐字稿见 [演示脚本](demo-scripts.md)，视觉材料见 [架构图](architecture.svg)
和 [海报](poster.svg)。

### 11.2 30 秒极简版

“龙虾坏了，不用自己修。”→ 注入 → 卡片带 37 例证据 → 确认 → 恢复 → 审计一闪。

### 11.3 场景 2 加演

Gateway 已死，插件也死了，边车仍能收到卡片、回滚配置、重启并自检。
“这就是为什么守护逻辑不能写在插件里。”

### 11.4 演示前检查

- 模拟器或云端可访问，数据库与进程正常。
- 隔离实例 18790 健康，插件状态 loaded；边车 `/health` 返回 `ok`。
- 手机和笔记本在同一网络或热点。
- 关闭通知和无关窗口。
- 准备断网录屏。
- 确认 AI 不可用时模板能立即接管，置信度显示为 `low`。
- 演示数据中的“37 个病例”来自模拟器种子，不要暗示是现场真实积累。

---

## 12. 协作与交付

### 12.1 仓库约定

- `main` 始终保持可运行。
- 使用 `task/T03-sidecar-transport` 这类短分支。
- 提交格式：`feat(mock): add reject transition audit`。
- 合并前运行 `npm run typecheck` 和 `npm test`；涉及模拟器必须跑四场景。
- 一个提交只做一件事，不提交密钥、运行态或个人绝对路径。

完整规则见 [CONTRIBUTING](../CONTRIBUTING.md)。

### 12.2 契约变更流程

1. 在群里说明动机与影响面（三端 + 模拟器 + 文档）。
2. 同时修改 `packages/contract`、`tools/mock-server` 和所有使用方。
3. 跑 `npm run typecheck` 与四场景验收。
4. 更新本手册与 ADR（涉及架构决策时）。
5. 合并后在群里贴契约 diff。

### 12.3 共享资料索引

- 原始产品调研：`docs/source/OpenClaw云端运维托管平台_产品构想与调研报告.docx`
- 原始实施方案：`docs/source/云端运维托管平台_24小时黑客松实施方案.docx`
- 原始详细设计：`docs/source/云端运维托管平台_详细设计文档.md`
- 架构决策：`docs/decisions/`
- 契约代码：`packages/contract/src/`
- 模拟器：`tools/mock-server/src/index.ts`
- 边车：`apps/sidecar/src/`
- 环境包：`tools/env/`
- 测试镜像：`tools/fixtures/openclaw-test/`

远端仓库：<https://github.com/ly940779256-ux/clawops>（私有）。

成员由仓库管理员在 GitHub Settings → Collaborators 中邀请。至少在产品文档公开
范围确定前保持仓库私有。

---

## 13. 非目标

- SSO、团队空间、角色权限、邀请与完整多租户管理。
- 真实计费、支付与商业发布。
- WebSocket 服务端实时推送。
- 飞书/微信真实推送故障通知（用控制台任务列表替代）。
- 完整 skill 级归因算法。
- 模型微调、云端保存日志原文或模型 Key。
- 无门禁的规则自动上线。
- Token 与成本突增的检测、告警和自动修复（明确不纳入产品范围）。
- 配置漂移的自动检测（暂缓；快照仍用于本地恢复）。
- OTel、Prometheus 等完整可观测链路。

任何新增功能先对照本清单。超过 MVP 的想法记录到后续路线，不进入 24 小时范围。

---

## 14. 附录

### 14.1 术语表

| 术语 | 含义 |
|---|---|
| 边车 / sidecar | 用户机器上的独立守护进程，负责采集、诊断、修复、自检 |
| 故障指纹 | `kind:subject:reason` 的结构化标识，病例库的聚合维度 |
| 病例 / case | 一次修复的结果记录，成功失败都记 |
| coach | 按指纹聚合的样本量与成功率 |
| 规则 / rule | 从病例总结出的“这类故障用这个动作”的候选策略，有阶段与门禁 |
| 守护事件 / guardian | 边车生命周期与探针状态变化的事件 |
| 命令 / command | 云端下发给边车的 `diagnose` 或 `repair` 指令 |
| ack | 边车在租约内认领命令的动作；超时重投，耗尽后任务失败 |
| boot_id | 边车状态代际标识，状态目录重建时更新 |
| outbox | 上报失败事件的本地队列 |
| 快照 / snapshot | 修复前的配置副本，最多保留 5 份 |
| 降级 | AI 不可用时静默切换到模板诊断 |
| 影子规则 / shadow | 预留阶段，用于并行对比，本期不实现 |

### 14.2 数据字典速查

| 结构 | 关键字段 |
|---|---|
| 事件 | `instance_id, boot_id, seq, ts, severity, source, type, payload` |
| 指纹 | `fingerprint, kind, subject, detail` |
| 任务 | `task_id, signature, status, card, evidence, verification, result_detail` |
| 病例 | `case_id, signature, action, engine, outcome, verification_ok, elapsed_ms` |
| coach | `fingerprint, sample_size, success_rate, best_action, case_ids` |
| 规则 | `rule_id, kind, fingerprint, action, stage, sample_size, success_rate` |
| 审计 | `kind, summary, detail_json, ts` |
| 命令 | `kind, command_id, task_id, signature, deadline_ts`（修复命令多 `action`/`action_params`） |

### 14.3 端口与路径速查

| 项 | 值 |
|---|---|
| 云端 | `http://127.0.0.1:4100` |
| 控制台 | `http://127.0.0.1:5173` |
| 模拟器 | `http://127.0.0.1:4200` |
| 边车 | `http://127.0.0.1:18791` |
| 隔离 Gateway | `http://127.0.0.1:18790` |
| 测试容器 Gateway | `http://127.0.0.1:18800` |
| 边车状态 | `~/.clawops/sidecar/` |
| 隔离环境状态 | `tools/env/runtime/` |
| 云端数据 | `./data/clawops.sqlite`（Docker 内 `/data`） |

### 14.4 常见问题（FAQ）

**为什么不用 WebSocket？**
24 小时内短轮询足够，服务端实现和调试成本更低；命令通道只需要单向低延迟。
当前接口立即返回，不是服务端挂起的长轮询。

**为什么云端用 SQLite？**
零运维、单文件、演示可拷贝。多实例聚合在 24 小时内不是瓶颈。

**为什么前端不自己推断原因？**
诊断必须可审计、可复现。卡片是云端/边车的结论，前端只渲染，避免两套逻辑。

**为什么离线判定是 30 秒？**
演示节奏需要快速反馈；生产可以调大。阈值是常量，不是硬编码在各处。

**边车被杀掉会怎样？**
插件启动时会自动拉起边车；崩溃后的持续看护仍待后续加固。边车不在时上游会看到实例
`offline` 或心跳过期。已 ack 但未完成的任务会按租约重投，超过尝试次数后失败。

**为什么修复失败也要写病例？**
失败样本能降低错误修法的置信度，也是“这个规则不靠谱”的证据。

**为什么规则不自动上线？**
一条错误规则会影响所有实例。`draft → active` 的样本与成功率门禁是最小成本
的防护，`retired` 提供回滚。

**边车会不会读到用户聊天？**
不会。它只读健康状态、工具调用元数据、脱敏错误摘要；`redact.ts` 是出端闸门，
回归测试覆盖 Key、Bearer、JSON 键值、JWT、URL 凭据与绝对路径。

**演示时能说自己“会自学习”吗？**
可以说“从历史病例学习”，不能暗示模型训练或权重更新。措辞见 4.3.4。

### 14.5 变更记录（v1 → v2）

| 项目 | v1 | v2 |
|---|---|---|
| 客户端 | 插件承担采集/诊断/修复 | 插件薄转发 + 独立边车 |
| 事件类型 | `channel_error` / `startup_failure` / `tool_loop` / `subagent_stuck` | 统一 `fault` + `signature` |
| 新增事件 | — | `guardian` |
| 去重 | 无 | `(instance_id, boot_id, seq)` |
| 命令通道 | 只有修复指令，轮询即标记下发 | `diagnose`/`repair` + 显式 ack |
| 诊断证据 | 无 | `evidence`（样本量、成功率、规则） |
| 学习能力 | 无 | 病例库 + coach + 规则蒸馏 |
| 修复判定 | 只看 `ok` | `ok && verification.ok` |
| 云端表 | instances/events/tasks/audit | 增加 cases/rules，任务与事件扩字段 |
| 任务编号 | T03–T15 | T03–T23（含边车、病例库与五类扩展场景） |

### 14.6 2026-12-04 审计整改

- outbox 改为先落盘、Promise 链串行、队首失败即停止，避免断线后旧事件被新事件覆盖。
- 健康心跳不再清除活动故障；空渠道列表只表示未知。
- 命令引入租约与 `redrive`，ack 同时校验 `instance_id` 和 `command_id`。
- 诊断/修复结果做深度校验和实例归属检查，病例保存真实 `engine`。
- 脱敏增加 JSON 键值、JWT、URL 凭据与更多路径形式。
- 云端增加可重复执行的 schema 迁移。
- 本地诊断 agent 选用 Pi 1.8.0，Node.js 要求提升至 `>=22.19.0`。
- 真实插件钩子、云端业务 API、响应式控制台与四条修复 runbook 已完成。
- 渠道、配置、技能、子 agent 四场景完成真实环境闭环，见验收记录。
- 控制台统一为全功能响应式 Web（桌面/平板/手机），确认入口统一在控制台内。
- 渠道修复增加 `last-good.json` 健康快照与坏渠道指纹黑名单，避免恢复较新的坏凭据。
- 修复已 ack 但租约时间为空时命令不再重投的问题，真实云端与模拟器行为一致。
- 无历史病例时按故障指纹前缀检索通用规则；故障、守护与恢复事件属性统一脱敏。
- Windows 隔离环境 `-Reset` 兼容插件 capture 长路径清理。
- E2E 边车继承完整 `OPENCLAW_*` 隔离环境，避免修复器误拉默认实例；配置场景已复测通过。
- 增加账号注册/登录、HttpOnly 会话、实例归属、一次性接入令牌与令牌轮换。
- 云端按用户隔离实例、任务、事件、审计、病例和统计；边车请求必须携带实例 Bearer 令牌。
- 增加控制台登录页、受保护路由和“接入 OpenClaw”向导，以及本机接入脚本 `tools/onboard/connect.ps1`。
- 接入脚本与运行依赖打包后由云端按实例令牌下发，用户无需克隆源码仓库。
- 当前共有 63 个后端/单元测试与 19 个控制台测试（合计 82 个独立用例），并配置 GitHub Actions。
