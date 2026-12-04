import { spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { resolve } from "node:path";
import type { SidecarConfig } from "./config.ts";

export interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

const MAX_OUTPUT = 20_000;
const SAFE_ARG = /^[A-Za-z0-9._:@/+=-]+$/;

function quoteForShell(value: string): string {
  if (!SAFE_ARG.test(value)) {
    throw new Error(`unsafe command argument: ${value}`);
  }
  return `"${value}"`;
}

export function runOpenClaw(
  config: SidecarConfig,
  args: string[],
  options: { input?: string; timeoutMs?: number } = {},
): Promise<CliResult> {
  const timeoutMs = options.timeoutMs ?? 20_000;
  const isWindows = process.platform === "win32";
  const command = isWindows
    ? [config.openclawCommand, ...args].map(quoteForShell).join(" ")
    : config.openclawCommand;

  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, isWindows ? [] : args, {
      shell: isWindows,
      windowsHide: true,
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let settled = false;

    const finish = (result: CliResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise(result);
    };

    const timer = setTimeout(() => {
      child.kill();
      finish({ code: 124, stdout, stderr: `${stderr}\ncommand timed out` });
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      if (stdout.length < MAX_OUTPUT) stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      if (stderr.length < MAX_OUTPUT) stderr += chunk.toString();
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      reject(error);
    });
    child.on("close", (code) => {
      finish({ code: code ?? 1, stdout, stderr });
    });

    child.stdin.end(options.input ?? "");
  });
}

export function startGatewayDetached(config: SidecarConfig): void {
  const port = new URL(config.gatewayUrl).port || "18790";
  const logPath = resolve(config.stateDir, "gateway.log");
  const log = openSync(logPath, "a");
  const isWindows = process.platform === "win32";
  const args = ["gateway", "run", "--port", port];
  const command = isWindows
    ? [config.openclawCommand, ...args].map(quoteForShell).join(" ")
    : config.openclawCommand;

  const child = spawn(command, isWindows ? [] : args, {
    shell: isWindows,
    detached: true,
    windowsHide: true,
    env: process.env,
    stdio: ["ignore", log, log],
  });
  child.unref();
  closeSync(log);
}
