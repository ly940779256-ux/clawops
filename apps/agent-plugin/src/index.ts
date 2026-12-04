import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

interface ClawOpsPluginConfig {
  sidecarUrl?: string;
  sidecarEntry?: string;
  cloudUrl?: string;
  instanceId?: string;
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
  | "message_sent";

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
      message_id: event.messageId,
      run_id: event.runId,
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
          CLAWOPS_INSTANCE_ID: config.instanceId ?? "demo-01",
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
      () => forward("plugin_heartbeat", { pid: process.pid }),
      PLUGIN_HEARTBEAT_MS,
    );
    heartbeat.unref?.();
  },
};

export default plugin;
