import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

interface ClawOpsPluginConfig {
  sidecarUrl?: string;
  sidecarEntry?: string;
  cloudUrl?: string;
  gatewayUrl?: string;
  instanceId?: string;
  instanceToken?: string;
  reportEnabled?: boolean;
  hookTimeoutMs?: number;
}

interface OpenClawPluginApi {
  pluginConfig?: ClawOpsPluginConfig;
  logger?: {
    info?: (message: string) => void;
    warn?: (message: string) => void;
  };
  on?: (
    name: string,
    handler: (event: any, context: any) => void | Promise<void>,
    options?: { timeoutMs?: number },
  ) => void;
}

type HookName =
  | "plugin_loaded"
  | "plugin_heartbeat"
  | "before_tool_call"
  | "after_tool_call"
  | "subagent_spawned"
  | "subagent_ended"
  | "llm_output"
  | "message_sent"
  | "message_received"
  | "model_call_started"
  | "model_call_ended"
  | "message_sending"
  | "agent_end"
  | "run_stopped"
  | "cron_reconciled"
  | "cron_changed";

export interface HookEnvelope {
  hook: HookName;
  instance_id: string;
  ts: number;
  data: Record<string, unknown>;
}

const DEFAULT_HOOK_TIMEOUT_MS = 1500;
const PLUGIN_HEARTBEAT_MS = 30_000;

function resolveConfig(api: OpenClawPluginApi): ClawOpsPluginConfig {
  return api.pluginConfig ?? {};
}

function createForwarder(api: OpenClawPluginApi) {
  const config = resolveConfig(api);
  const instanceId = config.instanceId ?? "unconfigured";
  const timeoutMs = config.hookTimeoutMs ?? DEFAULT_HOOK_TIMEOUT_MS;
  let reportedFailure = false;

  return function forward(
    hook: HookName,
    data: Record<string, unknown> = {},
  ): void {
    if (!config.sidecarUrl || config.reportEnabled === false) return;

    const envelope: HookEnvelope = {
      hook,
      instance_id: instanceId,
      ts: Date.now(),
      data,
    };

    void fetch(`${config.sidecarUrl}/hooks/${hook}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(envelope),
      signal: AbortSignal.timeout(timeoutMs),
    })
      .then((response) => {
        if (!response.ok && !reportedFailure) {
          reportedFailure = true;
          api.logger?.warn?.(
            `[clawops] sidecar rejected hook ${hook}: HTTP ${response.status}`,
          );
        }
      })
      .catch(() => {
        if (reportedFailure) return;
        reportedFailure = true;
        api.logger?.warn?.(
          `[clawops] sidecar unreachable at ${config.sidecarUrl}; hooks are dropped until it returns`,
        );
      });
  };
}

function correlation(event: any, context: any): Record<string, unknown> {
  return {
    message_id: event?.messageId ?? context?.messageId,
    run_id: event?.runId ?? context?.runId,
    session_key: event?.sessionKey ?? context?.sessionKey,
    channel_id: context?.channelId,
  };
}

function cronJob(value: any): Record<string, unknown> | null {
  if (!value) return null;
  return {
    id: value.id,
    enabled: value.enabled,
    state: {
      nextRunAtMs: value.state?.nextRunAtMs,
      lastRunStatus: value.state?.lastRunStatus,
      lastError: value.state?.lastError,
    },
    deliveryStatus: value.deliveryStatus ?? value.state?.lastDeliveryStatus,
    deliverySuppressionReason: value.deliverySuppressionReason ?? value.state?.lastDeliverySuppressionReason,
  };
}

function registerHooks(
  api: OpenClawPluginApi,
  forward: (hook: HookName, data?: Record<string, unknown>) => void,
): void {
  if (!api.on) {
    api.logger?.warn?.("[clawops] host does not expose api.on; only liveness is reported");
    return;
  }

  api.on("before_tool_call", (event) => {
    forward("before_tool_call", {
      tool_name: event.toolName,
      tool_kind: event.toolKind,
      tool_call_id: event.toolCallId,
      run_id: event.runId,
      param_keys: Object.keys(event.params ?? {}),
      skill: event.params?.skill ?? event.params?.skillName,
    });
  });

  api.on("after_tool_call", (event) => {
    forward("after_tool_call", {
      tool_name: event.toolName,
      tool_call_id: event.toolCallId,
      run_id: event.runId,
      duration_ms: event.durationMs,
      error: event.error,
      param_keys: Object.keys(event.params ?? {}),
      skill: event.params?.skill ?? event.params?.skillName,
      result_type: event.result === null ? "null" : typeof event.result,
    });
  });

  api.on("subagent_spawned", (event) => {
    forward("subagent_spawned", {
      child_session_key: event.childSessionKey,
      agent_id: event.agentId,
      label: event.label,
      mode: event.mode,
      run_id: event.runId,
      resolved_model: event.resolvedModel,
      resolved_provider: event.resolvedProvider,
      thread_requested: event.threadRequested,
    });
  });

  api.on("subagent_ended", (event) => {
    forward("subagent_ended", {
      target_session_key: event.targetSessionKey,
      target_kind: event.targetKind,
      reason: event.reason,
      outcome: event.outcome,
      run_id: event.runId,
      ended_at: event.endedAt,
      error: event.error,
    });
  });

  api.on("llm_output", (event) => {
    forward("llm_output", {
      provider: event.provider,
      model: event.model,
      run_id: event.runId,
      session_id: event.sessionId,
      resolved_ref: event.resolvedRef,
      usage: event.usage,
    });
  });

  api.on("message_sent", (event, context) => {
    forward("message_sent", {
      channel_id: context?.channelId,
      account_id: context?.accountId,
      success: event.success,
      error: event.error,
      ...correlation(event, context),
    });
  });

  api.on("message_received", (event, context) => {
    const metadata = event.metadata ?? {};
    const isGroup = event.isGroup ?? metadata.isGroup ?? context?.isGroup;
    const mentioned = event.wasMentioned ?? metadata.wasMentioned ?? context?.wasMentioned;
    const isCommand = event.isCommand ?? metadata.isCommand ?? event.command ?? metadata.command;
    const expectedReply = isCommand === true
      ? false
      : isGroup === true
        ? mentioned === true
        : event.expectedReply !== false && metadata.expectedReply !== false;
    forward("message_received", {
      ...correlation(event, context),
      expected_reply: expectedReply,
    });
  });

  api.on("model_call_started", (event, context) => {
    forward("model_call_started", {
      ...correlation(event, context),
      provider: event.provider,
      model: event.model,
    });
  });

  api.on("model_call_ended", (event, context) => {
    forward("model_call_ended", {
      ...correlation(event, context),
      provider: event.provider,
      model: event.model,
      outcome: event.outcome,
      success: event.success ?? !event.error,
      error: event.error,
      status: event.status ?? event.statusCode,
    });
  });

  api.on("message_sending", (event, context) => {
    forward("message_sending", correlation(event, context));
  });

  api.on("agent_end", (event, context) => {
    forward("agent_end", {
      ...correlation(event, context),
      success: event.success ?? !event.error,
      error: event.error,
      reply_expected: Array.isArray(event.messages)
        ? event.messages.some((message: any) => message?.role === "assistant")
        : undefined,
    });
  });

  api.on("run_stopped", (event, context) => {
    forward("run_stopped", {
      ...correlation(event, context),
      run_ids: Array.isArray(event.runIds) ? event.runIds : [],
    });
  });

  api.on("cron_reconciled", async (event, context) => {
    const cron = context?.getCron?.();
    const jobs = cron ? await cron.list({ includeDisabled: true }) : [];
    forward("cron_reconciled", {
      enabled: event.enabled,
      jobs: jobs.map(cronJob).filter(Boolean),
    });
  });

  api.on("cron_changed", (event) => {
    forward("cron_changed", {
      reason: event.reason ?? event.action,
      job: cronJob(event.job),
      deliveryStatus: event.deliveryStatus,
      deliverySuppressionReason: event.deliverySuppressionReason,
      nextRunAtMs: event.nextRunAtMs,
    });
  });
}

function ensureSidecar(api: OpenClawPluginApi): void {
  const config = resolveConfig(api);
  if (!config.sidecarUrl) return;

  void fetch(`${config.sidecarUrl}/health`, {
    signal: AbortSignal.timeout(1000),
  })
    .then((response) => {
      if (!response.ok) throw new Error("sidecar unavailable");
    })
    .catch(() => {
      if (!config.sidecarEntry) {
        api.logger?.warn?.(
          "[clawops] sidecar is not running and sidecarEntry is not configured",
        );
        return;
      }
      const logDir = join(homedir(), ".clawops", "sidecar");
      mkdirSync(logDir, { recursive: true });
      const log = openSync(join(logDir, "spawn.log"), "a");
      const nodeBinary = process.env.CLAWOPS_NODE_BIN ?? "node";
      const child = spawn(nodeBinary, [config.sidecarEntry], {
        detached: true,
        stdio: ["ignore", log, log],
        windowsHide: true,
        env: {
          ...process.env,
          CLAWOPS_SIDECAR_URL: config.sidecarUrl,
          CLAWOPS_CLOUD_URL: config.cloudUrl ?? "http://127.0.0.1:4100",
          CLAWOPS_GATEWAY_URL:
            config.gatewayUrl ?? "http://127.0.0.1:18790",
          CLAWOPS_INSTANCE_ID: config.instanceId ?? "demo-01",
          ...(config.instanceToken
            ? { CLAWOPS_INSTANCE_TOKEN: config.instanceToken }
            : {}),
        },
      });
      closeSync(log);
      child.once("error", (error) => {
        api.logger?.warn?.(`[clawops] sidecar spawn failed: ${error.message}`);
      });
      child.unref();
      api.logger?.info?.(`[clawops] sidecar started in detached mode (pid ${child.pid})`);
    });
}

const plugin = {
  id: "clawops-agent",
  name: "ClawOps Agent",
  description:
    "Thin hook forwarder for the ClawOps guardian sidecar; owns no repair or model access.",

  register(api: OpenClawPluginApi): void {
    const config = resolveConfig(api);
    const instanceId = config.instanceId ?? "unconfigured";
    const forward = createForwarder(api);

    api.logger?.info?.(
      `[clawops] plugin loaded for ${instanceId}; sidecar=${config.sidecarUrl ?? "unconfigured"}; reporting=${config.reportEnabled !== false}`,
    );

    forward("plugin_loaded", { version: "0.2.0", pid: process.pid });
    registerHooks(api, forward);
    ensureSidecar(api);

    const heartbeat = setInterval(
      () => {
        const memory = process.memoryUsage();
        forward("plugin_heartbeat", {
          pid: process.pid,
          rss: memory.rss,
          heap_used: memory.heapUsed,
          heap_total: memory.heapTotal,
        });
      },
      PLUGIN_HEARTBEAT_MS,
    );
    heartbeat.unref?.();
  },
};

export default plugin;
