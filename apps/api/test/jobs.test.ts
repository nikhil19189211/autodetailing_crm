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

describe('Phase 2 API — Jobs, Stage Progression & Live Car Tracker', () => {
  let sqlite: SqliteDb;
  let env: Env;
  let ownerToken: string;

  beforeEach(async () => {
    resetLoginRateLimitForTests();
    sqlite = new DatabaseSync(':memory:');
    const initSql = readFileSync(resolve(testDir, '../migrations/0001_init.sql'), 'utf8');
    const seedSql = readFileSync(resolve(testDir, '../migrations/0002_seed.sql'), 'utf8');
    sqlite.exec(initSql);
    sqlite.exec(seedSql);

    env = {
      DB: createD1Adapter(sqlite),
      APP_ENV: 'test',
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

  it('lists seeded jobs and supports filtering by status and search query', async () => {
    const allRes = await app.request(
      '/api/jobs',
      { headers: { Authorization: `Bearer ${ownerToken}` } },
      env,
    );
    expect(allRes.status).toBe(200);
    const allBody = (await allRes.json()) as { jobs: { id: string; plate_or_ref: string }[] };
    expect(allBody.jobs.length).toBe(2);

    const searchRes = await app.request(
      '/api/jobs?q=ATX-9042',
      { headers: { Authorization: `Bearer ${ownerToken}` } },
      env,
    );
    const searchBody = (await searchRes.json()) as { jobs: { id: string }[] };
    expect(searchBody.jobs.length).toBe(1);
    expect(searchBody.jobs[0].id).toBe('job_01');
  });

  it('creates a new job atomically with contact, vehicle, invoice, and public tracker', async () => {
    const createRes = await app.request(
      '/api/jobs',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({
          contact_name: 'Sam Rivera',
          contact_email: 'sam@example.com',
          contact_phone: '(512) 555-0188',
          vehicle_label: '2024 Tesla Model Y (Midnight Silver)',
          plate_or_ref: 'ev-4421',
          service_name: 'Full Front PPF + Ceramic',
          base_price_cents: 195000,
        }),
      },
      env,
    );
    expect(createRes.status).toBe(201);
    const detail = (await createRes.json()) as {
      job: { id: string; public_token: string; plate_or_ref: string; invoice_total_cents: number };
      invoice: { total_cents: number; items: { description: string }[] };
      events: { title: string }[];
    };
    expect(detail.job.public_token.startsWith('trk_')).toBe(true);
    expect(detail.job.plate_or_ref).toBe('EV-4421');
    expect(detail.job.invoice_total_cents).toBe(195000);
    expect(detail.invoice.items[0].description).toBe('Full Front PPF + Ceramic');
    expect(detail.events.length).toBe(1);

    // Public tracker immediately accessible via public_token
    const trkRes = await app.request(`/api/public/track/${detail.job.public_token}`, {}, env);
    expect(trkRes.status).toBe(200);
    const trkBody = (await trkRes.json()) as {
      shop: { name: string };
      job: { vehicle_label: string; service_name: string };
    };
    expect(trkBody.shop.name).toBe('Apex Precision Detailing');
    expect(trkBody.job.vehicle_label).toBe('2024 Tesla Model Y (Midnight Silver)');
  });

  it('advances bay stage, auto-updates pipeline status, and appends timeline events', async () => {
    const patchRes = await app.request(
      '/api/jobs/job_01/stage',
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ bay_stage: 'ready_for_pickup', note: 'Final wipe-down complete.' }),
      },
      env,
    );
    expect(patchRes.status).toBe(200);
    const updated = (await patchRes.json()) as {
      job: { pipeline_status: string; bay_stage: string };
      events: { title: string; detail: string }[];
    };
    expect(updated.job.bay_stage).toBe('ready_for_pickup');
    expect(updated.job.pipeline_status).toBe('ready');
    expect(updated.events[0].title).toBe('Ready for Pickup');
    expect(updated.events[0].detail).toBe('Final wipe-down complete.');
  });

  it('isolates jobs per business and rejects invalid public tracker tokens', async () => {
    // Insert a second business and job
    sqlite.exec(`
      INSERT INTO businesses (id, slug, name, niche_config) VALUES ('biz_other', 'other-shop', 'Other Shop', '{}');
      INSERT INTO contacts (id, business_id, name, unsubscribe_token) VALUES ('cnt_other', 'biz_other', 'Other Guy', 'unsub_other');
      INSERT INTO jobs (id, business_id, contact_id, public_token, review_token, service_name) VALUES ('job_other', 'biz_other', 'cnt_other', 'trk_other_123456789012', 'rev_other_123456789012', 'Wash');
    `);

    const crossTenantRes = await app.request(
      '/api/jobs/job_other',
      { headers: { Authorization: `Bearer ${ownerToken}` } },
      env,
    );
    expect(crossTenantRes.status).toBe(404);

    const badTokenRes = await app.request('/api/public/track/invalid_short', {}, env);
    expect(badTokenRes.status).toBe(404);

    const unknownTokenRes = await app.request('/api/public/track/trk_nonexistent_token_123456', {}, env);
    expect(unknownTokenRes.status).toBe(404);
  });

  it('rejects invalid bay_stage and disallowed WebSocket sync origins', async () => {
    const badStage = await app.request(
      '/api/jobs/job_01/stage',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ bay_stage: 'nonexistent_stage' }),
      },
      env,
    );
    expect(badStage.status).toBe(400);

    const badWsOrigin = await app.request(
      'https://api.example.com/api/sync',
      {
        headers: { Upgrade: 'websocket', Origin: 'https://evil.example.com' },
      },
      env,
    );
    expect(badWsOrigin.status).toBe(403);
  });
});
