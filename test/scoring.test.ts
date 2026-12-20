import { describe, expect, it } from 'vitest';
import { computeReliability, coveragePoints, scoreBand } from '../src/domain/scoring.js';
import type { MerchantCategory, StoredTransaction } from '../src/domain/types.js';
import { user1001 } from './helpers.js';

const categories = user1001.categories as MerchantCategory[];
const SALARY = '9001';
const RENT = '6513';
const SAVINGS = '6540';

let seq = 0;
function tx(date: string, euros: number, categoryCode: string, accountType: 'checking' | 'savings' = 'checking'): StoredTransaction {
  seq += 1;
  return {
    id: `t${String(seq).padStart(4, '0')}`,
    accountId: accountType === 'savings' ? 'acc_sav' : 'acc_chk',
    accountType,
    userId: 'u1',
    date,
    amountCents: Math.round(euros * 100),
    categoryCode,
  };
}

const months = ['2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02'];
const asOf = '2026-02-20';

describe('computeReliability', () => {
  it('reproduces the metrics of the example response for user_1001 (golden test on recorded data)', () => {
    const txs: StoredTransaction[] = user1001.transactions.map((t) => ({
      id: t.id,
      accountId: t.account_id,
      accountType: t.account_id.endsWith('_sav') ? 'savings' : 'checking',
      userId: 'user_1001',
      date: t.date,
      amountCents: Math.round(t.amount * 100),
      categoryCode: t.merchant_category_code,
    }));

    const result = computeReliability({ transactions: txs, categories, asOf });

    expect(result.window).toEqual({ from: '2025-09-01', to: '2026-02-20' });
    expect(result.metrics).toMatchObject({
      income_regularity: 0.83, // February salary arrives on the 28th, after as_of
      income_coverage_ratio: 1.34,
      essential_payments_consistency: 0.89,
      good_months: 4,
      negative_balance_days: 54,
      late_fee_events: 1,
    });
    expect(result.reliabilityIndex).toBe(61);
    expect(result.scoreBand).toBe('MEDIUM');
  });

  it('does not count transfers into savings as income', () => {
    const txs = months.map((m) => tx(`${m}-05`, 2000, SAVINGS, 'savings'));
    const result = computeReliability({ transactions: txs, categories, asOf });
    expect(result.metrics.income_regularity).toBe(0);
    expect(result.components.income_regularity).toBe(0);
  });

  it('handles zero essential expenses and zero income without NaN or Infinity', () => {
    const onlyIncome = computeReliability({ transactions: [tx('2026-01-28', 3000, SALARY)], categories, asOf });
    expect(onlyIncome.metrics.income_coverage_ratio).toBeNull();
    expect(onlyIncome.components.income_coverage).toBe(0);

    const empty = computeReliability({ transactions: [], categories, asOf });
    expect(empty.reliabilityIndex).toBe(0);
    expect(empty.metrics.savings_rate).toBeNull();
    expect(empty.dataWarnings[0]).toContain('0/6 months');
    expect(JSON.stringify(empty)).not.toMatch(/NaN|Infinity/);
  });

  it('gives the same result regardless of the order transactions arrive in', () => {
    const txs = months.flatMap((m) => [tx(`${m}-28`, 3000, SALARY), tx(`${m}-01`, -1000, RENT), tx(`${m}-02`, -2500, '5812')]);
    const forward = computeReliability({ transactions: txs, categories, asOf });
    const reversed = computeReliability({ transactions: [...txs].reverse(), categories, asOf });
    expect(reversed).toEqual(forward);
    expect(forward.metrics.negative_balance_days).toBeGreaterThan(0);
  });

  it('only uses transactions inside the window, with both ends inclusive', () => {
    const txs = [tx('2025-08-31', 3000, SALARY), tx('2025-09-01', 3000, SALARY), tx('2026-02-20', 3000, SALARY), tx('2026-02-21', 3000, SALARY)];
    const result = computeReliability({ transactions: txs, categories, asOf });
    expect(result.metrics.income_regularity).toBe(0.33); // September and February only
  });

  it('takes essential categories from the dictionary, not from code', () => {
    const withExtra: MerchantCategory[] = [...categories, { code: '9999', name: 'Childcare', group: 'essential' }];
    const txs = months.map((m) => tx(`${m}-03`, -100, '9999'));
    expect(computeReliability({ transactions: txs, categories, asOf }).metrics.essential_payments_consistency).toBe(0);
    expect(computeReliability({ transactions: txs, categories: withExtra, asOf }).metrics.essential_payments_consistency).toBe(round2(6 / 42));
  });

  it('rewards moving money into savings and does not reward withdrawals', () => {
    const income = months.map((m) => tx(`${m}-01`, 3000, SALARY));
    const saving = computeReliability({ transactions: [...income, ...months.map((m) => tx(`${m}-02`, -600, SAVINGS))], categories, asOf });
    const withdrawing = computeReliability({ transactions: [...income, ...months.map((m) => tx(`${m}-02`, -600, SAVINGS, 'savings'))], categories, asOf });
    expect(saving.components.resilience.savings).toBe(25); // 20% of income saved
    expect(withdrawing.components.resilience.savings).toBe(0);
  });

  it('clamps the total at 0 when penalties dominate', () => {
    const txs = [tx('2025-09-01', -5000, '7995'), ...months.map((m) => tx(`${m}-10`, -25, '6012'))];
    const result = computeReliability({ transactions: txs, categories, asOf });
    expect(result.components.resilience.total).toBe(-20);
    expect(result.reliabilityIndex).toBe(0);
  });
});

describe('scoreBand', () => {
  it.each([
    [0, 'LOW'],
    [49, 'LOW'],
    [50, 'MEDIUM'],
    [74, 'MEDIUM'],
    [75, 'HIGH'],
    [100, 'HIGH'],
  ])('%i is %s', (score, band) => expect(scoreBand(score)).toBe(band));
});

describe('coveragePoints', () => {
  it('is monotonic, hits the documented anchors and caps at 25', () => {
    expect([0, 1, 2, 3, 10].map(coveragePoints)).toEqual([0, 15, 23, 25, 25]);
    const ratios = Array.from({ length: 60 }, (_, i) => i / 10);
    const points = ratios.map(coveragePoints);
    points.forEach((p, i) => i > 0 && expect(p).toBeGreaterThanOrEqual(points[i - 1]!));
  });
});

function round2(value: number) {
  return Math.round(value * 100) / 100;
}
