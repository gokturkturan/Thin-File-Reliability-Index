import type { IsoDate } from '../domain/dates.js';
import type { AccountType, StoredTransaction } from '../domain/types.js';
import type { Db } from './db.js';

export interface AccountRow {
  id: string;
  userId: string;
  type: AccountType;
  currency: string;
}

export class TransactionRepository {
  constructor(private readonly db: Db) {}

  upsertAccount(account: AccountRow): void {
    this.db
      .prepare(
        `INSERT INTO accounts (id, user_id, type, currency) VALUES (@id, @userId, @type, @currency)
         ON CONFLICT(id) DO UPDATE SET user_id = excluded.user_id, type = excluded.type, currency = excluded.currency`,
      )
      .run(account);
  }

  /** Inserts the transaction unless its id already exists. Returns true if it was new. */
  insertIfNew(tx: Omit<StoredTransaction, 'accountType'>): boolean {
    const result = this.db
      .prepare(
        `INSERT INTO transactions (id, account_id, user_id, date, amount_cents, category_code)
         VALUES (@id, @accountId, @userId, @date, @amountCents, @categoryCode)
         ON CONFLICT(id) DO NOTHING`,
      )
      .run(tx);
    return result.changes === 1;
  }

  listByUserAndRange(userId: string, from: IsoDate, to: IsoDate): StoredTransaction[] {
    return this.db
      .prepare(
        `SELECT t.id, t.account_id AS accountId, a.type AS accountType, t.user_id AS userId,
                t.date, t.amount_cents AS amountCents, t.category_code AS categoryCode
         FROM transactions t JOIN accounts a ON a.id = t.account_id
         WHERE t.user_id = ? AND t.date BETWEEN ? AND ?
         ORDER BY t.date, t.id`,
      )
      .all(userId, from, to) as StoredTransaction[];
  }
}
