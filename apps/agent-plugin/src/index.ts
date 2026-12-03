interface ClawOpsPluginConfig {
  cloudUrl?: string;
  instanceId?: string;
  reportEnabled?: boolean;
}

interface OpenClawPluginApi {
  pluginConfig?: ClawOpsPluginConfig;
  logger?: {
    info?: (message: string) => void;
  };
}

const plugin = {
  id: "clawops-agent",
  name: "ClawOps Agent",
  description: "Companion plugin mount point for the ClawOps demo instance.",
  register(api: OpenClawPluginApi): void {
    const config = api.pluginConfig ?? {};
    const target = config.cloudUrl ?? "unconfigured";
    const instance = config.instanceId ?? "unconfigured";
    api.logger?.info?.(
      `[clawops] plugin loaded for ${instance}; cloud=${target}; reporting=${config.reportEnabled !== false}`,
    );
  },
};

export default plugin;
