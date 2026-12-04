import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CaseCoach,
  CaseRecord,
  DetectionRule,
  RepairTask,
  TaskStatus,
  UplinkEvent,
} from "@clawops/contract";

export interface InstanceView {
  instance_id: string;
  status: "online" | "warn" | "critical" | "offline";
  last_heartbeat_ts: number | null;
  channels: { name: string; ok: boolean }[];
  sidecar: {
    pid: number;
    version: string;
    uptime_sec: number;
    restarts: number;
    outbox_depth: number;
    last_fault_ts: number | null;
    last_seen_ts: number;
    gateway_ok: boolean;
    plugin_connected: boolean;
  } | null;
  pending_tasks: number;
}

export interface AuditEntry {
  id: number;
  instance_id: string;
  task_id: string | null;
  kind: string;
  summary: string;
  detail_json: unknown;
  ts: number;
}

export interface TaskDetail extends RepairTask {
  audits: AuditEntry[];
  cases: CaseRecord[];
  coach: CaseCoach;
}

export interface Stats {
  cases_total: number;
  success_rate: number | null;
  signatures_known: number;
  rules: { active: number; draft: number; shadow: number; retired: number };
  tasks_total: number;
  faults_total: number;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new ApiError(response.status, body?.error ?? `HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

export const api = {
  instances: () => request<InstanceView[]>("/api/instances"),
  stats: () => request<Stats>("/api/stats"),
  tasks: (status?: string) =>
    request<RepairTask[]>(`/api/tasks${status ? `?status=${status}` : ""}`),
  task: (id: string) => request<TaskDetail>(`/api/tasks/${id}`),
  confirm: (id: string) =>
    request<RepairTask>(`/api/tasks/${id}/confirm`, { method: "POST" }),
  reject: (id: string) =>
    request<RepairTask>(`/api/tasks/${id}/reject`, { method: "POST" }),
  audit: (limit = 100) => request<AuditEntry[]>(`/api/audit?limit=${limit}`),
  cases: (limit = 100) => request<CaseRecord[]>(`/api/cases?limit=${limit}`),
  rules: () => request<DetectionRule[]>("/api/rules"),
  events: (instanceId: string, limit = 20) =>
    request<unknown[]>(`/api/instances/${instanceId}/events?limit=${limit}`),
};

export function usePolling<T>(
  loader: () => Promise<T>,
  intervalMs = 5000,
): {
  data: T | null;
  error: string | null;
  loading: boolean;
  refresh: () => void;
} {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  const refresh = useCallback(() => setTick((value) => value + 1), []);

  useEffect(() => {
    let alive = true;
    const run = async () => {
      try {
        const next = await loaderRef.current();
        if (!alive) return;
        setData(next);
        setError(null);
      } catch (caught) {
        if (!alive) return;
        setError(caught instanceof Error ? caught.message : "请求失败");
      } finally {
        if (alive) setLoading(false);
      }
    };
    void run();
    const timer = setInterval(run, intervalMs);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [intervalMs, tick]);

  return { data, error, loading, refresh };
}

export function formatTime(ts: number | null | undefined): string {
  if (!ts) return "—";
  return new Date(ts * 1000).toLocaleString("zh-CN", {
    hour12: false,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export const STATUS_LABEL: Record<TaskStatus, string> = {
  detected: "已检测",
  diagnosing: "诊断中",
  pending_confirm: "待确认",
  confirmed: "已确认",
  executing: "执行中",
  succeeded: "已修复",
  failed: "失败",
  cancelled: "已取消",
};

export type { CaseCoach, CaseRecord, DetectionRule, RepairTask, UplinkEvent };
