import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import type { SidecarConfig } from "./config.ts";

export interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

interface ResolvedCli {
  command: string;
  prefixArgs: string[];
  shell: boolean;
}

const MAX_OUTPUT = 20_000;
const SAFE_ARG = /^[A-Za-z0-9._:@/+=-]+$/;

function quoteForShell(value: string): string {
  if (!SAFE_ARG.test(value)) {
    throw new Error(`unsafe command argument: ${value}`);
  }
  return `"${value}"`;
}

function findInPath(name: string): string | null {
  for (const entry of (process.env.PATH ?? "").split(delimiter)) {
    if (!entry) continue;
    const candidate = join(entry, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function resolveCli(config: SidecarConfig): ResolvedCli {
  if (config.openclawEntry) {
    return {
      command: process.env.CLAWOPS_NODE_BIN ?? "node",
      prefixArgs: [config.openclawEntry],
      shell: false,
    };
  }

  if (process.platform !== "win32") {
    return { command: config.openclawCommand, prefixArgs: [], shell: false };
  }

  const wrapper = findInPath("openclaw.cmd");
  if (wrapper) {
    const directory = dirname(wrapper);
    const entry = join(directory, "node_modules", "openclaw", "openclaw.mjs");
    if (existsSync(entry)) {
      return {
        command: existsSync(join(directory, "node.exe"))
          ? join(directory, "node.exe")
          : process.env.CLAWOPS_NODE_BIN ?? "node",
        prefixArgs: [entry],
        shell: false,
      };
    }
  }

  return { command: config.openclawCommand, prefixArgs: [], shell: true };
}

export function runOpenClaw(
  config: SidecarConfig,
  args: string[],
  options: { input?: string; timeoutMs?: number } = {},
): Promise<CliResult> {
  const timeoutMs = options.timeoutMs ?? 20_000;
  const cli = resolveCli(config);

  return new Promise((resolvePromise, reject) => {
    let command = cli.command;
    let commandArgs = [...cli.prefixArgs, ...args];
    if (cli.shell) {
      command = [cli.command, ...commandArgs].map(quoteForShell).join(" ");
      commandArgs = [];
    }

    const child = spawn(command, commandArgs, {
      shell: cli.shell,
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
  const cli = resolveCli(config);
  const args = [...cli.prefixArgs, "gateway", "run", "--port", port];

  const child = spawn(cli.command, args, {
    shell: cli.shell,
    detached: true,
    windowsHide: true,
    env: process.env,
    stdio: ["ignore", log, log],
  });
  child.unref();
  closeSync(log);
}
