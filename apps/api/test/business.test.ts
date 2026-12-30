import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { resetLoginRateLimitForTests } from '../src/routes/auth';
import type { Env } from '../src/types';

interface SqliteDb {
  exec(sql: string): void;
  prepare(sql: string): {
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
    run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  };
}

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => SqliteDb };
const testDir = dirname(fileURLToPath(import.meta.url));

function createD1Adapter(sqlite: SqliteDb): D1Database {
  const makePrepared = (sql: string, params: unknown[] = []) => ({
    bind: (...bound: unknown[]) => makePrepared(sql, bound),
    first: async <T = Record<string, unknown>>() => {
      const stmt = sqlite.prepare(sql);
      const row = stmt.get(...(params as [])) as T | undefined;
      return row ?? null;
    },
    all: async <T = Record<string, unknown>>() => {
      const stmt = sqlite.prepare(sql);
      const results = stmt.all(...(params as [])) as T[];
      return { results, success: true, meta: {} } as D1Result<T>;
    },
    run: async () => {
      const stmt = sqlite.prepare(sql);
      const res = stmt.run(...(params as []));
      return {
        results: [],
        success: true,
        meta: { changes: Number(res.changes), last_row_id: Number(res.lastInsertRowid) },
      } as D1Result<never>;
    },
    raw: async () => [],
  });

  return {
    prepare: (sql: string) => makePrepared(sql),
    dump: async () => new ArrayBuffer(0),
    batch: async () => [],
    exec: async (sql: string) => {
      sqlite.exec(sql);
      return { count: 0, duration: 0 };
    },
  } as unknown as D1Database;
}

describe('Phase 5 API — Business Personalization Settings & RBAC', () => {
  let sqlite: SqliteDb;
  let env: Env;
  let ownerToken: string;
  let techToken: string;

  beforeEach(async () => {
    resetLoginRateLimitForTests();
    sqlite = new DatabaseSync(':memory:');
    for (const file of ['0001_init.sql', '0002_seed.sql', '0003_media.sql']) {
      sqlite.exec(readFileSync(resolve(testDir, `../migrations/${file}`), 'utf8'));
    }

    env = {
      DB: createD1Adapter(sqlite),
      APP_ENV: 'test',
      ALLOWED_ORIGINS: 'http://localhost:5173',
    };

    const ownerLogin = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'owner@apexdetail.demo', password: 'DemoOwner!2026' }),
      },
      env,
    );
    ownerToken = ((await ownerLogin.json()) as { token: string }).token;

    const techLogin = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'tech@apexdetail.demo', password: 'DemoTech!2026' }),
      },
      env,
    );
    techToken = ((await techLogin.json()) as { token: string }).token;
  });

  it('allows owner to personalize shop settings and enforces RBAC + validation', async () => {
    // Technician cannot change shop settings
    const techAttempt = await app.request(
      '/api/business/settings',
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${techToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Hacked Shop', country: 'UK', timezone: 'Europe/London', currency: 'GBP' }),
      },
      env,
    );
    expect(techAttempt.status).toBe(403);

    // Invalid timezone rejected
    const badTz = await app.request(
      '/api/business/settings',
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Apex UK', country: 'UK', timezone: 'Mars/Olympus', currency: 'GBP' }),
      },
      env,
    );
    expect(badTz.status).toBe(400);

    // Owner update succeeds and persists
    const okRes = await app.request(
      '/api/business/settings',
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Apex London Detailing',
          country: 'UK',
          timezone: 'Europe/London',
          currency: 'GBP',
          google_place_id: 'ChIJdd4hrwug2EcRmSrV3Vo6llI',
          booking_url: 'https://cal.com/apex-london',
          aftercare_tips: ['Hand wash only with pH neutral shampoo.'],
        }),
      },
      env,
    );
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as {
      business: { name: string; country: string; currency: string; timezone: string };
    };
    expect(body.business.name).toBe('Apex London Detailing');
    expect(body.business.country).toBe('UK');
    expect(body.business.currency).toBe('GBP');
    expect(body.business.timezone).toBe('Europe/London');
  });
});
