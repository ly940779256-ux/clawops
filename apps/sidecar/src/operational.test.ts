import assert from "node:assert/strict";
import test from "node:test";
import {
  OperationalMonitor,
  type OperationalSnapshot,
} from "./operational.ts";
import type { HookEnvelope } from "./collector.ts";

let now = 100_000;

function snapshot(overrides: Partial<OperationalSnapshot> = {}): OperationalSnapshot {
  return {
    at: now,
    gatewayOk: true,
    probeLatencyMs: 10,
    diskFreeBytes: 10_000,
    walBytes: 0,
    eventLoopOk: true,
    deliveryQueueOldestMs: 0,
    update: null,
    plugins: [],
    networkStage: null,
    ...overrides,
  };
}

function envelope(hook: string, data: Record<string, unknown>): HookEnvelope {
  return { hook, instance_id: "test", ts: now, data };
}

test("disk pressure requires consecutive samples and recovers with the same fingerprint", () => {
  const monitor = new OperationalMonitor({
    now: () => now,
    diskFreeMinBytes: 1_000,
  });
  assert.equal(monitor.evaluate(snapshot({ diskFreeBytes: 500 })).faults.length, 0);
  now += 30_000;
  const detected = monitor.evaluate(snapshot({ diskFreeBytes: 500 }));
  assert.equal(detected.faults.length, 1);
  assert.equal(detected.faults[0]?.signature.kind, "resource");
  now += 30_000;
  const recovered = monitor.evaluate(snapshot({ diskFreeBytes: 2_000 }));
  assert.equal(recovered.recoveries.length, 1);
  assert.equal(recovered.recoveries[0]?.fingerprint, detected.faults[0]?.signature.fingerprint);
});

test("WAL growth needs three increasing samples", () => {
  const monitor = new OperationalMonitor({
    now: () => now,
    walMaxBytes: 100,
    diskFreeMinBytes: 0,
  });
  assert.equal(monitor.evaluate(snapshot({ walBytes: 110 })).faults.length, 0);
  now += 30_000;
  assert.equal(monitor.evaluate(snapshot({ walBytes: 120 })).faults.length, 0);
  now += 30_000;
  const detected = monitor.evaluate(snapshot({ walBytes: 130 }));
  assert.equal(detected.faults.length, 1);
  assert.equal(detected.faults[0]?.signature.fingerprint.includes("wal-growth"), true);
  now += 30_000;
  assert.equal(monitor.evaluate(snapshot({ walBytes: 50 })).recoveries.length, 1);
});

test("update failures and SDK incompatibility produce independent recovery signals", () => {
  const monitor = new OperationalMonitor({ now: () => now });
  const detected = monitor.evaluate(
    snapshot({
      update: {
        outcome: "failed",
        step: "database-schema-preflight",
        error: "synthetic schema failure",
        targetVersion: "2.0.0",
        actualVersion: "1.0.0",
        coreSucceeded: false,
      },
      plugins: [
        { id: "feishu", status: "error", code: "sdk-incompatible", error: "sdk mismatch" },
      ],
    }),
  );
  assert.equal(detected.faults.length, 2);
  assert.ok(detected.faults.every((fault) => fault.signature.kind === "upgrade"));
  now += 30_000;
  const recovered = monitor.evaluate(
    snapshot({
      update: {
        outcome: "succeeded",
        step: "ready",
        error: "",
        targetVersion: "2.0.0",
        actualVersion: "2.0.0",
        coreSucceeded: true,
      },
    }),
  );
  assert.equal(recovered.recoveries.length, 2);
});

test("provider failures require repetition and successful calls recover the alert", () => {
  const monitor = new OperationalMonitor({ now: () => now });
  const data = {
    provider: "deepseek",
    model: "flash",
    success: false,
    status: 401,
    error: "unauthorized",
  };
  assert.equal(monitor.ingest(envelope("model_call_ended", data)).faults.length, 0);
  const detected = monitor.ingest(envelope("model_call_ended", data));
  assert.equal(detected.faults.length, 1);
  assert.equal(detected.faults[0]?.signature.fingerprint.includes("provider-auth"), true);
  const recovered = monitor.ingest(
    envelope("model_call_ended", {
      provider: "deepseek",
      model: "flash",
      success: true,
      status: 200,
    }),
  );
  assert.equal(recovered.recoveries.length, 1);
});

test("plugin, network, queue, and restart-loop states are classified separately", () => {
  const monitor = new OperationalMonitor({
    now: () => now,
    queueAgeMaxMs: 1_000,
  });
  const detected = monitor.evaluate(
    snapshot({
      plugins: [{ id: "telegram", status: "error", code: "load-failed", error: "missing dependency" }],
      networkStage: "dns",
      deliveryQueueOldestMs: 2_000,
    }),
  );
  assert.deepEqual(
    detected.faults.map((fault) => fault.signature.kind).sort(),
    ["automation", "dependency", "dependency"],
  );
  now += 30_000;
  const recovered = monitor.evaluate(snapshot());
  assert.equal(recovered.recoveries.length, 3);

  monitor.evaluate(snapshot({ gatewayOk: true }));
  now += 1_000;
  monitor.evaluate(snapshot({ gatewayOk: false }));
  now += 1_000;
  monitor.evaluate(snapshot({ gatewayOk: true }));
  now += 1_000;
  const loop = monitor.evaluate(snapshot({ gatewayOk: false }));
  assert.ok(
    loop.faults.some((fault) => fault.signature.fingerprint.includes("restart-loop")),
  );
});

test("worker transport errors are not attributed to the provider", () => {
  const monitor = new OperationalMonitor({ now: () => now });
  const detected = monitor.ingest(
    envelope("agent_end", {
      success: false,
      error: "worker could not reach gateway: getaddrinfo ENOTFOUND",
    }),
  );
  assert.equal(detected.faults.length, 1);
  assert.equal(detected.faults[0]?.signature.kind, "dependency");
  assert.equal(detected.faults[0]?.signature.fingerprint.includes("worker-transport"), true);
});
