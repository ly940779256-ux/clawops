import type {
  RepairCommand,
  RepairVerification,
  VerificationCheck,
} from "@clawops/contract";
import type { SidecarConfig } from "./config.ts";
import { probeChannels } from "./channels.ts";
import {
  inspectOpenClawConfig,
  lastGoodConfigPath,
  latestUsableSnapshot,
  probeGateway,
  restoreSnapshot,
} from "./guardian.ts";
import { runOpenClaw, startGatewayDetached } from "./openclaw.ts";
import { sanitize } from "./redact.ts";

export interface RepairOutcome {
  ok: boolean;
  detail: string;
  verification: RepairVerification;
  elapsed_ms: number;
}

const SAFE_IDENTIFIER = /^[A-Za-z0-9._-]+$/;
const SAFE_SESSION_KEY = /^[A-Za-z0-9.:_-]+$/;

const CHANNEL_IDS: Record<string, string> = {
  飞书: "feishu",
  feishu: "feishu",
  企业微信: "wecom",
  wecom: "wecom",
  telegram: "telegram",
};

function channelId(label: string): string {
  const id = CHANNEL_IDS[label] ?? label.toLowerCase();
  if (!SAFE_IDENTIFIER.test(id)) throw new Error("非法渠道标识");
  return id;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForGateway(
  config: SidecarConfig,
  timeoutMs = 25_000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await probeGateway(config.gatewayUrl)).gateway_ok) return true;
    await sleep(1000);
  }
  return false;
}

async function validateConfig(
  config: SidecarConfig,
): Promise<{ ok: boolean; detail: string }> {
  const result = await runOpenClaw(config, ["config", "validate"]);
  return {
    ok: result.code === 0,
    detail:
      result.code === 0
        ? "openclaw config validate 通过"
        : sanitize(result.stderr || result.stdout || `exit ${result.code}`),
  };
}

async function ensureGateway(config: SidecarConfig): Promise<boolean> {
  const current = await probeGateway(config.gatewayUrl);
  if (current.gateway_ok) return true;
  startGatewayDetached(config);
  return waitForGateway(config);
}

function finish(
  startedAt: number,
  ok: boolean,
  detail: string,
  checks: VerificationCheck[],
  gatewayOk: boolean,
): RepairOutcome {
  const elapsed = Date.now() - startedAt;
  return {
    ok,
    detail: sanitize(detail),
    verification: {
      ok: ok && checks.every((check) => check.ok),
      checks: checks.map((check) => ({
        ...check,
        detail: check.detail ? sanitize(check.detail) : undefined,
      })),
      gateway_ok: gatewayOk,
      elapsed_ms: elapsed,
    },
    elapsed_ms: elapsed,
  };
}

async function reconnectChannel(
  config: SidecarConfig,
  startedAt: number,
  params: Record<string, unknown>,
): Promise<RepairOutcome> {
  const channel = channelId(String(params.channel ?? ""));
  const checks: VerificationCheck[] = [];
  let gatewayOk = await ensureGateway(config);

  const snapshot =
    lastGoodConfigPath(config) ?? latestUsableSnapshot(config);
  if (snapshot) {
    try {
      restoreSnapshot(config, snapshot);
      checks.push({ name: "配置恢复", ok: true, detail: "使用最近可用快照" });
    } catch (error) {
      checks.push({
        name: "配置恢复",
        ok: false,
        detail: error instanceof Error ? error.message : "配置恢复失败",
      });
      return finish(startedAt, false, "渠道配置恢复失败", checks, gatewayOk);
    }
    gatewayOk = await ensureGateway(config);
  } else {
    checks.push({
      name: "配置恢复",
      ok: true,
      detail: "无需恢复配置",
    });
  }

  const stop = await runOpenClaw(config, [
    "gateway",
    "call",
    "channels.stop",
    "--params",
    JSON.stringify({ channel }),
  ]);
  const start = gatewayOk
    ? await runOpenClaw(config, [
        "gateway",
        "call",
        "channels.start",
        "--params",
        JSON.stringify({ channel }),
      ])
    : { code: 1, stdout: "", stderr: "Gateway 不可用" };

  checks.push({
    name: "渠道重连",
    ok: start.code === 0,
    detail:
      start.code === 0
        ? `${channel} 已重新启动`
        : sanitize(start.stderr || start.stdout || `exit ${start.code}`),
  });
  await sleep(2000);
  let probed = (await probeChannels(config)).find(
    (probe) => probe.id === channel,
  );
  for (let attempt = 0; attempt < 9 && probed?.ok !== true; attempt += 1) {
    await sleep(2000);
    probed = (await probeChannels(config)).find(
      (probe) => probe.id === channel,
    );
  }
  const channelOk = probed?.ok === true;
  checks.push({
    name: "渠道探测",
    ok: channelOk,
    detail: channelOk
      ? "channels status --probe 通过"
      : sanitize(probed?.error ?? "渠道未出现在探测结果中"),
  });
  checks.push({
    name: "Gateway 健康",
    ok: gatewayOk,
    detail: gatewayOk ? "/healthz 返回 200" : "Gateway 不可达",
  });
  const configValid = inspectOpenClawConfig(config).valid;
  checks.push({
    name: "配置可解析",
    ok: configValid,
    detail: configValid ? "openclaw.json 是合法 JSON" : "配置不是合法 JSON",
  });

  const ok = start.code === 0 && channelOk && gatewayOk && configValid;
  return finish(
    startedAt,
    ok,
    ok ? `${channel} 渠道已重新连接` : "渠道重连失败",
    checks,
    gatewayOk,
  );
}

async function rollbackConfig(
  config: SidecarConfig,
  startedAt: number,
): Promise<RepairOutcome> {
  const checks: VerificationCheck[] = [];
  const snapshot = lastGoodConfigPath(config) ?? latestUsableSnapshot(config);
  if (snapshot) {
    try {
      restoreSnapshot(config, snapshot);
      checks.push({ name: "配置回滚", ok: true, detail: "使用最近可用快照" });
    } catch (error) {
      checks.push({
        name: "配置回滚",
        ok: false,
        detail: error instanceof Error ? error.message : "配置恢复失败",
      });
      return finish(startedAt, false, "配置回滚失败", checks, false);
    }
  } else if (inspectOpenClawConfig(config).valid) {
    checks.push({
      name: "配置回滚",
      ok: true,
      detail: "配置有效，无需回滚",
    });
  } else {
    checks.push({
      name: "配置回滚",
      ok: false,
      detail: "配置不是合法 JSON，且没有可用快照",
    });
    return finish(startedAt, false, "配置回滚失败", checks, false);
  }

  const validation = await validateConfig(config);
  checks.push({
    name: "配置校验",
    ok: validation.ok,
    detail: validation.detail,
  });

  const gatewayOk = await ensureGateway(config);
  checks.push({
    name: "Gateway 健康",
    ok: gatewayOk,
    detail: gatewayOk ? "/healthz 返回 200" : "Gateway 未恢复",
  });

  const ok = validation.ok && gatewayOk;
  return finish(
    startedAt,
    ok,
    ok ? "已回滚到最近可用配置并重启" : "配置回滚后网关未恢复",
    checks,
    gatewayOk,
  );
}

async function disableSkill(
  config: SidecarConfig,
  startedAt: number,
  params: Record<string, unknown>,
): Promise<RepairOutcome> {
  const skill = String(params.skill ?? "");
  const checks: VerificationCheck[] = [];
  if (!SAFE_IDENTIFIER.test(skill)) {
    return finish(startedAt, false, "非法技能标识", checks, false);
  }

  const patch = JSON.stringify({
    skills: { entries: { [skill]: { enabled: false } } },
  });
  const result = await runOpenClaw(config, ["config", "patch", "--stdin"], {
    input: patch,
  });
  checks.push({
    name: "写入配置",
    ok: result.code === 0,
    detail:
      result.code === 0
        ? `skills.entries.${skill}.enabled=false`
        : sanitize(result.stderr || `exit ${result.code}`),
  });

  const read = await runOpenClaw(config, [
    "config",
    "get",
    `skills.entries.${skill}.enabled`,
    "--json",
  ]);
  const disabled =
    read.code === 0 && read.stdout.trim().toLowerCase().includes("false");
  checks.push({
    name: "技能已禁用",
    ok: disabled,
    detail: disabled ? "配置读回为 false" : "配置读回不是 false",
  });

  const gatewayOk = (await probeGateway(config.gatewayUrl)).gateway_ok;
  checks.push({
    name: "Gateway 健康",
    ok: gatewayOk,
    detail: gatewayOk ? "/healthz 返回 200" : "Gateway 不可达",
  });

  const ok = result.code === 0 && disabled && gatewayOk;
  return finish(
    startedAt,
    ok,
    ok ? `${skill} 已停用` : `${skill} 停用失败`,
    checks,
    gatewayOk,
  );
}

async function killSubagent(
  config: SidecarConfig,
  startedAt: number,
  params: Record<string, unknown>,
): Promise<RepairOutcome> {
  const subject = String(params.subagent_id ?? "");
  const checks: VerificationCheck[] = [];
  if (!SAFE_SESSION_KEY.test(subject)) {
    return finish(startedAt, false, "非法子任务标识", checks, false);
  }

  const gatewayOk = (await probeGateway(config.gatewayUrl)).gateway_ok;
  if (!gatewayOk) {
    checks.push({ name: "Gateway 健康", ok: false, detail: "Gateway 不可达" });
    return finish(startedAt, false, "Gateway 不可达，无法终止子任务", checks, false);
  }
  checks.push({ name: "Gateway 健康", ok: true, detail: "/healthz 返回 200" });

  const abort = await runOpenClaw(config, [
    "gateway",
    "call",
    "sessions.abort",
    "--params",
    JSON.stringify({ key: subject }),
    "--json",
  ]);
  const output = `${abort.stdout}${abort.stderr}`;
  const terminated =
    abort.code === 0 &&
    (output.includes("abortedRunId") || output.includes("no-active-run"));
  checks.push({
    name: "子任务已退出",
    ok: terminated,
    detail: terminated
      ? "sessions.abort 已确认"
      : sanitize(output || `exit ${abort.code}`),
  });

  return finish(
    startedAt,
    terminated,
    terminated ? `${subject} 已终止` : `${subject} 终止失败`,
    checks,
    gatewayOk,
  );
}

export async function executeRepair(
  config: SidecarConfig,
  command: RepairCommand,
): Promise<RepairOutcome> {
  const startedAt = Date.now();
  try {
    switch (command.action) {
      case "reconnect_channel":
        return await reconnectChannel(config, startedAt, command.action_params);
      case "rollback_config":
        return await rollbackConfig(config, startedAt);
      case "disable_skill":
        return await disableSkill(config, startedAt, command.action_params);
      case "kill_subagent":
        return await killSubagent(config, startedAt, command.action_params);
      default:
        return finish(startedAt, false, "未知修复动作", [], false);
    }
  } catch (error) {
    return finish(
      startedAt,
      false,
      error instanceof Error ? error.message : "修复执行异常",
      [],
      false,
    );
  }
}
