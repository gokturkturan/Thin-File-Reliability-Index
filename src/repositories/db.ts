import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export type Db = Database.Database;

// Schema is applied on startup. For this exercise that replaces a migration tool.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  type       TEXT NOT NULL,
  currency   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transactions (
  id             TEXT PRIMARY KEY,          -- upstream id: globally unique and immutable
  account_id     TEXT NOT NULL REFERENCES accounts(id),
  user_id        TEXT NOT NULL,
  date           TEXT NOT NULL,             -- UTC calendar date, YYYY-MM-DD
  amount_cents   INTEGER NOT NULL,          -- signed, integer cents
  category_code  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_transactions_user_date ON transactions(user_id, date);

CREATE TABLE IF NOT EXISTS merchant_categories (
  code       TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  grp        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id                 TEXT NOT NULL,
  from_date               TEXT NOT NULL,
  to_date                 TEXT NOT NULL,
  status                  TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
  started_at              TEXT NOT NULL,
  finished_at             TEXT,
  synced_accounts         INTEGER,
  new_transactions        INTEGER,
  duplicate_transactions  INTEGER,
  rejected_transactions   INTEGER,
  error                   TEXT
);
CREATE INDEX IF NOT EXISTS idx_sync_runs_user ON sync_runs(user_id, status);
`;

export function openDb(file: string): Db {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
}
