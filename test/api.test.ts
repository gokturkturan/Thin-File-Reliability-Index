import { describe, expect, it } from 'vitest';
import { testApp, user1001 } from './helpers.js';

type Http = ReturnType<typeof testApp>['http'];
const sync = (http: Http, query = '') => http.post(`/api/users/user_1001/sync${query}`);
const reliability = (http: Http, query: string) => http.get(`/api/users/user_1001/reliability${query}`);

describe('POST /api/users/:userId/sync', () => {
  it('stores every transaction across all pages and accounts', async () => {
    const { http } = testApp();
    const res = await sync(http, '?to=2027-06-30');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      user_id: 'user_1001',
      synced_accounts: 2,
      new_transactions: 631,
      duplicate_transactions: 0,
      rejected_transactions: 0,
      synced_from: '2025-09-01',
      synced_to: '2027-06-30',
    });
  });

  it('is idempotent: a second sync adds nothing and the score is unchanged', async () => {
    const { http } = testApp();
    await sync(http);
    const first = (await reliability(http, '?as_of=2026-02-20')).body;
    const again = (await sync(http)).body;
    expect(again).toMatchObject({ new_transactions: 0, duplicate_transactions: 631 });
    expect((await reliability(http, '?as_of=2026-02-20')).body).toEqual(first);
  });

  it('writes nothing when a page fails part-way, and the failed run does not count as coverage', async () => {
    const { http, db } = testApp(user1001, { failures: [{ pathIncludes: 'acc_1001_sav/transactions', status: 500, times: 99 }] });
    const res = await sync(http);
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('UPSTREAM_ERROR');
    expect(db.prepare('SELECT COUNT(*) AS n FROM transactions').get()).toEqual({ n: 0 });
    expect((await reliability(http, '?as_of=2026-02-20')).body.error.code).toBe('USER_NOT_SYNCED');
  });

  it('counts a transaction delivered twice within one sync as a duplicate', async () => {
    const repeated = structuredClone(user1001);
    repeated.transactions.push(structuredClone(repeated.transactions[0]!));
    const { http } = testApp(repeated);
    expect((await sync(http)).body).toMatchObject({ new_transactions: 631, duplicate_transactions: 1 });
  });

  it('rejects transactions whose type contradicts the sign of amount', async () => {
    const broken = structuredClone(user1001);
    broken.transactions[0]!.type = broken.transactions[0]!.amount < 0 ? 'credit' : 'debit';
    const { http } = testApp(broken);
    expect((await sync(http)).body).toMatchObject({ new_transactions: 630, rejected_transactions: 1 });
  });

  it('returns 404 for a user the Banking API does not know', async () => {
    const { http } = testApp();
    const res = await http.post('/api/users/user_9999/sync');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('USER_NOT_FOUND');
  });

  it('rejects an invalid date range', async () => {
    const { http } = testApp();
    for (const query of ['?from=2026-02-30', '?from=2026-03-01&to=2026-02-01']) {
      const res = await sync(http, query);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_DATE_RANGE');
    }
  });
});

describe('GET /api/users/:userId/reliability', () => {
  it('scores from local data only', async () => {
    const { http, bank } = testApp();
    await sync(http);
    const callsAfterSync = bank.calls.length;
    const res = await reliability(http, '?as_of=2026-02-20');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ user_id: 'user_1001', as_of: '2026-02-20', window: { from: '2025-09-01', to: '2026-02-20' }, reliability_index: 61, score_band: 'MEDIUM' });
    expect(bank.calls.length).toBe(callsAfterSync);
  });

  it.each(['?as_of=2026-02-30', '?as_of=2026-2-20', '?as_of=tomorrow', '?as_of=2026-02-20&as_of=2026-02-21', ''])('returns 400 for as_of %s', async (query) => {
    const { http } = testApp();
    await sync(http);
    const res = await reliability(http, query);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_AS_OF');
  });

  it('accepts the legacy `from` parameter as an alias for as_of', async () => {
    const { http } = testApp();
    await sync(http);
    expect((await reliability(http, '?from=2026-02-20')).body).toEqual((await reliability(http, '?as_of=2026-02-20')).body);
    expect((await reliability(http, '?as_of=2026-02-20&from=2026-01-20')).status).toBe(400);
  });

  it('returns 404 when the user has never been synced', async () => {
    const { http } = testApp();
    const res = await reliability(http, '?as_of=2026-02-20');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('USER_NOT_SYNCED');
  });

  it('returns 409 when no completed sync covers the whole window', async () => {
    const { http } = testApp();
    await sync(http, '?from=2025-10-01&to=2026-12-31');
    const res = await reliability(http, '?as_of=2026-02-20');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'SYNC_COVERAGE_INSUFFICIENT',
      details: { required_window: { from: '2025-09-01', to: '2026-02-20' }, completed_syncs: [{ from: '2025-10-01', to: '2026-12-31' }] },
    });
    // The same sync does cover a later window.
    expect((await reliability(http, '?as_of=2026-06-15')).status).toBe(200);
  });
});
