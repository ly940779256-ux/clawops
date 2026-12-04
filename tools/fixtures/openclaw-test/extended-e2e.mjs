import assert from "node:assert/strict";

const cloudUrl = (process.env.CLAWOPS_CLOUD_URL ?? "http://127.0.0.1:45100").replace(/\/$/, "");
const sidecarUrl = (process.env.CLAWOPS_SIDECAR_URL ?? "http://127.0.0.1:45191").replace(/\/$/, "");
const instanceId = process.env.CLAWOPS_INSTANCE_ID ?? "docker-extended";
const monitorMs = Number(process.env.CLAWOPS_MONITOR_MS ?? 500);
const sampleWaitMs = Number(
  process.env.CLAWOPS_E2E_SAMPLE_WAIT_MS ?? Math.max(monitorMs + 250, 5000),
);

async function request(base, path, init) {
  const response = await fetch(`${base}${path}`, init);
  const body = await response.json();
  if (!response.ok) throw new Error(`${response.status} ${JSON.stringify(body)}`);
  return body;
}

async function hook(name, data) {
  return request(sidecarUrl, `/hooks/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      hook: name,
      instance_id: instanceId,
      ts: Date.now(),
      data,
    }),
  });
}

async function tasks() {
  return request(cloudUrl, "/api/tasks");
}

async function waitFor(kind, status, taskId, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const task = (await tasks()).find(
      (entry) =>
        entry.instance_id === instanceId &&
        entry.signature.kind === kind &&
        entry.status === status &&
        (!taskId || entry.task_id === taskId),
    );
    if (task) return task;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`timed out waiting for ${kind}:${status}`);
}

async function verifyNotificationLifecycle(kind, trigger, recover) {
  await trigger();
  const notified = await waitFor(kind, "notified", null);
  assert.equal(notified.card.action, "notify_only");
  const pending = await request(
    cloudUrl,
    `/api/commands/pending?instance_id=${encodeURIComponent(instanceId)}`,
  );
  assert.equal(pending === null || pending.kind === "diagnose", true);
  await recover(notified);
  const recovered = await waitFor(kind, "recovered", notified.task_id);
  assert.equal(recovered.signature.fingerprint, notified.signature.fingerprint);
  console.log(`PASS ${kind}: notified -> recovered (${notified.task_id})`);
}

await request(cloudUrl, "/health");
await request(sidecarUrl, "/health");

await verifyNotificationLifecycle(
  "message_delivery",
  async () => {
    await hook("message_received", {
      message_id: "docker-e2e-message",
      session_key: "docker-e2e-session",
      expected_reply: true,
    });
  },
  async () => {
    await hook("message_sent", {
      message_id: "docker-e2e-message",
      session_key: "docker-e2e-session",
      success: true,
    });
  },
);

const scheduledAt = Date.now() - 60_000;
await verifyNotificationLifecycle(
  "automation",
  async () => {
    await hook("cron_reconciled", {
      enabled: true,
      jobs: [
        {
          id: "docker-e2e-cron",
          enabled: true,
          state: { nextRunAtMs: scheduledAt, lastRunStatus: "ok" },
        },
      ],
    });
  },
  async () => {
    await hook("cron_changed", {
      reason: "started",
      job: {
        id: "docker-e2e-cron",
        enabled: true,
        state: { nextRunAtMs: scheduledAt, lastRunStatus: "ok" },
      },
    });
  },
);

await verifyNotificationLifecycle(
  "dependency",
  async () => {
    const failure = {
      provider: "docker-e2e-provider",
      model: "synthetic",
      success: false,
      status: 401,
      error: "synthetic unauthorized",
    };
    await hook("model_call_ended", failure);
    await hook("model_call_ended", failure);
  },
  async () => {
    await hook("model_call_ended", {
      provider: "docker-e2e-provider",
      model: "synthetic",
      success: true,
      status: 200,
    });
  },
);

await verifyNotificationLifecycle(
  "resource",
  async () => {
    for (const rss of [1_100_000_000, 1_200_000_000, 1_300_000_000]) {
      await hook("plugin_heartbeat", { pid: 1, rss });
      await new Promise((resolve) => setTimeout(resolve, sampleWaitMs));
    }
  },
  async () => {
    await hook("plugin_heartbeat", { pid: 1, rss: 100_000_000 });
  },
);

const detail = await request(cloudUrl, "/api/stats");
assert.equal(detail.cases_total, 0);
console.log("PASS no repair cases were created by notification-only scenarios");
console.log("Docker OpenClaw extended detector integration checks passed");
