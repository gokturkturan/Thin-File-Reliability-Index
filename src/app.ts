import { randomUUID } from 'node:crypto';
import express, { type ErrorRequestHandler, type Express } from 'express';
import { type BankingClient, UpstreamError } from './clients/bankingClient.js';
import { AppError } from './domain/errors.js';
import { type Logger, silentLogger } from './logger.js';
import { CategoryRepository } from './repositories/categoryRepository.js';
import type { Db } from './repositories/db.js';
import { SyncRunRepository } from './repositories/syncRunRepository.js';
import { TransactionRepository } from './repositories/transactionRepository.js';
import { reliabilityRoutes } from './routes/reliabilityRoutes.js';
import { syncRoutes } from './routes/syncRoutes.js';
import { ReliabilityService } from './services/reliabilityService.js';
import { SyncService } from './services/syncService.js';

export interface AppDeps {
  db: Db;
  client: BankingClient;
  syncDefaultFrom: string;
  now?: () => Date;
  log?: Logger;
}

/** Wires everything by hand; tests pass an in-memory DB and a client with a fake fetch. */
export function buildApp({ db, client, syncDefaultFrom, now = () => new Date(), log = silentLogger }: AppDeps): Express {
  const transactions = new TransactionRepository(db);
  const categories = new CategoryRepository(db);
  const syncRuns = new SyncRunRepository(db);
  const syncService = new SyncService({ db, client, transactions, categories, syncRuns, now, log });
  const reliabilityService = new ReliabilityService({ transactions, categories, syncRuns });

  const app = express();
  app.disable('x-powered-by');

  // Request id for correlating logs; echoed back to the caller.
  app.use((req, res, next) => {
    const requestId = req.get('x-request-id') ?? randomUUID();
    res.locals.requestId = requestId;
    res.setHeader('x-request-id', requestId);
    const started = performance.now();
    res.on('finish', () =>
      log.info(
        { requestId, method: req.method, path: req.path, status: res.statusCode, durationMs: Math.round(performance.now() - started) },
        'request completed',
      ),
    );
    next();
  });

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.use(syncRoutes({ syncService, defaultFrom: syncDefaultFrom, now }));
  app.use(reliabilityRoutes({ reliabilityService }));

  app.use((req, res) => {
    res.status(404).json({ error: { code: 'ROUTE_NOT_FOUND', message: `${req.method} ${req.path} does not exist` } });
  });

  // One error shape everywhere: { error: { code, message, details? } }.
  // Express 5 forwards errors thrown in async handlers here automatically.
  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    const requestId = res.locals.requestId as string;
    if (error instanceof AppError) {
      res.status(error.status).json({ error: { code: error.code, message: error.message, details: error.details } });
      return;
    }
    if (error instanceof UpstreamError) {
      log.error({ requestId, upstreamStatus: error.status, error: error.message }, 'Banking API failure');
      res.status(502).json({ error: { code: 'UPSTREAM_ERROR', message: 'Banking API request failed; the sync was not applied' } });
      return;
    }
    log.error({ requestId, error: error instanceof Error ? error.message : String(error) }, 'Unhandled error');
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Unexpected error' } });
  };
  app.use(errorHandler);

  return app;
}
