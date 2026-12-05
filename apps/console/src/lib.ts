import {
  ACTION_LABEL,
  CONFIDENCES,
  ENGINES,
  FAULT_KINDS,
  KIND_LABEL,
  REPAIR_ACTIONS,
  RULE_STAGES,
  isDiagnosisCard,
  type CaseCoach,
  type CaseRecord,
  type DetectionRule,
  type DiagnosisCard,
  type DiagnosisConfidence,
  type DiagnosisEngine,
  type DiagnosisEvidence,
  type FaultKind,
  type FaultSignature,
  type RepairAction,
  type RepairTask,
  type RepairVerification,
  type RuleStage,
  type TaskStatus,
  type VerificationCheck,
} from "@clawops/contract";

export type InstanceStatus =
  | "online"
  | "warn"
  | "critical"
  | "offline"
  | "unknown";

export interface InstanceView {
  instance_id: string;
  display_name: string;
  created_ts: number;
  status: InstanceStatus;
  last_heartbeat_ts: number | null;
  channels: { name: string; ok: boolean }[];
  sidecar: {
    pid: number;
    version: string;
    uptime_sec: number;
    restarts: number;
    outbox_depth: number;
    last_fault_ts: number | null;
    last_seen_ts: number;
    gateway_ok: boolean;
    plugin_connected: boolean;
  } | null;
  pending_tasks: number;
}

export interface AuditEntry {
  id: number;
  instance_id: string;
  task_id: string | null;
  kind: string;
  summary: string;
  detail_json: unknown;
  ts: number;
}

export interface TaskDetail extends RepairTask {
  audits: AuditEntry[];
  cases: CaseRecord[];
  coach: CaseCoach;
}

export interface Stats {
  cases_total: number;
  success_rate: number | null;
  signatures_known: number;
  rules: { active: number; draft: number; shadow: number; retired: number };
  tasks_total: number;
  faults_total: number;
}

export interface InstanceEvent {
  id: number;
  instance_id: string;
  type: string;
  severity: string;
  source: string;
  boot_id: string;
  seq: number;
  payload: unknown;
  ts: number;
}

const TASK_STATUSES: readonly TaskStatus[] = [
  "detected",
  "diagnosing",
  "pending_confirm",
  "confirmed",
  "executing",
  "succeeded",
  "failed",
  "cancelled",
];

const INSTANCE_STATUSES: readonly InstanceStatus[] = [
  "online",
  "warn",
  "critical",
  "offline",
  "unknown",
];

function recordOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function stringOf(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function numberOr(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function boolOf(value: unknown): boolean {
  return value === true;
}

function rateOrNull(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1
    ? value
    : null;
}

function instanceStatusOf(value: unknown): InstanceStatus {
  return typeof value === "string" &&
    INSTANCE_STATUSES.includes(value as InstanceStatus)
    ? (value as InstanceStatus)
    : "unknown";
}

function taskStatusOf(value: unknown): TaskStatus {
  return typeof value === "string" &&
    TASK_STATUSES.includes(value as TaskStatus)
    ? (value as TaskStatus)
    : "detected";
}

function faultKindOf(value: unknown): FaultKind {
  return typeof value === "string" && FAULT_KINDS.includes(value as FaultKind)
    ? (value as FaultKind)
    : "channel";
}

function repairActionOf(value: unknown): RepairAction {
  return typeof value === "string" &&
    REPAIR_ACTIONS.includes(value as RepairAction)
    ? (value as RepairAction)
    : "reconnect_channel";
}

function engineOf(value: unknown): DiagnosisEngine | undefined {
  return typeof value === "string" &&
    ENGINES.includes(value as DiagnosisEngine)
    ? (value as DiagnosisEngine)
    : undefined;
}

function ruleStageOf(value: unknown): RuleStage {
  return typeof value === "string" && RULE_STAGES.includes(value as RuleStage)
    ? (value as RuleStage)
    : "draft";
}

function confidenceOf(value: unknown): DiagnosisConfidence {
  return typeof value === "string" &&
    CONFIDENCES.includes(value as DiagnosisConfidence)
    ? (value as DiagnosisConfidence)
    : "low";
}

function normalizeSignature(value: unknown): FaultSignature {
  const row = recordOf(value);
  return {
    fingerprint: stringOf(row.fingerprint),
    kind: faultKindOf(row.kind),
    subject: stringOf(row.subject),
    detail: stringOf(row.detail),
  };
}

function normalizeCard(value: unknown): DiagnosisCard | undefined {
  return isDiagnosisCard(value) ? value : undefined;
}

function normalizeEvidence(value: unknown): DiagnosisEvidence | undefined {
  const row = recordOf(value);
  if (Object.keys(row).length === 0) return undefined;
  return {
    sample_size: numberOr(row.sample_size),
    success_rate: rateOrNull(row.success_rate),
    case_ids: arrayOf(row.case_ids).filter(
      (entry): entry is string => typeof entry === "string",
    ),
    matched_rule_id: stringOrNull(row.matched_rule_id),
    confidence: confidenceOf(row.confidence),
  };
}

function normalizeVerification(value: unknown): RepairVerification | undefined {
  const row = recordOf(value);
  if (Object.keys(row).length === 0) return undefined;
  const checks: VerificationCheck[] = arrayOf(row.checks).map((entry) => {
    const check = recordOf(entry);
    const normalized: VerificationCheck = {
      name: stringOf(check.name, "检查项"),
      ok: boolOf(check.ok),
    };
    if (typeof check.detail === "string") normalized.detail = check.detail;
    return normalized;
  });
  return {
    ok: boolOf(row.ok),
    checks,
    gateway_ok: boolOf(row.gateway_ok),
    elapsed_ms: numberOr(row.elapsed_ms),
  };
}

export function normalizeInstance(value: unknown): InstanceView {
  const row = recordOf(value);
  const sidecarValue = row.sidecar;
  const sidecarRow = recordOf(sidecarValue);
  const hasSidecar =
    sidecarValue !== null &&
    typeof sidecarValue === "object" &&
    !Array.isArray(sidecarValue);
  return {
    instance_id: stringOf(row.instance_id),
    display_name: stringOf(row.display_name),
    created_ts: numberOr(row.created_ts),
    status: instanceStatusOf(row.status),
    last_heartbeat_ts: numberOrNull(row.last_heartbeat_ts),
    channels: arrayOf(row.channels).map((entry) => {
      const channel = recordOf(entry);
      return {
        name: stringOf(channel.name, "未知渠道"),
        ok: boolOf(channel.ok),
      };
    }),
    sidecar: hasSidecar
      ? {
          pid: numberOr(sidecarRow.pid),
          version: stringOf(sidecarRow.version, "—"),
          uptime_sec: numberOr(sidecarRow.uptime_sec),
          restarts: numberOr(sidecarRow.restarts),
          outbox_depth: numberOr(sidecarRow.outbox_depth),
          last_fault_ts: numberOrNull(sidecarRow.last_fault_ts),
          last_seen_ts: numberOr(sidecarRow.last_seen_ts),
          gateway_ok: boolOf(sidecarRow.gateway_ok),
          plugin_connected: boolOf(sidecarRow.plugin_connected),
        }
      : null,
    pending_tasks: numberOr(row.pending_tasks),
  };
}

export function normalizeStats(value: unknown): Stats {
  const row = recordOf(value);
  const rules = recordOf(row.rules);
  return {
    cases_total: numberOr(row.cases_total),
    success_rate: rateOrNull(row.success_rate),
    signatures_known: numberOr(row.signatures_known),
    rules: {
      active: numberOr(rules.active),
      draft: numberOr(rules.draft),
      shadow: numberOr(rules.shadow),
      retired: numberOr(rules.retired),
    },
    tasks_total: numberOr(row.tasks_total),
    faults_total: numberOr(row.faults_total),
  };
}

export function normalizeTask(value: unknown): RepairTask {
  const row = recordOf(value);
  const task: RepairTask = {
    task_id: stringOf(row.task_id),
    instance_id: stringOf(row.instance_id),
    signature: normalizeSignature(row.signature),
    status: taskStatusOf(row.status),
    created_ts: numberOr(row.created_ts),
    updated_ts: numberOr(row.updated_ts),
  };
  const card = normalizeCard(row.card);
  if (card) task.card = card;
  const evidence = normalizeEvidence(row.evidence);
  if (evidence) task.evidence = evidence;
  const engine = engineOf(row.engine);
  if (engine) task.engine = engine;
  if (typeof row.result_detail === "string") {
    task.result_detail = row.result_detail;
  }
  const verification = normalizeVerification(row.verification);
  if (verification) task.verification = verification;
  return task;
}

export function normalizeAudit(value: unknown, fallbackId = 0): AuditEntry {
  const row = recordOf(value);
  return {
    id: numberOr(row.id, fallbackId),
    instance_id: stringOf(row.instance_id),
    task_id: stringOrNull(row.task_id),
    kind: stringOf(row.kind, "unknown"),
    summary: stringOf(row.summary),
    detail_json: row.detail_json ?? null,
    ts: numberOr(row.ts),
  };
}

export function normalizeCase(value: unknown, fallbackIndex = 0): CaseRecord {
  const row = recordOf(value);
  return {
    case_id: stringOf(row.case_id, `case-${fallbackIndex}`),
    signature: normalizeSignature(row.signature),
    instance_id: stringOf(row.instance_id),
    task_id: stringOf(row.task_id),
    card_title: stringOf(row.card_title, "未命名病例"),
    action: repairActionOf(row.action),
    action_params: recordOf(row.action_params),
    engine: engineOf(row.engine) ?? "template",
    outcome: row.outcome === "succeeded" ? "succeeded" : "failed",
    verification_ok: boolOf(row.verification_ok),
    elapsed_ms: numberOr(row.elapsed_ms),
    created_ts: numberOr(row.created_ts),
  };
}

export function normalizeRule(value: unknown, fallbackIndex = 0): DetectionRule {
  const row = recordOf(value);
  return {
    rule_id: stringOf(row.rule_id, `rule-${fallbackIndex}`),
    kind: faultKindOf(row.kind),
    fingerprint: stringOrNull(row.fingerprint),
    action: repairActionOf(row.action),
    stage: ruleStageOf(row.stage),
    sample_size: numberOr(row.sample_size),
    success_rate: rateOrNull(row.success_rate),
    created_ts: numberOr(row.created_ts),
    promoted_ts: numberOrNull(row.promoted_ts),
    note: stringOf(row.note),
  };
}

export function normalizeCoach(value: unknown): CaseCoach {
  const row = recordOf(value);
  return {
    fingerprint: stringOf(row.fingerprint),
    sample_size: numberOr(row.sample_size),
    success_rate: rateOrNull(row.success_rate),
    best_action:
      typeof row.best_action === "string" &&
      REPAIR_ACTIONS.includes(row.best_action as RepairAction)
        ? (row.best_action as RepairAction)
        : null,
    case_ids: arrayOf(row.case_ids).filter(
      (entry): entry is string => typeof entry === "string",
    ),
    updated_ts: numberOr(row.updated_ts),
  };
}

export function normalizeTaskDetail(
  value: unknown,
  fallbackTaskId: string,
): TaskDetail {
  const row = recordOf(value);
  const task = normalizeTask(value);
  return {
    ...task,
    task_id: task.task_id || fallbackTaskId,
    audits: arrayOf(row.audits).map((entry, index) =>
      normalizeAudit(entry, index),
    ),
    cases: arrayOf(row.cases).map((entry, index) =>
      normalizeCase(entry, index),
    ),
    coach: normalizeCoach(row.coach),
  };
}

export function normalizeInstanceEvent(
  value: unknown,
  fallbackId = 0,
): InstanceEvent {
  const row = recordOf(value);
  return {
    id: numberOr(row.id, fallbackId),
    instance_id: stringOf(row.instance_id),
    type: stringOf(row.type, "unknown"),
    severity: stringOf(row.severity, "info"),
    source: stringOf(row.source, "sidecar"),
    boot_id: stringOf(row.boot_id),
    seq: numberOr(row.seq),
    payload: row.payload ?? {},
    ts: numberOr(row.ts),
  };
}

export function formatTime(
  ts: number | null | undefined,
  locale: "zh" | "en" = "zh",
): string {
  if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0) return "—";
  const date = new Date(ts * 1000);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(locale === "zh" ? "zh-CN" : "en-US", {
    hour12: false,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function formatPercent(
  rate: number | null | undefined,
  digits = 1,
): string {
  if (typeof rate !== "number" || !Number.isFinite(rate)) return "—";
  return `${(rate * 100).toFixed(digits)}%`;
}

export function countOnlineInstances(
  instances: readonly InstanceView[],
): number {
  return instances.filter(
    (instance) =>
      instance.status === "online" ||
      instance.status === "warn" ||
      instance.status === "critical",
  ).length;
}

const SAFE_SCRIPT_INSTANCE = /^[A-Za-z0-9._-]{1,80}$/;
const SAFE_SCRIPT_TOKEN = /^[A-Za-z0-9_-]{8,200}$/;

export interface OnboardScriptInput {
  cloudUrl: string;
  instanceId: string;
  instanceToken: string;
}

export function buildOnboardScript(input: OnboardScriptInput): string {
  const cloud = input.cloudUrl.trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(cloud);
  } catch {
    throw new Error("invalid cloud URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("cloud URL must use http or https");
  }
  if (!SAFE_SCRIPT_INSTANCE.test(input.instanceId)) {
    throw new Error("invalid instance id");
  }
  if (!SAFE_SCRIPT_TOKEN.test(input.instanceToken)) {
    throw new Error("invalid instance token");
  }
  const batchUrl = cloud.replaceAll("%", "%%").replaceAll("'", "''");
  const lines = [
    "@echo off",
    "setlocal",
    `powershell -NoProfile -ExecutionPolicy Bypass -Command "$env:CLAWOPS_INSTANCE_ID='${input.instanceId}'; $env:CLAWOPS_INSTANCE_TOKEN='${input.instanceToken}'; irm '${batchUrl}/install.ps1' | iex"`,
    'set "CODE=%ERRORLEVEL%"',
    'if not "%CODE%"=="0" (',
    "  echo.",
    "  echo [clawops] Onboarding failed with exit code %CODE%.",
    "  pause",
    ")",
    'del "%~f0" >nul 2>&1',
    "exit /b %CODE%",
  ];
  return `${lines.join("\r\n")}\r\n`;
}

export const STATUS_LABEL: Record<TaskStatus, string> = {
  detected: "已检测",
  diagnosing: "诊断中",
  pending_confirm: "待确认",
  confirmed: "已确认",
  executing: "执行中",
  notified: "告警中",
  succeeded: "已修复",
  recovered: "已恢复",
  failed: "失败",
  cancelled: "已取消",
};

export const STATUS_LABEL_EN: Record<TaskStatus, string> = {
  detected: "Detected",
  diagnosing: "Diagnosing",
  pending_confirm: "Awaiting approval",
  confirmed: "Confirmed",
  executing: "Repairing",
  notified: "Alerting",
  succeeded: "Repaired",
  recovered: "Recovered",
  failed: "Failed",
  cancelled: "Cancelled",
};

export const RULE_STAGE_LABEL: Record<RuleStage, string> = {
  draft: "草稿",
  shadow: "影子",
  active: "生效",
  retired: "退役",
};

export const RULE_STAGE_LABEL_EN: Record<RuleStage, string> = {
  draft: "Draft",
  shadow: "Shadow",
  active: "Active",
  retired: "Retired",
};

const KIND_LABEL_EN: Record<FaultKind, string> = {
  channel: "Channel offline",
  config: "Configuration error",
  gateway_down: "Gateway offline",
  skill_loop: "Skill crash loop",
  subagent: "Stuck sub-agent",
  message_delivery: "Message delivery failure",
  automation: "Automation or queue failure",
  resource: "Resource or performance issue",
  upgrade: "Upgrade or compatibility issue",
  dependency: "Dependency failure",
};

const ACTION_LABEL_EN: Record<RepairAction, string> = {
  reconnect_channel: "Reconnect channel",
  rollback_config: "Roll back config and restart",
  disable_skill: "Disable skill",
  kill_subagent: "Stop sub-agent",
  notify_only: "Notify only",
};

export function kindLabel(kind: FaultKind, locale: "zh" | "en"): string {
  return locale === "en" ? KIND_LABEL_EN[kind] : KIND_LABEL[kind];
}

export function actionLabel(
  action: RepairAction,
  locale: "zh" | "en",
): string {
  return locale === "en" ? ACTION_LABEL_EN[action] : ACTION_LABEL[action];
}

const CARD_COPY_EN: Record<
  FaultKind,
  {
    title: (subject: string) => string;
    reason: string;
    impact: string;
    suggestion: string;
  }
> = {
  channel: {
    title: (subject) => `Channel issue: ${subject}`,
    reason: "The channel credentials are invalid or expired.",
    impact: "Messages cannot be sent or received through this channel.",
    suggestion:
      "Reauthorize the channel or restore its last known-good configuration.",
  },
  config: {
    title: () => "OpenClaw failed to start",
    reason: "The current OpenClaw configuration is invalid.",
    impact: "OpenClaw cannot work until the configuration is repaired.",
    suggestion:
      "Restore the last known-good configuration and restart the Gateway.",
  },
  gateway_down: {
    title: () => "OpenClaw is offline",
    reason: "The Gateway process exited and was not restarted automatically.",
    impact: "OpenClaw is completely unavailable.",
    suggestion:
      "Restart the Gateway with the last known-good configuration and verify health.",
  },
  skill_loop: {
    title: (subject) => `Skill keeps failing: ${subject}`,
    reason: "The skill failed repeatedly in a short time window.",
    impact: "Repeated failures are slowing down other work.",
    suggestion:
      "Disable this skill first; other capabilities continue to work.",
  },
  subagent: {
    title: () => "A background task is stuck",
    reason: "It has been running for more than five minutes and keeps using tokens.",
    impact: "It is continuing to consume model budget.",
    suggestion: "Stop the background task now.",
  },
  message_delivery: {
    title: () => "Message delivery is unhealthy",
    reason: "A message stalled during receipt, generation, or delivery.",
    impact: "Users may not receive a reply or know whether it was delivered.",
    suggestion:
      "Inspect the stalled stage; do not resend until recovery is confirmed.",
  },
  automation: {
    title: () => "Automation or queue issue",
    reason:
      "A scheduled task did not run as planned, its result was not delivered, or the queue is blocked.",
    impact: "Reminders and automation results may be delayed or missing.",
    suggestion:
      "Check execution history and delivery state; do not blindly rerun the task.",
  },
  resource: {
    title: () => "Resource or performance issue",
    reason:
      "Disk, WAL, memory, event-loop, or process stability has remained unhealthy.",
    impact: "The instance may become slow, crash, or fail to start.",
    suggestion:
      "Review the sustained evidence before cleaning up or restarting.",
  },
  upgrade: {
    title: () => "Upgrade or compatibility issue",
    reason:
      "A preflight, version switch, schema, or plugin compatibility check failed.",
    impact:
      "The instance may fail to start, or core may run while plugins are unavailable.",
    suggestion:
      "Use update records and recovery points; do not roll back the database directly.",
  },
  dependency: {
    title: () => "Critical dependency failure",
    reason: "A provider, plugin, worker, or network stage keeps failing.",
    impact:
      "Model calls, message delivery, or task execution may fail.",
    suggestion:
      "Locate the first failing stage instead of changing credentials or restarting blindly.",
  },
};

const HAS_HAN = /\p{Script=Han}/u;

export function localizeDiagnosisCard(
  card: DiagnosisCard,
  kind: FaultKind,
  subject: string,
  locale: "zh" | "en",
): DiagnosisCard {
  if (
    locale === "zh" ||
    (!HAS_HAN.test(card.title) &&
      !HAS_HAN.test(card.reason) &&
      !HAS_HAN.test(card.impact) &&
      !HAS_HAN.test(card.suggestion))
  ) {
    return card;
  }
  const copy = CARD_COPY_EN[kind];
  return {
    ...card,
    title: copy.title(subject),
    reason: copy.reason,
    impact: copy.impact,
    suggestion: copy.suggestion,
  };
}

const AUDIT_KIND_LABEL: Record<string, string> = {
  detect: "检测",
  diagnose: "诊断",
  confirm: "确认",
  reject: "取消",
  execute: "执行",
  result: "结果",
  redrive: "重投",
  ai_usage: "AI 用量",
  case: "病例",
  rule: "规则",
  guardian: "守护",
};

const AUDIT_KIND_LABEL_EN: Record<string, string> = {
  detect: "Detection",
  diagnose: "Diagnosis",
  confirm: "Approval",
  reject: "Rejected",
  execute: "Execution",
  result: "Result",
  redrive: "Redelivery",
  ai_usage: "AI usage",
  case: "Case",
  rule: "Rule",
  guardian: "Guardian",
};

export function auditKindLabel(
  kind: string,
  locale: "zh" | "en" = "zh",
): string {
  return (
    (locale === "en" ? AUDIT_KIND_LABEL_EN[kind] : AUDIT_KIND_LABEL[kind]) ??
    kind
  );
}

export type TaskNoticeTone = "info" | "success" | "danger" | "muted";

export interface TaskStatusMessage {
  tone: TaskNoticeTone;
  title: string;
  body: string;
}

export function taskStatusMessage(
  status: TaskStatus,
  verificationOk?: boolean,
  locale: "zh" | "en" = "zh",
): TaskStatusMessage | null {
  const tx = (zh: string, en: string) => (locale === "en" ? en : zh);
  switch (status) {
    case "detected":
    case "diagnosing":
      return {
        tone: "info",
        title: tx("正在诊断", "Diagnosing"),
        body: tx(
          "边车正在分析故障，页面会自动刷新诊断结果。",
          "The sidecar is analyzing the fault. This page refreshes automatically when diagnosis completes.",
        ),
      };
    case "pending_confirm":
      return null;
    case "confirmed":
      return {
        tone: "info",
        title: tx("已确认，等待边车执行", "Approved; waiting for the sidecar"),
        body: tx(
          "修复指令已下发，页面会自动刷新执行结果。",
          "The repair command has been delivered. This page refreshes automatically with the result.",
        ),
      };
    case "executing":
      return {
        tone: "info",
        title: tx("正在执行修复", "Repair in progress"),
        body: tx(
          "边车正在你的机器上执行修复并自检，完成后会自动显示结果。",
          "The sidecar is repairing your machine and running self-checks. The result appears automatically.",
        ),
      };
    case "succeeded":
      return verificationOk === false
        ? {
            tone: "danger",
            title: tx(
              "修复已执行，但自检未通过",
              "Repair executed, but self-check failed",
            ),
            body: tx(
              "请回到控制台任务详情查看自检项和审计链，确认是否仍需人工处理。",
              "Review the self-check details and audit trail in the task view to decide whether manual action is still required.",
            ),
          }
        : {
            tone: "success",
            title: tx(
              "修复完成并通过自检",
              "Repair completed and passed self-check",
            ),
            body: tx(
              "故障已处理，边车会在下一次心跳中回报最终状态。",
              "The fault has been handled. The sidecar reports the final state on its next heartbeat.",
            ),
          };
    case "failed":
      return {
        tone: "danger",
        title: tx("修复失败", "Repair failed"),
        body: tx(
          "本次修复没有成功完成。可以回到控制台任务详情查看审计链，稍后重新触发诊断。",
          "The repair did not complete successfully. Review the audit trail and trigger diagnosis again later.",
        ),
      };
    case "cancelled":
      return {
        tone: "muted",
        title: tx("任务已取消", "Task cancelled"),
        body: tx(
          "本次任务不会在你的机器上执行任何修复操作。",
          "No repair action will be executed on your machine for this task.",
        ),
      };
    default:
      return null;
  }
}
