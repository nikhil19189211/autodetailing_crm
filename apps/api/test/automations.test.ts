import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { processAutomationQueue } from '../src/lib/automations';
import { clampToShopDaytime } from '../src/lib/quiet-hours';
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

describe('Phase 4 API — Quote Funnel, Quiet Hours, Google Review Loop & Unsubscribe', () => {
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

  it('clamps nighttime and early-morning triggers to 09:00 local shop daytime', () => {
    // 2026-06-15 04:00 UTC is 23:00 CDT (America/Chicago) on June 14 -> shifts to 09:00 CDT June 15 (14:00 UTC)
    const lateNight = new Date('2026-06-15T04:00:00Z');
    const clampedNight = clampToShopDaytime(lateNight, 'America/Chicago', 9, 19);
    expect(clampedNight.toISOString()).toBe('2026-06-15T14:00:00.000Z');

    // 2026-06-15 19:00 UTC is 14:00 CDT -> stays unchanged
    const midday = new Date('2026-06-15T19:00:00Z');
    expect(clampToShopDaytime(midday, 'America/Chicago', 9, 19).toISOString()).toBe(
      '2026-06-15T19:00:00.000Z',
    );
  });

  it('enforces consent & honeypot on quote form, enqueues follow-ups, and cancels on booking', async () => {
    const infoRes = await app.request('/api/public/quote/apex-detailing', {}, env);
    expect(infoRes.status).toBe(200);

    // Missing opt-in blocked
    const noConsent = await app.request(
      '/api/public/quote/apex-detailing',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          service_name: 'Full Interior & Exterior Detail',
          vehicle_label: '2022 Ford Bronco',
          contact_name: 'Taylor',
          contact_email: 'taylor@example.com',
          email_opt_in: false,
        }),
      },
      env,
    );
    expect(noConsent.status).toBe(400);

    // Honeypot ignored silently without creating job
    const botSubmit = await app.request(
      '/api/public/quote/apex-detailing',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          service_name: 'Full Interior & Exterior Detail',
          vehicle_label: 'Bot Car',
          contact_name: 'Bot',
          contact_email: 'bot@example.com',
          email_opt_in: true,
          website_hp: 'http://spam.example.com',
        }),
      },
      env,
    );
    expect(botSubmit.status).toBe(200);
    const botCount = sqlite.prepare(`SELECT COUNT(*) AS c FROM jobs`).get() as { c: number };
    expect(botCount.c).toBe(2); // still just 2 seeded jobs

    // Real quote submission creates job + 2 lead follow-ups
    const okQuote = await app.request(
      '/api/public/quote/apex-detailing',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          service_name: '5-Year Ceramic Coating + Correction',
          vehicle_label: '2024 Rivian R1S',
          vehicle_size: 'SUV / Crossover',
          contact_name: 'Chris Pine',
          contact_email: 'chris@example.com',
          contact_phone: '+15125550177',
          email_opt_in: true,
        }),
      },
      env,
    );
    expect(okQuote.status).toBe(201);

    const createdJob = sqlite
      .prepare(`SELECT id FROM jobs WHERE service_name = '5-Year Ceramic Coating + Correction' ORDER BY rowid DESC LIMIT 1`)
      .get() as { id: string };
    const qCount = sqlite
      .prepare(`SELECT COUNT(*) AS c FROM automation_queue WHERE job_id = ? AND status = 'pending'`)
      .get(createdJob.id) as { c: number };
    expect(qCount.c).toBe(2);

    // Moving job into bay cancels pending lead follow-ups
    await app.request(
      `/api/jobs/${createdJob.id}/stage`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ bay_stage: 'dropped_off' }),
      },
      env,
    );
    const cancelledCount = sqlite
      .prepare(`SELECT COUNT(*) AS c FROM automation_queue WHERE job_id = ? AND status = 'cancelled'`)
      .get(createdJob.id) as { c: number };
    expect(cancelledCount.c).toBe(2);
  });

  it('enqueues review & reactivation on delivery, tracks direct Google review click, and supports idempotent unsubscribe', async () => {
    await app.request(
      '/api/jobs/job_01/stage',
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ bay_stage: 'delivered' }),
      },
      env,
    );

    const queued = sqlite
      .prepare(`SELECT workflow_type, status FROM automation_queue WHERE job_id = 'job_01'`)
      .all() as { workflow_type: string; status: string }[];
    expect(queued.map((q) => q.workflow_type).sort()).toEqual([
      'reactivation_180d',
      'review_1',
      'review_2',
    ]);

    // Backdate review_1 to simulate due Cron run during daytime
    sqlite.exec(
      `UPDATE automation_queue SET run_after = datetime('now', '-5 minutes') WHERE job_id = 'job_01' AND workflow_type = 'review_1'`,
    );
    const cronSummary = await processAutomationQueue(env, 25);
    expect(cronSummary.processed).toBe(1);
    expect(cronSummary.sent + cronSummary.deferred).toBe(1);

    // Clicking tracked Google Review link sets review_clicked_at, cancels review_2, and 302 redirects to Google
    const reviewRes = await app.request('/r/rev_9f8a7b6c5d4e3f2a1b0c9d8e', {}, env);
    expect(reviewRes.status).toBe(302);
    expect(reviewRes.headers.get('Location')).toContain(
      'https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4',
    );

    const rev2Row = sqlite
      .prepare(`SELECT status FROM automation_queue WHERE job_id = 'job_01' AND workflow_type = 'review_2'`)
      .get() as { status: string };
    expect(rev2Row.status).toBe('cancelled');

    // Idempotent unsubscribe cancels remaining reactivation_180d
    const unsub1 = await app.request(
      '/unsubscribe/unsub_demo_elena_9f8a7b6c5d4e',
      { headers: { Accept: 'application/json' } },
      env,
    );
    expect(unsub1.status).toBe(200);
    const unsub2 = await app.request(
      '/unsubscribe/unsub_demo_elena_9f8a7b6c5d4e',
      { headers: { Accept: 'application/json' } },
      env,
    );
    expect(unsub2.status).toBe(200);

    const reactRow = sqlite
      .prepare(`SELECT status FROM automation_queue WHERE job_id = 'job_01' AND workflow_type = 'reactivation_180d'`)
      .get() as { status: string };
    expect(reactRow.status).toBe('cancelled');
  });
});
