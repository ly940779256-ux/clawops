import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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

const BAD_CHANNELS_FILE = "bad-channels.json";

function snapshotDir(config: SidecarConfig): string {
  return resolve(config.stateDir, "snapshots");
}

function channelsHash(content: string): string | null {
  try {
    const parsed = JSON.parse(content) as { channels?: unknown };
    if (!parsed.channels) return null;
    return createHash("sha256")
      .update(JSON.stringify(parsed.channels))
      .digest("hex");
  } catch {
    return null;
  }
}

function readBadHashes(config: SidecarConfig): Set<string> {
  const path = resolve(config.stateDir, BAD_CHANNELS_FILE);
  if (!existsSync(path)) return new Set();
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

function writeBadHashes(config: SidecarConfig, hashes: Set<string>): void {
  mkdirSync(config.stateDir, { recursive: true });
  writeFileSync(
    resolve(config.stateDir, BAD_CHANNELS_FILE),
    JSON.stringify([...hashes]),
  );
}

export function markBadChannelConfig(config: SidecarConfig): void {
  try {
    const hash = channelsHash(readFileSync(config.openclawConfigPath, "utf8"));
    if (!hash) return;
    const hashes = readBadHashes(config);
    hashes.add(hash);
    writeBadHashes(config, hashes);
  } catch {
    return;
  }
}

export function markChannelConfigHealthy(config: SidecarConfig): void {
  try {
    const hash = channelsHash(readFileSync(config.openclawConfigPath, "utf8"));
    if (!hash) return;
    const hashes = readBadHashes(config);
    if (hashes.delete(hash)) writeBadHashes(config, hashes);
  } catch {
    return;
  }
}

export function lastGoodConfigPath(config: SidecarConfig): string | null {
  const path = resolve(config.stateDir, "last-good.json");
  if (!existsSync(path)) return null;
  try {
    JSON.parse(readFileSync(path, "utf8"));
    return path;
  } catch {
    return null;
  }
}

export function writeLastGoodConfig(config: SidecarConfig): void {
  if (!inspectOpenClawConfig(config).valid) return;
  const target = resolve(config.stateDir, "last-good.json");
  copyFileSync(config.openclawConfigPath, target);
}

export function latestUsableSnapshot(config: SidecarConfig): string | null {
  const directory = snapshotDir(config);
  if (!existsSync(directory)) return null;
  let current = "";
  try {
    current = readFileSync(config.openclawConfigPath, "utf8");
  } catch {
    current = "";
  }
  const badHashes = readBadHashes(config);
  const snapshots = readdirSync(directory)
    .filter((name) => name.startsWith("snapshot-") && name.endsWith(".json"))
    .sort()
    .reverse();
  for (const name of snapshots) {
    const content = readFileSync(resolve(directory, name), "utf8");
    try {
      JSON.parse(content);
    } catch {
      continue;
    }
    if (content === current) continue;
    const hash = channelsHash(content);
    if (hash && badHashes.has(hash)) continue;
    return resolve(directory, name);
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
