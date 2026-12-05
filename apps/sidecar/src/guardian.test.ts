import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  lastGoodConfigPath,
  latestUsableSnapshot,
  markBadChannelConfig,
  markChannelConfigHealthy,
  writeLastGoodConfig,
} from "./guardian.ts";
import type { SidecarConfig } from "./config.ts";

function fixture(t: test.TestContext): { config: SidecarConfig; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "clawops-guardian-test-"));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const config: SidecarConfig = {
    cloudUrl: "http://127.0.0.1:4200",
    sidecarUrl: "http://127.0.0.1:18791",
    gatewayUrl: "http://127.0.0.1:18790",
    instanceId: "test",
    stateDir: dir,
    openclawConfigPath: join(dir, "openclaw.json"),
    heartbeatMs: 10_000,
    probeMs: 5_000,
    channelProbeMs: 5_000,
    pollMs: 2_000,
    monitorMs: 30_000,
    diskFreeMinBytes: 1024 ** 3,
    walMaxBytes: 1024 ** 3,
    memoryMaxBytes: 2 * 1024 ** 3,
    queueAgeMaxMs: 300_000,
    messageDispatchTimeoutMs: 15_000,
    messageDeliveryTimeoutMs: 20_000,
    messageSendTimeoutMs: 15_000,
    cronGraceMs: 300_000,
    modelProvider: "deepseek",
    model: "deepseek-flash",
    openclawCommand: "openclaw",
    openclawEntry: "",
    version: "test",
  };
  return { config, dir };
}

function writeConfig(path: string, secret: string): void {
  writeFileSync(
    path,
    JSON.stringify({
      channels: { feishu: { accounts: { default: { appSecret: secret } } } },
    }),
  );
}

function writeSnapshot(dir: string, name: string, secret: string): string {
  mkdirSync(join(dir, "snapshots"), { recursive: true });
  const path = join(dir, "snapshots", name);
  writeConfig(path, secret);
  return path;
}

test("last-known-good wins even when the newest snapshot is also bad", (t) => {
  const { config, dir } = fixture(t);
  writeSnapshot(dir, "snapshot-1.json", "good-secret");
  writeSnapshot(dir, "snapshot-2.json", "bad-secret-1");
  writeSnapshot(dir, "snapshot-3.json", "bad-secret-2");
  writeConfig(config.openclawConfigPath, "good-secret");
  writeLastGoodConfig(config);
  writeConfig(config.openclawConfigPath, "bad-secret-2");
  markBadChannelConfig(config);

  assert.equal(lastGoodConfigPath(config), join(dir, "last-good.json"));
  assert.notEqual(lastGoodConfigPath(config), latestUsableSnapshot(config));
});

test("bad channel hashes are removed only after the probe is healthy", (t) => {
  const { config, dir } = fixture(t);
  writeSnapshot(dir, "snapshot-1.json", "bad-secret");
  writeConfig(config.openclawConfigPath, "bad-secret");
  markBadChannelConfig(config);
  const badFile = join(dir, "bad-channels.json");
  const before = JSON.parse(readFileSync(badFile, "utf8"));
  assert.equal(before.length, 1);

  markChannelConfigHealthy(config);
  const after = JSON.parse(readFileSync(badFile, "utf8"));
  assert.deepEqual(after, []);
});
