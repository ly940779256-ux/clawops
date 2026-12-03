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
    created_ts INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    instance_id TEXT NOT NULL,
    type TEXT NOT NULL,
    severity TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    ts INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tasks (
    task_id TEXT PRIMARY KEY,
    instance_id TEXT NOT NULL,
    scenario TEXT NOT NULL,
    status TEXT NOT NULL,
    card_json TEXT,
    result_detail TEXT,
    created_ts INTEGER NOT NULL,
    updated_ts INTEGER NOT NULL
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
`);
