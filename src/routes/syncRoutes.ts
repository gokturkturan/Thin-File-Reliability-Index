import { Router } from 'express';
import { parseIsoDate, todayUtc } from '../domain/dates.js';
import { AppError } from '../domain/errors.js';
import type { SyncService } from '../services/syncService.js';
import { queryParam } from './query.js';

export function syncRoutes(deps: { syncService: SyncService; defaultFrom: string; now: () => Date }): Router {
  const router = Router();

  router.post('/api/users/:userId/sync', async (req, res) => {
    const rawFrom = queryParam(req, 'from');
    const rawTo = queryParam(req, 'to');
    const from = rawFrom === undefined ? deps.defaultFrom : parseIsoDate(rawFrom);
    const to = rawTo === undefined ? todayUtc(deps.now()) : parseIsoDate(rawTo);
    if (!from || !to || from > to) {
      throw new AppError(400, 'INVALID_DATE_RANGE', 'from and to must be YYYY-MM-DD calendar dates with from <= to', {
        from: rawFrom ?? null,
        to: rawTo ?? null,
      });
    }
    res.json(await deps.syncService.sync(req.params.userId, from, to));
  });

  return router;
}
