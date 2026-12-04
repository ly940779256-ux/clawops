import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import Database from "better-sqlite3";

const dataDir = resolve(process.env.CLAWOPS_DATA_DIR ?? "./data");
mkdirSync(dataDir, { recursive: true });

export const db = new Database(resolve(dataDir, "clawops.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS instances (
    instance_id TEXT PRIMARY KEY,
    last_heartbeat_ts INTEGER,
    status TEXT NOT NULL DEFAULT 'online',
    channels_json TEXT NOT NULL DEFAULT '[]',
    sidecar_json TEXT,
    boot_id TEXT,
    last_seq INTEGER NOT NULL DEFAULT 0,
    created_ts INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    instance_id TEXT NOT NULL,
    boot_id TEXT NOT NULL,
    type TEXT NOT NULL,
    severity TEXT NOT NULL,
    source TEXT NOT NULL,
    seq INTEGER NOT NULL,
    payload_json TEXT NOT NULL,
    ts INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tasks (
    task_id TEXT PRIMARY KEY,
    instance_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    signature_json TEXT NOT NULL,
    status TEXT NOT NULL,
    card_json TEXT,
    evidence_json TEXT,
    verification_json TEXT,
    result_detail TEXT,
    created_ts INTEGER NOT NULL,
    updated_ts INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS cases (
    case_id TEXT PRIMARY KEY,
    instance_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    signature_json TEXT NOT NULL,
    action TEXT NOT NULL,
    outcome TEXT NOT NULL,
    verification_ok INTEGER NOT NULL,
    elapsed_ms INTEGER NOT NULL,
    created_ts INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS rules (
    rule_id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    fingerprint TEXT,
    action TEXT NOT NULL,
    stage TEXT NOT NULL,
    sample_size INTEGER NOT NULL DEFAULT 0,
    success_rate REAL,
    created_ts INTEGER NOT NULL,
    promoted_ts INTEGER,
    note TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    instance_id TEXT NOT NULL,
    task_id TEXT,
    kind TEXT NOT NULL,
    summary TEXT NOT NULL,
    detail_json TEXT,
    ts INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_events_instance_boot_seq
    ON events (instance_id, boot_id, seq);
  CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks (status);
  CREATE INDEX IF NOT EXISTS idx_cases_fingerprint
    ON cases (fingerprint, created_ts);
  CREATE INDEX IF NOT EXISTS idx_audit_task ON audit_logs (task_id, id);
`);
