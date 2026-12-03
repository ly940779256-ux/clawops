import type { DiagnosisCard } from "./diagnosis.ts";
import type {
  EventType,
  HeartbeatPayload,
  Severity,
  UplinkEvent,
} from "./events.ts";
import type { RepairAction, RepairScenario } from "./tasks.ts";

export const MOCK_INSTANCE_ID = "demo-01";

export const MOCK_HEARTBEAT: HeartbeatPayload & {
  instance_id: string;
  type: EventType;
  severity: Severity;
} = {
  instance_id: MOCK_INSTANCE_ID,
  type: "heartbeat",
  severity: "info",
  channels: [{ name: "飞书", ok: true }],
  active_sessions: 1,
  gateway_ok: true,
};

const channelCard: DiagnosisCard = {
  title: "你的飞书渠道掉线了",
  reason: "授权 token 过期",
  impact: "飞书消息无法收发",
  suggestion: "重新授权即可恢复",
  risk: "low",
  action: "reconnect_channel",
  action_params: { channel: "飞书" },
};

const configCard: DiagnosisCard = {
  title: "龙虾启动失败了",
  reason: "最近的配置修改有错误",
  impact: "龙虾当前无法工作",
  suggestion: "恢复到之前可用的配置版本",
  risk: "medium",
  action: "rollback_config",
  action_params: {},
};

const skillLoopCard: DiagnosisCard = {
  title: "daily-report 技能反复出错",
  reason: "该技能连续 6 次执行失败",
  impact: "正在拖垮其他任务",
  suggestion: "先停用它，不影响其他功能",
  risk: "medium",
  action: "disable_skill",
  action_params: { skill: "daily-report" },
};

const subagentCard: DiagnosisCard = {
  title: "一个后台任务卡住了",
  reason: "运行超过 5 分钟没有结束且持续消耗额度",
  impact: "正在持续消耗你的模型费用",
  suggestion: "立即终止它",
  risk: "high",
  action: "kill_subagent",
  action_params: { subagent_id: "sub-demo-stuck" },
};

export const DIAGNOSIS_TEMPLATES: Record<RepairScenario, DiagnosisCard> = {
  channel: channelCard,
  config: configCard,
  skill_loop: skillLoopCard,
  subagent: subagentCard,
};

export interface DemoScenarioDefinition {
  id: string;
  scenario: RepairScenario;
  action: RepairAction;
  title: string;
  event: Omit<UplinkEvent, "ts">;
  card: DiagnosisCard;
  repairDetail: string;
}

export const DEMO_SCENARIOS: Record<"1" | "2" | "3" | "4", DemoScenarioDefinition> =
  {
    "1": {
      id: "1",
      scenario: "channel",
      action: "reconnect_channel",
      title: "渠道掉线",
      event: {
        instance_id: MOCK_INSTANCE_ID,
        type: "channel_error",
        severity: "warn",
        payload: { channel: "飞书", reason: "授权 token 过期" },
      },
      card: channelCard,
      repairDetail: "飞书渠道重新授权并重连成功",
    },
    "2": {
      id: "2",
      scenario: "config",
      action: "rollback_config",
      title: "配置改坏",
      event: {
        instance_id: MOCK_INSTANCE_ID,
        type: "startup_failure",
        severity: "critical",
        payload: {
          doctor_output: "Invalid config: gateway.mode is missing",
          config_path: "~/.openclaw/openclaw.json",
        },
      },
      card: configCard,
      repairDetail: "已回滚到最近一次可用配置并重启成功",
    },
    "3": {
      id: "3",
      scenario: "skill_loop",
      action: "disable_skill",
      title: "技能崩溃循环",
      event: {
        instance_id: MOCK_INSTANCE_ID,
        type: "tool_loop",
        severity: "warn",
        payload: {
          skill: "daily-report",
          tool: "exec",
          fail_count: 6,
          window_sec: 60,
        },
      },
      card: skillLoopCard,
      repairDetail: "daily-report 已停用，60 秒内无新增失败",
    },
    "4": {
      id: "4",
      scenario: "subagent",
      action: "kill_subagent",
      title: "子 agent 卡死",
      event: {
        instance_id: MOCK_INSTANCE_ID,
        type: "subagent_stuck",
        severity: "critical",
        payload: {
          subagent_id: "sub-demo-stuck",
          spawned_sec_ago: 360,
          tokens_since_spawn: 12500,
        },
      },
      card: subagentCard,
      repairDetail: "后台任务 sub-demo-stuck 已终止，停止消耗额度",
    },
  };
