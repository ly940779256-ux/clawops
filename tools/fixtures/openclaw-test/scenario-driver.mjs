import { setTimeout as delay } from "node:timers/promises";

const scenario = process.env.CLAWOPS_SCENARIO ?? "1";
const cloudUrl = (process.env.CLAWOPS_CLOUD_URL ?? "http://host.docker.internal:4200").replace(
  /\/$/,
  "",
);
const instanceId =
  process.env.CLAWOPS_INSTANCE_ID ?? `openclaw-test-${scenario}`;

const scenarios = {
  "1": {
    type: "channel_error",
    severity: "warn",
    payload: { channel: "飞书", reason: "授权 token 过期" },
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
    type: "startup_failure",
    severity: "critical",
    payload: {
      doctor_output: "Invalid JSON in openclaw.json",
      config_path: "~/.openclaw/openclaw.json",
    },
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
    type: "tool_loop",
    severity: "warn",
    payload: {
      skill: "daily-report",
      tool: "exec",
      fail_count: 6,
      window_sec: 60,
    },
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
    type: "subagent_stuck",
    severity: "critical",
    payload: {
      subagent_id: "sub-openclaw-test",
      spawned_sec_ago: 360,
      tokens_since_spawn: 12500,
    },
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
};

const current = scenarios[scenario];
if (!current) {
  throw new Error(`Unknown CLAWOPS_SCENARIO=${scenario}`);
}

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

async function postEvent(type, severity, payload) {
  return request("/api/events", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      instance_id: instanceId,
      type,
      ts: Math.floor(Date.now() / 1000),
      severity,
      payload,
    }),
  });
}

console.log(
  `[clawops-test] instance=${instanceId} scenario=${scenario} cloud=${cloudUrl}`,
);
const created = await postEvent(current.type, current.severity, current.payload);
if (!created?.task_id) {
  throw new Error("Cloud did not create a task for the injected fault");
}
console.log(`[clawops-test] created task ${created.task_id}`);

await delay(2000);
await postEvent("diag_result", "info", {
  task_id: created.task_id,
  card: current.card,
  engine: "template",
});
console.log(`[clawops-test] diagnosis card published for ${created.task_id}`);

for (;;) {
  const command = await request(
    `/api/commands/pending?instance_id=${encodeURIComponent(instanceId)}`,
  );
  if (!command) {
    await delay(2000);
    continue;
  }
  console.log(`[clawops-test] command received: ${command.action}`);
  await delay(3000);
  await postEvent("repair_result", "info", {
    task_id: command.task_id,
    action: command.action,
    ok: true,
    detail: `Test fixture completed ${command.action}`,
  });
  console.log(`[clawops-test] repair result published for ${command.task_id}`);
  break;
}

console.log("[clawops-test] scenario driver finished");
