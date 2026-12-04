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
} from "@clawops/contract";
import { loadConfig } from "./config.ts";
import { diagnose } from "./diagnose.ts";
import { probeGateway } from "./guardian.ts";
import { redactEvidence } from "./redact.ts";
import { executeRepair } from "./repair.ts";
import { Uplink } from "./transport.ts";

const config = loadConfig();
const uplink = new Uplink(config);
const startedAt = Date.now();
const port = Number(new URL(config.sidecarUrl).port || 18791);

const nowSec = () => Math.floor(Date.now() / 1000);
const uptimeSec = () => Math.floor((Date.now() - startedAt) / 1000);

let gatewayOk: boolean | null = null;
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
    payload: { stage, detail, attributes },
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
      channels: [],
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

async function reportGatewayDown(detail: string): Promise<void> {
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
      window_sec: Math.round(config.probeMs / 1000),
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
    if (gatewayOk) {
      if (wasOk === false) {
        await sendGuardian("gateway_recovered", `Gateway 恢复健康：${result.detail}`);
      }
    } else if (wasOk !== false) {
      await reportGatewayDown(result.detail);
    }
  } catch (error) {
    console.error("[clawops] guardian probe iteration failed", error);
  }
  setTimeout(() => void probeLoop(), config.probeMs);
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
  if (!body || typeof body !== "object") {
    return c.json({ error: "invalid hook payload" }, 400);
  }
  lastPluginHookTs = Date.now();
  // TODO(T04): turn hook payloads into fault candidates, redact the evidence
  // and report a `fault` event. Until then hooks only prove plugin liveness.
  return c.json({ ok: true, hook, collected: false });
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
void probeLoop();
heartbeatLoop();
void commandLoop();
