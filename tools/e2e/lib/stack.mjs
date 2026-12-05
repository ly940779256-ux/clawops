import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { abortSession } from "./gateway-rpc.mjs";
import { killProcess, startProcess } from "./processes.mjs";
import { deepFind, fetchJson, log, quote, runCommand, waitFor, warn } from "./util.mjs";

const libDir = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(libDir, "../../..");
const pluginDir = join(repoRoot, "apps", "agent-plugin");
const fixtureDir = join(repoRoot, "tools", "fixtures", "fault-driver");
const tsxCli = join(repoRoot, "node_modules", "tsx", "dist", "cli.mjs");

export const DEFAULT_TELEGRAM_TOKEN = "123456789:AAFakeClawOpsE2ETokenNotValid";

/**
 * An isolated OpenClaw + ClawOps sidecar + scripted-model stack.
 *
 * Nothing here touches the operator's `~/.openclaw` or `tools/env/runtime`:
 * every path lives under a throwaway work directory.
 */
export class FaultStack {
  constructor(options = {}) {
    this.instanceId = options.instanceId ?? "e2e-01";
    this.gatewayPort = Number(options.gatewayPort ?? 18795);
    this.sidecarPort = Number(options.sidecarPort ?? 18796);
    this.stubPort = Number(options.stubPort ?? 18801);
    this.cloudUrl = (options.cloudUrl ?? "http://127.0.0.1:4200").replace(/\/+$/, "");
    this.openclawBin = options.openclaw ?? "openclaw";
    this.workDir = resolve(options.workDir ?? join(tmpdir(), `clawops-e2e-${Date.now()}`));
    this.token = options.gatewayToken ?? `clawops-e2e-${randomBytes(8).toString("hex")}`;
    this.instanceToken = options.instanceToken ?? "";
    this.cloudCookie = "";
    this.channelName = options.channelName ?? options.channel ?? "feishu";
    this.telegramToken = options.telegramToken ?? DEFAULT_TELEGRAM_TOKEN;
    this.feishuPluginDir = resolve(
      options.feishuPlugin
        ? String(options.feishuPlugin)
        : join(repoRoot, "tools", "env", "runtime", "state", "extensions", "feishu"),
    );

    this.paths = {
      config: join(this.workDir, "openclaw.json"),
      state: join(this.workDir, "state"),
      home: join(this.workDir, "home"),
      workspace: join(this.workDir, "workspace"),
      sidecarState: join(this.workDir, "sidecar"),
      logs: join(this.workDir, "logs"),
      prompt: join(this.workDir, "prompt.txt"),
      gatewayLog: join(this.workDir, "logs", "gateway.log"),
      sidecarLog: join(this.workDir, "logs", "sidecar.log"),
      stubLog: join(this.workDir, "logs", "model-stub.log"),
    };

    this.processes = {};
    this.gatewayStarted = false;
    this.channelEnabled = false;
    this.configBackup = null;
  }

  get gatewayUrl() {
    return `http://127.0.0.1:${this.gatewayPort}`;
  }

  get gatewayWsUrl() {
    return `ws://127.0.0.1:${this.gatewayPort}`;
  }

  get sidecarUrl() {
    return `http://127.0.0.1:${this.sidecarPort}`;
  }

  get stubUrl() {
    return `http://127.0.0.1:${this.stubPort}`;
  }

  get outboxPath() {
    return join(this.paths.sidecarState, "outbox.jsonl");
  }

  /**
   * Register a disposable owner and create a paired cloud instance.
   * Simulator and offline targets do not expose the auth API, so they remain
   * supported and simply run without a cloud token.
   */
  async provisionCloudIdentity() {
    if (!this.cloudUrl || this.cloudUrl === "none") return false;
    const meta = await fetchJson(`${this.cloudUrl}/api/meta`).catch(() => null);
    if (!meta?.ok) return false;
    const username = `e2e_${randomBytes(6).toString("hex")}`;
    const password = randomBytes(24).toString("base64url");
    const signup = await fetch(`${this.cloudUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    if (signup.status === 404 || signup.status === 403) return false;
    if (!signup.ok) {
      throw new Error(`cloud signup failed with HTTP ${signup.status}`);
    }
    const rawCookies =
      typeof signup.headers.getSetCookie === "function"
        ? signup.headers.getSetCookie()
        : [signup.headers.get("set-cookie") ?? ""];
    const cookie = rawCookies
      .map((value) => value.split(";")[0])
      .filter(Boolean)
      .join("; ");
    // Simulator auth is intentionally stateless and has no session cookie.
    if (!cookie) return false;
    this.cloudCookie = cookie;
    const created = await fetch(`${this.cloudUrl}/api/onboarding/instances`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ name: `E2E ${this.instanceId}` }),
    });
    if (!created.ok) {
      throw new Error(`cloud instance onboarding failed with HTTP ${created.status}`);
    }
    const body = await created.json();
    if (
      typeof body?.instance?.instance_id !== "string" ||
      typeof body?.instance_token !== "string"
    ) {
      throw new Error("cloud onboarding returned an invalid response");
    }
    this.instanceId = body.instance.instance_id;
    this.instanceToken = body.instance_token;
    log(`cloud instance ${this.instanceId} paired for ${username}`);
    return true;
  }

  prepare({ channel = false } = {}) {
    this.channelEnabled = channel;
    for (const dir of [
      this.workDir,
      this.paths.state,
      this.paths.home,
      this.paths.workspace,
      this.paths.sidecarState,
      this.paths.logs,
      join(this.paths.state, "agents", "main", "agent"),
    ]) {
      mkdirSync(dir, { recursive: true });
    }
    this.writeConfig();
    log(`work dir: ${this.workDir}`);
    return this;
  }

  writeConfig() {
    const channelPluginPaths = [];
    if (this.channelEnabled && this.channelName === "feishu") {
      if (!this.feishuPluginDir || !existsSync(this.feishuPluginDir)) {
        throw new Error(
          "Feishu channel drill requires --feishu-plugin pointing at an installed @openclaw/feishu extension",
        );
      }
      channelPluginPaths.push(this.feishuPluginDir);
    }
    const channelConfig =
      this.channelName === "feishu"
        ? {
            channels: {
              feishu: {
                enabled: true,
                dmPolicy: "allowlist",
                groupPolicy: "disabled",
                accounts: {
                  default: {
                    appId: "cli_invalid_test_only",
                    appSecret: "invalid-test-only-secret",
                  },
                },
              },
            },
          }
        : {
            channels: {
              telegram: {
                enabled: true,
                botToken: this.telegramToken,
                accounts: { default: {} },
              },
            },
          };
    const config = {
      agents: {
        entries: {
          main: {
            name: "main",
            workspace: this.paths.workspace,
            agentDir: join(this.paths.state, "agents", "main", "agent"),
          },
        },
        defaults: {
          workspace: this.paths.workspace,
          model: { primary: "faultdrive/fault-script" },
        },
      },
      gateway: {
        mode: "local",
        auth: { mode: "token", token: this.token },
        port: this.gatewayPort,
        bind: "loopback",
      },
      tools: { profile: "full", toolSearch: false },
      models: {
        mode: "merge",
        providers: {
          faultdrive: {
            baseUrl: `${this.stubUrl}/v1`,
            apiKey: "fault-driver",
            api: "openai-completions",
            models: [
              {
                id: "fault-script",
                name: "Fault Script",
                contextWindow: 400000,
                contextTokens: 400000,
                maxTokens: 8192,
                input: ["text"],
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
              },
            ],
          },
        },
      },
      plugins: {
        load: { paths: [pluginDir, fixtureDir, ...channelPluginPaths] },
        entries: {
          "clawops-agent": {
            enabled: true,
            config: {
              sidecarUrl: this.sidecarUrl,
              gatewayUrl: this.gatewayUrl,
              instanceId: this.instanceId,
              ...(this.instanceToken ? { instanceToken: this.instanceToken } : {}),
              reportEnabled: true,
            },
            hooks: { allowConversationAccess: true },
          },
          "fault-driver": { enabled: true },
          ...(this.channelEnabled
            ? { [this.channelName]: { enabled: true } }
            : {}),
        },
      },
      ...(this.channelEnabled ? channelConfig : {}),
    };
    writeFileSync(this.paths.config, `${JSON.stringify(config, null, 2)}\n`);
  }

  gatewayEnv() {
    return {
      ...process.env,
      OPENCLAW_HOME: this.paths.home,
      OPENCLAW_STATE_DIR: this.paths.state,
      OPENCLAW_CONFIG_PATH: this.paths.config,
    };
  }

  sidecarEnv() {
    return {
      ...this.gatewayEnv(),
      CLAWOPS_CLOUD_URL: this.cloudUrl,
      CLAWOPS_SIDECAR_URL: this.sidecarUrl,
      CLAWOPS_GATEWAY_URL: this.gatewayUrl,
      CLAWOPS_INSTANCE_ID: this.instanceId,
      ...(this.instanceToken
        ? { CLAWOPS_INSTANCE_TOKEN: this.instanceToken }
        : {}),
      CLAWOPS_STATE_DIR: this.paths.sidecarState,
      CLAWOPS_OPENCLAW_CONFIG: this.paths.config,
    };
  }

  async start({ gateway: withGateway = true, channel = this.channelEnabled, stub = {} } = {}) {
    if (channel !== this.channelEnabled) {
      this.channelEnabled = channel;
      this.writeConfig();
    }
    await this.startSidecar();
    if (stub !== false) await this.startStub(stub);
    if (withGateway) await this.startGateway();
    return this;
  }

  async startSidecar() {
    this.processes.sidecar = startProcess(
      "sidecar",
      `${quote(process.execPath)} ${quote(tsxCli)} ${quote(join(repoRoot, "apps", "sidecar", "src", "index.ts"))}`,
      { cwd: repoRoot, env: this.sidecarEnv(), logPath: this.paths.sidecarLog },
    );
    await waitFor("sidecar /health", async () => {
      const response = await fetchJson(`${this.sidecarUrl}/health`).catch(() => null);
      return response?.ok && response.body?.ok === true;
    }, { timeoutMs: 20_000 });
    log(`sidecar ready on ${this.sidecarUrl} (instance ${this.instanceId})`);
  }

  async startStub({ scenario = "skill-loop", failures = 5, skill = "daily-report", childSeconds = 90 } = {}) {
    this.processes.stub = startProcess(
      "model-stub",
      [
        quote(process.execPath),
        quote(join(fixtureDir, "model-stub.mjs")),
        "--port", String(this.stubPort),
        "--scenario", scenario,
        "--failures", String(failures),
        "--skill", skill,
        "--child-seconds", String(childSeconds),
      ].join(" "),
      { cwd: this.workDir, logPath: this.paths.stubLog },
    );
    await waitFor("scripted model stub", async () => {
      const response = await fetchJson(`${this.stubUrl}/health`).catch(() => null);
      return response?.ok && response.body?.scenario === scenario;
    }, { timeoutMs: 15_000 });
    this.stubScenario = scenario;
    log(`model stub ready on ${this.stubUrl} (scenario ${scenario})`);
  }

  async restartStub(options = {}) {
    const scenario = options.scenario ?? "skill-loop";
    if (this.processes.stub && this.stubScenario === scenario) return;
    if (this.processes.stub) {
      await killProcess(this.processes.stub);
      this.processes.stub = null;
      await delay(500);
    }
    await this.startStub(options);
  }

  async startGateway() {
    this.processes.gateway = startProcess(
      "gateway",
      `${quote(this.openclawBin)} gateway run --port ${this.gatewayPort}`,
      { cwd: this.workDir, env: this.gatewayEnv(), logPath: this.paths.gatewayLog },
    );
    this.gatewayStarted = true;
    await waitFor("gateway /health", async () => {
      const response = await fetchJson(`${this.gatewayUrl}/health`, {}, 2_000).catch(() => null);
      return response?.ok;
    }, { timeoutMs: 180_000, intervalMs: 2_000 });
    await waitFor("clawops-agent plugin heartbeat", async () => {
      const response = await fetchJson(`${this.sidecarUrl}/health`).catch(() => null);
      return response?.ok && response.body?.plugin_connected === true;
    }, { timeoutMs: 120_000, intervalMs: 1_000 });
    log(`gateway ready on ${this.gatewayUrl}, plugin connected to the sidecar`);
  }

  /** Run one real Gateway-backed agent turn against the scripted model. */
  async runAgent(prompt, { sessionKey, timeoutMs = 240_000 } = {}) {
    writeFileSync(this.paths.prompt, prompt, "utf8");
    const key = sessionKey ?? `e2e-${Date.now().toString(36)}`;
    log(`agent turn on session ${key}`);
    const result = await runCommand(
      [
        quote(this.openclawBin), "agent",
        "--agent", "main",
        "--session-key", quote(key),
        "--model", "faultdrive/fault-script",
        "--message-file", quote(this.paths.prompt),
        "--timeout", "180",
        "--json",
      ].join(" "),
      { cwd: this.workDir, env: this.gatewayEnv(), timeoutMs },
    );
    let json = null;
    try {
      json = JSON.parse(result.stdout);
    } catch {
      json = null;
    }
    return { sessionKey: key, ...result, json };
  }

  /** Deliver one outbound message through a real channel plugin. */
  async sendChannelMessage({
    channel = "feishu",
    target = channel === "feishu" ? "oc_e2e_invalid" : "123456789",
    text = "ClawOps e2e channel drill",
  } = {}) {
    log(`channel send via ${channel}`);
    return runCommand(
      [
        quote(this.openclawBin), "message", "send",
        "--channel", channel,
        "--target", target,
        "--message", quote(text),
        "--json",
      ].join(" "),
      { cwd: this.workDir, env: this.gatewayEnv(), timeoutMs: 120_000 },
    );
  }

  async abortSession(sessionKey, runId) {
    return abortSession({
      url: this.gatewayWsUrl,
      token: this.token,
      sessionKey,
      runId,
    });
  }

  async stopGateway() {
    await killProcess(this.processes.gateway);
    this.processes.gateway = null;
    this.gatewayStarted = false;
  }

  corruptConfig() {
    this.configBackup = readFileSync(this.paths.config, "utf8");
    writeFileSync(this.paths.config, '{\n  "agents": {\n    "entries": {\n', "utf8");
  }

  restoreConfig() {
    if (this.configBackup === null) return;
    writeFileSync(this.paths.config, this.configBackup, "utf8");
    this.configBackup = null;
  }

  readOutbox() {
    if (!existsSync(this.outboxPath)) return [];
    const events = [];
    for (const line of readFileSync(this.outboxPath, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        events.push(JSON.parse(line));
      } catch {
        // ignore partial line
      }
    }
    return events;
  }

  cloudHeaders(extra = {}) {
    return {
      ...(this.cloudCookie ? { cookie: this.cloudCookie } : {}),
      ...extra,
    };
  }

  /** Look for a fault event in the cloud API first, then in the sidecar outbox. */
  async findFault(kind, sinceMs) {
    if (this.cloudUrl !== "none") {
      try {
        const response = await fetchJson(
          `${this.cloudUrl}/api/tasks`,
          { headers: this.cloudHeaders() },
          3_000,
        );
        if (response.ok && Array.isArray(response.body)) {
          const sinceSec = Math.floor(sinceMs / 1000) - 5;
          const task = response.body.find(
            (row) =>
              row.instance_id === this.instanceId &&
              row.signature?.kind === kind &&
              Number(row.created_ts ?? 0) >= sinceSec,
          );
          if (task) return { source: "cloud", task };
        }
      } catch {
        // cloud is optional for event capture; the outbox is authoritative below
      }
    }
    const sinceSec = Math.floor(sinceMs / 1000) - 5;
    const event = this.readOutbox().find(
      (row) =>
        row.type === "fault" &&
        row.signature?.kind === kind &&
        Number(row.ts ?? 0) >= sinceSec,
    );
    return event ? { source: "outbox", event } : null;
  }

  async waitForFault(kind, sinceMs, timeoutMs) {
    return waitFor(
      `${kind} fault task`,
      () => this.findFault(kind, sinceMs),
      { timeoutMs, intervalMs: 1_000 },
    );
  }

  async confirmAndWait(taskId, timeoutMs = 180_000) {
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      const detail = await fetchJson(
        `${this.cloudUrl}/api/tasks/${encodeURIComponent(taskId)}`,
        { headers: this.cloudHeaders() },
        5_000,
      ).catch(() => null);
      if (detail?.ok && detail.body?.status === "pending_confirm") {
        const confirm = await fetchJson(
          `${this.cloudUrl}/api/tasks/${encodeURIComponent(taskId)}/confirm`,
          {
            method: "POST",
            headers: this.cloudHeaders({ "content-type": "application/json" }),
            body: "{}",
          },
          10_000,
        );
        if (confirm.ok) break;
        if (confirm.status !== 409) {
          throw new Error(
            `task confirm failed: HTTP ${confirm.status} ${JSON.stringify(confirm.body)}`,
          );
        }
      }
      await delay(1_000);
    }
    return waitFor(
      `task ${taskId} repair result`,
      async () => {
        const response = await fetchJson(
          `${this.cloudUrl}/api/tasks/${encodeURIComponent(taskId)}`,
          { headers: this.cloudHeaders() },
          5_000,
        ).catch(() => null);
        if (!response?.ok) return null;
        const status = response.body?.status;
        return status === "succeeded" || status === "failed" ? response.body : null;
      },
      { timeoutMs, intervalMs: 2_000 },
    );
  }

  async cloudReachable() {
    if (this.cloudUrl === "none") return false;
    try {
      const response = await fetchJson(
        `${this.cloudUrl}/api/tasks`,
        { headers: this.cloudHeaders() },
        2_000,
      );
      return response.ok && Array.isArray(response.body);
    } catch {
      return false;
    }
  }

  async tailLogs(lines = 20) {
    for (const [name, path] of [
      ["gateway", this.paths.gatewayLog],
      ["sidecar", this.paths.sidecarLog],
      ["model-stub", this.paths.stubLog],
    ]) {
      if (!existsSync(path)) continue;
      const content = readFileSync(path, "utf8").trimEnd().split("\n");
      console.warn(`[e2e] last ${lines} lines of ${name}.log (${path}):`);
      for (const line of content.slice(-lines)) console.warn(`  ${line}`);
    }
  }

  async stop({ removeWorkDir = false } = {}) {
    await killProcess(this.processes.gateway);
    await killProcess(this.processes.stub);
    await killProcess(this.processes.sidecar);
    this.processes = {};
    this.gatewayStarted = false;
    await delay(300);
    if (removeWorkDir) {
      try {
        rmSync(this.workDir, { recursive: true, force: true });
      } catch (error) {
        warn(`could not remove ${this.workDir}: ${String(error)}`);
      }
    }
  }
}

export function acceptedSpawn(agentResult) {
  return deepFind(
    agentResult?.json,
    (value) =>
      typeof value?.childSessionKey === "string" &&
      typeof value?.runId === "string" &&
      value.childSessionKey.includes(":subagent:"),
  );
}
