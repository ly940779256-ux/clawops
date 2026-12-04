import { homedir } from "node:os";
import { resolve } from "node:path";

export interface SidecarConfig {
  cloudUrl: string;
  sidecarUrl: string;
  gatewayUrl: string;
  instanceId: string;
  stateDir: string;
  openclawConfigPath: string;
  heartbeatMs: number;
  probeMs: number;
  channelProbeMs: number;
  pollMs: number;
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
    modelProvider: env.CLAWOPS_MODEL_PROVIDER ?? "deepseek",
    model: env.CLAWOPS_MODEL ?? "deepseek-flash",
    openclawCommand: env.CLAWOPS_OPENCLAW_COMMAND ?? "openclaw",
    openclawEntry: env.CLAWOPS_OPENCLAW_ENTRY ?? "",
    version: "0.2.0",
  };
}
