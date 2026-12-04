import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import {
  RULE_STAGES,
  validateUplinkEvent,
  validateUplinkPayload,
  type CaseRecord,
  type RuleStage,
  type TaskStatus,
} from "@clawops/contract";
import { db } from "./db.ts";
import { CloudStore } from "./store.ts";

const store = new CloudStore(db);
const app = new Hono();

app.use(
  "*",
  cors({ origin: process.env.CLAWOPS_CORS_ORIGIN ?? "*" }),
);

function boundedLimit(raw: string | undefined, fallback: number): number {
  const value = Number(raw ?? fallback);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.trunc(value), 1), 500);
}

const TASK_STATUSES: readonly TaskStatus[] = [
  "detected",
  "diagnosing",
  "pending_confirm",
  "confirmed",
  "executing",
  "notified",
  "succeeded",
  "recovered",
  "failed",
  "cancelled",
];

function isTaskStatus(value: string): value is TaskStatus {
  return TASK_STATUSES.includes(value as TaskStatus);
}

app.get("/health", (c) => {
  db.prepare("SELECT 1").get();
  return c.json({ ok: true, status: "live" });
});

app.post("/api/events", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON body" }, 400);
  }
  const envelope = validateUplinkEvent(body);
  if (!envelope.ok) return c.json({ error: envelope.error }, 400);
  const payloadError = validateUplinkPayload(envelope.event);
  if (payloadError) return c.json({ error: payloadError }, 400);
  const ownershipError = store.ownershipError(envelope.event);
  if (ownershipError) return c.json({ error: ownershipError }, 400);

  const result = store.ingestEvent(envelope.event);
  if (!result.ok) return c.json({ error: result.error }, result.status as 400);
  return c.json({ ok: true, ...(result.body as Record<string, unknown>) });
});

app.get("/api/instances", (c) => c.json(store.listInstances()));

app.get("/api/instances/:id/events", (c) => {
  const events = store.listEvents(
    c.req.param("id"),
    boundedLimit(c.req.query("limit"), 50),
  );
  if (!events) return c.json({ error: "instance not found" }, 404);
  return c.json(events);
});

app.get("/api/tasks", (c) => {
  const status = c.req.query("status");
  if (status && !isTaskStatus(status)) {
    return c.json({ error: "invalid task status" }, 400);
  }
  return c.json(store.listTasks(status));
});

app.get("/api/tasks/:id", (c) => {
  const task = store.taskDetail(c.req.param("id"));
  if (!task) return c.json({ error: "task not found" }, 404);
  return c.json(task);
});

app.post("/api/tasks/:id/confirm", (c) => {
  const result = store.confirm(c.req.param("id"));
  if (!result.ok) return c.json({ error: result.error }, result.status as 409);
  return c.json(result.body);
});

app.post("/api/tasks/:id/reject", (c) => {
  const result = store.reject(c.req.param("id"));
  if (!result.ok) return c.json({ error: result.error }, result.status as 409);
  return c.json(result.body);
});

app.get("/api/audit", (c) => {
  const instanceId = c.req.query("instance_id");
  return c.json(
    store.listAudit(instanceId, boundedLimit(c.req.query("limit"), 100)),
  );
});

app.get("/api/commands/pending", (c) => {
  const instanceId = c.req.query("instance_id");
  if (!instanceId) return c.json({ error: "instance_id is required" }, 400);
  const result = store.pendingCommand(instanceId);
  return c.json(result.body);
});

app.post("/api/commands/:taskId/ack", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON body" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return c.json({ error: "ack body must be an object" }, 400);
  }
  const instanceId = String(
    (body as { instance_id?: unknown }).instance_id ?? "",
  );
  const commandId = String(
    (body as { command_id?: unknown }).command_id ?? "",
  );
  if (!instanceId) return c.json({ error: "instance_id is required" }, 400);
  if (!commandId) return c.json({ error: "command_id is required" }, 400);
  const result = store.ack(instanceId, c.req.param("taskId"), commandId);
  if (!result.ok) return c.json({ error: result.error }, result.status as 409);
  return c.json(result.body);
});

app.get("/api/cases", (c) => {
  const cases = store.listCases(
    c.req.query("fingerprint"),
    c.req.query("kind"),
    boundedLimit(c.req.query("limit"), 50),
  );
  return c.json(cases);
});

app.get("/api/cases/similar", (c) => {
  const fingerprint = c.req.query("fingerprint");
  if (!fingerprint) return c.json({ error: "fingerprint is required" }, 400);
  return c.json(store.similar(fingerprint, boundedLimit(c.req.query("limit"), 5)));
});

app.get("/api/cases/:id", (c) => {
  const record: CaseRecord | null = store.getCase(c.req.param("id"));
  if (!record) return c.json({ error: "case not found" }, 404);
  return c.json(record);
});

app.get("/api/rules", (c) => {
  const stage = c.req.query("stage");
  if (stage && !RULE_STAGES.includes(stage as RuleStage)) {
    return c.json({ error: "invalid rule stage" }, 400);
  }
  return c.json(store.listRules(stage));
});

app.get("/api/stats", (c) => c.json(store.stats()));

setInterval(() => {
  try {
    store.expirePending();
  } catch (error) {
    console.error("[clawops] pending task expiry failed", error);
  }
}, 30_000).unref();

const port = Number(process.env.PORT ?? 4100);
const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(`ClawOps cloud server listening on http://127.0.0.1:${info.port}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close();
    db.close();
    process.exit(0);
  });
}
