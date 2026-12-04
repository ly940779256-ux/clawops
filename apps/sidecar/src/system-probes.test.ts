import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import {
  normalizePlugins,
  normalizeUpdate,
  eventLoopStatus,
  parseJsonOutput,
  walBytes,
} from "./system-probes.ts";

test("real Gateway event-loop degraded fields map to health", () => {
  assert.equal(eventLoopStatus({ eventLoop: { degraded: false } }), true);
  assert.equal(eventLoopStatus({ eventLoop: { degraded: true } }), false);
});

test("JSON command output can contain bounded diagnostic prefixes", () => {
  const parsed = parseJsonOutput('warning: synthetic\n{"outcome":"failed","step":"preflight"}') as any;
  assert.equal(parsed.outcome, "failed");
  assert.equal(parsed.step, "preflight");
  assert.equal(parseJsonOutput("not-json"), null);
});

test("update records normalize failure phase and versions", () => {
  const update = normalizeUpdate({
    outcome: "failed",
    error: { code: "database-schema-preflight", message: "synthetic" },
    targetVersion: "2.0.0",
    currentVersion: "1.0.0",
  });
  assert.equal(update?.outcome, "failed");
  assert.equal(update?.coreSucceeded, false);
  assert.equal(update?.targetVersion, "2.0.0");
  assert.equal(update?.actualVersion, "1.0.0");
  assert.ok(update?.error.includes("database-schema-preflight"));
  const nested = normalizeUpdate({
    status: "running",
    result: { outcome: "failed", step: "candidate-check" },
  });
  assert.equal(nested?.outcome, "failed");
});

test("plugin diagnostics inherit their owning plugin id", () => {
  const plugins = normalizePlugins({
    plugins: [
      {
        id: "telegram",
        status: "error",
        diagnostics: [{ code: "sdk-incompatible", message: "synthetic mismatch" }],
      },
    ],
  });
  assert.ok(
    plugins.some(
      (plugin) => plugin.id === "telegram" && plugin.code === "sdk-incompatible",
    ),
  );
});

test("WAL metrics sum only WAL files and skip workspace trees", () => {
  const root = mkdtempSync(resolve(tmpdir(), "clawops-wal-"));
  try {
    mkdirSync(resolve(root, "nested"));
    mkdirSync(resolve(root, "workspace"));
    writeFileSync(resolve(root, "state.sqlite-wal"), Buffer.alloc(10));
    writeFileSync(resolve(root, "nested", "agent.db-wal"), Buffer.alloc(15));
    writeFileSync(resolve(root, "nested", "agent.db"), Buffer.alloc(100));
    writeFileSync(resolve(root, "workspace", "ignored.sqlite-wal"), Buffer.alloc(100));
    assert.equal(walBytes(root), 25);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
