import { fingerprintFor, type FaultKind } from "@clawops/contract";
import type { FaultCandidate, HookEnvelope } from "./collector.ts";
import type { DetectionBatch } from "./delivery.ts";

export interface UpdateSnapshot {
  outcome: string;
  step: string;
  error: string;
  targetVersion: string;
  actualVersion: string;
  coreSucceeded: boolean;
}

export interface PluginSnapshot {
  id: string;
  status: string;
  code: string;
  error: string;
}

export interface OperationalSnapshot {
  at: number;
  gatewayOk: boolean;
  probeLatencyMs: number;
  diskFreeBytes: number | null;
  walBytes: number;
  eventLoopOk: boolean | null;
  deliveryQueueOldestMs: number;
  update: UpdateSnapshot | null;
  plugins: PluginSnapshot[];
  networkStage: "dns" | "tcp" | "tls" | "http" | null;
}

export interface OperationalOptions {
  now?: () => number;
  sampleMs?: number;
  diskFreeMinBytes?: number;
  walMaxBytes?: number;
  memoryMaxBytes?: number;
  probeTimeoutMs?: number;
  queueAgeMaxMs?: number;
}

const text = (value: unknown, fallback = ""): string =>
  typeof value === "string" && value.length > 0 ? value : fallback;

const finite = (value: unknown, fallback = 0): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export class OperationalMonitor {
  private readonly now: () => number;
  private readonly sampleMs: number;
  private readonly diskFreeMinBytes: number;
  private readonly walMaxBytes: number;
  private readonly memoryMaxBytes: number;
  private readonly probeTimeoutMs: number;
  private readonly queueAgeMaxMs: number;
  private readonly active = new Map<string, string>();
  private readonly counts = new Map<string, number>();
  private readonly providerCounts = new Map<string, number>();
  private readonly transitions: number[] = [];
  private memoryBytes: number | null = null;
  private previousWalBytes = 0;
  private previousMemoryBytes: number | null = null;
  private previousGatewayOk: boolean | null = null;

  constructor(options: OperationalOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.sampleMs = options.sampleMs ?? 30_000;
    this.diskFreeMinBytes = options.diskFreeMinBytes ?? 1024 ** 3;
    this.walMaxBytes = options.walMaxBytes ?? 1024 ** 3;
    this.memoryMaxBytes = options.memoryMaxBytes ?? 2 * 1024 ** 3;
    this.probeTimeoutMs = options.probeTimeoutMs ?? 2_000;
    this.queueAgeMaxMs = options.queueAgeMaxMs ?? 300_000;
  }

  private fault(
    batch: DetectionBatch,
    kind: FaultKind,
    key: string,
    subject: string,
    reason: string,
    detail: string,
    attributes: Record<string, string | number>,
    evidence: string[],
  ): void {
    const activeKey = `${kind}:${key}`;
    if (this.active.has(activeKey)) return;
    const fingerprint = fingerprintFor(kind, subject, reason);
    this.active.set(activeKey, fingerprint);
    batch.faults.push({
      severity: kind === "resource" || kind === "upgrade" ? "critical" : "warn",
      signature: { fingerprint, kind, subject, detail },
      payload: {
        evidence,
        occurrences: Math.max(1, this.counts.get(activeKey) ?? 1),
        window_sec: Math.max(1, Math.round(this.sampleMs / 1000)),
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
    const activeKey = `${kind}:${key}`;
    const fingerprint = this.active.get(activeKey);
    if (!fingerprint) return;
    this.active.delete(activeKey);
    this.counts.delete(activeKey);
    batch.recoveries.push({ fingerprint, detail, attributes });
  }

  private sustained(key: string, condition: boolean, required: number): boolean {
    const count = condition ? (this.counts.get(key) ?? 0) + 1 : 0;
    this.counts.set(key, count);
    return condition && count >= required;
  }

  private evaluateResource(snapshot: OperationalSnapshot, batch: DetectionBatch): void {
    const diskLow = snapshot.diskFreeBytes !== null && snapshot.diskFreeBytes < this.diskFreeMinBytes;
    if (this.sustained("resource:disk", diskLow, 2)) {
      this.fault(
        batch,
        "resource",
        "disk",
        "state-volume",
        "disk pressure",
        "状态卷剩余空间持续低于配置阈值",
        { free_bytes: snapshot.diskFreeBytes ?? 0, threshold_bytes: this.diskFreeMinBytes },
        [`freeBytes=${snapshot.diskFreeBytes}`, `threshold=${this.diskFreeMinBytes}`],
      );
    } else if (!diskLow) {
      this.recover(batch, "resource", "disk", "状态卷剩余空间已恢复", {
        free_bytes: snapshot.diskFreeBytes ?? 0,
      });
    }

    const walGrowing = snapshot.walBytes > this.walMaxBytes && snapshot.walBytes > this.previousWalBytes;
    if (this.sustained("resource:wal", walGrowing, 3)) {
      this.fault(
        batch,
        "resource",
        "wal",
        "sqlite-wal",
        "wal growth",
        "SQLite WAL 超过阈值并持续增长",
        { wal_bytes: snapshot.walBytes, threshold_bytes: this.walMaxBytes },
        [`walBytes=${snapshot.walBytes}`],
      );
    } else if (snapshot.walBytes <= this.walMaxBytes) {
      this.recover(batch, "resource", "wal", "SQLite WAL 已回落至阈值内", {
        wal_bytes: snapshot.walBytes,
      });
    }
    this.previousWalBytes = snapshot.walBytes;

    const memoryGrowing =
      this.memoryBytes !== null &&
      this.memoryBytes > this.memoryMaxBytes &&
      (this.previousMemoryBytes === null || this.memoryBytes > this.previousMemoryBytes);
    if (this.sustained("resource:memory", memoryGrowing, 3)) {
      this.fault(
        batch,
        "resource",
        "memory",
        "gateway-memory",
        "memory growth",
        "Gateway 内存超过预算并持续增长",
        { memory_bytes: this.memoryBytes ?? 0, threshold_bytes: this.memoryMaxBytes },
        [`memoryBytes=${this.memoryBytes}`],
      );
    } else if (this.memoryBytes !== null && this.memoryBytes <= this.memoryMaxBytes) {
      this.recover(batch, "resource", "memory", "Gateway 内存已回落至预算内", {
        memory_bytes: this.memoryBytes,
      });
    }
    this.previousMemoryBytes = this.memoryBytes;

    const stalled =
      snapshot.eventLoopOk === false ||
      (snapshot.gatewayOk && snapshot.probeLatencyMs >= this.probeTimeoutMs);
    if (this.sustained("resource:event-loop", stalled, 3)) {
      this.fault(
        batch,
        "resource",
        "event-loop",
        "gateway-event-loop",
        "event loop stall",
        "Gateway 进程存活但事件循环或健康探针持续阻塞",
        { probe_latency_ms: snapshot.probeLatencyMs },
        [`eventLoopOk=${snapshot.eventLoopOk}`, `latencyMs=${snapshot.probeLatencyMs}`],
      );
    } else if (!stalled) {
      this.recover(batch, "resource", "event-loop", "事件循环与探针耗时已恢复");
    }

    if (this.previousGatewayOk !== null && this.previousGatewayOk !== snapshot.gatewayOk) {
      this.transitions.push(snapshot.at);
    }
    this.previousGatewayOk = snapshot.gatewayOk;
    while (this.transitions.length > 0 && snapshot.at - Number(this.transitions[0]) > 600_000) {
      this.transitions.shift();
    }
    if (this.transitions.length >= 3) {
      this.fault(
        batch,
        "resource",
        "restart-loop",
        "gateway",
        "restart loop",
        "Gateway 在 10 分钟内反复退出并恢复",
        { transitions: this.transitions.length, window_sec: 600 },
        [`transitions=${this.transitions.length}`],
      );
    } else if (this.transitions.length === 0) {
      this.recover(batch, "resource", "restart-loop", "Gateway 运行状态已持续稳定");
    }
  }

  private evaluateAutomation(snapshot: OperationalSnapshot, batch: DetectionBatch): void {
    if (snapshot.deliveryQueueOldestMs >= this.queueAgeMaxMs) {
      this.fault(
        batch,
        "automation",
        "delivery-queue",
        "delivery-queue",
        "queue blocked",
        "实例投递队列存在持续未解决的阻塞",
        { oldest_age_ms: snapshot.deliveryQueueOldestMs },
        [`oldestAgeMs=${snapshot.deliveryQueueOldestMs}`],
      );
    } else {
      this.recover(batch, "automation", "delivery-queue", "实例投递队列已恢复");
    }
  }

  private evaluateUpgrade(snapshot: OperationalSnapshot, batch: DetectionBatch): void {
    const update = snapshot.update;
    const failed = update && /fail|refus|rollback/i.test(update.outcome) && !/rolled-back|rollback-succeeded/i.test(update.outcome);
    if (update && failed) {
      this.fault(
        batch,
        "upgrade",
        "update",
        update.targetVersion || "openclaw",
        "update failed",
        "OpenClaw 更新记录显示预检、切换或恢复失败",
        { step: update.step, target_version: update.targetVersion, actual_version: update.actualVersion },
        [update.error || update.outcome],
      );
    } else if (update && /success|succeeded|ready|rolled-back/i.test(update.outcome)) {
      this.recover(batch, "upgrade", "update", "更新记录已进入成功或已验证回滚状态", {
        actual_version: update.actualVersion,
      });
    }

    const incompatible = snapshot.plugins.find((plugin) => plugin.code === "sdk-incompatible");
    if (incompatible) {
      this.fault(
        batch,
        "upgrade",
        "sdk",
        incompatible.id,
        "sdk incompatible",
        `插件 ${incompatible.id} 与当前 OpenClaw SDK 不兼容`,
        { plugin: incompatible.id },
        [incompatible.error || incompatible.code],
      );
    } else {
      this.recover(batch, "upgrade", "sdk", "插件 SDK 兼容状态已恢复");
    }

    if (update?.coreSucceeded && snapshot.plugins.some((plugin) => plugin.error || plugin.status === "error")) {
      this.fault(
        batch,
        "upgrade",
        "plugin-degraded",
        "plugins",
        "plugin degraded",
        "核心更新成功，但升级后插件处于加载失败状态",
        { target_version: update.targetVersion },
        ["core update succeeded with plugin diagnostics"],
      );
    } else {
      this.recover(batch, "upgrade", "plugin-degraded", "升级后的插件状态已恢复");
    }
  }

  private evaluateDependencies(snapshot: OperationalSnapshot, batch: DetectionBatch): void {
    if (!snapshot.update?.coreSucceeded) {
      const failedPlugin = snapshot.plugins.find(
        (plugin) =>
          (plugin.error || plugin.status === "error") &&
          plugin.code !== "sdk-incompatible",
      );
      if (failedPlugin) {
        this.fault(
          batch,
          "dependency",
          "plugin",
          failedPlugin.id,
          "plugin load failed",
          `已启用插件 ${failedPlugin.id} 持续加载失败`,
          { plugin: failedPlugin.id },
          [failedPlugin.error || failedPlugin.status],
        );
      } else {
        this.recover(batch, "dependency", "plugin", "插件加载状态已恢复");
      }
    }

    if (snapshot.networkStage) {
      this.fault(
        batch,
        "dependency",
        "network",
        "gateway-network",
        `${snapshot.networkStage} failure`,
        `Gateway 网络链路在 ${snapshot.networkStage.toUpperCase()} 阶段失败`,
        { stage: snapshot.networkStage },
        [`first failing stage=${snapshot.networkStage}`],
      );
    } else if (snapshot.gatewayOk) {
      this.recover(batch, "dependency", "network", "Gateway 网络链路已恢复");
    }
  }

  evaluate(snapshot: OperationalSnapshot): DetectionBatch {
    const batch: DetectionBatch = { faults: [], recoveries: [] };
    this.evaluateResource(snapshot, batch);
    this.evaluateAutomation(snapshot, batch);
    this.evaluateUpgrade(snapshot, batch);
    this.evaluateDependencies(snapshot, batch);
    return batch;
  }

  ingest(envelope: HookEnvelope): DetectionBatch {
    const batch: DetectionBatch = { faults: [], recoveries: [] };
    const { hook, data } = envelope;
    if (hook === "plugin_heartbeat") {
      const memory = finite(data.rss ?? data.heap_used);
      this.memoryBytes = memory > 0 ? memory : null;
      return batch;
    }
    if (hook === "agent_end") {
      const error = text(data.error);
      if (/worker could not reach gateway|ENOTFOUND|EAI_AGAIN/i.test(error)) {
        this.fault(
          batch,
          "dependency",
          "worker",
          "worker",
          "worker transport",
          "Worker 在执行前无法连接 Gateway",
          { stage: "worker" },
          [error],
        );
      } else if (data.success === true) {
        this.recover(batch, "dependency", "worker", "Worker 执行链路已恢复");
      }
      return batch;
    }
    if (hook !== "model_call_ended") return batch;
    const provider = text(data.provider, "unknown");
    const model = text(data.model, "unknown");
    const key = `${provider}/${model}`;
    const status = finite(data.status);
    const error = text(data.error);
    const failed = data.success === false || Boolean(error) || status >= 400;
    if (!failed) {
      this.providerCounts.delete(key);
      this.recover(batch, "dependency", `provider:${key}`, "Provider 调用已恢复", {
        provider,
        model,
      });
      return batch;
    }
    const count = (this.providerCounts.get(key) ?? 0) + 1;
    this.providerCounts.set(key, count);
    if (count < 2) return batch;
    const reason = status === 401 || status === 403
      ? "provider auth"
      : status === 400 || status === 404
        ? "provider contract"
        : "provider unavailable";
    this.fault(
      batch,
      "dependency",
      `provider:${key}`,
      key,
      reason,
      status === 401 || status === 403
        ? "Provider 认证持续失败"
        : status === 400 || status === 404
          ? "模型或请求与 Provider 契约不兼容"
          : "Provider 调用持续失败",
      { provider, model, status },
      [error || `HTTP ${status}`],
    );
    return batch;
  }
}
