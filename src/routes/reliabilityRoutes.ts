import { Router } from 'express';
import { parseIsoDate } from '../domain/dates.js';
import { AppError, invalidAsOf } from '../domain/errors.js';
import type { ReliabilityService } from '../services/reliabilityService.js';
import { queryParam } from './query.js';

export function reliabilityRoutes(deps: { reliabilityService: ReliabilityService }): Router {
  const router = Router();

  router.get('/api/users/:userId/reliability', (req, res) => {
    const asOfParam = queryParam(req, 'as_of');
    const legacyFrom = queryParam(req, 'from');
    // `as_of` is canonical. `from` is accepted as an alias because an earlier version of the
    // contract used it; if both are sent they must agree.
    if (asOfParam !== undefined && legacyFrom !== undefined && asOfParam !== legacyFrom) {
      throw new AppError(400, 'CONFLICTING_PARAMETERS', 'as_of and from were both given with different values');
    }
    const raw = asOfParam ?? legacyFrom;
    const asOf = parseIsoDate(raw);
    if (!asOf) throw invalidAsOf(raw);
    res.json(deps.reliabilityService.getReliability(req.params.userId, asOf));
  });

  return router;
}
