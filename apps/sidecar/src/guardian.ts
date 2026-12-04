import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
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
