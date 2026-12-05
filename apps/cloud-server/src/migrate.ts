import type Database from "better-sqlite3";

const TABLES_SQL = `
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
    boot_id TEXT NOT NULL DEFAULT '',
    type TEXT NOT NULL,
    severity TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'sidecar',
    seq INTEGER NOT NULL DEFAULT 0,
    payload_json TEXT NOT NULL,
    ts INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tasks (
    task_id TEXT PRIMARY KEY,
    instance_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL DEFAULT '',
    signature_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL,
    card_json TEXT,
    evidence_json TEXT,
    engine TEXT,
    verification_json TEXT,
    result_detail TEXT,
    diagnose_dispatched INTEGER NOT NULL DEFAULT 0,
    repair_dispatched INTEGER NOT NULL DEFAULT 0,
    diagnose_deadline_ts INTEGER,
    repair_deadline_ts INTEGER,
    diagnose_attempts INTEGER NOT NULL DEFAULT 0,
    repair_attempts INTEGER NOT NULL DEFAULT 0,
    diagnose_command_id TEXT,
    repair_command_id TEXT,
    created_ts INTEGER NOT NULL,
    updated_ts INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS cases (
    case_id TEXT PRIMARY KEY,
    instance_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    signature_json TEXT NOT NULL,
    card_title TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    action_params_json TEXT NOT NULL DEFAULT '{}',
    engine TEXT NOT NULL DEFAULT 'template',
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
  CREATE TABLE IF NOT EXISTS users (
    user_id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    created_ts INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    created_ts INTEGER NOT NULL,
    expires_ts INTEGER NOT NULL
  );
`;

const INDEXES_SQL = `
  CREATE UNIQUE INDEX IF NOT EXISTS idx_events_instance_boot_seq
    ON events (instance_id, boot_id, seq);
  CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks (status);
  CREATE INDEX IF NOT EXISTS idx_cases_fingerprint
    ON cases (fingerprint, created_ts);
  CREATE INDEX IF NOT EXISTS idx_audit_task ON audit_logs (task_id, id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username
    ON users (username COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
  CREATE INDEX IF NOT EXISTS idx_instances_user ON instances (user_id);
`;

function columnExists(
  db: Database.Database,
  table: string,
  column: string,
): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as {
    name: string;
  }[];
  return rows.some((row) => row.name === column);
}

function ensureColumn(
  db: Database.Database,
  table: string,
  column: string,
  definition: string,
): void {
  if (!columnExists(db, table, column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function migrate(db: Database.Database): void {
  db.transaction(() => {
    db.exec(TABLES_SQL);

    ensureColumn(db, "instances", "sidecar_json", "TEXT");
    ensureColumn(db, "instances", "boot_id", "TEXT");
    ensureColumn(db, "instances", "last_seq", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn(db, "instances", "user_id", "TEXT");
    ensureColumn(db, "instances", "display_name", "TEXT NOT NULL DEFAULT ''");
    ensureColumn(db, "instances", "token_hash", "TEXT");
    ensureColumn(db, "instances", "token_rotated_ts", "INTEGER");

    ensureColumn(db, "events", "boot_id", "TEXT NOT NULL DEFAULT ''");
    ensureColumn(db, "events", "source", "TEXT NOT NULL DEFAULT 'sidecar'");
    ensureColumn(db, "events", "seq", "INTEGER NOT NULL DEFAULT 0");

    ensureColumn(db, "tasks", "fingerprint", "TEXT NOT NULL DEFAULT ''");
    ensureColumn(db, "tasks", "signature_json", "TEXT NOT NULL DEFAULT '{}'");
    ensureColumn(db, "tasks", "evidence_json", "TEXT");
    ensureColumn(db, "tasks", "engine", "TEXT");
    ensureColumn(db, "tasks", "verification_json", "TEXT");
    ensureColumn(db, "tasks", "diagnose_dispatched", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn(db, "tasks", "repair_dispatched", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn(db, "tasks", "diagnose_deadline_ts", "INTEGER");
    ensureColumn(db, "tasks", "repair_deadline_ts", "INTEGER");
    ensureColumn(db, "tasks", "diagnose_attempts", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn(db, "tasks", "repair_attempts", "INTEGER NOT NULL DEFAULT 0");
    ensureColumn(db, "tasks", "diagnose_command_id", "TEXT");
    ensureColumn(db, "tasks", "repair_command_id", "TEXT");

    ensureColumn(db, "cases", "card_title", "TEXT NOT NULL DEFAULT ''");
    ensureColumn(db, "cases", "action_params_json", "TEXT NOT NULL DEFAULT '{}'");
    ensureColumn(db, "cases", "engine", "TEXT NOT NULL DEFAULT 'template'");

    db.exec("DROP INDEX IF EXISTS idx_events_instance_seq");
    db.exec(`
      DELETE FROM events
      WHERE id NOT IN (
        SELECT MAX(id)
        FROM events
        GROUP BY instance_id, boot_id, seq
      )
    `);
    db.exec(INDEXES_SQL);
    db.pragma("user_version = 3");
  })();
}
