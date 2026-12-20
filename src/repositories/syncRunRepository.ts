import type { IsoDate } from '../domain/dates.js';
import type { Db } from './db.js';

export interface SyncCounts {
  syncedAccounts: number;
  newTransactions: number;
  duplicateTransactions: number;
  rejectedTransactions: number;
}

export interface CompletedRange {
  from: IsoDate;
  to: IsoDate;
}

export class SyncRunRepository {
  constructor(private readonly db: Db) {}

  start(userId: string, from: IsoDate, to: IsoDate, startedAt: string): number {
    const result = this.db
      .prepare(`INSERT INTO sync_runs (user_id, from_date, to_date, status, started_at) VALUES (?, ?, ?, 'running', ?)`)
      .run(userId, from, to, startedAt);
    return Number(result.lastInsertRowid);
  }

  complete(runId: number, counts: SyncCounts, finishedAt: string): void {
    this.db
      .prepare(
        `UPDATE sync_runs SET status = 'completed', finished_at = ?, synced_accounts = ?, new_transactions = ?,
           duplicate_transactions = ?, rejected_transactions = ? WHERE id = ?`,
      )
      .run(finishedAt, counts.syncedAccounts, counts.newTransactions, counts.duplicateTransactions, counts.rejectedTransactions, runId);
  }

  fail(runId: number, error: string, finishedAt: string): void {
    this.db.prepare(`UPDATE sync_runs SET status = 'failed', finished_at = ?, error = ? WHERE id = ?`).run(finishedAt, error, runId);
  }

  completedRanges(userId: string): CompletedRange[] {
    return this.db
      .prepare(`SELECT from_date AS "from", to_date AS "to" FROM sync_runs WHERE user_id = ? AND status = 'completed' ORDER BY id`)
      .all(userId) as CompletedRange[];
  }
}
