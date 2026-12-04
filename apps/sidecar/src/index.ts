import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import {
  fingerprintFor,
  type Command,
  type DiagResultEvent,
  type FaultEvent,
  type GuardianEvent,
  type GuardianStage,
  type HeartbeatEvent,
  type RepairResultEvent,
  type RecoveryEvent,
  type UsageEvent,
} from "@clawops/contract";
import { FaultCollector, type FaultCandidate, type HookEnvelope } from "./collector.ts";
import { probeChannels } from "./channels.ts";
import { loadConfig } from "./config.ts";
import { DeliveryCollector, type DetectionBatch, type RecoveryCandidate } from "./delivery.ts";
import { diagnose } from "./diagnose.ts";
import {
  inspectOpenClawConfig,
  markBadChannelConfig,
  markChannelConfigHealthy,
  probeGateway,
  snapshotConfig,
  writeLastGoodConfig,
} from "./guardian.ts";
import { OperationalMonitor } from "./operational.ts";
import { SystemProbe } from "./system-probes.ts";
import { estimatedCostUsd } from "./pricing.ts";
import { redactEvidence, sanitize, sanitizeAttributes } from "./redact.ts";
import { executeRepair } from "./repair.ts";
import { Uplink } from "./transport.ts";

const config = loadConfig();
const uplink = new Uplink(config);
const collector = new FaultCollector();
const delivery = new DeliveryCollector({
  dispatchTimeoutMs: config.messageDispatchTimeoutMs,
  deliveryTimeoutMs: config.messageDeliveryTimeoutMs,
  sendTimeoutMs: config.messageSendTimeoutMs,
  cronGraceMs: config.cronGraceMs,
});
const operational = new OperationalMonitor({
  sampleMs: config.monitorMs,
  diskFreeMinBytes: config.diskFreeMinBytes,
  walMaxBytes: config.walMaxBytes,
  memoryMaxBytes: config.memoryMaxBytes,
  queueAgeMaxMs: config.queueAgeMaxMs,
});
const systemProbe = new SystemProbe(config);
const startedAt = Date.now();
const port = Number(new URL(config.sidecarUrl).port || 18791);

const nowSec = () => Math.floor(Date.now() / 1000);
const uptimeSec = () => Math.floor((Date.now() - startedAt) / 1000);

let gatewayOk: boolean | null = null;
let configFaultKey: string | null = null;
let lastSnapshotHash = "";
let lastChannelProbeAt = 0;
let channelProbeInFlight = false;
let lastPluginHookTs = 0;
const pluginConnected = () => Date.now() - lastPluginHookTs < 60_000;

async function sendGuardian(
  stage: GuardianStage,
  detail: string,
  attributes: Record<string, string | number> = {},
): Promise<void> {
  const event: GuardianEvent = {
    instance_id: config.instanceId,
    boot_id: uplink.bootId,
    seq: uplink.nextSeq(),
    ts: nowSec(),
    severity: "info",
    source: "sidecar",
    type: "guardian",
    payload: { stage, detail: sanitize(detail), attributes: sanitizeAttributes(attributes) },
  };
  await uplink.post(event);
}

async function sendHeartbeat(): Promise<void> {
  const event: HeartbeatEvent = {
    instance_id: config.instanceId,
    boot_id: uplink.bootId,
    seq: uplink.nextSeq(),
    ts: nowSec(),
    severity: "info",
    source: "sidecar",
    type: "heartbeat",
    payload: {
      gateway_ok: gatewayOk === true,
      plugin_connected: pluginConnected(),
      channels: collector.channelHealth(),
      active_sessions: 0,
      sidecar: {
        pid: process.pid,
        version: config.version,
        uptime_sec: uptimeSec(),
        restarts: uplink.restarts,
        outbox_depth: uplink.outboxDepth,
        last_fault_ts: uplink.lastFaultTs,
      },
    },
  };
  await uplink.post(event);
}

async function reportFault(candidate: FaultCandidate): Promise<void> {
  const event: FaultEvent = {
    instance_id: config.instanceId,
    boot_id: uplink.bootId,
    seq: uplink.nextSeq(),
    ts: nowSec(),
    severity: candidate.severity,
    source: "sidecar",
    type: "fault",
    signature: {
      ...candidate.signature,
      detail: sanitize(candidate.signature.detail),
    },
    payload: {
      ...candidate.payload,
      attributes: sanitizeAttributes(candidate.payload.attributes),
      evidence: redactEvidence(candidate.payload.evidence),
    },
  };
  await uplink.post(event);
  uplink.markFault(nowSec());
}

async function reportRecovery(candidate: RecoveryCandidate): Promise<void> {
  const event: RecoveryEvent = {
    instance_id: config.instanceId,
    boot_id: uplink.bootId,
    seq: uplink.nextSeq(),
    ts: nowSec(),
    severity: "info",
    source: "sidecar",
    type: "recovery",
    payload: {
      fingerprint: candidate.fingerprint,
      detail: sanitize(candidate.detail),
      attributes: sanitizeAttributes(candidate.attributes),
    },
  };
  await uplink.post(event);
}

async function reportBatch(batch: DetectionBatch): Promise<void> {
  for (const candidate of batch.faults) await reportFault(candidate);
  for (const candidate of batch.recoveries) await reportRecovery(candidate);
}

async function reportUsage(data: Record<string, unknown>): Promise<void> {
  const usage = data.usage;
  if (!usage || typeof usage !== "object") return;
  const values = usage as Record<string, unknown>;
  const input = Number(values.input ?? 0);
  const output = Number(values.output ?? 0);
  if (input + output <= 0) return;
  const model =
    typeof data.resolved_ref === "string"
      ? data.resolved_ref
      : typeof data.model === "string"
        ? data.model
        : "unknown";
  const event: UsageEvent = {
    instance_id: config.instanceId,
    boot_id: uplink.bootId,
    seq: uplink.nextSeq(),
    ts: nowSec(),
    severity: "info",
    source: "sidecar",
    type: "usage",
    payload: {
      model,
      input_tokens: input,
      output_tokens: output,
      estimated_cost_usd: estimatedCostUsd(model, input, output),
    },
  };
  await uplink.post(event);
}

async function reportConfigFault(detail: string): Promise<void> {
  await reportFault({
    severity: "critical",
    signature: {
      fingerprint: fingerprintFor("config", "openclaw.json", "invalid json"),
      kind: "config",
      subject: "openclaw.json",
      detail,
    },
    payload: {
      evidence: [detail, config.openclawConfigPath],
      occurrences: 1,
      window_sec: Math.max(1, Math.round(config.probeMs / 1000)),
      attributes: { config_path: config.openclawConfigPath },
    },
  });
}

function captureConfigSnapshot(): void {
  if (!inspectOpenClawConfig(config).valid) return;
  let content: string;
  try {
    content = readFileSync(config.openclawConfigPath, "utf8");
  } catch {
    return;
  }
  const hash = createHash("sha256").update(content).digest("hex");
  if (hash === lastSnapshotHash) return;
  lastSnapshotHash = hash;
  snapshotConfig(config);
}

async function probeChannelHealth(): Promise<void> {
  if (channelProbeInFlight || Date.now() - lastChannelProbeAt < config.channelProbeMs) {
    return;
  }
  channelProbeInFlight = true;
  lastChannelProbeAt = Date.now();
  try {
    const probes = await probeChannels(config);
    for (const probe of probes) {
      if (probe.ok) {
        collector.markChannelHealthy(probe.id);
        continue;
      }
      const candidates = collector.ingestChannelProbe(
        probe.id,
        probe.error ?? "渠道不可用",
      );
      for (const candidate of candidates) {
        await reportFault(candidate);
      }
    }
    if (probes.length > 0) {
      if (probes.some((probe) => !probe.ok)) {
        markBadChannelConfig(config);
      } else {
        markChannelConfigHealthy(config);
        writeLastGoodConfig(config);
      }
    }
  } catch (error) {
    console.warn("[clawops] channel probe failed", error);
  } finally {
    channelProbeInFlight = false;
  }
}

async function reportGatewayDown(detail: string): Promise<void> {
  if (!inspectOpenClawConfig(config).valid) return;
  await sendGuardian("gateway_down", detail);
  const event: FaultEvent = {
    instance_id: config.instanceId,
    boot_id: uplink.bootId,
    seq: uplink.nextSeq(),
    ts: nowSec(),
    severity: "critical",
    source: "sidecar",
    type: "fault",
    signature: {
      fingerprint: fingerprintFor("gateway_down", "gateway", "process exit"),
      kind: "gateway_down",
      subject: "gateway",
      detail: "Gateway 健康检查失败",
    },
    payload: {
      evidence: redactEvidence([detail]),
      occurrences: 1,
      window_sec: Math.max(1, Math.round(config.probeMs / 1000)),
      attributes: {},
    },
  };
  await uplink.post(event);
  uplink.markFault(nowSec());
}

async function handleCommand(command: Command): Promise<void> {
  const acked = await uplink.ack(command.task_id, command.command_id);
  if (!acked) return;

  if (command.kind === "diagnose") {
    const outcome = await diagnose(config, command.signature);
    const event: DiagResultEvent = {
      instance_id: config.instanceId,
      boot_id: uplink.bootId,
      seq: uplink.nextSeq(),
      ts: nowSec(),
      severity: "info",
      source: "sidecar",
      type: "diag_result",
      payload: { task_id: command.task_id, ...outcome },
    };
    await uplink.post(event);
    return;
  }

  const outcome = await executeRepair(config, command);
  const event: RepairResultEvent = {
    instance_id: config.instanceId,
    boot_id: uplink.bootId,
    seq: uplink.nextSeq(),
    ts: nowSec(),
    severity: "info",
    source: "sidecar",
    type: "repair_result",
    payload: {
      task_id: command.task_id,
      action: command.action,
      ...outcome,
    },
  };
  await uplink.post(event);
}

async function probeLoop(): Promise<void> {
  try {
    const result = await probeGateway(config.gatewayUrl);
    const wasOk = gatewayOk;
    gatewayOk = result.gateway_ok;
    delivery.setGatewayOk(gatewayOk === true);
    if (gatewayOk) {
      if (wasOk === false) {
        await sendGuardian("gateway_recovered", `Gateway 恢复健康：${result.detail}`);
      }
    } else if (wasOk !== false) {
      await reportGatewayDown(result.detail);
    }

    const inspection = inspectOpenClawConfig(config);
    if (!inspection.valid && configFaultKey !== inspection.error) {
      configFaultKey = inspection.error;
      await reportConfigFault(inspection.error ?? "配置文件不是合法 JSON");
    } else if (inspection.valid) {
      configFaultKey = null;
      captureConfigSnapshot();
    }

    for (const candidate of collector.tick()) {
      await reportFault(candidate);
    }
    await probeChannelHealth();
    await reportBatch(delivery.tick());
  } catch (error) {
    console.error("[clawops] guardian probe iteration failed", error);
  }
  setTimeout(() => void probeLoop(), config.probeMs);
}

async function operationalLoop(): Promise<void> {
  try {
    const snapshot = await systemProbe.collect();
    await reportBatch(operational.evaluate(snapshot));
  } catch (error) {
    console.error("[clawops] operational monitor iteration failed", error);
  }
  setTimeout(() => void operationalLoop(), config.monitorMs);
}

function heartbeatLoop(): void {
  void sendHeartbeat()
    .catch((error: unknown) => {
      console.warn("[clawops] heartbeat iteration failed", error);
    })
    .finally(() => {
      setTimeout(heartbeatLoop, config.heartbeatMs);
    });
}

async function commandLoop(): Promise<void> {
  let command: Command | null = null;
  try {
    command = await uplink.pollCommand();
    if (command) await handleCommand(command);
  } catch (error) {
    console.error("[clawops] command iteration failed", error);
  }
  setTimeout(() => void commandLoop(), command ? 250 : config.pollMs);
}

const app = new Hono();

app.get("/health", (c) =>
  c.json({
    ok: true,
    instance_id: config.instanceId,
    boot_id: uplink.bootId,
    gateway_ok: gatewayOk === true,
    plugin_connected: pluginConnected(),
    seq: uplink.seq,
    outbox_depth: uplink.outboxDepth,
    restarts: uplink.restarts,
    uptime_sec: uptimeSec(),
  }),
);

app.post("/hooks/:hook", async (c) => {
  const hook = c.req.param("hook");
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return c.json({ error: "invalid hook payload" }, 400);
  }
  const envelope = body as Partial<HookEnvelope>;
  if (envelope.instance_id !== config.instanceId) {
    return c.json({ error: "hook instance mismatch" }, 400);
  }
  if (!envelope.data || typeof envelope.data !== "object" || Array.isArray(envelope.data)) {
    return c.json({ error: "hook data must be an object" }, 400);
  }

  lastPluginHookTs = Date.now();
  const candidates = collector.ingest(envelope as HookEnvelope);
  for (const candidate of candidates) {
    await reportFault(candidate);
  }
  await reportBatch(delivery.ingest(envelope as HookEnvelope));
  await reportBatch(operational.ingest(envelope as HookEnvelope));
  if (hook === "llm_output") {
    await reportUsage(envelope.data);
  }

  return c.json({ ok: true, hook, collected: true });
});

serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, (info) => {
  console.log(
    `ClawOps sidecar listening on http://127.0.0.1:${info.port} (instance ${config.instanceId})`,
  );
});

let shuttingDown = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    void sendGuardian("stopped", "边车守护进程停止").finally(() => {
      process.exit(0);
    });
  });
}

await sendGuardian("started", `边车守护进程已启动，v${config.version}`);
captureConfigSnapshot();
void probeLoop();
void operationalLoop();
heartbeatLoop();
void commandLoop();
