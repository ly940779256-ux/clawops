import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import test, { type TestContext } from "node:test";
import type { HeartbeatEvent, UplinkEvent } from "@clawops/contract";
import type { SidecarConfig } from "./config.ts";
import { Uplink } from "./transport.ts";

function temporaryStateDir(t: TestContext): string {
  mkdirSync("data", { recursive: true });
  const dir = mkdtempSync(resolve("data/test-outbox-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function configFor(stateDir: string): SidecarConfig {
  return {
    cloudUrl: "http://cloud.test",
    sidecarUrl: "http://127.0.0.1:18791",
    gatewayUrl: "http://127.0.0.1:18790",
    instanceId: "test-outbox",
    stateDir,
    openclawConfigPath: resolve(stateDir, "openclaw.json"),
    heartbeatMs: 10_000,
    probeMs: 5_000,
    channelProbeMs: 30_000,
    pollMs: 2_000,
    monitorMs: 30_000,
    diskFreeMinBytes: 1024 ** 3,
    walMaxBytes: 1024 ** 3,
    memoryMaxBytes: 2 * 1024 ** 3,
    queueAgeMaxMs: 300_000,
    messageDispatchTimeoutMs: 15_000,
    messageDeliveryTimeoutMs: 20_000,
    messageSendTimeoutMs: 15_000,
    cronGraceMs: 300_000,
    modelProvider: "deepseek",
    model: "deepseek-flash",
    openclawCommand: "openclaw",
    openclawEntry: "",
    version: "test",
  };
}

function heartbeat(uplink: Uplink): HeartbeatEvent {
  return {
    instance_id: "test-outbox",
    boot_id: uplink.bootId,
    seq: uplink.nextSeq(),
    ts: Math.floor(Date.now() / 1000),
    severity: "info",
    source: "sidecar",
    type: "heartbeat",
    payload: {
      gateway_ok: true,
      plugin_connected: false,
      channels: [],
      active_sessions: 0,
      sidecar: {
        pid: 1,
        version: "test",
        uptime_sec: 1,
        restarts: 1,
        outbox_depth: 0,
        last_fault_ts: null,
      },
    },
  };
}

interface FetchHarness {
  fetchImpl: typeof fetch;
  attempted: number[];
  accepted: number[];
  failNext: () => void;
  failAll: (value: boolean) => void;
}

function createFetchHarness(): FetchHarness {
  const attempted: number[] = [];
  const accepted: number[] = [];
  let failures = 0;
  let unavailable = false;

  const fetchImpl = (async (_url: unknown, init?: { body?: unknown }) => {
    const event = JSON.parse(String(init?.body)) as UplinkEvent;
    attempted.push(event.seq);
    if (failures > 0) {
      failures -= 1;
      return new Response(JSON.stringify({ error: "outage" }), { status: 503 });
    }
    if (unavailable) {
      return new Response(JSON.stringify({ error: "outage" }), { status: 503 });
    }
    accepted.push(event.seq);
    await new Promise((resolve) => setTimeout(resolve, 1));
    return new Response(JSON.stringify({ ok: true, task_id: null }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  return {
    fetchImpl,
    attempted,
    accepted,
    failNext: () => {
      failures += 1;
    },
    failAll: (value) => {
      unavailable = value;
    },
  };
}

test("outbox replays in sequence after a transient failure", async (t) => {
  const harness = createFetchHarness();
  const uplink = new Uplink(configFor(temporaryStateDir(t)), harness.fetchImpl);

  harness.failNext();
  assert.equal(await uplink.post(heartbeat(uplink)), false);
  assert.equal(await uplink.post(heartbeat(uplink)), true);
  await uplink.post(heartbeat(uplink));

  assert.deepEqual(harness.attempted, [1, 1, 2, 3]);
  assert.deepEqual(harness.accepted, [1, 2, 3]);
  assert.equal(uplink.outboxDepth, 0);
});

test("outbox stops at the first failure and never skips older events", async (t) => {
  const harness = createFetchHarness();
  const uplink = new Uplink(configFor(temporaryStateDir(t)), harness.fetchImpl);

  harness.failAll(true);
  await uplink.post(heartbeat(uplink));
  await uplink.post(heartbeat(uplink));
  assert.deepEqual(harness.attempted, [1, 1]);
  assert.deepEqual(harness.accepted, []);
  assert.equal(uplink.outboxDepth, 2);

  harness.failAll(false);
  await uplink.flush();
  assert.deepEqual(harness.accepted, [1, 2]);
  assert.equal(uplink.outboxDepth, 0);
});

test("concurrent posts share one ordered flush", async (t) => {
  const harness = createFetchHarness();
  const uplink = new Uplink(configFor(temporaryStateDir(t)), harness.fetchImpl);

  harness.failNext();
  await Promise.all([
    uplink.post(heartbeat(uplink)),
    uplink.post(heartbeat(uplink)),
    uplink.post(heartbeat(uplink)),
  ]);

  assert.deepEqual(harness.accepted, [1, 2, 3]);
  assert.equal(uplink.outboxDepth, 0);
});

test("queued events survive a process restart", async (t) => {
  const stateDir = temporaryStateDir(t);
  const config = configFor(stateDir);
  const failing = createFetchHarness();
  failing.failAll(true);
  const firstProcess = new Uplink(config, failing.fetchImpl);
  await firstProcess.post(heartbeat(firstProcess));
  await firstProcess.post(heartbeat(firstProcess));

  const recovered = createFetchHarness();
  const secondProcess = new Uplink(config, recovered.fetchImpl);
  assert.equal(secondProcess.outboxDepth, 2);
  await secondProcess.flush();

  assert.deepEqual(recovered.accepted, [1, 2]);
  assert.equal(secondProcess.outboxDepth, 0);
});

test("cloud requests carry the instance bearer token", async (t) => {
  const config = {
    ...configFor(temporaryStateDir(t)),
    instanceToken: "clw_test_instance_token",
  };
  const seen: { url: string; headers: Headers }[] = [];
  const fetchImpl = (async (
    url: unknown,
    init?: { headers?: HeadersInit },
  ) => {
    seen.push({ url: String(url), headers: new Headers(init?.headers) });
    return new Response(JSON.stringify({ ok: true, task_id: null }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const uplink = new Uplink(config, fetchImpl);
  await uplink.post(heartbeat(uplink));
  await uplink.pollCommand();
  assert.equal(seen.length, 2);
  assert.equal(
    seen[0]?.headers.get("authorization"),
    "Bearer clw_test_instance_token",
  );
  assert.equal(
    seen[1]?.headers.get("authorization"),
    "Bearer clw_test_instance_token",
  );
});

test("events are persisted before the network request", async (t) => {
  const stateDir = temporaryStateDir(t);
  let persistedSeq: number | null = null;
  const fetchImpl = (async (_url: unknown, init?: { body?: unknown }) => {
    const event = JSON.parse(String(init?.body)) as UplinkEvent;
    const lines = readFileSync(resolve(stateDir, "outbox.jsonl"), "utf8")
      .trim()
      .split("\n");
    persistedSeq = (JSON.parse(lines[0] ?? "{}") as UplinkEvent).seq ?? null;
    return new Response(JSON.stringify({ ok: true, task_id: null }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  const uplink = new Uplink(configFor(stateDir), fetchImpl);
  await uplink.post(heartbeat(uplink));
  assert.equal(persistedSeq, 1);
});
