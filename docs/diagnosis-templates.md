# 诊断模板

模板源文件位于 `packages/contract/src/mock-data.ts` 的 `TEMPLATE_CARDS`，按
`FaultKind` 索引。边车的本地诊断在模型不可用、超时或输出非法时必须静默降级为
对应模板。

| kind | 标题 | 原因 | 影响 | 建议 | 风险 | 动作 |
|---|---|---|---|---|---|---|
| `channel` | 你的飞书渠道掉线了 | 授权 token 过期 | 飞书消息无法收发 | 重新授权即可恢复 | low | `reconnect_channel` |
| `config` | 龙虾启动失败了 | 最近的配置修改有错误 | 龙虾当前无法工作 | 恢复到之前可用的配置版本 | medium | `rollback_config` |
| `gateway_down` | 龙虾的后台进程失联了 | Gateway 进程已退出且没有自动拉起 | 龙虾完全无法工作 | 由边车重启到最近可用的配置 | medium | `rollback_config` |
| `skill_loop` | `{技能}` 技能反复出错 | 该技能连续 6 次执行失败 | 正在拖垮其他任务 | 先停用它，不影响其他功能 | medium | `disable_skill` |
| `subagent` | 一个后台任务卡住了 | 运行超过 5 分钟没有结束且持续消耗额度 | 正在持续消耗你的模型费用 | 立即终止它 | high | `kill_subagent` |

## 诊断证据

`diag_result.evidence` 由三部分组成，前端只渲染不推断：

- `sample_size` / `success_rate`：同指纹历史病例的样本量与成功率。
- `case_ids`：被检索到的最近病例，最多 5 条。
- `matched_rule_id`：命中的 `active` 规则；没有则为 `null`。

置信度规则：

| 条件 | confidence | 稳定 engine |
|---|---|---|
| 样本 ≥ 5 且成功率 ≥ 0.8 | `high` | `retrieval` |
| 样本 ≥ 2 | `medium` | `retrieval` |
| 其余 | `low` | `template` |

## Pi 诊断

T06 使用 `@earendil-works/pi-agent-core` 与 `@earendil-works/pi-ai`。默认模型 ID 为
`deepseek-flash`，可选 `deepseek-v4-pro`；模型名必须来自 Pi 模型目录，不要沿用
`deepseek-chat` / `deepseek-reasoner`。诊断 agent 不允许工具调用，失败时按上述规则
降级模板。

## 降级规则

1. 仅接受完整 JSON，字段为
   `title/reason/impact/suggestion/risk/action/action_params`。
2. JSON 解析失败、缺字段或动作非法时使用对应场景模板。
3. 无论来源是 agent、检索还是模板，都上报 `diag_result`，并如实标注
   `engine`。
4. 模板不包含原始日志、密钥或其他用户隐私；证据字段只接受边车脱敏后的内容。
