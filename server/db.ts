// SQLite database (built into Node.js, no additional library).
// One file: data/blitzquiz.db. Backup (also while the app is running): npm run backup
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Database = DatabaseSync;

/**
 * Schema migrations. Each step runs exactly once (progress is stored in PRAGMA user_version).
 * Always append new changes as a NEW entry – never modify existing ones.
 */
const MIGRATIONS: string[] = [
  // 1: base schema
  `
  CREATE TABLE users (
    id                   TEXT PRIMARY KEY,
    username             TEXT NOT NULL,
    username_key         TEXT NOT NULL UNIQUE,            -- lowercase, for unique names
    password_hash        TEXT NOT NULL,
    role                 TEXT NOT NULL CHECK (role IN ('user', 'admin')),
    created_at           TEXT NOT NULL,
    last_login_at        TEXT,
    disabled             INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1)),
    sessions_valid_after INTEGER NOT NULL DEFAULT 0,
    media_bytes          INTEGER NOT NULL DEFAULT 0
  ) STRICT;

  CREATE TABLE sessions (
    id_hash      TEXT PRIMARY KEY,                          -- SHA-256 of the cookie token
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at   INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    expires_at   INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX sessions_by_user ON sessions(user_id);

  CREATE TABLE invites (
    id         TEXT PRIMARY KEY,
    code_hash  TEXT NOT NULL UNIQUE,
    note       TEXT NOT NULL,
    created_by TEXT,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    uses_left  INTEGER NOT NULL CHECK (uses_left >= 0)
  ) STRICT;

  CREATE TABLE password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE quizzes (
    id           TEXT PRIMARY KEY,
    owner_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title        TEXT NOT NULL,
    description  TEXT NOT NULL,
    visibility   TEXT NOT NULL CHECK (visibility IN ('private', 'link')),
    questions    TEXT NOT NULL CHECK (json_valid(questions)), -- questions as a JSON document
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    last_used_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX quizzes_by_owner ON quizzes(owner_id, updated_at DESC);
  `,
];

export function openDatabase(file: string): Database {
  const memory = file === ':memory:';
  if (!memory) fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  if (!memory) fs.chmodSync(file, 0o600); // readable only by the owning user
  db.exec(`
    PRAGMA journal_mode = WAL;      -- concurrent reads/writes (e.g. emergency script while the app runs)
    PRAGMA synchronous = FULL;      -- safely on disk after every commit
    PRAGMA foreign_keys = ON;       -- deleting an account also deletes its sessions & quizzes
    PRAGMA busy_timeout = 5000;     -- wait briefly instead of failing while another process writes
    PRAGMA trusted_schema = OFF;
  `);
  migrate(db);
  return db;
}

function migrate(db: Database): void {
  const current = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  if (current > MIGRATIONS.length)
    throw new Error(`The database was created by a newer version of the app (schema ${current}). Please update the app.`);
  for (let v = current; v < MIGRATIONS.length; v++) {
    transaction(db, () => {
      db.exec(MIGRATIONS[v]!);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
}

const depth = new WeakMap<Database, number>();

/** Runs fn atomically: either all changes or none. Nested calls use savepoints. */
export function transaction<T>(db: Database, fn: () => T): T {
  const level = depth.get(db) ?? 0;
  const savepoint = `sp${level}`;
  db.exec(level === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${savepoint}`);
  depth.set(db, level + 1);
  try {
    const result = fn();
    db.exec(level === 0 ? 'COMMIT' : `RELEASE ${savepoint}`);
    return result;
  } catch (err) {
    db.exec(level === 0 ? 'ROLLBACK' : `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
    throw err;
  } finally {
    depth.set(db, level);
  }
}

export const databaseFile = (dataDir: string) => path.join(dataDir, 'blitzquiz.db');
