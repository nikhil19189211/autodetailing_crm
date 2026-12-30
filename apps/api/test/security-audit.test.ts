import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { resolvePublicAppOrigin } from '../src/lib/http';
import { resetLoginRateLimitForTests } from '../src/routes/auth';
import { resetQuoteRateLimitForTests } from '../src/routes/public';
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
    batch: async (stmts: D1PreparedStatement[]) => {
      const results: D1Result[] = [];
      for (const s of stmts) {
        results.push(await s.run());
      }
      return results;
    },
    exec: async (sql: string) => {
      sqlite.exec(sql);
      return { count: 0, duration: 0 };
    },
  } as unknown as D1Database;
}

describe('Security Audit & Penetration Regression Tests', () => {
  let sqlite: SqliteDb;
  let env: Env;
  let ownerToken: string;

  beforeEach(async () => {
    resetLoginRateLimitForTests();
    resetQuoteRateLimitForTests();
    sqlite = new DatabaseSync(':memory:');
    for (const file of ['0001_init.sql', '0002_seed.sql', '0003_media.sql']) {
      sqlite.exec(readFileSync(resolve(testDir, `../migrations/${file}`), 'utf8'));
    }

    env = {
      DB: createD1Adapter(sqlite),
      APP_ENV: 'test',
      PUBLIC_APP_URL: 'http://localhost:5173',
      ALLOWED_ORIGINS: 'http://localhost:5173',
    };

    const loginRes = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'owner@apexdetail.demo', password: 'DemoOwner!2026' }),
      },
      env,
    );
    ownerToken = ((await loginRes.json()) as { token: string }).token;
  });

  it('blocks external tracking URLs in photo_url on issue creation', async () => {
    const res = await app.request(
      '/api/jobs/job_01/issues',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'External URL SSRF/Tracking PoC',
          description: 'Should reject third-party domain',
          photo_url: 'https://evil.example.com/pixel.png',
          amount_cents: 5000,
        }),
      },
      env,
    );
    expect(res.status).toBe(400);
  });

  it('blocks cross-job source_issue_id tampering on invoice update', async () => {
    // Create an issue on job_01
    const issRes = await app.request(
      '/api/jobs/job_01/issues',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Rim Repair',
          description: 'Scuff',
          amount_cents: 10000,
        }),
      },
      env,
    );
    const job1IssueId = ((await issRes.json()) as { issues: { id: string }[] }).issues[0].id;

    // Attempt to link job_01 issue into job_02 invoice
    const tamperRes = await app.request(
      '/api/jobs/job_02/invoice',
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [{ description: 'Tampered', amount_cents: 1000, source_issue_id: job1IssueId }],
          discount_cents: 0,
          tax_cents: 0,
          payment_status: 'unpaid',
        }),
      },
      env,
    );
    expect(tamperRes.status).toBe(400);
  });

  it('prevents Host-header poisoning when resolving public app origin', () => {
    const safeFromEnv = resolvePublicAppOrigin(env, 'https://evil.attacker.com/api/public/quote/apex-detailing');
    expect(safeFromEnv).toBe('http://localhost:5173');

    const noEnv = { ...env, PUBLIC_APP_URL: undefined };
    const safeFallback = resolvePublicAppOrigin(noEnv, 'https://evil.attacker.com/api/public/quote/apex-detailing');
    expect(safeFallback).toBe('http://localhost:5173');
  });

  it('rejects malformed emails, Google Place ID injections, and invalid unsubscribe/media tokens', async () => {
    const badLoginEmail = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'bad@', password: 'DemoOwner!2026' }),
      },
      env,
    );
    expect(badLoginEmail.status).toBe(400);

    const badPlaceId = await app.request(
      '/api/business/settings',
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Apex Detailing',
          country: 'US',
          timezone: 'America/Chicago',
          currency: 'USD',
          google_place_id: 'ChIJ" onload="alert(1)',
        }),
      },
      env,
    );
    expect(badPlaceId.status).toBe(400);

    const badUnsub = await app.request('/unsubscribe/short', {}, env);
    expect(badUnsub.status).toBe(404);

    const badMedia = await app.request('/api/public/media/med_bad$id', {}, env);
    expect(badMedia.status).toBe(404);
  });
});
