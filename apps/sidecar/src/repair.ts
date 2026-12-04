import { basename } from "node:path";
import type { RepairCommand, RepairVerification } from "@clawops/contract";
import type { SidecarConfig } from "./config.ts";
import { probeGateway, snapshotConfig } from "./guardian.ts";

export interface RepairOutcome {
  ok: boolean;
  detail: string;
  verification: RepairVerification;
  elapsed_ms: number;
}

export async function executeRepair(
  config: SidecarConfig,
  command: RepairCommand,
): Promise<RepairOutcome> {
  const started = Date.now();
  const snapshot = snapshotConfig(config);
  const probe = await probeGateway(config.gatewayUrl);
  const elapsed = Date.now() - started;

  // TODO(T06): implement the four runbooks behind a whitelist and verify each
  // one against the gateway instead of returning a fixed failure.
  return {
    ok: false,
    detail: snapshot
      ? `修复执行器尚未实现（T06）；已创建配置快照 ${basename(snapshot)}`
      : "修复执行器尚未实现（T06）",
    verification: {
      ok: false,
      checks: [
        {
          name: "runbook",
          ok: false,
          detail: `${command.action} 尚无执行实现`,
        },
        { name: "gateway", ok: probe.gateway_ok, detail: probe.detail },
      ],
      gateway_ok: probe.gateway_ok,
      elapsed_ms: elapsed,
    },
    elapsed_ms: elapsed,
  };
}
