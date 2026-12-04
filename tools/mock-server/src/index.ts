import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import {
  ACTION_FOR_KIND,
  ACTION_LABEL,
  CONFIDENCES,
  DEMO_SCENARIOS,
  ENGINES,
  FAULT_KINDS,
  GUARDIAN_STAGES,
  HISTORY_SIGNATURES,
  KIND_LABEL,
  MOCK_HEARTBEAT,
  MOCK_INSTANCE_ID,
  REPAIR_ACTIONS,
  RISKS,
  RULE_PROMOTION,
  RULE_STAGES,
  SIDECAR_VERSION,
  TEMPLATE_CARDS,
  TERMINAL_TASK_STATUSES,
  templateCard,
  validateUplinkEvent,
  type CaseCoach,
  type CaseRecord,
  type Command,
  type DetectionRule,
  type DiagnosisCard,
  type DiagnosisEngine,
  type DiagnosisEvidence,
  type FaultKind,
  type FaultSignature,
  type RepairAction,
  type RepairTask,
  type RepairVerification,
  type RuleStage,
  type TaskStatus,
  type UplinkEvent,
} from "@clawops/contract";

type InstanceStatus = "online" | "warn" | "critical" | "offline";
type ChannelHealth = { name: string; ok: boolean };

type AuditKind =
  | "detect"
  | "diagnose"
  | "confirm"
  | "reject"
  | "execute"
  | "result"
  | "redrive"
  | "ai_usage"
  | "case"
  | "rule"
  | "guardian";

interface SidecarSnapshot {
  pid: number;
  version: string;
  uptime_sec: number;
  restarts: number;
  outbox_depth: number;
  last_fault_ts: number | null;
  last_seen_ts: number;
  gateway_ok: boolean;
  plugin_connected: boolean;
}

interface InstanceRecord {
  instance_id: string;
  last_heartbeat_ts: number | null;
  status: Exclude<InstanceStatus, "offline">;
  channels: ChannelHealth[];
  sidecar: SidecarSnapshot | null;
  last_seq: number;
  boot_id: string | null;
  created_ts: number;
}

interface EventRecord {
  id: number;
  instance_id: string;
  type: UplinkEvent["type"];
  severity: UplinkEvent["severity"];
  source: UplinkEvent["source"];
  boot_id: string;
  seq: number;
  payload: Record<string, unknown>;
  ts: number;
}

interface AuditRecord {
  id: number;
  instance_id: string;
  task_id: string | null;
  kind: AuditKind;
  summary: string;
  detail_json: unknown;
  ts: number;
}

interface TaskRecord extends RepairTask {
  fingerprint: string;
  boot_id: string;
  diagnose_dispatched: boolean;
  repair_dispatched: boolean;
  diagnose_deadline_ts: number | null;
  repair_deadline_ts: number | null;
  diagnose_attempts: number;
  repair_attempts: number;
  diagnose_command_id: string | null;
  repair_command_id: string | null;
}

const nowSec = () => Math.floor(Date.now() / 1000);
const newTaskId = () => `t-${randomBytes(4).toString("hex")}`;
const newCaseId = () => `case-${randomBytes(4).toString("hex")}`;
const newCommandId = () => `cmd-${randomBytes(4).toString("hex")}`;
const newRuleId = () => `rule-${randomBytes(3).toString("hex")}`;

const DIAGNOSE_LEASE_SEC = Math.max(
  1,
  Number(process.env.CLAWOPS_DIAGNOSE_LEASE_SEC ?? 60),
);
const REPAIR_LEASE_SEC = Math.max(
  1,
  Number(process.env.CLAWOPS_REPAIR_LEASE_SEC ?? 300),
);
const COMMAND_ATTEMPT_LIMIT = Math.max(
  1,
  Number(process.env.CLAWOPS_MAX_COMMAND_ATTEMPTS ?? 3),
);

const instances = new Map<string, InstanceRecord>();
const events: EventRecord[] = [];
const tasks: TaskRecord[] = [];
const audits: AuditRecord[] = [];
const cases: CaseRecord[] = [];
const rules: DetectionRule[] = [];
let nextEventId = 1;
let nextAuditId = 1;

function addAudit(
  instanceId: string,
  taskId: string | null,
  kind: AuditKind,
  summary: string,
  detail: unknown = null,
): void {
  audits.push({
    id: nextAuditId++,
    instance_id: instanceId,
    task_id: taskId,
    kind,
    summary,
    detail_json: detail,
    ts: nowSec(),
  });
}

function ensureInstance(instanceId: string): InstanceRecord {
  let instance = instances.get(instanceId);
  if (!instance) {
    instance = {
      instance_id: instanceId,
      last_heartbeat_ts: null,
      status: "online",
      channels: [],
      sidecar: null,
      last_seq: 0,
      boot_id: null,
      created_ts: nowSec(),
    };
    instances.set(instanceId, instance);
  }
  return instance;
}

function nextSeq(instanceId: string): number {
  return ensureInstance(instanceId).last_seq + 1;
}

function effectiveStatus(instance: InstanceRecord): InstanceStatus {
  if (
    instance.last_heartbeat_ts === null ||
    nowSec() - instance.last_heartbeat_ts > 30
  ) {
    return "offline";
  }
  return instance.status;
}

/* ---------- 病例库 ---------- */

function coachFor(fingerprint: string): CaseCoach {
  const matched = cases.filter(
    (entry) => entry.signature.fingerprint === fingerprint,
  );
  if (matched.length === 0) {
    return {
      fingerprint,
      sample_size: 0,
      success_rate: null,
      best_action: null,
      case_ids: [],
      updated_ts: nowSec(),
    };
  }
  const succeeded = matched.filter((entry) => entry.outcome === "succeeded");
  const actionCounts = new Map<RepairAction, number>();
  for (const entry of succeeded) {
    actionCounts.set(entry.action, (actionCounts.get(entry.action) ?? 0) + 1);
  }
  let bestAction: RepairAction | null = null;
  let bestCount = 0;
  for (const [action, count] of actionCounts) {
    if (count > bestCount) {
      bestAction = action;
      bestCount = count;
    }
  }
  const recent = [...matched]
    .sort((left, right) => right.created_ts - left.created_ts)
    .slice(0, 5);
  return {
    fingerprint,
    sample_size: matched.length,
    success_rate: succeeded.length / matched.length,
    best_action: bestAction,
    case_ids: recent.map((entry) => entry.case_id),
    updated_ts: recent[0]?.created_ts ?? nowSec(),
  };
}

function evidenceFor(signature: FaultSignature): DiagnosisEvidence {
  const coach = coachFor(signature.fingerprint);
  const rule = rules.find(
    (entry) =>
      entry.stage === "active" &&
      (entry.fingerprint === signature.fingerprint || entry.kind === signature.kind),
  );
  const successRate = coach.success_rate ?? 0;
  let confidence: DiagnosisEvidence["confidence"] = "low";
  if (coach.sample_size >= 5 && successRate >= 0.8) {
    confidence = "high";
  } else if (coach.sample_size >= 2) {
    confidence = "medium";
  }
  return {
    sample_size: coach.sample_size,
    success_rate: coach.success_rate,
    case_ids: coach.case_ids,
    matched_rule_id: rule?.rule_id ?? null,
    confidence,
  };
}

function recordCase(task: TaskRecord, verification: RepairVerification): CaseRecord {
  const card = task.card;
  const record: CaseRecord = {
    case_id: newCaseId(),
    signature: task.signature,
    instance_id: task.instance_id,
    task_id: task.task_id,
    card_title: card?.title ?? KIND_LABEL[task.signature.kind],
    action: card?.action ?? ACTION_FOR_KIND[task.signature.kind],
    action_params: card?.action_params ?? {},
    engine: task.engine ?? "template",
    outcome: task.status === "succeeded" ? "succeeded" : "failed",
    verification_ok: verification.ok,
    elapsed_ms: verification.elapsed_ms,
    created_ts: nowSec(),
  };
  cases.push(record);
  addAudit(
    task.instance_id,
    task.task_id,
    "case",
    `病例已入库：${record.card_title}`,
    {
      case_id: record.case_id,
      outcome: record.outcome,
      success_rate: coachFor(record.signature.fingerprint).success_rate,
    },
  );
  return record;
}

function distillRule(signature: FaultSignature, action: RepairAction): void {
  const coach = coachFor(signature.fingerprint);
  if (coach.sample_size < RULE_PROMOTION.draft_sample) return;
  const rate = coach.success_rate ?? 0;
  if (rate < RULE_PROMOTION.min_success_rate) return;

  const existing = rules.find(
    (entry) =>
      entry.fingerprint === signature.fingerprint && entry.action === action,
  );

  if (!existing) {
    const rule: DetectionRule = {
      rule_id: newRuleId(),
      kind: signature.kind,
      fingerprint: signature.fingerprint,
      action,
      stage: "draft",
      sample_size: coach.sample_size,
      success_rate: rate,
      created_ts: nowSec(),
      promoted_ts: null,
      note: `由 ${coach.sample_size} 个同类病例自动总结`,
    };
    rules.push(rule);
    addAudit(
      MOCK_INSTANCE_ID,
      null,
      "rule",
      `云端从病例库总结出新规则：${KIND_LABEL[signature.kind]} → ${ACTION_LABEL[action]}`,
      { rule_id: rule.rule_id, stage: rule.stage, sample_size: rule.sample_size },
    );
    return;
  }

  existing.sample_size = coach.sample_size;
  existing.success_rate = rate;
  if (
    existing.stage === "draft" &&
    coach.sample_size >= RULE_PROMOTION.active_sample
  ) {
    existing.stage = "active";
    existing.promoted_ts = nowSec();
    addAudit(
      MOCK_INSTANCE_ID,
      null,
      "rule",
      `规则转正：${KIND_LABEL[signature.kind]} → ${ACTION_LABEL[action]}`,
      {
        rule_id: existing.rule_id,
        sample_size: existing.sample_size,
        success_rate: existing.success_rate,
      },
    );
  }
}

/* ---------- 检测 ---------- */

function actionParamsFor(
  signature: FaultSignature,
  attributes: Record<string, string | number>,
): Record<string, unknown> {
  switch (signature.kind) {
    case "channel":
      return { channel: String(attributes.channel ?? signature.subject) };
    case "skill_loop":
      return { skill: signature.subject };
    case "subagent":
      return { subagent_id: signature.subject };
    default:
      return {};
  }
}

function detectFault(
  event: Extract<UplinkEvent, { type: "fault" }>,
): { action: RepairAction; action_params: Record<string, unknown> } | null {
  const { signature, payload } = event;

  if (signature.kind === "skill_loop") {
    if (payload.occurrences < 5 || payload.window_sec > 120) return null;
  }
  if (signature.kind === "subagent") {
    const spawned = Number(payload.attributes.spawned_sec_ago ?? 0);
    const tokens = Number(payload.attributes.tokens_since_spawn ?? 0);
    if (spawned < 300 || tokens <= 0) return null;
  }

  return {
    action: ACTION_FOR_KIND[signature.kind],
    action_params: actionParamsFor(signature, payload.attributes),
  };
}

function activeTaskForFingerprint(
  instanceId: string,
  fingerprint: string,
): TaskRecord | undefined {
  return tasks.find(
    (task) =>
      task.instance_id === instanceId &&
      task.fingerprint === fingerprint &&
      !TERMINAL_TASK_STATUSES.includes(task.status),
  );
}

function createDetectedTask(
  event: Extract<UplinkEvent, { type: "fault" }>,
  detection: NonNullable<ReturnType<typeof detectFault>>,
): TaskRecord | null {
  const { signature } = event;
  if (activeTaskForFingerprint(event.instance_id, signature.fingerprint)) {
    return null;
  }

  const ts = nowSec();
  const task: TaskRecord = {
    task_id: newTaskId(),
    instance_id: event.instance_id,
    signature,
    fingerprint: signature.fingerprint,
    boot_id: event.boot_id,
    status: "detected",
    created_ts: ts,
    updated_ts: ts,
    diagnose_dispatched: false,
    repair_dispatched: false,
    diagnose_deadline_ts: null,
    repair_deadline_ts: null,
    diagnose_attempts: 0,
    repair_attempts: 0,
    diagnose_command_id: null,
    repair_command_id: null,
  };
  tasks.push(task);
  addAudit(
    task.instance_id,
    task.task_id,
    "detect",
    `检测到异常：${KIND_LABEL[signature.kind]}`,
    {
      fingerprint: signature.fingerprint,
      subject: signature.subject,
      detail: signature.detail,
      action: detection.action,
      action_params: detection.action_params,
    },
  );
  task.status = "diagnosing";
  task.updated_ts = nowSec();
  return task;
}

/* ---------- 事件应用 ---------- */

function readCard(value: unknown): DiagnosisCard | null {
  if (!value || typeof value !== "object") return null;
  const card = value as Partial<DiagnosisCard>;
  if (
    typeof card.title !== "string" ||
    typeof card.reason !== "string" ||
    typeof card.impact !== "string" ||
    typeof card.suggestion !== "string" ||
    !card.risk ||
    !RISKS.includes(card.risk) ||
    !card.action ||
    !REPAIR_ACTIONS.includes(card.action) ||
    !card.action_params ||
    typeof card.action_params !== "object" ||
    Array.isArray(card.action_params)
  ) {
    return null;
  }
  return card as DiagnosisCard;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function validateModelUsage(value: unknown): string | null {
  if (!isRecord(value)) return "model must be an object or null";
  if (!isNonEmptyString(value.model)) return "model.model is required";
  for (const field of ["input_tokens", "output_tokens", "estimated_cost_usd"]) {
    if (!isFiniteNumber(value[field]) || Number(value[field]) < 0) {
      return `model.${field} must be a non-negative number`;
    }
  }
  return null;
}

function validateEvidence(value: unknown): string | null {
  if (!isRecord(value)) return "evidence must be an object";
  if (!isFiniteNumber(value.sample_size) || value.sample_size < 0) {
    return "evidence.sample_size must be non-negative";
  }
  if (
    value.success_rate !== null &&
    (!isFiniteNumber(value.success_rate) ||
      value.success_rate < 0 ||
      value.success_rate > 1)
  ) {
    return "evidence.success_rate must be null or between 0 and 1";
  }
  if (!isStringArray(value.case_ids)) return "evidence.case_ids must be strings";
  if (
    value.matched_rule_id !== null &&
    typeof value.matched_rule_id !== "string"
  ) {
    return "evidence.matched_rule_id must be a string or null";
  }
  if (!CONFIDENCES.includes(value.confidence as never)) {
    return "invalid evidence.confidence";
  }
  return null;
}

function validateVerification(value: unknown): string | null {
  if (!isRecord(value)) return "verification must be an object";
  if (typeof value.ok !== "boolean") return "verification.ok must be boolean";
  if (!Array.isArray(value.checks)) return "verification.checks must be an array";
  for (const check of value.checks) {
    if (!isRecord(check) || !isNonEmptyString(check.name)) {
      return "verification check name is required";
    }
    if (typeof check.ok !== "boolean") {
      return "verification check ok must be boolean";
    }
    if (check.detail !== undefined && typeof check.detail !== "string") {
      return "verification check detail must be a string";
    }
  }
  if (typeof value.gateway_ok !== "boolean") {
    return "verification.gateway_ok must be boolean";
  }
  if (!isFiniteNumber(value.elapsed_ms) || value.elapsed_ms < 0) {
    return "verification.elapsed_ms must be non-negative";
  }
  return null;
}

function validateEventPayload(event: UplinkEvent): string | null {
  const payload = event.payload as unknown as Record<string, unknown>;
  if (event.type === "heartbeat") {
    if (typeof payload.gateway_ok !== "boolean") return "gateway_ok must be boolean";
    if (typeof payload.plugin_connected !== "boolean") {
      return "plugin_connected must be boolean";
    }
    if (!Array.isArray(payload.channels)) return "channels must be an array";
    for (const channel of payload.channels) {
      if (!isRecord(channel) || !isNonEmptyString(channel.name)) {
        return "channel name is required";
      }
      if (typeof channel.ok !== "boolean") return "channel.ok must be boolean";
    }
    if (!isFiniteNumber(payload.active_sessions) || payload.active_sessions < 0) {
      return "active_sessions must be non-negative";
    }
    if (!isRecord(payload.sidecar)) return "sidecar must be an object";
    for (const field of ["pid", "uptime_sec", "restarts", "outbox_depth"]) {
      if (!isFiniteNumber(payload.sidecar[field]) || Number(payload.sidecar[field]) < 0) {
        return `sidecar.${field} must be non-negative`;
      }
    }
    if (!isNonEmptyString(payload.sidecar.version)) return "sidecar.version is required";
    if (
      payload.sidecar.last_fault_ts !== null &&
      !isFiniteNumber(payload.sidecar.last_fault_ts)
    ) {
      return "sidecar.last_fault_ts must be a number or null";
    }
    return null;
  }

  if (event.type === "fault") {
    if (!isStringArray(payload.evidence)) return "fault.evidence must be strings";
    if (!isFiniteNumber(payload.occurrences) || payload.occurrences < 0) {
      return "fault.occurrences must be non-negative";
    }
    if (!isFiniteNumber(payload.window_sec) || payload.window_sec <= 0) {
      return "fault.window_sec must be positive";
    }
    if (!isRecord(payload.attributes)) return "fault.attributes must be an object";
    if (
      Object.values(payload.attributes).some(
        (value) => typeof value !== "string" && !isFiniteNumber(value),
      )
    ) {
      return "fault.attributes values must be strings or numbers";
    }
    return null;
  }

  if (event.type === "diag_result") {
    if (!isNonEmptyString(payload.task_id)) return "diag_result.task_id is required";
    if (!readCard(payload.card)) return "diag_result.card is invalid";
    if (!ENGINES.includes(payload.engine as never)) return "invalid diagnosis engine";
    const evidenceError = validateEvidence(payload.evidence);
    if (evidenceError) return evidenceError;
    if (!isFiniteNumber(payload.elapsed_ms) || payload.elapsed_ms < 0) {
      return "diag_result.elapsed_ms must be non-negative";
    }
    if (payload.model !== null) return validateModelUsage(payload.model);
    return null;
  }

  if (event.type === "repair_result") {
    if (!isNonEmptyString(payload.task_id)) return "repair_result.task_id is required";
    if (!REPAIR_ACTIONS.includes(payload.action as never)) return "invalid repair action";
    if (typeof payload.ok !== "boolean") return "repair_result.ok must be boolean";
    if (typeof payload.detail !== "string") return "repair_result.detail must be a string";
    const verificationError = validateVerification(payload.verification);
    if (verificationError) return verificationError;
    if (!isFiniteNumber(payload.elapsed_ms) || payload.elapsed_ms < 0) {
      return "repair_result.elapsed_ms must be non-negative";
    }
    return null;
  }

  if (event.type === "guardian") {
    if (!GUARDIAN_STAGES.includes(payload.stage as never)) return "invalid guardian stage";
    if (typeof payload.detail !== "string") return "guardian.detail must be a string";
    if (!isRecord(payload.attributes)) return "guardian.attributes must be an object";
    return null;
  }

  return validateModelUsage(payload);
}

function validateTaskOwnership(event: UplinkEvent): string | null {
  if (event.type !== "diag_result" && event.type !== "repair_result") return null;
  const task = tasks.find((entry) => entry.task_id === event.payload.task_id);
  if (!task) return null;
  if (task.instance_id !== event.instance_id) {
    return "event instance does not own this task";
  }
  if (
    event.type === "repair_result" &&
    task.card &&
    task.card.action !== event.payload.action
  ) {
    return "repair action does not match the confirmed card";
  }
  return null;
}

function applyDiagnosis(
  event: Extract<UplinkEvent, { type: "diag_result" }>,
): void {
  const task = tasks.find((entry) => entry.task_id === event.payload.task_id);
  if (!task || task.status !== "diagnosing") return;

  const card = readCard(event.payload.card);
  if (!card) return;
  const engine: DiagnosisEngine = event.payload.engine;
  task.card = card;
  task.evidence = event.payload.evidence;
  task.engine = engine;
  task.status = "pending_confirm";
  task.updated_ts = nowSec();
  addAudit(
    task.instance_id,
    task.task_id,
    "diagnose",
    engine === "template"
      ? `边车使用模板诊断：${card.title}`
      : `边车完成诊断：${card.title}（参考 ${event.payload.evidence.sample_size} 个历史病例）`,
    {
      engine,
      card,
      evidence: event.payload.evidence,
      elapsed_ms: event.payload.elapsed_ms,
      model: event.payload.model,
    },
  );
}

function applyRepairResult(
  event: Extract<UplinkEvent, { type: "repair_result" }>,
): void {
  const task = tasks.find((entry) => entry.task_id === event.payload.task_id);
  if (!task || task.status !== "executing") return;

  const { ok, detail, verification } = event.payload;
  task.status = ok && verification.ok ? "succeeded" : "failed";
  task.result_detail = detail;
  task.verification = verification;
  task.updated_ts = nowSec();
  addAudit(
    task.instance_id,
    task.task_id,
    "result",
    ok && verification.ok ? `修复成功：${detail}` : `修复失败：${detail}`,
    { action: event.payload.action, ok, detail, verification },
  );

  const instance = ensureInstance(task.instance_id);
  instance.last_heartbeat_ts = nowSec();
  if (ok && verification.ok) {
    if (task.signature.kind === "channel") {
      instance.channels = instance.channels.map((channel) => ({
        ...channel,
        ok: true,
      }));
    }
    instance.status = statusForInstance(instance, verification.gateway_ok);
  }

  recordCase(task, verification);
  distillRule(task.signature, event.payload.action);
}

function applyHeartbeat(
  event: Extract<UplinkEvent, { type: "heartbeat" }>,
): void {
  const instance = ensureInstance(event.instance_id);
  const payload = event.payload;
  instance.last_heartbeat_ts = nowSec();
  if (payload.channels.length > 0) {
    instance.channels = payload.channels.map((channel) => ({
      name: channel.name,
      ok: channel.ok,
    }));
  }
  instance.sidecar = {
    pid: payload.sidecar.pid,
    version: payload.sidecar.version,
    uptime_sec: payload.sidecar.uptime_sec,
    restarts: payload.sidecar.restarts,
    outbox_depth: payload.sidecar.outbox_depth,
    last_fault_ts: payload.sidecar.last_fault_ts,
    last_seen_ts: nowSec(),
    gateway_ok: payload.gateway_ok,
    plugin_connected: payload.plugin_connected,
  };
  instance.status = statusForInstance(instance, payload.gateway_ok);
}

function applyUsage(event: Extract<UplinkEvent, { type: "usage" }>): void {
  const payload = event.payload;
  addAudit(
    event.instance_id,
    null,
    "ai_usage",
    `模型 ${payload.model} 使用 ${payload.input_tokens + payload.output_tokens} tokens，估算 $${payload.estimated_cost_usd.toFixed(4)}`,
    payload,
  );
}

function applyGuardian(event: Extract<UplinkEvent, { type: "guardian" }>): void {
  addAudit(
    event.instance_id,
    null,
    "guardian",
    `边车守护事件：${event.payload.stage}`,
    event.payload,
  );
  if (event.payload.stage === "gateway_down") {
    ensureInstance(event.instance_id).status = "critical";
  }
}

function stageForFault(kind: FaultKind): "warn" | "critical" {
  return kind === "channel" || kind === "skill_loop" ? "warn" : "critical";
}

function severityRank(status: InstanceRecord["status"]): number {
  if (status === "critical") return 2;
  if (status === "warn") return 1;
  return 0;
}

function statusForInstance(
  instance: InstanceRecord,
  gatewayOk: boolean,
): InstanceRecord["status"] {
  const openTasks = tasks.filter(
    (task) =>
      task.instance_id === instance.instance_id &&
      !TERMINAL_TASK_STATUSES.includes(task.status),
  );
  let status = instance.status;
  for (const task of openTasks) {
    if (severityRank(stageForFault(task.signature.kind)) > severityRank(status)) {
      status = stageForFault(task.signature.kind);
    }
  }
  const hasFailedTask = tasks.some(
    (task) => task.instance_id === instance.instance_id && task.status === "failed",
  );
  if (openTasks.length > 0 || hasFailedTask) return status;

  if (!gatewayOk) return "critical";
  if (instance.channels.some((channel) => !channel.ok)) return "warn";
  return "online";
}

function ingestEvent(event: UplinkEvent): TaskRecord | null {
  const instance = ensureInstance(event.instance_id);
  if (event.boot_id !== instance.boot_id) {
    instance.boot_id = event.boot_id;
    instance.last_seq = 0;
  }
  if (event.seq <= instance.last_seq) return null;
  instance.last_seq = event.seq;

  events.push({
    id: nextEventId++,
    instance_id: event.instance_id,
    type: event.type,
    severity: event.severity,
    source: event.source,
    boot_id: event.boot_id,
    seq: event.seq,
    payload: event.payload as unknown as Record<string, unknown>,
    ts: event.ts,
  });

  if (event.type === "heartbeat") {
    applyHeartbeat(event);
    return null;
  }
  if (event.type === "guardian") {
    applyGuardian(event);
    return null;
  }
  if (event.type === "diag_result") {
    applyDiagnosis(event);
    return null;
  }
  if (event.type === "repair_result") {
    applyRepairResult(event);
    return null;
  }
  if (event.type === "usage") {
    applyUsage(event);
    return null;
  }

  instance.status = stageForFault(event.signature.kind);
  if (event.signature.kind === "channel") {
    const name = String(event.payload.attributes.channel ?? "");
    instance.channels = instance.channels.map((entry) =>
      entry.name === name ? { ...entry, ok: false } : entry,
    );
  }
  if (event.signature.kind === "gateway_down") {
    instance.status = "critical";
  }

  const detection = detectFault(event);
  if (!detection) return null;
  return createDetectedTask(event, detection);
}

/* ---------- 序列化 ---------- */

function publicTask(task: TaskRecord): RepairTask {
  const result: RepairTask = {
    task_id: task.task_id,
    instance_id: task.instance_id,
    signature: task.signature,
    status: task.status,
    created_ts: task.created_ts,
    updated_ts: task.updated_ts,
  };
  if (task.card) result.card = task.card;
  if (task.evidence) result.evidence = task.evidence;
  if (task.engine) result.engine = task.engine;
  if (task.result_detail !== undefined) result.result_detail = task.result_detail;
  if (task.verification) result.verification = task.verification;
  return result;
}

function taskAudits(taskId: string): AuditRecord[] {
  return audits
    .filter((audit) => audit.task_id === taskId)
    .sort((left, right) => right.id - left.id);
}

function boundedLimit(raw: string | undefined, fallback: number): number {
  const value = Number(raw ?? fallback);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.trunc(value), 1), 500);
}

/* ---------- 种子数据 ---------- */

function seedHistoricalCases(
  signature: FaultSignature,
  total: number,
  successes: number,
  daysAgo: number,
): void {
  const card = TEMPLATE_CARDS[signature.kind](signature.subject);
  for (let index = 0; index < total; index += 1) {
    const succeeded = index < successes;
    cases.push({
      case_id: newCaseId(),
      signature,
      instance_id: MOCK_INSTANCE_ID,
      task_id: `seed-${index}`,
      card_title: card.title,
      action: card.action,
      action_params: card.action_params,
      engine: "retrieval",
      outcome: succeeded ? "succeeded" : "failed",
      verification_ok: succeeded,
      elapsed_ms: 1200 + index * 37,
      created_ts: nowSec() - daysAgo * 86_400 + index * 600,
    });
  }
}

function seedRule(
  kind: FaultKind,
  fingerprint: string | null,
  action: RepairAction,
  sampleSize: number,
  successRate: number | null,
): void {
  rules.push({
    rule_id: newRuleId(),
    kind,
    fingerprint,
    action,
    stage: "active",
    sample_size: sampleSize,
    success_rate: successRate,
    created_ts: nowSec() - 86_400,
    promoted_ts: nowSec() - 43_200,
    note: fingerprint
      ? `病例库自动总结：${KIND_LABEL[kind]}`
      : `人工规则：${KIND_LABEL[kind]}`,
  });
}

function seed(): void {
  const now = nowSec();
  ensureInstance(MOCK_INSTANCE_ID);
  instances.set(MOCK_INSTANCE_ID, {
    instance_id: MOCK_INSTANCE_ID,
    last_heartbeat_ts: now,
    status: "online",
    channels: [{ name: "飞书", ok: true }],
    sidecar: {
      pid: MOCK_HEARTBEAT.sidecar.pid,
      version: SIDECAR_VERSION,
      uptime_sec: MOCK_HEARTBEAT.sidecar.uptime_sec,
      restarts: 0,
      outbox_depth: 0,
      last_fault_ts: null,
      last_seen_ts: now,
      gateway_ok: true,
      plugin_connected: true,
    },
    last_seq: 1,
    boot_id: "seed",
    created_ts: now - 3600,
  });
  events.push({
    id: nextEventId++,
    instance_id: MOCK_INSTANCE_ID,
    type: "heartbeat",
    severity: "info",
    source: "sidecar",
    seq: 1,
    boot_id: "seed",
    payload: MOCK_HEARTBEAT as unknown as Record<string, unknown>,
    ts: now,
  });
  addAudit(MOCK_INSTANCE_ID, null, "guardian", "边车守护进程已启动", {
    version: SIDECAR_VERSION,
  });

  seedHistoricalCases(HISTORY_SIGNATURES.channel, 37, 34, 30);
  seedHistoricalCases(HISTORY_SIGNATURES.config, 9, 8, 26);
  seedHistoricalCases(HISTORY_SIGNATURES.skillLoop, 6, 5, 21);
  seedHistoricalCases(HISTORY_SIGNATURES.subagent, 4, 4, 18);

  seedRule(
    "channel",
    HISTORY_SIGNATURES.channel.fingerprint,
    "reconnect_channel",
    37,
    34 / 37,
  );
  seedRule(
    "config",
    HISTORY_SIGNATURES.config.fingerprint,
    "rollback_config",
    9,
    8 / 9,
  );
  seedRule(
    "skill_loop",
    HISTORY_SIGNATURES.skillLoop.fingerprint,
    "disable_skill",
    6,
    5 / 6,
  );
  seedRule(
    "subagent",
    HISTORY_SIGNATURES.subagent.fingerprint,
    "kill_subagent",
    4,
    1,
  );
  seedRule("gateway_down", null, "rollback_config", 0, null);
}

/* ---------- 演示：模拟边车一侧 ---------- */

function commandExpired(deadline: number | null): boolean {
  return deadline !== null && nowSec() >= deadline;
}

function failStalledTask(task: TaskRecord, phase: "diagnose" | "repair"): void {
  task.status = "failed";
  task.result_detail =
    phase === "diagnose"
      ? `边车诊断超过 ${COMMAND_ATTEMPT_LIMIT} 次尝试仍未完成`
      : `边车修复超过 ${COMMAND_ATTEMPT_LIMIT} 次尝试仍未完成`;
  task.updated_ts = nowSec();
  addAudit(
    task.instance_id,
    task.task_id,
    "result",
    task.result_detail,
    { phase, attempts: phase === "diagnose" ? task.diagnose_attempts : task.repair_attempts },
  );
}

function nextDiagnoseCommand(task: TaskRecord): Command | null {
  if (task.status !== "diagnosing") return null;
  const expired = commandExpired(task.diagnose_deadline_ts);
  if (task.diagnose_dispatched && !expired) return null;

  if (expired) {
    if (task.diagnose_attempts >= COMMAND_ATTEMPT_LIMIT) {
      failStalledTask(task, "diagnose");
      return null;
    }
    task.diagnose_attempts += 1;
    task.diagnose_dispatched = false;
    task.diagnose_deadline_ts = nowSec() + DIAGNOSE_LEASE_SEC;
    addAudit(
      task.instance_id,
      task.task_id,
      "redrive",
      `诊断命令租约到期，第 ${task.diagnose_attempts} 次重投`,
      { command_id: task.diagnose_command_id, attempts: task.diagnose_attempts },
    );
  } else if (task.diagnose_deadline_ts === null) {
    task.diagnose_attempts = 1;
    task.diagnose_deadline_ts = nowSec() + DIAGNOSE_LEASE_SEC;
  }

  task.diagnose_command_id ??= newCommandId();
  task.updated_ts = nowSec();
  return {
    kind: "diagnose",
    command_id: task.diagnose_command_id,
    task_id: task.task_id,
    signature: task.signature,
    deadline_ts: task.diagnose_deadline_ts,
  };
}

function nextRepairCommand(task: TaskRecord): Command | null {
  if (task.status !== "executing" || !task.card) return null;
  const expired = commandExpired(task.repair_deadline_ts);
  if (task.repair_dispatched && !expired) return null;

  if (expired) {
    if (task.repair_attempts >= COMMAND_ATTEMPT_LIMIT) {
      failStalledTask(task, "repair");
      return null;
    }
    task.repair_attempts += 1;
    task.repair_dispatched = false;
    task.repair_deadline_ts = nowSec() + REPAIR_LEASE_SEC;
    addAudit(
      task.instance_id,
      task.task_id,
      "redrive",
      `修复命令租约到期，第 ${task.repair_attempts} 次重投`,
      { command_id: task.repair_command_id, attempts: task.repair_attempts },
    );
  } else if (task.repair_deadline_ts === null) {
    task.repair_attempts = 1;
    task.repair_deadline_ts = nowSec() + REPAIR_LEASE_SEC;
  }

  task.repair_command_id ??= newCommandId();
  task.updated_ts = nowSec();
  return {
    kind: "repair",
    command_id: task.repair_command_id,
    task_id: task.task_id,
    action: task.card.action,
    action_params: task.card.action_params,
    signature: task.signature,
    deadline_ts: task.repair_deadline_ts,
  };
}

function acknowledgeDiagnose(task: TaskRecord): void {
  task.diagnose_dispatched = true;
  task.updated_ts = nowSec();
}

function acknowledgeRepair(task: TaskRecord): void {
  task.repair_dispatched = true;
  task.repair_command_id ??= newCommandId();
  task.updated_ts = nowSec();
  if (!task.card) return;
  addAudit(
    task.instance_id,
    task.task_id,
    "execute",
    `边车已接管修复指令：${ACTION_LABEL[task.card.action]}`,
    { action: task.card.action, params: task.card.action_params },
  );
}

function simulateSidecar(taskId: string, scenarioId: keyof typeof DEMO_SCENARIOS): void {
  const definition = DEMO_SCENARIOS[scenarioId];
  const task = tasks.find((entry) => entry.task_id === taskId);
  if (!task) return;

  setTimeout(() => {
    const current = tasks.find((entry) => entry.task_id === taskId);
    if (!current || current.status !== "diagnosing") return;
    acknowledgeDiagnose(current);
    const evidence = evidenceFor(current.signature);
    ingestEvent({
      instance_id: current.instance_id,
      type: "diag_result",
      seq: nextSeq(current.instance_id),
      boot_id: current.boot_id ?? "demo",
      ts: nowSec(),
      severity: "info",
      source: "sidecar",
      payload: {
        task_id: current.task_id,
        card: templateCard(current.signature),
        engine: evidence.sample_size > 0 ? "retrieval" : "template",
        evidence,
        elapsed_ms: 1180,
        model:
          evidence.confidence === "high"
            ? {
                model: "deepseek-flash",
                input_tokens: 820,
                output_tokens: 160,
                estimated_cost_usd: 0.0003,
              }
            : null,
      },
    });
  }, 1200);

  const watcher = setInterval(() => {
    const current = tasks.find((entry) => entry.task_id === taskId);
    if (!current) {
      clearInterval(watcher);
      return;
    }
    if (
      current.status === "cancelled" ||
      TERMINAL_TASK_STATUSES.includes(current.status)
    ) {
      clearInterval(watcher);
      return;
    }
    if (current.status !== "executing") return;

    clearInterval(watcher);
    if (!current.repair_dispatched) acknowledgeRepair(current);
    setTimeout(() => {
      const executing = tasks.find((entry) => entry.task_id === taskId);
      if (!executing || executing.status !== "executing") return;
      ingestEvent({
        instance_id: executing.instance_id,
        type: "repair_result",
        seq: nextSeq(executing.instance_id),
        boot_id: executing.boot_id ?? "demo",
        ts: nowSec(),
        severity: "info",
        source: "sidecar",
        payload: {
          task_id: executing.task_id,
          action: executing.card?.action ?? ACTION_FOR_KIND[executing.signature.kind],
          ok: true,
          detail: definition.repairDetail,
          verification: {
            ok: true,
            checks: definition.verification.map((check) => ({
              name: check.name,
              ok: true,
              detail: check.detail,
            })),
            gateway_ok: true,
            elapsed_ms: 2400,
          },
          elapsed_ms: 2400,
        },
      });
    }, 1500);
  }, 200);
}

seed();

/* ---------- HTTP ---------- */

export const app = new Hono();
app.use("*", cors());

app.post("/api/events", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON body" }, 400);
  }
  const result = validateUplinkEvent(body);
  if (!result.ok) {
    return c.json({ error: result.error }, 400);
  }
  const payloadError = validateEventPayload(result.event);
  if (payloadError) {
    return c.json({ error: payloadError }, 400);
  }
  const ownershipError = validateTaskOwnership(result.event);
  if (ownershipError) {
    return c.json({ error: ownershipError }, 400);
  }
  const task = ingestEvent(result.event);
  return c.json({ ok: true, task_id: task?.task_id ?? null });
});

app.get("/api/instances", (c) => {
  const result = [...instances.values()].map((instance) => ({
    instance_id: instance.instance_id,
    status: effectiveStatus(instance),
    last_heartbeat_ts: instance.last_heartbeat_ts,
    channels: instance.channels,
    sidecar: instance.sidecar,
    pending_tasks: tasks.filter(
      (task) =>
        task.instance_id === instance.instance_id &&
        (task.status === "pending_confirm" ||
          task.status === "confirmed" ||
          task.status === "executing"),
    ).length,
  }));
  return c.json(result);
});

app.get("/api/instances/:id/events", (c) => {
  const instanceId = c.req.param("id");
  if (!instances.has(instanceId)) {
    return c.json({ error: "instance not found" }, 404);
  }
  const limit = boundedLimit(c.req.query("limit"), 50);
  return c.json(
    events
      .filter((event) => event.instance_id === instanceId)
      .sort((left, right) => right.id - left.id)
      .slice(0, limit),
  );
});

app.get("/api/tasks", (c) => {
  const status = c.req.query("status");
  if (status && !isTaskStatus(status)) {
    return c.json({ error: "invalid task status" }, 400);
  }
  return c.json(
    tasks
      .filter((task) => !status || task.status === status)
      .sort((left, right) => right.created_ts - left.created_ts)
      .map(publicTask),
  );
});

function isTaskStatus(value: string): value is TaskStatus {
  return [
    "detected",
    "diagnosing",
    "pending_confirm",
    "confirmed",
    "executing",
    "succeeded",
    "failed",
    "cancelled",
  ].includes(value);
}

app.get("/api/tasks/:id", (c) => {
  const task = tasks.find((entry) => entry.task_id === c.req.param("id"));
  if (!task) return c.json({ error: "task not found" }, 404);
  return c.json({
    ...publicTask(task),
    audits: taskAudits(task.task_id),
    cases: cases.filter((entry) => entry.task_id === task.task_id),
    coach: coachFor(task.signature.fingerprint),
  });
});

app.post("/api/tasks/:id/confirm", (c) => {
  const task = tasks.find((entry) => entry.task_id === c.req.param("id"));
  if (!task) return c.json({ error: "task not found" }, 404);
  if (task.status !== "pending_confirm") {
    return c.json({ error: "task is not pending confirmation" }, 409);
  }
  task.status = "confirmed";
  task.updated_ts = nowSec();
  addAudit(
    task.instance_id,
    task.task_id,
    "confirm",
    "用户确认了修复方案",
    { action: task.card?.action ?? null, evidence: task.evidence ?? null },
  );
  task.status = "executing";
  task.updated_ts = nowSec();
  return c.json(publicTask(task));
});

app.post("/api/tasks/:id/reject", (c) => {
  const task = tasks.find((entry) => entry.task_id === c.req.param("id"));
  if (!task) return c.json({ error: "task not found" }, 404);
  if (task.status !== "pending_confirm") {
    return c.json({ error: "task is not pending confirmation" }, 409);
  }
  task.status = "cancelled";
  task.updated_ts = nowSec();
  addAudit(task.instance_id, task.task_id, "reject", "用户暂不处理该修复", {
    action: task.card?.action ?? null,
  });
  return c.json(publicTask(task));
});

app.get("/api/audit", (c) => {
  const instanceId = c.req.query("instance_id");
  const limit = boundedLimit(c.req.query("limit"), 100);
  return c.json(
    audits
      .filter((audit) => !instanceId || audit.instance_id === instanceId)
      .sort((left, right) => right.id - left.id)
      .slice(0, limit),
  );
});

app.get("/api/commands/pending", (c) => {
  const instanceId = c.req.query("instance_id");
  if (!instanceId) {
    return c.json({ error: "instance_id is required" }, 400);
  }
  const diagnosing = tasks
    .filter(
      (entry) =>
        entry.instance_id === instanceId && entry.status === "diagnosing",
    )
    .sort((left, right) => left.created_ts - right.created_ts);
  for (const task of diagnosing) {
    const command = nextDiagnoseCommand(task);
    if (command) return c.json(command);
  }

  const executing = tasks
    .filter(
      (entry) =>
        entry.instance_id === instanceId && entry.status === "executing",
    )
    .sort((left, right) => left.created_ts - right.created_ts);
  for (const task of executing) {
    const command = nextRepairCommand(task);
    if (command) return c.json(command);
  }
  return c.json(null);
});

app.post("/api/commands/:taskId/ack", async (c) => {
  const task = tasks.find((entry) => entry.task_id === c.req.param("taskId"));
  if (!task) return c.json({ error: "task not found" }, 404);
  let body: unknown = {};
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON body" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return c.json({ error: "ack body must be an object" }, 400);
  }
  const instanceId = String(
    (body as { instance_id?: unknown }).instance_id ?? "",
  );
  const commandId = String(
    (body as { command_id?: unknown }).command_id ?? "",
  );
  if (!instanceId) {
    return c.json({ error: "instance_id is required" }, 400);
  }
  if (instanceId !== task.instance_id) {
    return c.json({ error: "instance does not own this task" }, 400);
  }
  if (!commandId) {
    return c.json({ error: "command_id is required" }, 400);
  }

  const phase: "diagnose" | "repair" =
    task.status === "diagnosing" ? "diagnose" : "repair";
  if (task.status !== "diagnosing" && task.status !== "executing") {
    return c.json({ error: "task is not waiting for the sidecar" }, 409);
  }
  const dispatched =
    phase === "diagnose" ? task.diagnose_dispatched : task.repair_dispatched;
  const deadline =
    phase === "diagnose" ? task.diagnose_deadline_ts : task.repair_deadline_ts;
  const expectedCommandId =
    phase === "diagnose" ? task.diagnose_command_id : task.repair_command_id;
  if (dispatched) {
    return c.json({ error: "command already acknowledged" }, 409);
  }
  if (deadline === null || expectedCommandId === null) {
    return c.json({ error: "command has not been issued" }, 409);
  }
  if (commandExpired(deadline)) {
    return c.json({ error: "command lease expired" }, 409);
  }
  if (commandId !== expectedCommandId) {
    return c.json({ error: "command_id mismatch" }, 409);
  }
  if (phase === "diagnose") {
    acknowledgeDiagnose(task);
  } else {
    acknowledgeRepair(task);
  }
  return c.json({ ok: true, task_id: task.task_id });
});

app.get("/api/cases", (c) => {
  const fingerprint = c.req.query("fingerprint");
  const kind = c.req.query("kind");
  const limit = boundedLimit(c.req.query("limit"), 50);
  return c.json(
    cases
      .filter((entry) => !fingerprint || entry.signature.fingerprint === fingerprint)
      .filter((entry) => !kind || entry.signature.kind === kind)
      .sort((left, right) => right.created_ts - left.created_ts)
      .slice(0, limit),
  );
});

app.get("/api/cases/similar", (c) => {
  const fingerprint = c.req.query("fingerprint");
  if (!fingerprint) {
    return c.json({ error: "fingerprint is required" }, 400);
  }
  const limit = boundedLimit(c.req.query("limit"), 5);
  const coach = coachFor(fingerprint);
  const known = cases.find(
    (entry) => entry.signature.fingerprint === fingerprint,
  )?.signature;
  const prefix = fingerprint.split(":")[0] ?? "";
  const kind: FaultKind | null = known
    ? known.kind
    : FAULT_KINDS.includes(prefix as FaultKind)
      ? (prefix as FaultKind)
      : null;
  const rule =
    rules.find(
      (entry) =>
        entry.stage === "active" &&
        (entry.fingerprint === fingerprint ||
          (kind !== null && entry.kind === kind)),
    ) ?? null;
  return c.json({
    coach,
    rule,
    cases: cases
      .filter((entry) => entry.signature.fingerprint === fingerprint)
      .sort((left, right) => right.created_ts - left.created_ts)
      .slice(0, limit),
  });
});

app.get("/api/cases/:id", (c) => {
  const record = cases.find((entry) => entry.case_id === c.req.param("id"));
  if (!record) return c.json({ error: "case not found" }, 404);
  return c.json(record);
});

app.get("/api/rules", (c) => {
  const stage = c.req.query("stage");
  if (stage && !RULE_STAGES.includes(stage as RuleStage)) {
    return c.json({ error: "invalid rule stage" }, 400);
  }
  return c.json(
    rules
      .filter((entry) => !stage || entry.stage === stage)
      .sort((left, right) => (right.promoted_ts ?? right.created_ts) - (left.promoted_ts ?? left.created_ts)),
  );
});

app.get("/api/stats", (c) => {
  const succeeded = cases.filter((entry) => entry.outcome === "succeeded").length;
  return c.json({
    cases_total: cases.length,
    success_rate: cases.length ? succeeded / cases.length : null,
    signatures_known: new Set(cases.map((entry) => entry.signature.fingerprint)).size,
    rules: {
      active: rules.filter((entry) => entry.stage === "active").length,
      draft: rules.filter((entry) => entry.stage === "draft").length,
      shadow: rules.filter((entry) => entry.stage === "shadow").length,
      retired: rules.filter((entry) => entry.stage === "retired").length,
    },
    tasks_total: tasks.length,
    faults_total: events.filter((entry) => entry.type === "fault").length,
  });
});

app.post("/demo/play", (c) => {
  const scenarioId = c.req.query("scenario") as
    | keyof typeof DEMO_SCENARIOS
    | undefined;
  if (!scenarioId || !(scenarioId in DEMO_SCENARIOS)) {
    return c.json({ error: "scenario must be 1, 2, 3 or 4" }, 400);
  }
  const definition = DEMO_SCENARIOS[scenarioId];
  const event = {
    ...definition.fault,
    instance_id: MOCK_INSTANCE_ID,
    seq: nextSeq(MOCK_INSTANCE_ID),
    boot_id: ensureInstance(MOCK_INSTANCE_ID).boot_id ?? "demo",
    ts: nowSec(),
    source: "sidecar" as const,
  };
  const task = ingestEvent(event);
  if (!task) {
    return c.json({ error: "scenario already has an active task" }, 409);
  }
  simulateSidecar(task.task_id, scenarioId);
  return c.json({
    ok: true,
    scenario: Number(scenarioId),
    task_id: task.task_id,
    fingerprint: task.signature.fingerprint,
  });
});

setInterval(() => {
  const instance = instances.get(MOCK_INSTANCE_ID);
  if (instance && effectiveStatus(instance) !== "offline") {
    instance.last_heartbeat_ts = nowSec();
  }
}, 10_000).unref();

setInterval(() => {
  const cutoff = nowSec() - 30 * 60;
  for (const task of tasks) {
    if (task.status === "pending_confirm" && task.created_ts <= cutoff) {
      task.status = "cancelled";
      task.updated_ts = nowSec();
      addAudit(
        task.instance_id,
        task.task_id,
        "reject",
        "任务超过 30 分钟未确认，已自动取消",
      );
    }
  }
}, 10_000).unref();

const isMainModule =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(resolve(process.argv[1] ?? "")).href;

if (isMainModule) {
  const port = Number(process.env.PORT ?? 4200);
  serve({ fetch: app.fetch, port }, (info) => {
    console.log(`ClawOps mock server listening on http://127.0.0.1:${info.port}`);
  });
}
