import { describe, expect, it } from 'vitest';
import { eachDay, parseIsoDate, scoringWindow } from '../src/domain/dates.js';

describe('parseIsoDate', () => {
  it.each(['2026-02-20', '2024-02-29', '2000-02-29', '2026-12-31'])('accepts %s', (value) => {
    expect(parseIsoDate(value)).toBe(value);
  });

  it.each(['2026-02-30', '2025-02-29', '1900-02-29', '2026-13-01', '2026-00-10', '2026-04-31', '2026-2-5', '20260220', '2026-02-20T00:00:00Z', '', 'abc', undefined, 20260220])(
    'rejects %s',
    (value) => {
      expect(parseIsoDate(value)).toBeNull();
    },
  );
});

describe('scoringWindow', () => {
  it('takes the as_of month plus the five preceding months, across a year boundary', () => {
    expect(scoringWindow('2026-02-20')).toEqual({
      from: '2025-09-01',
      to: '2026-02-20',
      months: ['2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02'],
    });
  });

  it.each([
    ['2026-01-01', '2025-08-01'],
    ['2026-06-30', '2026-01-01'],
    ['2026-12-31', '2026-07-01'],
    ['2028-02-29', '2027-09-01'],
  ])('as_of %s starts the window on %s', (asOf, from) => {
    expect(scoringWindow(asOf).from).toBe(from);
    expect(scoringWindow(asOf).to).toBe(asOf);
  });
});

describe('eachDay', () => {
  it('walks month ends and leap days', () => {
    expect(eachDay('2028-02-27', '2028-03-01')).toEqual(['2028-02-27', '2028-02-28', '2028-02-29', '2028-03-01']);
    expect(eachDay('2025-12-31', '2026-01-01')).toEqual(['2025-12-31', '2026-01-01']);
  });

  it('counts the days of the example window', () => {
    expect(eachDay('2025-09-01', '2026-02-20')).toHaveLength(173);
  });
});
