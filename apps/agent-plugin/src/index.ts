interface ClawOpsPluginConfig {
  sidecarUrl?: string;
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
}

type HookName =
  | "plugin_loaded"
  | "plugin_heartbeat"
  | "before_tool_call"
  | "after_tool_call"
  | "subagent_spawned"
  | "subagent_ended"
  | "llm_output";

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

    const heartbeat = setInterval(
      () => forward("plugin_heartbeat", { pid: process.pid }),
      PLUGIN_HEARTBEAT_MS,
    );
    heartbeat.unref?.();

    // TODO(T04): register before_tool_call / after_tool_call /
    // subagent_spawned / subagent_ended / llm_output through the official
    // OpenClaw plugin hook API and hand each payload to forward().
  },
};

export default plugin;
