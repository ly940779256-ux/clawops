import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const isWindows = process.platform === "win32";

export function startProcess(name, commandLine, { cwd, env, logPath } = {}) {
  let output = null;
  if (logPath) {
    mkdirSync(dirname(logPath), { recursive: true });
    output = createWriteStream(logPath, { flags: "a" });
  }
  const child = spawn(commandLine, {
    cwd,
    env,
    shell: true,
    windowsHide: true,
    detached: !isWindows,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (chunk) => output?.write(chunk));
  child.stderr.on("data", (chunk) => output?.write(chunk));
  child.on("exit", () => output?.end());
  return { name, child, pid: child.pid, logPath, stopped: false };
}

export async function killProcess(handle) {
  if (!handle || handle.stopped) return;
  handle.stopped = true;
  const { pid } = handle;
  if (!pid) return;
  if (isWindows) {
    await new Promise((resolve) => {
      const killer = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
      killer.on("exit", () => resolve());
      killer.on("error", () => resolve());
    });
    return;
  }
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      return;
    }
  }
  await delay(1_000);
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
}
