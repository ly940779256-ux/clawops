import assert from "node:assert/strict";
import test from "node:test";
import { DEMO_SCENARIOS, templateCard } from "@clawops/contract";

process.env.CLAWOPS_DIAGNOSE_LEASE_SEC = "1";
process.env.CLAWOPS_REPAIR_LEASE_SEC = "1";
process.env.CLAWOPS_MAX_COMMAND_ATTEMPTS = "2";

const { app } = await import("./index.ts");

type ApiBody = any;

async function api(
  path: string,
  init?: { method?: string; body?: unknown },
): Promise<{ status: number; body: ApiBody }> {
  const response = await app.request(path, {
    method: init?.method ?? "GET",
    headers: { "content-type": "application/json" },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

const post = (path: string, body?: unknown) =>
  api(path, { method: "POST", body });

const nowSec = () => Math.floor(Date.now() / 1000);

function envelope(instanceId: string, seq: number, type: string) {
  return {
    instance_id: instanceId,
    boot_id: "test-boot",
    seq,
    ts: nowSec(),
    severity: "info",
    source: "sidecar",
    type,
  };
}

function heartbeat(instanceId: string, seq: number, channels: unknown[] = []) {
  return {
    ...envelope(instanceId, seq, "heartbeat"),
    payload: {
      gateway_ok: true,
      plugin_connected: false,
      channels,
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

function fault(instanceId: string, seq = 2) {
  return {
    ...envelope(instanceId, seq, "fault"),
    severity: "warn",
    signature: {
      fingerprint: "channel:audit:expired",
      kind: "channel",
      subject: "audit",
      detail: "audit fault",
    },
    payload: {
      evidence: ["synthetic failure"],
      occurrences: 1,
      window_sec: 60,
      attributes: { channel: "飞书" },
    },
  };
}

function diagnosis(instanceId: string, seq: number, taskId: string) {
  return {
    ...envelope(instanceId, seq, "diag_result"),
    payload: {
      task_id: taskId,
      card: {
        title: "测试诊断",
        reason: "测试原因",
        impact: "测试影响",
        suggestion: "测试建议",
        risk: "low",
        action: "reconnect_channel",
        action_params: { channel: "飞书" },
      },
      engine: "template",
      evidence: {
        sample_size: 0,
        success_rate: null,
        case_ids: [],
        matched_rule_id: null,
        confidence: "low",
      },
      elapsed_ms: 1,
      model: null,
    },
  };
}

function repair(instanceId: string, seq: number, taskId: string) {
  return {
    ...envelope(instanceId, seq, "repair_result"),
    payload: {
      task_id: taskId,
      action: "reconnect_channel",
      ok: true,
      detail: "测试修复",
      verification: {
        ok: true,
        checks: [{ name: "synthetic", ok: true }],
        gateway_ok: true,
        elapsed_ms: 1,
      },
      elapsed_ms: 1,
    },
  };
}

async function createTask(instanceId: string): Promise<string> {
  const created = await post("/api/events", fault(instanceId));
  assert.equal(created.status, 200);
  return created.body.task_id;
}

async function instanceStatus(instanceId: string) {
  const instances = await api("/api/instances");
  return instances.body.find(
    (entry: { instance_id: string }) => entry.instance_id === instanceId,
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("heartbeat does not clear an active fault, and recovery clears it after repair", async () => {
  const id = "test-heartbeat";
  await post("/api/events", heartbeat(id, 1, [{ name: "飞书", ok: true }]));
  const taskId = await createTask(id);
  assert.equal((await instanceStatus(id)).status, "warn");

  await post("/api/events", heartbeat(id, 3, []));
  const unhealthy = await instanceStatus(id);
  assert.equal(unhealthy.status, "warn");
  assert.equal(unhealthy.channels[0].ok, false);

  await post("/api/events", diagnosis(id, 4, taskId));
  await post(`/api/tasks/${taskId}/confirm`);
  const repaired = await post("/api/events", repair(id, 5, taskId));
  assert.equal(repaired.status, 200);
  await post("/api/events", heartbeat(id, 6, []));
  assert.equal((await instanceStatus(id)).status, "online");
});

test("results cannot cross instances, and malformed results return 400", async () => {
  const id = "test-ownership";
  const taskId = await createTask(id);
  await post("/api/events", diagnosis(id, 3, taskId));
  await post(`/api/tasks/${taskId}/confirm`);

  const cross = await post("/api/events", repair("another-instance", 1, taskId));
  assert.equal(cross.status, 400);

  const malformed = await post("/api/events", {
    ...envelope(id, 4, "repair_result"),
    payload: { task_id: taskId, action: "reconnect_channel", ok: true },
  });
  assert.equal(malformed.status, 400);
  assert.equal((await api(`/api/tasks/${taskId}`)).body.status, "executing");

  const valid = await post("/api/events", repair(id, 5, taskId));
  assert.equal(valid.status, 200);
  const task = (await api(`/api/tasks/${taskId}`)).body;
  assert.equal(task.status, "succeeded");
  assert.equal(task.cases[0].engine, "template");
});

test("ack is instance-bound and a stale command cannot be acked", async () => {
  const id = "test-ack";
  const taskId = await createTask(id);
  const pending = await api(`/api/commands/pending?instance_id=${id}`);
  const command = pending.body;

  const wrongInstance = await post(`/api/commands/${taskId}/ack`, {
    instance_id: "another-instance",
    command_id: command.command_id,
  });
  assert.equal(wrongInstance.status, 400);

  const wrongCommand = await post(`/api/commands/${taskId}/ack`, {
    instance_id: id,
    command_id: "wrong-command",
  });
  assert.equal(wrongCommand.status, 409);

  const accepted = await post(`/api/commands/${taskId}/ack`, {
    instance_id: id,
    command_id: command.command_id,
  });
  assert.equal(accepted.status, 200);
  const duplicate = await post(`/api/commands/${taskId}/ack`, {
    instance_id: id,
    command_id: command.command_id,
  });
  assert.equal(duplicate.status, 409);
});

test("expired commands are redelivered and eventually fail the task", async () => {
  const id = "test-redrive";
  const taskId = await createTask(id);
  const first = (await api(`/api/commands/pending?instance_id=${id}`)).body;
  const repeated = (await api(`/api/commands/pending?instance_id=${id}`)).body;
  assert.equal(first.command_id, repeated.command_id);

  const ack = await post(`/api/commands/${taskId}/ack`, {
    instance_id: id,
    command_id: first.command_id,
  });
  assert.equal(ack.status, 200);
  assert.equal((await api(`/api/commands/pending?instance_id=${id}`)).body, null);

  await sleep(1100);
  const redriven = (await api(`/api/commands/pending?instance_id=${id}`)).body;
  assert.equal(redriven.command_id, first.command_id);
  assert.equal(redriven.kind, "diagnose");

  await sleep(1100);
  assert.equal((await api(`/api/commands/pending?instance_id=${id}`)).body, null);
  const task = (await api(`/api/tasks/${taskId}`)).body;
  assert.equal(task.status, "failed");
  assert.ok(task.audits.some((audit: { kind: string }) => audit.kind === "redrive"));
});

test("scenario 3 verification uses the sidecar skill config namespace", () => {
  const check = DEMO_SCENARIOS["3"].verification.find(
    (entry) => entry.name === "技能已禁用",
  );
  assert.equal(check?.detail, "skills.entries.daily-report.enabled=false");
});

test("scenario 5 reports a gateway_down fault with the rollback runbook", () => {
  const scenario = DEMO_SCENARIOS["5"];
  assert.equal(scenario.fault.signature.kind, "gateway_down");
  assert.equal(
    scenario.fault.signature.fingerprint,
    "gateway_down:gateway:process-exit",
  );
  assert.equal(scenario.fault.severity, "critical");
  assert.equal(templateCard(scenario.fault.signature).action, "rollback_config");
});

test("invalid usage data is rejected without reaching the usage handler", async () => {
  const id = "test-invalid-usage";
  const response = await post("/api/events", {
    ...envelope(id, 1, "usage"),
    payload: {
      model: "synthetic",
      input_tokens: 1,
      output_tokens: 1,
      estimated_cost_usd: "invalid",
    },
  });
  assert.equal(response.status, 400);
});
