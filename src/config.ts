import { parseIsoDate, type IsoDate } from './domain/dates.js';

export interface Config {
  port: number;
  bankingApiBaseUrl: string;
  bankingApiKey: string;
  dbPath: string;
  syncDefaultFrom: IsoDate;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const syncDefaultFrom = parseIsoDate(env.SYNC_DEFAULT_FROM ?? '2025-09-01');
  if (!syncDefaultFrom) throw new Error('SYNC_DEFAULT_FROM must be a YYYY-MM-DD date');
  return {
    port: Number(env.PORT ?? 3000),
    bankingApiBaseUrl: required(env, 'BANKING_API_BASE_URL'),
    bankingApiKey: required(env, 'BANKING_API_KEY'),
    dbPath: env.DB_PATH ?? './data/reliability.db',
    syncDefaultFrom,
  };
}
