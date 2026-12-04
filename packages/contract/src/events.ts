import type { DiagnosisCard, DiagnosisEvidence, ModelUsage } from "./diagnosis.ts";
import type { RepairAction, RepairVerification } from "./tasks.ts";

export type EventSource = "plugin" | "sidecar";

export type Severity = "info" | "warn" | "critical";

export type FaultKind =
  | "channel"
  | "config"
  | "gateway_down"
  | "skill_loop"
  | "subagent"
  | "message_delivery"
  | "automation"
  | "resource"
  | "upgrade"
  | "dependency";

export const FAULT_KINDS: readonly FaultKind[] = [
  "channel",
  "config",
  "gateway_down",
  "skill_loop",
  "subagent",
  "message_delivery",
  "automation",
  "resource",
  "upgrade",
  "dependency",
];

export const KIND_LABEL: Record<FaultKind, string> = {
  channel: "渠道掉线",
  config: "配置错误",
  gateway_down: "Gateway 进程失联",
  skill_loop: "技能崩溃循环",
  subagent: "子 agent 卡死",
  message_delivery: "消息回复链路异常",
  automation: "定时任务与队列异常",
  resource: "资源与性能异常",
  upgrade: "升级与版本兼容异常",
  dependency: "关键依赖链路异常",
};

export interface FaultSignature {
  fingerprint: string;
  kind: FaultKind;
  subject: string;
  detail: string;
}

const MAX_SLUG_LENGTH = 40;

function slug(value: string): string {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned.slice(0, MAX_SLUG_LENGTH) || "unknown";
}

export function fingerprintFor(
  kind: FaultKind,
  subject: string,
  reason: string,
): string {
  return `${kind}:${slug(subject)}:${slug(reason)}`;
}

export interface ChannelHealth {
  name: string;
  ok: boolean;
}

export interface SidecarState {
  pid: number;
  version: string;
  uptime_sec: number;
  restarts: number;
  outbox_depth: number;
  last_fault_ts: number | null;
}

export interface HeartbeatPayload {
  gateway_ok: boolean;
  plugin_connected: boolean;
  channels: ChannelHealth[];
  active_sessions: number;
  sidecar: SidecarState;
}

export interface FaultPayload {
  evidence: string[];
  occurrences: number;
  window_sec: number;
  attributes: Record<string, string | number>;
}

export interface DiagResultPayload {
  task_id: string;
  card: DiagnosisCard;
  engine: "agent" | "retrieval" | "template";
  evidence: DiagnosisEvidence;
  elapsed_ms: number;
  model: ModelUsage | null;
}

export interface RepairResultPayload {
  task_id: string;
  action: RepairAction;
  ok: boolean;
  detail: string;
  verification: RepairVerification;
  elapsed_ms: number;
}

export type GuardianStage =
  | "started"
  | "gateway_down"
  | "gateway_recovered"
  | "plugin_lost"
  | "snapshot_created"
  | "gave_up"
  | "stopped";

export const GUARDIAN_STAGES: readonly GuardianStage[] = [
  "started",
  "gateway_down",
  "gateway_recovered",
  "plugin_lost",
  "snapshot_created",
  "gave_up",
  "stopped",
];

export interface GuardianPayload {
  stage: GuardianStage;
  detail: string;
  attributes: Record<string, string | number>;
}

export interface UsagePayload extends ModelUsage {}

interface EventBase {
  instance_id: string;
  boot_id: string;
  seq: number;
  ts: number;
  severity: Severity;
  source: EventSource;
}

export interface HeartbeatEvent extends EventBase {
  type: "heartbeat";
  severity: "info";
  payload: HeartbeatPayload;
}

export interface FaultEvent extends EventBase {
  type: "fault";
  signature: FaultSignature;
  payload: FaultPayload;
}

export interface RecoveryPayload {
  fingerprint: string;
  detail: string;
  attributes: Record<string, string | number>;
}

export interface RecoveryEvent extends EventBase {
  type: "recovery";
  severity: "info";
  payload: RecoveryPayload;
}

export interface DiagResultEvent extends EventBase {
  type: "diag_result";
  payload: DiagResultPayload;
}

export interface RepairResultEvent extends EventBase {
  type: "repair_result";
  payload: RepairResultPayload;
}

export interface GuardianEvent extends EventBase {
  type: "guardian";
  payload: GuardianPayload;
}

export interface UsageEvent extends EventBase {
  type: "usage";
  payload: UsagePayload;
}

export type UplinkEvent =
  | HeartbeatEvent
  | FaultEvent
  | RecoveryEvent
  | DiagResultEvent
  | RepairResultEvent
  | GuardianEvent
  | UsageEvent;

export type EventType = UplinkEvent["type"];

export const EVENT_TYPES: readonly EventType[] = [
  "heartbeat",
  "fault",
  "recovery",
  "diag_result",
  "repair_result",
  "guardian",
  "usage",
];

export const SEVERITIES: readonly Severity[] = ["info", "warn", "critical"];

export const SOURCES: readonly EventSource[] = ["plugin", "sidecar"];

export type ValidationResult =
  | { ok: true; event: UplinkEvent }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isSignature(value: unknown): value is FaultSignature {
  if (!isRecord(value)) return false;
  return (
    typeof value.fingerprint === "string" &&
    value.fingerprint.length > 0 &&
    typeof value.kind === "string" &&
    FAULT_KINDS.includes(value.kind as FaultKind) &&
    typeof value.subject === "string" &&
    typeof value.detail === "string"
  );
}

export function validateUplinkEvent(value: unknown): ValidationResult {
  if (!isRecord(value)) return { ok: false, error: "event must be an object" };
  if (typeof value.instance_id !== "string" || value.instance_id.length === 0) {
    return { ok: false, error: "instance_id is required" };
  }
  if (typeof value.seq !== "number" || !Number.isFinite(value.seq)) {
    return { ok: false, error: "seq must be a finite number" };
  }
  if (typeof value.boot_id !== "string" || value.boot_id.length === 0) {
    return { ok: false, error: "boot_id is required" };
  }
  if (typeof value.ts !== "number" || !Number.isFinite(value.ts)) {
    return { ok: false, error: "ts must be a finite number" };
  }
  if (!SEVERITIES.includes(value.severity as Severity)) {
    return { ok: false, error: "invalid severity" };
  }
  if (!SOURCES.includes(value.source as EventSource)) {
    return { ok: false, error: "invalid source" };
  }
  if (!EVENT_TYPES.includes(value.type as EventType)) {
    return { ok: false, error: "invalid event type" };
  }
  if (!isRecord(value.payload)) {
    return { ok: false, error: "payload must be an object" };
  }
  if (value.type === "fault" && !isSignature(value.signature)) {
    return { ok: false, error: "fault events require a valid signature" };
  }
  return { ok: true, event: value as unknown as UplinkEvent };
}
