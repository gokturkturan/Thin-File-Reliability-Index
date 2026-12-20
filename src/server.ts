import { buildApp } from './app.js';
import { BankingClient } from './clients/bankingClient.js';
import { loadConfig } from './config.js';
import { jsonLogger } from './logger.js';
import { openDb } from './repositories/db.js';

const config = loadConfig();
const app = buildApp({
  db: openDb(config.dbPath),
  client: new BankingClient({ baseUrl: config.bankingApiBaseUrl, apiKey: config.bankingApiKey }),
  syncDefaultFrom: config.syncDefaultFrom,
  log: jsonLogger,
});

app.listen(config.port, () => jsonLogger.info({ port: config.port }, 'listening'));
