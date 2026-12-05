import {
  createHash,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import type Database from "better-sqlite3";

export interface AuthUser {
  user_id: string;
  username: string;
}

export interface SessionRecord {
  token: string;
  user: AuthUser;
  expires_ts: number;
}

const SESSION_TTL_SEC = 30 * 24 * 60 * 60;
const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_LENGTH = 128;
const USERNAME_PATTERN = /^[A-Za-z0-9_-]{3,32}$/;

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newInstanceToken(): string {
  return `clw_${randomBytes(32).toString("base64url")}`;
}

function passwordHash(password: string, salt: string): string {
  return scryptSync(password, salt, 64).toString("hex");
}

export function validateCredentials(
  username: string,
  password: string,
): string | null {
  if (!USERNAME_PATTERN.test(username)) {
    return "username must be 3-32 characters using letters, numbers, _ or -";
  }
  if (
    password.length < PASSWORD_MIN_LENGTH ||
    password.length > PASSWORD_MAX_LENGTH
  ) {
    return `password must be ${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} characters`;
  }
  return null;
}

export class CloudAuth {
  private readonly db: Database.Database;
  private readonly now: () => number;

  constructor(
    db: Database.Database,
    options: { now?: () => number } = {},
  ) {
    this.db = db;
    this.now = options.now ?? (() => Math.floor(Date.now() / 1000));
  }

  createUser(username: string, password: string): AuthUser | null {
    if (validateCredentials(username, password)) return null;
    const userId = `usr-${randomUUID().slice(0, 12)}`;
    const salt = randomBytes(16).toString("hex");
    try {
      this.db
        .prepare(
          `INSERT INTO users (user_id, username, password_hash, password_salt, created_ts)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(
          userId,
          username,
          passwordHash(password, salt),
          salt,
          this.now(),
        );
    } catch (error) {
      if (
        error instanceof Error &&
        /UNIQUE constraint failed/i.test(error.message)
      ) {
        return null;
      }
      throw error;
    }
    return { user_id: userId, username };
  }

  authenticate(
    username: string,
    password: string,
  ): AuthUser | null {
    const row = this.db
      .prepare("SELECT * FROM users WHERE username = ? COLLATE NOCASE")
      .get(username) as
      | {
          user_id: string;
          username: string;
          password_hash: string;
          password_salt: string;
        }
      | undefined;
    if (!row) return null;
    const expected = Buffer.from(row.password_hash, "hex");
    const actual = Buffer.from(
      passwordHash(password, row.password_salt),
      "hex",
    );
    if (
      expected.length !== actual.length ||
      !timingSafeEqual(expected, actual)
    ) {
      return null;
    }
    return { user_id: row.user_id, username: row.username };
  }

  isFirstUser(userId: string): boolean {
    const row = this.db
      .prepare("SELECT user_id FROM users ORDER BY created_ts ASC, rowid ASC LIMIT 1")
      .get() as { user_id: string } | undefined;
    return row?.user_id === userId;
  }

  createSession(user: AuthUser): SessionRecord {
    const token = randomBytes(32).toString("base64url");
    const expires = this.now() + SESSION_TTL_SEC;
    this.db
      .prepare(
        `INSERT INTO sessions (token_hash, user_id, created_ts, expires_ts)
         VALUES (?, ?, ?, ?)`,
      )
      .run(hashToken(token), user.user_id, this.now(), expires);
    return { token, user, expires_ts: expires };
  }

  resolveSession(token: string | null): AuthUser | null {
    if (!token) return null;
    const row = this.db
      .prepare(
        `SELECT u.user_id, u.username, s.expires_ts
         FROM sessions s JOIN users u ON u.user_id = s.user_id
         WHERE s.token_hash = ?`,
      )
      .get(hashToken(token)) as
      | { user_id: string; username: string; expires_ts: number }
      | undefined;
    if (!row) return null;
    if (Number(row.expires_ts) <= this.now()) {
      this.db
        .prepare("DELETE FROM sessions WHERE token_hash = ?")
        .run(hashToken(token));
      return null;
    }
    return { user_id: row.user_id, username: row.username };
  }

  deleteSession(token: string | null): void {
    if (!token) return;
    this.db
      .prepare("DELETE FROM sessions WHERE token_hash = ?")
      .run(hashToken(token));
  }

  pruneExpiredSessions(): number {
    const result = this.db
      .prepare("DELETE FROM sessions WHERE expires_ts <= ?")
      .run(this.now());
    return result.changes;
  }
}

export const SESSION_COOKIE = "clawops_session";
export { SESSION_TTL_SEC };
