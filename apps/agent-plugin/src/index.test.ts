import assert from "node:assert/strict";
import test from "node:test";
import plugin from "./index.ts";

test("message and cron hooks register and forward metadata without content", async (t) => {
  const handlers = new Map<string, (event: any, context: any) => unknown>();
  const bodies: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    if (init?.body) bodies.push(String(init.body));
    return new Response("{}", { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  plugin.register({
    pluginConfig: {
      sidecarUrl: "http://127.0.0.1:18791",
      instanceId: "plugin-test",
    },
    on: (name, handler) => handlers.set(name, handler),
  });

  for (const name of [
    "message_received",
    "model_call_started",
    "model_call_ended",
    "message_sending",
    "message_sent",
    "agent_end",
    "run_stopped",
    "cron_reconciled",
    "cron_changed",
  ]) {
    assert.equal(handlers.has(name), true, name);
  }

  await handlers.get("message_received")?.(
    {
      messageId: "m-secret",
      content: "do-not-forward-message-body",
      metadata: { isGroup: false },
    },
    { sessionKey: "s-1", runId: "r-1" },
  );
  await handlers.get("cron_reconciled")?.(
    { enabled: true },
    {
      getCron: () => ({
        list: async () => [
          {
            id: "job-secret",
            enabled: true,
            payload: { message: "do-not-forward-reminder-body" },
            state: { nextRunAtMs: 123, lastRunStatus: "ok" },
          },
        ],
      }),
    },
  );
  await handlers.get("cron_changed")?.(
    {
      action: "finished",
      deliveryStatus: "not-requested",
      job: {
        id: "job-secret",
        enabled: true,
        state: { nextRunAtMs: 123, lastRunStatus: "error", lastError: "synthetic" },
      },
    },
    {},
  );
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(bodies.length >= 4, true);
  const forwarded = bodies.join("\n");
  assert.equal(forwarded.includes("do-not-forward-message-body"), false);
  assert.equal(forwarded.includes("do-not-forward-reminder-body"), false);
  assert.equal(forwarded.includes("m-secret"), true);
  assert.equal(forwarded.includes("job-secret"), true);
  assert.equal(forwarded.includes('"reason":"finished"'), true);
});
