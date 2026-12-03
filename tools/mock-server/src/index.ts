import { randomBytes } from "node:crypto";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import {
  DEMO_SCENARIOS,
  MOCK_HEARTBEAT,
  MOCK_INSTANCE_ID,
  TERMINAL_TASK_STATUSES,
  type DiagnosisCard,
  type EventType,
  type HeartbeatPayload,
  type RepairAction,
  type RepairScenario,
  type RepairTask,
  type Severity,
  type TaskStatus,
  type UplinkEvent,
} from "@clawops/contract";

type InstanceStatus = "online" | "warn" | "critical" | "offline";
type ChannelHealth = { name: string; ok: boolean };

interface InstanceRecord {
  instance_id: string;
  last_heartbeat_ts: number | null;
  status: Exclude<InstanceStatus, "offline">;
  channels: ChannelHealth[];
  created_ts: number;
}

interface EventRecord {
  id: number;
  instance_id: string;
  type: EventType;
  severity: Severity;
  payload: Record<string, unknown>;
  ts: number;
}

type AuditKind =
  | "detect"
  | "diagnose"
  | "confirm"
  | "reject"
  | "execute"
  | "result"
  | "ai_usage";

interface AuditRecord {
  id: number;
  instance_id: string;
  task_id: string | null;
  kind: AuditKind;
  summary: string;
  detail_json: unknown;
  ts: number;
}

interface TaskRecord extends RepairTask {
  dispatched: boolean;
}

const nowSec = () => Math.floor(Date.now() / 1000);
const newTaskId = () => `t-${randomBytes(4).toString("hex")}`;

const instances = new Map<string, InstanceRecord>();
const events: EventRecord[] = [];
const tasks: TaskRecord[] = [];
const audits: AuditRecord[] = [];
let nextEventId = 1;
let nextAuditId = 1;

function seed(): void {
  const now = nowSec();
  instances.set(MOCK_INSTANCE_ID, {
    instance_id: MOCK_INSTANCE_ID,
    last_heartbeat_ts: now,
    status: "online",
    channels: [{ name: "飞书", ok: true }],
    created_ts: now - 3600,
  });
  events.push({
    id: nextEventId++,
    instance_id: MOCK_HEARTBEAT.instance_id,
    type: "heartbeat",
    severity: MOCK_HEARTBEAT.severity,
    payload: {
      channels: MOCK_HEARTBEAT.channels,
      active_sessions: MOCK_HEARTBEAT.active_sessions,
      gateway_ok: MOCK_HEARTBEAT.gateway_ok,
    },
    ts: now,
  });
}

function addAudit(
  instanceId: string,
  taskId: string | null,
  kind: AuditKind,
  summary: string,
  detail: unknown = null,
): void {
  audits.push({
    id: nextAuditId++,
    instance_id: instanceId,
    task_id: taskId,
    kind,
    summary,
    detail_json: detail,
    ts: nowSec(),
  });
}

function ensureInstance(instanceId: string): InstanceRecord {
  let instance = instances.get(instanceId);
  if (!instance) {
    instance = {
      instance_id: instanceId,
      last_heartbeat_ts: null,
      status: "online",
      channels: [],
      created_ts: nowSec(),
    };
    instances.set(instanceId, instance);
  }
  return instance;
}

function effectiveStatus(instance: InstanceRecord): InstanceStatus {
  if (
    instance.last_heartbeat_ts === null ||
    nowSec() - instance.last_heartbeat_ts > 30
  ) {
    return "offline";
  }
  return instance.status;
}

function stageForEvent(type: EventType): "warn" | "critical" | null {
  switch (type) {
    case "channel_error":
    case "tool_loop":
      return "warn";
    case "startup_failure":
    case "subagent_stuck":
      return "critical";
    default:
      return null;
  }
}

function activeTaskForScenario(
  instanceId: string,
  scenario: RepairScenario,
): TaskRecord | undefined {
  return tasks.find(
    (task) =>
      task.instance_id === instanceId &&
      task.scenario === scenario &&
      !TERMINAL_TASK_STATUSES.includes(task.status),
  );
}

function detectFault(event: UplinkEvent): {
  scenario: RepairScenario;
  action: RepairAction;
  actionParams: Record<string, unknown>;
} | null {
  const payload = event.payload;

  if (event.type === "channel_error") {
    return {
      scenario: "channel",
      action: "reconnect_channel",
      actionParams: { channel: String(payload.channel ?? "未知渠道") },
    };
  }

  if (event.type === "startup_failure") {
    return {
      scenario: "config",
      action: "rollback_config",
      actionParams: {},
    };
  }

  if (
    event.type === "tool_loop" &&
    Number(payload.fail_count) >= 5 &&
    Number(payload.window_sec) <= 120
  ) {
    return {
      scenario: "skill_loop",
      action: "disable_skill",
      actionParams: { skill: String(payload.skill ?? "未知技能") },
    };
  }

  if (
    event.type === "subagent_stuck" &&
    Number(payload.spawned_sec_ago) >= 300 &&
    Number(payload.tokens_since_spawn) > 0
  ) {
    return {
      scenario: "subagent",
      action: "kill_subagent",
      actionParams: {
        subagent_id: String(payload.subagent_id ?? "未知子任务"),
      },
    };
  }

  return null;
}

function createDetectedTask(
  event: UplinkEvent,
  detection: NonNullable<ReturnType<typeof detectFault>>,
): TaskRecord | null {
  if (activeTaskForScenario(event.instance_id, detection.scenario)) {
    return null;
  }

  const ts = nowSec();
  const task: TaskRecord = {
    task_id: newTaskId(),
    instance_id: event.instance_id,
    scenario: detection.scenario,
    status: "detected",
    created_ts: ts,
    updated_ts: ts,
    dispatched: false,
  };
  tasks.push(task);
  addAudit(
    task.instance_id,
    task.task_id,
    "detect",
    "检测到异常，已创建修复任务",
    {
      scenario: task.scenario,
      action: detection.action,
      action_params: detection.actionParams,
      trigger: event.type,
    },
  );
  task.status = "diagnosing";
  task.updated_ts = nowSec();
  return task;
}

function readCard(value: unknown): DiagnosisCard | null {
  if (!value || typeof value !== "object") return null;
  const card = value as Partial<DiagnosisCard>;
  const risks = ["low", "medium", "high"];
  const actions: RepairAction[] = [
    "reconnect_channel",
    "rollback_config",
    "disable_skill",
    "kill_subagent",
  ];
  if (
    typeof card.title !== "string" ||
    typeof card.reason !== "string" ||
    typeof card.impact !== "string" ||
    typeof card.suggestion !== "string" ||
    !card.risk ||
    !risks.includes(card.risk) ||
    !card.action ||
    !actions.includes(card.action) ||
    !card.action_params ||
    typeof card.action_params !== "object"
  ) {
    return null;
  }
  return card as DiagnosisCard;
}

function applyDiagnosis(event: UplinkEvent): void {
  const taskId = String(event.payload.task_id ?? "");
  const task = tasks.find((entry) => entry.task_id === taskId);
  if (!task || task.status !== "diagnosing") return;

  const card = readCard(event.payload.card);
  if (!card) return;
  const engine = event.payload.engine === "ai" ? "ai" : "template";
  task.card = card;
  task.status = "pending_confirm";
  task.updated_ts = nowSec();
  addAudit(
    task.instance_id,
    task.task_id,
    "diagnose",
    engine === "ai"
      ? `AI 已完成诊断：${card.title}`
      : `已使用模板诊断：${card.title}`,
    { engine, card },
  );
}

function applyRepairResult(event: UplinkEvent): void {
  const taskId = String(event.payload.task_id ?? "");
  const task = tasks.find((entry) => entry.task_id === taskId);
  if (!task || task.status !== "executing") return;

  const ok = event.payload.ok === true;
  const detail = String(event.payload.detail ?? "");
  task.status = ok ? "succeeded" : "failed";
  task.result_detail = detail;
  task.updated_ts = nowSec();
  addAudit(
    task.instance_id,
    task.task_id,
    "result",
    ok ? `修复成功：${detail}` : `修复失败：${detail}`,
    { action: event.payload.action, ok, detail },
  );

  const instance = ensureInstance(task.instance_id);
  instance.last_heartbeat_ts = nowSec();
  if (ok) {
    instance.status = "online";
    if (task.scenario === "channel") {
      instance.channels = instance.channels.map((channel) => ({
        ...channel,
        ok: true,
      }));
    }
  }
}

function applyUsage(event: UplinkEvent): void {
  const model = String(event.payload.model ?? "unknown");
  const inputTokens = Number(event.payload.input_tokens ?? 0);
  const outputTokens = Number(event.payload.output_tokens ?? 0);
  const cost = Number(event.payload.estimated_cost_usd ?? 0);
  addAudit(
    event.instance_id,
    null,
    "ai_usage",
    `模型 ${model} 使用 ${inputTokens + outputTokens} tokens，估算 $${cost.toFixed(4)}`,
    event.payload,
  );
}

function applyHeartbeat(event: UplinkEvent): void {
  const instance = ensureInstance(event.instance_id);
  const payload = event.payload as unknown as Partial<HeartbeatPayload>;
  instance.last_heartbeat_ts = nowSec();
  instance.channels = Array.isArray(payload.channels)
    ? payload.channels
        .filter(
          (channel): channel is ChannelHealth =>
            Boolean(channel) &&
            typeof channel.name === "string" &&
            typeof channel.ok === "boolean",
        )
        .map((channel) => ({ name: channel.name, ok: channel.ok }))
    : instance.channels;
  if (payload.gateway_ok === false) {
    instance.status = "critical";
  } else if (instance.channels.some((channel) => !channel.ok)) {
    instance.status = "warn";
  } else {
    instance.status = "online";
  }
}

function ingestEvent(event: UplinkEvent): TaskRecord | null {
  const instance = ensureInstance(event.instance_id);
  if (event.type !== "heartbeat") {
    instance.last_heartbeat_ts = nowSec();
  }

  events.push({
    id: nextEventId++,
    instance_id: event.instance_id,
    type: event.type,
    severity: event.severity,
    payload: event.payload,
    ts: event.ts,
  });

  if (event.type === "heartbeat") {
    applyHeartbeat(event);
    return null;
  }

  if (event.type === "diag_result") {
    applyDiagnosis(event);
    return null;
  }

  if (event.type === "repair_result") {
    applyRepairResult(event);
    return null;
  }

  if (event.type === "usage") {
    applyUsage(event);
    return null;
  }

  const stage = stageForEvent(event.type);
  if (stage) instance.status = stage;
  if (event.type === "channel_error") {
    const channel = String(event.payload.channel ?? "");
    instance.channels = instance.channels.map((entry) =>
      entry.name === channel ? { ...entry, ok: false } : entry,
    );
  }

  const detection = detectFault(event);
  if (!detection) return null;
  return createDetectedTask(event, detection);
}

const VALID_EVENT_TYPES = new Set<EventType>([
  "heartbeat",
  "channel_error",
  "startup_failure",
  "tool_loop",
  "subagent_stuck",
  "diag_result",
  "repair_result",
  "usage",
]);
const VALID_SEVERITIES = new Set<Severity>(["info", "warn", "critical"]);
const VALID_STATUSES = new Set<TaskStatus>([
  "detected",
  "diagnosing",
  "pending_confirm",
  "confirmed",
  "executing",
  "succeeded",
  "failed",
  "cancelled",
]);

function isUplinkEvent(value: unknown): value is UplinkEvent {
  if (!value || typeof value !== "object") return false;
  const event = value as Partial<UplinkEvent>;
  return (
    typeof event.instance_id === "string" &&
    event.instance_id.length > 0 &&
    typeof event.type === "string" &&
    VALID_EVENT_TYPES.has(event.type as EventType) &&
    typeof event.ts === "number" &&
    Number.isFinite(event.ts) &&
    typeof event.severity === "string" &&
    VALID_SEVERITIES.has(event.severity as Severity) &&
    Boolean(event.payload) &&
    typeof event.payload === "object" &&
    !Array.isArray(event.payload)
  );
}

function publicTask(task: TaskRecord): RepairTask {
  const result: RepairTask = {
    task_id: task.task_id,
    instance_id: task.instance_id,
    scenario: task.scenario,
    status: task.status,
    created_ts: task.created_ts,
    updated_ts: task.updated_ts,
  };
  if (task.card) result.card = task.card;
  if (task.result_detail !== undefined) result.result_detail = task.result_detail;
  return result;
}

function taskAudits(taskId: string): AuditRecord[] {
  return audits
    .filter((audit) => audit.task_id === taskId)
    .sort((left, right) => right.id - left.id);
}

function boundedLimit(raw: string | undefined, fallback: number): number {
  const value = Number(raw ?? fallback);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.trunc(value), 1), 500);
}

function scheduleDemo(taskId: string, scenarioId: keyof typeof DEMO_SCENARIOS): void {
  const definition = DEMO_SCENARIOS[scenarioId];

  setTimeout(() => {
    const task = tasks.find((entry) => entry.task_id === taskId);
    if (!task || task.status !== "diagnosing") return;

    ingestEvent({
      instance_id: task.instance_id,
      type: "diag_result",
      ts: nowSec(),
      severity: "info",
      payload: {
        task_id: task.task_id,
        card: definition.card,
        engine: "template",
      },
    });

    const watcher = setInterval(() => {
      const current = tasks.find((entry) => entry.task_id === taskId);
      if (!current) {
        clearInterval(watcher);
        return;
      }
      if (
        current.status === "cancelled" ||
        TERMINAL_TASK_STATUSES.includes(current.status)
      ) {
        clearInterval(watcher);
        return;
      }
      if (current.status !== "executing") return;

      clearInterval(watcher);
      setTimeout(() => {
        const executingTask = tasks.find((entry) => entry.task_id === taskId);
        if (!executingTask || executingTask.status !== "executing") return;
        ingestEvent({
          instance_id: executingTask.instance_id,
          type: "repair_result",
          ts: nowSec(),
          severity: "info",
          payload: {
            task_id: executingTask.task_id,
            action: definition.action,
            ok: true,
            detail: definition.repairDetail,
          },
        });
      }, 3000);
    }, 200);
  }, 2000);
}

seed();

const app = new Hono();
app.use("*", cors());

app.post("/api/events", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON body" }, 400);
  }
  if (!isUplinkEvent(body)) {
    return c.json({ error: "invalid uplink event" }, 400);
  }
  const task = ingestEvent(body);
  return c.json({ ok: true, task_id: task?.task_id ?? null });
});

app.get("/api/instances", (c) => {
  const result = [...instances.values()].map((instance) => ({
    instance_id: instance.instance_id,
    status: effectiveStatus(instance),
    last_heartbeat_ts: instance.last_heartbeat_ts,
    channels: instance.channels,
    pending_tasks: tasks.filter(
      (task) =>
        task.instance_id === instance.instance_id &&
        (task.status === "pending_confirm" ||
          task.status === "confirmed" ||
          task.status === "executing"),
    ).length,
  }));
  return c.json(result);
});

app.get("/api/instances/:id/events", (c) => {
  const instanceId = c.req.param("id");
  if (!instances.has(instanceId)) {
    return c.json({ error: "instance not found" }, 404);
  }
  const limit = boundedLimit(c.req.query("limit"), 50);
  return c.json(
    events
      .filter((event) => event.instance_id === instanceId)
      .sort((left, right) => right.id - left.id)
      .slice(0, limit),
  );
});

app.get("/api/tasks", (c) => {
  const status = c.req.query("status");
  if (status && !VALID_STATUSES.has(status as TaskStatus)) {
    return c.json({ error: "invalid task status" }, 400);
  }
  return c.json(
    tasks
      .filter((task) => !status || task.status === status)
      .sort((left, right) => right.created_ts - left.created_ts)
      .map(publicTask),
  );
});

app.get("/api/tasks/:id", (c) => {
  const task = tasks.find((entry) => entry.task_id === c.req.param("id"));
  if (!task) return c.json({ error: "task not found" }, 404);
  return c.json({ ...publicTask(task), audits: taskAudits(task.task_id) });
});

app.post("/api/tasks/:id/confirm", (c) => {
  const task = tasks.find((entry) => entry.task_id === c.req.param("id"));
  if (!task) return c.json({ error: "task not found" }, 404);
  if (task.status !== "pending_confirm") {
    return c.json({ error: "task is not pending confirmation" }, 409);
  }
  task.status = "confirmed";
  task.updated_ts = nowSec();
  addAudit(
    task.instance_id,
    task.task_id,
    "confirm",
    "用户确认了修复方案",
    { action: task.card?.action ?? null },
  );
  task.status = "executing";
  task.updated_ts = nowSec();
  return c.json(publicTask(task));
});

app.post("/api/tasks/:id/reject", (c) => {
  const task = tasks.find((entry) => entry.task_id === c.req.param("id"));
  if (!task) return c.json({ error: "task not found" }, 404);
  if (task.status !== "pending_confirm") {
    return c.json({ error: "task is not pending confirmation" }, 409);
  }
  task.status = "cancelled";
  task.updated_ts = nowSec();
  addAudit(task.instance_id, task.task_id, "reject", "用户暂不处理该修复", {
    action: task.card?.action ?? null,
  });
  return c.json(publicTask(task));
});

app.get("/api/audit", (c) => {
  const instanceId = c.req.query("instance_id");
  const limit = boundedLimit(c.req.query("limit"), 100);
  return c.json(
    audits
      .filter((audit) => !instanceId || audit.instance_id === instanceId)
      .sort((left, right) => right.id - left.id)
      .slice(0, limit),
  );
});

app.get("/api/commands/pending", (c) => {
  const instanceId = c.req.query("instance_id");
  if (!instanceId) {
    return c.json({ error: "instance_id is required" }, 400);
  }
  const task = tasks
    .filter(
      (entry) =>
        entry.instance_id === instanceId &&
        entry.status === "executing" &&
        !entry.dispatched,
    )
    .sort((left, right) => left.created_ts - right.created_ts)[0];
  if (!task?.card) return c.json(null);

  task.dispatched = true;
  addAudit(
    task.instance_id,
    task.task_id,
    "execute",
    `插件已取走修复指令：${task.card.action}`,
    { action: task.card.action, params: task.card.action_params },
  );
  return c.json({
    task_id: task.task_id,
    action: task.card.action,
    params: task.card.action_params,
  });
});

app.post("/demo/play", (c) => {
  const scenarioId = c.req.query("scenario") as
    | keyof typeof DEMO_SCENARIOS
    | undefined;
  if (!scenarioId || !(scenarioId in DEMO_SCENARIOS)) {
    return c.json({ error: "scenario must be 1, 2, 3 or 4" }, 400);
  }
  const definition = DEMO_SCENARIOS[scenarioId];
  const task = ingestEvent({
    ...definition.event,
    ts: nowSec(),
  });
  if (!task) {
    return c.json({ error: "scenario already has an active task" }, 409);
  }
  scheduleDemo(task.task_id, scenarioId);
  return c.json({
    ok: true,
    scenario: Number(scenarioId),
    task_id: task.task_id,
  });
});

setInterval(() => {
  const instance = instances.get(MOCK_INSTANCE_ID);
  if (instance && effectiveStatus(instance) !== "offline") {
    instance.last_heartbeat_ts = nowSec();
  }
}, 10_000).unref();

setInterval(() => {
  const cutoff = nowSec() - 30 * 60;
  for (const task of tasks) {
    if (task.status === "pending_confirm" && task.created_ts <= cutoff) {
      task.status = "cancelled";
      task.updated_ts = nowSec();
      addAudit(
        task.instance_id,
        task.task_id,
        "reject",
        "任务超过 30 分钟未确认，已自动取消",
      );
    }
  }
}, 10_000).unref();

const port = Number(process.env.PORT ?? 4200);
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`ClawOps mock server listening on http://127.0.0.1:${info.port}`);
});
