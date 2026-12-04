import assert from "node:assert/strict";
import test from "node:test";
import { DeliveryCollector } from "./delivery.ts";
import type { HookEnvelope } from "./collector.ts";

function envelope(hook: string, data: Record<string, unknown>): HookEnvelope {
  return { hook, instance_id: "test", ts: Date.now(), data };
}

test("message dispatch timeout emits once and a later delivery recovers it", () => {
  let now = 0;
  const collector = new DeliveryCollector({
    now: () => now,
    dispatchTimeoutMs: 100,
  });
  collector.ingest(
    envelope("message_received", {
      message_id: "m-1",
      session_key: "s-1",
      expected_reply: true,
    }),
  );
  now = 101;
  const detected = collector.tick();
  assert.equal(detected.faults.length, 1);
  assert.equal(detected.faults[0]?.signature.kind, "message_delivery");
  assert.equal(detected.faults[0]?.signature.detail.includes("未进入模型"), true);
  assert.equal(collector.tick().faults.length, 0);

  const recovered = collector.ingest(
    envelope("message_sent", {
      message_id: "m-1",
      session_key: "s-1",
      success: true,
    }),
  );
  assert.equal(recovered.recoveries.length, 1);
  assert.equal(
    recovered.recoveries[0]?.fingerprint,
    detected.faults[0]?.signature.fingerprint,
  );
});

test("a sending turn without a terminal receipt is unknown, not message loss", () => {
  let now = 0;
  const collector = new DeliveryCollector({
    now: () => now,
    sendTimeoutMs: 100,
  });
  collector.ingest(
    envelope("message_received", {
      message_id: "m-2",
      run_id: "r-2",
      expected_reply: true,
    }),
  );
  collector.ingest(envelope("model_call_started", { run_id: "r-2" }));
  collector.ingest(envelope("agent_end", { run_id: "r-2", success: true }));
  collector.ingest(envelope("message_sending", { run_id: "r-2" }));
  now = 101;
  const detected = collector.tick();
  assert.equal(detected.faults.length, 1);
  assert.equal(detected.faults[0]?.signature.fingerprint.includes("delivery-unknown"), true);
  assert.equal(detected.faults[0]?.signature.detail.includes("结果仍未知"), true);
});

test("cron missed runs respect grace, gateway state, and recovery", () => {
  let now = 1_000_000;
  const collector = new DeliveryCollector({
    now: () => now,
    cronGraceMs: 100,
  });
  const scheduledAt = now - 1_000;
  collector.ingest(
    envelope("cron_reconciled", {
      enabled: true,
      jobs: [
        {
          id: "job-1",
          enabled: true,
          state: { nextRunAtMs: scheduledAt, lastRunStatus: "ok" },
        },
      ],
    }),
  );
  const detected = collector.tick();
  assert.equal(detected.faults.length, 1);
  assert.equal(detected.faults[0]?.signature.kind, "automation");
  assert.equal(detected.faults[0]?.signature.fingerprint.includes("missed-run"), true);
  assert.equal(collector.tick().faults.length, 0);

  collector.setGatewayOk(false);
  assert.equal(collector.tick().faults.length, 0);
  collector.setGatewayOk(true);
  const recovered = collector.ingest(
    envelope("cron_changed", {
      reason: "started",
      job: {
        id: "job-1",
        enabled: true,
        state: { nextRunAtMs: scheduledAt, lastRunStatus: "ok" },
      },
    }),
  );
  assert.equal(recovered.recoveries.length, 1);
});

test("cron execution and intentional delivery suppression are distinguished", () => {
  let now = 10_000;
  const collector = new DeliveryCollector({ now: () => now });
  const failed = collector.ingest(
    envelope("cron_changed", {
      reason: "finished",
      deliveryStatus: "not-requested",
      job: {
        id: "job-2",
        enabled: true,
        state: { nextRunAtMs: now, lastRunStatus: "error", lastError: "synthetic" },
      },
    }),
  );
  assert.equal(failed.faults.length, 1);
  assert.equal(failed.faults[0]?.signature.fingerprint.includes("run-failed"), true);

  const recovered = collector.ingest(
    envelope("cron_changed", {
      reason: "finished",
      deliveryStatus: "delivered",
      job: {
        id: "job-2",
        enabled: true,
        state: { nextRunAtMs: now + 60_000, lastRunStatus: "ok" },
      },
    }),
  );
  assert.equal(recovered.recoveries.length, 1);

  const suppressed = collector.ingest(
    envelope("cron_changed", {
      reason: "finished",
      deliveryStatus: "not-delivered",
      deliverySuppressionReason: "silent",
      job: {
        id: "job-3",
        enabled: true,
        state: { nextRunAtMs: now, lastRunStatus: "ok" },
      },
    }),
  );
  assert.equal(suppressed.faults.length, 0);
});

test("ambient messages that do not expect a reply are not monitored", () => {
  let now = 0;
  const collector = new DeliveryCollector({
    now: () => now,
    dispatchTimeoutMs: 10,
  });
  collector.ingest(
    envelope("message_received", {
      message_id: "ambient-1",
      expected_reply: false,
    }),
  );
  now = 100;
  assert.equal(collector.tick().faults.length, 0);
});


test("cron execution failure takes precedence over a secondary delivery failure", () => {
  const collector = new DeliveryCollector({ now: () => 20_000 });
  const detected = collector.ingest(
    envelope("cron_changed", {
      reason: "finished",
      deliveryStatus: "not-delivered",
      job: {
        id: "job-priority",
        enabled: true,
        state: { nextRunAtMs: 20_000, lastRunStatus: "error", lastError: "execution failed" },
      },
    }),
  );
  assert.equal(detected.faults.length, 1);
  assert.equal(detected.faults[0]?.signature.fingerprint.includes("run-failed"), true);
});


test("cron run failures recover only after a successful finish, not a later start", () => {
  let now = 30_000;
  const collector = new DeliveryCollector({ now: () => now });
  const failed = collector.ingest(
    envelope("cron_changed", {
      reason: "finished",
      deliveryStatus: "not-requested",
      job: {
        id: "job-recovery",
        enabled: true,
        state: { nextRunAtMs: now, lastRunStatus: "error", lastError: "failed" },
      },
    }),
  );
  assert.equal(failed.faults.length, 1);
  now += 1_000;
  const started = collector.ingest(
    envelope("cron_changed", {
      reason: "started",
      job: {
        id: "job-recovery",
        enabled: true,
        state: { nextRunAtMs: now + 60_000, lastRunStatus: "ok" },
      },
    }),
  );
  assert.equal(started.recoveries.length, 0);
  now += 1_000;
  const finished = collector.ingest(
    envelope("cron_changed", {
      reason: "finished",
      deliveryStatus: "not-requested",
      job: {
        id: "job-recovery",
        enabled: true,
        state: { nextRunAtMs: now + 60_000, lastRunStatus: "ok" },
      },
    }),
  );
  assert.equal(finished.recoveries.length, 1);
});


test("webchat visible replies settle without a channel delivery receipt", () => {
  let now = 40_000;
  const collector = new DeliveryCollector({
    now: () => now,
    dispatchTimeoutMs: 100,
    sendTimeoutMs: 100,
  });
  collector.ingest(
    envelope("message_received", {
      message_id: "webchat-1",
      run_id: "webchat-run-1",
      session_key: "agent:main:webchat",
      channel_id: "webchat",
      expected_reply: true,
    }),
  );
  const sent = collector.ingest(
    envelope("message_sending", {
      session_key: "agent:main:webchat",
      channel_id: "webchat",
    }),
  );
  assert.equal(sent.recoveries.length, 0);
  now += 1_000;
  assert.equal(collector.tick().faults.length, 0);
});
