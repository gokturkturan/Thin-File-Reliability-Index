import { eachDay, monthKey, scoringWindow, WINDOW_MONTHS, type IsoDate } from './dates.js';
import type { CategoryGroup, MerchantCategory, StoredTransaction } from './types.js';

export const MODEL_VERSION = '1.0.0';

// Every tunable number of the model lives here, so a model change is a reviewable diff
// of this object plus a MODEL_VERSION bump.
const MODEL = {
  maxComponentPoints: 25,
  coverage: { atOneX: 15, atTwoX: 23, aboveTwoXSlope: 2 },
  savings: { fullPointsRate: 0.2, maxPoints: 25 },
  negativeBalance: { fullPenaltyDays: 90, maxPenalty: 10 },
  lateFees: { penaltyPerEvent: 2, maxPenalty: 5 },
  highRisk: { fullPenaltyShare: 0.1, maxPenalty: 5 },
} as const;

export type ScoreBand = 'LOW' | 'MEDIUM' | 'HIGH';

export interface ReliabilityResult {
  window: { from: IsoDate; to: IsoDate };
  reliabilityIndex: number;
  scoreBand: ScoreBand;
  metrics: {
    income_regularity: number;
    income_coverage_ratio: number | null;
    essential_payments_consistency: number;
    good_months: number;
    negative_balance_days: number;
    late_fee_events: number;
    savings_rate: number | null;
    high_risk_spending_share: number;
  };
  components: {
    income_regularity: number;
    income_coverage: number;
    essential_payments_consistency: number;
    resilience: { savings: number; negative_balance: number; late_fees: number; high_risk: number; total: number };
  };
  drivers: string[];
  /** Data-quality notes that do not change the score but matter to an analyst. */
  dataWarnings: string[];
}

const round2 = (value: number) => Math.round(value * 100) / 100;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const euros = (cents: number) => `€${(cents / 100).toFixed(2)}`;
const signed = (points: number) => (points > 0 ? `+${points}` : `${points}`);
/** Penalties are computed on magnitudes so Math.round never sees negative halves. */
const penalty = (magnitude: number, max: number) => 0 - Math.min(max, Math.round(magnitude));

export function scoreBand(score: number): ScoreBand {
  if (score >= 75) return 'HIGH';
  if (score >= 50) return 'MEDIUM';
  return 'LOW';
}

/**
 * Piecewise-linear and monotonic: 0x→0, 1x→15, 2x→23, then +2 per extra 1x up to 25.
 * Diminishing returns above 2x: covering essentials twice is already strong evidence.
 */
export function coveragePoints(ratio: number): number {
  const { atOneX, atTwoX, aboveTwoXSlope } = MODEL.coverage;
  let points: number;
  if (ratio <= 1) points = ratio * atOneX;
  else if (ratio <= 2) points = atOneX + (ratio - 1) * (atTwoX - atOneX);
  else points = atTwoX + (ratio - 2) * aboveTwoXSlope;
  return Math.round(clamp(points, 0, MODEL.maxComponentPoints));
}

/**
 * Money moved into savings: debits from a non-savings account and credits on a savings
 * account count as saving; debits on a savings account (withdrawals) count against it.
 */
function savingsContribution(tx: StoredTransaction): number {
  return tx.accountType === 'savings' ? tx.amountCents : -tx.amountCents;
}

export interface ScoringInput {
  transactions: StoredTransaction[];
  categories: MerchantCategory[];
  asOf: IsoDate;
}

/** Pure function: same transactions, dictionary and as_of always give the same result. */
export function computeReliability({ transactions, categories, asOf }: ScoringInput): ReliabilityResult {
  const window = scoringWindow(asOf);
  const groupOf = new Map<string, CategoryGroup>(categories.map((c) => [c.code, c.group]));
  const essentialCodes = categories.filter((c) => c.group === 'essential').map((c) => c.code);

  // Do not trust arrival order; sort so every derived value is order-independent.
  const txs = transactions
    .filter((tx) => tx.date >= window.from && tx.date <= window.to)
    .sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date < b.date ? -1 : 1));

  const incomeByMonth = new Map<string, number>();
  const essentialByMonth = new Map<string, number>();
  const essentialCategoryMonths = new Set<string>();
  const netByDay = new Map<IsoDate, number>();
  let totalIncome = 0;
  let totalEssential = 0;
  let totalSpending = 0;
  let highRiskSpending = 0;
  let netSavings = 0;
  let lateFeeEvents = 0;

  for (const tx of txs) {
    const month = monthKey(tx.date);
    const group = groupOf.get(tx.categoryCode);
    netByDay.set(tx.date, (netByDay.get(tx.date) ?? 0) + tx.amountCents);

    // Only the income group is income. Other credits (e.g. transfers into savings) are not.
    if (group === 'income' && tx.amountCents > 0) {
      totalIncome += tx.amountCents;
      incomeByMonth.set(month, (incomeByMonth.get(month) ?? 0) + tx.amountCents);
    }
    if (group === 'essential') {
      essentialCategoryMonths.add(`${tx.categoryCode}|${month}`);
      if (tx.amountCents < 0) {
        totalEssential += -tx.amountCents;
        essentialByMonth.set(month, (essentialByMonth.get(month) ?? 0) - tx.amountCents);
      }
    }
    if (group === 'savings') netSavings += savingsContribution(tx);
    // Moving money into or out of savings is not spending.
    if (tx.amountCents < 0 && group !== 'savings') totalSpending += -tx.amountCents;
    if (group === 'high_risk' && tx.amountCents < 0) highRiskSpending += -tx.amountCents;
    if (group === 'fees') lateFeeEvents += 1;
  }

  // A) Income regularity
  const monthsWithIncome = window.months.filter((m) => (incomeByMonth.get(m) ?? 0) > 0).length;
  const incomeRegularity = monthsWithIncome / WINDOW_MONTHS;
  const incomeRegularityPoints = Math.round(incomeRegularity * MODEL.maxComponentPoints);

  // B) Income coverage. Without observed essential expenses the ratio is undefined; we award
  // 0 points rather than guess, and say so in the drivers.
  const coverageRatio = totalEssential > 0 ? totalIncome / totalEssential : null;
  const coveragePts = coverageRatio === null ? 0 : coveragePoints(coverageRatio);

  // C) Essential payments consistency, with essential categories taken from the dictionary.
  const consistencyDenominator = WINDOW_MONTHS * essentialCodes.length;
  const consistency = consistencyDenominator > 0 ? essentialCategoryMonths.size / consistencyDenominator : 0;
  const consistencyPoints = Math.round(consistency * MODEL.maxComponentPoints);

  // D) Resilience
  const savingsRate = totalIncome > 0 ? netSavings / totalIncome : null;
  const savingsPoints =
    savingsRate !== null && savingsRate > 0
      ? Math.min(MODEL.savings.maxPoints, Math.round((savingsRate / MODEL.savings.fullPointsRate) * MODEL.savings.maxPoints))
      : 0;

  // Estimated: account balances from the Banking API do not reconcile with the ledger, so the
  // running balance starts at 0 on the first day of the window across all of the user's accounts.
  let balance = 0;
  let negativeBalanceDays = 0;
  for (const day of eachDay(window.from, window.to)) {
    balance += netByDay.get(day) ?? 0;
    if (balance < 0) negativeBalanceDays += 1;
  }
  const negativeBalancePoints = penalty(
    (negativeBalanceDays / MODEL.negativeBalance.fullPenaltyDays) * MODEL.negativeBalance.maxPenalty,
    MODEL.negativeBalance.maxPenalty,
  );
  const lateFeePoints = penalty(lateFeeEvents * MODEL.lateFees.penaltyPerEvent, MODEL.lateFees.maxPenalty);
  const highRiskShare = totalSpending > 0 ? highRiskSpending / totalSpending : 0;
  const highRiskPoints = penalty((highRiskShare / MODEL.highRisk.fullPenaltyShare) * MODEL.highRisk.maxPenalty, MODEL.highRisk.maxPenalty);
  const resilience = savingsPoints + negativeBalancePoints + lateFeePoints + highRiskPoints;

  const goodMonths = window.months.filter((m) => {
    const income = incomeByMonth.get(m) ?? 0;
    return income > 0 && income >= (essentialByMonth.get(m) ?? 0);
  }).length;

  // Thin-file users often have short histories. Make "no data" visible instead of letting it
  // read like "bad behaviour".
  const dataWarnings: string[] = [];
  const monthsWithTransactions = window.months.filter((m) => txs.some((tx) => monthKey(tx.date) === m)).length;
  if (monthsWithTransactions < WINDOW_MONTHS) {
    dataWarnings.push(
      `Only ${monthsWithTransactions}/${WINDOW_MONTHS} months in the window contain any transactions; the score reflects limited history`,
    );
  }
  if (essentialCodes.length === 0) dataWarnings.push('The category dictionary has no essential categories');

  const reliabilityIndex = clamp(incomeRegularityPoints + coveragePts + consistencyPoints + resilience, 0, 100);

  const drivers: Array<{ points: number; text: string }> = [
    { points: incomeRegularityPoints, text: `Income present in ${monthsWithIncome}/${WINDOW_MONTHS} months` },
    {
      points: coveragePts,
      text:
        coverageRatio === null
          ? 'No essential expenses observed, so income coverage cannot be assessed'
          : coverageRatio >= 1
            ? `Income covers essential expenses (${round2(coverageRatio)}x)`
            : `Income does not cover essential expenses (${round2(coverageRatio)}x)`,
    },
    {
      points: consistencyPoints,
      text: `Essential payments present in ${essentialCategoryMonths.size}/${consistencyDenominator} category-months`,
    },
    {
      points: savingsPoints,
      text:
        savingsRate === null
          ? 'No income observed, so savings behaviour cannot be assessed'
          : netSavings > 0
            ? `Net savings of ${euros(netSavings)} (${Math.round(savingsRate * 100)}% of income)`
            : netSavings < 0
              ? `Net withdrawals from savings of ${euros(-netSavings)}`
              : 'No savings activity',
    },
    { points: negativeBalancePoints, text: `Estimated ${negativeBalanceDays} day(s) with a negative running balance` },
    { points: lateFeePoints, text: `${lateFeeEvents} late fee event(s)` },
    { points: highRiskPoints, text: `${Math.round(highRiskShare * 100)}% of spending in high-risk categories` },
  ];

  return {
    window: { from: window.from, to: window.to },
    reliabilityIndex,
    scoreBand: scoreBand(reliabilityIndex),
    metrics: {
      income_regularity: round2(incomeRegularity),
      income_coverage_ratio: coverageRatio === null ? null : round2(coverageRatio),
      essential_payments_consistency: round2(consistency),
      good_months: goodMonths,
      negative_balance_days: negativeBalanceDays,
      late_fee_events: lateFeeEvents,
      savings_rate: savingsRate === null ? null : round2(savingsRate),
      high_risk_spending_share: round2(highRiskShare),
    },
    components: {
      income_regularity: incomeRegularityPoints,
      income_coverage: coveragePts,
      essential_payments_consistency: consistencyPoints,
      resilience: {
        savings: savingsPoints,
        negative_balance: negativeBalancePoints,
        late_fees: lateFeePoints,
        high_risk: highRiskPoints,
        total: resilience,
      },
    },
    // Stable order: biggest absolute impact first, ties keep the component order above.
    drivers: drivers
      .map((d, index) => ({ ...d, index }))
      .sort((a, b) => Math.abs(b.points) - Math.abs(a.points) || a.index - b.index)
      .map((d) => `${d.text} (${signed(d.points)})`),
    dataWarnings,
  };
}
