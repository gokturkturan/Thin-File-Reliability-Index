import type { ApiAccount, ApiCategory, ApiTransaction } from '../src/clients/bankingClient.js';

export interface FakeBankData {
  categories: ApiCategory[];
  accounts: ApiAccount[];
  transactions: ApiTransaction[];
}

export interface FakeBankOptions {
  pageSize?: number;
  /** Return this status for matching requests (by path prefix) the given number of times. */
  failures?: Array<{ pathIncludes: string; status: number; times: number }>;
}

/**
 * A fetch implementation that behaves like the Banking API: offset cursors, page size 15,
 * and deliberately unordered results.
 */
export function fakeBankFetch(data: FakeBankData, options: FakeBankOptions = {}) {
  const pageSize = options.pageSize ?? 15;
  const failures = (options.failures ?? []).map((f) => ({ ...f }));
  const calls: string[] = [];

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    calls.push(url.pathname + url.search);

    const failure = failures.find((f) => f.times > 0 && (url.pathname + url.search).includes(f.pathIncludes));
    if (failure) {
      failure.times -= 1;
      return json(failure.status, { error: 'injected failure' });
    }

    if (url.pathname === '/dictionaries/merchant-categories') return json(200, { categories: data.categories });

    const accountsMatch = /^\/users\/([^/]+)\/accounts$/.exec(url.pathname);
    if (accountsMatch) {
      const accounts = data.accounts.filter((a) => a.user_id === decodeURIComponent(accountsMatch[1]!));
      return accounts.length ? json(200, { accounts }) : json(404, { error: 'No accounts found' });
    }

    const txMatch = /^\/accounts\/([^/]+)\/transactions$/.exec(url.pathname);
    if (txMatch) {
      const from = url.searchParams.get('from');
      const to = url.searchParams.get('to');
      if (!from || !to) return json(400, { error: 'from and to query params required' });
      const all = data.transactions
        .filter((t) => t.account_id === txMatch[1] && t.date >= from && t.date <= to)
        // Unordered on purpose: interleave from both ends.
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((t, i, arr) => (i % 2 === 0 ? arr[i / 2]! : arr[arr.length - 1 - (i - 1) / 2]!));
      const cursor = url.searchParams.get('cursor');
      const offset = cursor ? (JSON.parse(Buffer.from(cursor, 'base64').toString()) as { offset: number }).offset : 0;
      const next = offset + pageSize < all.length ? Buffer.from(JSON.stringify({ offset: offset + pageSize })).toString('base64') : null;
      return json(200, { transactions: all.slice(offset, offset + pageSize), next_cursor: next });
    }

    return json(404, { error: 'not found' });
  };

  return { fetchImpl: fetchImpl as typeof fetch, calls };
}
