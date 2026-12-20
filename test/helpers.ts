import { readFileSync } from 'node:fs';
import request from 'supertest';
import { buildApp } from '../src/app.js';
import { BankingClient } from '../src/clients/bankingClient.js';
import { openDb } from '../src/repositories/db.js';
import { fakeBankFetch, type FakeBankData, type FakeBankOptions } from './fakeBank.js';

export const user1001: FakeBankData = JSON.parse(readFileSync(new URL('./fixtures/user_1001.json', import.meta.url), 'utf8'));

export function testApp(data: FakeBankData = user1001, options: FakeBankOptions = {}) {
  const bank = fakeBankFetch(data, options);
  const db = openDb(':memory:');
  const client = new BankingClient({ baseUrl: 'http://bank.test/', apiKey: 'test', fetchImpl: bank.fetchImpl, sleep: async () => {} });
  const app = buildApp({ db, client, syncDefaultFrom: '2025-09-01', now: () => new Date('2027-06-30T12:00:00Z') });
  return { app, db, bank, http: request(app) };
}
