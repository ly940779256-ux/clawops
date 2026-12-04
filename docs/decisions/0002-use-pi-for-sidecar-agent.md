# ADR 0002：边车诊断 agent 使用 Pi

- 状态：已接受（2026-12-04）
- 影响：T06 本地诊断实现方式、Node.js 版本要求、边车依赖

## 背景

ADR 0001 把边车定位为本地诊断与修复核心，但没有指定 agent 运行时。
如果为 ClawOps 手写一套模型流式调用、工具循环、状态管理和错误处理，
T06 会同时承担业务接入和基础设施两遍工作。

## 决策

边车诊断 agent 使用官方 Pi TypeScript SDK：

- `@earendil-works/pi-agent-core`：agent 循环、状态和工具调用边界。
- `@earendil-works/pi-ai`：DeepSeek provider、模型目录、用量与错误抽象。
- 两个依赖固定为 `1.8.0`，不使用旧的 `@mariozechner/*` 包名。

Pi 的模型目录与 OpenClaw 的模型名称并不完全相同。当前默认模型为
`deepseek-flash`，可选 `deepseek-v4-pro`；不要直接沿用旧配置中的
`deepseek-chat` / `deepseek-reasoner`。

## 接入边界

- Pi 只运行在用户机器的边车进程内，模型 Key 通过 provider 的环境变量
  （如 `DEEPSEEK_API_KEY`）读取，不进入仓库、日志或云端。
- 当前已验证真实 DeepSeek 调用与模板降级；真实调用会记录 provider 返回的 token
  与 cost，诊断阶段仍然不启用任何工具。
- 诊断阶段 `tools=[]`，系统提示词只允许输出契约卡片 JSON；即使未来增加
  工具，`beforeToolCall` 也必须默认拒绝。
- 工具执行使用 `sequential`，禁止 Pi 自带的任意 shell、文件写入和自动修复。
- Pi 官方明确不提供完整权限沙箱，因此权限边界由 ClawOps 自己负责：
  回环监听、脱敏、动作白名单、确认后执行、超时与审计都不能交给模型决定。
- 用户确认发生在云端，Pi 不能自行发起或批准修复命令。

## Node.js 与依赖

Pi 1.8.0 要求 Node.js `>=22.19.0`，项目 engines 同步提升。Docker 运行时使用
Node 24，本地和 CI 也使用满足该约束的版本。

## 降级与测试

- Pi 不可用、模型无凭据、超时或输出不符合卡片契约时，静默使用模板卡片，
  `engine=template`，不得假报 AI 成功。
- 单元测试只验证 provider、模型 ID、空工具集和护栏，不调用真实模型。
- 真实模型验收必须单独记录 token 与金额，不能用模拟数据冒充。
