# 诊断模板

模板源文件位于 `packages/contract/src/mock-data.ts` 的
`DIAGNOSIS_TEMPLATES`。AI 诊断失败时必须静默降级为对应模板。

| 场景 | 标题 | 原因 | 影响 | 建议 | 风险 | 动作 |
|---|---|---|---|---|---|---|
| 渠道掉线 | 你的飞书渠道掉线了 | 授权 token 过期 | 飞书消息无法收发 | 重新授权即可恢复 | low | `reconnect_channel` |
| 配置改坏 | 龙虾启动失败了 | 最近的配置修改有错误 | 龙虾当前无法工作 | 恢复到之前可用的配置版本 | medium | `rollback_config` |
| 技能崩溃循环 | daily-report 技能反复出错 | 该技能连续 6 次执行失败 | 正在拖垮其他任务 | 先停用它，不影响其他功能 | medium | `disable_skill` |
| 子 agent 卡死 | 一个后台任务卡住了 | 运行超过 5 分钟没有结束且持续消耗额度 | 正在持续消耗你的模型费用 | 立即终止它 | high | `kill_subagent` |

## 降级规则

1. 仅接受完整 JSON，字段为 `title/reason/impact/suggestion/risk/action/action_params`。
2. JSON 解析失败、缺字段或动作非法时使用对应场景模板。
3. 无论来源是 AI 还是模板，都上报 `diag_result`，`engine` 标为 `ai` 或 `template`。
4. 模板不包含原始日志、密钥或其他用户隐私。
