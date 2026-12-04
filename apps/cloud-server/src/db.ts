import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import Database from "better-sqlite3";
import { migrate } from "./migrate.ts";

const dataDir = resolve(process.env.CLAWOPS_DATA_DIR ?? "./data");
mkdirSync(dataDir, { recursive: true });

export const db = new Database(resolve(dataDir, "clawops.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
migrate(db);
