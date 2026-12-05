import { createReadStream, readFileSync, statSync } from "node:fs";
import { serve } from "@hono/node-server";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { stream } from "hono/streaming";
import {
  RULE_STAGES,
  validateUplinkEvent,
  validateUplinkPayload,
  type CaseRecord,
  type RuleStage,
  type TaskStatus,
} from "@clawops/contract";
import {
  CloudAuth,
  hashToken,
  newInstanceToken,
  SESSION_COOKIE,
  SESSION_TTL_SEC,
  validateCredentials,
  type AuthUser,
} from "./auth.ts";
import { ensureConnectorArchive, installerScript } from "./connector.ts";
import { db } from "./db.ts";
import { AttemptLimiter } from "./ratelimit.ts";
import { CloudStore } from "./store.ts";

type AppEnv = {
  Variables: {
    user: AuthUser;
    sessionToken: string;
  };
};

const store = new CloudStore(db);
const auth = new CloudAuth(db);
const app = new Hono<AppEnv>();
const cloudUrl = (
  process.env.CLAWOPS_PUBLIC_URL ?? "http://127.0.0.1:4100"
).replace(/\/+$/, "");
const signupDisabled = process.env.CLAWOPS_SIGNUP_DISABLED === "1";
const corsOrigin = process.env.CLAWOPS_CORS_ORIGIN;
const version = (() => {
  try {
    const pkg = JSON.parse(
      readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
    ) as { version?: unknown };
    return typeof pkg.version === "string" ? pkg.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
})();

if (corsOrigin) {
  app.use("*", cors({ origin: corsOrigin, credentials: true }));
}

app.use(
  "/api/*",
  bodyLimit({
    maxSize: 256 * 1024,
    onError: (c) => c.json({ error: "payload too large" }, 413),
  }),
);

app.use("/api/*", async (c, next) => {
  await next();
  c.header("cache-control", "no-store");
  c.header("x-content-type-options", "nosniff");
  c.header("referrer-policy", "no-referrer");
});

const AUTH_FREE = new Set([
  "/api/meta",
  "/api/auth/signup",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/me",
]);

function isMachinePath(path: string): boolean {
  return (
    path === "/api/events" ||
    path === "/api/commands/pending" ||
    path === "/api/cases/similar" ||
    path === "/api/agent/connector.tar.gz" ||
    /^\/api\/commands\/[^/]+\/ack$/.test(path)
  );
}

app.use("/api/*", async (c, next) => {
  const path = c.req.path;
  if (AUTH_FREE.has(path) || isMachinePath(path)) return next();
  const token = getCookie(c, SESSION_COOKIE);
  const user = auth.resolveSession(token ?? null);
  if (!user) return c.json({ error: "authentication required" }, 401);
  c.set("user", user);
  c.set("sessionToken", token ?? "");
  return next();
});

function secureCookie(c: {
  req: { header: (name: string) => string | undefined };
}): boolean {
  return (
    process.env.CLAWOPS_SECURE_COOKIES === "1" ||
    c.req.header("x-forwarded-proto") === "https"
  );
}

function startSession(c: Context<AppEnv>, user: AuthUser): void {
  const session = auth.createSession(user);
  setCookie(c, SESSION_COOKIE, session.token, {
    httpOnly: true,
    sameSite: "Lax",
    secure: secureCookie(c),
    path: "/",
    maxAge: SESSION_TTL_SEC,
  });
}

function bearerToken(c: {
  req: { header: (name: string) => string | undefined };
}): string | null {
  const header = c.req.header("authorization");
  if (!header?.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return token.length > 0 ? token : null;
}

function machineAuthorized(
  c: { req: { header: (name: string) => string | undefined } },
  instanceId: string,
): boolean {
  const token = bearerToken(c);
  return Boolean(token && store.authenticateInstance(instanceId, hashToken(token)));
}

function setupCommand(): string {
  return `powershell -ExecutionPolicy Bypass -Command "irm '${cloudUrl}/install.ps1' | iex"`;
}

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

function usernamePassword(body: unknown): { username: string; password: string } {
  const record =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  return {
    username: typeof record.username === "string" ? record.username.trim() : "",
    password: typeof record.password === "string" ? record.password : "",
  };
}

const signupLimiter = new AttemptLimiter(20, 60 * 60_000);
const loginLimiter = new AttemptLimiter(10, 15 * 60_000);

function clientAddress(c: Context<AppEnv>): string {
  const forwarded = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || c.req.header("x-real-ip")?.trim() || "local";
}

app.get("/health", (c) => {
  db.prepare("SELECT 1").get();
  return c.json({ ok: true, status: "live", version });
});

app.get("/api/meta", (c) =>
  c.json({ cloud_url: cloudUrl, signup_enabled: !signupDisabled, version }),
);

app.get("/install.ps1", (c) => {
  c.header("cache-control", "no-store");
  c.header("x-content-type-options", "nosniff");
  c.header("referrer-policy", "no-referrer");
  return c.text(installerScript(cloudUrl));
});

app.get("/api/agent/connector.tar.gz", (c) => {
  const instanceId = c.req.query("instance_id");
  if (!instanceId) return c.json({ error: "instance_id is required" }, 400);
  if (!machineAuthorized(c, instanceId)) {
    return c.json({ error: "invalid instance token" }, 401);
  }
  const bundle = ensureConnectorArchive();
  if (!bundle.ok) {
    return c.json({ error: bundle.error ?? "connector bundle unavailable" }, 503);
  }
  const size = statSync(bundle.path).size;
  c.header("content-type", "application/gzip");
  c.header("content-length", String(size));
  c.header(
    "content-disposition",
    'attachment; filename="clawops-connector.tar.gz"',
  );
  c.header("cache-control", "no-store");
  return stream(c, async (output) => {
    const reader = createReadStream(bundle.path);
    for await (const chunk of reader) {
      await output.write(chunk as Uint8Array);
    }
  });
});

app.post("/api/auth/signup", async (c) => {
  if (signupDisabled) return c.json({ error: "signup is disabled" }, 403);
  if (!signupLimiter.allow(clientAddress(c))) {
    c.header("retry-after", "3600");
    return c.json({ error: "too many attempts, try again later" }, 429);
  }
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON body" }, 400);
  }
  const { username, password } = usernamePassword(body);
  const problem = validateCredentials(username, password);
  if (problem) return c.json({ error: problem }, 400);
  const user = auth.createUser(username, password);
  if (!user) return c.json({ error: "username is already registered" }, 409);
  startSession(c, user);
  return c.json({ user });
});

app.post("/api/auth/login", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON body" }, 400);
  }
  const { username, password } = usernamePassword(body);
  if (!username || !password) {
    return c.json({ error: "username and password are required" }, 400);
  }
  const limiterKey = `${clientAddress(c)}|${username.toLowerCase()}`;
  if (!loginLimiter.allow(limiterKey)) {
    c.header("retry-after", "900");
    return c.json({ error: "too many attempts, try again later" }, 429);
  }
  const user = auth.authenticate(username, password);
  if (!user) return c.json({ error: "invalid username or password" }, 401);
  loginLimiter.reset(limiterKey);
  startSession(c, user);
  return c.json({ user });
});

app.post("/api/auth/logout", (c) => {
  auth.deleteSession(getCookie(c, SESSION_COOKIE) ?? null);
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

app.get("/api/auth/me", (c) => {
  const user = auth.resolveSession(getCookie(c, SESSION_COOKIE) ?? null);
  if (!user) return c.json({ error: "authentication required" }, 401);
  return c.json({ user });
});

app.get("/api/onboarding/instances", (c) => {
  const user = c.get("user");
  return c.json(store.listInstances(user.user_id));
});

app.post("/api/onboarding/instances", async (c) => {
  const user = c.get("user");
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON body" }, 400);
  }
  const name =
    body && typeof body === "object" && !Array.isArray(body)
      ? String((body as { name?: unknown }).name ?? "").trim()
      : "";
  if (name.length < 1 || name.length > 60) {
    return c.json({ error: "name must be 1-60 characters" }, 400);
  }
  const token = newInstanceToken();
  const instance = store.createInstance(user.user_id, name, hashToken(token));
  return c.json({
    instance,
    instance_token: token,
    setup_command: setupCommand(),
  });
});

app.post("/api/instances/:id/token", (c) => {
  const user = c.get("user");
  const instanceId = c.req.param("id");
  if (store.instanceOwner(instanceId) !== user.user_id) {
    return c.json({ error: "instance not found" }, 404);
  }
  const token = newInstanceToken();
  if (!store.rotateInstanceToken(instanceId, user.user_id, hashToken(token))) {
    return c.json({ error: "instance not found" }, 404);
  }
  const instance = store
    .listInstances(user.user_id)
    .find(
      (entry) =>
        (entry as { instance_id?: string }).instance_id === instanceId,
    );
  return c.json({
    instance: instance ?? {
      instance_id: instanceId,
      display_name: instanceId,
      created_ts: Math.floor(Date.now() / 1000),
    },
    instance_token: token,
    setup_command: setupCommand(),
  });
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
  if (!machineAuthorized(c, envelope.event.instance_id)) {
    return c.json({ error: "invalid instance token" }, 401);
  }
  const payloadError = validateUplinkPayload(envelope.event);
  if (payloadError) return c.json({ error: payloadError }, 400);
  const ownershipError = store.ownershipError(envelope.event);
  if (ownershipError) return c.json({ error: ownershipError }, 400);

  const result = store.ingestEvent(envelope.event);
  if (!result.ok) return c.json({ error: result.error }, result.status as 400);
  return c.json({ ok: true, ...(result.body as Record<string, unknown>) });
});

app.get("/api/instances", (c) => {
  const user = c.get("user");
  return c.json(store.listInstances(user.user_id));
});

app.get("/api/instances/:id/events", (c) => {
  const user = c.get("user");
  const events = store.listEvents(
    c.req.param("id"),
    boundedLimit(c.req.query("limit"), 50),
    user.user_id,
  );
  if (!events) return c.json({ error: "instance not found" }, 404);
  return c.json(events);
});

app.get("/api/tasks", (c) => {
  const user = c.get("user");
  const status = c.req.query("status");
  if (status && !isTaskStatus(status)) {
    return c.json({ error: "invalid task status" }, 400);
  }
  return c.json(store.listTasks(status, user.user_id));
});

app.get("/api/tasks/:id", (c) => {
  const user = c.get("user");
  const task = store.taskDetail(c.req.param("id"), user.user_id);
  if (!task) return c.json({ error: "task not found" }, 404);
  return c.json(task);
});

app.post("/api/tasks/:id/confirm", (c) => {
  const user = c.get("user");
  const result = store.confirm(c.req.param("id"), user.user_id);
  if (!result.ok) return c.json({ error: result.error }, result.status as 409);
  return c.json(result.body);
});

app.post("/api/tasks/:id/reject", (c) => {
  const user = c.get("user");
  const result = store.reject(c.req.param("id"), user.user_id);
  if (!result.ok) return c.json({ error: result.error }, result.status as 409);
  return c.json(result.body);
});

app.get("/api/audit", (c) => {
  const user = c.get("user");
  const instanceId = c.req.query("instance_id");
  return c.json(
    store.listAudit(
      instanceId,
      boundedLimit(c.req.query("limit"), 100),
      user.user_id,
    ),
  );
});

app.get("/api/commands/pending", (c) => {
  const instanceId = c.req.query("instance_id");
  if (!instanceId) return c.json({ error: "instance_id is required" }, 400);
  if (!machineAuthorized(c, instanceId)) {
    return c.json({ error: "invalid instance token" }, 401);
  }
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
  if (!machineAuthorized(c, instanceId)) {
    return c.json({ error: "invalid instance token" }, 401);
  }
  const result = store.ack(instanceId, c.req.param("taskId"), commandId);
  if (!result.ok) return c.json({ error: result.error }, result.status as 409);
  return c.json(result.body);
});

app.get("/api/cases", (c) => {
  const user = c.get("user");
  const cases = store.listCases(
    c.req.query("fingerprint"),
    c.req.query("kind"),
    boundedLimit(c.req.query("limit"), 50),
    user.user_id,
  );
  return c.json(cases);
});

app.get("/api/cases/similar", (c) => {
  const instanceId = c.req.query("instance_id");
  if (!instanceId) return c.json({ error: "instance_id is required" }, 400);
  if (!machineAuthorized(c, instanceId)) {
    return c.json({ error: "invalid instance token" }, 401);
  }
  const fingerprint = c.req.query("fingerprint");
  if (!fingerprint) return c.json({ error: "fingerprint is required" }, 400);
  return c.json(store.similar(fingerprint, boundedLimit(c.req.query("limit"), 5)));
});

app.get("/api/cases/:id", (c) => {
  const user = c.get("user");
  const record: CaseRecord | null = store.getCase(
    c.req.param("id"),
    user.user_id,
  );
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

app.get("/api/stats", (c) => {
  const user = c.get("user");
  return c.json(store.stats(user.user_id));
});

setInterval(() => {
  try {
    store.expirePending();
    auth.pruneExpiredSessions();
  } catch (error) {
    console.error("[clawops] scheduled maintenance failed", error);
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
