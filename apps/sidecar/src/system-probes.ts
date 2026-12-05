import { readdirSync, statfsSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { SidecarConfig } from "./config.ts";
import { probeGateway } from "./guardian.ts";
import { probeNetworkStages } from "./network.ts";
import { runOpenClaw, type CliResult } from "./openclaw.ts";
import type {
  OperationalSnapshot,
  PluginSnapshot,
  UpdateSnapshot,
} from "./operational.ts";

const text = (value: unknown, fallback = ""): string => {
  if (typeof value === "string" && value.length > 0) return value;
  if (typeof value === "number") return String(value);
  return fallback;
};

export function parseJsonOutput(value: string): unknown {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = Math.min(
      ...["{", "["]
        .map((token) => trimmed.indexOf(token))
        .filter((index) => index >= 0),
    );
    if (!Number.isFinite(start)) return null;
    const end = Math.max(trimmed.lastIndexOf("}"), trimmed.lastIndexOf("]"));
    if (end <= start) return null;
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

function deepFind(value: unknown, keys: string[], depth = 0): unknown {
  if (!value || typeof value !== "object" || depth > 6) return undefined;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = deepFind(entry, keys, depth + 1);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  const record = value as Record<string, unknown>;
  for (const key of keys) {
    if (record[key] !== undefined) return record[key];
  }
  for (const entry of Object.values(record)) {
    const found = deepFind(entry, keys, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

export function normalizeUpdate(value: unknown): UpdateSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const outcome = text(
    record.outcome ?? deepFind(value, ["outcome"]) ?? deepFind(value, ["status", "state"]),
  );
  if (!outcome) return null;
  const errorValue = deepFind(value, ["error", "errorMessage", "detail"]);
  const error = typeof errorValue === "string"
    ? errorValue
    : errorValue
      ? JSON.stringify(errorValue).slice(0, 500)
      : "";
  return {
    outcome,
    step: text(deepFind(value, ["step", "stepId", "phase", "errorCode"])),
    error,
    targetVersion: text(deepFind(value, ["targetVersion", "requestedVersion", "target"])),
    actualVersion: text(deepFind(value, ["actualVersion", "currentVersion", "version"])),
    coreSucceeded: /success|succeeded|ready|rolled-back/i.test(outcome),
  };
}

export function normalizePlugins(...sources: unknown[]): PluginSnapshot[] {
  const rows: PluginSnapshot[] = [];
  const visit = (value: unknown, inheritedId = "", depth = 0): void => {
    if (!value || typeof value !== "object" || depth > 6) return;
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry, inheritedId, depth + 1);
      return;
    }
    const record = value as Record<string, unknown>;
    const id = text(record.id ?? record.pluginId ?? record.name, inheritedId);
    const status = text(record.status ?? record.state);
    const code = text(record.code ?? record.errorCode);
    const errorValue = record.error ?? record.message;
    const error = typeof errorValue === "string"
      ? errorValue
      : errorValue
        ? JSON.stringify(errorValue).slice(0, 500)
        : "";
    if (id && (status || code || error)) rows.push({ id, status, code, error });
    for (const key of ["plugins", "entries", "items", "diagnostics", "pluginDiagnostics"]) {
      if (record[key] !== undefined) visit(record[key], id, depth + 1);
    }
  };
  for (const source of sources) visit(source);
  return rows.filter(
    (row, index) =>
      rows.findIndex(
        (entry) => entry.id === row.id && entry.code === row.code && entry.error === row.error,
      ) === index,
  );
}

function queueAge(health: unknown): number {
  const queues = deepFind(health, ["deliveryQueues"]);
  return Number(
    deepFind(queues, ["oldestFailureAgeMs", "oldestAgeMs", "ageMs", "oldest_age_ms"]) ?? 0,
  );
}

export function eventLoopStatus(health: unknown): boolean | null {
  const eventLoop = deepFind(health, ["eventLoop", "eventLoopHealth"]);
  const degraded = deepFind(eventLoop, ["degraded"]);
  if (typeof degraded === "boolean") return !degraded;
  const value = deepFind(eventLoop, ["ok", "healthy", "status"]);
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return /ok|healthy|pass/i.test(value);
  return null;
}

export function walBytes(root: string): number {
  let total = 0;
  const visit = (path: string, depth: number): void => {
    if (depth > 5) return;
    let entries;
    try {
      entries = readdirSync(path, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const target = resolve(path, entry.name);
      if (entry.isDirectory()) {
        if (["node_modules", ".git", "workspace", "workspaces", "cache"].includes(entry.name)) {
          continue;
        }
        visit(target, depth + 1);
      } else if (entry.isFile() && entry.name.endsWith("-wal")) {
        try {
          total += statSync(target).size;
        } catch {
          continue;
        }
      }
    }
  };
  visit(root, 0);
  return total;
}

export class SystemProbe {
  private readonly config: SidecarConfig;

  constructor(config: SidecarConfig) {
    this.config = config;
  }

  private async cli(args: string[], timeoutMs = 15_000): Promise<CliResult | null> {
    try {
      return await runOpenClaw(this.config, args, { timeoutMs });
    } catch {
      return null;
    }
  }

  async collect(): Promise<OperationalSnapshot> {
    const started = Date.now();
    const gateway = await probeGateway(this.config.gatewayUrl);
    const probeLatencyMs = Date.now() - started;
    if (!gateway.gateway_ok) {
      const networkFailure = await probeNetworkStages(this.config.gatewayUrl).catch(
        () => "http" as const,
      );
      return {
        at: Date.now(),
        gatewayOk: false,
        probeLatencyMs,
        diskFreeBytes: null,
        walBytes: walBytes(dirname(this.config.openclawConfigPath)),
        eventLoopOk: null,
        deliveryQueueOldestMs: 0,
        update: null,
        plugins: [],
        networkStage: networkFailure ?? "http",
      };
    }
    const [healthResult, updateResult, pluginResult] = await Promise.all([
      this.cli(["health", "--json", "--timeout", "5000"], 10_000),
      this.cli(["update", "status", "--json"]),
      this.cli(["plugins", "inspect", "--all", "--json"]),
    ]);
    const health = healthResult?.code === 0 ? parseJsonOutput(healthResult.stdout) : null;
    const update = updateResult?.code === 0 ? parseJsonOutput(updateResult.stdout) : null;
    const inspected = pluginResult?.code === 0 ? parseJsonOutput(pluginResult.stdout) : null;
    let diskFreeBytes: number | null = null;
    try {
      const stats = statfsSync(dirname(this.config.openclawConfigPath));
      diskFreeBytes = Number(stats.bavail) * Number(stats.bsize);
    } catch {
      diskFreeBytes = null;
    }
    return {
      at: Date.now(),
      gatewayOk: gateway.gateway_ok,
      probeLatencyMs,
      diskFreeBytes,
      walBytes: walBytes(dirname(this.config.openclawConfigPath)),
      eventLoopOk: eventLoopStatus(health),
      deliveryQueueOldestMs: queueAge(health),
      update: normalizeUpdate(update),
      plugins: normalizePlugins(inspected, health),
      networkStage: null,
    };
  }
}
