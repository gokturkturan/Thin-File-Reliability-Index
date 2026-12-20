import { scoringWindow, type IsoDate } from '../domain/dates.js';
import { AppError } from '../domain/errors.js';
import { computeReliability, MODEL_VERSION, type ReliabilityResult } from '../domain/scoring.js';
import type { CategoryRepository } from '../repositories/categoryRepository.js';
import type { SyncRunRepository } from '../repositories/syncRunRepository.js';
import type { TransactionRepository } from '../repositories/transactionRepository.js';
import { SUPPORTED_CURRENCY } from './syncService.js';

export interface ReliabilityResponse {
  user_id: string;
  as_of: IsoDate;
  window: ReliabilityResult['window'];
  currency: string;
  model_version: string;
  reliability_index: number;
  score_band: ReliabilityResult['scoreBand'];
  metrics: ReliabilityResult['metrics'];
  components: ReliabilityResult['components'];
  drivers: string[];
  data_warnings: string[];
}

export class ReliabilityService {
  constructor(
    private readonly deps: {
      transactions: TransactionRepository;
      categories: CategoryRepository;
      syncRuns: SyncRunRepository;
    },
  ) {}

  /** Reads only local data. Never calls the Banking API. */
  getReliability(userId: string, asOf: IsoDate): ReliabilityResponse {
    const { transactions, categories, syncRuns } = this.deps;
    const window = scoringWindow(asOf);

    const ranges = syncRuns.completedRanges(userId);
    if (ranges.length === 0) {
      throw new AppError(404, 'USER_NOT_SYNCED', `User ${userId} has no completed sync`);
    }
    if (!ranges.some((r) => r.from <= window.from && r.to >= window.to)) {
      throw new AppError(409, 'SYNC_COVERAGE_INSUFFICIENT', 'No completed sync covers the entire scoring window', {
        required_window: { from: window.from, to: window.to },
        completed_syncs: ranges,
      });
    }

    const result = computeReliability({
      transactions: transactions.listByUserAndRange(userId, window.from, window.to),
      categories: categories.list(),
      asOf,
    });

    return {
      user_id: userId,
      as_of: asOf,
      window: result.window,
      currency: SUPPORTED_CURRENCY,
      model_version: MODEL_VERSION,
      reliability_index: result.reliabilityIndex,
      score_band: result.scoreBand,
      metrics: result.metrics,
      components: result.components,
      drivers: result.drivers,
      data_warnings: result.dataWarnings,
    };
  }
}
