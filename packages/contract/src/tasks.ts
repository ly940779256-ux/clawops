import type { DiagnosisCard } from "./diagnosis.ts";

export type TaskStatus =
  | "detected"
  | "diagnosing"
  | "pending_confirm"
  | "confirmed"
  | "executing"
  | "succeeded"
  | "failed"
  | "cancelled";

export type RepairAction =
  | "reconnect_channel"
  | "rollback_config"
  | "disable_skill"
  | "kill_subagent";

export type RepairScenario = "channel" | "config" | "skill_loop" | "subagent";

export const ACTION_LABEL: Record<RepairAction, string> = {
  reconnect_channel: "重新授权并重连渠道",
  rollback_config: "回滚到最近可用配置并重启",
  disable_skill: "禁用异常技能",
  kill_subagent: "终止卡死的后台任务",
};

export const TERMINAL_TASK_STATUSES: readonly TaskStatus[] = [
  "succeeded",
  "failed",
  "cancelled",
];

export const ACTIVE_TASK_STATUSES: readonly TaskStatus[] = [
  "detected",
  "diagnosing",
  "pending_confirm",
  "confirmed",
  "executing",
];

export interface RepairTask {
  task_id: string;
  instance_id: string;
  scenario: RepairScenario;
  status: TaskStatus;
  created_ts: number;
  updated_ts: number;
  card?: DiagnosisCard;
  result_detail?: string;
}

export const TASK_TRANSITIONS: Readonly<
  Record<TaskStatus, readonly TaskStatus[]>
> = {
  detected: ["diagnosing"],
  diagnosing: ["pending_confirm"],
  pending_confirm: ["confirmed", "cancelled"],
  confirmed: ["executing"],
  executing: ["succeeded", "failed"],
  succeeded: [],
  failed: [],
  cancelled: [],
};
