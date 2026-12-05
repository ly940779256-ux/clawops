import { homedir } from "node:os";
import { resolve } from "node:path";

export interface SidecarConfig {
  cloudUrl: string;
  sidecarUrl: string;
  gatewayUrl: string;
  instanceId: string;
  instanceToken?: string;
  stateDir: string;
  openclawConfigPath: string;
  heartbeatMs: number;
  probeMs: number;
  channelProbeMs: number;
  pollMs: number;
  monitorMs: number;
  diskFreeMinBytes: number;
  walMaxBytes: number;
  memoryMaxBytes: number;
  queueAgeMaxMs: number;
  messageDispatchTimeoutMs: number;
  messageDeliveryTimeoutMs: number;
  messageSendTimeoutMs: number;
  cronGraceMs: number;
  modelProvider: string;
  model: string;
  openclawCommand: string;
  openclawEntry: string;
  version: string;
}

const trimSlash = (value: string): string => value.replace(/\/+$/, "");

function positiveNumber(raw: string | undefined, fallback: number): number {
  const value = Number(raw ?? fallback);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): SidecarConfig {
  const home = homedir();
  return {
    cloudUrl: trimSlash(env.CLAWOPS_CLOUD_URL ?? "http://127.0.0.1:4200"),
    sidecarUrl: trimSlash(env.CLAWOPS_SIDECAR_URL ?? "http://127.0.0.1:18791"),
    gatewayUrl: trimSlash(env.CLAWOPS_GATEWAY_URL ?? "http://127.0.0.1:18790"),
    instanceId: env.CLAWOPS_INSTANCE_ID ?? "demo-01",
    instanceToken: env.CLAWOPS_INSTANCE_TOKEN ?? "",
    stateDir: resolve(
      env.CLAWOPS_STATE_DIR ?? resolve(home, ".clawops", "sidecar"),
    ),
    openclawConfigPath: resolve(
      env.CLAWOPS_OPENCLAW_CONFIG ??
        env.OPENCLAW_CONFIG_PATH ??
        resolve(home, ".openclaw", "openclaw.json"),
    ),
    heartbeatMs: positiveNumber(env.CLAWOPS_HEARTBEAT_MS, 10_000),
    probeMs: positiveNumber(env.CLAWOPS_PROBE_MS, 5_000),
    channelProbeMs: positiveNumber(env.CLAWOPS_CHANNEL_PROBE_MS, 30_000),
    pollMs: positiveNumber(env.CLAWOPS_POLL_MS, 2_000),
    monitorMs: positiveNumber(env.CLAWOPS_MONITOR_MS, 30_000),
    diskFreeMinBytes: positiveNumber(env.CLAWOPS_DISK_FREE_MIN_BYTES, 1024 ** 3),
    walMaxBytes: positiveNumber(env.CLAWOPS_WAL_MAX_BYTES, 1024 ** 3),
    memoryMaxBytes: positiveNumber(env.CLAWOPS_MEMORY_MAX_BYTES, 2 * 1024 ** 3),
    queueAgeMaxMs: positiveNumber(env.CLAWOPS_QUEUE_AGE_MAX_MS, 300_000),
    messageDispatchTimeoutMs: positiveNumber(env.CLAWOPS_MESSAGE_DISPATCH_TIMEOUT_MS, 15_000),
    messageDeliveryTimeoutMs: positiveNumber(env.CLAWOPS_MESSAGE_DELIVERY_TIMEOUT_MS, 20_000),
    messageSendTimeoutMs: positiveNumber(env.CLAWOPS_MESSAGE_SEND_TIMEOUT_MS, 15_000),
    cronGraceMs: positiveNumber(env.CLAWOPS_CRON_GRACE_MS, 300_000),
    modelProvider: env.CLAWOPS_MODEL_PROVIDER ?? "deepseek",
    model: env.CLAWOPS_MODEL ?? "deepseek-flash",
    openclawCommand: env.CLAWOPS_OPENCLAW_COMMAND ?? "openclaw",
    openclawEntry: env.CLAWOPS_OPENCLAW_ENTRY ?? "",
    version: "0.2.0",
  };
}
