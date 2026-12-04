import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import type { SidecarConfig } from "./config.ts";

const PROBE_TIMEOUT_MS = 2_000;
const SNAPSHOT_KEEP = 5;

export interface ProbeResult {
  gateway_ok: boolean;
  detail: string;
}

export async function probeGateway(url: string): Promise<ProbeResult> {
  try {
    const response = await fetch(`${url}/healthz`, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return { gateway_ok: response.ok, detail: `HTTP ${response.status}` };
  } catch (error) {
    return {
      gateway_ok: false,
      detail: error instanceof Error ? error.message : "probe failed",
    };
  }
}

export interface ConfigInspection {
  valid: boolean;
  error: string | null;
}

export function inspectOpenClawConfig(config: SidecarConfig): ConfigInspection {
  if (!existsSync(config.openclawConfigPath)) {
    return { valid: true, error: null };
  }
  try {
    JSON.parse(readFileSync(config.openclawConfigPath, "utf8"));
    return { valid: true, error: null };
  } catch (error) {
    return {
      valid: false,
      error: error instanceof Error ? error.message : "invalid JSON",
    };
  }
}

export function latestUsableSnapshot(config: SidecarConfig): string | null {
  const snapshotDir = resolve(config.stateDir, "snapshots");
  if (!existsSync(snapshotDir)) return null;
  let current = "";
  try {
    current = readFileSync(config.openclawConfigPath, "utf8");
  } catch {
    current = "";
  }
  const snapshots = readdirSync(snapshotDir)
    .filter((name) => name.startsWith("snapshot-") && name.endsWith(".json"))
    .sort()
    .reverse();
  for (const name of snapshots) {
    const path = resolve(snapshotDir, name);
    const content = readFileSync(path, "utf8");
    try {
      JSON.parse(content);
    } catch {
      continue;
    }
    if (content !== current) return path;
  }
  return null;
}

export function restoreSnapshot(
  config: SidecarConfig,
  snapshotPath: string,
): void {
  copyFileSync(snapshotPath, config.openclawConfigPath);
}

export function snapshotConfig(config: SidecarConfig): string | null {
  if (!existsSync(config.openclawConfigPath)) return null;
  const snapshotDir = resolve(config.stateDir, "snapshots");
  mkdirSync(snapshotDir, { recursive: true });
  const target = resolve(snapshotDir, `snapshot-${Date.now()}.json`);
  copyFileSync(config.openclawConfigPath, target);

  const snapshots = readdirSync(snapshotDir)
    .filter((name) => name.startsWith("snapshot-"))
    .sort();
  const stale = snapshots.slice(0, Math.max(0, snapshots.length - SNAPSHOT_KEEP));
  for (const name of stale) {
    rmSync(resolve(snapshotDir, name), { force: true });
  }
  return target;
}
