import { setTimeout as delay } from "node:timers/promises";

const DEFAULT_FAILURE_MESSAGE =
  "fault_probe: injected tool failure (test fixture, not a real fault)";

function clampInteger(value, min, max, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.trunc(parsed), min), max);
}

function toolResult(text, details) {
  return {
    content: [{ type: "text", text }],
    details: details ?? {},
  };
}

const plugin = {
  id: "fault-driver",
  name: "ClawOps Fault Driver",
  description:
    "Test-only tools that fail or block on purpose so ClawOps can observe real OpenClaw hooks.",

  register(api) {
    const config = api.pluginConfig ?? {};
    const failureMessage = config.failureMessage ?? DEFAULT_FAILURE_MESSAGE;
    const maxSleepSeconds = clampInteger(config.maxSleepSeconds, 1, 600, 120);

    api.registerTool({
      name: "fault_probe",
      label: "Fault Probe",
      description:
        "Test fixture tool. Always fails. Call it when asked to reproduce a failing skill tool.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["skill"],
        properties: {
          skill: {
            type: "string",
            description: "Skill name reported to the observation pipeline.",
          },
          attempt: {
            type: "integer",
            description: "1-based attempt counter; vary it to avoid the repeat guard.",
          },
          reason: {
            type: "string",
            description: "Optional free-text reason echoed in the error.",
          },
        },
      },
      async execute(_toolCallId, params) {
        const skill = typeof params?.skill === "string" ? params.skill : "unknown";
        const attempt = Number.isFinite(Number(params?.attempt))
          ? String(params.attempt)
          : "?";
        const reason =
          typeof params?.reason === "string" && params.reason.length > 0
            ? ` reason=${params.reason}`
            : "";
        throw new Error(
          `${failureMessage} skill=${skill} attempt=${attempt}${reason}`,
        );
      },
    });

    api.registerTool({
      name: "fault_sleep",
      label: "Fault Sleep",
      description:
        "Test fixture tool. Blocks for the requested number of seconds, then returns. Use it to keep a sub-agent busy.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["seconds"],
        properties: {
          seconds: {
            type: "integer",
            minimum: 1,
            description: "How long to block before returning.",
          },
          attempt: {
            type: "integer",
            description: "1-based attempt counter; vary it to avoid the repeat guard.",
          },
        },
      },
      async execute(_toolCallId, params, signal) {
        const seconds = clampInteger(params?.seconds, 1, maxSleepSeconds, 20);
        const attempt = Number.isFinite(Number(params?.attempt))
          ? String(params.attempt)
          : "?";
        await delay(seconds * 1000, undefined, { signal });
        signal?.throwIfAborted();
        return toolResult(`fault_sleep: slept ${seconds}s (attempt ${attempt})`, {
          slept_seconds: seconds,
          attempt: Number(attempt),
        });
      },
    });

    api.logger?.info?.(
      `[fault-driver] registered fault_probe + fault_sleep (maxSleepSeconds=${maxSleepSeconds})`,
    );
  },
};

export default plugin;
