import type { ApiAccount, ApiTransaction, BankingClient } from '../clients/bankingClient.js';
import { parseIsoDate, type IsoDate } from '../domain/dates.js';
import { AppError } from '../domain/errors.js';
import type { AccountType, CategoryGroup, StoredTransaction } from '../domain/types.js';
import type { CategoryRepository } from '../repositories/categoryRepository.js';
import type { Db } from '../repositories/db.js';
import type { Logger } from '../logger.js';
import type { SyncRunRepository } from '../repositories/syncRunRepository.js';
import type { TransactionRepository } from '../repositories/transactionRepository.js';

export interface SyncSummary {
  user_id: string;
  synced_accounts: number;
  new_transactions: number;
  duplicate_transactions: number;
  rejected_transactions: number;
  synced_from: IsoDate;
  synced_to: IsoDate;
}

export const SUPPORTED_CURRENCY = 'EUR';

type Validated = { ok: true; tx: Omit<StoredTransaction, 'accountType'> } | { ok: false; reason: string };

/**
 * Upstream data is checked before it is stored. `amount` (signed) is the single source of truth
 * for direction; `type` is redundant, so a record where the two disagree is rejected, not guessed.
 */
export function validateTransaction(raw: ApiTransaction, account: ApiAccount, from: IsoDate, to: IsoDate): Validated {
  if (raw.account_id !== account.id) return { ok: false, reason: 'account_mismatch' };
  if (raw.currency !== SUPPORTED_CURRENCY) return { ok: false, reason: 'unsupported_currency' };
  const date = parseIsoDate(raw.date);
  if (!date || date < from || date > to) return { ok: false, reason: 'invalid_or_out_of_range_date' };
  if (typeof raw.amount !== 'number' || !Number.isFinite(raw.amount)) return { ok: false, reason: 'invalid_amount' };
  if ((raw.type === 'debit' && raw.amount > 0) || (raw.type === 'credit' && raw.amount < 0)) {
    return { ok: false, reason: 'type_contradicts_amount_sign' };
  }
  if (!raw.merchant_category_code) return { ok: false, reason: 'missing_category' };
  return {
    ok: true,
    tx: {
      id: raw.id,
      accountId: account.id,
      userId: account.user_id,
      date,
      amountCents: Math.round(raw.amount * 100),
      categoryCode: raw.merchant_category_code,
    },
  };
}

export class SyncService {
  constructor(
    private readonly deps: {
      db: Db;
      client: BankingClient;
      transactions: TransactionRepository;
      categories: CategoryRepository;
      syncRuns: SyncRunRepository;
      now: () => Date;
      log: Logger;
    },
  ) {}

  /**
   * All-or-nothing: everything is fetched first and written in one DB transaction together with
   * the 'completed' sync run. A failure part-way leaves no partial data and a 'failed' run.
   */
  async sync(userId: string, from: IsoDate, to: IsoDate): Promise<SyncSummary> {
    const { db, client, transactions, categories, syncRuns, now, log } = this.deps;
    const runId = syncRuns.start(userId, from, to, now().toISOString());

    try {
      const dictionary = await client.getCategories();
      const accounts = await client.getAccounts(userId);
      if (!accounts) throw new AppError(404, 'USER_NOT_FOUND', `User ${userId} is not known to the Banking API`);

      const fetched: Array<{ account: ApiAccount; transactions: ApiTransaction[] }> = [];
      for (const account of accounts) {
        fetched.push({ account, transactions: await client.getAllTransactions(account.id, from, to) });
      }

      const accepted = new Map<string, Omit<StoredTransaction, 'accountType'>>();
      let duplicates = 0;
      const rejections: Record<string, number> = {};
      for (const { account, transactions: raws } of fetched) {
        for (const raw of raws) {
          const result = validateTransaction(raw, account, from, to);
          if (!result.ok) {
            rejections[result.reason] = (rejections[result.reason] ?? 0) + 1;
          } else if (accepted.has(result.tx.id)) {
            duplicates += 1; // same id seen twice within this sync (e.g. offset pagination drift)
          } else {
            accepted.set(result.tx.id, result.tx);
          }
        }
      }
      const rejected = Object.values(rejections).reduce((sum, n) => sum + n, 0);
      if (rejected > 0) log.warn({ userId, rejections }, 'Rejected invalid upstream transactions');

      const summary = db.transaction((): SyncSummary => {
        categories.replaceAll(dictionary.map((c) => ({ code: c.code, name: c.name, group: c.group as CategoryGroup })));
        for (const { account } of fetched) {
          transactions.upsertAccount({ id: account.id, userId, type: account.type as AccountType, currency: account.currency });
        }
        let inserted = 0;
        for (const tx of accepted.values()) {
          if (transactions.insertIfNew(tx)) inserted += 1;
          else duplicates += 1;
        }
        const counts = {
          syncedAccounts: accounts.length,
          newTransactions: inserted,
          duplicateTransactions: duplicates,
          rejectedTransactions: rejected,
        };
        syncRuns.complete(runId, counts, now().toISOString());
        return {
          user_id: userId,
          synced_accounts: counts.syncedAccounts,
          new_transactions: counts.newTransactions,
          duplicate_transactions: counts.duplicateTransactions,
          rejected_transactions: counts.rejectedTransactions,
          synced_from: from,
          synced_to: to,
        };
      })();
      return summary;
    } catch (error) {
      syncRuns.fail(runId, error instanceof Error ? error.message : String(error), now().toISOString());
      throw error;
    }
  }
}
