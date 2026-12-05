import { useCallback, useEffect, useRef, useState } from "react";
import type { RepairTask } from "@clawops/contract";
import {
  normalizeAudit,
  normalizeCase,
  normalizeInstance,
  normalizeInstanceEvent,
  normalizeRule,
  normalizeStats,
  normalizeTask,
  normalizeTaskDetail,
  type AuditEntry,
  type InstanceEvent,
  type InstanceView,
  type Stats,
  type TaskDetail,
} from "./lib";

export type { AuditEntry, InstanceEvent, InstanceView, Stats, TaskDetail };

export interface AuthUser {
  user_id: string;
  username: string;
}

export interface InstanceMeta {
  cloud_url: string;
  signup_enabled: boolean;
}

export interface OnboardingResult {
  instance: {
    instance_id: string;
    display_name: string;
    created_ts: number;
  };
  instance_token: string;
  setup_command: string;
}

export interface UnclaimedInstance {
  instance_id: string;
  display_name: string;
  status: string;
  last_heartbeat_ts: number | null;
  created_ts: number;
  channels: { name: string; ok: boolean }[];
  pending_tasks: number;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const SERVER_ERROR_MESSAGES: Record<string, string> = {
  "task not found": "任务不存在或确认链接已失效",
  "task is not pending confirmation":
    "任务已不在待确认状态，可能已在其他设备处理",
  "instance not found": "实例不存在",
  "invalid task status": "任务状态筛选无效",
  "invalid rule stage": "规则阶段筛选无效",
  "invalid JSON body": "请求格式错误",
  "authentication required": "登录已失效，请重新登录",
  "invalid username or password": "用户名或密码错误",
  "username is already registered": "该用户名已被注册",
  "invalid instance token": "实例接入令牌无效",
  "signup is disabled": "当前未开放注册",
  "only the workspace owner can claim legacy instances":
    "只有工作空间所有者可以认领旧实例",
};

function friendlyError(status: number, message: string | undefined): string {
  if (message) return SERVER_ERROR_MESSAGES[message] ?? message;
  if (status === 404) return "资源不存在或链接已失效";
  if (status >= 500) return "云端服务暂时不可用，请稍后重试";
  return `请求失败（HTTP ${status}）`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set("accept", "application/json");
  if (init?.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      credentials: "same-origin",
      headers,
    });
  } catch {
    throw new ApiError(0, "无法连接云端服务，请确认服务已启动");
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    if (response.status === 401 && path !== "/api/auth/me") {
      window.dispatchEvent(new Event("clawops:unauthorized"));
    }
    throw new ApiError(
      response.status,
      friendlyError(response.status, body?.error),
    );
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError(response.status, "云端返回了无法解析的数据");
  }
}

function listOf<T>(
  value: unknown,
  normalize: (entry: unknown, index: number) => T,
): T[] {
  return Array.isArray(value) ? value.map(normalize) : [];
}

function limitOf(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(500, Math.trunc(value)));
}

export const api = {
  meta: async (): Promise<InstanceMeta> =>
    (await request<unknown>("/api/meta")) as InstanceMeta,
  me: async (): Promise<AuthUser> => {
    const result = await request<{ user: AuthUser }>("/api/auth/me");
    return result.user;
  },
  signup: async (username: string, password: string): Promise<AuthUser> => {
    const result = await request<{ user: AuthUser }>("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    return result.user;
  },
  login: async (username: string, password: string): Promise<AuthUser> => {
    const result = await request<{ user: AuthUser }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    return result.user;
  },
  logout: async (): Promise<void> => {
    await request<unknown>("/api/auth/logout", { method: "POST" });
  },
  createInstance: async (name: string): Promise<OnboardingResult> =>
    (await request<unknown>("/api/onboarding/instances", {
      method: "POST",
      body: JSON.stringify({ name }),
    })) as OnboardingResult,
  unclaimedInstances: async (): Promise<UnclaimedInstance[]> =>
    (await request<unknown>("/api/onboarding/unclaimed")) as UnclaimedInstance[],
  claimInstance: async (instanceId: string): Promise<OnboardingResult> =>
    (await request<unknown>(
      `/api/instances/${encodeURIComponent(instanceId)}/claim`,
      { method: "POST" },
    )) as OnboardingResult,
  rotateInstanceToken: async (instanceId: string): Promise<OnboardingResult> =>
    (await request<unknown>(
      `/api/instances/${encodeURIComponent(instanceId)}/token`,
      { method: "POST" },
    )) as OnboardingResult,
  instances: async (): Promise<InstanceView[]> =>
    listOf(await request<unknown>("/api/instances"), normalizeInstance),
  stats: async (): Promise<Stats> =>
    normalizeStats(await request<unknown>("/api/stats")),
  tasks: async (status?: string): Promise<RepairTask[]> =>
    listOf(
      await request<unknown>(
        `/api/tasks${status ? `?status=${encodeURIComponent(status)}` : ""}`,
      ),
      normalizeTask,
    ),
  task: async (id: string): Promise<TaskDetail> =>
    normalizeTaskDetail(
      await request<unknown>(`/api/tasks/${encodeURIComponent(id)}`),
      id,
    ),
  confirm: async (id: string) =>
    normalizeTask(
      await request<unknown>(
        `/api/tasks/${encodeURIComponent(id)}/confirm`,
        { method: "POST" },
      ),
    ),
  reject: async (id: string) =>
    normalizeTask(
      await request<unknown>(`/api/tasks/${encodeURIComponent(id)}/reject`, {
        method: "POST",
      }),
    ),
  audit: async (limit = 100): Promise<AuditEntry[]> =>
    listOf(
      await request<unknown>(`/api/audit?limit=${limitOf(limit, 100)}`),
      normalizeAudit,
    ),
  cases: async (limit = 100) =>
    listOf(
      await request<unknown>(`/api/cases?limit=${limitOf(limit, 100)}`),
      normalizeCase,
    ),
  rules: async () =>
    listOf(await request<unknown>("/api/rules"), normalizeRule),
  events: async (instanceId: string, limit = 20): Promise<InstanceEvent[]> =>
    listOf(
      await request<unknown>(
        `/api/instances/${encodeURIComponent(instanceId)}/events?limit=${limitOf(limit, 20)}`,
      ),
      normalizeInstanceEvent,
    ),
};

function messageOf(caught: unknown): string {
  if (caught instanceof ApiError) return caught.message;
  if (caught instanceof Error && caught.message) return caught.message;
  return "请求失败，请稍后重试";
}

export interface PollingOptions {
  intervalMs?: number;
  deps?: readonly unknown[];
}

export interface PollingResult<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  refresh: () => void;
  mutate: (updater: T | ((previous: T | null) => T | null)) => void;
}

export function usePolling<T>(
  loader: () => Promise<T>,
  options: PollingOptions = {},
): PollingResult<T> {
  const { intervalMs = 5000 } = options;
  const depsKey = JSON.stringify(options.deps ?? []);
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const generationRef = useRef(0);
  const depsKeyRef = useRef(depsKey);

  const refresh = useCallback(() => {
    generationRef.current += 1;
    setError(null);
    setTick((value) => value + 1);
  }, []);

  const mutate = useCallback(
    (updater: T | ((previous: T | null) => T | null)) => {
      generationRef.current += 1;
      setData((previous) =>
        typeof updater === "function"
          ? (updater as (value: T | null) => T | null)(previous)
          : updater,
      );
      setError(null);
    },
    [],
  );

  useEffect(() => {
    if (depsKeyRef.current === depsKey) return;
    depsKeyRef.current = depsKey;
    generationRef.current += 1;
    setData(null);
    setError(null);
    setLoading(true);
  }, [depsKey]);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const run = async () => {
      const generation = generationRef.current;
      try {
        const next = await loaderRef.current();
        if (!alive || generation !== generationRef.current) return;
        setData(next);
        setError(null);
      } catch (caught) {
        if (!alive || generation !== generationRef.current) return;
        setError(messageOf(caught));
      } finally {
        if (alive) {
          if (generation === generationRef.current) setLoading(false);
          timer = setTimeout(() => void run(), intervalMs);
        }
      }
    };

    void run();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [depsKey, intervalMs, tick]);

  return { data, error, loading, refresh, mutate };
}

