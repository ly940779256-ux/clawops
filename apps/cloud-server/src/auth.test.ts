import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import { fingerprintFor, type FaultEvent } from "@clawops/contract";
import {
  CloudAuth,
  hashToken,
  newInstanceToken,
  SESSION_COOKIE,
} from "./auth.ts";
import { migrate } from "./migrate.ts";
import { CloudStore } from "./store.ts";

function fixture() {
  const db = new Database(":memory:");
  migrate(db);
  let now = 1_000;
  return {
    db,
    auth: new CloudAuth(db, { now: () => now }),
    store: new CloudStore(db, { now: () => now }),
    advance: (seconds: number) => {
      now += seconds;
    },
  };
}

test("users authenticate case-insensitively and sessions expire", () => {
  const { auth, advance } = fixture();
  const user = auth.createUser("Alice_01", "correct-horse");
  assert.ok(user);
  assert.equal(auth.createUser("alice_01", "another-password"), null);
  assert.equal(auth.authenticate("alice_01", "wrong-password"), null);
  assert.deepEqual(auth.authenticate("ALICE_01", "correct-horse"), user);
  const session = auth.createSession(user);
  assert.deepEqual(auth.resolveSession(session.token), user);
  assert.equal(SESSION_COOKIE, "clawops_session");
  advance(31 * 24 * 60 * 60);
  assert.equal(auth.resolveSession(session.token), null);
});

test("legacy instances can be claimed without recreating their history", () => {
  const { auth, store, db } = fixture();
  const owner = auth.createUser("legacy_owner", "correct-horse");
  const other = auth.createUser("legacy_other", "correct-horse");
  assert.ok(owner && other);
  assert.equal(auth.isFirstUser(owner.user_id), true);
  assert.equal(auth.isFirstUser(other.user_id), false);
  db.prepare(
    `INSERT INTO instances
     (instance_id, last_heartbeat_ts, status, channels_json, sidecar_json,
      boot_id, last_seq, created_ts)
     VALUES ('legacy-01', 999, 'online', '[]', NULL, 'boot', 0, 900)`,
  ).run();
  db.prepare(
    `INSERT INTO tasks (task_id, instance_id, status, created_ts, updated_ts)
     VALUES ('legacy-task', 'legacy-01', 'pending_confirm', 901, 901)`,
  ).run();

  assert.equal(store.listUnclaimedInstances().length, 1);
  const token = newInstanceToken();
  assert.equal(
    store.claimInstance("legacy-01", owner.user_id, hashToken(token)),
    true,
  );
  assert.equal(store.instanceOwner("legacy-01"), owner.user_id);
  assert.equal(store.listUnclaimedInstances().length, 0);
  assert.equal(store.listInstances(owner.user_id).length, 1);
  assert.ok(store.taskDetail("legacy-task", owner.user_id));
  assert.equal(store.taskDetail("legacy-task", other.user_id), null);
  assert.equal(
    store.claimInstance(
      "legacy-01",
      other.user_id,
      hashToken(newInstanceToken()),
    ),
    false,
  );
});

test("instance tokens are hashed, revocable, and scope console data", () => {
  const { auth, store } = fixture();
  const owner = auth.createUser("owner_01", "correct-horse");
  const other = auth.createUser("other_01", "correct-horse");
  assert.ok(owner && other);
  const token = newInstanceToken();
  const instance = store.createInstance(
    owner.user_id,
    "My OpenClaw",
    hashToken(token),
  );

  assert.equal(store.authenticateInstance(instance.instance_id, hashToken(token)), true);
  assert.equal(
    store.authenticateInstance(instance.instance_id, hashToken(`${token}x`)),
    false,
  );
  assert.equal(store.instanceOwner(instance.instance_id), owner.user_id);
  assert.equal(store.listInstances(owner.user_id).length, 1);
  assert.equal(store.listInstances(other.user_id).length, 0);

  const fault: FaultEvent = {
    instance_id: instance.instance_id,
    boot_id: "boot-1",
    seq: 1,
    ts: 1_000,
    severity: "warn",
    source: "sidecar",
    type: "fault",
    signature: {
      fingerprint: fingerprintFor("channel", "feishu", "token expired"),
      kind: "channel",
      subject: "feishu",
      detail: "token expired",
    },
    payload: {
      evidence: ["HTTP 401"],
      occurrences: 1,
      window_sec: 60,
      attributes: { channel: "feishu" },
    },
  };
  const result = store.ingestEvent(fault);
  const taskId = (result.body as { task_id: string }).task_id;
  assert.equal(store.listTasks(undefined, other.user_id).length, 0);
  assert.equal(store.listTasks(undefined, owner.user_id).length, 1);
  assert.equal(store.taskDetail(taskId, other.user_id), null);
  assert.equal(store.confirm(taskId, other.user_id).status, 404);
  assert.equal((store.stats(owner.user_id) as { tasks_total: number }).tasks_total, 1);
  assert.equal((store.stats(other.user_id) as { tasks_total: number }).tasks_total, 0);
  assert.equal((store.stats(owner.user_id) as { faults_total: number }).faults_total, 1);
  assert.equal((store.stats(other.user_id) as { faults_total: number }).faults_total, 0);

  const replacement = newInstanceToken();
  assert.equal(
    store.rotateInstanceToken(
      instance.instance_id,
      other.user_id,
      hashToken(replacement),
    ),
    false,
  );
  assert.equal(
    store.rotateInstanceToken(
      instance.instance_id,
      owner.user_id,
      hashToken(replacement),
    ),
    true,
  );
  assert.equal(store.authenticateInstance(instance.instance_id, hashToken(token)), false);
  assert.equal(
    store.authenticateInstance(instance.instance_id, hashToken(replacement)),
    true,
  );
});
