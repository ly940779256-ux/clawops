import { fingerprintFor, type FaultKind } from "@clawops/contract";
import type { FaultCandidate, HookEnvelope } from "./collector.ts";

export interface RecoveryCandidate {
  fingerprint: string;
  detail: string;
  attributes: Record<string, string | number>;
}

export interface DetectionBatch {
  faults: FaultCandidate[];
  recoveries: RecoveryCandidate[];
}

interface MessageTurn {
  key: string;
  messageId: string;
  runId: string;
  sessionKey: string;
  channelId: string;
  receivedAt: number;
  modelStartedAt: number | null;
  agentEndedAt: number | null;
  sendingAt: number | null;
  settledAt: number | null;
  stopped: boolean;
}

interface CronJob {
  id: string;
  enabled: boolean;
  nextRunAtMs: number;
  lastRunStatus: string;
  lastError: string;
  deliveryStatus: string;
  deliverySuppressionReason: string;
  lastStartedAt: number;
  lastFinishedAt: number;
}

export interface DeliveryCollectorOptions {
  now?: () => number;
  dispatchTimeoutMs?: number;
  deliveryTimeoutMs?: number;
  sendTimeoutMs?: number;
  cronGraceMs?: number;
}

const emptyBatch = (): DetectionBatch => ({ faults: [], recoveries: [] });

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.length > 0 ? value : fallback;
}

function number(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export class DeliveryCollector {
  private readonly now: () => number;
  private readonly dispatchTimeoutMs: number;
  private readonly deliveryTimeoutMs: number;
  private readonly sendTimeoutMs: number;
  private readonly cronGraceMs: number;
  private readonly turns = new Map<string, MessageTurn>();
  private readonly cronJobs = new Map<string, CronJob>();
  private readonly activeFaults = new Map<string, string>();
  private gatewayOk = true;
  private cronEnabled = true;
  private lastTickAt: number | null = null;
  private resumeAfter = 0;

  constructor(options: DeliveryCollectorOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.dispatchTimeoutMs = options.dispatchTimeoutMs ?? 15_000;
    this.deliveryTimeoutMs = options.deliveryTimeoutMs ?? 20_000;
    this.sendTimeoutMs = options.sendTimeoutMs ?? 15_000;
    this.cronGraceMs = options.cronGraceMs ?? 300_000;
  }

  setGatewayOk(ok: boolean): void {
    this.gatewayOk = ok;
  }

  private fault(
    batch: DetectionBatch,
    key: string,
    kind: FaultKind,
    subject: string,
    reason: string,
    detail: string,
    attributes: Record<string, string | number>,
    evidence: string[],
  ): void {
    const mapKey = `${kind}:${key}`;
    if (this.activeFaults.has(mapKey)) return;
    const fingerprint = fingerprintFor(kind, subject, reason);
    this.activeFaults.set(mapKey, fingerprint);
    batch.faults.push({
      severity: kind === "resource" || kind === "upgrade" ? "critical" : "warn",
      signature: { fingerprint, kind, subject, detail },
      payload: {
        evidence,
        occurrences: 1,
        window_sec: Math.max(1, Math.round((this.now() - number(attributes.started_at)) / 1000)),
        attributes,
      },
    });
  }

  private recover(
    batch: DetectionBatch,
    kind: FaultKind,
    key: string,
    detail: string,
    attributes: Record<string, string | number> = {},
  ): void {
    const mapKey = `${kind}:${key}`;
    const fingerprint = this.activeFaults.get(mapKey);
    if (!fingerprint) return;
    this.activeFaults.delete(mapKey);
    batch.recoveries.push({ fingerprint, detail, attributes });
  }

  private findTurn(data: Record<string, unknown>): MessageTurn | undefined {
    const runId = text(data.run_id);
    const messageId = text(data.message_id);
    const sessionKey = text(data.session_key);
    if (runId) {
      const match = [...this.turns.values()].find((turn) => turn.runId === runId);
      if (match) return match;
    }
    if (messageId) {
      const match = [...this.turns.values()].find((turn) => turn.messageId === messageId);
      if (match) return match;
    }
    if (sessionKey) {
      return [...this.turns.values()]
        .filter((turn) => turn.sessionKey === sessionKey && !turn.settledAt && !turn.stopped)
        .sort((a, b) => b.receivedAt - a.receivedAt)[0];
    }
    return undefined;
  }

  private normalizeCronJob(raw: unknown): CronJob | null {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const value = raw as Record<string, unknown>;
    const state = (value.state ?? {}) as Record<string, unknown>;
    const id = text(value.id ?? value.job_id);
    if (!id) return null;
    const previous = this.cronJobs.get(id);
    return {
      id,
      enabled: value.enabled !== false,
      nextRunAtMs: number(value.next_run_at_ms ?? state.nextRunAtMs),
      lastRunStatus: text(value.last_run_status ?? state.lastRunStatus, previous?.lastRunStatus ?? ""),
      lastError: text(value.last_error ?? state.lastError, previous?.lastError ?? ""),
      deliveryStatus: text(value.delivery_status ?? value.deliveryStatus, previous?.deliveryStatus ?? "unknown"),
      deliverySuppressionReason: text(
        value.delivery_suppression_reason ?? value.deliverySuppressionReason,
        previous?.deliverySuppressionReason ?? "",
      ),
      lastStartedAt: previous?.lastStartedAt ?? 0,
      lastFinishedAt: previous?.lastFinishedAt ?? 0,
    };
  }

  private ingestCron(
    envelope: HookEnvelope,
    batch: DetectionBatch,
  ): void {
    const { hook, data } = envelope;
    if (hook === "cron_reconciled") {
      this.cronEnabled = data.enabled !== false;
      const jobs = Array.isArray(data.jobs) ? data.jobs : [];
      const seen = new Set<string>();
      for (const raw of jobs) {
        const job = this.normalizeCronJob(raw);
        if (!job) continue;
        seen.add(job.id);
        this.cronJobs.set(job.id, job);
        if (!job.enabled) {
          this.recover(batch, "automation", job.id, "任务已禁用", { job_id: job.id });
        }
      }
      for (const id of this.cronJobs.keys()) {
        if (!seen.has(id)) {
          this.cronJobs.delete(id);
          this.recover(batch, "automation", id, "任务已移除", { job_id: id });
        }
      }
      if (!this.cronEnabled) {
        for (const id of this.cronJobs.keys()) {
          this.recover(batch, "automation", id, "调度器已禁用", { job_id: id });
        }
      }
      return;
    }

    const jobData =
      data.job && typeof data.job === "object" && !Array.isArray(data.job)
        ? { ...data, ...(data.job as Record<string, unknown>) }
        : data;
    const job = this.normalizeCronJob(jobData);
    if (!job) return;
    const previous = this.cronJobs.get(job.id);
    const reason = text(data.reason);
    const now = this.now();
    if (previous) {
      job.lastStartedAt = previous.lastStartedAt;
      job.lastFinishedAt = previous.lastFinishedAt;
    }
    if (reason === "started") job.lastStartedAt = now;
    if (reason === "finished") job.lastFinishedAt = now;
    this.cronJobs.set(job.id, job);

    if (reason === "removed" || !job.enabled) {
      this.recover(batch, "automation", job.id, "任务已禁用或移除", { job_id: job.id });
      return;
    }
    if (
      reason === "started" &&
      this.activeFaults.get(`automation:${job.id}`)?.includes(":missed-run")
    ) {
      this.recover(batch, "automation", job.id, "任务已开始执行", { job_id: job.id });
    }
    if (reason === "finished" && job.lastRunStatus === "error") {
      this.fault(
        batch,
        job.id,
        "automation",
        job.id,
        "run failed",
        "定时任务最近一次执行失败",
        { job_id: job.id, started_at: job.lastStartedAt },
        [job.lastError || "state.lastRunStatus=error"],
      );
      return;
    }
    if (job.deliveryStatus === "not-delivered" && !job.deliverySuppressionReason) {
      this.fault(
        batch,
        job.id,
        "automation",
        job.id,
        "delivery failed",
        "定时任务已执行，但结果未交付",
        { job_id: job.id, started_at: job.lastStartedAt },
        [job.lastError || "deliveryStatus=not-delivered"],
      );
      return;
    }
    if (
      reason === "finished" &&
      job.lastRunStatus !== "error" &&
      (job.deliveryStatus === "delivered" ||
        job.deliveryStatus === "not-requested" ||
        Boolean(job.deliverySuppressionReason))
    ) {
      this.recover(batch, "automation", job.id, "任务执行与投递状态已恢复", {
        job_id: job.id,
      });
    }
  }

  ingest(envelope: HookEnvelope): DetectionBatch {
    const batch = emptyBatch();
    const { hook, data } = envelope;
    if (hook === "cron_reconciled" || hook === "cron_changed") {
      this.ingestCron(envelope, batch);
      return batch;
    }

    if (hook === "message_received" && data.expected_reply === true) {
      const messageId = text(data.message_id);
      if (!messageId) return batch;
      const key = text(data.run_id) || `${text(data.session_key, "unknown")}:${messageId}`;
      this.turns.set(key, {
        key,
        messageId,
        runId: text(data.run_id),
        sessionKey: text(data.session_key),
        channelId: text(data.channel_id),
        receivedAt: this.now(),
        modelStartedAt: null,
        agentEndedAt: null,
        sendingAt: null,
        settledAt: null,
        stopped: false,
      });
      return batch;
    }

    if (hook === "run_stopped") {
      const runIds = Array.isArray(data.run_ids) ? data.run_ids.map(String) : [];
      for (const turn of this.turns.values()) {
        if (runIds.includes(turn.runId)) {
          turn.stopped = true;
          this.recover(batch, "message_delivery", turn.key, "用户主动停止了运行", {
            message_id: turn.messageId,
          });
        }
      }
      return batch;
    }

    const turn = this.findTurn(data);
    if (!turn) return batch;
    if (data.run_id && !turn.runId) turn.runId = text(data.run_id);
    if (data.session_key && !turn.sessionKey) turn.sessionKey = text(data.session_key);

    if (hook === "model_call_started") turn.modelStartedAt = this.now();
    if (hook === "agent_end" && data.reply_expected === false) {
      turn.stopped = true;
      this.recover(batch, "message_delivery", turn.key, "本轮按策略无需回复", {
        message_id: turn.messageId,
      });
      return batch;
    }
    if (hook === "agent_end") {
      turn.agentEndedAt = this.now();
      if (data.success === false) {
        this.fault(
          batch,
          turn.key,
          "message_delivery",
          turn.messageId,
          "agent failed",
          "消息运行结束但未形成有效回复",
          { message_id: turn.messageId, started_at: turn.receivedAt },
          [text(data.error, "agent_end success=false")],
        );
      }
    }
    if (hook === "message_sending") {
      turn.sendingAt = this.now();
      if (turn.channelId === "webchat") {
        turn.settledAt = this.now();
        this.recover(batch, "message_delivery", turn.key, "WebChat 已生成可见回复", {
          message_id: turn.messageId,
        });
      }
    }
    if (hook === "message_sent") {
      if (data.success === true) {
        turn.settledAt = this.now();
        this.recover(batch, "message_delivery", turn.key, "回复已完成投递", {
          message_id: turn.messageId,
        });
      } else if (data.success === false) {
        this.fault(
          batch,
          turn.key,
          "message_delivery",
          turn.messageId,
          "send failed",
          "回复发送失败",
          { message_id: turn.messageId, started_at: turn.receivedAt },
          [text(data.error, "message_sent success=false")],
        );
      }
    }
    return batch;
  }

  tick(): DetectionBatch {
    const batch = emptyBatch();
    const now = this.now();
    if (
      this.lastTickAt !== null &&
      now - this.lastTickAt > Math.max(this.cronGraceMs, 120_000)
    ) {
      this.resumeAfter = now + this.cronGraceMs;
    }
    this.lastTickAt = now;

    for (const turn of this.turns.values()) {
      if (turn.settledAt !== null || turn.stopped) continue;
      if (
        turn.modelStartedAt === null &&
        turn.agentEndedAt === null &&
        now - turn.receivedAt >= this.dispatchTimeoutMs
      ) {
        this.fault(
          batch,
          turn.key,
          "message_delivery",
          turn.messageId,
          "dispatch timeout",
          "消息已接收，但超过宽限期仍未进入模型调用",
          { message_id: turn.messageId, started_at: turn.receivedAt },
          ["message_received 后未观察到 model_call_started"],
        );
      } else if (
        turn.agentEndedAt !== null &&
        turn.sendingAt === null &&
        now - turn.agentEndedAt >= this.deliveryTimeoutMs
      ) {
        this.fault(
          batch,
          turn.key,
          "message_delivery",
          turn.messageId,
          "delivery missing",
          "运行已结束，但回复未进入发送阶段",
          { message_id: turn.messageId, started_at: turn.receivedAt },
          ["agent_end 后未观察到 message_sending"],
        );
      } else if (
        turn.sendingAt !== null &&
        now - turn.sendingAt >= this.sendTimeoutMs
      ) {
        this.fault(
          batch,
          turn.key,
          "message_delivery",
          turn.messageId,
          "delivery unknown",
          "回复已进入发送阶段，但投递结果仍未知",
          { message_id: turn.messageId, started_at: turn.receivedAt },
          ["message_sending 后未观察到 message_sent"],
        );
      }
    }

    if (this.gatewayOk && this.cronEnabled && now >= this.resumeAfter) {
      for (const job of this.cronJobs.values()) {
        if (
          job.enabled &&
          job.nextRunAtMs > 0 &&
          now > job.nextRunAtMs + this.cronGraceMs &&
          job.lastStartedAt < job.nextRunAtMs &&
          job.lastFinishedAt < job.nextRunAtMs
        ) {
          this.fault(
            batch,
            job.id,
            "automation",
            job.id,
            "missed run",
            "启用任务超过预定时间与宽限期仍未执行",
            { job_id: job.id, scheduled_at: job.nextRunAtMs, started_at: job.nextRunAtMs },
            [`nextRunAtMs=${job.nextRunAtMs}`, `graceMs=${this.cronGraceMs}`],
          );
        }
        if (
          job.nextRunAtMs > 0 &&
          (job.lastStartedAt >= job.nextRunAtMs || job.lastFinishedAt >= job.nextRunAtMs)
        ) {
          this.recover(batch, "automation", job.id, "任务已按新调度执行", {
            job_id: job.id,
          });
        }
      }
    }

    for (const [key, turn] of this.turns) {
      if ((turn.settledAt !== null || turn.stopped) && now - Math.max(turn.settledAt ?? 0, turn.receivedAt) > 86_400_000) {
        this.turns.delete(key);
      }
    }
    return batch;
  }
}
