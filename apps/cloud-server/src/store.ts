import { randomUUID, timingSafeEqual } from "node:crypto";
import type Database from "better-sqlite3";
import {
  ACTION_FOR_KIND,
  ACTION_LABEL,
  ACTIVE_TASK_STATUSES,
  isDiagnosisCard,
  FAULT_KINDS,
  KIND_LABEL,
  RULE_PROMOTION,
  TERMINAL_TASK_STATUSES,
  type CaseCoach,
  type CaseRecord,
  type Command,
  type DetectionRule,
  type DiagnosisCard,
  type DiagnosisEngine,
  type DiagnosisEvidence,
  type EventType,
  type FaultEvent,
  type FaultKind,
  type FaultSignature,
  type RepairAction,
  type RepairTask,
  type RepairVerification,
  type TaskStatus,
  type UplinkEvent,
} from "@clawops/contract";

type Row = Record<string, any>;

export interface StoreOptions {
  now?: () => number;
  diagnoseLeaseSec?: number;
  repairLeaseSec?: number;
  maxCommandAttempts?: number;
}

export interface StoreResult {
  ok: boolean;
  status: number;
  error?: string;
  body?: unknown;
}

const DEFAULT_DIAGNOSE_LEASE_SEC = 60;
const DEFAULT_REPAIR_LEASE_SEC = 300;
const DEFAULT_MAX_ATTEMPTS = 3;

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string" || value.length === 0) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function statusForFault(kind: FaultKind): "warn" | "critical" {
  return kind === "channel" ||
    kind === "skill_loop" ||
    kind === "message_delivery" ||
    kind === "automation" ||
    kind === "dependency"
    ? "warn"
    : "critical";
}

const TERMINAL = new Set<string>(TERMINAL_TASK_STATUSES);
const ACTIVE = new Set<string>(ACTIVE_TASK_STATUSES);

export class CloudStore {
  private readonly db: Database.Database;
  private readonly now: () => number;
  private readonly diagnoseLeaseSec: number;
  private readonly repairLeaseSec: number;
  private readonly maxAttempts: number;

  constructor(db: Database.Database, options: StoreOptions = {}) {
    this.db = db;
    this.now = options.now ?? (() => Math.floor(Date.now() / 1000));
    this.diagnoseLeaseSec =
      options.diagnoseLeaseSec ?? DEFAULT_DIAGNOSE_LEASE_SEC;
    this.repairLeaseSec = options.repairLeaseSec ?? DEFAULT_REPAIR_LEASE_SEC;
    this.maxAttempts = options.maxCommandAttempts ?? DEFAULT_MAX_ATTEMPTS;
  }

  private query<T extends Row = Row>(sql: string, ...params: unknown[]): T[] {
    return this.db.prepare(sql).all(...params) as T[];
  }

  private queryOne<T extends Row = Row>(
    sql: string,
    ...params: unknown[]
  ): T | undefined {
    return this.db.prepare(sql).get(...params) as T | undefined;
  }

  private run(sql: string, ...params: unknown[]): Database.RunResult {
    return this.db.prepare(sql).run(...params);
  }

  private audit(
    instanceId: string,
    taskId: string | null,
    kind: string,
    summary: string,
    detail: unknown = null,
  ): void {
    this.run(
      `INSERT INTO audit_logs (instance_id, task_id, kind, summary, detail_json, ts)
       VALUES (?, ?, ?, ?, ?, ?)`,
      instanceId,
      taskId,
      kind,
      summary,
      detail === null ? null : JSON.stringify(detail),
      this.now(),
    );
  }

  private ensureInstance(instanceId: string): Row {
    let instance = this.queryOne(
      "SELECT * FROM instances WHERE instance_id = ?",
      instanceId,
    );
    if (!instance) {
      this.run(
        `INSERT INTO instances (instance_id, last_heartbeat_ts, status, channels_json, sidecar_json, boot_id, last_seq, created_ts)
         VALUES (?, NULL, 'online', '[]', NULL, NULL, 0, ?)`,
        instanceId,
        this.now(),
      );
      instance = this.queryOne(
        "SELECT * FROM instances WHERE instance_id = ?",
        instanceId,
      );
    }
    return instance as Row;
  }

  hasInstance(instanceId: string): boolean {
    return Boolean(
      this.queryOne(
        "SELECT instance_id FROM instances WHERE instance_id = ?",
        instanceId,
      ),
    );
  }

  createInstance(
    userId: string,
    displayName: string,
    tokenHash: string,
  ): { instance_id: string; display_name: string; created_ts: number } {
    let instanceId = "";
    do {
      instanceId = `claw-${randomUUID().replaceAll("-", "").slice(0, 10)}`;
    } while (this.hasInstance(instanceId));
    const created = this.now();
    this.run(
      `INSERT INTO instances
       (instance_id, last_heartbeat_ts, status, channels_json, sidecar_json,
        boot_id, last_seq, created_ts, user_id, display_name, token_hash, token_rotated_ts)
       VALUES (?, NULL, 'offline', '[]', NULL, NULL, 0, ?, ?, ?, ?, ?)`,
      instanceId,
      created,
      userId,
      displayName,
      tokenHash,
      created,
    );
    return { instance_id: instanceId, display_name: displayName, created_ts: created };
  }

  listUnclaimedInstances(): unknown[] {
    return this.query(
      "SELECT * FROM instances WHERE user_id IS NULL ORDER BY created_ts ASC",
    ).map((instance) => ({
      instance_id: instance.instance_id,
      display_name: instance.display_name ?? "",
      status: this.instanceStatus(instance),
      last_heartbeat_ts: instance.last_heartbeat_ts,
      created_ts: instance.created_ts,
      channels: parseJson(instance.channels_json, []),
      pending_tasks: this.queryOne(
        `SELECT COUNT(*) AS count FROM tasks
         WHERE instance_id = ? AND status IN ('pending_confirm','confirmed','executing')`,
        instance.instance_id,
      )?.count ?? 0,
    }));
  }

  claimInstance(
    instanceId: string,
    userId: string,
    tokenHash: string,
  ): boolean {
    const result = this.run(
      "UPDATE instances SET user_id = ?, token_hash = ?, token_rotated_ts = ? WHERE instance_id = ? AND user_id IS NULL",
      userId,
      tokenHash,
      this.now(),
      instanceId,
    );
    return result.changes === 1;
  }

  rotateInstanceToken(
    instanceId: string,
    userId: string,
    tokenHash: string,
  ): boolean {
    const result = this.run(
      "UPDATE instances SET token_hash = ?, token_rotated_ts = ? WHERE instance_id = ? AND user_id = ?",
      tokenHash,
      this.now(),
      instanceId,
      userId,
    );
    return result.changes === 1;
  }

  authenticateInstance(instanceId: string, tokenHash: string): boolean {
    const row = this.queryOne(
      "SELECT token_hash FROM instances WHERE instance_id = ?",
      instanceId,
    );
    if (!row || typeof row.token_hash !== "string") return false;
    const expected = Buffer.from(row.token_hash, "utf8");
    const actual = Buffer.from(tokenHash, "utf8");
    return (
      expected.length === actual.length && timingSafeEqual(expected, actual)
    );
  }

  instanceOwner(instanceId: string): string | null {
    const row = this.queryOne(
      "SELECT user_id FROM instances WHERE instance_id = ?",
      instanceId,
    );
    return typeof row?.user_id === "string" ? row.user_id : null;
  }

  private instanceOwnedBy(instanceId: string, userId: string): boolean {
    return this.instanceOwner(instanceId) === userId;
  }

  private taskOwnedBy(task: Row, userId: string): boolean {
    return this.instanceOwnedBy(String(task.instance_id), userId);
  }

  private instanceStatus(row: Row): string {
    if (
      row.last_heartbeat_ts === null ||
      this.now() - Number(row.last_heartbeat_ts) > 30
    ) {
      return "offline";
    }
    return String(row.status);
  }

  private openTasks(instanceId: string): Row[] {
    return this.query(
      "SELECT * FROM tasks WHERE instance_id = ? AND status NOT IN ('succeeded','recovered','failed','cancelled')",
      instanceId,
    );
  }

  private statusForInstance(instance: Row, gatewayOk: boolean): string {
    const rank = (value: string): number =>
      value === "critical" ? 2 : value === "warn" ? 1 : 0;
    let status = String(instance.status);
    const open = this.openTasks(String(instance.instance_id));
    for (const task of open) {
      const signature = parseJson<FaultSignature | null>(
        task.signature_json,
        null,
      );
      if (!signature) continue;
      const faultStatus = statusForFault(signature.kind);
      if (rank(faultStatus) > rank(status)) status = faultStatus;
    }
    const failed = this.queryOne(
      "SELECT task_id FROM tasks WHERE instance_id = ? AND status = 'failed' LIMIT 1",
      instance.instance_id,
    );
    if (open.length > 0 || failed) return status;
    if (!gatewayOk) return "critical";
    const channels = parseJson<{ ok: boolean }[]>(instance.channels_json, []);
    if (channels.some((channel) => !channel.ok)) return "warn";
    return "online";
  }

  private toTask(row: Row): RepairTask {
    const task: RepairTask = {
      task_id: String(row.task_id),
      instance_id: String(row.instance_id),
      signature: parseJson<FaultSignature>(row.signature_json, {
        fingerprint: "",
        kind: "channel",
        subject: "unknown",
        detail: "",
      }),
      status: String(row.status) as TaskStatus,
      created_ts: Number(row.created_ts),
      updated_ts: Number(row.updated_ts),
    };
    const card = parseJson<DiagnosisCard | null>(row.card_json, null);
    if (card) task.card = card;
    const evidence = parseJson<DiagnosisEvidence | null>(
      row.evidence_json,
      null,
    );
    if (evidence) task.evidence = evidence;
    if (row.engine) task.engine = String(row.engine) as DiagnosisEngine;
    if (row.result_detail !== null && row.result_detail !== undefined) {
      task.result_detail = String(row.result_detail);
    }
    const verification = parseJson<RepairVerification | null>(
      row.verification_json,
      null,
    );
    if (verification) task.verification = verification;
    return task;
  }

  private taskRow(taskId: string): Row | undefined {
    return this.queryOne("SELECT * FROM tasks WHERE task_id = ?", taskId);
  }

  private taskAudits(taskId: string): unknown[] {
    return this.query(
      "SELECT * FROM audit_logs WHERE task_id = ? ORDER BY id DESC",
      taskId,
    ).map((row) => ({
      id: row.id,
      instance_id: row.instance_id,
      task_id: row.task_id,
      kind: row.kind,
      summary: row.summary,
      detail_json: parseJson(row.detail_json, null),
      ts: row.ts,
    }));
  }

  private caseRows(taskId: string): CaseRecord[] {
    return this.query(
      "SELECT * FROM cases WHERE task_id = ? ORDER BY created_ts DESC",
      taskId,
    ).map((row) => this.toCase(row));
  }

  private toCase(row: Row): CaseRecord {
    return {
      case_id: row.case_id,
      signature: parseJson(row.signature_json, {
        fingerprint: "",
        kind: "channel",
        subject: "unknown",
        detail: "",
      }),
      instance_id: row.instance_id,
      task_id: row.task_id,
      card_title: row.card_title,
      action: row.action,
      action_params: parseJson(row.action_params_json, {}),
      engine: row.engine,
      outcome: row.outcome,
      verification_ok: Boolean(row.verification_ok),
      elapsed_ms: Number(row.elapsed_ms),
      created_ts: Number(row.created_ts),
    };
  }

  coachFor(fingerprint: string): CaseCoach {
    const matched = this.query(
      "SELECT * FROM cases WHERE fingerprint = ? ORDER BY created_ts DESC",
      fingerprint,
    );
    if (matched.length === 0) {
      return {
        fingerprint,
        sample_size: 0,
        success_rate: null,
        best_action: null,
        case_ids: [],
        updated_ts: this.now(),
      };
    }
    const succeeded = matched.filter((row) => row.outcome === "succeeded");
    const counts = new Map<string, number>();
    for (const row of succeeded) {
      counts.set(row.action, (counts.get(row.action) ?? 0) + 1);
    }
    let bestAction: RepairAction | null = null;
    let bestCount = 0;
    for (const [action, count] of counts) {
      if (count > bestCount) {
        bestAction = action as RepairAction;
        bestCount = count;
      }
    }
    return {
      fingerprint,
      sample_size: matched.length,
      success_rate: succeeded.length / matched.length,
      best_action: bestAction,
      case_ids: matched.slice(0, 5).map((row) => row.case_id),
      updated_ts: Number(matched[0]?.created_ts ?? this.now()),
    };
  }

  private activeRuleFor(signature: FaultSignature): DetectionRule | null {
    return (
      this.queryOne(
        `SELECT * FROM rules
         WHERE stage = 'active' AND (fingerprint = ? OR (fingerprint IS NULL AND kind = ?) OR (fingerprint IS NOT NULL AND kind = ?))
         ORDER BY CASE WHEN fingerprint = ? THEN 0 ELSE 1 END, promoted_ts DESC
         LIMIT 1`,
        signature.fingerprint,
        signature.kind,
        signature.kind,
        signature.fingerprint,
      ) ?? null
    ) as unknown as DetectionRule | null;
  }

  private evidenceFor(signature: FaultSignature): DiagnosisEvidence {
    const coach = this.coachFor(signature.fingerprint);
    const rule = this.activeRuleFor(signature);
    const rate = coach.success_rate ?? 0;
    const confidence =
      coach.sample_size >= 5 && rate >= 0.8
        ? "high"
        : coach.sample_size >= 2
          ? "medium"
          : "low";
    return {
      sample_size: coach.sample_size,
      success_rate: coach.success_rate,
      case_ids: coach.case_ids,
      matched_rule_id: rule ? String((rule as Row).rule_id) : null,
      confidence,
    };
  }

  private detect(
    event: FaultEvent,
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
    const action = ACTION_FOR_KIND[signature.kind];
    const actionParams: Record<string, unknown> =
      signature.kind === "channel"
        ? { channel: String(payload.attributes.channel ?? signature.subject) }
        : signature.kind === "skill_loop"
          ? { skill: signature.subject }
          : signature.kind === "subagent"
            ? { subagent_id: signature.subject }
            : {};
    return { action, action_params: actionParams };
  }

  private createTask(
    event: FaultEvent,
    detection: { action: RepairAction; action_params: Record<string, unknown> },
  ): string | null {
    const existing = this.queryOne(
      `SELECT task_id FROM tasks WHERE instance_id = ? AND fingerprint = ? AND status NOT IN ('succeeded','recovered','failed','cancelled') LIMIT 1`,
      event.instance_id,
      event.signature.fingerprint,
    );
    if (existing) return null;
    const taskId = `t-${randomUUID().slice(0, 8)}`;
    const ts = this.now();
    this.run(
      `INSERT INTO tasks
       (task_id, instance_id, fingerprint, signature_json, status, created_ts, updated_ts)
       VALUES (?, ?, ?, ?, 'diagnosing', ?, ?)`,
      taskId,
      event.instance_id,
      event.signature.fingerprint,
      JSON.stringify(event.signature),
      ts,
      ts,
    );
    this.audit(
      event.instance_id,
      taskId,
      "detect",
      `检测到异常：${event.signature.kind}`,
      {
        fingerprint: event.signature.fingerprint,
        subject: event.signature.subject,
        detail: event.signature.detail,
        action: detection.action,
        action_params: detection.action_params,
      },
    );
    return taskId;
  }

  private applyHeartbeat(event: Extract<UplinkEvent, { type: "heartbeat" }>): void {
    const instance = this.ensureInstance(event.instance_id);
    if (event.payload.channels.length > 0) {
      instance.channels_json = JSON.stringify(event.payload.channels);
    }
    const sidecar = {
      ...event.payload.sidecar,
      last_seen_ts: this.now(),
      gateway_ok: event.payload.gateway_ok,
      plugin_connected: event.payload.plugin_connected,
    };
    this.run(
      `UPDATE instances SET last_heartbeat_ts = ?, channels_json = ?, sidecar_json = ? WHERE instance_id = ?`,
      this.now(),
      instance.channels_json,
      JSON.stringify(sidecar),
      event.instance_id,
    );
    const status = this.statusForInstance(
      instance,
      event.payload.gateway_ok,
    );
    this.run(
      "UPDATE instances SET status = ? WHERE instance_id = ?",
      status,
      event.instance_id,
    );
  }

  private applyFault(event: FaultEvent): string | null {
    const instance = this.ensureInstance(event.instance_id);
    const status = statusForFault(event.signature.kind);
    const channels = parseJson<{ name: string; ok: boolean }[]>(
      instance.channels_json,
      [],
    );
    if (event.signature.kind === "channel") {
      const channelName = String(event.payload.attributes.channel ?? "");
      const next = channels.map((channel) =>
        channel.name === channelName ? { ...channel, ok: false } : channel,
      );
      this.run(
        "UPDATE instances SET status = ?, channels_json = ? WHERE instance_id = ?",
        status,
        JSON.stringify(next),
        event.instance_id,
      );
    } else {
      this.run(
        "UPDATE instances SET status = ? WHERE instance_id = ?",
        status,
        event.instance_id,
      );
    }
    const detection = this.detect(event);
    if (!detection) return null;
    return this.createTask(event, detection);
  }

  private applyRecovery(
    event: Extract<UplinkEvent, { type: "recovery" }>,
  ): void {
    const rows = this.query(
      `SELECT * FROM tasks WHERE instance_id = ? AND fingerprint = ?
       AND status IN ('diagnosing','notified')`,
      event.instance_id,
      event.payload.fingerprint,
    );
    for (const task of rows) {
      this.run(
        `UPDATE tasks SET status = 'recovered', result_detail = ?, updated_ts = ? WHERE task_id = ?`,
        event.payload.detail,
        this.now(),
        task.task_id,
      );
      this.audit(
        event.instance_id,
        String(task.task_id),
        "recovered",
        `异常已恢复：${event.payload.detail}`,
        event.payload,
      );
    }
    if (rows.length === 0) return;
    const instance = this.ensureInstance(event.instance_id);
    const sidecar = parseJson<{ gateway_ok?: boolean }>(instance.sidecar_json, {});
    this.run(
      "UPDATE instances SET status = ? WHERE instance_id = ?",
      this.statusForInstance(instance, sidecar.gateway_ok === true),
      event.instance_id,
    );
  }

  private applyDiagnosis(
    event: Extract<UplinkEvent, { type: "diag_result" }>,
  ): StoreResult {
    const task = this.taskRow(event.payload.task_id);
    if (!task) return { ok: false, status: 404, error: "task not found" };
    if (task.instance_id !== event.instance_id) {
      return { ok: false, status: 400, error: "event instance does not own this task" };
    }
    if (task.status !== "diagnosing") {
      return { ok: false, status: 409, error: "task is not diagnosing" };
    }
    if (!isDiagnosisCard(event.payload.card)) {
      return { ok: false, status: 400, error: "diagnosis card is invalid" };
    }
    const card = event.payload.card;
    const signature = parseJson<FaultSignature>(task.signature_json, {} as FaultSignature);
    if (card.action !== ACTION_FOR_KIND[signature.kind]) {
      return { ok: false, status: 400, error: "diagnosis action does not match the fault kind" };
    }
    const engine = event.payload.engine;
    const notifyOnly = card.action === "notify_only";
    this.run(
      `UPDATE tasks SET card_json = ?, evidence_json = ?, engine = ?, status = ?, result_detail = ?, updated_ts = ? WHERE task_id = ?`,
      JSON.stringify(card),
      JSON.stringify(event.payload.evidence),
      engine,
      notifyOnly ? "notified" : "pending_confirm",
      notifyOnly ? "仅通知，未执行修复；等待恢复信号" : null,
      this.now(),
      task.task_id,
    );
    this.audit(
      event.instance_id,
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
    return { ok: true, status: 200 };
  }

  private recordCase(
    task: Row,
    verification: RepairVerification,
  ): void {
    const card = parseJson<DiagnosisCard | null>(task.card_json, null);
    const signature = parseJson<FaultSignature>(task.signature_json, {
      fingerprint: "",
      kind: "channel",
      subject: "unknown",
      detail: "",
    });
    const caseId = `case-${randomUUID().slice(0, 8)}`;
    const outcome = task.status === "succeeded" ? "succeeded" : "failed";
    const engine = (task.engine ?? "template") as DiagnosisEngine;
    this.run(
      `INSERT INTO cases
       (case_id, instance_id, task_id, fingerprint, signature_json, card_title, action, action_params_json, engine, outcome, verification_ok, elapsed_ms, created_ts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      caseId,
      task.instance_id,
      task.task_id,
      signature.fingerprint,
      JSON.stringify(signature),
      card?.title ?? KIND_LABEL[signature.kind],
      card?.action ?? ACTION_FOR_KIND[signature.kind],
      JSON.stringify(card?.action_params ?? {}),
      engine,
      outcome,
      verification.ok ? 1 : 0,
      verification.elapsed_ms,
      this.now(),
    );
    this.audit(
      task.instance_id,
      task.task_id,
      "case",
      `病例已入库：${card?.title ?? KIND_LABEL[signature.kind]}`,
      {
        case_id: caseId,
        outcome,
        success_rate: this.coachFor(signature.fingerprint).success_rate,
      },
    );
  }

  private distillRule(
    instanceId: string,
    signature: FaultSignature,
    action: RepairAction,
  ): void {
    const coach = this.coachFor(signature.fingerprint);
    if (coach.sample_size < RULE_PROMOTION.draft_sample) return;
    const rate = coach.success_rate ?? 0;
    if (rate < RULE_PROMOTION.min_success_rate) return;
    const existing = this.queryOne(
      "SELECT * FROM rules WHERE fingerprint = ? AND action = ?",
      signature.fingerprint,
      action,
    );
    if (!existing) {
      const ruleId = `rule-${randomUUID().slice(0, 6)}`;
      this.run(
        `INSERT INTO rules (rule_id, kind, fingerprint, action, stage, sample_size, success_rate, created_ts, promoted_ts, note)
         VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, NULL, ?)`,
        ruleId,
        signature.kind,
        signature.fingerprint,
        action,
        coach.sample_size,
        rate,
        this.now(),
        `由 ${coach.sample_size} 个同类病例自动总结`,
      );
      this.audit(
        instanceId,
        null,
        "rule",
        `云端从病例库总结出新规则：${signature.kind} → ${ACTION_LABEL[action]}`,
        { rule_id: ruleId, stage: "draft", sample_size: coach.sample_size },
      );
      return;
    }
    if (
      existing.stage === "draft" &&
      coach.sample_size >= RULE_PROMOTION.active_sample
    ) {
      this.run(
        "UPDATE rules SET stage = 'active', sample_size = ?, success_rate = ?, promoted_ts = ? WHERE rule_id = ?",
        coach.sample_size,
        rate,
        this.now(),
        existing.rule_id,
      );
      this.audit(
        instanceId,
        null,
        "rule",
        `规则转正：${signature.kind} → ${ACTION_LABEL[action]}`,
        {
          rule_id: existing.rule_id,
          sample_size: coach.sample_size,
          success_rate: rate,
        },
      );
    }
  }

  private applyRepairResult(
    event: Extract<UplinkEvent, { type: "repair_result" }>,
  ): StoreResult {
    const task = this.taskRow(event.payload.task_id);
    if (!task) return { ok: false, status: 404, error: "task not found" };
    if (task.instance_id !== event.instance_id) {
      return { ok: false, status: 400, error: "event instance does not own this task" };
    }
    if (task.status !== "executing") {
      return { ok: false, status: 409, error: "task is not executing" };
    }
    const card = parseJson<DiagnosisCard | null>(task.card_json, null);
    if (card && card.action !== event.payload.action) {
      return {
        ok: false,
        status: 400,
        error: "repair action does not match the confirmed card",
      };
    }
    const ok =
      event.payload.ok === true && event.payload.verification.ok === true;
    this.run(
      `UPDATE tasks SET status = ?, result_detail = ?, verification_json = ?, updated_ts = ? WHERE task_id = ?`,
      ok ? "succeeded" : "failed",
      event.payload.detail,
      JSON.stringify(event.payload.verification),
      this.now(),
      task.task_id,
    );
    this.audit(
      task.instance_id,
      task.task_id,
      "result",
      ok ? `修复成功：${event.payload.detail}` : `修复失败：${event.payload.detail}`,
      {
        action: event.payload.action,
        ok: event.payload.ok,
        detail: event.payload.detail,
        verification: event.payload.verification,
      },
    );
    const instance = this.ensureInstance(String(task.instance_id));
    const channels = parseJson<{ name: string; ok: boolean }[]>(
      instance.channels_json,
      [],
    );
    if (ok) {
      const nextChannels =
        parseJson<FaultSignature>(task.signature_json, {} as FaultSignature)
          .kind === "channel"
          ? channels.map((channel) => ({ ...channel, ok: true }))
          : channels;
      instance.channels_json = JSON.stringify(nextChannels);
      this.run(
        "UPDATE instances SET status = ?, channels_json = ?, last_heartbeat_ts = ? WHERE instance_id = ?",
        this.statusForInstance(instance, event.payload.verification.gateway_ok),
        instance.channels_json,
        this.now(),
        task.instance_id,
      );
    }
    const refreshed = this.taskRow(String(task.task_id));
    if (refreshed) {
      this.recordCase(refreshed, event.payload.verification);
      const signature = parseJson<FaultSignature>(task.signature_json, {} as FaultSignature);
      this.distillRule(String(task.instance_id), signature, event.payload.action);
    }
    return { ok: true, status: 200 };
  }

  ingestEvent(event: UplinkEvent): StoreResult {
    const transaction = this.db.transaction((): StoreResult => {
      const instance = this.ensureInstance(event.instance_id);
      if (event.boot_id !== instance.boot_id) {
        this.run(
          "UPDATE instances SET boot_id = ?, last_seq = 0 WHERE instance_id = ?",
          event.boot_id,
          event.instance_id,
        );
        instance.boot_id = event.boot_id;
        instance.last_seq = 0;
      }
      if (event.seq <= Number(instance.last_seq)) {
        return { ok: true, status: 200, body: { task_id: null, duplicate: true } };
      }
      this.run(
        "UPDATE instances SET last_seq = ? WHERE instance_id = ?",
        event.seq,
        event.instance_id,
      );
      this.run(
        `INSERT INTO events (instance_id, boot_id, type, severity, source, seq, payload_json, ts)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        event.instance_id,
        event.boot_id,
        event.type,
        event.severity,
        event.source,
        event.seq,
        JSON.stringify(event.payload),
        event.ts,
      );

      let taskId: string | null = null;
      let result: StoreResult | null = null;
      switch (event.type) {
        case "heartbeat":
          this.applyHeartbeat(event);
          break;
        case "guardian":
          this.audit(
            event.instance_id,
            null,
            "guardian",
            `边车守护事件：${event.payload.stage}`,
            event.payload,
          );
          if (event.payload.stage === "gateway_down") {
            this.run(
              "UPDATE instances SET status = 'critical' WHERE instance_id = ?",
              event.instance_id,
            );
          }
          break;
        case "fault":
          taskId = this.applyFault(event);
          break;
        case "recovery":
          this.applyRecovery(event);
          break;
        case "diag_result":
          result = this.applyDiagnosis(event);
          break;
        case "repair_result":
          result = this.applyRepairResult(event);
          break;
        case "usage":
          this.audit(
            event.instance_id,
            null,
            "ai_usage",
            `模型 ${event.payload.model} 使用 ${event.payload.input_tokens + event.payload.output_tokens} tokens，估算 $${event.payload.estimated_cost_usd.toFixed(4)}`,
            event.payload,
          );
          break;
      }
      if (result && !result.ok) {
        throw Object.assign(new Error(result.error), { result });
      }
      return { ok: true, status: 200, body: { task_id: taskId } };
    });
    try {
      return transaction();
    } catch (error) {
      const result = (error as { result?: StoreResult }).result;
      if (result) return result;
      throw error;
    }
  }

  ownershipError(event: UplinkEvent): string | null {
    if (event.type !== "diag_result" && event.type !== "repair_result") {
      return null;
    }
    const task = this.taskRow(event.payload.task_id);
    if (!task) return null;
    if (task.instance_id !== event.instance_id) {
      return "event instance does not own this task";
    }
    const card = parseJson<DiagnosisCard | null>(task.card_json, null);
    if (
      event.type === "repair_result" &&
      card &&
      card.action !== event.payload.action
    ) {
      return "repair action does not match the confirmed card";
    }
    return null;
  }

  listInstances(userId?: string): unknown[] {
    const rows = userId
      ? this.query(
          "SELECT * FROM instances WHERE user_id = ? ORDER BY created_ts DESC",
          userId,
        )
      : this.query("SELECT * FROM instances ORDER BY created_ts DESC");
    return rows.map((instance) => {
      const sidecar = parseJson(instance.sidecar_json, null);
      const pending = this.queryOne(
        `SELECT COUNT(*) AS count FROM tasks
         WHERE instance_id = ? AND status IN ('pending_confirm','confirmed','executing')`,
        instance.instance_id,
      );
      return {
        instance_id: instance.instance_id,
        display_name: instance.display_name ?? "",
        status: this.instanceStatus(instance),
        last_heartbeat_ts: instance.last_heartbeat_ts,
        created_ts: instance.created_ts,
        channels: parseJson(instance.channels_json, []),
        sidecar,
        pending_tasks: Number(pending?.count ?? 0),
      };
    });
  }

  listEvents(
    instanceId: string,
    limit: number,
    userId?: string,
  ): unknown[] | null {
    if (!this.hasInstance(instanceId)) return null;
    if (userId && !this.instanceOwnedBy(instanceId, userId)) return null;
    return this.query(
      "SELECT * FROM events WHERE instance_id = ? ORDER BY id DESC LIMIT ?",
      instanceId,
      limit,
    ).map((row) => ({
      id: row.id,
      instance_id: row.instance_id,
      type: row.type,
      severity: row.severity,
      source: row.source,
      boot_id: row.boot_id,
      seq: row.seq,
      payload: parseJson(row.payload_json, {}),
      ts: row.ts,
    }));
  }

  listTasks(status?: string, userId?: string): RepairTask[] {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (status) {
      conditions.push("t.status = ?");
      params.push(status);
    }
    if (userId) {
      conditions.push("i.user_id = ?");
      params.push(userId);
    }
    const where = conditions.length ? ` WHERE ${conditions.join(" AND ")}` : "";
    const rows = this.query(
      `SELECT t.* FROM tasks t JOIN instances i ON i.instance_id = t.instance_id${where} ORDER BY t.created_ts DESC`,
      ...params,
    );
    return rows.map((row) => this.toTask(row));
  }

  taskDetail(taskId: string, userId?: string): unknown | null {
    const row = this.taskRow(taskId);
    if (!row) return null;
    if (userId && !this.taskOwnedBy(row, userId)) return null;
    const signature = parseJson<FaultSignature>(row.signature_json, {} as FaultSignature);
    return {
      ...this.toTask(row),
      audits: this.taskAudits(taskId),
      cases: this.caseRows(taskId),
      coach: this.coachFor(signature.fingerprint),
    };
  }

  confirm(taskId: string, userId?: string): StoreResult {
    const transaction = this.db.transaction((): StoreResult => {
      const task = this.taskRow(taskId);
      if (!task || (userId && !this.taskOwnedBy(task, userId))) {
        return { ok: false, status: 404, error: "task not found" };
      }
      if (task.status !== "pending_confirm") {
        return { ok: false, status: 409, error: "task is not pending confirmation" };
      }
      this.audit(
        task.instance_id,
        taskId,
        "confirm",
        "用户确认了修复方案",
        {
          action: parseJson<DiagnosisCard | null>(task.card_json, null)?.action ?? null,
          evidence: parseJson(task.evidence_json, null),
        },
      );
      this.run(
        "UPDATE tasks SET status = 'executing', updated_ts = ? WHERE task_id = ?",
        this.now(),
        taskId,
      );
      return { ok: true, status: 200, body: this.toTask(this.taskRow(taskId) as Row) };
    });
    return transaction();
  }

  reject(taskId: string, userId?: string): StoreResult {
    const transaction = this.db.transaction((): StoreResult => {
      const task = this.taskRow(taskId);
      if (!task || (userId && !this.taskOwnedBy(task, userId))) {
        return { ok: false, status: 404, error: "task not found" };
      }
      if (task.status !== "pending_confirm") {
        return { ok: false, status: 409, error: "task is not pending confirmation" };
      }
      this.run(
        "UPDATE tasks SET status = 'cancelled', updated_ts = ? WHERE task_id = ?",
        this.now(),
        taskId,
      );
      this.audit(task.instance_id, taskId, "reject", "用户暂不处理该修复", {
        action: parseJson<DiagnosisCard | null>(task.card_json, null)?.action ?? null,
      });
      return { ok: true, status: 200, body: this.toTask(this.taskRow(taskId) as Row) };
    });
    return transaction();
  }

  private failStalledTask(task: Row, phase: "diagnose" | "repair"): void {
    const attempts =
      phase === "diagnose" ? task.diagnose_attempts : task.repair_attempts;
    const detail =
      phase === "diagnose"
        ? `边车诊断超过 ${attempts} 次尝试仍未完成`
        : `边车修复超过 ${attempts} 次尝试仍未完成`;
    this.run(
      "UPDATE tasks SET status = 'failed', result_detail = ?, updated_ts = ? WHERE task_id = ?",
      detail,
      this.now(),
      task.task_id,
    );
    this.audit(task.instance_id, task.task_id, "result", detail, {
      phase,
      attempts,
    });
  }

  pendingCommand(instanceId: string): StoreResult {
    const transaction = this.db.transaction((): StoreResult => {
      const diagnosing = this.query(
        "SELECT * FROM tasks WHERE instance_id = ? AND status = 'diagnosing' ORDER BY created_ts ASC",
        instanceId,
      );
      for (const task of diagnosing) {
        const expired =
          task.diagnose_deadline_ts !== null &&
          this.now() >= Number(task.diagnose_deadline_ts);
        if (task.diagnose_dispatched && task.diagnose_deadline_ts !== null && !expired) {
          continue;
        }
        if (expired) {
          if (Number(task.diagnose_attempts) >= this.maxAttempts) {
            this.failStalledTask(task, "diagnose");
            continue;
          }
          this.run(
            `UPDATE tasks SET diagnose_attempts = diagnose_attempts + 1,
              diagnose_dispatched = 0, diagnose_deadline_ts = ? WHERE task_id = ?`,
            this.now() + this.diagnoseLeaseSec,
            task.task_id,
          );
          this.audit(
            task.instance_id,
            task.task_id,
            "redrive",
            `诊断命令租约到期，第 ${Number(task.diagnose_attempts) + 1} 次重投`,
            { command_id: task.diagnose_command_id },
          );
          task.diagnose_attempts = Number(task.diagnose_attempts) + 1;
          task.diagnose_deadline_ts = this.now() + this.diagnoseLeaseSec;
          task.diagnose_dispatched = 0;
        } else if (task.diagnose_deadline_ts === null) {
          this.run(
            `UPDATE tasks SET diagnose_attempts = 1, diagnose_command_id = ?,
             diagnose_deadline_ts = ? WHERE task_id = ?`,
            `cmd-${randomUUID().slice(0, 8)}`,
            this.now() + this.diagnoseLeaseSec,
            task.task_id,
          );
          task.diagnose_attempts = 1;
          task.diagnose_command_id = this.taskRow(String(task.task_id))?.diagnose_command_id;
          task.diagnose_deadline_ts = this.now() + this.diagnoseLeaseSec;
        }
        const commandId =
          task.diagnose_command_id ?? this.taskRow(String(task.task_id))?.diagnose_command_id;
        if (!commandId) continue;
        const signature = parseJson<FaultSignature>(task.signature_json, {} as FaultSignature);
        const command: Command = {
          kind: "diagnose",
          command_id: String(commandId),
          task_id: String(task.task_id),
          signature,
          deadline_ts: Number(task.diagnose_deadline_ts),
        };
        this.run(
          "UPDATE tasks SET updated_ts = ? WHERE task_id = ?",
          this.now(),
          task.task_id,
        );
        return { ok: true, status: 200, body: command };
      }

      const executing = this.query(
        "SELECT * FROM tasks WHERE instance_id = ? AND status = 'executing' ORDER BY created_ts ASC",
        instanceId,
      );
      for (const task of executing) {
        const card = parseJson<DiagnosisCard | null>(task.card_json, null);
        if (!card) continue;
        const expired =
          task.repair_deadline_ts !== null &&
          this.now() >= Number(task.repair_deadline_ts);
        if (task.repair_dispatched && task.repair_deadline_ts !== null && !expired) {
          continue;
        }
        if (expired) {
          if (Number(task.repair_attempts) >= this.maxAttempts) {
            this.failStalledTask(task, "repair");
            continue;
          }
          this.run(
            `UPDATE tasks SET repair_attempts = repair_attempts + 1,
             repair_dispatched = 0, repair_deadline_ts = ? WHERE task_id = ?`,
            this.now() + this.repairLeaseSec,
            task.task_id,
          );
          this.audit(
            task.instance_id,
            task.task_id,
            "redrive",
            `修复命令租约到期，第 ${Number(task.repair_attempts) + 1} 次重投`,
            { command_id: task.repair_command_id },
          );
          task.repair_attempts = Number(task.repair_attempts) + 1;
          task.repair_deadline_ts = this.now() + this.repairLeaseSec;
          task.repair_dispatched = 0;
        } else if (task.repair_deadline_ts === null) {
          this.run(
            `UPDATE tasks SET repair_attempts = 1, repair_command_id = ?,
             repair_deadline_ts = ? WHERE task_id = ?`,
            `cmd-${randomUUID().slice(0, 8)}`,
            this.now() + this.repairLeaseSec,
            task.task_id,
          );
          task.repair_attempts = 1;
          task.repair_command_id = this.taskRow(String(task.task_id))?.repair_command_id;
          task.repair_deadline_ts = this.now() + this.repairLeaseSec;
        }
        const commandId =
          task.repair_command_id ?? this.taskRow(String(task.task_id))?.repair_command_id;
        if (!commandId) continue;
        const signature = parseJson<FaultSignature>(task.signature_json, {} as FaultSignature);
        const command: Command = {
          kind: "repair",
          command_id: String(commandId),
          task_id: String(task.task_id),
          action: card.action,
          action_params: card.action_params,
          signature,
          deadline_ts: Number(task.repair_deadline_ts),
        };
        this.run(
          "UPDATE tasks SET updated_ts = ? WHERE task_id = ?",
          this.now(),
          task.task_id,
        );
        return { ok: true, status: 200, body: command };
      }
      return { ok: true, status: 200, body: null };
    });
    return transaction();
  }

  ack(
    instanceId: string,
    taskId: string,
    commandId: string,
  ): StoreResult {
    const transaction = this.db.transaction((): StoreResult => {
      const task = this.taskRow(taskId);
      if (!task) return { ok: false, status: 404, error: "task not found" };
      if (task.instance_id !== instanceId) {
        return { ok: false, status: 400, error: "instance does not own this task" };
      }
      const phase =
        task.status === "diagnosing"
          ? "diagnose"
          : task.status === "executing"
            ? "repair"
            : null;
      if (!phase) {
        return { ok: false, status: 409, error: "task is not waiting for the sidecar" };
      }
      const dispatched =
        phase === "diagnose" ? task.diagnose_dispatched : task.repair_dispatched;
      const deadline =
        phase === "diagnose"
          ? task.diagnose_deadline_ts
          : task.repair_deadline_ts;
      const expected =
        phase === "diagnose"
          ? task.diagnose_command_id
          : task.repair_command_id;
      if (dispatched) {
        return { ok: false, status: 409, error: "command already acknowledged" };
      }
      if (deadline === null || expected === null) {
        return { ok: false, status: 409, error: "command has not been issued" };
      }
      if (this.now() >= Number(deadline)) {
        return { ok: false, status: 409, error: "command lease expired" };
      }
      if (commandId !== expected) {
        return { ok: false, status: 409, error: "command_id mismatch" };
      }
      if (phase === "diagnose") {
        this.run(
          "UPDATE tasks SET diagnose_dispatched = 1, updated_ts = ? WHERE task_id = ?",
          this.now(),
          taskId,
        );
      } else {
        this.run(
          "UPDATE tasks SET repair_dispatched = 1, updated_ts = ? WHERE task_id = ?",
          this.now(),
          taskId,
        );
        const card = parseJson<DiagnosisCard | null>(task.card_json, null);
        this.audit(
          task.instance_id,
          taskId,
          "execute",
          `边车已接管修复指令：${card ? ACTION_LABEL[card.action] : task.task_id}`,
          {
            action: card?.action ?? null,
            params: card?.action_params ?? {},
          },
        );
      }
      return { ok: true, status: 200, body: { ok: true, task_id: taskId } };
    });
    return transaction();
  }

  listAudit(
    instanceId: string | undefined,
    limit: number,
    userId?: string,
  ): unknown[] {
    let rows: Row[];
    if (instanceId) {
      if (userId && !this.instanceOwnedBy(instanceId, userId)) return [];
      rows = this.query(
        "SELECT * FROM audit_logs WHERE instance_id = ? ORDER BY id DESC LIMIT ?",
        instanceId,
        limit,
      );
    } else if (userId) {
      rows = this.query(
        `SELECT a.* FROM audit_logs a
         JOIN instances i ON i.instance_id = a.instance_id
         WHERE i.user_id = ? ORDER BY a.id DESC LIMIT ?`,
        userId,
        limit,
      );
    } else {
      rows = this.query("SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?", limit);
    }
    return rows.map((row) => ({
      id: row.id,
      instance_id: row.instance_id,
      task_id: row.task_id,
      kind: row.kind,
      summary: row.summary,
      detail_json: parseJson(row.detail_json, null),
      ts: row.ts,
    }));
  }

  listCases(
    fingerprint: string | undefined,
    kind: string | undefined,
    limit: number,
    userId?: string,
  ): CaseRecord[] {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (fingerprint) {
      conditions.push("c.fingerprint = ?");
      params.push(fingerprint);
    }
    if (userId) {
      conditions.push("i.user_id = ?");
      params.push(userId);
    }
    const where = conditions.length ? ` WHERE ${conditions.join(" AND ")}` : "";
    let rows = this.query(
      `SELECT c.* FROM cases c JOIN instances i ON i.instance_id = c.instance_id${where} ORDER BY c.created_ts DESC LIMIT ?`,
      ...params,
      Math.max(limit, 1000),
    );
    if (kind) {
      rows = rows.filter(
        (row) => parseJson<FaultSignature>(row.signature_json, {} as FaultSignature).kind === kind,
      );
    }
    return rows.slice(0, limit).map((row) => this.toCase(row));
  }

  similar(fingerprint: string, limit: number): unknown {
    const coach = this.coachFor(fingerprint);
    const signature = this.queryOne(
      "SELECT signature_json FROM cases WHERE fingerprint = ? LIMIT 1",
      fingerprint,
    );
    const prefix = fingerprint.split(":")[0] ?? "";
    const kind = signature
      ? parseJson<FaultSignature>(signature.signature_json, {} as FaultSignature).kind
      : FAULT_KINDS.includes(prefix as FaultKind)
        ? (prefix as FaultKind)
        : null;
    let rule: unknown = null;
    if (kind) {
      rule =
        this.queryOne(
          `SELECT * FROM rules WHERE stage = 'active' AND (fingerprint = ? OR (fingerprint IS NULL AND kind = ?) OR (fingerprint IS NOT NULL AND kind = ?)) ORDER BY CASE WHEN fingerprint = ? THEN 0 ELSE 1 END, promoted_ts DESC LIMIT 1`,
          fingerprint,
          kind,
          kind,
          fingerprint,
        ) ?? null;
    }
    return {
      coach,
      rule,
      cases: this.listCases(fingerprint, undefined, limit),
    };
  }

  getCase(caseId: string, userId?: string): CaseRecord | null {
    const row = this.queryOne(
      userId
        ? `SELECT c.* FROM cases c JOIN instances i ON i.instance_id = c.instance_id
           WHERE c.case_id = ? AND i.user_id = ?`
        : "SELECT * FROM cases WHERE case_id = ?",
      ...(userId ? [caseId, userId] : [caseId]),
    );
    return row ? this.toCase(row) : null;
  }

  listRules(stage: string | undefined): unknown[] {
    const rows = stage
      ? this.query("SELECT * FROM rules WHERE stage = ? ORDER BY promoted_ts DESC, created_ts DESC", stage)
      : this.query("SELECT * FROM rules ORDER BY promoted_ts DESC, created_ts DESC");
    return rows;
  }

  stats(userId?: string): unknown {
    const scope = userId
      ? " JOIN instances i ON i.instance_id = c.instance_id WHERE i.user_id = ?"
      : "";
    const cases = this.queryOne(
      `SELECT COUNT(*) AS count FROM cases c${scope}`,
      ...(userId ? [userId] : []),
    );
    const succeeded = this.queryOne(
      `SELECT COUNT(*) AS count FROM cases c${scope ? `${scope} AND c.outcome = 'succeeded'` : " WHERE c.outcome = 'succeeded'"}`,
      ...(userId ? [userId] : []),
    );
    const signatures = this.queryOne(
      `SELECT COUNT(DISTINCT c.fingerprint) AS count FROM cases c${scope}`,
      ...(userId ? [userId] : []),
    );
    const rules = this.query("SELECT stage, COUNT(*) AS count FROM rules GROUP BY stage");
    const tasks = this.queryOne(
      `SELECT COUNT(*) AS count FROM tasks t JOIN instances i ON i.instance_id = t.instance_id${userId ? " WHERE i.user_id = ?" : ""}`,
      ...(userId ? [userId] : []),
    );
    const faults = this.queryOne(
      `SELECT COUNT(*) AS count FROM events e JOIN instances i ON i.instance_id = e.instance_id${userId ? " WHERE i.user_id = ? AND e.type = 'fault'" : " WHERE e.type = 'fault'"}`,
      ...(userId ? [userId] : []),
    );
    const total = Number(cases?.count ?? 0);
    return {
      cases_total: total,
      success_rate: total ? Number(succeeded?.count ?? 0) / total : null,
      signatures_known: Number(signatures?.count ?? 0),
      rules: {
        active: Number(rules.find((row) => row.stage === "active")?.count ?? 0),
        draft: Number(rules.find((row) => row.stage === "draft")?.count ?? 0),
        shadow: Number(rules.find((row) => row.stage === "shadow")?.count ?? 0),
        retired: Number(rules.find((row) => row.stage === "retired")?.count ?? 0),
      },
      tasks_total: Number(tasks?.count ?? 0),
      faults_total: Number(faults?.count ?? 0),
    };
  }

  expirePending(): number {
    const cutoff = this.now() - 30 * 60;
    const transaction = this.db.transaction((): number => {
      const rows = this.query(
        "SELECT * FROM tasks WHERE status = 'pending_confirm' AND created_ts <= ?",
        cutoff,
      );
      for (const row of rows) {
        this.run(
          "UPDATE tasks SET status = 'cancelled', updated_ts = ? WHERE task_id = ?",
          this.now(),
          row.task_id,
        );
        this.audit(
          row.instance_id,
          row.task_id,
          "reject",
          "任务超过 30 分钟未确认，已自动取消",
        );
      }
      return rows.length;
    });
    return transaction();
  }
}
