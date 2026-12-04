import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

export { delay };

export function parseArgs(argv) {
  const options = {};
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }
    const key = token
      .slice(2)
      .replace(/-([a-z0-9])/g, (_match, letter) => letter.toUpperCase());
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) {
      options[key] = true;
      continue;
    }
    options[key] = next;
    index += 1;
  }
  return { options, positional };
}

export function quote(value) {
  return `"${String(value).replace(/"/g, '\\"')}"`;
}

export function log(message) {
  console.log(`[e2e] ${message}`);
}

export function warn(message) {
  console.warn(`[e2e] warning: ${message}`);
}

export function ok(message) {
  console.log(`[e2e] ok: ${message}`);
}

export function fail(message) {
  throw new Error(message);
}

export async function waitFor(label, check, { timeoutMs = 60_000, intervalMs = 1_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await delay(intervalMs);
  }
  const suffix = lastError ? ` (last error: ${lastError.message})` : "";
  throw new Error(`timed out after ${timeoutMs}ms waiting for ${label}${suffix}`);
}

export async function fetchJson(url, init = {}, timeoutMs = 5_000) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, ok: response.ok, body };
}

export async function runCommand(commandLine, { cwd, env, timeoutMs = 120_000 } = {}) {
  const child = spawn(commandLine, {
    cwd,
    env,
    shell: true,
    windowsHide: true,
  });
  let stdout = "";
  let stderr = "";
  let timedOut = false;
  child.stdout.on("data", (chunk) => (stdout += chunk));
  child.stderr.on("data", (chunk) => (stderr += chunk));
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
  }, timeoutMs);
  const code = await new Promise((resolve) => {
    child.on("error", (error) => {
      stderr += `\nspawn error: ${error.message}`;
      resolve(-1);
    });
    child.on("close", (value) => resolve(value ?? -1));
  });
  clearTimeout(timer);
  return { code, stdout, stderr, timedOut };
}

export function deepFind(root, predicate) {
  const seen = new Set();
  const queue = [root];
  while (queue.length > 0) {
    const value = queue.shift();
    if (!value || typeof value !== "object" || seen.has(value)) continue;
    seen.add(value);
    if (predicate(value)) return value;
    if (Array.isArray(value)) queue.push(...value);
    else queue.push(...Object.values(value));
  }
  return null;
}
