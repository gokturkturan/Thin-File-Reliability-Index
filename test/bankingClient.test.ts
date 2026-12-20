import { describe, expect, it } from 'vitest';
import { BankingClient, UpstreamError } from '../src/clients/bankingClient.js';
import { fakeBankFetch } from './fakeBank.js';
import { user1001 } from './helpers.js';

const client = (fetchImpl: typeof fetch, extra = {}) =>
  new BankingClient({ baseUrl: 'http://bank.test/', apiKey: 'k', fetchImpl, sleep: async () => {}, ...extra });

describe('BankingClient', () => {
  it('follows next_cursor until null and collects every page', async () => {
    const bank = fakeBankFetch(user1001);
    const txs = await client(bank.fetchImpl).getAllTransactions('acc_1001_chk', '2025-09-01', '2027-06-30');
    expect(txs).toHaveLength(613);
    expect(new Set(txs.map((t) => t.id)).size).toBe(613);
    expect(bank.calls.filter((c) => c.includes('/transactions'))).toHaveLength(41); // ceil(613 / 15)
  });

  it('retries 5xx with backoff, then succeeds', async () => {
    const bank = fakeBankFetch(user1001, { failures: [{ pathIncludes: '/dictionaries', status: 503, times: 2 }] });
    await expect(client(bank.fetchImpl).getCategories()).resolves.toHaveLength(17);
    expect(bank.calls).toHaveLength(3);
  });

  it('gives up after the retry budget', async () => {
    const bank = fakeBankFetch(user1001, { failures: [{ pathIncludes: '/dictionaries', status: 500, times: 10 }] });
    await expect(client(bank.fetchImpl).getCategories()).rejects.toBeInstanceOf(UpstreamError);
    expect(bank.calls).toHaveLength(3);
  });

  it('does not retry a 404 and reports an unknown user as null', async () => {
    const bank = fakeBankFetch(user1001);
    await expect(client(bank.fetchImpl).getAccounts('user_9999')).resolves.toBeNull();
    expect(bank.calls).toHaveLength(1);
  });

  it('stops when the API keeps returning the same cursor', async () => {
    const looping = (async () =>
      new Response(JSON.stringify({ transactions: [], next_cursor: 'same' }), { status: 200 })) as unknown as typeof fetch;
    await expect(client(looping).getAllTransactions('a', '2025-09-01', '2025-09-30')).rejects.toThrow(/loop/);
  });

  it('stops at the page safety cap', async () => {
    const bank = fakeBankFetch(user1001);
    await expect(client(bank.fetchImpl, { maxPagesPerAccount: 5 }).getAllTransactions('acc_1001_chk', '2025-09-01', '2027-06-30')).rejects.toThrow(
      /exceeded 5 pages/,
    );
  });
});
