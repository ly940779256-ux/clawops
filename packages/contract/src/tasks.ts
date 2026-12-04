import type {
  DiagnosisCard,
  DiagnosisEngine,
  DiagnosisEvidence,
} from "./diagnosis.ts";
import type { FaultKind, FaultSignature } from "./events.ts";

export type TaskStatus =
  | "detected"
  | "diagnosing"
  | "pending_confirm"
  | "confirmed"
  | "executing"
  | "notified"
  | "succeeded"
  | "recovered"
  | "failed"
  | "cancelled";

export type RepairAction =
  | "reconnect_channel"
  | "rollback_config"
  | "disable_skill"
  | "kill_subagent"
  | "notify_only";

export const ACTION_LABEL: Record<RepairAction, string> = {
  reconnect_channel: "重新授权并重连渠道",
  rollback_config: "回滚到最近可用配置并重启",
  disable_skill: "禁用异常技能",
  kill_subagent: "终止卡死的后台任务",
  notify_only: "仅通知，不执行修复",
};

export const REPAIR_ACTIONS: readonly RepairAction[] = [
  "reconnect_channel",
  "rollback_config",
  "disable_skill",
  "kill_subagent",
  "notify_only",
];

export const ACTION_FOR_KIND: Record<FaultKind, RepairAction> = {
  channel: "reconnect_channel",
  config: "rollback_config",
  gateway_down: "rollback_config",
  skill_loop: "disable_skill",
  subagent: "kill_subagent",
  message_delivery: "notify_only",
  automation: "notify_only",
  resource: "notify_only",
  upgrade: "notify_only",
  dependency: "notify_only",
};

export const TERMINAL_TASK_STATUSES: readonly TaskStatus[] = [
  "succeeded",
  "recovered",
  "failed",
  "cancelled",
];

export const ACTIVE_TASK_STATUSES: readonly TaskStatus[] = [
  "detected",
  "diagnosing",
  "pending_confirm",
  "confirmed",
  "executing",
  "notified",
];

export interface VerificationCheck {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface RepairVerification {
  ok: boolean;
  checks: VerificationCheck[];
  gateway_ok: boolean;
  elapsed_ms: number;
}

export interface RepairTask {
  task_id: string;
  instance_id: string;
  signature: FaultSignature;
  status: TaskStatus;
  created_ts: number;
  updated_ts: number;
  card?: DiagnosisCard;
  evidence?: DiagnosisEvidence;
  engine?: DiagnosisEngine;
  result_detail?: string;
  verification?: RepairVerification;
}

export const TASK_TRANSITIONS: Readonly<
  Record<TaskStatus, readonly TaskStatus[]>
> = {
  detected: ["diagnosing", "recovered"],
  diagnosing: ["pending_confirm", "notified", "recovered", "failed"],
  pending_confirm: ["confirmed", "cancelled"],
  confirmed: ["executing"],
  executing: ["succeeded", "failed"],
  notified: ["recovered"],
  succeeded: [],
  recovered: [],
  failed: [],
  cancelled: [],
};

export interface DiagnoseCommand {
  kind: "diagnose";
  command_id: string;
  task_id: string;
  signature: FaultSignature;
  deadline_ts: number;
}

export interface RepairCommand {
  kind: "repair";
  command_id: string;
  task_id: string;
  action: RepairAction;
  action_params: Record<string, unknown>;
  signature: FaultSignature;
  deadline_ts: number;
}

export type Command = DiagnoseCommand | RepairCommand;
