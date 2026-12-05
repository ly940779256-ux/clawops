import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import { migrate } from "./migrate.ts";

function columns(db: Database.Database, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(
    (row) => row.name,
  );
}

test("fresh databases receive the complete v3 schema", () => {
  const db = new Database(":memory:");
  migrate(db);
  const tables = (
    db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as {
      name: string;
    }[]
  ).map((row) => row.name);
  for (const table of [
    "instances",
    "events",
    "tasks",
    "cases",
    "rules",
    "audit_logs",
    "users",
    "sessions",
  ]) {
    assert.ok(tables.includes(table));
  }
  assert.ok(columns(db, "events").includes("boot_id"));
  assert.ok(columns(db, "cases").includes("engine"));
  assert.ok(columns(db, "tasks").includes("diagnose_deadline_ts"));
  assert.ok(columns(db, "instances").includes("user_id"));
  assert.ok(columns(db, "instances").includes("token_hash"));
  assert.equal(db.pragma("user_version", { simple: true }), 3);
  db.close();
});

test("legacy databases are upgraded and duplicate event keys are collapsed", () => {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      instance_id TEXT NOT NULL,
      type TEXT NOT NULL,
      severity TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      ts INTEGER NOT NULL
    );
    INSERT INTO events (instance_id, type, severity, payload_json, ts)
    VALUES ('legacy', 'heartbeat', 'info', '{}', 1),
           ('legacy', 'heartbeat', 'info', '{}', 2);
  `);

  migrate(db);
  const rows = db.prepare("SELECT instance_id, boot_id, seq, source FROM events").all() as {
    instance_id: string;
    boot_id: string;
    seq: number;
    source: string;
  }[];
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.boot_id, "");
  assert.equal(rows[0]?.source, "sidecar");

  const index = db
    .prepare("SELECT sql FROM sqlite_master WHERE name='idx_events_instance_boot_seq'")
    .get() as { sql: string };
  assert.match(index.sql, /instance_id, boot_id, seq/);

  assert.throws(() => {
    db.prepare(
      "INSERT INTO events (instance_id, boot_id, type, severity, source, seq, payload_json, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run("legacy", "boot-a", "heartbeat", "info", "sidecar", 1, "{}", 1);
    db.prepare(
      "INSERT INTO events (instance_id, boot_id, type, severity, source, seq, payload_json, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run("legacy", "boot-a", "heartbeat", "info", "sidecar", 1, "{}", 2);
  });

  db.prepare(
    "INSERT INTO events (instance_id, boot_id, type, severity, source, seq, payload_json, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).run("legacy", "boot-b", "heartbeat", "info", "sidecar", 1, "{}", 3);
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS count FROM events").get() as { count: number })
      .count,
    3,
  );

  migrate(db);
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS count FROM events").get() as { count: number })
      .count,
    3,
  );
  db.close();
});
