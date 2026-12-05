import assert from "node:assert/strict";
import test from "node:test";
import { translate } from "./i18n.tsx";
import {
  actionLabel,
  auditKindLabel,
  buildOnboardScript,
  countOnlineInstances,
  formatPercent,
  formatTime,
  kindLabel,
  localizeDiagnosisCard,
  normalizeInstance,
  normalizeRule,
  normalizeStats,
  normalizeTask,
  normalizeTaskDetail,
  taskStatusMessage,
  type InstanceView,
} from "./lib.ts";

function instance(overrides: Partial<InstanceView> = {}): InstanceView {
  return {
    instance_id: "i-1",
    display_name: "Test instance",
    created_ts: 1,
    status: "online",
    last_heartbeat_ts: 100,
    channels: [],
    sidecar: null,
    pending_tasks: 0,
    ...overrides,
  };
}

test("English localization covers status, labels, and interpolation", () => {
  assert.equal(translate("en", "你好", "Hello"), "Hello");
  assert.equal(translate("en", "{n} 个", "{n} items", { n: 3 }), "3 items");
  assert.equal(translate("zh", "{n} 个", "{n} items", { n: 3 }), "3 个");
  assert.equal(kindLabel("channel", "en"), "Channel offline");
  assert.equal(actionLabel("rollback_config", "en"), "Roll back config and restart");
  assert.equal(auditKindLabel("confirm", "en"), "Approval");
  assert.equal(taskStatusMessage("executing", undefined, "en")?.title, "Repair in progress");
  assert.equal(taskStatusMessage("failed", undefined, "en")?.title, "Repair failed");
  assert.match(taskStatusMessage("succeeded", false, "en")?.title ?? "", /self-check failed/);

  const localized = localizeDiagnosisCard(
    {
      title: "你的飞书渠道掉线了",
      reason: "授权 token 过期",
      impact: "飞书消息无法收发",
      suggestion: "重新授权即可恢复",
      risk: "medium",
      action: "reconnect_channel",
      action_params: { channel: "feishu" },
    },
    "channel",
    "feishu",
    "en",
  );
  assert.equal(localized.title, "Channel issue: feishu");
  assert.match(localized.reason, /credentials are invalid/);
});

test("formatPercent handles null and rounds", () => {
  assert.equal(formatPercent(0.955), "95.5%");
  assert.equal(formatPercent(1 / 3), "33.3%");
  assert.equal(formatPercent(null), "—");
  assert.equal(formatPercent(undefined), "—");
  assert.equal(formatPercent(Number.NaN), "—");
});

test("formatTime rejects missing timestamps", () => {
  assert.equal(formatTime(null), "—");
  assert.equal(formatTime(undefined), "—");
  assert.equal(formatTime(0), "—");
  assert.notEqual(formatTime(1_700_000_000), "—");
});

test("normalizeInstance tolerates malformed collections", () => {
  const view = normalizeInstance({
    instance_id: "i-1",
    status: "degraded",
    last_heartbeat_ts: "soon",
    channels: "not-an-array",
    sidecar: null,
    pending_tasks: "3",
  });
  assert.equal(view.status, "unknown");
  assert.equal(view.last_heartbeat_ts, null);
  assert.deepEqual(view.channels, []);
  assert.equal(view.sidecar, null);
  assert.equal(view.pending_tasks, 0);
});

test("normalizeInstance normalizes channels and partial sidecar", () => {
  const view = normalizeInstance({
    instance_id: "i-2",
    status: "warn",
    last_heartbeat_ts: 42,
    channels: [{ name: "telegram", ok: true }, null],
    sidecar: { version: 7, restarts: 2, gateway_ok: true },
    pending_tasks: 1,
  });
  assert.equal(view.status, "warn");
  assert.deepEqual(view.channels, [
    { name: "telegram", ok: true },
    { name: "未知渠道", ok: false },
  ]);
  assert.equal(view.sidecar?.version, "—");
  assert.equal(view.sidecar?.restarts, 2);
  assert.equal(view.sidecar?.gateway_ok, true);
  assert.equal(view.sidecar?.plugin_connected, false);
  assert.equal(view.pending_tasks, 1);
});

test("normalizeStats fills missing counters", () => {
  const stats = normalizeStats({ cases_total: 3, success_rate: 2 });
  assert.equal(stats.cases_total, 3);
  assert.equal(stats.success_rate, null);
  assert.deepEqual(stats.rules, {
    active: 0,
    draft: 0,
    shadow: 0,
    retired: 0,
  });
  assert.equal(stats.tasks_total, 0);
});

test("normalizeTask drops invalid cards and keeps valid status", () => {
  const task = normalizeTask({
    task_id: "t-1",
    instance_id: "i-1",
    status: "pending_confirm",
    signature: { fingerprint: "fp", kind: "channel", subject: "s", detail: "d" },
    created_ts: 1,
    updated_ts: 2,
    card: { title: "only a title" },
  });
  assert.equal(task.status, "pending_confirm");
  assert.equal(task.card, undefined);
  assert.equal(task.signature.kind, "channel");
});

test("normalizeTaskDetail fills audits, cases and coach", () => {
  const detail = normalizeTaskDetail(
    {
      task_id: "t-2",
      instance_id: "i-1",
      status: "executing",
      signature: { fingerprint: "fp", kind: "config", subject: "s", detail: "d" },
      created_ts: 1,
      updated_ts: 2,
      audits: [null, { id: 9, kind: "confirm", summary: "ok", ts: 3 }],
    },
    "fallback",
  );
  assert.equal(detail.task_id, "t-2");
  assert.equal(detail.status, "executing");
  assert.equal(detail.audits.length, 2);
  assert.equal(detail.audits[1]?.id, 9);
  assert.equal(detail.audits[1]?.kind, "confirm");
  assert.deepEqual(detail.cases, []);
  assert.equal(detail.coach.sample_size, 0);
  assert.equal(detail.coach.success_rate, null);
  assert.equal(detail.coach.best_action, null);
});

test("normalizeTaskDetail falls back to the route id", () => {
  const detail = normalizeTaskDetail({ status: "failed" }, "t-route");
  assert.equal(detail.task_id, "t-route");
  assert.equal(detail.status, "failed");
  assert.deepEqual(detail.audits, []);
});

test("normalizeRule maps invalid enums and rates safely", () => {
  const rule = normalizeRule({
    rule_id: "r-1",
    kind: "nope",
    action: "nope",
    stage: "nope",
    success_rate: 3,
  });
  assert.equal(rule.kind, "channel");
  assert.equal(rule.action, "reconnect_channel");
  assert.equal(rule.stage, "draft");
  assert.equal(rule.success_rate, null);
});

test("taskStatusMessage covers every confirmation lifecycle state", () => {
  assert.equal(taskStatusMessage("pending_confirm"), null);
  assert.equal(taskStatusMessage("detected")?.tone, "info");
  assert.equal(taskStatusMessage("diagnosing")?.tone, "info");
  assert.equal(taskStatusMessage("confirmed")?.tone, "info");
  assert.equal(taskStatusMessage("executing")?.tone, "info");
  assert.equal(taskStatusMessage("succeeded")?.tone, "success");
  assert.equal(taskStatusMessage("succeeded", false)?.tone, "danger");
  assert.match(taskStatusMessage("succeeded", false)?.title ?? "", /自检未通过/);
  assert.equal(taskStatusMessage("failed")?.tone, "danger");
  assert.equal(taskStatusMessage("cancelled")?.tone, "muted");
});

test("countOnlineInstances excludes offline and unknown", () => {
  assert.equal(
    countOnlineInstances([
      instance({ status: "online" }),
      instance({ status: "warn" }),
      instance({ status: "critical" }),
      instance({ status: "offline" }),
      instance({ status: "unknown" }),
    ]),
    3,
  );
});

test("auditKindLabel translates known kinds", () => {
  assert.equal(auditKindLabel("confirm"), "确认");
  assert.equal(auditKindLabel("custom_kind"), "custom_kind");
});

test("buildOnboardScript embeds instance credentials and self-deletes", () => {
  const script = buildOnboardScript({
    cloudUrl: "http://127.0.0.1:4100/",
    instanceId: "claw-abc123",
    instanceToken: "clw_test-token_123",
  });
  assert.match(script, /CLAWOPS_INSTANCE_ID='claw-abc123'/);
  assert.match(script, /CLAWOPS_INSTANCE_TOKEN='clw_test-token_123'/);
  assert.match(script, /irm 'http:\/\/127\.0\.0\.1:4100\/install\.ps1'/);
  assert.match(script, /del "%~f0"/);
  assert.ok(script.includes("\r\n"), "batch scripts need CRLF line endings");
});

test("buildOnboardScript rejects unsafe input", () => {
  assert.throws(() =>
    buildOnboardScript({
      cloudUrl: "ftp://example.com",
      instanceId: "claw-1",
      instanceToken: "clw_token_123",
    }),
  );
  assert.throws(() =>
    buildOnboardScript({
      cloudUrl: "http://127.0.0.1:4100",
      instanceId: "claw 1",
      instanceToken: "clw_token_123",
    }),
  );
  assert.throws(() =>
    buildOnboardScript({
      cloudUrl: "http://127.0.0.1:4100",
      instanceId: "claw-1",
      instanceToken: "bad token",
    }),
  );
});
