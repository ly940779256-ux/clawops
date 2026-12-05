import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import {
  fingerprintFor,
  type UplinkEvent,
} from "@clawops/contract";
import { migrate } from "./migrate.ts";
import { CloudStore } from "./store.ts";

function fixture() {
  const db = new Database(":memory:");
  migrate(db);
  let now = 1_000;
  const store = new CloudStore(db, {
    now: () => now,
    diagnoseLeaseSec: 10,
    repairLeaseSec: 10,
    maxCommandAttempts: 2,
  });
  return {
    db,
    store,
    advance: (seconds: number) => {
      now += seconds;
    },
  };
}

let sequence = 0;

function base(instanceId: string): {
  instance_id: string;
  boot_id: string;
  seq: number;
  ts: number;
  severity: "info";
  source: "sidecar";
} {
  sequence += 1;
  return {
    instance_id: instanceId,
    boot_id: "boot-1",
    seq: sequence,
    ts: 1_000,
    severity: "info",
    source: "sidecar",
  };
}

function heartbeat(
  instanceId: string,
  channels: { name: string; ok: boolean }[] = [{ name: "飞书", ok: true }],
): UplinkEvent {
  return {
    ...base(instanceId),
    type: "heartbeat",
    payload: {
      gateway_ok: true,
      plugin_connected: true,
      channels,
      active_sessions: 0,
      sidecar: {
        pid: 1,
        version: "test",
        uptime_sec: 1,
        restarts: 0,
        outbox_depth: 0,
        last_fault_ts: null,
      },
    },
  };
}

function channelFault(instanceId: string, subject = "feishu"): UplinkEvent {
  return {
    ...base(instanceId),
    type: "fault",
    severity: "warn",
    signature: {
      fingerprint: fingerprintFor("channel", subject, "token expired"),
      kind: "channel",
      subject,
      detail: "token expired",
    },
    payload: {
      evidence: ["HTTP 401"],
      occurrences: 1,
      window_sec: 60,
      attributes: { channel: "飞书" },
    },
  };
}

function diagnosis(instanceId: string, taskId: string): UplinkEvent {
  return {
    ...base(instanceId),
    type: "diag_result",
    payload: {
      task_id: taskId,
      card: {
        title: "飞书渠道掉线",
        reason: "token 过期",
        impact: "收不到消息",
        suggestion: "重新授权",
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

function repair(instanceId: string, taskId: string): UplinkEvent {
  return {
    ...base(instanceId),
    type: "repair_result",
    payload: {
      task_id: taskId,
      action: "reconnect_channel",
      ok: true,
      detail: "reconnected",
      verification: {
        ok: true,
        checks: [{ name: "gateway", ok: true }],
        gateway_ok: true,
        elapsed_ms: 1,
      },
      elapsed_ms: 1,
    },
  };
}

function createDiagnosedTask(store: CloudStore, instanceId: string): string {
  const created = store.ingestEvent(channelFault(instanceId));
  assert.equal(created.ok, true);
  const taskId = (created.body as { task_id: string }).task_id;
  assert.ok(taskId);
  assert.equal(store.ingestEvent(diagnosis(instanceId, taskId)).ok, true);
  return taskId;
}

test("heartbeat cannot clear an active fault", () => {
  const { store } = fixture();
  store.ingestEvent(heartbeat("i-1"));
  const created = store.ingestEvent(channelFault("i-1"));
  assert.ok((created.body as { task_id: string }).task_id);
  assert.equal((store.listInstances()[0] as any).channels[0].ok, false);
  store.ingestEvent(heartbeat("i-1", []));
  const instance = store.listInstances()[0] as { status: string; channels: any[] };
  assert.equal(instance.status, "warn");
  assert.equal(instance.channels[0].ok, false);
});

test("command lifecycle is stable and instance-bound", () => {
  const { store, advance } = fixture();
  const created = store.ingestEvent(channelFault("i-2"));
  const taskId = (created.body as { task_id: string }).task_id;
  assert.ok(taskId);
  const first = store.pendingCommand("i-2").body as any;
  const again = store.pendingCommand("i-2").body as any;
  assert.equal(first.command_id, again.command_id);
  assert.equal(first.kind, "diagnose");

  assert.equal(
    store.ack("other", taskId, first.command_id).status,
    400,
  );
  assert.equal(store.ack("i-2", taskId, first.command_id).ok, true);
  assert.equal(store.ack("i-2", taskId, first.command_id).status, 409);
  assert.equal(store.pendingCommand("i-2").body, null);

  advance(11);
  const redrive = store.pendingCommand("i-2").body as any;
  assert.equal(redrive.command_id, first.command_id);
  advance(11);
  assert.equal(store.pendingCommand("i-2").body, null);
  const task = store.taskDetail(taskId) as any;
  assert.equal(task.status, "failed");
  assert.ok(task.audits.some((audit: any) => audit.kind === "redrive"));
});

test("repair result stores a case and rule distillation uses the instance", () => {
  const { store } = fixture();
  const instanceId = "i-3";
  store.ingestEvent(heartbeat(instanceId));
  for (let index = 0; index < 5; index += 1) {
    const taskId = createDiagnosedTask(store, instanceId);
    assert.equal(store.confirm(taskId).ok, true);
    assert.equal(store.ingestEvent(repair(instanceId, taskId)).ok, true);
  }
  const stats = store.stats() as any;
  assert.equal(stats.cases_total, 5);
  assert.equal(stats.rules.active, 1);

  const rules = store.listRules("active") as any[];
  assert.equal(rules.length, 1);
  const audits = store.listAudit(instanceId, 100) as any[];
  assert.ok(audits.some((audit) => audit.kind === "rule"));
  assert.ok(
    audits
      .filter((audit) => audit.kind === "rule")
      .every((audit) => audit.instance_id === instanceId),
  );
});

test("ownership and expired confirmations are enforced", () => {
  const { store, advance } = fixture();
  const taskId = createDiagnosedTask(store, "i-4");
  assert.equal(store.ownershipError(diagnosis("other", taskId)), "event instance does not own this task");
  advance(31 * 60);
  assert.equal(store.expirePending(), 1);
  const task = store.taskDetail(taskId) as any;
  assert.equal(task.status, "cancelled");
});

test("similar derives fault kind from fingerprint prefix when no case exists", () => {
  const { store, db } = fixture();
  db.prepare(
    `INSERT INTO rules (rule_id, kind, fingerprint, action, stage, sample_size, success_rate, created_ts, promoted_ts, note)
     VALUES ('generic-down', 'gateway_down', NULL, 'rollback_config', 'active', 0, NULL, 1, 1, 'manual')`,
  ).run();
  const result = store.similar("gateway_down:gateway:process-exit", 5) as any;
  assert.equal(result.coach.sample_size, 0);
  assert.equal(result.rule.rule_id, "generic-down");
});

test("similar shares case outcome without instance or task identity", () => {
  const { store, db } = fixture();
  db.prepare(
    "INSERT INTO instances (instance_id, created_ts) VALUES (?, ?)",
  ).run("claw-secret-instance", 1);
  db.prepare(
    `INSERT INTO cases
       (case_id, instance_id, task_id, fingerprint, signature_json, card_title, action,
        action_params_json, engine, outcome, verification_ok, elapsed_ms, created_ts)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    "case-1",
    "claw-secret-instance",
    "t-secret-task",
    "channel:feishu:token-expired",
    JSON.stringify({
      fingerprint: "channel:feishu:token-expired",
      kind: "channel",
      subject: "feishu",
      detail: "token expired",
    }),
    "你的飞书渠道掉线了",
    "reconnect_channel",
    JSON.stringify({ channel: "feishu" }),
    "template",
    "succeeded",
    1,
    1_200,
    2_000,
  );
  const result = store.similar("channel:feishu:token-expired", 5) as any;
  assert.equal(result.cases.length, 1);
  assert.equal(result.cases[0].case_id, "case-1");
  assert.equal("instance_id" in result.cases[0], false);
  assert.equal("task_id" in result.cases[0], false);
  assert.equal(result.cases[0].card_title, "你的飞书渠道掉线了");
});

test("event sequence is deduplicated per boot", () => {
  const { store } = fixture();
  const event = heartbeat("i-5");
  assert.equal(store.ingestEvent(event).ok, true);
  const duplicate = store.ingestEvent(event) as any;
  assert.equal(duplicate.body.duplicate, true);
  const nextBoot = { ...heartbeat("i-5"), boot_id: "boot-2", seq: 1 } as UplinkEvent;
  assert.equal(store.ingestEvent(nextBoot).ok, true);
});


test("notification-only faults stay active until recovery and never create repairs or cases", () => {
  const { store } = fixture();
  const instanceId = "i-notify";
  store.ingestEvent(heartbeat(instanceId));
  const fingerprint = fingerprintFor("resource", "state-volume", "disk pressure");
  const created = store.ingestEvent({
    ...base(instanceId),
    type: "fault",
    severity: "critical",
    signature: {
      fingerprint,
      kind: "resource",
      subject: "state-volume",
      detail: "disk free space is below the configured threshold",
    },
    payload: {
      evidence: ["free=512MiB"],
      occurrences: 2,
      window_sec: 60,
      attributes: { free_bytes: 512 * 1024 * 1024 },
    },
  } as UplinkEvent);
  const taskId = (created.body as { task_id: string }).task_id;
  assert.ok(taskId);
  assert.equal((store.pendingCommand(instanceId).body as any).kind, "diagnose");

  const diagnosed = store.ingestEvent({
    ...base(instanceId),
    type: "diag_result",
    payload: {
      task_id: taskId,
      card: {
        title: "磁盘空间不足",
        reason: "剩余空间低于阈值",
        impact: "Gateway 可能无法写入状态",
        suggestion: "确认后清理或扩容",
        risk: "high",
        action: "notify_only",
        action_params: {},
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
  } as UplinkEvent);
  assert.equal(diagnosed.ok, true);
  assert.equal((store.taskDetail(taskId) as any).status, "notified");
  assert.equal(store.pendingCommand(instanceId).body, null);
  assert.equal(store.confirm(taskId).status, 409);
  store.ingestEvent(heartbeat(instanceId));
  assert.equal((store.listInstances()[0] as any).status, "critical");
  assert.equal((store.stats() as any).cases_total, 0);

  const duplicate = store.ingestEvent({
    ...base(instanceId),
    type: "fault",
    severity: "critical",
    signature: {
      fingerprint,
      kind: "resource",
      subject: "state-volume",
      detail: "disk free space is below the configured threshold",
    },
    payload: {
      evidence: ["free=512MiB"],
      occurrences: 2,
      window_sec: 60,
      attributes: {},
    },
  } as UplinkEvent);
  assert.equal((duplicate.body as any).task_id, null);

  const recovered = store.ingestEvent({
    ...base(instanceId),
    type: "recovery",
    severity: "info",
    payload: {
      fingerprint,
      detail: "disk free space is above the recovery threshold",
      attributes: {},
    },
  } as UplinkEvent);
  assert.equal(recovered.ok, true);
  assert.equal((store.taskDetail(taskId) as any).status, "recovered");
  store.ingestEvent(heartbeat(instanceId));
  assert.equal((store.listInstances()[0] as any).status, "online");
  assert.equal((store.stats() as any).cases_total, 0);
});

test("a historical failed repair does not pin a healthy instance", () => {
  const { store, db } = fixture();
  const instanceId = "i-failed-history";
  store.ingestEvent(heartbeat(instanceId));
  db.prepare(
    "UPDATE instances SET status = 'critical' WHERE instance_id = ?",
  ).run(instanceId);
  db.prepare(
    `INSERT INTO tasks (task_id, instance_id, signature_json, status, created_ts, updated_ts)
     VALUES (?, ?, ?, 'failed', ?, ?)`,
  ).run(
    "t-failed-history",
    instanceId,
    JSON.stringify({
      fingerprint: "gateway_down:gateway:process-exit",
      kind: "gateway_down",
      subject: "gateway",
      detail: "gateway exited",
    }),
    1,
    1,
  );
  store.ingestEvent(heartbeat(instanceId));
  assert.equal((store.listInstances()[0] as any).status, "online");
});

test("recovery closes a task that is waiting for confirmation", () => {
  const { store, db } = fixture();
  const instanceId = "i-recovery-pending";
  store.ingestEvent(heartbeat(instanceId));
  db.prepare(
    `INSERT INTO tasks (task_id, instance_id, fingerprint, signature_json, status, created_ts, updated_ts)
     VALUES (?, ?, ?, ?, 'pending_confirm', ?, ?)`,
  ).run(
    "t-pending-recovery",
    instanceId,
    "gateway_down:gateway:process-exit",
    JSON.stringify({
      fingerprint: "gateway_down:gateway:process-exit",
      kind: "gateway_down",
      subject: "gateway",
      detail: "gateway exited",
    }),
    1,
    1,
  );
  store.ingestEvent({
    ...base(instanceId),
    type: "recovery",
    severity: "info",
    payload: {
      fingerprint: "gateway_down:gateway:process-exit",
      detail: "gateway is back",
      attributes: {},
    },
  } as UplinkEvent);
  assert.equal(
    (store.taskDetail("t-pending-recovery") as any).status,
    "recovered",
  );
});
