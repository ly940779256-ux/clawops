import type { DiagnosisCard } from "./diagnosis.ts";
import type {
  FaultEvent,
  FaultKind,
  FaultSignature,
  HeartbeatPayload,
} from "./events.ts";
import { fingerprintFor } from "./events.ts";

export const MOCK_INSTANCE_ID = "demo-01";

export const SIDECAR_VERSION = "0.2.0";

export const MOCK_HEARTBEAT: HeartbeatPayload = {
  gateway_ok: true,
  plugin_connected: true,
  channels: [{ name: "飞书", ok: true }],
  active_sessions: 1,
  sidecar: {
    pid: 4242,
    version: SIDECAR_VERSION,
    uptime_sec: 3600,
    restarts: 0,
    outbox_depth: 0,
    last_fault_ts: null,
  },
};

export const TEMPLATE_CARDS: Record<FaultKind, (subject: string) => DiagnosisCard> =
  {
    channel: () => ({
      title: "你的飞书渠道掉线了",
      reason: "授权 token 过期",
      impact: "飞书消息无法收发",
      suggestion: "重新授权即可恢复",
      risk: "low",
      action: "reconnect_channel",
      action_params: { channel: "飞书" },
    }),
    config: () => ({
      title: "龙虾启动失败了",
      reason: "最近的配置修改有错误",
      impact: "龙虾当前无法工作",
      suggestion: "恢复到之前可用的配置版本",
      risk: "medium",
      action: "rollback_config",
      action_params: {},
    }),
    gateway_down: () => ({
      title: "龙虾的后台进程失联了",
      reason: "Gateway 进程已退出且没有自动拉起",
      impact: "龙虾完全无法工作",
      suggestion: "由边车重启到最近可用的配置",
      risk: "medium",
      action: "rollback_config",
      action_params: {},
    }),
    skill_loop: (subject) => ({
      title: `${subject} 技能反复出错`,
      reason: "该技能连续 6 次执行失败",
      impact: "正在拖垮其他任务",
      suggestion: "先停用它，不影响其他功能",
      risk: "medium",
      action: "disable_skill",
      action_params: { skill: subject },
    }),
    subagent: (subject) => ({
      title: "一个后台任务卡住了",
      reason: "运行超过 5 分钟没有结束且持续消耗额度",
      impact: "正在持续消耗你的模型费用",
      suggestion: "立即终止它",
      risk: "high",
      action: "kill_subagent",
      action_params: { subagent_id: subject },
    }),
    message_delivery: () => ({
      title: "消息回复链路异常",
      reason: "消息在接收、生成或投递阶段停滞",
      impact: "用户可能收不到回复，或无法确认回复是否送达",
      suggestion: "查看消息停留阶段；确认恢复前不要补发",
      risk: "medium",
      action: "notify_only",
      action_params: {},
    }),
    automation: () => ({
      title: "定时任务或队列异常",
      reason: "任务未按计划执行、结果未交付或队列持续阻塞",
      impact: "提醒和自动化结果可能延迟或缺失",
      suggestion: "先核对执行历史与投递状态，不要直接补跑",
      risk: "medium",
      action: "notify_only",
      action_params: {},
    }),
    resource: () => ({
      title: "实例资源或性能异常",
      reason: "磁盘、WAL、内存、事件循环或进程稳定性持续异常",
      impact: "实例可能卡顿、崩溃或无法启动",
      suggestion: "查看持续窗口和资源证据，再决定是否清理或重启",
      risk: "high",
      action: "notify_only",
      action_params: {},
    }),
    upgrade: () => ({
      title: "升级或版本兼容异常",
      reason: "更新预检、版本切换、Schema 或插件兼容检查异常",
      impact: "实例可能无法启动，或核心正常但插件不可用",
      suggestion: "按更新记录和恢复点处置，不要直接回滚数据库",
      risk: "high",
      action: "notify_only",
      action_params: {},
    }),
    dependency: () => ({
      title: "关键依赖链路异常",
      reason: "Provider、插件、Worker 或网络分段持续失败",
      impact: "模型调用、消息投递或任务执行可能失败",
      suggestion: "按首个失败阶段定位，不要盲目修改凭据或重启",
      risk: "medium",
      action: "notify_only",
      action_params: {},
    }),
  };

export function templateCard(signature: FaultSignature): DiagnosisCard {
  const card = TEMPLATE_CARDS[signature.kind](signature.subject);
  return card.action === "notify_only"
    ? { ...card, reason: signature.detail }
    : card;
}

export interface DemoScenarioDefinition {
  id: "1" | "2" | "3" | "4" | "5";
  title: string;
  fault: Omit<
    FaultEvent,
    "ts" | "seq" | "instance_id" | "source" | "boot_id"
  >;
  repairDetail: string;
  verification: { name: string; detail: string }[];
}

const channelSignature: FaultSignature = {
  fingerprint: fingerprintFor("channel", "feishu", "token expired"),
  kind: "channel",
  subject: "feishu",
  detail: "飞书授权 token 已过期",
};

const configSignature: FaultSignature = {
  fingerprint: fingerprintFor("config", "openclaw.json", "invalid json"),
  kind: "config",
  subject: "openclaw.json",
  detail: "配置文件不是合法 JSON",
};

const skillLoopSignature: FaultSignature = {
  fingerprint: fingerprintFor("skill_loop", "daily-report", "exec failed"),
  kind: "skill_loop",
  subject: "daily-report",
  detail: "exec 工具连续失败",
};

const subagentSignature: FaultSignature = {
  fingerprint: fingerprintFor("subagent", "sub-demo-stuck", "idle tokens"),
  kind: "subagent",
  subject: "sub-demo-stuck",
  detail: "子任务长时间无产出但持续消耗 token",
};

const gatewayDownSignature: FaultSignature = {
  fingerprint: fingerprintFor("gateway_down", "gateway", "process exit"),
  kind: "gateway_down",
  subject: "gateway",
  detail: "Gateway 进程已退出且没有自动拉起",
};

export const DEMO_SCENARIOS: Record<
  DemoScenarioDefinition["id"],
  DemoScenarioDefinition
> = {
  "1": {
    id: "1",
    title: "渠道掉线",
    fault: {
      type: "fault",
      severity: "warn",
      signature: channelSignature,
      payload: {
        evidence: [
          "飞书 webhook 返回 401",
          "最近一次成功收发在 2 小时前",
        ],
        occurrences: 3,
        window_sec: 60,
        attributes: { channel: "飞书" },
      },
    },
    repairDetail: "飞书渠道重新授权并重连成功",
    verification: [
      { name: "渠道连通性", detail: "webhook 返回 200" },
      { name: "收发自检", detail: "测试消息已送达" },
    ],
  },
  "2": {
    id: "2",
    title: "配置改坏",
    fault: {
      type: "fault",
      severity: "critical",
      signature: configSignature,
      payload: {
        evidence: [
          "doctor: invalid config, gateway.mode is missing",
          "启动日志最后一行是 JSON 解析错误",
        ],
        occurrences: 1,
        window_sec: 60,
        attributes: { config_path: "~/.openclaw/openclaw.json" },
      },
    },
    repairDetail: "已回滚到最近一次可用配置并重启成功",
    verification: [
      { name: "配置可解析", detail: "回滚到快照 snapshot-0003" },
      { name: "Gateway 健康", detail: "/healthz 返回 200" },
    ],
  },
  "3": {
    id: "3",
    title: "技能崩溃循环",
    fault: {
      type: "fault",
      severity: "warn",
      signature: skillLoopSignature,
      payload: {
        evidence: [
          "工具 exec 在 60 秒内失败 6 次",
          "错误堆栈指向 daily-report 技能",
        ],
        occurrences: 6,
        window_sec: 60,
        attributes: { skill: "daily-report", tool: "exec" },
      },
    },
    repairDetail: "daily-report 已停用，60 秒内无新增失败",
    verification: [
      { name: "技能已禁用", detail: "skills.entries.daily-report.enabled=false" },
      { name: "失败计数归零", detail: "窗口内新增失败 0 次" },
    ],
  },
  "4": {
    id: "4",
    title: "子 agent 卡死",
    fault: {
      type: "fault",
      severity: "critical",
      signature: subagentSignature,
      payload: {
        evidence: [
          "子任务已运行 360 秒无产出",
          "期间消耗 12500 tokens",
        ],
        occurrences: 1,
        window_sec: 300,
        attributes: { spawned_sec_ago: 360, tokens_since_spawn: 12500 },
      },
    },
    repairDetail: "后台任务 sub-demo-stuck 已终止，停止消耗额度",
    verification: [
      { name: "子任务已退出", detail: "进程树中不再存在" },
      { name: "额度停止消耗", detail: "tokens 增量归零" },
    ],
  },
  "5": {
    id: "5",
    title: "整个龙虾挂掉",
    fault: {
      type: "fault",
      severity: "critical",
      signature: gatewayDownSignature,
      payload: {
        evidence: [
          "Gateway /healthz 连续 2 次无响应",
          "gateway 端口已无监听进程",
        ],
        occurrences: 2,
        window_sec: 30,
        attributes: { port: 18789 },
      },
    },
    repairDetail: "已回滚到最近一次可用配置并重启 Gateway",
    verification: [
      { name: "Gateway 健康", detail: "/healthz 返回 200" },
      { name: "插件连接", detail: "clawops-agent 已重新接入" },
    ],
  },
};

export const HISTORY_SIGNATURES = {
  channel: channelSignature,
  config: configSignature,
  skillLoop: skillLoopSignature,
  subagent: subagentSignature,
  gatewayDown: gatewayDownSignature,
} as const;
