import { setTimeout as delay } from "node:timers/promises";

const scenario = process.env.CLAWOPS_SCENARIO ?? "1";
const cloudUrl = (
  process.env.CLAWOPS_CLOUD_URL ?? "http://host.docker.internal:4200"
).replace(/\/$/, "");
const instanceId =
  process.env.CLAWOPS_INSTANCE_ID ?? `openclaw-test-${scenario}`;
const bootId = `fixture-${instanceId}-${Date.now()}`;

const scenarios = {
  "1": {
    signature: {
      fingerprint: "channel:feishu:token-expired",
      kind: "channel",
      subject: "feishu",
      detail: "飞书授权 token 已过期",
    },
    severity: "warn",
    evidence: ["飞书 webhook 返回 401", "最近一次成功收发在 2 小时前"],
    attributes: { channel: "飞书" },
    card: {
      title: "你的飞书渠道掉线了",
      reason: "授权 token 过期",
      impact: "飞书消息无法收发",
      suggestion: "重新授权即可恢复",
      risk: "low",
      action: "reconnect_channel",
      action_params: { channel: "飞书" },
    },
  },
  "2": {
    signature: {
      fingerprint: "config:openclaw-json:invalid-json",
      kind: "config",
      subject: "openclaw.json",
      detail: "配置文件不是合法 JSON",
    },
    severity: "critical",
    evidence: [
      "doctor: invalid JSON in openclaw.json",
      "启动日志最后一行是 JSON 解析错误",
    ],
    attributes: { config_path: "~/.openclaw/openclaw.json" },
    card: {
      title: "龙虾启动失败了",
      reason: "最近的配置修改有错误",
      impact: "龙虾当前无法工作",
      suggestion: "恢复到之前可用的配置版本",
      risk: "medium",
      action: "rollback_config",
      action_params: {},
    },
  },
  "3": {
    signature: {
      fingerprint: "skill_loop:daily-report:exec-failed",
      kind: "skill_loop",
      subject: "daily-report",
      detail: "exec 工具连续失败",
    },
    severity: "warn",
    evidence: ["工具 exec 在 60 秒内失败 6 次", "错误堆栈指向 daily-report 技能"],
    attributes: { skill: "daily-report", tool: "exec" },
    card: {
      title: "daily-report 技能反复出错",
      reason: "该技能连续 6 次执行失败",
      impact: "正在拖垮其他任务",
      suggestion: "先停用它，不影响其他功能",
      risk: "medium",
      action: "disable_skill",
      action_params: { skill: "daily-report" },
    },
  },
  "4": {
    signature: {
      fingerprint: "subagent:sub-openclaw-test:idle-tokens",
      kind: "subagent",
      subject: "sub-openclaw-test",
      detail: "子任务长时间无产出但持续消耗 token",
    },
    severity: "critical",
    evidence: ["子任务已运行 360 秒无产出", "期间消耗 12500 tokens"],
    attributes: { spawned_sec_ago: 360, tokens_since_spawn: 12500 },
    card: {
      title: "一个后台任务卡住了",
      reason: "运行超过 5 分钟没有结束且持续消耗额度",
      impact: "正在持续消耗你的模型费用",
      suggestion: "立即终止它",
      risk: "high",
      action: "kill_subagent",
      action_params: { subagent_id: "sub-openclaw-test" },
    },
  },
  "5": {
    signature: {
      fingerprint: "gateway_down:gateway:process-exit",
      kind: "gateway_down",
      subject: "gateway",
      detail: "Gateway 进程已退出且没有自动拉起",
    },
    severity: "critical",
    evidence: [
      "Gateway /healthz 连续 2 次无响应",
      "gateway 端口已无监听进程",
    ],
    attributes: { port: 18789 },
    card: {
      title: "龙虾的后台进程失联了",
      reason: "Gateway 进程已退出且没有自动拉起",
      impact: "龙虾完全无法工作",
      suggestion: "由边车重启到最近可用的配置",
      risk: "medium",
      action: "rollback_config",
      action_params: {},
    },
  },
};

const current = scenarios[scenario];
if (!current) {
  throw new Error(`Unknown CLAWOPS_SCENARIO=${scenario}`);
}

const occurrences = scenario === "3" ? 6 : 1;

let sequence = Date.now();

async function request(path, init) {
  let lastError;
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    try {
      const response = await fetch(`${cloudUrl}${path}`, init);
      const text = await response.text();
      if (!response.ok) {
        throw new Error(`${response.status} ${text}`);
      }
      return text ? JSON.parse(text) : null;
    } catch (error) {
      lastError = error;
      await delay(2000);
    }
  }
  throw lastError;
}

async function postEvent(type, severity, payload, extra = {}) {
  sequence += 1;
  return request("/api/events", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      instance_id: instanceId,
      seq: sequence,
      boot_id: bootId,
      ts: Math.floor(Date.now() / 1000),
      severity,
      source: "sidecar",
      type,
      payload,
      ...extra,
    }),
  });
}

async function pollCommand() {
  for (let attempt = 0; attempt < 600; attempt += 1) {
    const command = await request(
      `/api/commands/pending?instance_id=${encodeURIComponent(instanceId)}`,
    );
    if (command) return command;
    await delay(1000);
  }
  throw new Error("Timed out waiting for a cloud command");
}

async function ackCommand(taskId, commandId) {
  return request(`/api/commands/${encodeURIComponent(taskId)}/ack`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ command_id: commandId, instance_id: instanceId }),
  });
}

console.log(
  `[clawops-test] instance=${instanceId} scenario=${scenario} cloud=${cloudUrl}`,
);

sequence += 1;
await request("/api/events", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    instance_id: instanceId,
    seq: sequence,
    boot_id: bootId,
    ts: Math.floor(Date.now() / 1000),
    severity: current.severity,
    source: "sidecar",
    type: "fault",
    signature: current.signature,
    payload: {
      evidence: current.evidence,
      occurrences,
      window_sec: 60,
      attributes: current.attributes,
    },
  }),
});

const diagnose = await pollCommand();
if (diagnose?.kind !== "diagnose") {
  throw new Error(`Expected a diagnose command, got ${JSON.stringify(diagnose)}`);
}
await ackCommand(diagnose.task_id, diagnose.command_id);
console.log(`[clawops-test] diagnose command acknowledged for ${diagnose.task_id}`);

await postEvent("diag_result", "info", {
  task_id: diagnose.task_id,
  card: current.card,
  engine: "template",
  evidence: {
    sample_size: 0,
    success_rate: null,
    case_ids: [],
    matched_rule_id: null,
    confidence: "low",
  },
  elapsed_ms: 200,
  model: null,
});
console.log(`[clawops-test] diagnosis card published for ${diagnose.task_id}`);

const repair = await pollCommand();
if (repair?.kind !== "repair") {
  throw new Error(`Expected a repair command, got ${JSON.stringify(repair)}`);
}
await ackCommand(repair.task_id, repair.command_id);
console.log(`[clawops-test] repair command acknowledged: ${repair.action}`);

await delay(3000);
await postEvent("repair_result", "info", {
  task_id: repair.task_id,
  action: repair.action,
  ok: true,
  detail: `Test fixture completed ${repair.action}`,
  verification: {
    ok: true,
    checks: [{ name: "fixture", ok: true, detail: "test fixture completed" }],
    gateway_ok: true,
    elapsed_ms: 3000,
  },
  elapsed_ms: 3000,
});
console.log(`[clawops-test] repair result published for ${repair.task_id}`);
console.log("[clawops-test] scenario driver finished");
