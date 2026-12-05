#!/usr/bin/env node
// Drives real ClawOps faults through a real OpenClaw runtime.
//
//   node tools/e2e/run.mjs skill-loop
//   node tools/e2e/run.mjs subagent-stuck --wait-seconds 330
//   node tools/e2e/run.mjs channel
//   node tools/e2e/run.mjs config
//   node tools/e2e/run.mjs all --cloud-url http://127.0.0.1:4100
//
// Each run builds a throwaway OpenClaw home under the OS temp directory, starts
// the ClawOps sidecar, a scripted OpenAI-compatible model and a Gateway on free
// ports, triggers one fault with real OpenClaw traffic, and stops everything
// again. Nothing on 18790/4100/4200 is started or touched.

import { FaultStack, acceptedSpawn } from "./lib/stack.mjs";
import { log, ok, parseArgs, warn } from "./lib/util.mjs";

const SCENARIOS = ["skill-loop", "subagent-stuck", "channel", "config"];

const { options, positional } = parseArgs(process.argv.slice(2));

if (options.help || positional.includes("-h") || positional.includes("--help")) {
  printUsage();
  process.exit(0);
}

const requested = positional[0] ?? "all";
if (requested !== "all" && !SCENARIOS.includes(requested)) {
  console.error(`[e2e] unknown scenario "${requested}". Use one of: ${SCENARIOS.join(", ")}, all`);
  process.exit(2);
}

const settings = {
  gatewayPort: Number(options.gatewayPort ?? 18795),
  sidecarPort: Number(options.sidecarPort ?? 18796),
  stubPort: Number(options.stubPort ?? 18801),
  cloudUrl: String(options.cloudUrl ?? process.env.CLAWOPS_CLOUD_URL ?? "http://127.0.0.1:4200"),
  instanceId: String(options.instanceId ?? `e2e-${Date.now().toString(36)}`),
  workDir: options.workDir ? String(options.workDir) : undefined,
  keep: Boolean(options.keep),
  requireCloud: Boolean(options.requireCloud),
  confirm: Boolean(options.confirm),
  failures: Number(options.failures ?? 5),
  skill: String(options.skill ?? "daily-report"),
  channel: String(options.channelName ?? "feishu"),
  feishuPlugin: options.feishuPlugin ? String(options.feishuPlugin) : undefined,
  waitSeconds: Number(options.waitSeconds ?? 330),
  childSeconds: Number(options.childSeconds ?? 90),
  skillTimeoutMs: Number(options.skillTimeout ?? 120) * 1000,
  channelTimeoutMs: Number(options.channelTimeout ?? 180) * 1000,
  configTimeoutMs: Number(options.configTimeout ?? 60) * 1000,
  openclaw: options.openclaw ? String(options.openclaw) : undefined,
  telegramToken: options.telegramToken ? String(options.telegramToken) : undefined,
};

const stack = new FaultStack(settings);
const stamp = Date.now().toString(36);
const results = [];
const failures = [];
let cloudSeen = false;

try {
  await stack.provisionCloudIdentity();
  log(`scenario=${requested} instance=${stack.instanceId} cloud=${settings.cloudUrl}`);
  stack.prepare({ channel: requested === "all" || requested === "channel" });

  if (requested === "config") {
    await stack.start({ gateway: false, stub: false });
    results.push(await runScenario("config"));
  } else if (requested === "all") {
    await stack.start({
      gateway: true,
      channel: true,
      stub: { scenario: "skill-loop", failures: settings.failures, skill: settings.skill },
    });
    for (const scenario of ["skill-loop", "channel", "subagent-stuck", "config"]) {
      try {
        results.push(await runScenario(scenario));
      } catch (error) {
        failures.push({ scenario, error });
        warn(`${scenario} failed: ${error.message}`);
        if (scenario !== "config") {
          try {
            await stack.tailLogs(15);
          } catch {
            // best effort
          }
        }
      }
    }
  } else {
    await stack.start({
      gateway: true,
      channel: requested === "channel",
      stub: {
        scenario: requested === "subagent-stuck" ? "subagent-stuck" : "skill-loop",
        failures: settings.failures,
        skill: settings.skill,
        childSeconds: settings.childSeconds,
      },
    });
    results.push(await runScenario(requested));
  }

  if (settings.requireCloud || results.length > 0) {
    cloudSeen = await stack.cloudReachable();
  }
} catch (error) {
  warn(error.message);
  await stack.tailLogs(25);
  failures.push({ scenario: requested, error });
} finally {
  await stack.stop({ removeWorkDir: !settings.keep });
}

printSummary();

if (settings.requireCloud && !cloudSeen && results.length > 0) {
  failures.push({
    scenario: "cloud",
    error: new Error(`cloud API ${settings.cloudUrl} was not reachable; no cloud task confirmation`),
  });
}
if (failures.length > 0) process.exit(1);

async function runScenario(scenario) {
  if (scenario === "skill-loop") return runSkillLoop();
  if (scenario === "subagent-stuck") return runSubagentStuck();
  if (scenario === "channel") return runChannel();
  return runConfig();
}

async function runSkillLoop() {
  log("--- skill-loop: 5 real failing tool calls inside one agent turn ---");
  await stack.restartStub({
    scenario: "skill-loop",
    failures: settings.failures,
    skill: settings.skill,
  });
  const since = Date.now();
  const agent = await stack.runAgent(
    `Call fault_probe with skill "${settings.skill}" at least ${settings.failures} times, then stop.`,
    { sessionKey: `e2e-skill-${stamp}` },
  );
  if (agent.code !== 0) {
    warn(`agent turn exited with code ${agent.code}; the fault may still have been observed`);
  }
  if (agent.timedOut) warn("agent turn hit the local timeout");
  const found = await stack.waitForFault("skill_loop", since, settings.skillTimeoutMs);
  const result = describe("skill-loop", "skill_loop", found);
  if (result.subject !== settings.skill) {
    warn(`expected skill subject "${settings.skill}", got "${result.subject}"`);
  }
  ok(`skill_loop fault observed via ${result.source} (subject ${result.subject})`);
  await confirmIfRequested(result);
  return result;
}

async function runSubagentStuck() {
  log("--- subagent-stuck: spawn a real sub-agent and leave it running ---");
  await stack.restartStub({ scenario: "subagent-stuck", childSeconds: settings.childSeconds });
  const since = Date.now();
  const agent = await stack.runAgent(
    "Spawn the long-running fault-driver sub-agent, then finish your turn.",
    { sessionKey: `e2e-subagent-${stamp}` },
  );
  const spawn = acceptedSpawn(agent);
  if (!spawn) {
    throw new Error(
      "the agent turn reported no accepted sub-agent spawn; check the gateway log for sessions_spawn errors",
    );
  }
  log(`sub-agent ${spawn.childSessionKey} (run ${spawn.runId}) accepted`);

  const timeoutMs = (settings.waitSeconds + 90) * 1000;
  const found = await stack.waitForFault("subagent", since, timeoutMs);
  const result = describe("subagent-stuck", "subagent", found);
  result.childSessionKey = spawn.childSessionKey;
  result.childRunId = spawn.runId;

  const attributes = found.source === "outbox" ? found.event.payload?.attributes ?? {} : {};
  if (found.source === "outbox") {
    if (!(Number(attributes.tokens_since_spawn) > 0)) {
      warn("subagent fault did not report token growth");
    }
    if (!(Number(attributes.spawned_sec_ago) >= 300)) {
      warn(`subagent fault reported spawned_sec_ago=${attributes.spawned_sec_ago} (< 300)`);
    }
    result.tokensSinceSpawn = attributes.tokens_since_spawn;
    result.spawnedSecAgo = attributes.spawned_sec_ago;
  }

  if (settings.confirm) {
    await confirmIfRequested(result);
  } else {
    log(`stopping the sub-agent with sessions.abort (${spawn.childSessionKey})`);
    try {
      const abort = await stack.abortSession(spawn.childSessionKey, spawn.runId);
      result.abort = abort;
      log(`sessions.abort -> ${JSON.stringify(abort)}`);
    } catch (error) {
      result.abort = { error: error.message };
      warn(`sessions.abort failed: ${error.message}`);
    }
  }
  ok(`subagent fault observed via ${result.source} (subject ${result.subject})`);
  return result;
}

async function runChannel() {
  log("--- channel: real outbound send through a channel with a broken token ---");
  const since = Date.now();
  const send = await stack.sendChannelMessage({ channel: settings.channel });
  if (send.code === 0) {
    warn("channel send unexpectedly succeeded; no failure telemetry is expected");
  } else {
    log(`channel send failed as designed (exit ${send.code})`);
  }
  const found = await stack.waitForFault("channel", since, settings.channelTimeoutMs);
  const result = describe("channel", "channel", found);
  if (result.subject !== settings.channel) {
    warn(`expected channel subject "${settings.channel}", got "${result.subject}"`);
  }
  ok(`channel fault observed via ${result.source} (subject ${result.subject})`);
  return result;
}

async function runConfig() {
  log("--- config: invalid openclaw.json plus a stopped Gateway ---");
  const since = Date.now();
  stack.corruptConfig();
  await stack.stopGateway();
  log("wrote invalid JSON and stopped the Gateway; waiting for the sidecar probe");
  let found;
  try {
    found = await stack.waitForFault("config", since, settings.configTimeoutMs);
  } finally {
    if (!settings.confirm) stack.restoreConfig();
  }
  const result = describe("config", "config", found);
  if (result.subject !== "openclaw.json") {
    warn(`expected config subject "openclaw.json", got "${result.subject}"`);
  }
  ok(`config fault observed via ${result.source} (subject ${result.subject})`);
  await confirmIfRequested(result);
  if (settings.confirm) stack.restoreConfig();
  return result;
}

async function confirmIfRequested(result) {
  if (!settings.confirm) return;
  if (!result.taskId) {
    throw new Error("--confirm requires cloud task visibility (use --cloud-url and --require-cloud)");
  }
  log(`confirming task ${result.taskId} from the cloud API`);
  const final = await stack.confirmAndWait(result.taskId);
  result.status = final.status;
  result.verification = final.verification;
  result.repairDetail = final.result_detail;
  if (final.status !== "succeeded") {
    throw new Error(
      `task ${result.taskId} repair ended ${final.status}: ${final.result_detail ?? ""}`,
    );
  }
  ok(`repair succeeded for ${result.taskId}`);
}

function describe(scenario, kind, found) {
  if (found.source === "cloud") {
    const { task } = found;
    return {
      scenario,
      kind,
      source: "cloud",
      taskId: task.task_id,
      status: task.status,
      subject: task.signature?.subject ?? "",
      detail: task.signature?.detail ?? "",
    };
  }
  const { event } = found;
  return {
    scenario,
    kind,
    source: "outbox",
    taskId: null,
    status: "queued",
    subject: event.signature?.subject ?? "",
    detail: event.signature?.detail ?? "",
    occurrences: event.payload?.occurrences,
    evidence: event.payload?.evidence,
  };
}

function printSummary() {
  console.log("");
  console.log("[e2e] summary");
  if (results.length === 0) {
    console.log("  (no scenario completed)");
  }
  for (const result of results) {
    const bits = [
      `kind=${result.kind}`,
      `via=${result.source}`,
      `subject=${result.subject}`,
    ];
    if (result.taskId) bits.push(`task=${result.taskId}`, `status=${result.status}`);
    if (result.occurrences !== undefined) bits.push(`occurrences=${result.occurrences}`);
    if (result.tokensSinceSpawn !== undefined) bits.push(`tokens=${result.tokensSinceSpawn}`);
    if (result.spawnedSecAgo !== undefined) bits.push(`age=${result.spawnedSecAgo}s`);
    if (result.abort) bits.push(`abort=${result.abort.status ?? result.abort.error ?? "?"}`);
    console.log(`  ${result.scenario.padEnd(15)} ${bits.join(" ")}`);
  }
  if (results.length > 0) {
    console.log(`  cloud API: ${settings.cloudUrl} (${cloudSeen ? "reachable" : "not reachable, outbox evidence only"})`);
  }
  console.log(`  work dir: ${stack.workDir}${settings.keep ? " (kept)" : " (removed)"}`);
}

function printUsage() {
  console.log(`Usage: node tools/e2e/run.mjs <scenario> [options]

Scenarios:
  skill-loop      Real agent turn calls a failing plugin tool 5x -> skill_loop
  subagent-stuck  Real sessions_spawn child stays paused >300s with token usage -> subagent
  channel         Real channel send with a broken token -> message_sent success=false -> channel
  config          Invalid openclaw.json + stopped Gateway -> config
  all             Run all four against one stack (config last)

Options:
  --gateway-port <n>       Gateway port (default 18795)
  --sidecar-port <n>       Sidecar port (default 18796)
  --stub-port <n>          Scripted model port (default 18801)
  --cloud-url <url>        Cloud API base for task confirmation (default http://127.0.0.1:4200)
  --instance-id <id>       Instance id used by the sidecar and the plugin
  --wait-seconds <n>       Max wait for the subagent fault (default 330)
  --child-seconds <n>      How long the sub-agent stays busy before pausing (default 90)
  --failures <n>           fault_probe failures before the turn ends (default 5)
  --skill <name>           Skill name reported by fault_probe (default daily-report)
  --channel-name <name>    Channel used for the channel fault (default feishu)
  --feishu-plugin <path>   Installed @openclaw/feishu extension directory
                            (default tools/env/runtime/state/extensions/feishu)
  --require-cloud          Fail if the cloud API cannot confirm the task
  --keep                   Keep the generated OpenClaw home and logs
  --help                   Show this help
`);
}
