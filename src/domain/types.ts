import type { IsoDate } from './dates.js';

export type CategoryGroup = 'essential' | 'discretionary' | 'high_risk' | 'savings' | 'cash' | 'income' | 'fees';

export interface MerchantCategory {
  code: string;
  name: string;
  group: CategoryGroup;
}

export type AccountType = 'checking' | 'savings';

/** A transaction as stored locally. Money is kept in integer cents. */
export interface StoredTransaction {
  id: string;
  accountId: string;
  accountType: AccountType;
  userId: string;
  date: IsoDate;
  /** Signed: negative is money leaving the account, positive is money arriving. */
  amountCents: number;
  categoryCode: string;
}
