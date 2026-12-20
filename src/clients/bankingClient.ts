import type { IsoDate } from '../domain/dates.js';

/** Shapes as documented in the Banking API OpenAPI spec. */
export interface ApiAccount {
  id: string;
  user_id: string;
  type: string;
  currency: string;
  balance: number;
  name: string;
}

export interface ApiTransaction {
  id: string;
  account_id: string;
  amount: number;
  currency: string;
  date: string;
  description: string;
  merchant_category_code: string;
  merchant_name: string;
  type: 'debit' | 'credit';
}

export interface ApiCategory {
  code: string;
  name: string;
  group: string;
}

interface TransactionPage {
  transactions: ApiTransaction[];
  next_cursor: string | null;
}

export class UpstreamError extends Error {
  constructor(
    message: string,
    /** HTTP status from the Banking API, or null for network errors and timeouts. */
    readonly status: number | null,
  ) {
    super(message);
    this.name = 'UpstreamError';
  }
}

export interface BankingClientOptions {
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
  maxRetries?: number;
  /** Safety cap for the cursor loop; real accounts here need fewer than 50 pages. */
  maxPagesPerAccount?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

const isRetryable = (status: number | null) => status === null || status === 429 || status >= 500;

export class BankingClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly maxPages: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: BankingClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 5_000;
    this.maxRetries = options.maxRetries ?? 2;
    this.maxPages = options.maxPagesPerAccount ?? 1_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** Returns null when the Banking API does not know the user (HTTP 404). */
  async getAccounts(userId: string): Promise<ApiAccount[] | null> {
    try {
      const body = await this.get<{ accounts: ApiAccount[] }>(`/users/${encodeURIComponent(userId)}/accounts`);
      return body.accounts;
    } catch (error) {
      if (error instanceof UpstreamError && error.status === 404) return null;
      throw error;
    }
  }

  async getCategories(): Promise<ApiCategory[]> {
    const body = await this.get<{ categories: ApiCategory[] }>('/dictionaries/merchant-categories');
    return body.categories;
  }

  /** Follows next_cursor until it is null. Makes no assumption about ordering. */
  async getAllTransactions(accountId: string, from: IsoDate, to: IsoDate): Promise<ApiTransaction[]> {
    const transactions: ApiTransaction[] = [];
    const seenCursors = new Set<string>();
    let cursor: string | null = null;

    for (let page = 0; page < this.maxPages; page++) {
      const query = new URLSearchParams({ from, to });
      if (cursor) query.set('cursor', cursor);
      const body: TransactionPage = await this.get(`/accounts/${encodeURIComponent(accountId)}/transactions?${query}`);
      transactions.push(...body.transactions);

      cursor = body.next_cursor;
      if (!cursor) return transactions;
      if (seenCursors.has(cursor)) throw new UpstreamError(`Pagination loop detected for account ${accountId}`, null);
      seenCursors.add(cursor);
    }
    throw new UpstreamError(`Pagination exceeded ${this.maxPages} pages for account ${accountId}`, null);
  }

  private async get<T>(path: string): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.getOnce<T>(path);
      } catch (error) {
        const retryable = error instanceof UpstreamError && isRetryable(error.status);
        if (!retryable || attempt >= this.maxRetries) throw error;
        await this.sleep(200 * 2 ** attempt);
      }
    }
  }

  private async getOnce<T>(path: string): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        headers: { Authorization: `Bearer ${this.options.apiKey}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const reason = error instanceof Error && error.name === 'TimeoutError' ? 'timed out' : 'failed';
      throw new UpstreamError(`Banking API request ${reason}: GET ${path.split('?')[0]}`, null);
    }
    if (!response.ok) {
      throw new UpstreamError(`Banking API returned ${response.status} for GET ${path.split('?')[0]}`, response.status);
    }
    return (await response.json()) as T;
  }
}
